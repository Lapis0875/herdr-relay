/**
 * Herdr's shipped mods told from edited copies as Herdr itself tells them (PROFILES.md §5): a folder that
 * `<appHome>/installed.json` lists, whose files on disk are exactly the listed ones, each with the listed hash
 * (upstream `src/mods.rs` `as_shipped`, v0.1.21). `profiles.ts` gives such a folder the built-in
 * {@link AUTO_SHIPPED_PROFILE_ID} profile when no profile names it; a folder that does not verify gets nothing from
 * here.
 *
 * Stricter than Herdr: only folders and regular files count (a link anywhere fails), the folder must be its own real
 * path directly under the real `mods/`, every listed path must be a plain relative path, and every read is bounded by
 * {@link SHIPPED_LIMITS}. Any miss, and any error, fails. Herdr's hash is 64-bit FNV-1a, which is not
 * collision-resistant: it tells Herdr's bytes from an edit, not from a forgery by someone who can write the app home
 * (who can already name a folder `files`).
 */

import { join } from "@std/path";

/** Bounds of one verification; anything past them fails. */
export const SHIPPED_LIMITS = {
  /** `<appHome>/installed.json`. */
  installedBytes: 1 << 20,
  /** Files one folder lists. */
  files: 512,
  /** One listed file. */
  fileBytes: 8 << 20,
  /** All listed files of one folder. */
  totalBytes: 16 << 20,
  /** Directory entries one walk reads, dot-names and the editor helpers included. */
  entries: 4096,
} as const;

/** The built-in profile a verified folder gets when no profile names it. */
export const AUTO_SHIPPED_PROFILE_ID = "herdr-shipped";

/** A mod folder name `installed.json` may list (its `layout:<name>` entries never match). */
const SHIPPED_FOLDER = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
/** Herdr's per-file hash as `installed.json` holds it. */
const SHIPPED_HASH = /^[0-9a-f]{16}$/;
/** Editor helpers gpui-shell writes into a mod folder when it loads it: not Herdr's files unless listed. */
const EDITOR_HELPERS: ReadonlySet<string> = new Set(["gpui-kit.d.ts", "jsconfig.json"]);
/** Longest piece of a listed or found path a reason quotes. */
const SHOWN_MAX = 128;

/**
 * 64-bit FNV-1a of `bytes` as 16 lowercase hex digits (offset basis 0xcbf29ce484222325, prime 0x100000001b3): Herdr's
 * `fingerprint` (upstream `src/mods.rs`). Computed on two 32-bit halves, h·prime = h·0x1b3 + (h << 40) mod 2^64, with
 * every intermediate below 2^53.
 */
export function fnv1a64(bytes: Uint8Array): string {
  let hi = 0xcbf29ce4;
  let lo = 0x84222325;
  for (let i = 0; i < bytes.length; i++) {
    lo = (lo ^ bytes[i]) >>> 0;
    const low = lo * 0x1b3;
    hi = (hi * 0x1b3 + Math.floor(low / 0x100000000) + ((lo << 8) >>> 0)) >>> 0;
    lo = low >>> 0;
  }
  return hi.toString(16).padStart(8, "0") + lo.toString(16).padStart(8, "0");
}

export type ShippedCheck = { ok: true } | { ok: false; reason: string };

/**
 * Whether `<appHomeReal>/mods/<folder>` holds exactly the files `listed` (its `installed.json` entry: path → hash)
 * names, as Herdr installed them. `appHomeReal` must be the app home's real path. Never throws: an error fails.
 */
export async function verifyShippedFolder(
  appHomeReal: string,
  folder: string,
  listed: Readonly<Record<string, string>>,
): Promise<ShippedCheck> {
  try {
    return await verifyFolder(appHomeReal, folder, listed);
  } catch (e) {
    return { ok: false, reason: `cannot be read (${e instanceof Error ? e.name : "error"})` };
  }
}

