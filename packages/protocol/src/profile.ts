/**
 * Policy profiles (PROFILES.md): a data file that opts known mod folders into more than the `default` profile gives
 * every folder (read its own folder, `data/<folder>` and the space folders; no exec, hc or net). The bridge loads the
 * built-ins (`packages/bridge/profiles/*.json`) and the user's (`<state>/profiles/*.json`); a file holds one profile or
 * a list of them. Invariants: rows stay code (argument-level checks and tests), a profile only enables rows and names
 * values the rows look up (declared scripts → a scoped `deno run` the bridge builds from the declaration, or a named
 * refusal; `sh -c` literal hashes → bridge-native replacements); a folder named by several profiles gets the one with
 * the highest `priority` (default 0 for built-ins, 10 for user profiles; at equal priority a user profile wins, then
 * the lower id).
 *
 * Path patterns (`reads`, `writes`): `/`-separated, no `.`, `..` or empty segments. A last segment `**` means the
 * folder and everything under it; a last segment with `*` means the entries of that folder whose name matches (`*` =
 * any characters but `/`); otherwise the pattern is exactly that file. `{folder}` stands for the mod folder's name.
 * `appHome` patterns are relative to `<appHome>`; `extra` paths start with `~/` (`$HOME`), `/`, `$cockpit.cache/` or
 * `$cockpit.home/` (the `cache`/`home` that `<appHome>/cockpit.json` names; dropped while it names none).
 *
 * Declared scripts (`scripts`, keyed by path relative to `<appHome>` inside one of the profile's folders): the run
 * form (rule E1) names the subcommands (the first argument), how many arguments may follow and what the scoped
 * `deno run` may do besides reading the script itself: read `~/` paths, write one `~/.cache/<name>` folder each, run
 * the programs of {@link SCRIPT_RUN_PROGRAMS}. Network, FFI and `-A` are never granted. The refuse form (rule E2)
 * names the reason every request for that script gets; it never runs.
 */

import { FOLDER_PATTERN } from "./control.ts";
import type { EXEC_RULES } from "./policy-log.ts";
import {
  array,
  boolean,
  define,
  enumOf,
  integer,
  object,
  record,
  type Static,
  string,
  union,
  validate,
  type Validation,
} from "./schema.ts";

/** A profile id: what `hello.hosts[].profile` and `PolicyLogRecord.profile` carry. */
export const PROFILE_ID_PATTERN = "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$";

/** The profile of every folder no profile names (built into the bridge; a file may not use the id). */
export const DEFAULT_PROFILE_ID = "default";

/** Exec rows a profile may enable; the others (E3, E8, E9, E12, E13, E16) are decided by code alone. */
export const PROFILE_EXEC_RULES = ["E1", "E2", "E4", "E5", "E6", "E7", "E10", "E11", "E14", "E15", "E17"] as const;
export type ProfileExecRule = (typeof PROFILE_EXEC_RULES)[number];
const _rulesAreExecRules: readonly (typeof EXEC_RULES)[number][] = PROFILE_EXEC_RULES;

/** Programs a declared script may run (`allow.run`); the bridge maps each to one absolute path (`scripts.ts`). */
export const SCRIPT_RUN_PROGRAMS = ["ps"] as const;
export type ScriptRunProgram = (typeof SCRIPT_RUN_PROGRAMS)[number];

/** A declared script's subcommand (its first argument); never starts with `-`. */
export const SCRIPT_SUBCOMMAND_PATTERN = "^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$";
/** Most subcommands a declared script lists. */
export const SCRIPT_MAX_SUBCOMMANDS = 32;
/** Most arguments a declared script may take after its subcommand (`maxArgs`). */
export const SCRIPT_MAX_ARGS = 8;
/** Longest `refuse` reason. */
export const SCRIPT_REFUSAL_MAX_LENGTH = 200;

/**
 * What a pinned `sh -c` literal is replaced by: the native listing, plain or with project markers (E14), or
 * `fetch-picture.ts` (E15).
 */
export const SH_LITERAL_KINDS = ["listing", "listing-markers", "picture-remote", "picture-local"] as const;
export type ShLiteralKind = (typeof SH_LITERAL_KINDS)[number];

/** `device`: `mod.open` opens the overlay on a device; `host-only`: a device gets a toast instead. */
export const PROFILE_OVERLAYS = ["device", "host-only"] as const;

/** Where the cockpit hub port comes from (`<cockpit.json cache>/hub.json`). */
export const HUB_PORT_SOURCES = ["cockpit.json"] as const;

