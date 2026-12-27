/**
 * The offline shell of the service worker (`sw.js`): which start of the app comes from the bridge and which from the
 * store. The real file runs in a small worker scope: Cache Storage, a bridge the test plays, and fake time.
 */

import { assertEquals, assertRejects } from "@std/assert";
import { FakeTime } from "@std/testing/time";

const source = await Deno.readTextFile(new URL("../sw.js", import.meta.url));
const SCOPE = "https://mac.example.ts.net/herdr-relay/";
const FILES = ["app.js", "app.css", "manifest.webmanifest"];
const ICON = "icons/icon-192.png";

type Answer = () => Response | Promise<Response>;
type Handler = (event: Record<string, unknown>) => void;

/** One cache: `put` reads the whole body first and stores nothing when it breaks off, as browsers do. */
class FakeCache {
  readonly #kept = new Map<string, { body: ArrayBuffer; init: ResponseInit }>();
  static key(request: string | { url: string }): string {
    return typeof request === "string" ? request : request.url;
  }
  async put(request: string | { url: string }, res: Response): Promise<void> {
    const body = await res.arrayBuffer();
    this.#kept.set(FakeCache.key(request), { body, init: { status: res.status, headers: res.headers } });
  }
  match(request: string | { url: string }): Promise<Response | undefined> {
    const hit = this.#kept.get(FakeCache.key(request));
    return Promise.resolve(hit && new Response(hit.body, hit.init));
  }
  async addAll(requests: { url: string }[], fetch: (r: { url: string }) => Promise<Response>): Promise<void> {
    for (const r of requests) await this.put(r, await fetch(r));
  }
}

class Worker {
  readonly #handlers = new Map<string, Handler>();
  readonly #caches = new Map<string, FakeCache>();
  /** Paths asked of the bridge, in order. */
  readonly asked: string[] = [];
  /** Paths whose request the worker gave up. */
  readonly aborted: string[] = [];
  /** What the bridge answers to a path. */
  bridge: (path: string) => Response | Promise<Response> = () => Promise.reject(new TypeError("no network"));
  constructor(readonly time: FakeTime) {
    this.restart();
  }