async function verifyFolder(
  appHomeReal: string,
  folder: string,
  listed: Readonly<Record<string, string>>,
): Promise<ShippedCheck> {
  if (typeof folder !== "string" || !SHIPPED_FOLDER.test(folder)) return failed("not a mod folder name");
  if (typeof listed !== "object" || listed === null || Array.isArray(listed)) {
    return failed("installed.json lists no files for it");
  }
  const paths = Object.keys(listed);
  if (paths.length < 1 || paths.length > SHIPPED_LIMITS.files) {
    return failed(`installed.json lists ${paths.length} files for it (1 to ${SHIPPED_LIMITS.files})`);
  }
  for (const path of paths) {
    // A relative `/`-separated path with no empty, dot-leading (`.`, `..`, `.git`), backslash or NUL segment.
    if (!path.split("/").every((s) => s !== "" && !s.startsWith(".") && !s.includes("\\") && !s.includes("\0"))) {
      return failed(`installed.json lists ${shown(path)}, which is not a plain relative path`);
    }
    const hash = listed[path];
    if (typeof hash !== "string" || !SHIPPED_HASH.test(hash)) {
      return failed(`installed.json lists no valid hash for ${shown(path)}`);
    }
  }
  const dir = join(appHomeReal, "mods", folder);
  const st = await Deno.lstat(dir);
  if (st.isSymlink || !st.isDirectory) return failed("not a folder");
  if (await Deno.realPath(dir) !== dir) return failed("not its own real path under the app home's mods folder");

  // Herdr's walk: dot-names skipped, the editor helpers dropped unless listed; then the found set must be the listed
  // set. Found files are checked as they come, so no more than the listed ones are kept.
  const want = new Set(paths);
  const found = new Map<string, Deno.FileInfo>();
  const pending = [""];
  let entries = 0;
  let total = 0;
  while (pending.length > 0) {
    const rel = pending.pop() as string;
    for await (const e of Deno.readDir(rel === "" ? dir : join(dir, rel))) {
      if (++entries > SHIPPED_LIMITS.entries) return failed(`over ${SHIPPED_LIMITS.entries} entries`);
      if (e.name.startsWith(".")) continue;
      const path = rel === "" ? e.name : `${rel}/${e.name}`;
      const info = await Deno.lstat(join(dir, path));
      if (info.isDirectory) {
        pending.push(path);
        continue;
      }
      if (!info.isFile) return failed(`${shown(path)} is ${info.isSymlink ? "a link" : "not a file or folder"}`);
      if (rel === "" && EDITOR_HELPERS.has(e.name) && !want.has(path)) continue;
      if (!want.has(path)) return failed(`${shown(path)} is not a file Herdr installed`);
      if (info.size > SHIPPED_LIMITS.fileBytes) {
        return failed(`${shown(path)} is over ${SHIPPED_LIMITS.fileBytes} bytes`);
      }
      total += info.size;
      if (total > SHIPPED_LIMITS.totalBytes) return failed(`its files are over ${SHIPPED_LIMITS.totalBytes} bytes`);
      found.set(path, info);
    }
  }
  const missing = paths.find((p) => !found.has(p));
  if (missing !== undefined) return failed(`${shown(missing)} is missing`);
  for (const [path, info] of found) {
    const bytes = await readExactly(join(dir, path), info);
    if (bytes === null) return failed(`${shown(path)} changed while it was read`);
    if (fnv1a64(bytes) !== listed[path]) return failed(`${shown(path)} differs from what Herdr installed`);
  }
  return { ok: true };
}

/** What {@link ShippedFolders} last found for one folder. */
interface ShippedOutcome {
  ok: boolean;
  /** Why not (empty when `ok`). */
  reason: string;
  /** Whether `installed.json` lists the folder. */
  listed: boolean;
}

/**
 * The folders found to be Herdr's own copy of a shipped mod (the profiles' lookup, `ProfileSet.useShipped`). Each
 * {@link verify} reads `installed.json` again; a result is kept until the next one for that folder. Checks of one
 * folder run one after another in call order, so a result is only ever replaced by a newer check's. Logs a folder that
 * stops matching, one `installed.json` lists that does not match (once per reason), and one that matches again; a
 * folder `installed.json` does not list is not logged, and an unusable `installed.json` is logged once per reason (in
 * the order the reads started).
 */
export class ShippedFolders {
  readonly #appHome: string;
  readonly #log: (line: string) => void;
  readonly #results = new Map<string, ShippedOutcome>();
  /** Per folder, the end of its last queued check (never rejects); removed once nothing is queued. */
  readonly #queued = new Map<string, Promise<unknown>>();
  #installedProblem: string | null = null;
  /** `installed.json` reads started, and the newest one whose outcome `#installedProblem` holds. */
  #installedReads = 0;
  #installedApplied = 0;

  constructor(o: { appHome: string; log(line: string): void }) {
    this.#appHome = o.appHome;
    this.#log = (line) => o.log(line);
  }