/**
 * What `net.write` admits on a hub connection (`net.writes`): `act` (the default) — only writes made for a connected
 * device with `act` scope, so neither a mod's own tasks nor `read` devices write; `cockpit-hub` — the bridge reads the
 * cockpit hub's newline-delimited JSON requests and decides each one by its `op` (reads for anyone, actions for a
 * connected `act` device, changes only the Herdr window makes for no one: `packages/bridge/src/policy/hub.table.ts`).
 */
export const NET_WRITE_MODES = ["act", "cockpit-hub"] as const;
export type NetWriteMode = (typeof NET_WRITE_MODES)[number];
/** `net.writes` when a profile enabling net does not name it. */
export const DEFAULT_NET_WRITE_MODE: NetWriteMode = "act";

/** Control characters (C0, DEL, the Unicode line and paragraph separators): never in a path a profile names. */
const CONTROL = String.raw`\x00-\x1f\x7f\u2028\u2029`;
const CONTROL_CHAR = new RegExp(`[${CONTROL}]`, "u");
const SEGMENT = String.raw`(?:[^/*{}\\${CONTROL}]|\{folder\})+`;
const LAST_SEGMENT = String.raw`(?:\*\*|(?:[^/{}\\${CONTROL}]|\{folder\})+)`;
/** No `.` or `..` segment anywhere (`[\s\S]`, not `.`: a line break must not end the search). */
const NO_DOT_SEGMENTS = String.raw`(?!(?:[\s\S]*/)?\.\.?(?:/|$))`;
const PLAIN_SEGMENT = String.raw`[^/*{}\\${CONTROL}]+`;

/** A pattern relative to `<appHome>`. */
export const APP_HOME_PATTERN = `^${NO_DOT_SEGMENTS}(?:${SEGMENT}/)*${LAST_SEGMENT}$`;
/** A pattern under `~`, `/`, `$cockpit.cache` or `$cockpit.home`. */
export const EXTRA_PATH_PATTERN = String.raw`^${NO_DOT_SEGMENTS}(?:~|\$cockpit\.(?:cache|home))?/(?:${SEGMENT}/)*` +
  LAST_SEGMENT + "$";
/** A script path relative to `<appHome>`, inside `mods/<folder>/`. */
export const SCRIPT_PATH_PATTERN = `^${NO_DOT_SEGMENTS}mods/${FOLDER_PATTERN.slice(1, -1)}/(?:${PLAIN_SEGMENT}/)*` +
  `${PLAIN_SEGMENT}$`;
/**
 * A declared script's path segment: no `*`, `{`, `}`, `\`, control character or `,` (Deno separates a permission's
 * paths by `,`).
 */
const SCRIPT_SEGMENT = String.raw`[^/*{}\\${CONTROL},]+`;
/** What a declared script may read: `~/**` (all of `$HOME`), `~/<path>` (that file or folder) or `~/<path>/**`. */
export const SCRIPT_READ_PATTERN = String.raw`^${NO_DOT_SEGMENTS}~/(?:\*\*|(?:${SCRIPT_SEGMENT}/)*` +
  String.raw`${SCRIPT_SEGMENT}(?:/\*\*)?)$`;
/** What a declared script may write: one folder `~/.cache/<name>/**`. */
export const SCRIPT_WRITE_PATTERN = String.raw`^~/\.cache/(?!\.\.?/)${SCRIPT_SEGMENT}/\*\*$`;
/** `>=0.1.13`, `0.1.14`, `>=0.1.13 <0.2.0`: every comparison must hold. */
export const HERDR_RANGE_PATTERN = String.raw`^(?:>=|<=|>|<|=)?\d+\.\d+\.\d+(?: (?:>=|<=|>|<|=)?\d+\.\d+\.\d+)*$`;

const appHomePatterns = () => array(string({ pattern: APP_HOME_PATTERN, maxLength: 512 }));
const extraPaths = () => array(string({ pattern: EXTRA_PATH_PATTERN, maxLength: 1024 }));

