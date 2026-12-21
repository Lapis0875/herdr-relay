import { assert, assertEquals } from "@std/assert";
import { delay } from "@std/async";
import { BridgeClient } from "../src/app/client.ts";
import { loadCache } from "../src/app/cache.ts";
import { blankState, getState, initStore } from "../src/app/store.ts";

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
    const original = new Map<string, PropertyDescriptor | undefined>();
    const set = (name: string, value: unknown) => {
      original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    };
    let socket: { onopen?: () => void; onmessage?: (event: { data: string }) => void } | undefined;
    class FakeSocket {
      static OPEN = 1;
      readyState = 1;
      binaryType = "";
      onopen?: () => void;
      onmessage?: (event: { data: string }) => void;
      constructor() {
        socket = this;
      }
      send() {}
      close() {}
    }
    const db = {
      transaction() {
        const tx: { oncomplete?: () => void; objectStore: () => unknown } = {
          objectStore: () => ({ get: () => ({ result: structuredClone(record) }), put: () => ({ result: undefined }) }),
        };
        queueMicrotask(() => tx.oncomplete?.());
        return tx;
      },
    };
    set("indexedDB", {
      open: () => {
        const request: { result: typeof db; onsuccess?: () => void } = { result: db };
        queueMicrotask(() => request.onsuccess?.());
        return request;
      },
    });
    set("location", { origin: "http://127.0.0.1" });
    set("sessionStorage", { getItem: () => null });
    set("localStorage", { getItem: () => "device" });
    set("innerWidth", 1280);
    set("innerHeight", 800);
    set("devicePixelRatio", 1);
    set("matchMedia", () => ({ matches: true }));
    set("addEventListener", () => {});
    set("document", {
      addEventListener() {},
      querySelector: () => null,
      documentElement: { style: { setProperty() {}, removeProperty() {} }, dataset: {} },
      visibilityState: "visible",
    });
    set(
      "fetch",
      (url: string) =>
        Promise.resolve(Response.json(url.endsWith("api/hello") ? { via: "local" } : { ticket: "ticket" })),
    );
    set("WebSocket", FakeSocket);
    try {
      const cached = await loadCache();
      assert(cached);
      assertEquals("future" in cached.hello, false);
      assertEquals("impact" in cached.hello.compat!, false);
      assertEquals(cached.hello.compat?.banner, hello.compat.banner);
      initStore(blankState("phone"));
      const client = new BridgeClient();
      await client.start();
      for (let i = 0; i < 20 && !socket?.onmessage; i++) await delay(0);
      assert(socket?.onmessage);
      assert(socket.onopen);
      socket.onopen();
      socket.onmessage({ data: JSON.stringify(hello) });
      assertEquals(getState().hello?.session, hello.session);
      assertEquals("future" in getState().hello!, false);
      assertEquals("impact" in getState().hello!.compat!, false);
      socket.onmessage({ data: JSON.stringify({ t: "future-type", banner: "bad" }) });
      assertEquals(getState().hello?.compat?.banner, hello.compat.banner);
      const compat = {
        herdrVersion: "0.1.21",
        tested: true,
        drift: [],
        banner: "new banner",
        impact: [{ kind: "command" as const, detail: "blocked" }],
      };
      socket.onmessage({ data: JSON.stringify({ t: "compat", compat }) });
      assertEquals(getState().hello?.compat, compat);
      await delay(1100);
    } finally {
      for (const [name, descriptor] of original) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  },
});