  /** Runs the file anew over the same store, as a browser does after it ended an idle worker. */
  restart(): void {
    this.#handlers.clear();
    const fetch = async (request: { url: string }, init?: { signal: AbortSignal }) => {
      const path = request.url.slice(SCOPE.length);
      this.asked.push(path);
      const { promise, reject } = Promise.withResolvers<never>();
      init?.signal.addEventListener("abort", () => {
        this.aborted.push(path);
        reject(init.signal.reason);
      });
      return await Promise.race([promise, this.bridge(path)]);
    };
    const caches = {
      open: (name: string) => {
        const cache = this.#caches.get(name) ?? new FakeCache();
        this.#caches.set(name, cache);
        return Promise.resolve({
          put: cache.put.bind(cache),
          match: cache.match.bind(cache),
          addAll: (requests: { url: string }[]) => cache.addAll(requests, fetch),
        });
      },
      keys: () => Promise.resolve([...this.#caches.keys()]),
      delete: (name: string) => Promise.resolve(this.#caches.delete(name)),
    };
    const self = {
      registration: { scope: SCOPE },
      addEventListener: (type: string, handler: Handler) => this.#handlers.set(type, handler),
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    };
    new Function("self", "caches", "fetch", source)(self, caches, fetch);
  }

  /** The worker's answer to a request; `null` when it leaves the request to the browser. */
  request(path: string, more: Record<string, unknown> = {}, method = "GET"): Promise<Response> | null {
    let answer: Promise<Response> | null = null;
    const { mode = "no-cors", ...ids } = more;
    this.#handlers.get("fetch")!({
      request: { url: SCOPE + path, method, mode },
      clientId: "",
      resultingClientId: "",
      ...ids,
      respondWith: (r: Promise<Response>) => (answer = r),
    });
    return answer;
  }
  page(id = ""): Promise<Response> {
    return this.request("", { mode: "navigate", resultingClientId: id })!;
  }
  file(path: string, id = ""): Promise<Response> {
    return this.request(path, { clientId: id })!;
  }
  async install(): Promise<void> {
    let done: Promise<unknown> = Promise.resolve();
    this.#handlers.get("install")!({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  }
  /** A whole start from the bridge that serves `version`; the store holds it afterwards. */
  async start(version: string): Promise<void> {
    this.bridge = serves(version);
    assertEquals(await text(this.page(version)), `${version} page`);
    for (const f of FILES) assertEquals(await text(this.file(f, version)), `${version} ${f}`);
    this.asked.length = 0;
  }
}

const text = async (res: Promise<Response>) => await (await res).text();

/** An answer as `fetch` gives it: same-origin (`basic`), HTML for the page. */
function answer(path: string, body: BodyInit | null, status = 200): Response {
  const type = path === "" ? "text/html; charset=utf-8" : "text/plain";
  return Object.defineProperty(new Response(body, { status, headers: { "content-type": type } }), "type", {
    value: "basic",
  });
}
const serves = (version: string) => (path: string) => answer(path, `${version} ${path || "page"}`);
const after = (ms: number, then: Answer) => new Promise<void>((r) => setTimeout(r, ms)).then(then);

function test(name: string, fn: (w: Worker) => Promise<void>): void {
  Deno.test(name, async () => {
    const time = new FakeTime();
    try {
      await fn(new Worker(time));
    } finally {
      time.restore();
    }
  });
}

/** The ways the Mac is away: how the bridge answers, and how long the page may take then. */
const AWAY: Record<string, { bridge: Answer; within: number }> = {
  "502": { bridge: () => new Response(null, { status: 502 }), within: 0 },
  "503": { bridge: () => new Response("Tailscale is not running on the Mac\n", { status: 503 }), within: 0 },
  "504": { bridge: () => new Response(null, { status: 504 }), within: 0 },
  "no network": { bridge: () => Promise.reject(new TypeError("no network")), within: 0 },
  "no answer": { bridge: () => new Promise(() => {}), within: 3_000 },
};

test("a start the bridge answers comes from it, and the store then holds that start", async (w) => {
  await w.start("old");
  w.bridge = serves("new");
  assertEquals(await text(w.page("a")), "new page");
  for (const f of FILES) assertEquals(await text(w.file(f, "a")), `new ${f}`);
  assertEquals(w.asked, ["", ...FILES]);
  w.bridge = AWAY["502"].bridge;
  assertEquals(await text(w.page("b")), "new page");
  for (const f of FILES) assertEquals(await text(w.file(f, "b")), `new ${f}`);
});

for (const [why, { bridge, within }] of Object.entries(AWAY)) {
  test(`the Mac is away (${why}): the kept page, then its files without a request`, async (w) => {
    w.bridge = serves("old");
    await w.install();
    w.asked.length = 0;
    w.bridge = bridge;
    const page = w.page("kept");
    if (within > 0) {
      let answered = false;
      void page.then(() => (answered = true));
      await w.time.tickAsync(within - 1);
      assertEquals(answered, false);
      await w.time.tickAsync(1);
    }
    assertEquals(await text(page), "old page");
    assertEquals(w.asked, [""]);
    // The bridge is back in between: this start stays whole, as it began.
    w.bridge = serves("new");
    for (const f of [...FILES, ICON]) assertEquals(await text(w.file(f, "kept")), `old ${f}`);
    assertEquals(w.asked, [""]);
    // The next start is the bridge's again, whatever happened to the page before it.
    assertEquals(await text(w.page("next")), "new page");
    for (const f of FILES) assertEquals(await text(w.file(f, "next")), `new ${f}`);
  });
}

test("an answer that comes after the limit is not stored, and its request is not left open", async (w) => {
  await w.start("old");
  w.bridge = (path) => after(3_500, () => serves("new")(path));
  const page = w.page("a");
  await w.time.tickAsync(3_000);
  assertEquals(await text(page), "old page");
  assertEquals(w.aborted, [""]);
  await w.time.tickAsync(500);
  w.bridge = AWAY["502"].bridge;
  assertEquals(await text(w.page("b")), "old page");
});

test("the limit is for the start of an answer, not for its download", async (w) => {
  await w.start("old");
  w.bridge = (path) =>
    after(2_900, () =>
      answer(
        path,
        new ReadableStream({
          start(c) {
            setTimeout(() => {
              c.enqueue(new TextEncoder().encode(`new ${path}`));
              c.close();
            }, 20_000);
          },
        }),
      ));
  const file = w.file("app.js", "a");
  await w.time.tickAsync(2_900);
  await w.time.tickAsync(20_000);
  assertEquals(await text(file), "new app.js");
  w.bridge = AWAY["502"].bridge;
  assertEquals(await text(w.file("app.js", "b")), "new app.js");
});

test("an answer that breaks off is replaced by the kept copy, and a page then gets its kept files", async (w) => {
  await w.start("old");
  w.bridge = (path) =>
    answer(
      path,
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode("ne"));
          c.error(new TypeError("connection lost"));
        },
      }),
    );
  assertEquals(await text(w.file("app.js", "a")), "old app.js");
  assertEquals(await text(w.page("b")), "old page");
  w.asked.length = 0;
  for (const f of FILES) assertEquals(await text(w.file(f, "b")), `old ${f}`);
  assertEquals(w.asked, []);
});