/** The run form of a declared script (rule E1): the bridge builds its scoped `deno run` from this. */
export const ScriptRunSpecSchema = define("ScriptRunSpec", () =>
  object({
    subcommands: array(string({ pattern: SCRIPT_SUBCOMMAND_PATTERN }), {
      minItems: 1,
      maxItems: SCRIPT_MAX_SUBCOMMANDS,
      description: "the first argument must be one of these (each listed once)",
    }),
  }, {
    maxArgs: integer({
      minimum: 0,
      maximum: SCRIPT_MAX_ARGS,
      description: "arguments allowed after the subcommand, none starting with -; default 0",
    }),
    allow: object({}, {
      read: array(string({ pattern: SCRIPT_READ_PATTERN, maxLength: 1024 }), {
        description: "~/** (all of $HOME), ~/<path> or ~/<path>/**; the script itself is always readable",
      }),
      write: array(string({ pattern: SCRIPT_WRITE_PATTERN, maxLength: 256 }), {
        description: "~/.cache/<name>/**; must resolve inside ~/.cache, outside the app home and <state>",
      }),
      run: array(enumOf(SCRIPT_RUN_PROGRAMS), { description: "programs by name; each runs from one absolute path" }),
    }, { description: "what the scoped deno run may do; default nothing (network, FFI and -A never)" }),
  }, { description: "rule E1: runs as a scoped deno run built from this declaration" }));
export type ScriptRunSpec = Static<typeof ScriptRunSpecSchema>;

/** The refuse form of a declared script (rule E2): it never runs. */
export const ScriptRefusalSchema = define("ScriptRefusal", () =>
  object(
    {
      refuse: string({
        minLength: 1,
        maxLength: SCRIPT_REFUSAL_MAX_LENGTH,
        description: "the reason every request for the script is refused with",
      }),
    },
    {},
    { description: "rule E2: never runs; every request gets the reason" },
  ));
export type ScriptRefusal = Static<typeof ScriptRefusalSchema>;

/** A declared script: the run form or the refuse form. */
export const ScriptSpecSchema = define("ScriptSpec", () => union([ScriptRunSpecSchema, ScriptRefusalSchema]));
export type ScriptSpec = Static<typeof ScriptSpecSchema>;

export const PolicyProfileSchema = define("PolicyProfile", () =>
  object({
    id: string({ pattern: PROFILE_ID_PATTERN }),
    folders: array(string({ pattern: FOLDER_PATTERN }), {
      minItems: 1,
      description: "exact mod folder names this profile governs",
    }),
  }, {
    $schema: string(),
    description: string(),
    priority: integer({
      minimum: 0,
      maximum: 1000,
      description: "the highest wins for a folder several profiles name; default 0 (built-in) or 10 (user)",
    }),
    requires: object({}, {
      herdr: string({ pattern: HERDR_RANGE_PATTERN, description: "a mismatch is logged; the profile still applies" }),
    }),
    reads: object({}, {
      appHome: appHomePatterns(),
      spaces: boolean({ description: "the space folders; default true" }),
      extra: extraPaths(),
      except: appHomePatterns(),
    }, {
      description:
        "read roots besides the folder itself and data/<folder>; `except`: closed to file reads and folder watches, whatever the roots",
    }),
    writes: object({}, { appHome: appHomePatterns(), extra: extraPaths() }, {
      description: "what this profile's scripts write; listed, not granted (a declared script's allow.write grants)",
    }),
    exec: object({}, {
      rows: array(enumOf(PROFILE_EXEC_RULES)),
      git: object({}, {
        gitDirUnderRoots: boolean({ description: "E4 `--git-dir <dir>` with a value under the read roots" }),
      }),
    }),
    scripts: record(ScriptSpecSchema, {
      keys: SCRIPT_PATH_PATTERN,
      description: "script path relative to <appHome> → its declaration: run (E1) or refuse (E2)",
    }),
    shLiterals: record(enumOf(SH_LITERAL_KINDS), {
      keys: "^[0-9a-f]{64}$",
      description: "sha256 of an `sh -c` literal → its native replacement (E14 listing, E15 pictures)",
    }),
    net: object({ hubPortFrom: enumOf(HUB_PORT_SOURCES) }, {
      writes: enumOf(NET_WRITE_MODES, {
        description:
          "what net.write admits: act (default; a connected act device only) or cockpit-hub (each request by op)",
      }),
    }, {
      description: "net.connect to 127.0.0.1 at the cockpit hub's port",
    }),
    overlay: enumOf(PROFILE_OVERLAYS, { description: "default device" }),
  }));
export type PolicyProfile = Static<typeof PolicyProfileSchema>;

/** A profile file: one profile or a list of them. */
export const PolicyProfileFileSchema = union([PolicyProfileSchema, array(PolicyProfileSchema, { minItems: 1 })]);

