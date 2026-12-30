/**
 * Native replacement for the `files` mod's directory literal (POLICY.md §2.3 E14), so no shell runs:
 *
 *   n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*\/};
 *   [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\0%s\0" "$kind" "$name";
 *   n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"
 *
 * Same stream (`kind\0name\0`, `d` when the entry or a link's target is a directory), same order of the three glob
 * groups (plain names, then `.x…`, then `..x…`), `.git` skipped, at most 501 entries, exit 0 iff the path is a
 * directory. Within a group names are in code-point order (the shell's glob order under the C locale; the mod sorts
 * the entries itself).
 *
 * lazuli's literal (`listing-markers`) gives the same stream, but a folder's kind also names which of the given markers
 * (`.git`, `package.json`, …) it holds: `d/.git/package.json`. On macOS it does not look into folders the system guards
 * behind a permission prompt ({@link guarded}), and neither does this. Beyond the script, a child folder is looked into
 * only when the mod may read it: one that links out of its read roots, or into the deny list, is a plain `d`.
 */

import { join } from "@std/path";
import type { ExecResult } from "./decision.ts";
import { realPathOrNull, within } from "./paths.ts";
import { type ReadRoots, resolveUnderRoots } from "./read.ts";

/** Entries printed before the loop breaks (`n` > 500 after the 501st). */
export const LISTING_MAX_ENTRIES = 501;

/** Most markers one listing looks for. */
const MARKERS_MAX = 32;
/** Folders of `~` that macOS guards behind a permission prompt. */
const GUARDED_IN_HOME: ReadonlySet<string> = new Set([
  "Desktop",
  "Documents",
  "Downloads",
  "Pictures",
  "Movies",
  "Music",
  "Library",
]);

/** What the listing with project markers needs beside its folder. */
export interface MarkerListing {
  /** The names looked for in each child folder, in the order they are printed ({@link areMarkers}). */
  names: readonly string[];
  roots: ReadRoots;
  /** The user's `$HOME`. */
  home: string;
}

/** Whether `names` can be markers: a few plain entry names, never a path. */
export function areMarkers(names: readonly string[]): boolean {
  return names.length <= MARKERS_MAX && names.every((n) => /^[^/\0]+$/.test(n) && n !== "." && n !== "..");
}

/** Which children of `dir` (a real path) are not looked into: those a permission prompt of macOS may guard. */
async function guarded(dir: string, home: string): Promise<(name: string) => boolean> {
  if (Deno.build.os !== "darwin") return () => false;
  if (dir === "/Volumes") return () => true;
  const real = await realPathOrNull(home).catch(() => null) ?? home;
  if (within(dir, join(real, "Library"))) return () => true;
  return dir === real ? (name) => GUARDED_IN_HOME.has(name) : () => false;
}

/** The markers the child folder `path` holds; none when the mod may not read it. */
async function markersIn(path: string, { names, roots }: MarkerListing): Promise<string[]> {
  const real = await resolveUnderRoots(roots, path).catch(() => null);
  if (real === null) return [];
  const held = await Promise.all(names.map((n) => Deno.lstat(join(real, n)).then(() => true, () => false)));
  return names.filter((_, i) => held[i]);
}

/**
 * `dir` is the real path the policy already checked, or null when the requested path does not exist. `markers`: name
 * each folder's markers too.
 */
export async function listDirectory(dir: string | null, markers?: MarkerListing): Promise<ExecResult> {
  const st = dir === null ? null : await Deno.stat(dir).catch(() => null);
  if (dir === null || !st?.isDirectory) return { code: 1, stdout: "", stderr: "" };
  const plain: Deno.DirEntry[] = [];
  const dot: Deno.DirEntry[] = [];
  const dotdot: Deno.DirEntry[] = [];
  try {
    for await (const e of Deno.readDir(dir)) {
      if (!e.name.startsWith(".")) plain.push(e);
      else if (e.name[1] !== ".") dot.push(e);
      else if (e.name.length > 2) dotdot.push(e);
    }
  } catch {
    // An unreadable folder: every glob stays unmatched and `test -d` still succeeds.
    return { code: 0, stdout: "", stderr: "" };
  }
  const isGuarded = markers ? await guarded(dir, markers.home) : null;
  const out: string[] = [];
  let n = 0;
  for (const group of [plain, dot, dotdot]) {
    group.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of group) {
      if (e.name === ".git") continue;
      let isDir = e.isDirectory;
      if (e.isSymlink) isDir = (await Deno.stat(join(dir, e.name)).catch(() => null))?.isDirectory ?? false;
      const held = isDir && markers && !isGuarded!(e.name) ? await markersIn(join(dir, e.name), markers) : [];
      out.push([isDir ? "d" : "f", ...held].join("/"), e.name);
      if (++n >= LISTING_MAX_ENTRIES) return { code: 0, stdout: out.join("\0") + "\0", stderr: "" };
    }
  }
  return { code: 0, stdout: out.length ? out.join("\0") + "\0" : "", stderr: "" };
}
