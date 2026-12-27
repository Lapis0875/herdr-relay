/**
 * Which session the app asks to resume. The bridge sends a resumed session only what came after `since`: whatever the
 * page does not hold by then stays missing until it changes on the Mac.
 */

import { assertEquals } from "@std/assert";
import { BridgeClient } from "../src/app/client.ts";
import { blankState, getState, initStore } from "../src/app/store.ts";
import { type FakeBrowser, type FakeSocket, inBrowser } from "./fake_browser.ts";

const sample = async (name: string) =>
  JSON.parse(await Deno.readTextFile(`packages/protocol/samples/bridge/${name}.json`));
const hello = await sample("hello");
const snapshot = await sample("snapshot");
const overlay = await sample("overlay");
const reset = await sample("reset");
const { t: _t, seq: _seq, ...live } = snapshot;
/** What a page of this build saves of a session. */
const record = { v: 1, receivedAt: 10, hello, graph: hello.screens, live, views: {}, overlays: [overlay], seq: 6 };

/** A page's timers and requests outlive the test, as they outlive a closed page. */
const test = (name: string, fn: () => Promise<void>) =>
  Deno.test({ name, sanitizeOps: false, sanitizeResources: false, fn });

/** The bridge's answer to a page that asked to resume `since`. */
const resumed = (since: number) => ({ ...hello, resumed: true, seq: since });

/** Lets the app's next socket open; resolves to it and to the session its `hello` asks for. */
async function connect(browser: FakeBrowser): Promise<{ socket: FakeSocket; asks: unknown }> {
  const socket = await browser.socket();
  socket.onopen!();
  const [first] = socket.sent;
  return { socket, asks: first.t === "hello" && first.session ? [first.session, first.since] : "a new session" };
}

/** Opens the app as a page that has just been loaded. */
async function load(browser: FakeBrowser) {
  initStore(blankState("phone"));
  await new BridgeClient().start();
  return await connect(browser);
}

/** The connection breaks and the page connects again. */
async function reconnect(browser: FakeBrowser, socket: FakeSocket) {
  socket.onclose!({ code: 1006, reason: "" });
  await browser.time.tickAsync(1_000);
  return await connect(browser);
}

test("a page resumes the cached session only when the cache holds all of it", async () => {
  await inBrowser(record, async (browser) => {
    const { socket, asks } = await load(browser);
    assertEquals(asks, [hello.session, 6]);
    socket.receive(resumed(6));
    assertEquals(getState().live, live);
  });
  const { overlays: _overlays, ...earlier } = record;
  const partial = {
    "its app could not read the snapshot, and the patches after it raised `seq`": { ...record, live: null },
    "an earlier build noted neither open overlays nor what it could not read": earlier,
  };
  for (const [why, cached] of Object.entries(partial)) {
    await inBrowser(cached, async (browser) => {
      assertEquals((await load(browser)).asks, "a new session", why);
      // Until the bridge answers, it fills the screen all the same.
      const { graph, live, overlays } = getState();
      assertEquals({ graph, live, overlays }, { graph: hello.screens, live: cached.live, overlays: [] }, why);
    });
  }
});

test("a socket lost before the snapshot is followed by a new session, one lost after it by a resume", () =>
  inBrowser(undefined, async (browser) => {
    let { socket, asks } = await load(browser);
    assertEquals(asks, "a new session");
    socket.receive(hello);
    ({ socket, asks } = await reconnect(browser, socket));
    assertEquals(asks, "a new session");
    socket.receive(hello);
    socket.receive(snapshot);
    ({ asks } = await reconnect(browser, socket));
    assertEquals(asks, [hello.session, snapshot.seq]);
  }));

test("a reopened page draws the overlays of its session once the bridge has resumed it, and not before", () =>
  inBrowser(undefined, async (browser) => {
    let { socket, asks } = await load(browser);
    for (const message of [hello, snapshot, overlay]) socket.receive(message);
    // The overlay came before `since`: the bridge does not repeat it.
    const since = snapshot.seq + 1;
    socket.receive({ t: "patch", seq: since, views: [] });
    browser.fire("pagehide");

    ({ socket } = await load(browser));
    assertEquals(getState().overlays, []);
    // This connection breaks before the bridge's `hello`.
    ({ socket, asks } = await reconnect(browser, socket));
    assertEquals([asks, getState().overlays], [[hello.session, since], []]);
    socket.receive(resumed(since));
    assertEquals(getState().overlays, [overlay]);
    // Now they are this page's own: they stay while the connection is lost, and after it.
    ({ socket } = await reconnect(browser, socket));
    assertEquals(getState().overlays, [overlay]);
    socket.receive(resumed(since));
    assertEquals(getState().overlays, [overlay]);
    browser.fire("pagehide");

    // Closed on the Mac while no page was open: the bridge kept the message.
    ({ socket } = await load(browser));
    socket.receive(resumed(since));
    socket.receive({ t: "overlay.close", id: overlay.id });
    assertEquals(getState().overlays, []);
  }));

test("a reopened page never draws cached overlays in a new session", async () => {
  const newSession: Record<string, ((socket: FakeSocket) => void) | null> = {
    "the bridge has ended the cached one": null,
    "the bridge resets": (socket) => socket.receive(reset),
    "the device was revoked": (socket) => socket.onclose!({ code: 1008, reason: "device revoked" }),
  };
  for (const [why, end] of Object.entries(newSession)) {
    await inBrowser(record, async (browser) => {
      let { socket, asks } = await load(browser);
      if (end) {
        end(socket);
        ({ socket, asks } = await connect(browser));
        assertEquals([asks, getState().overlays], ["a new session", []], why);
      }
      for (const message of [hello, snapshot]) {
        socket.receive(message);
        assertEquals(getState().overlays, [], why);
      }
      ({ socket } = await reconnect(browser, socket));
      socket.receive(resumed(snapshot.seq));
      assertEquals(getState().overlays, [], why);
    });
  }
});

test("a page that could not read all it was sent keeps its session, but leaves none for the next page to resume", async () => {
  const [agent, ...agents] = snapshot.agents;
  const unread = {
    "a property it does not know": { ...snapshot, agents: [{ ...agent, future: 1 }, ...agents] },
    "a message it cannot read": { t: "view.tree", view: "tabs:tabs", tree: { k: "future" } },
  };
  for (const [what, message] of Object.entries(unread)) {
    await inBrowser(undefined, async (browser) => {
      let { socket, asks } = await load(browser);
      for (const received of [hello, snapshot, message]) socket.receive(received);
      ({ socket, asks } = await reconnect(browser, socket));
      assertEquals(asks, [hello.session, snapshot.seq], what);
      socket.receive(resumed(snapshot.seq));
      browser.fire("pagehide");
      // A newer app may read it: it needs all of it again.
      ({ socket, asks } = await load(browser));
      assertEquals(asks, "a new session", what);
      for (const received of [hello, snapshot]) socket.receive(received);
      browser.fire("pagehide");
      ({ asks } = await load(browser));
      assertEquals(asks, [hello.session, snapshot.seq], what);
    });
  }
});
