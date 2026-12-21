/**
 * What is blocked on devices with the running Herdr (U5, COMPATIBILITY.md): the device banner shows for these only, never
 * for a version or contract-file difference alone (drift, `./check.ts`, is for `herdr-relay doctor` and the log).
 *
 * - `command`: the names Herdr's `commands()` lists (as the bridge serves it: the fresh mirror's, `herdr-app
 *   commands`'s, the stale mirror's or the bundled list) that herdr-relay does not classify, so devices are refused
 *   them; one entry, replaced whenever that list changes.
 * - `mod-load`: a mod Herdr ships (a built-in `herdr-shipped*` profile governs its folder) whose `main.js` failed to
 *   load; cleared when that folder's host runs or stops.
 * - `mod-call`: such a mod's call refused under one of {@link IMPACT_RULES} (except an `sh -c` literal herdr-relay
 *   reviewed for that folder, `REVIEWED_REFUSED_SH` in `../policy/exec.table.ts`), or its use of an API its host does
 *   not implement (a placeholder of a name Herdr declares, a stub: `error {where: "unknown-api"}`, reported once per
 *   name per host); one entry per folder, rule (or `unknown-api`) and name (at most {@link IMPACT_MAX} per folder),
 *   cleared when that folder's host starts again or stops.
 *
 * A user's own mod never raises an entry: its view already shows its error. Details reach devices: they name mod folders,
 * commands, program names and module API names only, never a path.
 */

import type { CompatImpact, HostError, HostStatus, PolicyLogRecord, PolicyRule } from "@herdr-relay/protocol";
import { DECL_SPECIFIER, LOAD_FAILED } from "../hosts/mod.ts";
import { reviewedRefusal } from "../policy/exec.table.ts";
import type { ProfileSet } from "../policy/mod.ts";

/** The refusals of a shipped mod's call that count as blocked: not on the exec allowlist, an unknown command or RPC. */
export const IMPACT_RULES = ["E16", "run.unknown", "rpc.unknown"] as const;
/** Entries {@link ImpactTracker.list} returns at most (the protocol's bound). */
export const IMPACT_MAX = 8;

/** Longest detail and banner (the protocol's bound). */
const DETAIL_MAX = 300;
/** Names one `command` detail lists before "and N more". */
const NAMES_SHOWN = 6;
/** The built-in profiles of Herdr's own mods: `herdr-shipped` and `herdr-shipped-<folder>`. */
const SHIPPED_PROFILE_PREFIX = "herdr-shipped";
/** A mod folder name an entry may name (the protocol bounds `folder` to 128 characters). */
const FOLDER = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
/** A program or method name a `mod-call` detail may name. */
const NAME = /^[A-Za-z0-9._:+-]{1,64}$/;
/** A command name a `command` detail may name: Herdr's `<area>.<name>` form (`app.download_update`). */
const COMMAND = /^[a-z][a-z0-9_]{0,31}(?:\.[a-z0-9_]{1,63}){1,3}$/;
/** An API name an `unknown-api` detail may name after its module: an identifier, or one of its properties. */
const API_NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}(?:\.[A-Za-z_$][A-Za-z0-9_$]{0,63})?$/;

const RULES: ReadonlySet<PolicyRule> = new Set(IMPACT_RULES);
const compare = (a: CompatImpact, b: CompatImpact) => (a.detail < b.detail ? -1 : a.detail > b.detail ? 1 : 0);
const bounded = (text: string) => (text.length > DETAIL_MAX ? `${text.slice(0, DETAIL_MAX - 1)}…` : text);

/** Whether a profile id is one of `profiles`' built-in profiles for Herdr's own mods (`herdr-shipped*`). */
export function shippedProfiles(profiles: ProfileSet): (profileId: string | undefined) => boolean {
  const ids = new Set(
    profiles.entries.filter((e) => e.source === "builtin" && e.profile.id.startsWith(SHIPPED_PROFILE_PREFIX))
      .map((e) => e.profile.id),
  );
  return (profileId) => profileId !== undefined && ids.has(profileId);
}

export interface ImpactTrackerOptions {
  /** Whether the profile id (a host status's or a policy record's) governs one of Herdr's own mods. */
  shipped(profileId: string | undefined): boolean;
  /** Called after every change of {@link ImpactTracker.list}. */
  onChange(): void;
}

/**
 * The current {@link CompatImpact} entries, fed by the served command list, the host statuses and errors and the
 * policy log.
 */
export class ImpactTracker {
  readonly #o: ImpactTrackerOptions;
  #command: CompatImpact | null = null;
  /** Folder → its `mod-load` entry. */
  readonly #loads = new Map<string, CompatImpact>();
  /** Folder → `<rule>\0<name>` → its `mod-call` entry. */
  readonly #calls = new Map<string, Map<string, CompatImpact>>();

  constructor(o: ImpactTrackerOptions) {
    this.#o = o;
  }

