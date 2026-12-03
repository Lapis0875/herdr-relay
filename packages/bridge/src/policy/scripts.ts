/**
 * Scoped `deno run` profiles for exec'd scripts (POLICY.md §2.5) and their spawner. A script a folder's policy profile
 * declares (rule E1) runs with the flags {@link declaredScriptRun} builds from its declaration, under the kernel
 * sandbox (`../hosts/sandbox.ts`: Seatbelt, SECURITY.md §1.3) the policy prepares from the same declaration; the
 * bridge's own `fetch-picture.ts` (E15) with {@link pictureRun}. What is pinned is the profile (Deno flags +
 * environment, and for a declared script the Seatbelt rules), not the script's bytes. Every run has `--no-prompt
 * --no-config --no-remote --no-npm --no-lock`, a cleared environment and `DENO_DIR=<run>/deno-dir/scripts`; a declared
 * script never gets network, FFI or `-A`, and never runs unconfined. Node is never used.
 *
 * Measured (T05, Deno 2.9.8), recorded here so the builder stays the single truth:
 * - `node:child_process.execFileSync("ps")` reads the whole environment and resolves `ps` through `PATH`, so a
 *   declaration that runs a program gets `--allow-env` (unscoped; the environment is cleared to HOME, NO_COLOR,
 *   PATH = the programs' folders, and DENO_DIR) instead of `--allow-env=HOME`. With `--allow-env=HOME` such a script
 *   still exits 0, but its program is refused.
 * - The script's own real path is added to `--allow-read` (it is outside `$HOME` when appHome is).
 * - `picture`: the destination file is readable (`[ -s "$1" ]` needs a stat).
 */

import { dirname, fromFileUrl, join } from "@std/path";
import type { ScriptRunProgram, ScriptRunSpec } from "@herdr-relay/protocol";
import type { SandboxRun, ScriptLaunch } from "../hosts/sandbox.ts";
import { hostPlatform, type Platform } from "../platform.ts";
import { type ExecResult, refuse } from "./decision.ts";
import { denyPaths, within } from "./paths.ts";
import { resolveAllowedCommand, runCapped } from "./spawn.ts";

export type ScriptProfile = "declared" | "picture";

/** The one absolute path each program a declaration may run (`allow.run`) runs from. */
export const SCRIPT_RUN_PATHS: Readonly<Record<ScriptRunProgram, string>> = { ps: "/bin/ps" };

/**
 * The bridge's `--deny-read` list, relative to `$HOME` (SECURITY.md §1.2): the platform's credential and browser-data
 * paths (`../platform.ts`) and the device list's backup. A declared script also gets `<state>`.
 */
export function bridgeDenyReadUnderHome(platform: Platform = hostPlatform()): string[] {
  return [...platform.denyReadUnderHome, ".herdr/herdr-relay/devices.json.bak"];
}

export const SCRIPT_COMMON_FLAGS = ["--no-prompt", "--no-config", "--no-remote", "--no-npm", "--no-lock"] as const;

/** Deadlines per profile (ms). */
export const SCRIPT_TIMEOUT_MS: Readonly<Record<ScriptProfile, number>> = {
  declared: 30_000,
  picture: 25_000,
};

/** Largest picture `fetch-picture.ts` stores. */
export const PICTURE_MAX_BYTES = 20 * 1024 * 1024;

/** Real paths a profile is built from. */
export interface RunnerPaths {
  /** The user's `$HOME` (real). */
  home: string;
  /** `<appHome>` (real). */
  appHome: string;
  /** `<state>` = `~/.herdr/herdr-relay` (as the bridge uses it). */
  state: string;
  /** `<run>` = `$TMPDIR/herdr-relay/<run-id>` (created by the bridge, 0700). */
  run: string;
  /** Repository root (for bridge-authored scripts). */
  repo: string;
}