test("without client ids, or after a restart of the worker, files are answered within the limit too", async (w) => {
  await w.start("old");
  const starts = {
    "no ids": async () => {
      const page = w.page();
      await w.time.tickAsync(3_000);
      assertEquals(await text(page), "old page");
      return "";
    },
    "restarted": async () => {
      const page = w.page("a");
      await w.time.tickAsync(3_000);
      assertEquals(await text(page), "old page");
      w.restart();
      return "a";
    },
  };
  for (const [why, start] of Object.entries(starts)) {
    w.bridge = AWAY["no answer"].bridge;
    const id = await start();
    const files = FILES.map((f) => w.file(f, id));
    await w.time.tickAsync(3_000);
    assertEquals(await Promise.all(files.map(text)), FILES.map((f) => `old ${f}`), why);
    w.bridge = AWAY["502"].bridge;
    assertEquals(await text(w.file("app.js", id)), "old app.js", why);
  }
});

test("with nothing kept, the bridge's answer is taken however late and whatever it is", async (w) => {
  w.bridge = AWAY["502"].bridge;
  const refused = await w.page("a");
  assertEquals(refused.status, 502);
  w.bridge = AWAY["no network"].bridge;
  await assertRejects(() => w.page("b"), TypeError);
  w.bridge = (path) => after(60_000, () => answer(path, `new ${path || "page"}`));
  const page = w.page("c");
  await w.time.tickAsync(60_000);
  assertEquals(await text(page), "new page");
  assertEquals(w.aborted, []);
  w.bridge = AWAY["502"].bridge;
  assertEquals(await text(w.page("d")), "new page");
});

test("the bridge's refusals pass through and do not replace the page", async (w) => {
  await w.start("old");
  for (const status of [401, 403, 404, 421, 500]) {
    w.bridge = (path) => answer(path, `refused ${status}`, status);
    for (const res of [await w.page("a"), await w.file("app.js", "a")]) {
      assertEquals([res.status, await res.text()], [status, `refused ${status}`]);
    }
  }
  w.bridge = AWAY["502"].bridge;
  assertEquals(await text(w.page("b")), "old page");
  assertEquals(await text(w.file("app.js", "b")), "old app.js");
});

test("HEAD and live paths are never the worker's, also for a page from the store", async (w) => {
  await w.start("old");
  w.bridge = AWAY["502"].bridge;
  await w.page("kept");
  assertEquals(w.request("app.js", { clientId: "kept" }, "HEAD"), null);
  for (const path of ["api/hello", "ws", "push/key", "assets/x.svg"]) {
    assertEquals(w.request(path, { clientId: "kept" }), null, path);
  }
});