  /**
   * The names `herdr-app commands` lists that herdr-relay does not classify (empty: none, or no list). Only names in
   * Herdr's `<area>.<name>` form are shown; others are counted, never named.
   */
  commands(unclassified: readonly string[]): void {
    let next: CompatImpact | null = null;
    if (unclassified.length > 0) {
      const what = unclassified.length === 1 ? "1 command" : `${unclassified.length} commands`;
      const named = unclassified.filter((n) => COMMAND.test(n));
      const shown = named.slice(0, NAMES_SHOWN).join(", ");
      const more = unclassified.length > Math.min(named.length, NAMES_SHOWN)
        ? ` and ${unclassified.length - Math.min(named.length, NAMES_SHOWN)} more`
        : "";
      const list = shown === "" ? "" : `: ${shown}${more}`;
      next = { kind: "command", detail: bounded(`${what} not available on devices yet${list}`) };
    }
    if (next?.detail === this.#command?.detail) return;
    this.#command = next;
    this.#o.onChange();
  }

  /** A folder's host status (the supervisor's `handlers.status`). */
  host(status: HostStatus): void {
    const { folder, state } = status;
    let changed = false;
    if (state === "failed") {
      const load = FOLDER.test(folder) && status.reason?.startsWith(LOAD_FAILED) === true &&
        this.#o.shipped(status.profile);
      if (load && !this.#loads.has(folder)) {
        this.#loads.set(folder, { kind: "mod-load", folder, detail: bounded(`${folder} did not load`) });
        changed = true;
      } else if (!load) changed = this.#loads.delete(folder);
    } else if (state === "running" || state === "stopped") changed = this.#loads.delete(folder);
    if (state !== "running" && state !== "failed") changed = this.#calls.delete(folder) || changed;
    if (changed) this.#o.onChange();
  }

  /** One policy decision (every record the policy log receives). */
  policy(record: PolicyLogRecord): void {
    const { folder, rule } = record;
    if (record.decision !== "refuse" || !RULES.has(rule) || folder === null || !FOLDER.test(folder)) return;
    if (!this.#o.shipped(record.profile)) return;
    // An `sh -c` literal herdr-relay reviewed for this folder and refuses on purpose: nothing new is blocked.
    if (rule === "E16" && reviewedRefusal(folder, record.literal)) return;
    const method = NAME.test(record.method) ? record.method : "a call";
    // A program is named only by a bare name (`git`); a path, even its last part, would name a file on this Mac.
    const base = record.argv[0];
    const name = base !== undefined && !base.includes("/") && NAME.test(base) && base !== method ? base : null;
    const what = name === null ? method : `${method} ${name}`;
    this.#call(folder, `${rule}\0${name ?? ""}`, `${folder} uses ${what}, which herdr-relay does not allow`);
  }

  /**
   * One host error of `folder` (the supervisor's `handlers.error`) under the profile `profileId`: an `unknown-api` one
   * (`<module>:<name>`) is a `mod-call` entry. The API is named only as a module specifier and an identifier
   * (`herdr.futureSync`, `websocket.WebSocket.connect`), else as "an API".
   */
  hostError(folder: string, profileId: string | undefined, msg: HostError): void {
    if (msg.where !== "unknown-api" || !FOLDER.test(folder) || !this.#o.shipped(profileId)) return;
    const colon = msg.error.indexOf(":");
    const module = msg.error.slice(0, colon);
    const name = msg.error.slice(colon + 1);
    const api = colon > 0 && DECL_SPECIFIER.test(module) && API_NAME.test(name) ? `${module}.${name}` : null;
    this.#call(
      folder,
      `unknown-api\0${api ?? ""}`,
      `${folder} uses ${api ?? "an API"}, which herdr-relay does not support yet`,
    );
  }

  /** Adds the `mod-call` entry `key` of `folder` unless it is there or the folder has {@link IMPACT_MAX} already. */
  #call(folder: string, key: string, detail: string): void {
    let calls = this.#calls.get(folder);
    if (calls?.has(key) || (calls?.size ?? 0) >= IMPACT_MAX) return;
    if (calls === undefined) this.#calls.set(folder, calls = new Map());
    calls.set(key, { kind: "mod-call", folder, detail: bounded(detail) });
    this.#o.onChange();
  }

  /** `command`, then `mod-load`, then `mod-call` entries (each kind by detail), at most {@link IMPACT_MAX}. */
  list(): CompatImpact[] {
    const out: CompatImpact[] = this.#command === null ? [] : [this.#command];
    out.push(...[...this.#loads.values()].sort(compare));
    out.push(...[...this.#calls.values()].flatMap((calls) => [...calls.values()]).sort(compare));
    return out.slice(0, IMPACT_MAX).map((e) => ({ ...e }));
  }
}

/** The device banner: absent when nothing is blocked, else the first entry's detail and how many more there are. */
export function impactBanner(version: string | null, impact: readonly CompatImpact[]): string | undefined {
  if (impact.length === 0) return undefined;
  const more = impact.length > 1 ? ` (and ${impact.length - 1} more)` : "";
  return bounded(`Herdr ${version ?? "version unknown"}: ${impact[0].detail}${more}`);
}
