/**
 * `herdr-relay autostart on|off|run` (docs/INSTALL.md §9 "Start with Herdr"): the bridge starts while Herdr runs and
 * stops itself after Herdr quits. Off by default.
 *
 * - `on` writes `<state>/autostart.json` (mode 0600, atomically): `{"v":1,"launcher":"<repo>/packages/bridge/bin/
 *   herdr-relay","path":"<PATH>"}` — this launcher and the `PATH` of the shell that ran it. Exit 2 when `PATH` is
 *   unset or empty; a file with a higher `v` (a newer herdr-relay) is left alone, exit 1.
 * - `off` removes it (absent is fine). A running bridge keeps running: `hc kill herdr-relay` stops it.
 * - `run` is what the mirror mod (`mods/herdr-relay-mirror/`) runs, as `/usr/bin/env PATH=<path> /bin/sh <launcher>
 *   autostart run`, when its POST finds no bridge and the file is there. It starts `herdr-relay start --lease` in the
 *   herdr-core terminal `herdr-relay` (`hc run --bg --no-parent --rm`, inheriting this process's `PATH` and the
 *   repository as its working directory), its output appended to `~/Library/Logs/herdr-relay.log`. The terminal name
 *   makes a second start atomic (`name_taken`). Then `hc get herdr-relay --json` decides: `state` `live` → running or
 *   starting (exit 0); another state → the finished terminal is removed by its immutable `address` (`hc rm
 *   <address>`, never by name, so a racing start's new terminal is never hit) and the start retried once; `hc get`
 *   failing or naming no state or usable address → nothing is touched (exit 1). The bridge's own single-instance
 *   check makes a redundant start harmless. Exit 0 started, already live or off; 1 on failure. No HTTP request.
 *
 * Presence of the file is the switch. {@link parseAutostart} makes the checks the mirror mod makes before running the
 * launcher (`mods/herdr-relay-mirror/autostart.js`), so `doctor` reports what the mod would do.
 */

import { join } from "@std/path";
import { ensureStateDir } from "../src/auth/token.ts";
import { ConfigError, homeFrom } from "../src/config.ts";
import { messageOf } from "../src/core/errors.ts";
import type { ExecResult, LauncherHost } from "./host.ts";

export const AUTOSTART_FILE = "autostart.json";
/** The `v` this herdr-relay reads and writes. */
export const AUTOSTART_VERSION = 1;
/** The herdr-core terminal the bridge runs in (`hc get|kill herdr-relay`). */
export const AUTOSTART_TERMINAL = "herdr-relay";
/** The launcher shim, relative to the repository: what `autostart.json` names and the mirror mod runs. */
export const LAUNCHER_SHIM = "packages/bridge/bin/herdr-relay";
/** The log file, relative to `HOME`. */
export const AUTOSTART_LOG = "Library/Logs/herdr-relay.log";
/** The longest `path` the mirror mod accepts. */
export const AUTOSTART_PATH_MAX = 8192;
/** `/bin/sh -c`'s script: `$1` the launcher, `$2` the log file. */
export const AUTOSTART_SCRIPT =
  `echo "--- herdr-relay autostart $(date) ---" >>"$2"; exec /bin/sh "$1" start --lease >>"$2" 2>&1`;

export type AutostartAction = "on" | "off" | "run";

export interface AutostartRecord {
  v: typeof AUTOSTART_VERSION;
  /** The launcher shim (absolute, ending in `/packages/bridge/bin/herdr-relay`). */
  launcher: string;
  /** The `PATH` the mirror mod runs the launcher with. */
  path: string;
}

export type RecordedAutostart =
  | { kind: "absent" }
  | { kind: "ok"; record: AutostartRecord }
  | { kind: "newer"; v: number }
  | { kind: "invalid"; reason: string };

export function isAutostartAction(word: string): word is AutostartAction {
  return word === "on" || word === "off" || word === "run";
}

/** The launcher shim of the repository at `repo`. */
export function launcherOf(repo: string): string {
  return join(repo, LAUNCHER_SHIM);
}

/** The log file under `home`. */
export function autostartLogOf(home: string): string {
  return join(home, AUTOSTART_LOG);
}

/** `hc`'s arguments for `autostart run` (`$0` of the script is `herdr-relay`). */
export function autostartRunArgs(launcher: string, log: string): string[] {
  return [
    "run",
    "--bg",
    "--json",
    "--no-parent",
    "--rm",
    "--name",
    AUTOSTART_TERMINAL,
    "--",
    "/bin/sh",
    "-c",
    AUTOSTART_SCRIPT,
    "herdr-relay",
    launcher,
    log,
  ];
}

