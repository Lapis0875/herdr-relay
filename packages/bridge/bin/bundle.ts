/**
 * The built device app (`packages/web/dist`: `app.js`, `app.css`) against its sources. An app older than the bridge can
 * reject what the bridge sends and never come online, so `herdr-relay start` first rebuilds an outdated one
 * ({@link ensureBundle}) and `herdr-relay doctor` reports it ({@link bundleState}).
 *
 * The builder (`packages/web/tools/bundle.ts`) leaves a stamp beside the app: one digest over every input
 * ({@link BUNDLE_INPUTS}) as it was before the build, and one per output. Contents are compared, not file times: Git,
 * `rsync -t` and restored backups set times of their own, and a deleted source has none. A build that was cut short
 * leaves outputs that do not match the stamp. The stamp is a dot-file, so the bridge never serves it
 * (`src/server/shell.ts`) and the release archive leaves it out (`tools/release/build.ts`). That archive has no sources
 * either: a release folder's app is taken as it is.
 *
 * Neither the launcher nor the bridge may write `dist`. The builder, a separate `deno run`, may: it imports the digest
 * and the stamp from this module under permissions of its own ({@link BUILDER_ARGS}), so nothing here may need more
 * than to read the inputs and `dist` and, in {@link writeStamp}, to write `dist`; nor may it import a module from
 * outside the repository: the builder loads none (`--no-remote --no-npm`), and a new clone has none in its cache.
 */

import { hex, sha256Hex } from "../src/auth/secret.ts";
import { messageOf } from "../src/core/errors.ts";
import type { LauncherHost } from "./host.ts";

/**
 * What the device app is built from, relative to the repository: files, or folders ending in `/`. `deno.lock` stands
 * for the npm packages (with xterm's CSS), the font manifest for the fonts, whose digests it pins.
 */
export const BUNDLE_INPUTS: readonly string[] = [
  "deno.json",
  "deno.lock",
  "packages/protocol/deno.json",
  "packages/protocol/mod.ts",
  "packages/protocol/src/",
  "packages/web/deno.json",
  "packages/web/public/fonts/fonts.manifest.json",
  "packages/web/src/",
  "packages/web/tools/assets.ts",
  "packages/web/tools/bundle.ts",
];
/** The built app's folder, relative to the repository. */
export const BUNDLE_DIST = "packages/web/dist";
/** The {@link BundleStamp}, relative to the repository. */
export const STAMP_FILE = `${BUNDLE_DIST}/.stamp.json`;
/** The builder, relative to the repository. */
export const BUILDER_ENTRY = "packages/web/tools/bundle.ts";
/** The arguments after `deno` that build the device app, run in the repository root. */
export const BUILDER_ARGS = [
  "run",
  "--no-prompt",
  "--no-remote",
  "--no-npm",
  "--allow-read=packages/web,packages/protocol,deno.json,deno.lock,node_modules",
  `--allow-write=${BUNDLE_DIST}`,
  "--allow-run=deno",
  BUILDER_ENTRY,
] as const;
/**
 * How long `start` waits for the builder before it kills it and starts the bridge all the same. The builder gives up a
 * little earlier by itself, so that the bundler it runs does not outlive it.
 */
export const BUILDER_TIMEOUT_MS = 120_000;
/** The state `missing`, as `start` and `doctor` say it. */
export const BUNDLE_MISSING =
  `${BUNDLE_DIST}/app.js is missing and this folder has no sources: unpack the release again`;

/** The app's entry: absent in a release folder. */
const APP_ENTRY = "packages/web/src/main.tsx";
const OUTPUTS = ["app.js", "app.css"] as const;

export interface BundleStamp {
  v: 1;
  /** {@link inputsDigest} before the build. */
  inputs: string;
  /** SHA-256 of each output. */
  outputs: Record<(typeof OUTPUTS)[number], string>;
  /** ISO 8601. */
  builtAt: string;
  /** The Deno that built it. */
  deno: string;
}

export type BundleState =
  /** Built from the sources as they are. */
  | { kind: "fresh"; builtAt: string }
  /** Built from other sources. */
  | { kind: "stale"; builtAt: string }
  /** Built, without a record of its sources (before herdr-relay stamped it, or by `deno bundle` alone). */
  | { kind: "no-stamp" }
  /** `file` (relative to the repository) is not what was built: edited, or left by a build that was cut short. */
  | { kind: "damaged"; file: string }
  | { kind: "not-built" }
  /** A release folder: built, no sources to compare it with. */
  | { kind: "prebuilt" }
  /** Neither built nor buildable. */
  | { kind: "missing" };

/** SHA-256 over the path and SHA-256 of every input, in path order. An absent input is left out. */
export async function inputsDigest(repo: string): Promise<string> {
  const files = (await Promise.all(BUNDLE_INPUTS.map((input) => filesOf(repo, input)))).flat().sort();
  const lines = await Promise.all(files.map(async (file) => `${file}\0${await fileSha256(`${repo}/${file}`)}\n`));
  return await sha256Hex(lines.join(""));
}

