/**
 * Just enough browser for tests of the app's connection (`src/app/client.ts`, `src/app/cache.ts`): an IndexedDB with
 * the one cached record, a bridge that lets this device in, and sockets whose other end the test plays. Time is fake:
 * a timer the app set fires when the test ticks to it, and none is left for the next test. Nothing is drawn.
 */

import { assert } from "@std/assert";
import { FakeTime } from "@std/testing/time";
import type { BridgeMessage, ClientMessage } from "@herdr-relay/protocol";

/** A device socket. `sent`: what the app sent over it. */
export class FakeSocket {
  static readonly OPEN = 1;
  readyState = 1;
  binaryType = "";
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number; reason: string }) => void;
  readonly sent: ClientMessage[] = [];
  send(text: string): void {
    this.sent.push(JSON.parse(text));
  }
  close(): void {}
  /** The bridge sends `message`: one of its messages, or one it might send some day. */
  receive(message: BridgeMessage | { t: string; [property: string]: unknown }): void {
    this.onmessage!({ data: JSON.stringify(message) });
  }
}

export interface FakeBrowser {
  time: FakeTime;
  /** Resolves to the next socket the app opens, once the app waits for it to open. */
  socket(): Promise<FakeSocket>;
  /** Fires a `window` event (`pagehide`). */
  fire(type: string): void;
}

/** The cached record. `cache.ts` keeps the database it opened, so every test of a file sees this one. */
let record: unknown;
const database = {
  transaction() {
    const tx: { oncomplete?: () => void; objectStore: () => unknown } = {
      objectStore: () => ({
        get: () => ({ result: structuredClone(record) }),
        put: (value: unknown) => {
          record = structuredClone(value);
          return { result: undefined };
        },
        delete: () => {
          record = undefined;
          return { result: undefined };
        },
      }),
    };
    queueMicrotask(() => tx.oncomplete?.());
    return tx;
  },
};

/** Runs `check` in a browser that has cached `cached` (nothing when undefined). */
export async function inBrowser(cached: unknown, check: (browser: FakeBrowser) => Promise<void>): Promise<void> {
  record = cached;
  const opened: FakeSocket[] = [];
  const listeners = new Map<string, () => void>();
  const original = new Map<string, PropertyDescriptor | undefined>();
  const set = (name: string, value: unknown) => {
    original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  set("indexedDB", {
    open: () => {
      const request: { result: typeof database; onsuccess?: () => void } = { result: database };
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
  set("addEventListener", (type: string, listener: () => void) => listeners.set(type, listener));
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
  set(
    "WebSocket",
    class extends FakeSocket {
      constructor() {
        super();
        opened.push(this);
      }
    },
  );
  const time = new FakeTime();
  try {
    await check({
      time,
      async socket() {
        for (let i = 0; i < 100 && !opened[0]?.onopen; i++) await time.runMicrotasks();
        const socket = opened.shift();
        assert(socket, "the app opened no socket");
        return socket;
      },
      fire: (type) => listeners.get(type)!(),
    });
  } finally {
    time.restore();
    for (const [name, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}
