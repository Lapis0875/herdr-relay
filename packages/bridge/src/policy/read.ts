/**
 * Read policy (POLICY.md §2.1, §2.2; PROFILES.md): what `herdr.readTextFile`, `watchFolder`, exec `cwd`/`-C`/script/
 * picture paths and the static asset route may touch. Read roots are per mod folder: its own folder, `data/<folder>`
 * and (unless its profile says otherwise) the space folders, plus the patterns its profile names. Migrated from
 * the Deno spike's `policyRead`: lexical check under a root, then `realPath`, then the real
 * path under a real root; never trust the lexical form alone. Whatever the roots, nothing under the bridge's deny list
 * (at any path it can be reached by, {@link DeniedPaths}) is read on a mod's behalf.
 */

import { basename, dirname, extname, join, SEPARATOR } from "@std/path";
import type { PolicyProfile } from "@herdr-relay/protocol";
import { refuse } from "./decision.ts";
import { isPermissionError, lexical, realPathOrNull, relativeInside, resolveReal, within } from "./paths.ts";

/** `<appHome>/cockpit.json` as `cockpit app install` writes it (read by the bridge itself, never trusted from mods). */
export interface CockpitInstall {
  bin?: string;
  cache?: string;
  home?: string;
  version?: string;
  env?: Record<string, string>;
}

/**
 * One read root. `dir`: the folder and everything under it; `file`: exactly that file; `glob`: the entries of the
 * folder `path` whose name matches `name` (`*` = any characters but `/`).
 */
export interface ReadRootSpec {
  path: string;
  kind: "dir" | "file" | "glob";
  /** `glob` only: the entry name pattern. */
  name?: string;
}

/** The bridge's deny list at every path it can be reached by (`DenyListTargets`, `./scripts.ts`). */
export interface DeniedPaths {
  /** Every path of the list; null while unknown (then any path may be one of them, and nothing is read). */
  current(): Promise<readonly string[] | null>;
}

export interface ReadRootsInput {
  /** The user's `$HOME`. */
  home: string;
  /** `<appHome>` as configured (`~/.config/herdr-app` or `HERDR_APP_HOME`); may itself be a symlink. */
  appHome: string;
  /** Every `spaces[].folder` of the core `herdr-app` document (refreshed on `doc` events). */
  spaceFolders: readonly string[];
  /** Parsed `<appHome>/cockpit.json`, or null when cockpit is not installed (`$cockpit.cache`/`$cockpit.home`). */
  cockpit: CockpitInstall | null;
  /** The bridge's deny list; the bridge always gives it (absent: a test of the roots alone checks none). */
  denied?: DeniedPaths;
}

/** A profile path pattern (validated by the profile schema) under `base`, with `{folder}` substituted. */
function patternRoot(base: string, pattern: string, folder: string): ReadRootSpec {
  const parts = pattern.replaceAll("{folder}", folder).split("/").filter((s) => s !== "");
  const last = parts.at(-1) ?? "**";
  if (last === "**") return { kind: "dir", path: join(base, ...parts.slice(0, -1)) };
  if (last.includes("*")) return { kind: "glob", path: join(base, ...parts.slice(0, -1)), name: last };
  return { kind: "file", path: join(base, ...parts) };
}

/** An `extra` path under its base (`~/`, `/`, `$cockpit.cache/`, `$cockpit.home/`); null while the base is unknown. */
function extraRoot(input: ReadRootsInput, path: string, folder: string): ReadRootSpec | null {
  const slash = path.indexOf("/");
  const bases: Readonly<Record<string, unknown>> = {
    "": "/",
    "~": input.home,
    "$cockpit.cache": input.cockpit?.cache,
    "$cockpit.home": input.cockpit?.home,
  };
  const head = path.slice(0, slash);
  const base = Object.hasOwn(bases, head) ? bases[head] : null;
  return typeof base === "string" && base.startsWith("/") ? patternRoot(base, path.slice(slash + 1), folder) : null;
}

/**
 * The read roots of mod folder `folder` under `profile`: `<appHome>/mods/<folder>`, `<appHome>/data/<folder>`, every
 * space folder unless `reads.spaces` is false, then `reads.appHome` (relative to appHome) and `reads.extra`.
 */
