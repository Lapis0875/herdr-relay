/** When the app loads itself again: the bridge serves another `app.js` than the one this page runs. */

import { assertEquals } from "@std/assert";
import { BACKOFF_MS, BridgeClient, HELLO_TIMEOUT_MS } from "../src/app/client.ts";
import { blankState, getState, initStore } from "../src/app/store.ts";
import { followServedApp } from "../src/app/update.ts";
import { type FakeBrowser, inBrowser } from "./fake_browser.ts";

const version = (etag: string | null) => new Response(null, { headers: etag === null ? {} : { etag } });
const OLD = 'W/"a-1"';
const NEW = 'W/"a-2"';

async function settle(browser: FakeBrowser): Promise<void> {
  for (let i = 0; i < 20; i++) await browser.time.runMicrotasks();
}

/** A socket to the bridge opens. */
async function open(browser: FakeBrowser): Promise<void> {
  browser.fire("herdr-relay:open");
  await settle(browser);
}

/** A page that runs the kept app of version `kept`, with a bridge that answers `HEAD app.js` with `served`. */
async function run(
  kept: string | null | undefined,
  served: () => Response | Promise<Response>,
  check: (browser: FakeBrowser) => Promise<void>,
): Promise<void> {
  await inBrowser(undefined, async (browser) => {
    browser.kept = kept === undefined ? undefined : version(kept);
    browser.answer = served;
    await followServedApp();
    await check(browser);
  });
}

Deno.test("another version is loaded once, however often the page connects, and starts that stay old never loop", () =>
  run(OLD, () => version(NEW), async (browser) => {
    assertEquals(browser.reloads, 0);
    // Twice before the first answer is there, and again later.
    browser.fire("herdr-relay:open");
    await open(browser);
    await open(browser);
    assertEquals(browser.reloads, 1);
    assertEquals(new Set(browser.requests.map((r) => r.request)), new Set(["HEAD app.js"]));
    // The page that was loaded came from the store: still the old app.
    await followServedApp();
    await open(browser);
    assertEquals(browser.reloads, 1);
    // A later version gets its own chance; going back to one already tried does not.
    browser.answer = () => version('W/"a-3"');
    await open(browser);
    assertEquals(browser.reloads, 2);
    browser.answer = () => version(NEW);
    await open(browser);
    assertEquals(browser.reloads, 2);
  }));

Deno.test("the version is the one the page started with, not what the store holds later", () =>
  run(OLD, () => version(NEW), async (browser) => {
    browser.kept = version(NEW);
    await open(browser);
    assertEquals(browser.reloads, 1);
  }));

Deno.test("nothing is loaded when the versions are the same or one of them is not known", async () => {
  const cases: Record<string, [string | null | undefined, () => Response | Promise<Response>]> = {
    "the same": [OLD, () => version(OLD)],
    "nothing kept": [undefined, () => version(NEW)],
    "kept from a bridge that named no version": [null, () => version(NEW)],
    "a bridge that names no version": [OLD, () => version(null)],
    "no network": [OLD, () => Promise.reject(new TypeError("no network"))],
    "the bridge is away": [OLD, () => new Response(null, { status: 502, headers: { etag: NEW } })],
  };
  for (const [why, [kept, served]] of Object.entries(cases)) {
    await run(kept, served, async (browser) => {
      await open(browser);
      assertEquals(browser.reloads, 0, why);
    });
  }
});

Deno.test("without Cache Storage or a session to note the reload in, nothing happens", () =>
  run(OLD, () => version(NEW), async (browser) => {
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      get() {
        throw new DOMException("denied", "SecurityError");
      },
    });
    await open(browser);
    assertEquals(browser.reloads, 0);
    Object.defineProperty(globalThis, "caches", { configurable: true, value: undefined });
    await followServedApp();
    await open(browser);
    assertEquals(browser.reloads, 0);
  }));

Deno.test({
  name: "an app that cannot read the bridge's hello loads the one the bridge serves, once; the same app stays",
  // The page's timers and requests outlive the test, as they outlive a closed page.
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const hello = JSON.parse(await Deno.readTextFile("packages/protocol/samples/bridge/hello.json"));
    for (const [kept, reloads] of [[OLD, 1], [NEW, 0]] as const) {
      await inBrowser(undefined, async (browser) => {
        browser.kept = version(kept);
        const { answer } = browser;
        browser.answer = (path, init) => path === "app.js" ? version(NEW) : answer(path, init);
        initStore(blankState("phone"));
        await followServedApp();
        await new BridgeClient().start();
        // The second socket follows once the app has waited in vain for a `hello` it can read.
        for (let i = 0; i < 2; i++) {
          const socket = await browser.socket();
          socket.onopen!();
          socket.receive({ ...hello, screens: { future: true } });
          await settle(browser);
          assertEquals(getState().conn.kind, "connecting");
          assertEquals(browser.reloads, reloads, `${kept} kept, socket ${i + 1}`);
          await browser.time.tickAsync(HELLO_TIMEOUT_MS + BACKOFF_MS[0]);
        }
      });
    }
  },
});
