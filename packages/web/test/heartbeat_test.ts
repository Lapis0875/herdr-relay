import { assert, assertEquals } from "@std/assert";
import { BridgeClient } from "../src/app/client.ts";
import { blankState, getState, initStore } from "../src/app/store.ts";
import { type FakeBrowser, type FakeSocket, inBrowser } from "./fake_browser.ts";

const hello = JSON.parse(await Deno.readTextFile("packages/protocol/samples/bridge/hello.json"));
const snapshot = JSON.parse(await Deno.readTextFile("packages/protocol/samples/bridge/snapshot.json"));
const test = (name: string, fn: () => Promise<void>) =>
  Deno.test({ name, sanitizeOps: false, sanitizeResources: false, fn });
const pings = (socket: FakeSocket) => socket.sent.filter((m) => m.t === "ping");

async function connect(browser: FakeBrowser): Promise<FakeSocket> {
  const socket = await browser.socket();
  socket.onopen!();
  socket.receive(hello);
  socket.receive(snapshot);
  return socket;
}

async function start(browser: FakeBrowser) {
  initStore(blankState("phone"));
  const client = new BridgeClient();
  await client.start();
  return { client, socket: await connect(browser) };
}

test("silence probes at five seconds and drops pending requests offline at fifteen", () =>
  inBrowser(undefined, async (browser) => {
    const { client, socket } = await start(browser);
    await browser.time.tickAsync(4_999);
    assertEquals(pings(socket), []);
    await browser.time.tickAsync(1);
    const [ping] = pings(socket);
    assert(ping && ping.t === "ping" && typeof ping.id === "number");
    const pending = client.request({ t: "push.test" }, "pending request");
    await browser.time.tickAsync(9_999);
    assertEquals(getState().conn.kind, "live");
    await browser.time.tickAsync(1);
    const ack = await pending;
    assertEquals(ack.ok, false);
    assertEquals(!ack.ok && ack.message, "offline");
    const state = getState();
    assertEquals(state.conn.kind, "retry");
    assertEquals(state.conn.kind === "retry" && state.conn.why, "the bridge did not answer");
    assert(state.stale);
    assertEquals(state.toasts, []);
  }));

for (const event of ["visible", "online"] as const) {
  test(`${event} probes immediately and allows four seconds`, () =>
    inBrowser(undefined, async (browser) => {
      const { socket } = await start(browser);
      if (event === "visible") {
        browser.show(false);
        await browser.time.tickAsync(30_000);
        assertEquals(pings(socket), []);
        browser.show(true);
      } else browser.fire("online");
      assertEquals(pings(socket).length, 1);
      await browser.time.tickAsync(3_999);
      assertEquals(getState().conn.kind, "live");
      await browser.time.tickAsync(1);
      assertEquals(getState().conn.kind, "retry");
    }));
}

test("asking again never gives a dead connection more time, and shortens a longer wait", () =>
  inBrowser(undefined, async (browser) => {
    await start(browser);
    await browser.time.tickAsync(14_000);
    browser.fire("online");
    await browser.time.tickAsync(1_000);
    assertEquals(getState().conn.kind, "retry");
    await browser.time.tickAsync(1_000);
    await connect(browser);
    await browser.time.tickAsync(6_000);
    browser.fire("online");
    await browser.time.tickAsync(3_999);
    assertEquals(getState().conn.kind, "live");
    await browser.time.tickAsync(1);
    assertEquals(getState().conn.kind, "retry");
  }));

test("a hidden page asks nothing, also when it connects or its network returns while hidden", () =>
  inBrowser(undefined, async (browser) => {
    await start(browser);
    await browser.time.tickAsync(15_000);
    assertEquals(getState().conn.kind, "retry");
    browser.show(false);
    browser.fire("online");
    await browser.time.tickAsync(1_000);
    const socket = await connect(browser);
    browser.fire("online");
    await browser.time.tickAsync(30_000);
    assertEquals(pings(socket), []);
    assertEquals(getState().conn.kind, "live");
  }));

