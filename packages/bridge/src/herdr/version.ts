/**
 * The running Herdr's version and its compatibility check (COMPATIBILITY.md §2), with the bridge's own read-only
 * `herdr-app` calls — not mod execs, so no policy row: `herdr-app --version`, `herdr-app commands` and, for a bridge
 * started with `--lease` (`../lease.ts`), `herdr-app status`; each with a cleared environment (HOME, PATH,
 * HERDR_APP_HOME).
 *
 * {@link HerdrVersion} runs `--version` and `commands` at start, observes the app home's contract surfaces
 * (`../compat/check.ts`) and logs the version and the compat outcome whenever either changes; it runs all three again
 * after `herdr.d.ts`, `gpui-kit.d.ts` or `installed.json` changes ({@link watchContractFiles}, one run per burst). The
 * version is a fresh mirror report's `updates().app.version`, else `herdr-app --version`'s, else unknown: a stale or
 * cached mirror report never decides (it is logged once as "last seen"), since the window may have been updated since.
 * The `herdr-app commands` entries of the last observation ({@link HerdrVersion.capture}) are `commands()` until the
 * mirror mod reports the live list, when every name it listed has a readable entry.
 * {@link herdrAppRunning} is the lease's liveness probe.
 */

import type { CommandInfo, HelloCompat } from "@herdr-relay/protocol";
import { join } from "@std/path";
import { messageOf } from "../core/errors.ts";
import {
  type CommandsCapture,
  type CompatObservation,
  type CompatReport,
  compatReport,
  compatSummary,
  type CompatSummaryExtra,
  helloCompat,
  observeCompat,
  parseCommandsCapture,
} from "../compat/check.ts";
import { herdrVersionOf, runCapped, TIMED_OUT_EXIT_CODE } from "../policy/mod.ts";

/** Deadline of the version probe. */
export const HERDR_APP_VERSION_TIMEOUT_MS = 5_000;
/** Deadline of the `herdr-app commands` capture. */
export const HERDR_APP_COMMANDS_TIMEOUT_MS = 5_000;
/** Deadline of the `herdr-app status` liveness probe. */
export const HERDR_APP_STATUS_TIMEOUT_MS = 5_000;

/** What the bridge's own `herdr-app` calls run with. */
export interface HerdrAppEnv {
  home: string;
  appHome: string;
  PATH: string;
}

/**
 * Runs `herdr-app --version` and returns the version it prints, or null when it exits non-zero or prints none.
 * Throws when `herdr-app` cannot start.
 */
export async function probeHerdrAppVersion(o: HerdrAppEnv): Promise<string | null> {
  const r = await runCapped({
    command: "herdr-app",
    args: ["--version"],
    env: { HOME: o.home, PATH: o.PATH, HERDR_APP_HOME: o.appHome },
    clearEnv: true,
    timeoutMs: HERDR_APP_VERSION_TIMEOUT_MS,
  });
  return r.code === 0 ? herdrVersionOf(r.stdout) : null;
}

/** Runs `herdr-app commands` (read-only: it lists the commands keys.json may bind) and reads the names it lists. */
export async function captureHerdrAppCommands(o: HerdrAppEnv): Promise<CommandsCapture> {
  let r;
  try {
    r = await runCapped({
      command: "herdr-app",
      args: ["commands"],
      env: { HOME: o.home, PATH: o.PATH, HERDR_APP_HOME: o.appHome },
      clearEnv: true,
      timeoutMs: HERDR_APP_COMMANDS_TIMEOUT_MS,
    });
  } catch (e) {
    return { ok: false, reason: `herdr-app commands: ${messageOf(e)}`, malformed: false };
  }
  if (r.code !== 0) {
    const why = r.stderr.trim().split("\n").at(-1);
    return { ok: false, reason: `herdr-app commands exited ${r.code}${why ? `: ${why}` : ""}`, malformed: false };
  }
  return parseCommandsCapture(r.stdout);
}

/**
 * Whether Herdr runs for `appHome`: `herdr-app status` exits 0, or does not answer in time. Without a Herdr it exits at
 * once (2, "no Herdr window at <appHome>/herdr-app.sock"); it waits, without a limit of its own, only for a Herdr that
 * holds that socket and is too busy to answer. False on any other exit. Throws when `herdr-app` cannot start (the lease
 * counts that as not running).
 */
