# Policy profiles: declaring what a mod needs

A device never runs mod code. The bridge runs each mod folder in a sandboxed host on the Mac and decides every request
that leaves that host — `exec`, `hc`, `readTextFile`, `watchFolder`, `net.*` — under the folder's **policy profile**.
A folder that no profile names gets `default`: it reads its own files and nothing runs, unless it is Herdr's own
unedited copy of a shipped mod, which gets the built-in `herdr-shipped` profile (§5). A profile is a JSON data file
that names mod folders and opts them into more.

This guide is for mod authors and for users who install a mod. Section 10 writes a complete profile for
`fixtures/probe-mods/workbench` from this document alone.

Path shorthand: `bridge/` = `packages/bridge/src/`, `protocol/` = `packages/protocol/src/`. Line numbers refer to the
tree this document was written against.

Contents: [1 Limits](#1-what-a-profile-can-and-cannot-do) · [2 Default](#2-default-a-folder-without-a-profile) ·
[3 Files](#3-where-profiles-live) · [4 Fields](#4-field-reference) · [5 Precedence](#5-precedence) ·
[6 Rows](#6-exec-rows-a-profile-can-enable) · [7 `sh -c` pins](#7-why-sh--c-literals-are-hash-pinned) ·
[8 Examples](#8-examples) · [9 Testing](#9-testing-a-profile) · [10 workbench](#10-worked-example-workbench)

---

## 1. What a profile can and cannot do

A profile can:

- switch on exec rows that exist in code (`exec.rows`);
- add read roots (`reads`);
- declare the mod's own scripts: the subcommands a device may run and the reads, cache folder and program each may
  use, or the reason they are refused (`scripts`, §4.2);
- pin the SHA-256 of an `sh -c` literal to one of three native replacements (`shLiterals`);
- allow `net.connect` to the cockpit hub and choose how its writes are decided (`net`);
- keep the mod's overlays in the Herdr window (`overlay`).

Outside `scripts`, a profile cannot add a program, an argument form, a write or a network destination, or loosen a
row's checks. Rows are code (`bridge/policy/exec.table.ts:29-165`, `bridge/policy/exec.ts:237-362`). A profile only
enables rows and names values the rows look up (`protocol/profile.ts:1-9`). A declared script gets no more than its
schema can express: reads under `~`, folders under `~/.cache` to write, and `ps` (§4.2). `writeTextFile` is refused
for every folder (`bridge/herdr/source.ts:19-21`); only scripts write: a declared script into its `~/.cache` folders,
and the code-defined picture runner (E15) into `data/cockpit/show`.

The bridge's own Deno permissions stay the outer bound. Its `--allow-read` is `$HOME`, `/tmp` and its own files, and its
`--deny-read` lists credential and browser-data folders (`deno.json:64`, `bridge/platform.ts:110-147`). A profile
root outside them stays unreadable. No root reaches that deny list either at the real path an entry links to: a space
folder `~/dotfiles` holding `~/.ssh`'s target is readable, but nothing in that target is (`path is on the bridge's deny
list`). The bridge resolves those real paths in a small child process of its own; until it has them, every read is
refused, in `~` or not (`credential folders could not be resolved`).

Profiles do not affect:

- the host-state functions (`spaces()`, `terminals()`, `theme()`, …), which every folder gets
  (`bridge/herdr/source.ts:13-18`);
- the `run()` pass-through (E9, `bridge/policy/exec.ts:883-936`);
- the static asset route ([POLICY.md](POLICY.md) §2.1).

## 2. Default: a folder without a profile

Every folder no profile names gets `DEFAULT_PROFILE` (`bridge/policy/profiles.ts:40-47`), except Herdr's own copy of
a shipped mod, which gets `herdr-shipped` (§5):

| Request | Outcome |
|---|---|
| `readTextFile`, `fs/promises` reads, `watchFolder` | `<appHome>/mods/<folder>/**`, `<appHome>/data/<folder>/**` and every space folder (`bridge/policy/read.ts`); files ≤ 1 MiB (`fs/promises` ≤ 2 MiB) |
| `exec`, `hc` | refused: `no profile for <folder>: exec and hc are off` (`bridge/policy/exec.ts:249`) |
| `net.connect` | refused: `no profile for <folder>: net is off` (`bridge/herdr/net.ts:132`) |
| `openOverlay` | opens on devices (`overlay: "device"`) |

A refused `exec`/`hc` resolves with exit code 126 and stderr `herdr-relay: <reason>`
(`bridge/policy/decision.ts:33-39`). Mods already handle non-zero codes.

## 3. Where profiles live

| Source | Location | Default priority | A file that does not load |
|---|---|---|---|
| built-in | `packages/bridge/profiles/*.json` (`bridge/policy/profiles.ts:28`) | 0 | stops the bridge (`ProfileError`, `profiles.ts:119-128`) |
| user | `<state>/profiles/*.json`; `<state>` = `~/.herdr/herdr-relay` (`bridge/config.ts:71-73`, `bridge/app.ts:101-104`) | 10 | logged and ignored; the bridge keeps running |

A file holds one profile or a non-empty list of them (`protocol/profile.ts:216-217`). Ids are unique within a file
(`profile.ts:270-282`) and across everything loaded (§5).

**User file rules** (`bridge/policy/profiles.ts:194-235`). Only `*.json` directly in the folder count, read in name
order (`profiles.ts:177-181`). Each file must be:

| Rule | Log line when broken (`<file>: <problem>; ignored`) |
|---|---|
| a regular file, not a symlink | `not a regular file` |
| no group or other permission bits (0600; 0400 passes too) | `must be readable and writable by its owner only (0600), is 0644` |
| owned by the owner of `<state>/profiles` | `not owned by the owner of its folder` |
| at most 262144 bytes (256 KiB, `profiles.ts:30`) | `over 262144 bytes` |
| valid JSON, schema and consistency (§4) | the first five problems (`profiles.ts:213-216`), e.g. for `"folders": "x"`: `/: does not match any allowed shape; closest mismatch:; /folders: must be array, got string` |

A missing `<state>/profiles` means no user profiles (`profiles.ts:199`). A non-folder there logs
`<path> is not a folder; no user profiles` (`profiles.ts:202-205`). The folder's own mode is not checked; it sits in
`<state>`, which the bridge keeps at 0700 (`bridge/auth/token.ts:14-17`).

Profiles load once, when the bridge starts (`bridge/app.ts:101-104`). Restart the bridge after you add or edit one.

Installing a mod's profile:

```sh
mkdir -p ~/.herdr/herdr-relay/profiles
cp my-mod/herdr-relay.profile.json ~/.herdr/herdr-relay/profiles/my-mod.json
chmod 600 ~/.herdr/herdr-relay/profiles/my-mod.json
```

A profile that every user of a mod needs can also be proposed as a built-in under `packages/bridge/profiles/`.

## 4. Field reference

Contract: `PolicyProfile` in `protocol/profile.ts:164-214`; JSON Schema
`packages/protocol/schema/policy-profile.schema.json`. Unknown keys are rejected at every level
(`"additionalProperties": false`, schema lines 56, 83, 107, 140, 144, 189, 204, 219, 273, 280). `id` and `folders`
are required. After the schema, `profileProblems` (`protocol/profile.ts:226-261`) checks what the schema cannot.

| Field | Type, limits, default | Effect | Example |
|---|---|---|---|
| `$schema` | string; ignored by the bridge (`profile.ts:172`) | editor validation only | `"$schema": "../../protocol/schema/policy-profile.schema.json"` (from `packages/bridge/profiles/`) |
| `id` | required; `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`; `default` is reserved (`profile.ts:42-45,229`) | reported in `hello.hosts[].profile` and every policy record (§9) | `"id": "status-board"` |
| `description` | string | not read by the bridge; for readers | `"description": "Read-only dashboard: hc reads and one config file"` |
| `folders` | required; ≥ 1 exact mod folder names (`^[A-Za-z0-9][A-Za-z0-9._-]*$`, `protocol/control.ts:63`); no duplicates (`profile.ts:230-231`) | the folders this profile governs; no wildcards | `"folders": ["status-board"]` |
| `priority` | integer 0–1000; default 0 built-in, 10 user (`profile.ts:174-178`) | wins when several profiles name a folder (§5) | `"priority": 20` |
| `requires.herdr` | comparators `>=` `<=` `>` `<` `=` (none means `=`), space-separated, all must hold (`profile.ts:113-114,295-315`) | once the mirror mod reports Herdr's version, a mismatch is logged and the profile **still applies** (`bridge/policy/profiles.ts:172-181`, `bridge/herdr/source.ts:281-285`) | `"requires": { "herdr": ">=0.1.13 <0.2.0" }` |
| `reads.appHome` | patterns relative to `<appHome>`, ≤ 512 characters (§4.1) | adds read roots (`bridge/policy/read.ts:80`) | `"reads": { "appHome": ["icons/**", "layouts/*.svg", "data/{folder}/cache.json"] }` |
| `reads.spaces` | boolean; default `true` | `false` drops the space folders from the roots (`read.ts:77-79`) | `"reads": { "spaces": false }` |
| `reads.extra` | paths starting `~/`, `/`, `$cockpit.cache/` or `$cockpit.home/`, ≤ 1024 characters | adds read roots; a `$cockpit.*` path is dropped while `<appHome>/cockpit.json` names no `cache`/`home` (`read.ts:55-66,81-84`) | `"reads": { "extra": ["~/.config/status-board/config.json"] }` |
| `reads.except` | as `reads.appHome`; a folder named by any pattern is closed with everything below it | closed to file reads, folder watches and path arguments (not to what git prints from a repository under E4, nor to the mod's own code folder, which its host reads itself): never read or reported by a folder watch, whatever the roots, also through a link: `<path> is closed by this mod's profile` | `"reads": { "except": ["data/{folder}/private/**"] }` |
| `writes.appHome` | as `reads.appHome` | **grants nothing**: no bridge code reads it. It records what the profile's scripts and the picture runner (E15) write (`profile.ts:187-189`); a declared script's write access is its `allow.write` (§4.2) | `"writes": { "appHome": ["data/cockpit/show/**"] }` |
| `writes.extra` | as `reads.extra` | as `writes.appHome` | `"writes": { "extra": ["~/.cache/workbench/**"] }` |
| `exec.rows` | any of `E1 E2 E4 E5 E6 E7 E10 E11 E14 E15 E17` (`profile.ts:48`); default none | a row not listed is refused: `<row> is not enabled for <folder> (profile <id>)` (`bridge/policy/exec.ts:259-261`); §6 lists what each row still checks | `"exec": { "rows": ["E6", "E7"] }` |
| `exec.git.gitDirUnderRoots` | boolean; default `false` | E4 also accepts `--git-dir <dir>` and `git config --file <f>` / `--blob <rev:path>`, with values under the read roots (`exec.ts:532-541,623-657`) | `"exec": { "rows": ["E4"], "git": { "gitDirUnderRoots": true } }` |
| `scripts` | object: path relative to `<appHome>` inside `mods/<folder>/` → a script spec (§4.2): `{subcommands, maxArgs?, allow?}` runs as E1, `{refuse}` is refused as E2. The folder must be one of `folders` and the form's row enabled | `node <that path> …` runs under `deno run` with the spec's permissions and its own Seatbelt profile, or is refused with the spec's reason (§6) | `"scripts": { "mods/workbench/tools/scan.mjs": { "subcommands": ["tree"], "allow": { "write": ["~/.cache/workbench/**"] } } }` |
| `shLiterals` | object: lowercase 64-hex SHA-256 → `listing` or `listing-markers` (E14), `picture-remote` or `picture-local` (E15); the row must be enabled (`profile.ts:200-203,219-224`) | `sh -c <literal>` with that hash is replaced by bridge-native code (§7) | `"shLiterals": { "a3163594cfb779a6a5beefd7c0aeb4a6838b8fce63061c24c245bbb6513d4231": "listing" }` |
| `net.hubPortFrom` | `"cockpit.json"` (the only value, `protocol/profile.ts:72-73,204-211`) | `net.connect` to `127.0.0.1`/`localhost` at the port `<cockpit cache>/hub.json` names, ≤ 16 connections per folder (`bridge/herdr/net.ts:49,114-164`) | `"net": { "hubPortFrom": "cockpit.json" }` |
| `net.writes` | `"act"` (default) or `"cockpit-hub"`; only beside `net.hubPortFrom` (`protocol/profile.ts:75-84,204-211`; schema lines 178-184) | how each `net.write` is decided for the device the call came from (`bridge/policy/profiles.ts:77-85`, `bridge/herdr/net.ts:212-256`). `act`: the write is sent as written only for a connected `act`-scope device; a `read` device, a downgraded origin and a mod's own task (`init`, a timer) send nothing. `cockpit-hub`: the bridge reads the cockpit hub's newline-delimited JSON requests and decides each by its `op` — reads for anyone, actions for a connected `act` device, changes only the Herdr window makes for no one, `open_url` as a link on the device ([POLICY.md](POLICY.md) §2.8, `bridge/policy/hub.table.ts`). A refused write sends nothing, rejects with the reason and closes the connection. The built-in `cockpit` uses `cockpit-hub` (`packages/bridge/profiles/cockpit.json:23`); `cockpit-hub` fits only a client that speaks the cockpit hub's request format, such as a fork of the cockpit mod | `"net": { "hubPortFrom": "cockpit.json", "writes": "act" }` |
| `overlay` | `"device"` (default) or `"host-only"` (`profile.ts:70,212`) | `host-only`: opening the mod's overlay from a device toasts `<mod> opens only in the Herdr window` and creates no copy (`bridge/views/overlays.ts:8-10,61`, `bridge/herdr/source.ts:650-653`) | `"overlay": "host-only"` |

### 4.1 Path patterns (`reads`, `writes`)

Rules from `protocol/profile.ts:11-15,86-93` and `bridge/policy/read.ts:46-66,151-155`:

- Segments are `/`-separated. A `.`, `..` or empty segment is invalid.
- A control character — C0 (`\x00`–`\x1f`, line breaks and tabs included), DEL (`\x7f`), U+2028 or U+2029 — is
  invalid in every path pattern of a profile (`reads`, `writes`, `scripts` keys, `allow.read`, `allow.write`).
- `{folder}` stands for the governed folder's name, in any segment.
- A last segment `**` is the folder and everything under it. `**` alone is `<appHome>` itself.
- A last segment containing `*` matches the folder's direct entries by name (`*` = any characters except `/`).
  `layouts/*.svg` covers `layouts/a.svg`, not `layouts/x/a.svg`.
- Any other last segment is exactly that file.
- `*` and `{…}` (other than `{folder}`) may not appear in a non-last segment.
- Roots are compared by real path. A link inside a root that resolves outside every root is refused
  (`read.ts:169-181`). A root that does not exist yet is resolved again when a check needs it (`read.ts:98-102`).

### 4.2 Declared scripts (`scripts`)

A mod that runs a script of its own calls `exec("node", ["<appHome>/mods/<folder>/<path>", <subcommand>, …])`. The
bridge never runs node. It looks the script up in the profile's `scripts`, keyed by the path relative to `<appHome>`
(`mods/<folder>/<path>`), and the value says what happens. A value has one of two forms; a spec with both
`subcommands` and `refuse` does not validate.

**Run form (E1).** The script runs under `deno run` with permissions built from these fields alone, inside a Seatbelt
profile built from the same fields (below):

| Field | Type, limits, default | Effect |
|---|---|---|
| `subcommands` | required; 1–32 unique names, each `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$` | the first argument must be one of them |
| `maxArgs` | integer 0–8; default 0 | arguments allowed after the subcommand; none may start with `-` |
| `allow.read` | `~/<path>` (that file, or that folder and everything under it) or `~/<path>/**`; `~/**` is all of `$HOME`; no `.` or `..` segment, no control character (§4.1); default none | readable by the script, beside its own real path; each must resolve, through links, inside the real `~`. Inside `<appHome>`, only the script's own mod folder is readable, whatever the pattern |
| `allow.write` | only `~/.cache/<name>/**` entries, `<name>` one folder name without a control character; default none | those folders are writable by the script |
| `allow.run` | only `"ps"`; default none | the script may run `/bin/ps` |

The bridge then runs, with the environment cleared and the script's folder as working folder:

```text
sandbox-exec -p <this run's Seatbelt profile> <deno> run --no-prompt --no-config --no-remote --no-npm --no-lock
  --allow-read=<allow.read paths>,<script> --deny-read=<the bridge's deny list>,<its real paths>,<state>
  [--allow-write=<home>/.cache/<name>,…]
  --allow-env=HOME --allow-sys=homedir                    (without allow.run)
  --allow-env --allow-sys=homedir --allow-run=/bin/ps     (with allow.run: ps)
  <script> <subcommand> <arguments…>
```

The environment is `HOME`, `NO_COLOR=1` and the bridge's script `DENO_DIR`, plus `PATH=/bin` with `allow.run`. The
deadline is 30 s; a mod's shorter `timeout` applies. `--allow-net`, `--allow-ffi` and `-A` are never given, and `ps`
is the only program a spec can name, by absolute path. `allow.read` entries are Deno permissions of that one run:
they do not add read roots for the mod's own `readTextFile`. The deny list is the bridge's own (§1), closed also at
the real path each entry resolves to (`~/.ssh` a link to `~/dotfiles/ssh`), so a credential folder stays unreadable
even under `~/**`, through any link. The bridge resolves those real paths in a small child process of its own, at
start and again once they are a minute old.

**Declared scripts need Seatbelt.** Each run is confined by its own macOS Seatbelt profile, built from the same fields
([SECURITY.md](SECURITY.md) §1.3 lists its rules). The kernel checks the resolved path of every access, so links
widen nothing. The script may read its own mod folder, its `allow.read` paths and its cache folders, and write only
its cache folders. It cannot read anything else under `<appHome>` (`settings.json`, layouts, another mod's folder),
even under `~/**`; it cannot touch the bridge's deny list or `<state>`; and it has no network. A link inside an allowed
folder that points elsewhere, or a cache folder replaced by a link after the call was decided, fails with `EPERM`
(`Operation not permitted`). `ps` runs outside the profile, because macOS starts no setuid program inside one. A
bridge without a sandbox (`HERDR_RELAY_DEV=insecure-no-sandbox`, or a platform without one) runs no declared script.

Checks each time the mod calls the script (rule E1 unless said otherwise):

- the script's real path is a `scripts` key in the run form, inside `mods/<folder>/` of the folder that calls it (one
  of the profile's `folders`), and that folder's host is running; else E3, `<script> is not a declared script of this
  loaded mod folder` (an undeclared script, another folder's script even when the same profile declares it, a link
  out of the folder);
- the subcommand is one of `subcommands` (looked up exactly, so `constructor` and the like never match), else
  `<file name> <subcommand>: unknown subcommand`;
- at most `maxArgs` arguments follow it (`<file name> takes at most <n> arguments after its subcommand`), none
  starting with `-` (`<file name> arguments may not start with -`);
- the bridge runs with its sandbox, else `<file name> needs the sandbox, which this bridge runs without`;
- the real paths of the bridge's deny list are known, else `credential folders could not be resolved` (the child
  that resolves them failed; the next call tries again);
- the home folder, `<state>` and the script's path contain no `,` (Deno separates permission paths with it);
- each `allow.read` and `allow.write` pattern is under `~` once normalized and holds no control character, else
  `"<pattern>" is not a path under ~` (the schema rejects both first);
- each `allow.read` path resolves, through any links, inside the real `~`, else `<pattern> resolves outside ~` (for
  example `~/out/**` while `~/out` is a link to `/tmp/elsewhere`);
- each `allow.read` and `allow.write` path is one the bridge itself may read, else `<pattern> is not readable by the
  bridge` (for example `~/.ssh/**`: the bridge's own `--deny-read` closes it);
- each `~/.cache/<name>` resolves, through any links and also before it exists, to a folder inside the real
  `~/.cache`, outside `<appHome>` and outside `<state>`; a cache folder that is a link into the app home, or a link
  that resolves nowhere, is refused: `~/.cache/<name>/** must be a folder of ~/.cache outside the app home and the
  bridge's state`.

**Refuse form (E2).** `{ "refuse": "<reason>" }`, a reason of 1–200 characters. Calling the script is refused
for every device and scope with exactly that reason; nothing runs. Use it for a script that must stay on the Mac, so
the mod shows a clear message instead of `… is not a declared script …`:

```json
"scripts": { "mods/workbench/sync.mjs": { "refuse": "Run Sync on the Mac: it rewrites this layout's mods" } }
```

A profile whose `scripts` has a run form must enable E1, and one with a refuse form must enable E2. The folder in each
key's second segment must be one of the profile's `folders`, and no list of a spec may name an entry twice.

The schema rejects a control character (§4.1) and a `.` or `..` segment anywhere in a script key, an `allow.read`
entry and an `allow.write` entry, also after a line break, so `"~/x\n/../../.ssh/**"` does not validate. Apart from
the patterns, `profileProblems` checks each of them again, split on `/`:
`script "<key>": "<path>" has a control character or a dot segment`.

A script that needs more — the network, another program, a write outside `~/.cache`, a read outside `~`, a read of
the app home beyond its own mod folder — cannot be declared. Run it on the Mac, or declare it with `refuse`.

**Older profiles.** In development builds before 0.1.0, a `scripts` value was the name of a runner built into the
bridge. A user profile in that form no longer validates: it is logged and ignored like any invalid file (§3), for
example `<file>: /scripts/mods~1my-mod~1scan.mjs: does not match any allowed shape; closest mismatch:;
/scripts/mods~1my-mod~1scan.mjs: must be object, got string; ignored`.

## 5. Precedence

The profile that governs a folder is, in order (`bridge/policy/profiles.ts:176-190`):

1. a profile that names the folder;
2. else the built-in `herdr-shipped` profile, while the folder is Herdr's own copy of a shipped mod (below);
3. else `default` (§2).

When several profiles name the same folder, exactly one applies (`profiles.ts:91-100,119-129`):

1. the highest `priority` (default 0 built-in, 10 user);
2. then a user profile before a built-in;
3. then the lower `id` (string order).

Each overlap is logged once at load:
`<folder>: profile <id> (<source>, priority <n>) applies over <id> (<source>, priority <n>)`.

Ids never replace each other. A user file in which any profile reuses an id already loaded (built-in or an earlier
user file in name order) is ignored whole: `<file>: profile id <id> is already used; ignored`
(`profiles.ts:150-155`). To override a built-in, name its folders in a profile with a new id; the user default
priority 10 already beats a built-in's 0.

**Herdr's own copies of its shipped mods** (`bridge/policy/shipped.ts`). Herdr records the files it installed for
each shipped mod in `<appHome>/installed.json`, with its own hash of each file, and treats a folder as shipped only
while its files match. The bridge applies the same test, more strictly. A folder verifies when all of these hold:

- `<appHome>/installed.json` is a regular file of at most 1 MiB and lists the folder (a name matching
  `^[A-Za-z0-9_][A-Za-z0-9._-]*$`) with 1 to 512 files, each a plain relative path (no empty segment, none starting
  with `.`, no backslash or NUL) with a 16-hex hash;
- `<appHome>/mods/<folder>` is a folder, not a link, and is its own real path directly under the app home's real
  `mods/`;
- a walk of the folder, which skips names starting with `.` and, at the top, `gpui-kit.d.ts` and `jsconfig.json`
  unless listed (gpui-shell writes them), finds only folders and regular files (any link fails), exactly the listed
  files, at most 4096 entries, each file at most 8 MiB and all of them at most 16 MiB;
- each file's 64-bit FNV-1a hash is the listed one (Herdr's `fingerprint`, upstream `src/mods.rs` at `v0.1.21`).

The bridge verifies a folder before every start of its host, and every folder it verified again when Herdr rewrites
`herdr.d.ts`, `gpui-kit.d.ts` or `installed.json`; a folder whose result changed restarts under its new profile. The
checks of one folder run one after another in the order they were asked for, so a check that finishes late never
replaces the result of a newer one (`bridge/policy/shipped.ts:154-161`). An error while the bridge follows a change of
those files is logged as `following Herdr's contract files: <message>`, and the next change is still followed. The log
says `profiles: mods/<folder>: <reason>; not taken as Herdr's own copy` when a folder
`installed.json` lists does not verify (once per reason) or a verified one stops matching, `profiles: mods/<folder>:
as Herdr installed it again (installed.json)` when it matches again, and `profiles: <reason>: no mod folder is taken
as Herdr's own copy` when `installed.json` cannot be used.

So a mod a new Herdr ships runs with the rows already reviewed for Herdr's mods (§6, [POLICY.md](POLICY.md) §2.7)
without a herdr-relay update; a call shape none of them describes stays refused. For a folder no profile names, an
edited copy (one changed byte, an added or removed file), a mod of the same name you wrote, a folder that is a link and
a folder `installed.json` does not list get `default`. A profile that names the folder always applies first, verified
or not: the folders `herdr-shipped` names (`files`, `changes`, …) keep it even when edited, as before; `worktree` and
`machine-add` keep their own profiles, and your profile for a folder replaces `herdr-shipped` as before. FNV-1a is not
collision-resistant: it tells Herdr's bytes from an edit, not from a forgery made on purpose, and whoever can write the
app home can already get `herdr-shipped` by naming a folder `files` ([SECURITY.md](SECURITY.md) §4).

## 6. Exec rows a profile can enable

Every request is classified to one row by its argv (`bridge/policy/exec.table.ts:508-583`). The profile only decides
whether the row is on. These checks always apply:

- `options.on` (another machine) is refused (`exec.ts:264`);
- `cwd` must be a folder under the read roots (`exec.ts:266-268`);
- the timeout defaults to 30 s and is capped at 60 s (`bridge/policy/spawn.ts:13-35`);
- programs are named as on `PATH` (`git`, `hc`); a path is E16, except cockpit.json's `bin` (`exec.table.ts:552-553`).

| Row | Request | Checks code still applies under the profile |
|---|---|---|
| E1 | `node <script> <subcommand> [<argument>…]`, `<script>` declared in the run form | `<script>`'s real path is a run-form `scripts` key inside the calling folder, whose host is running, else E3; the subcommand is one of `subcommands`; at most `maxArgs` arguments, none starting with `-`; the bridge runs with its sandbox; each `allow.read` path resolves inside the real `~`; each writable cache folder resolves to a folder inside the real `~/.cache`, outside `<appHome>` and `<state>`. Runs under `deno run` with the spec's permissions inside its own Seatbelt profile, never node (§4.2; `bridge/policy/exec.ts`, `bridge/policy/scripts.ts`, `bridge/hosts/seatbelt-script.template.sb`) |
| E2 | `node <script> …`, `<script>` declared in the refuse form | always refused with the spec's `refuse` text, for every device and scope; nothing runs (§4.2; `bridge/policy/exec.ts`) |
| E4 | `git` read forms | read-only subcommands (`exec.table.ts:248-269`); denied options before `--`, also any abbreviation of a denied long option of at least 3 characters (`--out=x`, `--git-d`) (`exec.table.ts:278-314`, `exec.ts:550-552`); `--git-dir`, `config --file`/`--blob` by full spelling only; `git branch` only lists, every option by its full spelling, a name only as a pattern of `--list`/`-l`/`--contains`/`--merged`/… (`exec.ts:659-689`); `git diff` only inside a work tree owned by the owner of `$HOME`, with relative operands without `..` (`exec.ts:691-737`); `-C`/`cwd` under the read roots; `--no-ext-diff --no-textconv` added to `diff`/`show`/`log`; cleared environment (`exec.ts:512-617`). `git worktree add\|remove` is a named refusal with a toast (`exec.ts:455-475`). Details: [POLICY.md](POLICY.md) §2.3 E4 |
| E5 | `git add -A`, `git commit -m <msg>` | `act`-scope device session; `cwd` is the repository root (`exec.ts:300-312`) |
| E6 | `hc machine ls --json` | cleared environment `{HOME, PATH}` (`exec.ts:313-321,477-492`) |
| E7 | `hc ls --json`, `hc terminal list --json`, `hc terminal get <id> --json`, `hc schema`, `hc --version` | every other form refused; `hc machine add\|rm` is a named refusal with a toast (`exec.table.ts:401-412`, `exec.ts:313-321,455-475`); `hc label` is E17 |
| E10 | `env HOME=… HERDR_APP_HOME=… COCKPIT_FRONTEND=app [K=V…] <bin> hub start` | `<bin>` is `<appHome>/cockpit.json`'s `bin` and the program the bridge's `--allow-run=cockpit` resolved; each assignment matches cockpit.json; `DYLD_*`, `LD_*`, `NODE_OPTIONS`, `PATH` never pass (`exec.ts:745-783`, `exec.table.ts:417-425`) |
| E11 | `open <http(s) url>` (`xdg-open` on Linux) | opened on the device that triggered it (U3), never on the Mac (`exec.ts:341-353`) |
| E14 | `sh -c <pinned listing literal> files <dir>`; pinned as `listing-markers`: `… lazuli-files <dir> [<marker>…]` | `<dir>` under the read roots; answered by the native listing (`exec.ts:343-346`, `bridge/policy/listing.ts:1-12`); the literal by its hash alone, on every Herdr version (§7) |
| E15 | `sh -c <pinned picture literal> sh <appHome>/data/cockpit/show/<key> <src>` | destination fixed by code to `data/cockpit/show`; remote `<src>` http(s) only; local `<src>` under the read roots; runs `fetch-picture.ts` (`exec.ts:785-831`, `scripts.ts:146-174`) |
| E17 | `hc label <address> herdr.pinned=1`, `hc label <address> herdr.pinned=` | exactly these two forms, every other `hc label` form refused; a connected `act`-scope device session (a `read` device is refused with the toast "read-only device"); `<address>` is a terminal the core lists; cleared environment `{HOME, PATH}` (`exec.table.ts:413-414`, `exec.ts:322-338,477-492`). Built-in: `herdr-shipped`, for the shipped `sheet-side`'s pin and unpin ([COMPATIBILITY.md](COMPATIBILITY.md) §9); its serialized pin writes reach the S19 residual ([SECURITY.md](SECURITY.md) §4) |

Never enabled by any profile (`exec.ts:249-258`): E3 (`node` with flags or a script the profile does not declare), E8
(`herdr-app` from a mod), E12 (another platform's opener), E13 (editors, `open -a`), E16 (anything else: `sh`, `bash`,
`curl`, `cat`, …). E9 is the bridge's own `run()` pass-through, not a mod exec.

E1 and E2 are a mod's own scripts. What a declared script may get is fixed by the spec's schema (§4.2): permissions
beyond it need a change to the bridge's code, not a profile.

## 7. Why `sh -c` literals are hash-pinned

The bridge never runs a shell for a mod. `sh -c …` is E16 unless the SHA-256 of the exact string after `-c` is pinned
(`exec.table.ts:514-523`). A pinned literal is not executed either: E14 answers with a native directory listing that
reproduces Herdr's `files` script byte for byte (`listing.ts:1-12`), and E15 runs `fetch-picture.ts` in a scoped
`deno run` (`scripts.ts:154-174`). The hash names *which script the native code stands in for*:

- Any change to the string (one space, one flag) gives a new hash, so the mod falls back to E16 and gets exit 126.
  Nothing unreviewed ever reaches a shell.
- The kind (`listing`, `listing-markers`, `picture-remote`, `picture-local`) says which replacement answers. Pinning your own unrelated
  script as `listing` gets a directory listing back, not your script's output.

Because the hash pins the exact script, a pin holds on every Herdr version: a literal is allowed when the folder's
profile enables its row (E14 or E15) and pins its hash as that kind, and the running Herdr version is not consulted
(`exec.ts:343-346`). Herdr's own `files` listing literal (`a3163594…`, at `files/main.js:28` in 0.1.13 to 0.1.16 and
at `files/main.js:73` in 0.1.20 and 0.1.21) is pinned in `herdr-shipped` and is byte-identical in every release from
0.1.13 to 0.1.21 ([COMPATIBILITY.md](COMPATIBILITY.md) §1), so the `files` mod lists folders on all of them and on any
later release that keeps it. A release that changes the script, its output format included, changes its bytes: the
new hash is pinned nowhere, and the listing is refused (E16) until a herdr-relay update reviews it. For Herdr's own
mods such a refusal shows on devices as blocked ([COMPATIBILITY.md](COMPATIBILITY.md) §4).

`deno task contract:update --tag v<ver>` re-extracts the listing literal from `mods/files/main.js` at each Herdr tag
and reports it when the reviewed literals (`KNOWN_SH_LITERALS`) or the `herdr-shipped` profile lack it
([COMPATIBILITY.md](COMPATIBILITY.md) §5). Literals that are not Herdr's (cockpit's four picture literals, your own)
work the same way.

**Getting the hash.** It is the SHA-256 of the UTF-8 bytes of the runtime string (after JavaScript unescaping, not the
source text) (`exec.table.ts:409-412,516`). The easiest source is the bridge's own log: an unpinned `sh -c` is
refused and recorded with its argv (`decision.ts:57-73`). This prints the hash of every `sh -c` a folder issued:

```sh
deno eval '
const [folder] = Deno.args;
const log = `${Deno.env.get("HOME")}/.herdr/herdr-relay/log/policy.ndjson`;
for (const line of Deno.readTextFileSync(log).split("\n")) {
  if (line === "") continue;
  const r = JSON.parse(line);
  if (r.folder !== folder || r.argv[0] !== "sh" || r.argv[1] !== "-c") continue;
  if (r.argv[2].length > 2048) { console.log("literal over 2048 characters is cut in the log: hash it yourself"); continue; }
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(r.argv[2]));
  console.log([...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join(""), r.rule, r.decision);
}' my-mod
```

The lazuli mod's own listing literal is pinned as `listing-markers` in the built-in `lazuli` profile: the same listing,
which also names the project markers (`.git`, `package.json`, …) each folder holds, as long as the mod may read that
folder. A lazuli release that changes the script needs a new pin; until then its Files panel shows the refusal.

## 8. Examples

### 8.1 A read-only dashboard mod

`status-board` shows machines and terminals and reads one config file of its own. It writes nothing and needs no git,
links or space folders.

```json
{
  "id": "status-board",
  "description": "Read-only dashboard: hc reads and its own config file; no space folders.",
  "folders": ["status-board"],
  "reads": { "spaces": false, "extra": ["~/.config/status-board/config.json"] },
  "exec": { "rows": ["E6", "E7"] }
}
```

What it gets:

- `readTextFile` of its own folder, `data/status-board/` and `~/.config/status-board/config.json`.
- `hc machine ls --json` (E6), and `hc ls --json` / `hc terminal list --json` (E7).

What stays refused:

- a space folder: `… is outside the readable folders` (rule `read`);
- `git status`: `E4 is not enabled for status-board (profile status-board)`;
- `hc machine rm <m>`: the named refusal `hc machine rm needs the Herdr window (structural change)`, plus a toast on the
  device.

### 8.2 A mod calling `git log`

`commit-feed` lists recent commits of each space's repository.

```json
{
  "id": "commit-feed",
  "description": "Recent commits of the space folders (git log only).",
  "folders": ["commit-feed"],
  "exec": { "rows": ["E4"] }
}
```

`reads.spaces` defaults to `true`, so the space folders are read roots. The mod calls:

```js
exec("git", ["-C", space.folder, "log", "--oneline", "-n", "20"]);
```

The bridge runs
`git -C <real path> log --no-ext-diff --no-textconv --oneline -n 20` with the environment cleared to `HOME`, `PATH`,
`GIT_TERMINAL_PROMPT=0` and `GIT_OPTIONAL_LOCKS=0` (`exec.ts:601-616`). The two added flags stop a configured external
diff or textconv filter from running.

Refused, with the reason the mod receives on stderr:

| Call | Reason |
|---|---|
| `git -C /etc log` | `git -C /etc is outside the readable folders` (logged under E4) |
| `git -C <space> log --output=/tmp/x` | `git option --output=/tmp/x is not allowed` |
| `git -C <space> log --out=/tmp/x` (an abbreviation git would accept) | `git option --out=/tmp/x is not allowed` |
| `git log` without `-C` or `cwd` | `git needs a folder (cwd or -C)` |
| `git -C <space> push` | `git push is not a read-only subcommand` |
| `git --git-dir <dir> log` | `git --git-dir is not enabled for this mod folder` (needs `exec.git.gitDirUnderRoots`) |
| `/usr/bin/git log` | E16: `/usr/bin/git is not on the exec allowlist` |

Repositories outside the spaces need a root, e.g. `"reads": { "extra": ["~/src/**"] }`.

## 9. Testing a profile

1. **Check it with the real loader, without starting the bridge.** From the herdr-relay clone, this runs the same
   `ProfileSet.load` as the bridge, including the file rules of §3. It prints the loader's log lines, then the profile
   each named folder gets:

   ```sh
   deno eval --config deno.json --cached-only '
   import { ProfileSet } from "./packages/bridge/src/policy/profiles.ts";
   const set = await ProfileSet.load({ userDir: `${Deno.env.get("HOME")}/.herdr/herdr-relay/profiles`, log: console.log });
   for (const folder of Deno.args) console.log(`${folder} -> ${set.profileFor(folder).id}`);
   ' status-board commit-feed
   ```

   A good file prints `<file>: user profile <id> (priority 10) for <folders>` (`profiles.ts:140-144`). `default`
   after `->` means the folder is not named by any loaded profile.

2. **Start the bridge and read its stderr.** Loader lines carry the prefix `herdr-relay: profiles: `
   (`bridge/app.ts:101-104`): user profiles loaded, files ignored and why (§3), overlaps (§5). Once the mirror mod
   reports the Herdr version, a `requires.herdr` mismatch prints
   `<file>: profile <id> requires Herdr <range>, this is <version>; applied anyway`.

3. **Check `hello.hosts[].profile` on a device.** The WebSocket `hello` lists every mod host as
   `{folder, state, reason?, profile?}`; `profile` is the id applied to that folder (`bridge/app.ts:214`,
   `bridge/hosts/supervisor.ts:1129-1130`, `bridge/views/manager.ts:409-424`, [PROTOCOL.md](PROTOCOL.md)).

4. **Read the decision log.** Every exec, hc, net and read decision for a folder is one line in
   `~/.herdr/herdr-relay/log/policy.ndjson` with `rule`, `decision`, `reason` and `profile`
   (`bridge/policy/decision.ts:60-73,78-113`). For example, the refused `sync.mjs` call of §10 (appHome path
   shortened):

   ```json
   {"ts":1789000000000,"folder":"workbench","method":"exec","argv":["node","<appHome>/mods/workbench/sync.mjs","--json"],"decision":"refuse","rule":"E2","reason":"Run Sync on the Mac: it rewrites this layout's mods","profile":"workbench"}
   ```

5. **Read the mod's own result.** A refusal reaches the mod as exit code 126 with `herdr-relay: <reason>` on stderr.

## 10. Worked example: `workbench`

`fixtures/probe-mods/workbench/main.js` is a synthetic mod with the call shapes of a typical personal mod: a scanner
script of its own, a build script that must stay on the Mac, the cockpit hub, a folder listing and a picture. The
method below works for any mod: list every call, find its row, write down exactly what that row looks up.

**Step 1: list the calls.** `render()` issues five `exec` calls (`main.js`). `app` = `appHome()`, `user` = `home()`.

| # | Call | Row (§6) | What the profile must give it |
|---|---|---|---|
| 1 | `node <app>/mods/workbench/tools/scan.mjs tree` | E1 | `E1`; a run-form `scripts` key `mods/workbench/tools/scan.mjs` with `tree` in `subcommands`; folder `workbench` in `folders` |
| 2 | `node <app>/mods/workbench/sync.mjs --json` | E2 | `E2`; a refuse-form `scripts` key `mods/workbench/sync.mjs` |
| 3 | `env HOME=<user> HERDR_APP_HOME=<app> COCKPIT_FRONTEND=app <user>/.local/bin/cockpit hub start` | E10 | `E10`; the rest is checked against `<appHome>/cockpit.json` |
| 4 | `sh -c <listing> files <app>` | E14 | `E14`; the literal's hash → `listing`; `<app>` itself readable |
| 5 | `sh -c <picture> sh <app>/data/cockpit/show/picture https://example.com/image.png` | E15 | `E15`; the literal's hash → `picture-remote` |

**Step 2: the folder name.** Calls 1 and 2 name their scripts by absolute path under `mods/workbench/`. The bridge
looks each path up in the calling folder's profile `scripts`, relative to `<appHome>`, and E1 also requires the
script's real path to be inside the calling folder, whose host is running (§4.2). The probe is therefore installed as
`<appHome>/mods/workbench/`, and the profile names folder `workbench`.

**Step 3: the scripts.** Write down what each script does, then the smallest spec that covers it:

- `tools/scan.mjs` stands for a scanner with the subcommands `tree`, `detail`, `run`, `call` and `transcript`, each
  taking up to three arguments. It looks at terminals' working folders anywhere in the home folder, keeps a cache in
  `~/.cache/workbench` and runs `ps` to match processes. Spec: those `subcommands`, `"maxArgs": 3`, read `~/**`, write
  `~/.cache/workbench/**`, run `ps`. (The probe's copy only prints an empty result.)
- `sync.mjs` stands for a build script that regenerates the layout's mods and needs a Herdr restart. A device must
  not start it, so it gets a refuse form with the message the device should see.

**Step 4: the hashes.** Both literals are byte-identical to known ones (`main.js`):

- the listing literal is Herdr's own `files` listing literal (`files/main.js:28` in 0.1.13 to 0.1.16, `:73` in 0.1.20
  and 0.1.21), `a3163594cfb779a6a5beefd7c0aeb4a6838b8fce63061c24c245bbb6513d4231` (`exec.table.ts:172-174`). Its hash
  pins it on every Herdr version (§7);
- the picture literal is cockpit's curl + sips variant,
  `36d9dd22119b98c3137469d3a81cb794dddef92e72b28b4927a743832c5f3077` → `picture-remote` (`exec.table.ts:176`).

**Step 5: the read roots.** Call 4 lists `<app>` itself. A read root that contains `<appHome>` is only `**`
(§4.1), so `reads.appHome` is `["**"]`. No call reads a space folder, so `reads.spaces` is `false`. Calls 1, 3 and 5
read no path argument under the roots: the script, `cockpit.json`'s `bin` and the picture folder are fixed by code
or by the script spec.

**Step 6: the profile.** `writes` records what the scanner and the picture runner write; it grants nothing (§4).

```json
{
  "$schema": "../../../packages/protocol/schema/policy-profile.schema.json",
  "id": "workbench",
  "description": "fixtures/probe-mods/workbench installed as mods/workbench: its scan script (E1), sync.mjs refused (E2), cockpit hub start (E10), Herdr's files listing (E14) and cockpit's remote picture (E15).",
  "folders": ["workbench"],
  "requires": { "herdr": ">=0.1.13" },
  "reads": { "appHome": ["**"], "spaces": false },
  "writes": { "appHome": ["data/cockpit/show/**"], "extra": ["~/.cache/workbench/**"] },
  "exec": { "rows": ["E1", "E2", "E10", "E14", "E15"] },
  "scripts": {
    "mods/workbench/tools/scan.mjs": {
      "subcommands": ["tree", "detail", "run", "call", "transcript"],
      "maxArgs": 3,
      "allow": { "read": ["~/**"], "write": ["~/.cache/workbench/**"], "run": ["ps"] }
    },
    "mods/workbench/sync.mjs": { "refuse": "Run Sync on the Mac: it rewrites this layout's mods" }
  },
  "shLiterals": {
    "a3163594cfb779a6a5beefd7c0aeb4a6838b8fce63061c24c245bbb6513d4231": "listing",
    "36d9dd22119b98c3137469d3a81cb794dddef92e72b28b4927a743832c5f3077": "picture-remote"
  },
  "overlay": "device"
}
```

**Step 7: what the context must hold.** These come from the Mac, not the profile:

- the `workbench` host is running, and the bridge runs with its sandbox (Seatbelt; not `insecure-no-sandbox`) (E1);
- `~/.cache/workbench`, if it exists, is a real folder inside `~/.cache`, not a link into the app home (E1);
- `<appHome>/cockpit.json` has `"bin": "<user>/.local/bin/cockpit"`, and that is the `cockpit` the bridge's
  `--allow-run` resolved (E10);

**Step 8: the outcome.** Loaded through `ProfileSet.load` as a 0600 user file, with the context of step 7:

| # | Row | Decision |
|---|---|---|
| 1 | E1 | allowed: `sandbox-exec -p <the run's Seatbelt profile> <deno> run` of `<app>/mods/workbench/tools/scan.mjs tree` with `--allow-read=<user>,<script>`, the bridge's `--deny-read` list with its real paths plus `<state>`, `--allow-write=<user>/.cache/workbench`, `--allow-env --allow-sys=homedir --allow-run=/bin/ps`; environment `HOME`, `NO_COLOR`, `PATH=/bin`, `DENO_DIR`. The profile lets it read `<user>` but nothing of `<app>` beyond `mods/workbench`, nothing of the deny list (at any of its paths) or `<state>`; write only `<user>/.cache/workbench`; and run `/bin/ps`, outside the profile |
| 2 | E2 | refused: `Run Sync on the Mac: it rewrites this layout's mods`; nothing runs |
| 3 | E10 | allowed: `<user>/.local/bin/cockpit hub start`, environment `HOME`, `HERDR_APP_HOME`, `COCKPIT_FRONTEND`, `PATH` |
| 4 | E14 | allowed: native listing of `<app>` |
| 5 | E15 | allowed: `fetch-picture.ts remote <app>/data/cockpit/show/picture https://example.com/image.png` |

Calls the profile still refuses: `node <app>/mods/workbench/tools/scan.mjs purge` (`scan.mjs purge: unknown
subcommand`), `… scan.mjs tree a b c d` (`scan.mjs takes at most 3 arguments after its subcommand`),
`… scan.mjs tree --all` (`scan.mjs arguments may not start with -`), and `node -e …` or any script the profile does
not declare (E3). Call 4 does not depend on the running Herdr version, known or not (§7). Under
`HERDR_RELAY_DEV=insecure-no-sandbox`, call 1 is refused (`scan.mjs needs the sandbox, which this bridge runs
without`). If no profile names the folder, all five are refused (`no profile for workbench: exec and hc are off`). No
built-in profile names `workbench`, so this file applies alone.