export function folderRootSpecs(input: ReadRootsInput, folder: string, profile: PolicyProfile): ReadRootSpec[] {
  const specs: ReadRootSpec[] = [
    { path: join(input.appHome, "mods", folder), kind: "dir" },
    { path: join(input.appHome, "data", folder), kind: "dir" },
  ];
  if (profile.reads?.spaces !== false) {
    for (const space of input.spaceFolders) if (space.startsWith("/")) specs.push({ path: space, kind: "dir" });
  }
  for (const p of profile.reads?.appHome ?? []) specs.push(patternRoot(input.appHome, p, folder));
  for (const p of profile.reads?.extra ?? []) {
    const spec = extraRoot(input, p, folder);
    if (spec !== null) specs.push(spec);
  }
  const seen = new Set<string>();
  return specs.map((s) => ({ ...s, path: lexical(s.path, "/") })).filter((s) => {
    const key = `${s.kind}\0${s.path}\0${s.name ?? ""}`;
    return !seen.has(key) && seen.add(key);
  });
}

/** What `profile` closes to mod folder `folder` whatever its roots: `reads.except` (relative to appHome). */
export function folderExceptSpecs(input: ReadRootsInput, folder: string, profile: PolicyProfile): ReadRootSpec[] {
  return (profile.reads?.except ?? []).map((p) => patternRoot(lexical(input.appHome, "/"), p, folder));
}

interface Root extends ReadRootSpec {
  real: string | null;
  /** `glob` only: `name` as a regular expression. */
  match: RegExp | null;
}

/**
 * The resolved roots. Roots that do not exist yet (e.g. a script's `~/.cache/<name>` before its first run) are
 * realpath'ed again when a check needs them; a root that resolves to a file when it should be a directory (or back) is
 * ignored.
 */
export class ReadRoots {
  readonly appHome: string;
  readonly appHomeReal: string;
  readonly #roots: Root[];
  readonly #except: Root[];
  readonly #denied: DeniedPaths | null;

  private constructor(
    appHome: string,
    appHomeReal: string,
    roots: Root[],
    denied: DeniedPaths | null,
    except: Root[],
  ) {
    this.appHome = appHome;
    this.appHomeReal = appHomeReal;
    this.#roots = roots;
    this.#denied = denied;
    this.#except = except;
  }

  /**
   * Realpaths every root. `appHome` must exist; with no specs nothing is readable (only `appHome` is resolved).
   * `denied`: the bridge's deny list, closed whatever the roots (null: a test of the roots alone); `except`: closed
   * too ({@link folderExceptSpecs}).
   */
  static async resolve(
    appHome: string,
    specs: readonly ReadRootSpec[],
    denied: DeniedPaths | null = null,
    except: readonly ReadRootSpec[] = [],
  ): Promise<ReadRoots> {
    const home = lexical(appHome, "/");
    const homeReal = await Deno.realPath(home);
    const root = async (s: ReadRootSpec): Promise<Root> => {
      // `*` = any characters but `/`; everything else literal.
      const match = s.kind === "glob"
        ? new RegExp(
          `^${(s.name ?? "").split("*").map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")}$`,
        )
        : null;
      return { ...s, real: await realRoot(s), match };
    };
    return new ReadRoots(
      home,
      homeReal,
      await Promise.all(specs.map(root)),
      denied,
      await Promise.all(except.map(root)),
    );
  }

  /** The specs, as given. */
  get specs(): ReadRootSpec[] {
    return this.#roots.map(({ path, kind, name }) => (name === undefined ? { path, kind } : { path, kind, name }));
  }

  /** Lexical check: `abs` (normalized) is under a root's configured path or its real path. */
  lexicallyInside(abs: string): boolean {
    return this.#roots.some((r) => contains(r, r.path, abs) || (r.real !== null && contains(r, r.real, abs)));
  }

  /** Real check: `real` (a real path) is under a root's real path. */
  async reallyInside(real: string): Promise<boolean> {
    for (const r of this.#roots) {
      if (r.real === null) r.real = await realRoot(r);
      if (r.real !== null && contains(r, r.real, real)) return true;
    }
    return false;
  }