export async function herdrAppRunning(o: HerdrAppEnv, run: typeof runCapped = runCapped): Promise<boolean> {
  const { code } = await run({
    command: "herdr-app",
    args: ["status"],
    env: { HOME: o.home, PATH: o.PATH, HERDR_APP_HOME: o.appHome },
    clearEnv: true,
    timeoutMs: HERDR_APP_STATUS_TIMEOUT_MS,
  });
  return code === 0 || code === TIMED_OUT_EXIT_CODE;
}

/** A burst of changes to {@link CONTRACT_FILES} is observed again once, this long after its last change. */
export const HERDR_REOBSERVE_DEBOUNCE_MS = 1_000;
/**
 * The app home files whose change makes {@link HerdrVersion} observe again (Herdr rewrites them when it updates; the
 * mod hosts' module surface is generated from the two declaration files, `../hosts/surface.ts`).
 */
export const CONTRACT_FILES: readonly string[] = ["herdr.d.ts", "gpui-kit.d.ts", "installed.json"];

/**
 * Watches `appHomeReal` (the real path: events name real paths; not recursively) and calls `changed` for every event
 * naming one of its {@link CONTRACT_FILES} ({@link HerdrVersion} debounces). Returns the stop function; a folder that
 * cannot be watched is logged and not followed.
 */
export function watchContractFiles(
  appHomeReal: string,
  changed: () => void,
  log: (line: string) => void,
): () => void {
  let watcher: Deno.FsWatcher;
  try {
    watcher = Deno.watchFs(appHomeReal, { recursive: false });
  } catch (e) {
    log(`cannot watch ${appHomeReal}: ${messageOf(e)}; a Herdr update is noticed on the bridge's next start`);
    return () => {};
  }
  const files = CONTRACT_FILES.map((name) => join(appHomeReal, name));
  (async () => {
    try {
      for await (const ev of watcher) {
        // Reading the files (the observation itself) must not count as a change.
        if (ev.kind === "access") continue;
        if (ev.paths.some((p) => files.includes(p))) changed();
      }
    } catch (e) {
      if (!(e instanceof Deno.errors.BadResource)) log(`app home watch ended: ${messageOf(e)}`);
    }
  })();
  return () => {
    try {
      watcher.close();
    } catch {
      // already closed
    }
  };
}

/** A successful `herdr-app commands` capture as {@link HerdrVersion.capture} gives it. */
export interface CommandsRead {
  /** Every name it listed, sorted, each once. */
  names: readonly string[];
  /** Its entries that are a `CommandInfo` once pruned (at most `COMMANDS_LIST_MAX`). */
  list: readonly CommandInfo[];
  /** Names with no entry in `list`: when not 0, `list` is not Herdr's whole `commands()`. */
  unread: number;
}

/** What the mirror mod reported of Herdr's version. */
export interface MirrorVersion {
  /** `updates().app.version` (empty: none). */
  version: string;
  /** Whether the report is fresh (a POST within the mirror's stale window); a stale or cached one never decides. */
  fresh: boolean;
}

export interface HerdrVersionOptions extends HerdrAppEnv {
  /** The mirror mod's version report (undefined: none). */
  mirrorVersion?: () => MirrorVersion | undefined;
  log: (line: string) => void;
  /** `herdr-app --version` (default {@link probeHerdrAppVersion}; a throw: it cannot start). */
  probe?: (o: HerdrAppEnv) => Promise<string | null>;
  /** `herdr-app commands` (default {@link captureHerdrAppCommands}). */
  commands?: (o: HerdrAppEnv) => Promise<CommandsCapture>;
  /**
   * Follows {@link CONTRACT_FILES} from {@link HerdrVersion.start} until {@link HerdrVersion.close}: calls `changed`
   * on each change and returns the stop function (the bridge passes {@link watchContractFiles}). Absent: observed once
   * (`herdr-relay doctor`).
   */
  watch?: (changed: () => void) => () => void;
  /** Default {@link HERDR_REOBSERVE_DEBOUNCE_MS}. */
  debounceMs?: number;
  /** Called after {@link HerdrVersion.note} logged a change of the version or of its compat outcome. */
  onChange?: () => void;
  /**
   * Called after a re-observation (a change of {@link CONTRACT_FILES}) was applied, before it is noted: the capture
   * and the contract files may have changed.
   */
  onReobserved?: () => void;
}