  /** Verifies `folder` against `installed.json` (after any check of it already running) and keeps the result. */
  async verify(folder: string): Promise<boolean> {
    return (await this.#inOrder(folder)).now;
  }

  /** The last result for `folder`; false before any. */
  has(folder: string): boolean {
    return this.#results.get(folder)?.ok === true;
  }

  /**
   * Verifies every folder verified before again; returns those whose result this refresh changed (compared with the
   * result just before its own check of the folder, which may be a concurrent {@link verify}'s).
   */
  async refresh(): Promise<string[]> {
    const changed: string[] = [];
    for (const folder of [...this.#results.keys()]) {
      const { was, now } = await this.#inOrder(folder);
      if (now !== was) changed.push(folder);
    }
    return changed;
  }

  /** Queues a check of `folder` behind the ones already queued for it; `was` is the result it replaced. */
  #inOrder(folder: string): Promise<{ was: boolean; now: boolean }> {
    const run = (this.#queued.get(folder) ?? Promise.resolve()).then(() => this.#verifyNow(folder));
    const tail = run.catch(() => {});
    this.#queued.set(folder, tail);
    tail.then(() => {
      if (this.#queued.get(folder) === tail) this.#queued.delete(folder);
    });
    return run;
  }

  async #verifyNow(folder: string): Promise<{ was: boolean; now: boolean }> {
    const outcome = await this.#check(folder);
    const prev = this.#results.get(folder);
    this.#results.set(folder, outcome);
    if (outcome.ok) {
      if (prev !== undefined && !prev.ok) this.#log(`mods/${folder}: as Herdr installed it again (installed.json)`);
    } else if (prev?.ok === true || (outcome.listed && outcome.reason !== prev?.reason)) {
      this.#log(`mods/${folder}: ${outcome.reason}; not taken as Herdr's own copy`);
    }
    return { was: prev?.ok === true, now: outcome.ok };
  }

  async #check(folder: string): Promise<ShippedOutcome> {
    if (!SHIPPED_FOLDER.test(folder)) return { ok: false, reason: "not a mod folder name", listed: false };
    const read = ++this.#installedReads;
    const installed = await readInstalled(this.#appHome);
    // Checks of other folders read it too, and may finish out of order: only a newer read changes what was logged.
    if (read > this.#installedApplied) {
      this.#installedApplied = read;
      const problem = installed.ok ? null : installed.reason;
      if (problem !== null && problem !== this.#installedProblem) {
        this.#log(`${problem}: no mod folder is taken as Herdr's own copy`);
      }
      this.#installedProblem = problem;
    }
    if (!installed.ok) return { ok: false, reason: installed.reason, listed: false };
    if (!Object.hasOwn(installed.value, folder)) {
      return { ok: false, reason: "installed.json does not list it", listed: false };
    }
    const entry = installed.value[folder] as Readonly<Record<string, string>>;
    const check = await verifyShippedFolder(installed.appHomeReal, folder, entry);
    return check.ok ? { ok: true, reason: "", listed: true } : { ok: false, reason: check.reason, listed: true };
  }
}

type Installed =
  | { ok: true; appHomeReal: string; value: Readonly<Record<string, unknown>> }
  | { ok: false; reason: string };

/** `<appHome>/installed.json` (a regular file, at most {@link SHIPPED_LIMITS}.installedBytes) as an object. */
async function readInstalled(appHome: string): Promise<Installed> {
  try {
    const appHomeReal = await Deno.realPath(appHome);
    const path = join(appHomeReal, "installed.json");
    const info = await Deno.lstat(path);
    if (!info.isFile) return { ok: false, reason: "installed.json is not a regular file" };
    if (info.size > SHIPPED_LIMITS.installedBytes) {
      return { ok: false, reason: `installed.json is over ${SHIPPED_LIMITS.installedBytes} bytes` };
    }
    const bytes = await readExactly(path, info);
    if (bytes === null) return { ok: false, reason: "installed.json changed while it was read" };
    let value: unknown;
    try {
      value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      return { ok: false, reason: "installed.json is not JSON" };
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return { ok: false, reason: "installed.json is not an object" };
    }
    return { ok: true, appHomeReal, value: value as Record<string, unknown> };
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return { ok: false, reason: "no installed.json" };
    return { ok: false, reason: `installed.json cannot be read (${e instanceof Error ? e.name : "error"})` };
  }
}

/**
 * The bytes of the regular file `info` (its `lstat`) describes, read from the open handle; null when `path` is no
 * longer that file (another inode or size, or no longer a regular file) or its size changed while it was read.
 */
async function readExactly(path: string, info: Deno.FileInfo): Promise<Uint8Array | null> {
  const file = await Deno.open(path, { read: true });
  try {
    const st = await file.stat();
    if (!st.isFile || st.size !== info.size || st.ino !== info.ino || st.dev !== info.dev) return null;
    const buf = new Uint8Array(info.size + 1);
    let n = 0;
    while (n < buf.length) {
      const got = await file.read(buf.subarray(n));
      if (got === null) break;
      n += got;
    }
    return n === info.size ? buf.subarray(0, n) : null;
  } finally {
    file.close();
  }
}

function shown(path: string): string {
  return JSON.stringify(path.length > SHOWN_MAX ? `${path.slice(0, SHOWN_MAX)}…` : path);
}

function failed(reason: string): ShippedCheck {
  return { ok: false, reason };
}
