/**
 * Builds the device app, `packages/web/dist/app.js` and `app.css`, and stamps it with the digest of what it was built
 * from (`packages/bridge/bin/bundle.ts`), by which `herdr-relay start` and `doctor` know an outdated one. Runs in the
 * repository root with the permissions of `BUILDER_ARGS` there:
 *
 *   without an argument   `herdr-relay start`, when the app is outdated: builds unless another builder just has
 *   --force               `deno task bundle`: always builds, since `app.css` also depends on which fonts were fetched
 *                         and the digest leaves those out
 *
 * `app.js` comes from `deno bundle`, a child process outside Deno's sandbox. It first installs the npm packages that
 * `deno.lock` pins and `node_modules` lacks, so nothing else has to after a `git pull`; `--frozen` keeps the lock as it
 * is. Network: registry.npmjs.org, for those packages and, the first time, for the esbuild binary `deno bundle` runs
 * (its version is Deno's choice, not the lock's). `app.css` comes from `./assets.ts`.
 *
 * Builders take turns on `dist/.lock`, which the system frees when one dies. Each writes beside the old files
 * (`dist/.build-<pid>-*`) and renames over them once it has both new ones, so a build that fails changes nothing. One
 * that is killed between the renames leaves files its stamp does not match, and the next start builds again. None of
 * the dot-files is served or released.
 *
 * `start` kills a builder that takes `BUILDER_TIMEOUT_MS`, and its `deno bundle` would run on. So a build for `start`
 * ends its `deno bundle` before that and fails. One by hand takes as long as it needs.
 *
 * Exit 0: built, or nothing to build. Exit 1: failed; the first line on stderr, which `start` quotes, says why and what
 * to do about it. Exit 2: usage.
 */

import { BUILDER_TIMEOUT_MS, BUNDLE_DIST, bundleState, inputsDigest, writeStamp } from "../../bridge/bin/bundle.ts";
import { AssetError, buildCss, NPM_ADVICE } from "./assets.ts";

const ROOT = decodeURIComponent(new URL("../../../", import.meta.url).pathname).replace(/\/$/, "");
const USAGE = "usage: packages/web/tools/bundle.ts [--force]";
/** Makes Deno fetch the esbuild that `deno bundle` runs again; it keeps the binary there. */
const ESBUILD_ADVICE = "delete `dl` in the Deno cache, which `deno info` locates";

/**
 * How the outputs are made: each step writes one to `out` and resolves to what to say of it (`965.1 KiB`). `js` fails
 * when `limit` aborts.
 */
export interface BuildSteps {
  js(out: string, limit?: AbortSignal): Promise<string>;
  css(out: string): Promise<string>;
}

export interface BuilderEnv {
  /** The repository's root. */
  repo: string;
  /** This repository's own steps, or a test's. */
  steps: BuildSteps;
  /** How long a build without `--force` may take. */
  limitMs: number;
  out: (line: string) => void;
  err: (line: string) => void;
}

/** Runs the builder; resolves to the exit code. */
export async function cli(args: string[], env: BuilderEnv): Promise<number> {
  const force = args.length === 1 && args[0] === "--force";
  if (args.length > 0 && !force) {
    env.err(USAGE);
    return 2;
  }
  // Waiting for another builder counts, as it does for `start`.
  const limit = force ? undefined : AbortSignal.timeout(env.limitMs);
  try {
    for (const line of await build(env.repo, env.steps, force, limit) ?? ["dist is up to date"]) env.out(line);
    return 0;
  } catch (e) {
    if (limit?.aborted) {
      // `deno bundle` waits for ever for an esbuild that dies at its work.
      const advice = `check the network; if it is up, ${ESBUILD_ADVICE}: a damaged esbuild can hang`;
      env.err(`deno bundle was not finished after ${env.limitMs / 1000} s (${advice})`);
      return 1;
    }
    const { message, stack } = e as Error;
    // What was not foreseen comes with its stack, below the line `start` quotes.
    env.err(e instanceof AssetError ? message : `${message}\n${stack}`);
    return 1;
  }
}

