/**
 * Offline cache (SECURITY.md §2 "Offline/reconnect"): the last bridge hello (layout, ScreenGraph, theme), live state
 * and view trees in IndexedDB, so a reopened app shows the last known screen greyed with "stale since HH:MM" until the
 * socket is back. The session's open overlays are kept with them, to resume it, but not shown before that. One record,
 * replaced at most once a second while live, and on `pagehide`.
 */

import {
  BridgeHelloSchema,
  definition,
  type ElementNode,
  type JsonValue,
  type Overlay,
  pruneToSchema,
  type ScreenGraph,
  validate,
} from "@herdr-relay/protocol";
import type { HeldHello, LiveState } from "./store.ts";

const DB_NAME = "herdr-relay";
const STORE = "cache";
const KEY = "last";
const VERSION = 1;

export interface CacheRecord {
  v: typeof VERSION;
  /** When the data was last confirmed by the bridge (epoch ms). */
  receivedAt: number;
  /** Saved as held (with `compat.impact` once a `compat` message came); loaded as the bridge's `hello`, without it. */
  hello: HeldHello;
  graph: ScreenGraph;
  live: LiveState | null;
  views: Record<string, ElementNode>;
  /** Open in the session; `AppState.stale` holds them until the bridge resumes it. */
  overlays: readonly Overlay[];
  /**
   * The next page asks to resume from here, so the record holds all the session sent up to it. Null when that is not
   * sure: this page could not read some of it (a newer one might, and a resume would not bring it again), or an earlier
   * build saved the record.
   */
  seq: number | null;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  dbPromise = promise;
  promise.catch(() => (dbPromise = null));
  if (typeof indexedDB === "undefined") {
    reject(new Error("IndexedDB is not available"));
    return promise;
  }
  const req = indexedDB.open(DB_NAME, VERSION);
  req.onupgradeneeded = () => {
    if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  return promise;
}

async function run<T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const tx = db.transaction(STORE, mode);
  const req = body(tx.objectStore(STORE));
  tx.oncomplete = () => resolve(req.result);
  tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
  tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  return await promise;
}

/**
 * The cached record, or `null` when there is none or it does not match this build's protocol. Properties `hello` does
 * not declare (a newer bridge's, and `compat.impact`) are dropped first, and the record keeps the rest.
 */
export async function loadCache(): Promise<CacheRecord | null> {
  try {
    const rec = await run("readonly", (s) => s.get(KEY)) as CacheRecord | undefined;
    if (!rec || rec.v !== VERSION || typeof rec.receivedAt !== "number") return null;
    const pruned = pruneToSchema(BridgeHelloSchema.json, rec.hello as unknown as JsonValue, definition).value;
    const hello = validate(BridgeHelloSchema, pruned);
    if (!hello.ok || !rec.graph || typeof rec.views !== "object") return null;
    rec.hello = hello.value;
    // An earlier build saved no overlays, nor did it note what it could not read: nobody knows what is missing.
    return rec.overlays ? rec : { ...rec, overlays: [], seq: null };
  } catch {
    return null;
  }
}

export async function saveCache(rec: CacheRecord): Promise<void> {
  try {
    await run("readwrite", (s) => s.put(rec, KEY));
  } catch {
    // Private browsing or quota: the app works without the cache.
  }
}

/** Forgets everything (device unpaired or revoked). */
export async function clearCache(): Promise<void> {
  try {
    await run("readwrite", (s) => s.delete(KEY));
  } catch {
    // nothing cached
  }
}
