/**
 * The app while the Mac is away: what is on screen stays, the checks back off, and the words beside it say when the
 * next one comes.
 */

import { assert, assertEquals } from "@std/assert";
import { renderToString } from "react-dom/server";
import { BridgeClient } from "../src/app/client.ts";
import { blankState, getState, initStore } from "../src/app/store.ts";
import { ConnectingScreen, connTone, StatusBanner } from "../src/app/ui/Status.tsx";
import { type FakeBrowser, inBrowser } from "./fake_browser.ts";

const sample = async (name: string) =>
  JSON.parse(await Deno.readTextFile(`packages/protocol/samples/bridge/${name}.json`));
const hello = await sample("hello");
const { t: _t, seq: _seq, ...live } = await sample("snapshot");
const record = { v: 1, receivedAt: 10, hello, graph: hello.screens, live, views: {}, overlays: [], seq: 6 };

/** A page's timers and requests outlive the test, as they outlive a closed page. */
const test = (name: string, fn: () => Promise<void>) =>
  Deno.test({ name, sanitizeOps: false, sanitizeResources: false, fn });

const away = (status = 502, body: string | null = null) => () => new Response(body, { status });

/** Lets answers reach the app, then `seconds` pass, one by one. */
async function pass(browser: FakeBrowser, seconds: number): Promise<void> {
  const settle = async () => {
    for (let i = 0; i < 5; i++) await browser.time.runMicrotasks();
  };
  await settle();
  for (let i = 0; i < seconds; i++) {
    await browser.time.tickAsync(1_000);
    await settle();
  }
}

async function load(): Promise<BridgeClient> {
  initStore(blankState("phone"));
  const client = new BridgeClient();
  await client.start();
  return client;
}

/** When the app asked for `path`, in seconds. */
const asked = (browser: FakeBrowser, path: string) =>
  browser.requests.filter((r) => r.request === `GET ${path}`).map((r) => r.at / 1_000);

/** The visible words of a rendered part. */
const words = (html: string) => html.replaceAll("\u00a0", " ").replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");

for (const status of [502, 503, 504]) {
  test(`a start answered with ${status} keeps the last screen, asks again ever less often, then connects`, () =>
    inBrowser(record, async (browser) => {
      browser.answer = away(status);
      await load();
      await pass(browser, 80);
      assertEquals(asked(browser, "api/hello"), [0, 1, 3, 8, 18, 48, 78]);
      const { gate, conn, graph, stale } = getState();
      assertEquals([gate.kind, conn.kind, graph], ["checking", "retry", hello.screens]);
      assertEquals(stale?.since, 10);

      browser.answer = (path) => Response.json(path === "api/hello" ? { via: "local" } : { ticket: "ticket" });
      await pass(browser, 28);
      const socket = await browser.socket();
      socket.onopen!();
      socket.receive({ ...hello, resumed: true, seq: 6 });
      assertEquals([getState().gate.kind, getState().conn.kind, getState().stale], ["ready", "live", null]);
    }));
}

test("a network error backs off the same way", () =>
  inBrowser(record, async (browser) => {
    browser.answer = () => Promise.reject(new TypeError("no network"));
    await load();
    await pass(browser, 20);
    assertEquals(asked(browser, "api/hello"), [0, 1, 3, 8, 18]);
  }));

test("Retry Now, Try Again, the network and the foreground ask at once and start the series over", async () => {
  const ways: Record<string, (client: BridgeClient, browser: FakeBrowser) => void> = {
    "Retry Now": (client) => client.reconnectNow(),
    "Try Again": (client) => void client.recheck(),
    "online": (_, browser) => browser.fire("online"),
    "foreground": (_, browser) => browser.fire("visibilitychange"),
  };
  for (const [why, retry] of Object.entries(ways)) {
    await inBrowser(record, async (browser) => {
      browser.answer = away();
      const client = await load();
      await pass(browser, 10);
      retry(client, browser);
      await pass(browser, 9);
      assertEquals(asked(browser, "api/hello"), [0, 1, 3, 8, 10, 11, 13, 18], why);
    });
  }
});