/** The running Herdr's version and how it compares with the versions herdr-relay was tested with. */
export class HerdrVersion {
  readonly #o: HerdrVersionOptions;
  readonly #debounceMs: number;
  /** `herdr-app --version` at the last observation (null: unknown). */
  #probed: string | null = null;
  /** The version and compat lines last logged (undefined: none yet). */
  #noted: { version: string | null; lines: string } | undefined = undefined;
  /** The stale mirror version last logged as "last seen". */
  #lastSeen: string | undefined = undefined;
  /** The app home's contract surfaces at the last observation (null: not observed yet). */
  #observed: CompatObservation | null = null;
  /** What `herdr-app commands` gave at the last observation ({@link capture}). */
  #capture: CommandsRead | null = null;
  /** The last report and the version it is for. */
  #reported: { version: string | null; report: CompatReport } | null = null;
  #stopWatch: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Settles when the run of the current burst ({@link refresh}) has finished. */
  #burst: PromiseWithResolvers<void> | null = null;
  /** Observations ({@link start}'s and each {@link refresh} run) run one after another on this chain; never rejects. */
  #runs: Promise<void> = Promise.resolve();
  /** Observations begun so far: each takes the next number when it starts on the chain (start's is 1). */
  #generation = 0;
  /** The number of the observation last applied (0: none); an older or equal one is never applied. */
  #applied = 0;
  #closed = false;

  constructor(o: HerdrVersionOptions) {
    this.#o = o;
    this.#debounceMs = o.debounceMs ?? HERDR_REOBSERVE_DEBOUNCE_MS;
  }

