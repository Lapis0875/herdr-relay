/**
 * herdr-relay service worker (scope `/herdr-relay/`), plain JS served from packages/web.
 *
 * - Offline shell: a start comes whole from the bridge or whole from the store (the app then shows its IndexedDB cache
 *   marked stale). The page is the bridge's when its answer starts within 3 s and is not 502, 503 or 504, which
 *   `tailscale serve` gives while the bridge is not running; a sleeping Mac gives none at all. Otherwise it is the kept
 *   page, and that page's files (app.js, app.css, the manifest, the icon) then come from the store without a request.
 *   Files of any other page follow the page's rule one by one: a bridge that goes away in the middle of a start leaves
 *   the rest to the store. So do those of a kept page the worker no longer knows: the browser names no client, or ended
 *   the worker in between. With nothing kept, the bridge's answer is taken however late and whatever it is.
 * - The store holds what the last page started with: an answer that was not used is not kept either (`app/update.ts`
 *   reads the running app's version there). A navigation's answer is kept as the page only when it is one: 200,
 *   same-origin, not redirected, `text/html`; any other answer (a script, an error page, a redirect) passes through
 *   uncached, so it can never replace the offline page. Other fonts and icons are cache-first.
 * - Never touched: `api/`, `ws`, `push/`, `assets/` (authenticated, live) and anything outside the scope.
 * - Web Push (D11): the bridge's payload `{title, body, tag, url, terminal, kind}` becomes a notification (a payload
 *   that is not JSON still shows one, with its text as the body: iOS and Chrome expect one for every push); tapping it
 *   focuses an open app page (which focuses the terminal) or opens `url` (`./?terminal=<address>`) in the scope.
 */

const VERSION = "2";
const SHELL_CACHE = `herdr-relay-shell-${VERSION}`;
const STATIC_CACHE = "herdr-relay-static-1";
const SHELL_FILES = ["./", "app.js", "app.css", "manifest.webmanifest", "icons/icon-192.png"];
const LIVE = /^(api\/|ws$|push\/|assets\/|dev\/)/;
const STATIC = /^(fonts|icons)\//;
/** How long the bridge's answer may take to start (its headers; the download has no limit) while a copy is kept. */
const ANSWER_MS = 3_000;
/** What `tailscale serve` or the bridge answers while nobody can be served. */
const AWAY = new Set([502, 503, 504]);
/** Client ids of the pages that came from the store. */
const keptPages = new Set();

const scope = new URL(self.registration.scope);
const rel = (
  url,
) => (url.origin === scope.origin && url.pathname.startsWith(scope.pathname)
  ? url.pathname.slice(scope.pathname.length)
  : null);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(SHELL_FILES.map((f) => new Request(new URL(f, scope), { cache: "reload" })));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith("herdr-relay-shell-") && key !== SHELL_CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

/** A navigation answer that may stand in for the page offline: the bridge's own HTML page, as served. */
function isPage(res) {
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  return res.status === 200 && res.type === "basic" && !res.redirected && type === "text/html";
}

/** The answer `asked` resolves to, or `null` when it fails or has not started after `ANSWER_MS`. */
function inTime(asked) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ANSWER_MS);
    const settle = (res) => {
      clearTimeout(timer);
      resolve(res);
    };
    asked.then(settle, () => settle(null));
  });
}

/** The bridge's answer, else the kept copy; `clientId`: the page this answer starts, if it is one. */
async function bridgeFirst(request, cacheKey, keep = (res) => res.ok, clientId = "") {
  const cache = await caches.open(SHELL_CACHE);
  const kept = async () => {
    const hit = await cache.match(cacheKey);
    if (hit && clientId) keptPages.add(clientId);
    return hit;
  };
  // Aborted once the kept copy is used: Chromium lets later requests for the same URL wait for one still open, so the
  // next start would miss the bridge too. (With a signal, a navigation reaches the bridge as a same-origin request.)
  const unused = new AbortController();
  const asked = fetch(request, { signal: unused.signal });
  const res = await inTime(asked);
  if (!res || AWAY.has(res.status)) {
    const hit = await kept();
    if (hit) {
      unused.abort();
      return hit;
    }
  }
  const used = res ?? await asked;
  if (keep(used)) {
    try {
      // Resolves once the body is complete.
      await cache.put(cacheKey, used.clone());
    } catch (e) {
      const hit = await kept();
      if (hit) return hit;
      throw e;
    }
  }
  return used;
}

/** A file of a page that came from the store: from there too, at once. */
async function keptFirst(cacheKey, otherwise) {
  const cache = await caches.open(SHELL_CACHE);
  return await cache.match(cacheKey) ?? await otherwise();
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) await cache.put(request, res.clone());
  return res;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const path = rel(url);
  if (path === null || LIVE.test(path)) return;
  if (req.mode === "navigate") {
    event.respondWith(bridgeFirst(req, new URL("./", scope).href, isPage, event.resultingClientId));
    return;
  }
  const shell = SHELL_FILES.includes(path);
  if (!shell && !STATIC.test(path)) return;
  const key = new URL(path, scope).href;
  const answer = () => (STATIC.test(path) ? cacheFirst(req) : bridgeFirst(req, key));
  event.respondWith(shell && keptPages.has(event.clientId) ? keptFirst(key, answer) : answer());
});

const text = (v) => (typeof v === "string" ? v : "");

self.addEventListener("push", (event) => {
  let data = {};
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") data = parsed;
    } catch {
      data = { body: event.data.text() };
    }
  }
  // `renotify` needs a non-empty tag.
  const tag = text(data.tag) || undefined;
  const options = {
    body: text(data.body),
    tag,
    renotify: tag !== undefined,
    icon: new URL("icons/icon-192.png", scope).href,
    badge: new URL("icons/badge-96.png", scope).href,
    data: { url: text(data.url) || "./", terminal: text(data.terminal) || null },
  };
  event.waitUntil(self.registration.showNotification(text(data.title) || "herdr-relay", options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  let target = new URL(text(data.url) || "./", scope);
  if (rel(target) === null) target = new URL("./", scope);
  const terminal = text(data.terminal) || null;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // The app's own page, not a dev page under the scope.
    const open = windows.find((c) => {
      const path = rel(new URL(c.url));
      return path !== null && !path.startsWith("dev/");
    });
    if (open) {
      try {
        await open.focus();
        open.postMessage({ type: "open", url: target.href, terminal });
        return;
      } catch {
        // The window could not be brought forward: open the app instead.
      }
    }
    await self.clients.openWindow(target.href);
  })());
});