/** One scoped `deno run`: everything needed to spawn it, nothing decided at spawn time. */
export interface ScopedRun {
  profile: ScriptProfile;
  /** Real path of the entry script. */
  script: string;
  args: string[];
  /** Permission flags (after the common flags). */
  flags: string[];
  /** The complete environment (`clearEnv`). */
  env: Record<string, string>;
  cwd: string;
  timeoutMs: number;
  /** A declared script's kernel confinement (required for `declared`: {@link runScoped} never runs one without). */
  confine?: ScriptConfinement;
}

/**
 * What a declared script's run is confined by: the sandbox prepared for this bridge run and the paths its profile
 * opens and closes, real except the deny list's (`ScriptLaunch.secrets`; `DENO_DIR` and the deno argv are added at
 * spawn time).
 */
export interface ScriptConfinement {
  sandbox: SandboxRun;
  launch: Omit<ScriptLaunch, "denoDir" | "denoArgs">;
}

export function scriptsDenoDir(run: string): string {
  return join(run, "deno-dir", "scripts");
}

/** How long a resolved deny list serves before the next use resolves it again. */
export const DENY_TARGETS_MAX_AGE_MS = 60_000;
/** How long a failed resolution stands before the next use tries again. */
export const DENY_TARGETS_RETRY_MS = 5_000;
/** Deadline of one `scripts/deny-targets.ts` run. */
export const DENY_TARGETS_TIMEOUT_MS = 5_000;

const DENY_TARGETS_SCRIPT = fromFileUrl(new URL("../../scripts/deny-targets.ts", import.meta.url));
/** An absolute path a `--deny-read` list and a Seatbelt filter can hold: no `,` (Deno's separator), no control. */
// deno-lint-ignore no-control-regex
const DENY_TARGET = /^\/[^,\x00-\x1f\x7f]*$/;

/**
 * Every path the bridge's deny list under the real `home` can be reached by: each entry as is, through its parent's
 * real path ({@link denyPaths}), and at its own real path (`~/.ssh` a link to `~/dotfiles/ssh`). A declared script's
 * confinement closes them in both layers; the read policy refuses a mod's read under any of them. The bridge may not
 * resolve an entry itself, as its own `--deny-read` closes those paths to it, so a bridge-authored child does:
 * `scripts/deny-targets.ts` under the `deno` the bridge may run, with `--allow-read` of exactly the entries, a cleared
 * environment, `DENO_DIR=<run>/deno-dir/deny-targets` and a {@link DENY_TARGETS_TIMEOUT_MS} deadline; it resolves
 * names and reads no contents. A result serves for {@link DENY_TARGETS_MAX_AGE_MS}. A run that fails, times out or
 * prints anything else yields null for {@link DENY_TARGETS_RETRY_MS}: declared scripts and every mod read are refused
 * until a run succeeds.
 */
export class DenyListTargets {
  readonly #entries: readonly string[];
  readonly #denoDir: string;
  #resolved: { at: number; paths: readonly string[] | null } | null = null;
  #pending: Promise<readonly string[] | null> | null = null;

  constructor(paths: Pick<RunnerPaths, "home" | "run">) {
    this.#entries = bridgeDenyReadUnderHome().map((p) => join(paths.home, p));
    this.#denoDir = join(paths.run, "deno-dir", "deny-targets");
  }