// deno-lint-ignore no-control-regex
const CONTROL = /[\x00-\x1f\x7f]/;

/** Why `value` is not a launcher the mirror mod runs, or null. */
function launcherProblem(value: unknown): string | null {
  if (typeof value !== "string") return "launcher is missing";
  if (CONTROL.test(value)) return "launcher contains a control character";
  if (!value.startsWith("/") || !value.endsWith(`/${LAUNCHER_SHIM}`)) {
    return `launcher ${value} is not an absolute path ending in /${LAUNCHER_SHIM}`;
  }
  return null;
}

/** Why `value` is not a `PATH` the mirror mod runs the launcher with, or null. */
function pathProblem(value: unknown): string | null {
  if (typeof value !== "string") return "path is missing";
  if (value.length === 0 || value.length > AUTOSTART_PATH_MAX) {
    return `path is empty or longer than ${AUTOSTART_PATH_MAX} characters`;
  }
  return CONTROL.test(value) ? "path contains a control character" : null;
}

/** `autostart.json`'s text, checked as the mirror mod checks it. */
export function parseAutostart(text: string): Exclude<RecordedAutostart, { kind: "absent" }> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { kind: "invalid", reason: "not JSON" };
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { kind: "invalid", reason: "not a v1 record" };
  }
  const { v, launcher, path } = data as Record<string, unknown>;
  if (typeof v === "number" && v > AUTOSTART_VERSION) return { kind: "newer", v };
  if (v !== AUTOSTART_VERSION) return { kind: "invalid", reason: "not a v1 record" };
  const problem = launcherProblem(launcher) ?? pathProblem(path);
  if (problem !== null) return { kind: "invalid", reason: problem };
  return { kind: "ok", record: { v: AUTOSTART_VERSION, launcher: launcher as string, path: path as string } };
}

/** `<state>/autostart.json`; unreadable counts as invalid. */
export async function readAutostart(stateDir: string): Promise<RecordedAutostart> {
  let text: string;
  try {
    text = await Deno.readTextFile(join(stateDir, AUTOSTART_FILE));
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return { kind: "absent" };
    return { kind: "invalid", reason: messageOf(e) };
  }
  return parseAutostart(text);
}

export interface AutostartOptions {
  host: LauncherHost;
  /** `<state>`: `autostart.json` goes there. */
  stateDir: string;
  action: AutostartAction;
  out: (line: string) => void;
  err: (line: string) => void;
}

/** `herdr-relay autostart on|off|run`; resolves to the exit code. */
export async function autostart(o: AutostartOptions): Promise<number> {
  try {
    return await (o.action === "on" ? on(o) : o.action === "off" ? off(o) : run(o));
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    o.err(`herdr-relay: ${e.message}`);
    return 2;
  }
}

async function on(o: AutostartOptions): Promise<number> {
  const { host } = o;
  const log = autostartLogOf(homeFrom(host.env));
  const path = host.env.get("PATH") ?? "";
  const pathIssue = path === "" ? "PATH is unset or empty" : pathProblem(path);
  if (pathIssue !== null) {
    o.err(`herdr-relay: autostart: ${pathIssue}; the mirror mod runs the launcher with this shell's PATH`);
    return 2;
  }
  const record: AutostartRecord = { v: AUTOSTART_VERSION, launcher: launcherOf(host.repo), path };
  const launcherIssue = launcherProblem(record.launcher);
  if (launcherIssue !== null) {
    o.err(`herdr-relay: autostart: the mirror mod cannot run this launcher: ${launcherIssue}`);
    return 1;
  }
  const file = join(o.stateDir, AUTOSTART_FILE);
  const recorded = await readAutostart(o.stateDir);
  if (recorded.kind === "newer") {
    o.err(`herdr-relay: autostart: ${file} has version ${recorded.v}, written by a newer herdr-relay; left unchanged`);
    return 1;
  }
  if (recorded.kind === "invalid") o.err(`herdr-relay: autostart: ${file} (${recorded.reason}) is replaced`);
  const tmp = `${file}.${Deno.pid}.tmp`;
  try {
    await ensureStateDir(o.stateDir);
    await Deno.writeTextFile(tmp, `${JSON.stringify(record)}\n`, { mode: 0o600 });
    await Deno.rename(tmp, file);
  } catch (e) {
    await Deno.remove(tmp).catch(() => {});
    o.err(`herdr-relay: autostart: cannot write ${file}: ${messageOf(e)}`);
    return 1;
  }
  o.out(`Autostart is on: wrote ${file} (this launcher, this shell's PATH).`);
  o.out(
    "While Herdr shows a layout with the mirror's entry, the mirror mod starts the bridge in the herdr-core terminal " +
      `${AUTOSTART_TERMINAL} (log: ${log}); it stops itself within about two minutes after Herdr quits.`,
  );
  o.out("Install the mod: herdr-relay install-mod");
  o.out("Publish once: herdr-relay serve");
  return 0;
}