  /**
   * Whether the profile closes a path, given normalized and as its real path: by its name or where it leads. Where the
   * closed paths themselves are is resolved now, not once: they may appear or be linked elsewhere while the bridge runs.
   */
  async #closed(): Promise<(abs: string, real: string) => boolean> {
    const closed = await Promise.all(this.#except.map(async (r) => ({
      ...r,
      at: await resolveReal(r.path).then(({ real }) => real, () => r.path),
    })));
    return (abs, real) => closed.some((r) => closes(r, r.path, abs) || closes(r, r.at, real));
  }

  /** {@link ReadRoots.#closed} for one path. */
  async isExcepted(abs: string, real: string): Promise<boolean> {
    return this.#except.length > 0 && (await this.#closed())(abs, real);
  }

  /**
   * Whether `abs` (absolute, normalized) is a `file` root with no readable file, so reading it gives Herdr's "missing"
   * (`null`) instead of a refusal. Absent: nothing resolves at `abs` (no entry, or a link whose target does not exist;
   * the link is never followed). Its name must be the root's, its parent folder must exist, and the parent's real path
   * must be where that root lives: `dirname` of the root's real path once the root has resolved (a declared parent
   * retargeted since then does not move it, so the answer says nothing about files elsewhere), else the current real
   * path of the root's declared parent (the same trust as a root's lazy first resolution,
   * {@link ReadRoots.reallyInside}). Only that one name of the parent counts; nothing else there becomes readable. Any
   * error: false.
   */
  async isAbsentFileRoot(abs: string): Promise<boolean> {
    const name = basename(abs);
    const files = this.#roots.filter((r) => r.kind === "file" && basename(r.path) === name);
    if (files.length === 0) return false;
    if (!(await realPathOrNull(abs).then((real) => real === null, () => false))) return false;
    const parent = await realPathOrNull(dirname(abs)).catch(() => null);
    if (parent === null) return false;
    for (const r of files) {
      const rootParent = r.real !== null ? dirname(r.real) : await realPathOrNull(dirname(r.path)).catch(() => null);
      if (rootParent === parent) return true;
    }
    return false;
  }

  /**
   * Why `real` (a real path) may not be read on a mod's behalf although it is under the roots, or null: it is under
   * the bridge's deny list at one of its paths (`<what> is on the bridge's deny list`), or that list is unknown, so any
   * path may be one of them (`credential folders could not be resolved`). The reason names no path.
   */
  async deniedReason(real: string, what: string): Promise<string | null> {
    if (this.#denied === null) return null;
    const denied = await this.#denied.current();
    if (denied === null) return "credential folders could not be resolved";
    return denied.some((d) => within(real, d)) ? `${what} is on the bridge's deny list` : null;
  }

  /**
   * `paths` (real paths, a folder watch's changes) without those the profile closes or under the bridge's deny
   * list; refused (`read`) while that list is unknown.
   */
  async withoutDenied(changed: readonly string[]): Promise<string[]> {
    const closed = await this.#closed();
    const paths = changed.filter((p) => !closed(p, p));
    if (this.#denied === null) return paths;
    const denied = await this.#denied.current();
    if (denied === null) refuse("read", "credential folders could not be resolved");
    return paths.filter((p) => !denied.some((d) => within(p, d)));
  }
}

function contains(root: Root, rootPath: string, p: string): boolean {
  if (root.kind === "file") return p === rootPath;
  if (root.kind === "glob") return p !== rootPath && dirname(p) === rootPath && root.match!.test(basename(p));
  return within(p, rootPath);
}

/** Whether an excepted path covers `p`: what it names and, unlike a root, everything below that. */
function closes(root: Root, rootPath: string, p: string): boolean {
  if (root.kind !== "glob") return within(p, rootPath);
  const entry = relativeInside(p, rootPath)?.split(SEPARATOR)[0];
  return entry !== undefined && entry !== "" && root.match!.test(entry);
}

/** The root's real path; null when missing or of the wrong type (a `glob` root's folder must be a folder). */
async function realRoot(spec: ReadRootSpec): Promise<string | null> {
  const real = await realPathOrNull(spec.path).catch(() => null);
  if (real === null) return null;
  const st = await Deno.stat(real).catch(() => null);
  if (!st || (spec.kind === "file" ? !st.isFile : !st.isDirectory)) return null;
  return real;
}

/** Largest file `readTextFile` returns (POLICY.md §2.1). */
export const READ_MAX_BYTES = 1024 * 1024;

/**
 * Resolves a mod-supplied path under the read roots: lexical check (relative paths are against appHome, as Herdr
 * does), then real check, then the bridge's deny list ({@link ReadRoots.deniedReason}). Returns the real path, or
 * `null` when nothing exists there (a dangling link included, never followed) while the deepest existing ancestor is
 * inside the roots or the path is a `file` root without a readable file ({@link ReadRoots.isAbsentFileRoot}); refuses
 * (`read`) otherwise, also when the bridge's own permissions close the path. `what` names the argument in refusal
 * messages.
 */
export async function resolveUnderRoots(roots: ReadRoots, p: string, what = "path"): Promise<string | null> {
  if (typeof p !== "string" || p === "" || p.includes("\0")) refuse("read", `${what} is not a path`);
  const abs = lexical(p, roots.appHome);
  if (!roots.lexicallyInside(abs)) refuse("read", `${what} ${p} is outside the readable folders`);
  let resolved: { real: string; exists: boolean };
  try {
    resolved = await resolveReal(abs);
  } catch (e) {
    if (isPermissionError(e)) refuse("read", `${what} is not readable by the bridge`);
    throw e;
  }
  const { real, exists } = resolved;
  if (!(await roots.reallyInside(real)) && (exists || !(await roots.isAbsentFileRoot(abs)))) {
    refuse("read", `${what} ${p} resolves outside the readable folders`);
  }
  if (await roots.isExcepted(abs, real)) refuse("read", `${what} ${p} is closed by this mod's profile`);
  const denied = await roots.deniedReason(real, what);
  if (denied !== null) refuse("read", denied);
  return exists ? real : null;
}

/** `resolveUnderRoots` for a directory argument (`cwd`, `git -C`, `watchFolder`); refuses a missing one or a file. */
export async function resolveDirUnderRoots(roots: ReadRoots, p: string, what = "folder"): Promise<string> {
  const real = await resolveUnderRoots(roots, p, what);
  if (real === null) refuse("read", `${what} ${p} does not exist`);
  const st = await Deno.stat(real);
  if (!st.isDirectory) refuse("read", `${what} ${p} is not a folder`);
  return real;
}

/**
 * The bytes of the file `p` under the policy, `null` when it does not exist, a refusal (`read`) outside the roots or
 * over `max` bytes. The file is opened by its real path and sized from the open handle.
 */
async function readUnderRoots(roots: ReadRoots, p: string, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const real = await resolveUnderRoots(roots, p);
  if (real === null) return null;
  let file: Deno.FsFile;
  try {
    // Before the open: opening a named pipe waits for a writer.
    if (!(await Deno.stat(real)).isFile) refuse("read", `${p} is not a file`);
    file = await Deno.open(real, { read: true });
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return null;
    if (isPermissionError(e)) refuse("read", `${p} is not readable by the bridge`);
    throw e;
  }
  const tooLarge = `${p} is over ${max / (1024 * 1024)} MiB`;
  try {
    const st = await file.stat();
    if (st.size > max) refuse("read", tooLarge);
    // One byte more than the size: a file that grows meanwhile is read on, up to the limit.
    let buf = new Uint8Array(st.size + 1);
    let n = 0;
    for (;;) {
      const got = await file.read(buf.subarray(n));
      if (got === null) return buf.subarray(0, n);
      n += got;
      if (n > max) refuse("read", tooLarge);
      if (n === buf.length) {
        const more = new Uint8Array(Math.min(2 * n, max + 1));
        more.set(buf);
        buf = more;
      }
    }
  } finally {
    file.close();
  }
}

/** `herdr.readTextFile(path)` under the policy: the file's text, or `null` when it does not exist (Herdr semantics). */
export async function policyReadTextFile(roots: ReadRoots, p: string): Promise<string | null> {
  const bytes = await readUnderRoots(roots, p, READ_MAX_BYTES);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}

// ---------------------------------------------------------------------------------------------------------------------
// `fs/promises` reads (Herdr's built-in module), under the same roots and deny list.

/** Largest file `fs/promises.readFile` returns: as base64 it stays well inside one control line. */
export const FS_READ_MAX_BYTES = 2 * 1024 * 1024;
/** Most entries `fs/promises.readdir` returns: with ordinary names they fit one control line. */
export const FS_READDIR_MAX_ENTRIES = 5_000;

const noEntry = (p: string) => new Error(`${p}: no such file or directory`);

/** `fs/promises.readFile(path)`: the file's bytes; rejects when it does not exist. */
export async function policyReadFile(roots: ReadRoots, p: string): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = await readUnderRoots(roots, p, FS_READ_MAX_BYTES);
  if (bytes === null) throw noEntry(p);
  return bytes;
}