test("the foreground and the network start the series over also while a request is open", async () => {
  // The access check, and once that went through, the ticket of each connect.
  for (const request of ["api/hello", "api/ticket"]) {
    for (const event of ["visibilitychange", "online"]) {
      await inBrowser(record, async (browser) => {
        const answer = (it: () => Response | Promise<Response>) => {
          browser.answer = (path) => path === request ? it() : Response.json({ via: "local" });
        };
        answer(away());
        await load();
        await pass(browser, 17);
        let fail = () => {};
        answer(() => new Promise((_, reject) => (fail = () => reject(new TypeError("no network")))));
        await pass(browser, 2);
        browser.fire(event);
        fail();
        answer(away());
        await pass(browser, 4);
        assertEquals(asked(browser, request), [0, 1, 3, 8, 18, 20, 22], `${request}, ${event}`);
      });
    }
  }
});

test("a bridge that goes away between the check and the ticket starts a new series", () =>
  inBrowser(record, async (browser) => {
    browser.answer = away();
    await load();
    await pass(browser, 4);
    browser.answer = (path) => path === "api/hello" ? Response.json({ via: "local" }) : away()();
    await pass(browser, 7);
    assertEquals(asked(browser, "api/hello"), [0, 1, 3, 8]);
    assertEquals(asked(browser, "api/ticket"), [8, 9, 11]);
    const { conn } = getState();
    assertEquals(conn.kind === "retry" && conn.why, "the bridge is not running");
  }));

test("a request that ran out of time reads the same in every browser", async () => {
  for (const name of ["TimeoutError", "AbortError"]) {
    await inBrowser(record, async (browser) => {
      browser.answer = () => Promise.reject(new DOMException("Fetch is aborted", name));
      await load();
      const { conn } = getState();
      assertEquals(conn.kind === "retry" && conn.why, "the bridge did not answer", name);
    });
  }
});

test("a refusal still ends in the access screen, and is not asked again by itself", async () => {
  for (const status of [401, 403, 421, 500]) {
    await inBrowser(record, async (browser) => {
      browser.answer = away(status, "no\n");
      await load();
      await pass(browser, 40);
      assertEquals(getState().gate, { kind: "denied", status, why: "no" });
      assertEquals(getState().conn.kind, "idle");
      assertEquals(asked(browser, "api/hello"), [0]);
    });
  }
  // Answered, but not as the bridge answers: nobody is away.
  await inBrowser(record, async (browser) => {
    browser.answer = () => Response.json({});
    await load();
    assertEquals(getState().gate.kind, "denied");
  });
});

test("the banner counts down to the next check, and says when one is running", () =>
  inBrowser(record, async (browser) => {
    browser.answer = away();
    const client = await load();
    await pass(browser, 4);
    let html = renderToString(<StatusBanner />);
    assert(words(html).includes("|Reconnecting in 4 s|the bridge is not running · showing data from "), words(html));
    assert(words(html).includes("|Offline. Reconnecting. Showing data from "), words(html));
    assert(words(html).includes("|Retry Now|"), words(html));
    assert(html.includes('data-tone="offline"'), html);
    assertEquals(connTone(getState()), "offline");

    // The Mac is asleep now: this check stays open.
    browser.answer = () => new Promise(() => {});
    client.reconnectNow();
    html = renderToString(<StatusBanner />);
    assert(words(html).includes("|Connecting to the Mac…|"), words(html));
    assert(!words(html).includes("Reconnecting"), words(html));
    assertEquals(connTone(getState()), "connecting");
  }));

test("the first-launch card counts down too, with the bridge's own reason", () =>
  inBrowser(undefined, async (browser) => {
    browser.answer = away(503, "Tailscale is not running on the Mac\n");
    await load();
    await pass(browser, 1);
    const html = words(renderToString(<ConnectingScreen />));
    assert(html.includes("|Reconnecting in 2 s|Tailscale is not running on the Mac|Offline. Reconnecting.|"), html);
  }));

test("a device that must pair does not stay in a check", () =>
  inBrowser(undefined, async (browser) => {
    browser.answer = away();
    await load();
    browser.answer = () => Response.json({ via: "tailnet", paired: false, pairing: true });
    await pass(browser, 1);
    assertEquals([getState().gate.kind, getState().conn.kind], ["pair", "idle"]);
  }));