async function off(o: AutostartOptions): Promise<number> {
  const file = join(o.stateDir, AUTOSTART_FILE);
  try {
    await Deno.remove(file);
  } catch (e) {
    if (!(e instanceof Deno.errors.NotFound)) {
      o.err(`herdr-relay: autostart: cannot remove ${file}: ${messageOf(e)}`);
      return 1;
    }
  }
  o.out("Autostart is off.");
  o.out(`A running bridge keeps running; stop it with: hc kill ${AUTOSTART_TERMINAL}`);
  return 0;
}

async function run(o: AutostartOptions): Promise<number> {
  const { host } = o;
  const recorded = await readAutostart(o.stateDir);
  if (recorded.kind === "absent") {
    o.out("autostart is off");
    return 0;
  }
  if (recorded.kind !== "ok") {
    const file = join(o.stateDir, AUTOSTART_FILE);
    const why = recorded.kind === "newer"
      ? `has version ${recorded.v}, written by a newer herdr-relay`
      : `(${recorded.reason}): herdr-relay autostart on`;
    o.err(`herdr-relay: autostart: ${file} ${why}`);
    return 1;
  }
  const log = autostartLogOf(homeFrom(host.env));
  const args = autostartRunArgs(recorded.record.launcher, log);
  const hc = (a: string[]) => host.exec("hc", a, host.repo);
  try {
    let r = await hc(args);
    /** The finished terminal removed before the retry; null before it. */
    let removed: string | null = null;
    while (r.code !== 0 && `${r.stdout}\n${r.stderr}`.includes("name_taken")) {
      const holder = await nameHolder(hc);
      if (holder.kind === "live") {
        o.out("already running or starting");
        return 0;
      }
      if (holder.kind === "unknown") {
        o.err(
          `herdr-relay: autostart: a terminal named ${AUTOSTART_TERMINAL} holds the name and its state is unknown ` +
            `(${holder.detail}); not touching it`,
        );
        return 1;
      }
      if (removed !== null) {
        o.err(
          `herdr-relay: autostart: after hc rm ${removed}, ${holder.address} (${holder.state}) holds the name ` +
            `${AUTOSTART_TERMINAL}; not touching it`,
        );
        return 1;
      }
      // `hc rm`'s own code is not judged: `--rm` may have removed the terminal already; the retried `hc run` decides.
      removed = holder.address;
      await hc(["rm", holder.address]);
      r = await hc(args);
    }
    if (r.code === 0) {
      o.out(`started the bridge (herdr-core terminal ${AUTOSTART_TERMINAL}; log ${log})`);
      return 0;
    }
    o.err(`herdr-relay: autostart: ${lastLine(r)}`);
    return 1;
  } catch (e) {
    o.err(`herdr-relay: autostart: cannot run hc: ${messageOf(e)}`);
    return 1;
  }
}

/** A terminal address `hc rm` may be given: word characters, `/`, `.`, `-`; never a leading `-` (an option). */
const TERMINAL_ADDRESS = /^(?!-)[\w/.-]+$/;

type NameHolder =
  | { kind: "live" }
  | { kind: "finished"; address: string; state: string }
  | { kind: "unknown"; detail: string };

/** What holds the terminal name, from `hc get herdr-relay --json`'s top-level `address` and `state`. */
async function nameHolder(hc: (args: string[]) => Promise<ExecResult>): Promise<NameHolder> {
  const r = await hc(["get", AUTOSTART_TERMINAL, "--json"]);
  if (r.code !== 0) return { kind: "unknown", detail: `hc get: ${lastLine(r)}` };
  let data: unknown;
  try {
    data = JSON.parse(r.stdout);
  } catch {
    return { kind: "unknown", detail: "hc get --json printed no JSON" };
  }
  const { address, state } = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  if (state === "live") return { kind: "live" };
  if (typeof state !== "string" || state === "") return { kind: "unknown", detail: "hc get --json names no state" };
  if (typeof address !== "string" || !TERMINAL_ADDRESS.test(address)) {
    return { kind: "unknown", detail: `hc get --json names state ${state} but no usable address` };
  }
  return { kind: "finished", address, state };
}

/** The last non-empty line `hc` wrote to stderr, else stdout, else its exit code. */
function lastLine(r: ExecResult): string {
  const last = (text: string) => text.trim().split("\n").at(-1)?.trim() ?? "";
  return last(r.stderr) || last(r.stdout) || `hc exited ${r.code}`;
}