  /**
   * Follows the contract files (with `watch`, before observing, so a change during start is not missed), runs
   * `herdr-app --version` and `herdr-app commands`, observes the app home's contract surfaces and logs the outcome. The
   * observation is the first on the serial chain; a re-observation a change asks for runs after it. Rejects when the
   * observation fails; nothing is applied when {@link close} came first.
   */
  async start(): Promise<void> {
    if (this.#o.watch && !this.#closed) this.#stopWatch = this.#o.watch(() => void this.refresh());
    if (await this.#enqueue(() => this.#observe())) this.note();
  }

  /** Stops following the contract files; a pending re-observation does not run, a running one is not applied. */
  close(): void {
    this.#closed = true;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#burst?.resolve();
    this.#burst = null;
    this.#stopWatch?.();
    this.#stopWatch = null;
  }

  /**
   * Observes again ({@link start}'s probe, capture and surfaces, then {@link note}) once no call came for `debounceMs`:
   * a burst of calls is one run. The promise settles when that run has finished (at once after {@link close}).
   */
  refresh(): Promise<void> {
    if (this.#closed) return Promise.resolve();
    clearTimeout(this.#timer);
    const burst = this.#burst ??= Promise.withResolvers<void>();
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#burst = null;
      void this.#enqueue(() => this.#reobserve()).then(() => burst.resolve());
    }, this.#debounceMs);
    return burst.promise;
  }

  /**
   * The running Herdr's version (compat, a profile's `requires.herdr`): a fresh mirror report's, else
   * `herdr-app --version`'s, else null.
   */
  current(): string | null {
    return this.#fresh() ?? this.#probed;
  }

  /** Where {@link current} comes from: the fresh mirror report, `herdr-app --version`, or nowhere (null). */
  source(): "mirror" | "herdr-app" | null {
    if (this.#fresh() !== null) return "mirror";
    return this.#probed !== null ? "herdr-app" : null;
  }

  /**
   * Logs the version and its compat outcome whenever either changes, then calls `onChange`; a stale mirror report of
   * another version is logged once per version as "last seen".
   */
  note(): void {
    const version = this.current();
    const reported = this.#o.mirrorVersion?.();
    if (reported && !reported.fresh && reported.version && reported.version !== version) {
      if (reported.version !== this.#lastSeen) {
        this.#lastSeen = reported.version;
        this.#o.log(`Herdr ${reported.version} last seen by the mirror mod (stale: not used as the version)`);
      }
    }
    const report = this.#reportFor(version);
    const summary = report === null ? [] : compatSummary(report).slice(1);
    const lines = summary.join("\n");
    if (this.#noted !== undefined && this.#noted.version === version && this.#noted.lines === lines) return;
    this.#noted = { version, lines };
    const from = this.source() === "mirror" ? "mirror mod" : "herdr-app --version";
    this.#o.log(version ? `Herdr ${version} (${from})` : "Herdr version unknown");
    for (const line of summary) this.#o.log(`compat: ${line}`);
    this.#o.onChange?.();
  }

  /** `hello.compat` for the current version (undefined until {@link start} has observed the app home). */
  compat(): HelloCompat | undefined {
    const report = this.#reportFor(this.current());
    return report === null ? undefined : helloCompat(report);
  }

  /**
   * `herdr-relay doctor`'s compat lines for the current version, with `extra`'s (empty until {@link start} has run).
   */
  summary(extra?: CompatSummaryExtra): string[] {
    const report = this.#reportFor(this.current());
    return report === null ? [] : compatSummary(report, extra);
  }

  /**
   * What `herdr-app commands` listed at the last observation: its names and the entries that are a `CommandInfo`;
   * `unread` counts the names with no such entry (an entry a newer Herdr shapes otherwise, or past
   * `COMMANDS_LIST_MAX`). Null: not observed yet, or the capture failed. The same object until the next observation.
   */
  capture(): CommandsRead | null {
    return this.#capture;
  }

  /** The names `herdr-app commands` listed at the last observation that herdr-relay does not classify. */
  unclassified(): readonly string[] {
    return this.#reportFor(this.current())?.commands?.unclassified ?? [];
  }

  /** The fresh mirror report's version, or null. */
  #fresh(): string | null {
    const reported = this.#o.mirrorVersion?.();
    return reported?.fresh && reported.version ? reported.version : null;
  }

  /** Appends `task` to the serial chain and returns its outcome; a rejected task does not break the chain. */
  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#runs.then(task);
    this.#runs = run.then(() => {}, () => {});
    return run;
  }

  /**
   * Runs `herdr-app --version` and `herdr-app commands`, then reads the app home's contract surfaces, and applies the
   * outcome unless {@link close} came meanwhile or a newer observation was already applied. True when applied.
   */
  async #observe(): Promise<boolean> {
    const generation = ++this.#generation;
    const [probe, commands] = await Promise.all([
      (this.#o.probe ?? probeHerdrAppVersion)(this.#o).then(
        (version) => ({ version, error: null }),
        (e) => ({ version: null, error: `herdr-app --version: ${messageOf(e)}` }),
      ),
      (this.#o.commands ?? captureHerdrAppCommands)(this.#o),
    ]);
    const observed = await observeCompat(this.#o.appHome, commands);
    if (probe.error !== null) observed.notes.unshift(probe.error);
    if (this.#closed || generation <= this.#applied) return false;
    this.#applied = generation;
    this.#probed = probe.version;
    this.#observed = observed;
    if (commands.ok) {
      const read = new Set(commands.list.map((c) => c.name)).size;
      this.#capture = { names: commands.names, list: commands.list, unread: commands.names.length - read };
    } else this.#capture = null;
    this.#reported = null;
    return true;
  }

  /** One re-observation (never rejects); logs the outcome when it was applied. */
  async #reobserve(): Promise<void> {
    if (this.#closed) return;
    let applied: boolean;
    try {
      applied = await this.#observe();
    } catch (e) {
      return this.#o.log(`observing Herdr again: ${messageOf(e)}`);
    }
    if (!applied) return;
    this.#o.onReobserved?.();
    this.note();
  }

  #reportFor(version: string | null): CompatReport | null {
    if (this.#observed === null) return null;
    if (this.#reported?.version !== version) {
      this.#reported = { version, report: compatReport(this.#observed, version) };
    }
    return this.#reported.report;
  }
}