/** The stamp of the last build; null when there is none or it is not a complete v1 stamp. */
export async function readStamp(repo: string): Promise<BundleStamp | null> {
  let text: string;
  try {
    text = await Deno.readTextFile(`${repo}/${STAMP_FILE}`);
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return null;
    throw e;
  }
  let data: Partial<BundleStamp> | null;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const ok = data?.v === 1 && typeof data.inputs === "string" && typeof data.outputs?.["app.js"] === "string" &&
    typeof data.outputs["app.css"] === "string" && typeof data.builtAt === "string" && typeof data.deno === "string";
  return ok ? data as BundleStamp : null;
}

/**
 * The builder's last step: records the outputs in `dist` as built from `inputs`, the {@link inputsDigest} taken before
 * the build (so an edit made meanwhile leaves the app stale).
 */
export async function writeStamp(repo: string, inputs: string): Promise<void> {
  const dist = `${repo}/${BUNDLE_DIST}`;
  const [js, css] = await Promise.all(OUTPUTS.map((name) => fileSha256(`${dist}/${name}`)));
  const stamp: BundleStamp = {
    v: 1,
    inputs,
    outputs: { "app.js": js, "app.css": css },
    builtAt: new Date().toISOString(),
    deno: Deno.version.deno,
  };
  const tmp = `${dist}/.build-${Deno.pid}-stamp.json`;
  await Deno.writeTextFile(tmp, `${JSON.stringify(stamp)}\n`);
  await Deno.rename(tmp, `${repo}/${STAMP_FILE}`);
}

/** The device app in `repo` against its sources. Read-only. */
export async function bundleState(repo: string): Promise<BundleState> {
  const has = (file: string) => isFile(`${repo}/${file}`);
  const [entry, builder, js, css] = await Promise.all([
    has(APP_ENTRY),
    has(BUILDER_ENTRY),
    has(`${BUNDLE_DIST}/app.js`),
    has(`${BUNDLE_DIST}/app.css`),
  ]);
  if (!entry || !builder) return { kind: js ? "prebuilt" : "missing" };
  if (!js || !css) return { kind: "not-built" };
  const stamp = await readStamp(repo);
  if (stamp === null) return { kind: "no-stamp" };
  if (await inputsDigest(repo) !== stamp.inputs) return { kind: "stale", builtAt: stamp.builtAt };
  for (const name of OUTPUTS) {
    const file = `${BUNDLE_DIST}/${name}`;
    if (await fileSha256(`${repo}/${file}`) !== stamp.outputs[name]) return { kind: "damaged", file };
  }
  return { kind: "fresh", builtAt: stamp.builtAt };
}

/** Colour codes: Deno puts them into its errors even when stderr is a pipe. */
// deno-lint-ignore no-control-regex
const COLOR = /\x1b\[[\d;]*m/g;

/**
 * `start`'s step: runs the builder, once, unless the device app is up to date or a release folder's. It says so first:
 * a build that has to fetch npm packages takes a while. Never fails the start: a bridge with an old app is of more use
 * than none, which launchd would restart every 30 s. Problems are printed.
 */
export async function ensureBundle(
  o: { host: LauncherHost; err: (line: string) => void; state?: (repo: string) => Promise<BundleState> },
): Promise<void> {
  const { host } = o;
  let state: BundleState;
  try {
    state = await (o.state ?? bundleState)(host.repo);
  } catch (e) {
    o.err(`herdr-relay: cannot check the device app: ${messageOf(e)}`);
    return;
  }
  if (state.kind === "fresh" || state.kind === "prebuilt") return;
  if (state.kind === "missing") {
    o.err(`herdr-relay: ${BUNDLE_MISSING}`);
    return;
  }
  const problem = {
    stale: "is older than its sources",
    "no-stamp": "has no record of its sources",
    "not-built": "is not built",
    damaged: "differs from what was built",
  }[state.kind];
  o.err(`herdr-relay: the device app ${problem}; ${state.kind === "not-built" ? "building" : "rebuilding"} it`);
  const failure = await host.exec("deno", [...BUILDER_ARGS], host.repo, BUILDER_TIMEOUT_MS).then(
    (r) => {
      if (r.code === 0) return null;
      const [cause] = r.stderr.replace(COLOR, "").trim().split("\n");
      return cause.replace(/[.:]$/, "") || `deno exited ${r.code}`;
    },
    messageOf,
  );
  if (failure === null) return;
  o.err(
    `herdr-relay: device app ${problem} and the rebuild failed: ${failure}; devices may show offline until ` +
      "`deno task bundle` succeeds",
  );
}

/** The files of one input, relative to `repo`: itself, or all below a folder but dot-files and symbolic links. */
async function filesOf(repo: string, input: string): Promise<string[]> {
  if (!input.endsWith("/")) return await isFile(`${repo}/${input}`) ? [input] : [];
  let entries: Deno.DirEntry[];
  try {
    entries = await Array.fromAsync(Deno.readDir(`${repo}/${input}`));
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return [];
    throw e;
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory) files.push(...await filesOf(repo, `${input}${entry.name}/`));
    else if (entry.isFile) files.push(`${input}${entry.name}`);
  }
  return files;
}

/** Whether `path` is a file; a symbolic link is not. */
async function isFile(path: string): Promise<boolean> {
  try {
    return (await Deno.lstat(path)).isFile;
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return false;
    throw e;
  }
}

async function fileSha256(path: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", await Deno.readFile(path))));
}