/** `fs/promises.readdir(path)`: its entries by name; `dir` is false for a link, as in Node. */
export async function policyReadDir(roots: ReadRoots, p: string): Promise<{ name: string; dir: boolean }[]> {
  const real = await resolveUnderRoots(roots, p);
  if (real === null) throw noEntry(p);
  const out: { name: string; dir: boolean }[] = [];
  try {
    if (!(await Deno.stat(real)).isDirectory) refuse("read", `${p} is not a folder`);
    for await (const e of Deno.readDir(real)) {
      if (out.length === FS_READDIR_MAX_ENTRIES) refuse("read", `${p} has over ${FS_READDIR_MAX_ENTRIES} entries`);
      out.push({ name: e.name, dir: e.isDirectory });
    }
  } catch (e) {
    // The errors of Deno name the real path, which the mod may not know.
    if (e instanceof Deno.errors.NotFound) throw noEntry(p);
    if (isPermissionError(e)) refuse("read", `${p} is not readable by the bridge`);
    throw e;
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** `fs/promises.exists(path)`; refuses, instead of answering, for a path the mod may not read. */
export async function policyExists(roots: ReadRoots, p: string): Promise<boolean> {
  return await resolveUnderRoots(roots, p) !== null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Static asset route `/herdr-relay/assets/*` (icons for `svg()`/`image()`, mod sounds for `playSound()`).

/** Keyed by a requested path's extension: a `Map`/`Set`, so no `Object.prototype` name is ever an entry. */
const IMAGE_TYPES: ReadonlyMap<string, string> = new Map([
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
  [".ico", "image/x-icon"],
]);
const MOD_IMAGE: ReadonlySet<string> = new Set([".svg", ".png", ".jpg", ".webp"]);
/** A mod's own sound files, for `playSound("mods/<name>/…")` (herdr.d.ts: "an MP3 file … relative to appHome"). */
const MOD_AUDIO: ReadonlyMap<string, string> = new Map([
  [".mp3", "audio/mpeg"],
  [".wav", "audio/wav"],
  [".ogg", "audio/ogg"],
]);

/**
 * Content-Type of an allowlisted asset path (relative to appHome, `/`-separated), or null when not allowlisted.
 * `svg()`/`image()` resolve against the application root, Herdr's appHome (gpui-kit.d.ts `svg`/`image`; herdr.d.ts
 * `Program.icon`: "a path in the home folder"); Herdr 0.1.14's shipped mods draw from `mods/`, `icons/`, `layouts/` and
 * `frame/` (`workspace-chrome/main.js:50`: `frame/welcome/herdr.png`, the frame's own welcome screen), users from
 * `my-icons/`. Only image files there are served, and under `mods/` also sound files (mp3, wav, ogg).
 */
export function assetContentType(rel: string): string | null {
  const parts = rel.split("/");
  const ext = extname(rel).toLowerCase();
  if (parts[0] === "mods" && parts.length >= 3) {
    return MOD_IMAGE.has(ext) ? IMAGE_TYPES.get(ext)! : MOD_AUDIO.get(ext) ?? null;
  }
  if (parts[0] === "frame" && parts.length >= 3) return IMAGE_TYPES.get(ext) ?? null;
  if ((parts[0] === "icons" || parts[0] === "my-icons") && parts.length >= 2) return IMAGE_TYPES.get(ext) ?? null;
  if (parts[0] === "layouts" && parts.length === 2) return ext === ".svg" ? IMAGE_TYPES.get(ext)! : null;
  if (parts[0] === "data" && parts[1] === "cockpit" && parts[2] === "show" && parts.length >= 4) {
    return IMAGE_TYPES.get(ext) ?? "application/octet-stream";
  }
  return null;
}

export interface Asset {
  /** Real path to serve. */
  path: string;
  contentType: string;
  size: number;
}

/**
 * Resolves `/herdr-relay/assets/<rel>` (rel already URL-decoded): allowlist `mods/**\/*.svg|png|jpg|webp|mp3|wav|ogg`,
 * `frame/<name>/**` images, `icons/**`, `my-icons/**`, `layouts/*.svg`, `data/cockpit/show/**`; the same rule applies
 * to the real path relative to the real appHome, so a link inside appHome cannot reach another part of it, and nothing
 * under the bridge's deny list is served ({@link ReadRoots.deniedReason}). Content-Type by extension only. `null` = 404.
 */
export async function resolveAsset(roots: ReadRoots, rel: string): Promise<Asset | null> {
  if (rel === "" || rel.includes("\0") || rel.includes("\\") || rel.startsWith("/")) return null;
  const parts = rel.split("/");
  if (parts.some((s) => s === "" || s === "." || s === "..")) return null;
  const contentType = assetContentType(rel);
  if (contentType === null) return null;
  const real = await realPathOrNull(join(roots.appHome, rel)).catch(() => null);
  if (real === null) return null;
  const realRel = relativeInside(real, roots.appHomeReal);
  if (realRel === null || assetContentType(realRel) !== contentType) return null;
  if ((await roots.deniedReason(real, "asset")) !== null) return null;
  const st = await Deno.stat(real).catch(() => null);
  if (!st?.isFile) return null;
  return { path: real, contentType, size: st.size };
}