  /** Every path of the deny list, each once; null when the entries' real paths could not be resolved. */
  async current(): Promise<readonly string[] | null> {
    const resolved = this.#resolved;
    const maxAge = resolved?.paths === null ? DENY_TARGETS_RETRY_MS : DENY_TARGETS_MAX_AGE_MS;
    if (resolved !== null && Date.now() - resolved.at < maxAge) return resolved.paths;
    this.#pending ??= this.#resolve().finally(() => {
      this.#pending = null;
    });
    return await this.#pending;
  }

  async #resolve(): Promise<readonly string[] | null> {
    const at = Date.now();
    let paths: readonly string[] | null = null;
    // Every failure (deno not runnable, the deadline, an unexpected reply) is null: the callers refuse.
    try {
      if (this.#entries.every((p) => DENY_TARGET.test(p))) {
        await Deno.mkdir(this.#denoDir, { recursive: true, mode: 0o700 });
        const out = await runCapped({
          command: resolveAllowedCommand("deno"),
          args: [
            "run",
            ...SCRIPT_COMMON_FLAGS,
            `--allow-read=${this.#entries.join(",")}`,
            DENY_TARGETS_SCRIPT,
            ...this.#entries,
          ],
          env: { DENO_DIR: this.#denoDir, NO_COLOR: "1" },
          clearEnv: true,
          timeoutMs: DENY_TARGETS_TIMEOUT_MS,
        });
        const targets = out.code === 0 ? denyTargetsOf(out.stdout, this.#entries) : null;
        if (targets !== null) {
          const viaParents = (await Promise.all(this.#entries.map(denyPaths))).flat();
          const all = [...new Set([...viaParents, ...targets])];
          if (all.every((p) => DENY_TARGET.test(p))) paths = all;
        }
      }
    } catch {
      paths = null;
    }
    this.#resolved = { at, paths };
    return paths;
  }
}

/** The real paths `deny-targets.ts` printed for `entries`, each once; null unless every entry has a usable answer. */
function denyTargetsOf(stdout: string, entries: readonly string[]): string[] | null {
  const reply: unknown = JSON.parse(stdout);
  if (typeof reply !== "object" || reply === null || Array.isArray(reply)) return null;
  const targets = new Set<string>();
  for (const entry of entries) {
    const target = Object.hasOwn(reply, entry) ? (reply as Record<string, unknown>)[entry] : undefined;
    if (target === null) continue;
    if (typeof target !== "string" || !DENY_TARGET.test(target)) return null;
    targets.add(target);
  }
  return [...targets];
}

const denyListTargetsByRun = new Map<string, DenyListTargets>();

/** This process's {@link DenyListTargets} for `paths.home` and `paths.run`: primed by the bridge at start. */
export function denyListTargets(paths: Pick<RunnerPaths, "home" | "run">): DenyListTargets {
  const key = `${paths.home}\0${paths.run}`;
  let targets = denyListTargetsByRun.get(key);
  if (targets === undefined) {
    targets = new DenyListTargets(paths);
    denyListTargetsByRun.set(key, targets);
  }
  return targets;
}

/**
 * The path a declaration's `~/**`, `~/<path>` or `~/<path>/**` (`allow.read`, `allow.write`) names under `home`:
 * `home` itself, or the file or folder (Deno grants a folder with everything under it). Refused (E1) unless it stays
 * under `home` once normalized and holds no control character (the schema already rejects both).
 */
export function scriptPathUnderHome(home: string, pattern: string): string {
  const rel = pattern.replace(/^~\//, "").replace(/(?:^|\/)\*\*$/, "");
  const path = rel === "" ? home : join(home, rel);
  // deno-lint-ignore no-control-regex
  if (!pattern.startsWith("~/") || /[\x00-\x1f\x7f\u2028\u2029]/.test(pattern) || !within(path, home)) {
    refuse("E1", `${JSON.stringify(pattern)} is not a path under ~`);
  }
  return path;
}

/**
 * `<script> <subcommand> <args>` (rule E1) under its declaration: reads the declared `~/` paths and the script itself
 * (never the bridge's deny list, at any of its paths `denied` gives ({@link DenyListTargets}), or `<state>`), writes
 * the declared `~/.cache/<name>` folders (the policy has checked where they resolve), runs the declared programs by
 * absolute path. `script` is the declared script's real path.
 */
export function declaredScriptRun(
  paths: RunnerPaths,
  script: string,
  spec: ScriptRunSpec,
  args: readonly string[],
  denied: readonly string[],
): ScopedRun {
  const allow = spec.allow ?? {};
  const reads = (allow.read ?? []).map((p) => scriptPathUnderHome(paths.home, p));
  const writes = (allow.write ?? []).map((p) => scriptPathUnderHome(paths.home, p));
  const programs = [...new Set(allow.run ?? [])].map((p) => SCRIPT_RUN_PATHS[p]);
  const lexical = bridgeDenyReadUnderHome().map((p) => join(paths.home, p));
  const deny = [...new Set([...lexical, ...denied, paths.state])];
  const flags = [`--allow-read=${[...reads, script].join(",")}`, `--deny-read=${deny.join(",")}`];
  if (writes.length > 0) flags.push(`--allow-write=${writes.join(",")}`);
  flags.push(programs.length > 0 ? "--allow-env" : "--allow-env=HOME", "--allow-sys=homedir");
  const env: Record<string, string> = { HOME: paths.home, NO_COLOR: "1" };
  if (programs.length > 0) {
    flags.push(`--allow-run=${programs.join(",")}`);
    env.PATH = [...new Set(programs.map((p) => dirname(p)))].join(":");
  }
  env.DENO_DIR = scriptsDenoDir(paths.run);
  return {
    profile: "declared",
    script,
    args: [...args],
    flags,
    env,
    cwd: dirname(script),
    timeoutMs: SCRIPT_TIMEOUT_MS.declared,
  };
}

/** The picture folder pictures are stored in (`<appHome>/data/cockpit/show`). */
export function pictureDir(appHome: string): string {
  return join(appHome, "data/cockpit/show");
}

export type PictureRequest =
  | { variant: "remote"; dest: string; url: URL }
  | { variant: "local"; dest: string; src: string };

/**
 * `fetch-picture.ts remote|local <dest> <src>` (rule E15): replaces the show mod's `sh -c` literals. `dest` is the
 * real (possibly not yet existing) destination under `pictureDir(appHome)`; `src` the real local file.
 */
export function pictureRun(paths: RunnerPaths, req: PictureRequest): ScopedRun {
  const dir = pictureDir(paths.appHome);
  const port = req.variant === "remote" ? (req.url.port || (req.url.protocol === "https:" ? "443" : "80")) : "";
  const flags = req.variant === "remote"
    ? [`--allow-net=${req.url.hostname}:${port}`, `--allow-read=${req.dest}`]
    : [`--allow-read=${req.src},${req.dest}`];
  flags.push(`--allow-write=${dir}`, "--allow-run=/usr/bin/sips");
  return {
    profile: "picture",
    script: join(paths.repo, "packages/bridge/scripts/fetch-picture.ts"),
    args: [req.variant, req.dest, req.variant === "remote" ? req.url.href : req.src, String(PICTURE_MAX_BYTES)],
    flags,
    env: { NO_COLOR: "1", DENO_DIR: scriptsDenoDir(paths.run) },
    cwd: paths.run,
    timeoutMs: SCRIPT_TIMEOUT_MS.picture,
  };
}

/** The `deno` argv of a scoped run. */
export function scopedArgv(run: ScopedRun): string[] {
  return ["run", ...SCRIPT_COMMON_FLAGS, ...run.flags, run.script, ...run.args];
}

/**
 * Spawns a scoped run as the `deno` the bridge's `--allow-run=deno` resolved (by absolute path, because the runner's
 * own `PATH` would otherwise be used to find it; `Deno.execPath()` may name the Cellar path, which does not match)
 * with a cleared environment; a declared script as that deno under its sandbox (`sandbox-exec`, by the absolute path
 * the bridge's `--allow-run=sandbox-exec` resolved), and never without one. `timeoutMs` (a mod's own, already capped)
 * can only shorten the profile's deadline.
 */
export async function runScoped(run: ScopedRun, timeoutMs = run.timeoutMs): Promise<ExecResult> {
  await Deno.mkdir(run.env.DENO_DIR, { recursive: true, mode: 0o700 });
  let command = resolveAllowedCommand("deno");
  let args = scopedArgv(run);
  if (run.profile === "declared") {
    if (run.confine === undefined) throw new Error("herdr-relay: a declared script runs only under the sandbox");
    const denoDir = await Deno.realPath(run.env.DENO_DIR);
    const confined = run.confine.sandbox.script({ ...run.confine.launch, denoDir, denoArgs: args });
    command = resolveAllowedCommand(confined.command);
    args = confined.args;
  }
  return runCapped({
    command,
    args,
    cwd: run.cwd,
    env: run.env,
    clearEnv: true,
    timeoutMs: Math.min(timeoutMs, run.timeoutMs),
  });
}