/** Builds the device app in `repo`; resolves to a line per output, or null when it is fresh and not `force`d. */
async function build(
  repo: string,
  steps: BuildSteps,
  force: boolean,
  limit: AbortSignal | undefined,
): Promise<string[] | null> {
  const dist = `${repo}/${BUNDLE_DIST}`;
  await Deno.mkdir(dist, { recursive: true });
  const lock = await Deno.open(`${dist}/.lock`, { create: true, write: true });
  try {
    await lock.lock(true);
    await removeTemporary(dist);
    if (!force && (await bundleState(repo)).kind === "fresh") return null;
    const inputs = await inputsDigest(repo);
    const temporary = `${dist}/.build-${Deno.pid}`;
    try {
      // In this order: xterm's part of the CSS is in the packages `deno bundle` installs.
      const js = await steps.js(`${temporary}-app.js`, limit);
      const css = await steps.css(`${temporary}-app.css`);
      await Deno.rename(`${temporary}-app.css`, `${dist}/app.css`);
      await Deno.rename(`${temporary}-app.js`, `${dist}/app.js`);
      await writeStamp(repo, inputs);
      return [`dist/app.js: ${js}`, `dist/app.css: ${css}`];
    } finally {
      await removeTemporary(dist);
    }
  } finally {
    lock.close();
  }
}

/** Removes the files of a build that did not finish: this one's, or an earlier one's that was killed. */
async function removeTemporary(dist: string): Promise<void> {
  for await (const { name } of Deno.readDir(dist)) {
    if (name.startsWith(".build-")) await Deno.remove(`${dist}/${name}`);
  }
}

/** Makes `app.js` of `repo` with `deno bundle`. When `limit` aborts, it ends, and with it the esbuild it runs. */
export async function bundleJs(repo: string, out: string, limit?: AbortSignal): Promise<string> {
  // Fails here when `dist` is read-only: `deno bundle` would not say what it may not write.
  await Deno.writeTextFile(out, "");
  const r = await new Deno.Command("deno", {
    args: ["bundle", "--platform", "browser", "--minify", "--frozen", "-o", out, "src/main.tsx"],
    cwd: `${repo}/packages/web`,
    env: { NO_COLOR: "1" },
    stdin: "null",
    stdout: "null",
    stderr: "piped",
    signal: limit,
  }).output();
  if (!r.success) throw new AssetError(bundlerFailure(r.code, new TextDecoder().decode(r.stderr)));
  return `${((await Deno.stat(out)).size / 1024).toFixed(1)} KiB`;
}

/**
 * What a failed `deno bundle` printed, from its first error on (warnings and progress come before it). `start` quotes
 * the first line alone, so that one gets the error's cause and, where Deno names none, the way out.
 */
export function bundlerFailure(code: number, stderr: string): string {
  const at = stderr.search(/^error: /m);
  if (at < 0) return `deno bundle exited ${code}\n${stderr}`.trim();
  const text = stderr.slice(at + "error: ".length).replace(/^(.*)\n\nCaused by:\n\s+/, "$1: ").trim();
  const [first] = text.split("\nerror: ", 1);
  let advice: string;
  // Its line names a package, or it was found in one. (The changes of an outdated lock name packages too.)
  if (/^.*(npm:|node_modules\/)/.test(first) || /^\s+at .*\/node_modules\//m.test(first)) advice = NPM_ADVICE;
  else if (/^failed to (start|send build request to) esbuild/.test(first)) {
    advice = `${ESBUILD_ADVICE}: the esbuild in it is damaged`;
  } else if (/^(failed to download|Failed loading) /.test(first)) advice = "check the network";
  else return text;
  return text.replace(/\.?$/m, ` (${advice})`);
}

if (import.meta.main) {
  Deno.exit(
    await cli(Deno.args, {
      repo: ROOT,
      steps: { js: (out, limit) => bundleJs(ROOT, out, limit), css: buildCss },
      limitMs: BUILDER_TIMEOUT_MS - 10_000,
      out: (line) => console.log(line),
      err: (line) => console.error(line),
    }),
  );
}