test("silent losses double the normal allowance up to sixty seconds until a connection has lasted", () =>
  inBrowser(undefined, async (browser) => {
    const { socket: initial } = await start(browser);
    let socket = initial;
    for (const allowance of [10_000, 20_000, 40_000, 60_000, 60_000]) {
      await browser.time.tickAsync(5_000);
      assertEquals(pings(socket).length, 1);
      await browser.time.tickAsync(allowance - 1);
      assertEquals(getState().conn.kind, "live");
      await browser.time.tickAsync(1);
      assertEquals(getState().conn.kind, "retry");
      await browser.time.tickAsync(1_000);
      socket = await connect(browser);
    }
    await browser.time.tickAsync(5_000);
    const ping = pings(socket)[0];
    assert(ping && ping.t === "ping");
    socket.receive({ t: "ack", id: ping.id, ok: true });
    await browser.time.tickAsync(5_000);
    assertEquals(pings(socket).length, 2);
    await browser.time.tickAsync(9_999);
    assertEquals(getState().conn.kind, "live");
    await browser.time.tickAsync(1);
    assertEquals(getState().conn.kind, "retry");
  }));

test("steady traffic after a silent loss brings the normal allowance back without a probe", () =>
  inBrowser(undefined, async (browser) => {
    await start(browser);
    await browser.time.tickAsync(15_000);
    assertEquals(getState().conn.kind, "retry");
    await browser.time.tickAsync(1_000);
    const socket = await connect(browser);
    for (let i = 0; i < 3; i++) {
      await browser.time.tickAsync(4_000);
      socket.receiveBytes(new Uint8Array([0, 0, 0, 1]));
    }
    assertEquals(pings(socket), []);
    await browser.time.tickAsync(14_999);
    assertEquals(getState().conn.kind, "live");
    await browser.time.tickAsync(1);
    assertEquals(getState().conn.kind, "retry");
  }));

test("a tap lost with its connection is left to the banner", () =>
  inBrowser(undefined, async (browser) => {
    const { client } = await start(browser);
    await browser.time.tickAsync(6_000);
    const taps = [client.event("a:view", 1, "click", { click_count: 1 }), client.command("tab.select", { id: "t" })];
    await browser.time.tickAsync(9_000);
    assertEquals((await Promise.all(taps)).map((ack) => ack.ok), [false, false]);
    assertEquals(getState().conn.kind, "retry");
    assertEquals(getState().toasts, []);
  }));

test("traffic including binary answers a probe and steady traffic suppresses probes", () =>
  inBrowser(undefined, async (browser) => {
    const { socket } = await start(browser);
    for (let i = 0; i < 5; i++) {
      await browser.time.tickAsync(4_000);
      socket.receive({ t: "ack", id: 900 + i, ok: true });
    }
    assertEquals(pings(socket), []);
    await browser.time.tickAsync(5_000);
    assertEquals(pings(socket).length, 1);
    await browser.time.tickAsync(9_000);
    socket.receiveBytes(new Uint8Array([0, 0, 0, 1]));
    await browser.time.tickAsync(1_000);
    assertEquals(getState().conn.kind, "live");
    await browser.time.tickAsync(4_000);
    assertEquals(pings(socket).length, 2);
  }));

test("ping acknowledgements do not write the store or cache", () =>
  inBrowser(undefined, async (browser) => {
    const { socket } = await start(browser);
    await browser.time.tickAsync(5_000);
    await browser.time.runMicrotasks();
    const before = getState();
    const saves = browser.saves;
    const ping = pings(socket)[0];
    assert(ping && ping.t === "ping");
    socket.receive({ t: "ack", id: ping.id, ok: true });
    assertEquals(getState(), before);
    assert(getState() === before);
    await browser.time.tickAsync(1_000);
    assertEquals(browser.saves, saves);
    assertEquals(getState().toasts, []);
  }));

test("a dropped or replaced socket cannot fire its old heartbeat", () =>
  inBrowser(undefined, async (browser) => {
    const { client, socket } = await start(browser);
    await browser.time.tickAsync(4_000);
    client.rehello();
    const replacement = await browser.socket();
    replacement.onopen!();
    await browser.time.tickAsync(2_000);
    assertEquals(pings(socket), []);
    assertEquals(pings(replacement), []);
    replacement.receive(hello);
    replacement.receive(snapshot);
    await browser.time.tickAsync(5_000);
    assertEquals(pings(replacement).length, 1);
    replacement.onclose!({ code: 1006, reason: "" });
    const count = pings(replacement).length;
    await browser.time.tickAsync(1_000);
    const next = await browser.socket();
    next.onopen!();
    await browser.time.tickAsync(4_000);
    assertEquals(pings(replacement).length, count);
    assertEquals(pings(next), []);
    await browser.time.runMicrotasks();
  }));
