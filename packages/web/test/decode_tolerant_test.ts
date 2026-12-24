import { assert, assertEquals } from "@std/assert";
import { BridgeClient } from "../src/app/client.ts";
import { loadCache } from "../src/app/cache.ts";
import { blankState, getState, initStore } from "../src/app/store.ts";
import { inBrowser } from "./fake_browser.ts";

Deno.test({
  name: "cached and live hello tolerate future fields, compat replaces banner, unknown messages are dropped",
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const hello = JSON.parse(await Deno.readTextFile("packages/protocol/samples/bridge/hello.json"));
    hello.future = 17;
    // `impact` belongs to the `compat` message only: a hello that carries it is pruned of it, cached or live.
    hello.compat.impact = [{ kind: "command", detail: "stale impact in a hello" }];
    const record = { v: 1, receivedAt: 10, hello, graph: hello.screens, views: {}, live: null, seq: 1 };
    await inBrowser(record, async (browser) => {
      const cached = await loadCache();
      assert(cached);
      assertEquals("future" in cached.hello, false);
      assertEquals("impact" in cached.hello.compat!, false);
      assertEquals(cached.hello.compat?.banner, hello.compat.banner);
      initStore(blankState("phone"));
      await new BridgeClient().start();
      const socket = await browser.socket();
      socket.onopen!();
      socket.receive(hello);
      assertEquals(getState().hello?.session, hello.session);
      assertEquals("future" in getState().hello!, false);
      assertEquals("impact" in getState().hello!.compat!, false);
      socket.receive({ t: "future-type", banner: "bad" });
      assertEquals(getState().hello?.compat?.banner, hello.compat.banner);
      const compat = {
        herdrVersion: "0.1.21",
        tested: true,
        drift: [],
        banner: "new banner",
        impact: [{ kind: "command" as const, detail: "blocked" }],
      };
      socket.receive({ t: "compat", compat });
      assertEquals(getState().hello?.compat, compat);
      await browser.time.tickAsync(1100);
    });
  },
});
