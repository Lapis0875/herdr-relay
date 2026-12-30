/**
 * Just enough browser for tests of the app's connection (`src/app/client.ts`, `src/app/cache.ts`): an IndexedDB with
 * the one cached record, a bridge that lets this device in unless the test says otherwise, and sockets whose other end
 * the test plays. Time is fake: a timer the app set fires when the test ticks to it, and none is left for the next test.
 * Nothing is drawn.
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
  onmessage?: (event: { data: string | ArrayBuffer }) => void;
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
  /** The bridge sends a binary frame. */
  receiveBytes(bytes: Uint8Array<ArrayBuffer>): void {
    this.onmessage!({ data: bytes.buffer });
  }
}

export interface FakeBrowser {
  time: FakeTime;
  /** Resolves to the next socket the app opens, once the app waits for it to open. */
  socket(): Promise<FakeSocket>;
  /** Fires a `window` event (`pagehide`) or the document's `visibilitychange`. */
  fire(type: string): void;
  /** The page is shown or hidden. */
  show(visible: boolean): void;
  /** The bridge's HTTP answers, by path below the mount (`api/hello`). A test replaces it to refuse or be away. */
  answer: (path: string, init?: RequestInit) => Response | Promise<Response>;
  /** What the app asked of the bridge, and when (ms since the browser opened). */
  readonly requests: { at: number; request: string }[];
  /** The service worker's kept `app.js`. */
  kept: Response | undefined;
  /** How often the page wrote its cache. */
  readonly saves: number;
  /** How often the page was loaded again. */
  readonly reloads: number;
}

const admit = (path: string) => Response.json(path === "api/hello" ? { via: "local" } : { ticket: "ticket" });

/** The cached record. `cache.ts` keeps the database it opened, so every test of a file sees this one. */
let record: unknown;
let saves = 0;
const database = {
  transaction() {
    const tx: { oncomplete?: () => void; objectStore: () => unknown } = {
      objectStore: () => ({
        get: () => ({ result: structuredClone(record) }),
        put: (value: unknown) => {
          record = structuredClone(value);
          saves++;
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
  saves = 0;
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
  let reloads = 0;
  set("location", { origin: "http://127.0.0.1", reload: () => reloads++ });
  const session = new Map<string, string>();
  set("sessionStorage", {
    getItem: (key: string) => session.get(key) ?? null,
    setItem: (key: string, value: string) => session.set(key, value),
  });
  set("localStorage", { getItem: () => "device" });
  set("innerWidth", 1280);
  set("innerHeight", 800);
  set("devicePixelRatio", 1);
  set("matchMedia", () => ({ matches: true }));
  const listen = (type: string, listener: () => void) => listeners.set(type, listener);
  set("addEventListener", listen);
  set("dispatchEvent", (event: Event) => listeners.get(event.type)?.());
  const page = {
    addEventListener: listen,
    querySelector: () => null,
    documentElement: { style: { setProperty() {}, removeProperty() {} }, dataset: {} },
    visibilityState: "visible",
  };
  set("document", page);
  set("fetch", async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace("/herdr-relay/", "");
    browser.requests.push({ at: Date.now() - openedAt, request: `${init?.method ?? "GET"} ${path}` });
    return await browser.answer(path, init);
  });
  set("caches", {
    match: (url: string) => Promise.resolve(url.endsWith("/herdr-relay/app.js") ? browser.kept?.clone() : undefined),
  });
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
  const openedAt = Date.now();
  const browser: FakeBrowser = {
    time,
    async socket() {
      for (let i = 0; i < 100 && !opened[0]?.onopen; i++) await time.runMicrotasks();
      const socket = opened.shift();
      assert(socket, "the app opened no socket");
      return socket;
    },
    fire: (type) => listeners.get(type)!(),
    show: (visible) => {
      page.visibilityState = visible ? "visible" : "hidden";
      listeners.get("visibilitychange")!();
    },
    answer: admit,
    requests: [],
    kept: undefined,
    get saves() {
      return saves;
    },
    get reloads() {
      return reloads;
    },
  };
  try {
    await check(browser);
  } finally {
    time.restore();
    for (const [name, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}
