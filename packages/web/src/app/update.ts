/**
 * Keeps the running app the one the bridge serves. A kept app (`sw.js`) or a page left open over an update may be older
 * than the bridge and unable to read what it sends. The service worker's store holds the files the last page started
 * with, so the `etag` of its `app.js` is this page's version. Whenever a socket to the bridge opens, the app compares it
 * with the one the bridge serves now and loads the page again when they differ. It does not wait for the bridge's
 * `hello`: an app too old to read it would wait for ever.
 */

import { appUrl } from "./env.ts";

/** In `sessionStorage`, one per served version this browsing session has reloaded for. */
const TRIED_KEY = "herdr-relay.update.";
const HEAD_TIMEOUT_MS = 10_000;

/** The version of the kept `app.js`; `null` when none is kept or its bridge named no version. */
async function keptVersion(): Promise<string | null> {
  try {
    return (await caches.match(appUrl("app.js")))?.headers.get("etag") ?? null;
  } catch {
    // No Cache Storage here (not a secure context, private browsing).
    return null;
  }
}

async function loadServedApp(own: string): Promise<void> {
  try {
    // The service worker leaves HEAD requests to the network.
    const res = await fetch(appUrl("app.js"), {
      method: "HEAD",
      cache: "no-store",
      signal: AbortSignal.timeout(HEAD_TIMEOUT_MS),
    });
    const served = res.ok ? res.headers.get("etag") : null;
    if (!served || served === own) return;
    // The page may come from the store again: once per version, or it would reload for ever.
    if (sessionStorage.getItem(TRIED_KEY + served) !== null) return;
    sessionStorage.setItem(TRIED_KEY + served, "1");
    location.reload();
  } catch {
    // Not known now: the next socket that opens asks again.
  }
}

/**
 * Call once at boot, before the service worker is registered; resolves when this page's version is read and the kept
 * files may change.
 */
export async function followServedApp(): Promise<void> {
  const version = keptVersion();
  addEventListener("herdr-relay:open", () => {
    void version.then((own) => own === null ? undefined : loadServedApp(own));
  });
  await version;
}