/** Rows an `sh -c` literal kind needs. */
const LITERAL_ROW: Readonly<Record<ShLiteralKind, ProfileExecRule>> = {
  listing: "E14",
  "listing-markers": "E14",
  "picture-remote": "E15",
  "picture-local": "E15",
};

/** Problems the schema cannot express; empty when the profile is consistent. */
export function profileProblems(p: PolicyProfile): string[] {
  const out: string[] = [];
  if (p.id === DEFAULT_PROFILE_ID) out.push(`id "${DEFAULT_PROFILE_ID}" is reserved`);
  const dup = p.folders.find((f, i) => p.folders.indexOf(f) !== i);
  if (dup !== undefined) out.push(`folder ${dup} is listed twice`);
  const rows = new Set<string>(p.exec?.rows ?? []);
  for (const [script, spec] of Object.entries(p.scripts ?? {})) {
    const folder = script.split("/")[1];
    if (!p.folders.includes(folder)) out.push(`script ${script} is not in one of the profile's folders`);
    const row = "refuse" in spec ? "E2" : "E1";
    if (!rows.has(row)) out.push(`script ${script} needs ${row}, which is not enabled`);
    // Checked apart from the patterns, which must not be the only guard.
    const named = "refuse" in spec ? [script] : [script, ...spec.allow?.read ?? [], ...spec.allow?.write ?? []];
    for (const path of named) {
      if (CONTROL_CHAR.test(path) || path.split("/").some((s) => s === "." || s === "..")) {
        out.push(`script ${JSON.stringify(script)}: ${JSON.stringify(path)} has a control character or a dot segment`);
      }
    }
    if ("refuse" in spec) continue;
    const lists: [string, readonly string[]][] = [
      ["subcommand", spec.subcommands],
      ["read path", spec.allow?.read ?? []],
      ["write path", spec.allow?.write ?? []],
      ["program", spec.allow?.run ?? []],
    ];
    for (const [what, list] of lists) {
      const again = list.find((v, i) => list.indexOf(v) !== i);
      if (again !== undefined) out.push(`script ${script}: ${what} ${again} is listed twice`);
    }
  }
  for (const [hash, kind] of Object.entries(p.shLiterals ?? {})) {
    if (!rows.has(LITERAL_ROW[kind])) out.push(`sh literal ${hash.slice(0, 12)}… needs ${LITERAL_ROW[kind]}`);
  }
  return out;
}

export type ProfileFileValidation = { ok: true; profiles: PolicyProfile[] } | { ok: false; problems: string[] };

/**
 * Validates a parsed profile file: schema, then each profile's consistency and unique ids within the file. A file is
 * checked as the shape it has (one profile or a list), so a problem is reported where it is (`/scripts/<key>: …`), not
 * as the other shape's mismatch.
 */
export function validateProfileFile(value: unknown): ProfileFileValidation {
  const v: Validation<PolicyProfile | PolicyProfile[]> = Array.isArray(value)
    ? validate(array(PolicyProfileSchema, { minItems: 1 }), value)
    : validate(PolicyProfileSchema, value);
  if (!v.ok) return { ok: false, problems: v.errors.map((e) => `${e.path || "/"}: ${e.message}`) };
  const profiles = Array.isArray(v.value) ? v.value : [v.value];
  const problems: string[] = [];
  profiles.forEach((p, i) => {
    if (profiles.findIndex((q) => q.id === p.id) !== i) problems.push(`profile id ${p.id} is used twice`);
    for (const problem of profileProblems(p)) problems.push(`${p.id}: ${problem}`);
  });
  return problems.length > 0 ? { ok: false, problems } : { ok: true, profiles };
}

/** `major.minor.patch` of a version string (a pre-release suffix is ignored), or null. */
function parseVersion(text: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(text.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

/** Whether a Herdr version satisfies a `requires.herdr` range; null when either cannot be read. */
export function herdrSatisfies(range: string, version: string): boolean | null {
  const have = parseVersion(version);
  if (have === null || !new RegExp(HERDR_RANGE_PATTERN).test(range)) return null;
  return range.split(" ").every((part) => {
    const m = /^(>=|<=|>|<|=)?(.+)$/.exec(part)!;
    const c = compareVersions(have, parseVersion(m[2])!);
    switch (m[1]) {
      case ">=":
        return c >= 0;
      case "<=":
        return c <= 0;
      case ">":
        return c > 0;
      case "<":
        return c < 0;
      default:
        return c === 0;
    }
  });
}
