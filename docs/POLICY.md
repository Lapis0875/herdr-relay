# herdr-relay — exec / file policy

What a mod's `exec`, `hc`, file reads and network connections may do, decided by the bridge
(`packages/bridge/src/policy/**`). Evidence legend: **[V]** read on this Mac · **[M]** measured · **[I]** inference.
Short paths: `policy/X` = `packages/bridge/src/policy/X`, `herdr/X` = `packages/bridge/src/herdr/X`, `protocol/X` =
`packages/protocol/src/X`; `file:line` citations refer to the tree this document was written against. Writing a
profile for your own mod: [PROFILES.md](PROFILES.md). The device auth gate (including its one cross-site exception) is
in [SECURITY.md](SECURITY.md) §2 and row S33, not here.

---

## 2. Exec / file policy (bridge-side, `packages/bridge/src/policy/`)

Deny by default. Every decision is logged `{folder, method, argv, decision}` to `<state>/log/policy.ndjson` (ring, 10 MB).

### 2.1 Read policy (`readTextFile`, `fs/promises` reads, `watchFolder`, `svg()/image()` static route)

Roots are **per mod folder**, decided by the folder's policy profile (§2.7), and realpath'ed on first use and again when
the space folders or cockpit's install change:
- `<appHome>/mods/<folder>` and `<appHome>/data/<folder>` — always;
- every `spaces[].folder` from the core `herdr-app` document (refreshed on `doc` events) — unless the profile sets
  `reads.spaces: false`;
- the profile's `reads.appHome` patterns (relative to `<appHome>`) and `reads.extra` paths (`~/…`, `/…`,
  `$cockpit.cache/…`, `$cockpit.home/…`; the last two only while `cockpit.json` names them). Pattern rules: a last
  segment `**` = the folder and everything under it; a last segment with `*` = the matching entries of that folder;
  otherwise exactly that file; `{folder}` = the mod folder's name; no `.`, `..` or empty segments;
- minus the profile's `reads.except` patterns (relative to `<appHome>`), closed by name and by
  real path to file reads, folder watches and path arguments, a folder with everything below it. What git prints from a
  repository (E4) is not covered, and a link that a `*` pattern matches closes its name, not what it leads to.

A missing exact-file root reads as missing, not refused (`ReadRoots.isAbsentFileRoot` and `resolveUnderRoots` in
`policy/read.ts`): `readTextFile` of exactly that path resolves `null`, as Herdr's does, when no readable file is there
(no entry, or a dangling link, which is never followed), its parent exists and resolves to the root's parent — the
parent of the root's real path once the root was resolved, so re-pointing a linked parent elsewhere afterwards is
refused — and the would-be real path passes the deny list. A link to an existing file outside the roots stays refused.
Nothing else in that parent becomes readable; directory and glob roots are unchanged. Herdr 0.1.16's worktree dialog
relies on it when `<appHome>/settings.json` does not exist.

The built-in profiles' extra roots are in the §2.7 table; a folder no profile names (`default`) has only the roots above.

**Behaviour change (policy profiles):** before profiles every folder could read all of `<appHome>`, the space folders,
`~/.config/cockpit/config.json` (and the same file under cockpit's `home`) and cockpit's `cache`. Now each folder reads
what its profile names: Herdr's shipped mods read their own roots, the spaces, `icons/**`, `my-icons/**` and
`layouts/*.svg`, so `files` and `changes` now refuse a pane folder outside every space folder (for example inside
`<appHome>`) that used to work; the `cockpit` mod reads its config and cache files (§2.7); a mod that needs all of
`<appHome>` names `**` in its own profile.

Algorithm (spike `policyRead` **[M]**, kept): lexical check `resolve(appHome, p)` under a root → `realPath` → real path under a **real** root → read ≤ 1 MiB (else refused "over 1 MiB"). Missing file → `null` (Herdr semantics). Never follow a path whose realpath leaves the roots (`appHome/../../x`, symlinks) **[M]**.

**The bridge's deny list is closed whatever the roots** (`ReadRoots.deniedReason`, `packages/bridge/src/policy/read.ts`): a real path under any deny-listed entry, reached as is, through the entry's parent's real path or at the entry's own real path (a resolver child finds those, [SECURITY.md](SECURITY.md) §1.2), is refused (`read`, `<what> is on the bridge's deny list`; the reason names no path). This covers `readTextFile`, `watchFolder` and every exec path argument resolved under the roots (`cwd`, `-C`, `--git-dir`, `config --file`, the listing folder, the picture source), and the static route below serves nothing there (404). A space folder that holds such a target (`~/dotfiles` holding `~/.ssh` → `~/dotfiles/ssh`, or one outside `~` holding the target of a `~/.aws` link) stays readable apart from it, and a watch on it reports no change under it. While the deny list's real paths are unknown (the resolver failed), a target may be anywhere, so every such read, inside `~` or not, is refused (`credential folders could not be resolved`), a waiting watch is refused when its changes arrive, and the static route serves nothing **[M: S44]**.

Static route `/herdr-relay/assets/*` (icons for `svg("mods/x/icons/y.svg")`, and the sound files of `sound` messages; `svg()`/`image()` paths resolve against `<appHome>`, gpui-kit.d.ts): not per folder (no profile applies); allowlist `mods/**/*.svg|png|jpg|webp` and `mods/**/*.mp3|wav|ogg` (served as `audio/mpeg`, `audio/wav`, `audio/ogg`), `frame/<name>/**` images (svg, png, jpg, jpeg, webp, gif, ico; `workspace-chrome` draws `frame/welcome/herdr.png`), `icons/**`, `my-icons/**`, `layouts/*.svg`, `data/cockpit/show/**` under `<appHome>`; same realpath rule; `Content-Type` by extension only; `Cache-Control: private, max-age=300`. A mod's `playSound(path)` reaches a device only for a file this route serves as audio; any other path is refused and logged (method `playSound`, rule `read`); Herdr's named app sounds (`"done"`, `"blocked"`) are not files and are refused too.

### 2.2 Symlink and realpath rules

- **Load-time audit** (`symlinkAudit`, spike **[M]**): walk the mod folder; any symlink whose realpath is outside the folder's realpath (or dangling) → the folder does **not** start; the block shows "mod folder contains a link outside itself: <relative path>". Re-run on every folder change before restart.
- **Runtime**: Seatbelt denies the read in the kernel even if a link appears after the audit **[M]**.
- **Declared scripts (E1)**: Deno path permissions do not resolve links either, so a link under an `allow.read` or `allow.write` folder, or a cache folder swapped for a link after the decision, is closed by the run's own Seatbelt profile, which the kernel checks against the resolved path at every access (§2.5, [SECURITY.md](SECURITY.md) §1.3) **[M]**.
- **Bridge**: every path argument from a mod (read, `-C`, `cwd`, script path, picture destination) is realpath'ed and checked against the relevant roots **after** a lexical check; never trust the lexical form alone. A path the bridge's own permissions refuse is a refusal, never a failure: `a path this request needs is not readable by the bridge` while an exec is decided, `<what> is not readable by the bridge` for a read. The bridge never resolves the deny list itself; a resolver child it starts does, for declared scripts and for mod reads (§2.1; SECURITY.md §1.2, §1.3 rule 9). Its own `--deny-read` flags stay the lexical list: they are fixed before it starts.
- appHome itself may be a symlink (e.g. dotfiles repo): all roots are realpaths; the `--allow-read` flags use realpaths.

### 2.3 Exec allowlist (argument level)

`exec(command, argv, {cwd, on, timeout})` and `hc(argv)` arrive as RPC and are decided under the requesting folder's policy profile (§2.7): `default` refuses every exec and hc; E3, E8, E12, E13 and E16 are refused whatever the profile; E9 (the bridge's `run()` pass-through) has no folder and is not profile-gated; every other row must be in the profile's `exec.rows`, which is checked before the row's arguments and before its named refusals. `on` ≠ null → refused ("remote machines are out of scope"; another machine's mods run there, [DESKTOP.md](DESKTOP.md)). `cwd` must realpath under the folder's read roots. Timeout: min(mod `timeout`, 60 s); output capped 4 MiB per stream. The allowlist is a data table `packages/bridge/src/policy/exec.table.ts` + tests; the rows below are derived from every `exec`/`hc` call site in Herdr 0.1.14's shipped mods, re-derived for 0.1.15, 0.1.16, 0.1.20 and 0.1.21 (`fixtures/generic-home/mods`, now at `v0.1.21`; [COMPATIBILITY.md](COMPATIBILITY.md) §7–§10), and the cockpit mod **[V]**; E1 and E2 are a mod's own scripts, declared in its profile. The rows do not depend on the running Herdr version: a call shape a later Herdr's mods add that no row describes is refused (E16, or the row's own argument check), and for one of Herdr's own mods an E16 refusal shows on devices as blocked ([COMPATIBILITY.md](COMPATIBILITY.md) §4). A named refusal is a refusal whose toast (warning) also reaches the device that asked:

| # | Caller(s) [V] | Argv form | Decision | Executed as |
|---|---|---|---|---|
| E1 | a mod's own script, declared in the run form (`scripts`, §2.5) | `node <appHome>/mods/<F>/<path> <subcommand> <args…>` | **allow** if the script's real path is a run-form `scripts` key of the folder's profile inside the calling folder `<F>`, whose host is running, the subcommand is one of its `subcommands`, at most `maxArgs` more args follow, none starting with `-`, the bridge runs with its sandbox, the real paths of the bridge's deny list are known, every `allow.read` path resolves inside the real `~` and every declared cache folder resolves inside `~/.cache` (§2.5). Named refusals: `<file name> <subcommand>: unknown subcommand`, `<file name> takes at most <n> arguments after its subcommand`, `<file name> arguments may not start with -`, `<file name> needs the sandbox, which this bridge runs without` (`insecure-no-sandbox`, or no sandbox prepared yet), `credential folders could not be resolved` (the resolver child failed, [SECURITY.md](SECURITY.md) §1.2), `<pattern> resolves outside ~`, `"<pattern>" is not a path under ~`, `<pattern> is not readable by the bridge` (a path on the bridge's own `--deny-read` list, `~/.ssh/**`), `~/.cache/<name>/** must be a folder of ~/.cache outside the app home and the bridge's state`, `a path <file name> would run with contains ","` | scoped `deno run` built from the script's spec, confined by its own Seatbelt profile: `sandbox-exec -p <profile> <deno> run …` (§2.5, [SECURITY.md](SECURITY.md) §1.3) |
| E2 | a mod's own script, declared in the refuse form (`scripts`, §2.5) — typically a build script that rewrites the user's layouts, mods or `keys.json` and needs a Herdr restart | `node <appHome>/mods/<F>/<path> …` | **refuse** for every scope with exactly the profile's `refuse` text (U2, last section) | — (never spawned) |
| E3 | any `node` with a flag (`-e`, `--eval`, `-r`, `--import`, `--loader`…) or a script the folder's profile does not declare for that folder (another folder's, even one the same profile declares; an unloaded folder's; a link out of the folder) | `node -e …` | **refuse** **[M]** ("node runs only scripts the folder's profile declares, without flags"; "`<script>` is not a declared script of this loaded mod folder") | — |
| E4 | `changes/main.js:26/175/193/195/243`, `files/main.js:27/181`, `spaces/main.js:252/253/266/267`, `menu/main.js:18–19`, `worktree/main.js:48/49/83/90/91/94/103/108/119/120/169/216/241/251`, `worktree/main.js:218/270` (worktree add/remove: refused), `sheet-side/menus.js:78–79`, `sheet-side/spaces.js:301/302/315/316`, `sidebar.js:128`, `code.js:153` | `git [-C <dir>] [--git-dir <dir>] [--no-optional-locks] [-c core.fsmonitor=false] [-c diff.autoRefreshIndex=false] [-c core.quotePath=false] <RO> …` where `RO` ∈ {`rev-parse` (incl. `--git-dir`, `--git-common-dir`, `--absolute-git-dir`, `--path-format=absolute`, `<rev>:<path>`), `status`, `diff` (inside a work tree; operands relative, without `..`), `log`, `show`, `branch` (listing only; names only as patterns of a listing mode), `ls-files`, `for-each-ref`, `show-ref [--verify] [--quiet\|-q] <ref>`, `symbolic-ref [-q\|--quiet] <name>`, `cat-file -e <object>`, `rev-list -n1 --all --not --remotes [<rev>]`, `rev-list --left-right --count <range>`, `worktree list [--porcelain\|-z\|-v\|--verbose]`, `config (--file <f>\|--blob <rev:path>) [-z\|--null] --get-regexp <name-re> [<value-re>]`, `--version`} (`policy/exec.table.ts:51-69`) | **allow** when the profile enables E4; `-c` only with exactly those three `key=value`s; `-C`, `cwd`, `--git-dir` and `config --file` realpath under the folder's read roots; `--git-dir`, `--file`, `--blob` only by that full spelling and with the profile's `exec.git.gitDirUnderRoots` (built-in: `worktree` only) (`policy/exec.ts:532-541,623-657`). **Refused before `--`:** `-c<k=v>`, `-u…`, `--config-env`, `--exec-path`, `--upload-pack`, `--receive-pack`, `--ext-diff`, `--textconv`, `--output`, `--git-dir`, `--work-tree`, `--namespace`, `--no-index` (also with a suffix such as `=…`), and **every abbreviation of those long options**: a long option whose name up to `=` has at least 3 characters (`--` and one letter) and is a prefix of one of them, because git accepts any unambiguous prefix (`--out=/tmp/x`, `--git-d`, `--no-ind`, `--ext`; `--text`, a git option of its own, is refused too) (`policy/exec.table.ts:278-314`; `policy/exec.ts:550-552`); `rev-parse --git-dir` is exempt by its full spelling only. **`branch`** (`policy/exec.table.ts:351-396`; `policy/exec.ts:555-557,659-689`): every option by its full spelling from the listing lists, so an abbreviated writing option (`--set-up` for `--set-upstream-to`) is refused; a name, before or after `--`, only as a pattern with a listing-mode flag (`--list`, `-l`, `--contains`, `--no-contains`, `--merged`, `--no-merged`, `--points-at`), since otherwise git creates a branch of that name; `--color` and `--abbrev` take a value only as `--opt=value` (an argument after them is a name); `--format`, `--sort`, `--contains`, `--no-contains`, `--merged`, `--no-merged`, `--points-at` take `--opt=value` or the next argument. **`symbolic-ref`** (Herdr 0.1.15 `spaces`): exactly one name, options only `-q`/`--quiet`; a second name (which sets the ref), `-d`/`--delete`, `-m`, `--short` or `--` are refused. **`rev-list`**: exactly `-n1 --all --not --remotes` and at most one revision, or (Herdr 0.1.15 `spaces`) exactly `--left-right --count` and one range; operands never start with `-` (`policy/exec.ts:571-591`; `policy/exec.table.ts:326-337`). **`diff`** (`policy/exec.ts:558-560,691-737`): no operand — a non-option argument before `--` (an option value given as its own argument counts) or any argument after it — may be absolute or have a `..` segment; and unless `--git-dir` is given, `-C` (else `cwd`) must lie in a work tree git finds: a `.git` directory or gitfile in it or above it on the same filesystem, owned (with a gitfile's git directory) by the owner of `$HOME`. Outside one, git switches to `--no-index` by itself and reads any two files; there is no implicit `--no-index`. `diff`/`show`/`log` get `--no-ext-diff --no-textconv`; needs `cwd` or `-C` (except `--version`); **`worktree add\|remove` → named refusal**, toast "Worktree changes — use the Herdr window" | `git` (bridge `--allow-run=git`), cleared env `{HOME, PATH, TMPDIR, GIT_TERMINAL_PROMPT=0, GIT_OPTIONAL_LOCKS=0}` |
| E5 | `changes/main.js:275–276` | `git add -A`, `git commit -m <message>` (cwd = repo root) | **U1** (decided): **allow only when `origin.session` is a connected `act`-scope device**; refused otherwise; `commit` must have exactly `-m <msg>` | `git` with `GIT_AUTHOR_*` left to the user's config |
| E6 | `spaces/main.js:172`, `picker/main.js:64`, `machine-add/main.js:98`, `win98/dialog.js:68`, `sheet-side/spaces.js:102`, `editor.js:22` | `hc machine ls --json` | **allow** when the profile enables E6 | `hc`, cleared env `{HOME, PATH}` |
| E7 | `spaces/main.js:200/210` (`machine rm`/`machine add` via `ask()`), `machine-add/main.js:127` (not reached: host-only overlay, §2.7), `sheet-side/spaces.js:249/259` (`machine rm`/`machine add` via `ask()`) | `hc ls --json`, `hc terminal list --json`, `hc terminal get <id> --json`, `hc schema`, `hc --version` | **allow** those read-only forms when the profile enables E7; **`hc machine add\|rm …` → named refusal**, toast "Machine changes — use the Herdr window"; every other form (incl. `hc connect`, `kill`, `terminal run`, `doc set`) refused; `hc label …` is E17 | `hc`, cleared env `{HOME, PATH}` |
| E8 | `code.js:37` | `env HERDR_APP_HOME=… <home>/.local/bin/herdr-app do pane.split <json>` | **refuse** (structural, D3); the mod's fallback `run("pane.split")` is refused too → one toast "needs the Herdr window" | — |
| E9 | bridge `run()` pass-through (not an exec call by mods) | `herdr-app do <name> <json>` | allowed only for names in `commands.json → passthrough` (§2.4) and `act` scope | `herdr-app`, env `HERDR_APP_HOME` |
| E10 | `hub.js:116` via `cockpit()` | `env HOME=<install.home> HERDR_APP_HOME=<appHome> COCKPIT_FRONTEND=app [K=V…] <install.bin> hub start` | **allow** `hub start` only; env keys ∈ {HOME, HERDR_APP_HOME, COCKPIT_FRONTEND} ∪ keys of `cockpit.json`.`env` (the bridge reads `cockpit.json` itself and requires exact value match); `bin` must equal `cockpit.json`.`bin` realpath and be the `cockpit` on `PATH` (bridge `--allow-run=cockpit`); `DYLD_*`/`LD_*`/`NODE_OPTIONS`/`PATH` keys refused **[M]** | `cockpit` |
| E11 | `hub.js:19`, `win98/kit.js:398`, `machine-add/main.js:216` (not an http(s) url: refused) | `<this platform's URL opener> <http(s) url>` — `open` on macOS, `xdg-open` on Linux (`packages/bridge/src/platform.ts`) | **intercept** when the profile enables E11 (U3): not executed on the computer; toast `{title:"Open link", body:url, action:{open:url}}` to the connected device that asked; no such device → refused ("no device to open the link on"); the opener with `-a` is E13; any other argument (file path, non-http scheme, more than one) refused | — |
| E12 | `hub.js:20–21`, `files/main.js:67`, `win98/kit.js:398`, `worktree/main.js:160` (with `on`) | another platform's opener — the platform's `foreign` list in `platform.ts`: on macOS `xdg-open`, `cmd`, `cmd.exe`, `powershell`, `powershell.exe`, `pwsh`, `start`; on Linux `open` and the same Windows names | **refuse** ("`<name>` does not exist on `<platform label>`"), whatever the profile | — |
| E13 | `editor.js:38/41/45`, `code.js:208` | `<editor> <folder>`, `code -g <file:line>`, `code --folder-uri …`, `open -a <App> <folder>` | **refuse** ("opens an app on the Mac; not available remotely") | — |
| E14 | `files/main.js:73–75` | `sh -c <L1> files <path>` | **allow** when the profile enables E14 and pins `sha256(L1)` as `listing` (`shLiterals`), by the hash alone, whatever Herdr version runs (Herdr's own literal `a3163594…`, pinned by `herdr-shipped`, is the same in every release from 0.1.13 to 0.1.21, [COMPATIBILITY.md](COMPATIBILITY.md) §1); any other byte is another hash, which falls to E16 (refused; the `files` mod shows the refusal text); `<path>` under the folder's read roots | **native** listing (`packages/bridge/src/policy/listing.ts`): the same `kind\0name\0` stream, ≤ 501 entries, skips `.git`, exit 0 iff a directory — no shell. A literal pinned as `listing-markers` (lazuli's `06e60f0c…`, `sh -c <L3> lazuli-files <path> [<marker>…]`, at most 32 plain names) gives the same stream with each folder's markers in its kind (`d/.git/package.json`); a child folder the mod may not read is a plain `d` |
| E15 | `show.js:238–244` | `sh -c <L2[remote\|local][macos]> sh <appHome>/data/cockpit/show/<key> <src>` — 4 literal variants pinned by hash **[V]** | **allow** by hash; destination realpath under `<appHome>/data/cockpit/show/`; `src` is `http(s)://` (remote variant) or a file under read roots (local) | scoped `deno run` of **bridge-authored** `packages/bridge/scripts/fetch-picture.ts` (profile `picture`, §2.5), output identical to `sips -g pixelWidth -g pixelHeight` format |
| E16 | any other `sh`, `bash`, `zsh`, `env`, `cat`, `ls`, `curl`, `python`, `osascript`, `sips`… | — | **refuse** **[M]**. For one of Herdr's own mods the refusal shows on devices as blocked ([COMPATIBILITY.md](COMPATIBILITY.md) §4), except the `sh -c` literals herdr-relay reviewed for a shipped folder (`win98/taskbar.js:51/84`, `worktree/main.js:159`; `REVIEWED_REFUSED_SH` in `exec.table.ts`, pinned by sha256 and folder). That list changes only the banner, never the decision: those calls are refused like every other E16 call | — |
| E17 | `sheet-side/agents.js:147` (pin or unpin an agent) | `hc label <address> herdr.pinned=1`, `hc label <address> herdr.pinned=` | **allow** when the profile enables E17 (built-in: `herdr-shipped` only), in exactly these two forms, for a connected `act` device, and when `<address>` is a terminal the core lists; any other `hc label` form → refused ("hc label only sets or clears herdr.pinned: …"); a `read` device or no device → refused ("pinning an agent needs a connected device with act scope", toast "read-only device"); an address the core does not list → refused ("hc label: `<address>` is not a terminal the core lists") (`policy/exec.ts:322-338`; [COMPATIBILITY.md](COMPATIBILITY.md) §9); `sheet-side`'s serialized pin writes reach the S19 residual ([SECURITY.md](SECURITY.md) §4) | `hc`, cleared env `{HOME, PATH}` |

Refusals resolve the mod's promise with `{code: 126, stdout:"", stderr:"herdr-relay: <reason>"}` (mods handle non-zero codes; `code.js:37` already catches). Unknown-method RPCs are refused **[M]**.

### 2.4 `run()` command classes (`packages/bridge/src/policy/commands.json`)

| Class | Commands | Handling |
|---|---|---|
| `session` (intercepted, never sent to the Mac) | `layout.select`, `layout.show`, `layout.hide`, `layout.toggle`, `layout.resize`, `agent.focus`, `agent.next`, `agent.prev`, `agent.select` (Herdr 0.1.20: the agent at `index`, 1 = first, in the `agent.next`/`agent.prev` order; no such position → refused `no such agent`), `pane.focus`, `pane.zoom`, `space.select`, `tab.select`, `terminal.peek` | applied to the session's navigator/focus state |
| `mod` (routed to copies) | names containing a `.` whose prefix is a loaded mod folder (`workbench-board.show:inbox`, `workbench-board.queue`, …) and `keys.json` chord targets | `command` to the matching copies' `nextCommand()`; `read` scope refused |
| `structural` (refused, D3) | `tab.new`, `tab.close`, `tab.settle`, `tab.move`, `pane.split`, `pane.close`, `pane.swap`, `pane.rename`, `pane.resize`, `space.new`, `space.close`, `space.rename`, `layout.save`, `layout.delete`, `app.quit`, `app.restart`, `app.update`, `app.download_update`, `app.update_core`, `terminal.send_key`, `window.*` | a toast with the entry's refusal text: `structure` "Structural change — use the Herdr window"; `mac-window` (`window.*`, `terminal.send_key`: a mod could type into a shell around the exec policy) "Acts on the Herdr window on the Mac — not available remotely"; `mac-app` (`app.quit`, `app.restart`, `app.update`, `app.download_update` (Herdr 0.1.21), `app.update_core`) "Quits or updates Herdr on the Mac — use the Herdr window" |
| `passthrough` (`herdr-app do`, `act` only) | the remainder of `herdr-app commands` output that is non-structural (`agent.*` interactions, `terminal.*` non-creating, `theme.*`, `notify`, …) | E9 |

The seed for this file is `fixtures/herdr-app-commands.json` = output of `herdr-app commands` (Herdr 0.1.13). Deny-by-default: a name in none of the lists is refused and logged; the test fails if any name in the fixture is unclassified. A mod's `run` of such a name on behalf of a device is also a policy record, `{folder, method: "run", argv: [name], decision: "refuse", rule: "run.unknown", reason: "unknown command: <name>", session, profile}`, and for one of Herdr's own mods it shows on devices as blocked ([COMPATIBILITY.md](COMPATIBILITY.md) §4); the unclassified names of the command list below show there too.

The classes decide whether a device may run a name. The command list itself, Herdr's `commands()` as mods read it and as the `keys.json` `name:value` shorthand resolves, is in this order: the fresh mirror's list, else the `herdr-app commands` list of the bridge's last observation when every entry it lists is readable, else a stale or cached mirror's list, else the list bundled with the bridge (`herdr/commands.json`, Herdr 0.1.21's 81 commands) (`herdr/source.ts`).

### 2.5 Scoped `deno run` for exec'd scripts (`packages/bridge/src/policy/scripts.ts`)

A mod's own scripts are declared in its folder's profile (`scripts`, §2.7), keyed by **path relative to `<appHome>`** (realpath'ed; must be under `mods/<folder>` of the *loaded* folder that calls it) — not by hash, because a mod's update ships a new script; the **permissions** are what is pinned, built only from the declaration's fields ([PROFILES.md](PROFILES.md) §4.2):

| Runner | Script | Flags (all with `--no-prompt --no-config --no-remote --no-npm --no-lock`, `clearEnv`, `DENO_DIR=<run>/deno-dir/scripts`) | Measured |
|---|---|---|---|
| declared script (E1) | a run-form `scripts` key `{subcommands, maxArgs, allow: {read, write, run}}` | `--allow-read=<allow.read>,<script> --deny-read=<same deny list as bridge>,<its real paths>,<state>` (the real paths from a resolver child, [SECURITY.md](SECURITY.md) §1.2); `--allow-write=$HOME/.cache/<name>,…` for `allow.write: ["~/.cache/<name>/**", …]`; `--allow-sys=homedir`; without `allow.run`: `--allow-env=HOME`; with `allow.run: ["ps"]`: `--allow-env --allow-run=/bin/ps` and `PATH=/bin`; env `{HOME, NO_COLOR:1}`; cwd = the script's folder; argv = `<script> <sub> <≤ maxArgs args>`; timeout 30 s; spawned as `sandbox-exec -p <profile> <deno> run …` under the run's Seatbelt profile ([SECURITY.md](SECURITY.md) §1.3) | a scanner declared with read `~/**`, a `~/.cache` folder and `ps` ran unmodified, exit 0, 46–64 ms, wrote its cache; a probe under the same flags could not read the secret **[M]**; under its Seatbelt profile the same scanner printed byte-identical output, while a link to `~/.ssh` inside an allowed folder, `<appHome>/settings.json` and a write through a link inside the cache folder got `EPERM` **[M]** |
| `picture` | `packages/bridge/scripts/fetch-picture.ts` (bridge-authored, replaces E15 literals) | remote: `--allow-net=<url host>:<port> --allow-write=<appHome>/data/cockpit/show --allow-run=/usr/bin/sips`; local: `--allow-read=<src> --allow-write=<appHome>/data/cockpit/show --allow-run=/usr/bin/sips`; timeout 25 s; max 20 MiB | new |

What a declaration cannot express is never emitted: `--allow-net`, `--allow-ffi`, `-A`, a program other than `/bin/ps`,
a read outside `$HOME`, a write outside `~/.cache`. Each cache folder is resolved when the call is decided: it must be
a folder inside the real `~/.cache`, outside `<appHome>` and `<state>`, and a link on the way that resolves nowhere is
refused too (E1). Each `allow.read` path must resolve inside the real `~` (`<pattern> resolves outside ~`, E1). A
declared read or cache folder the bridge itself may not read, such as `~/.ssh/**` on its `--deny-read` list, is refused
(`<pattern> is not readable by the bridge`, E1).
Refuse-form scripts (E2) never spawn. Undeclared scripts → E3 refusal. Node is never used.

**Seatbelt confinement (E1).** A declared script runs only under the kernel sandbox the supervisor prepared for the
mod hosts. Its profile, built from the same declaration by `scriptConfinement`
(`packages/bridge/src/policy/exec.ts`) and `scriptSeatbeltProfile` (`packages/bridge/src/hosts/seatbelt.ts`), opens
the script's own mod folder for reading, the `allow.read` paths for reading, the cache folders for reading and
writing and `/bin/ps` with `allow.run`; it closes `<appHome>` beside the script's folder, the bridge's deny list and
`<state>`, and has no network rule ([SECURITY.md](SECURITY.md) §1.3 lists the rules). `/bin/ps` runs outside the
sandbox: macOS starts no setuid program inside one. A bridge without a sandbox (`HERDR_RELAY_DEV=insecure-no-sandbox`,
or before the supervisor has prepared it) refuses E1 with `<file name> needs the sandbox, which this bridge runs
without`, and `runScoped` (`packages/bridge/src/policy/scripts.ts`) never spawns a declared script without its
confinement.

### 2.6 Writes

| Writer | May write | Notes |
|---|---|---|
| `herdr.writeTextFile` (mods) | **nothing in v1** — refused: the mod sees `not supported remotely: writes happen in the Herdr window` (rule `write`) | only caller is `code.js:131` (save) **[V]**; D2/D3 keep editing out. Writes happen only in the Herdr window's own copies |
| `fs/promises` `writeFile`, `unlink`, `mkdir`, `rmdir` (mods, Herdr's built-in module) | **nothing** — rejected in the mod host with the same message, for every scope; no request reaches the bridge | relay copies run beside the Herdr window's copies; both writing the same files would lose updates. `readFile`, `readdir` and `exists` are reads (§2.1) |
| `setShared` from devices | session overlay only (D8) | `shared.json` is never written. Each overlay map (one per session, and the bridge-wide one for a `setShared` outside a device event) holds at most 1024 keys and 1 MiB; one value at most 256 KiB (UTF-8 bytes of its JSON); one mod folder at most 256 keys and 256 KiB of a map. An entry counts as its key and its value as JSON plus 2 bytes, so the largest value one folder can keep is 256 KiB less its key. A write over a limit is dropped and logged on the Mac; the mod is not told, and a key is never removed (`null` is stored as a value) |
| mod `localStorage`/`sessionStorage` | `storage.set` RPC → `<state>/storage/<folder>.json` (≤ 1 MiB, debounced 1 s) | used by `agentsui.js:329` **[V]**; per folder, like Herdr's per-mod realm |
| declared script (E1) | its `allow.write` folder `~/.cache/<name>/` | via scoped runner; its Seatbelt profile allows no other write ([SECURITY.md](SECURITY.md) §1.3) |
| `picture` profile | `<appHome>/data/cockpit/show/` | via scoped runner |
| refuse-form script (E2) | nothing | never spawned |
| bridge itself | `<state>`, `<run>`, `<appHome>/data/herdr-relay/` (mirror snapshot cache) | `--allow-write` list in [SECURITY.md](SECURITY.md) §1.2 |
| mirror mod (D5, inside Herdr) | nothing; it reads `<state>/mirror-endpoint.json`, `<state>/token` and `<appHome>/shared.json` and POSTs to the bridge. With autostart on (`<state>/autostart.json`, [INSTALL.md](INSTALL.md) §9) and no bridge answering, it also reads that file and runs the launcher it names (`autostart run`), which starts the bridge | the bridge writes the discovery file and `<appHome>/data/herdr-relay/mirror.json`; `herdr-relay autostart on` writes `autostart.json`. The bridge never hosts the mirror for devices: it drops its layout entries |

### 2.7 Policy profiles (`packages/bridge/src/policy/profiles.ts`)

A profile is a data file that opts known mod folders into more than `default`. Contract: `PolicyProfile` in
`packages/protocol/src/profile.ts` and `packages/protocol/schema/policy-profile.schema.json`; a file holds one profile or
a list of them.

| Field | Meaning |
|---|---|
| `id`, `folders` | id (`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`, `default` reserved) and the exact mod folder names it governs |
| `priority` | 0–1000; default 0 (built-in) or 10 (user) |
| `requires.herdr` | e.g. `>=0.1.13`; checked once the mirror reports the Herdr version; a mismatch is logged and the profile still applies |
| `reads` | `appHome` patterns, `spaces` (default true), `extra` paths (§2.1) |
| `writes` | documentation only: what the profile's scripts and runners write. The bridge does not read it and it grants nothing; a declared script writes only its `allow.write` folder, the picture runner only its code-fixed folder (§2.5, §2.6) |
| `exec.rows` | rows the folder may use: any of E1, E2, E4, E5, E6, E7, E10, E11, E14, E15, E17 |
| `exec.git.gitDirUnderRoots` | E4 `--git-dir`, `config --file`/`--blob` with values under the read roots |
| `scripts` | `mods/<folder>/…` path → run form `{subcommands, maxArgs?, allow?: {read?, write?, run?}}` (E1, §2.5) or refuse form `{refuse}` (E2) |
| `shLiterals` | sha256 of an `sh -c` literal → `listing` / `listing-markers` (E14), `picture-remote` / `picture-local` (E15) |
| `net.hubPortFrom` | `cockpit.json`: `net.connect` to 127.0.0.1 at the cockpit hub's port; absent → `net` refused |
| `net.writes` | how each `net.write` on such a connection is decided (§2.8): `act` (the default) or `cockpit-hub` (`protocol/profile.ts:75-84,204-211`; `policy/profiles.ts:77-85`) |
| `overlay` | `device` (default) or `host-only`: `openOverlay`/`mod.open` of the mod on a device toasts "`<mod>` opens only in the Herdr window" and creates no copy |

Rules: rows stay code; a profile only enables rows and names values the rows look up. A script must lie in one of the
profile's folders and its form's row must be enabled (E1 run, E2 refuse); a literal's row must be enabled; ids are
unique. Built-ins live in `packages/bridge/profiles/*.json` — one that does not validate stops the bridge. User
profiles live in `<state>/profiles/*.json`; a file is used only when it is a regular file (not a link), owned by the
owner of `<state>/profiles`, without group or other permission bits (0600 or stricter), at most 256 KiB and valid —
otherwise it is logged and ignored, and so is a file whose profile id is already taken (a user profile never replaces
a built-in by id; it names the folders with a higher priority). A folder named by several profiles gets the highest
`priority`, then a user profile over a built-in, then the lower id; overlaps are logged at load. A folder no profile
names gets the built-in `herdr-shipped` profile while it is Herdr's own copy of a shipped mod:
`<appHome>/installed.json` lists it and its files on disk are exactly the listed ones with Herdr's hashes, checked
before every start of its host and again when Herdr rewrites its contract files; a folder whose result changed
restarts under its new profile (`policy/shipped.ts`; [PROFILES.md](PROFILES.md) §5). Any other folder no profile names
gets `default`: its own roots (§2.1), no exec, hc or net, overlays on devices. A personal mod's profile is a user
profile ([PROFILES.md](PROFILES.md) §3).

Built-in profiles:

| Profile | Folders | Extra reads | `exec.rows` and pins | Other |
|---|---|---|---|---|
| `herdr-shipped` | `agents changes confirm files help menu new-menu pane peek picker prompt sheet-pane sheet-side sheet-tabs spaces tabs terminals-bar terminals-pane toast win98 workspace-chrome workspace-status`, and every other folder no profile names that verifies as Herdr's own copy | `icons/**`, `my-icons/**`, `layouts/*.svg` | E4 E5 E6 E7 E11 E14 E17; listing literal `a3163594…` (by its hash, on every Herdr version) | `requires.herdr >=0.1.13` |
| `herdr-shipped-worktree` | `worktree` | as `herdr-shipped`, and `settings.json` (Herdr 0.1.16 reads its `worktrees.directory`) | E4 with `gitDirUnderRoots` | `requires.herdr >=0.1.13` |
| `herdr-shipped-machine-add` | `machine-add` | as `herdr-shipped` | E6 E7 | `overlay: host-only`; `requires.herdr >=0.1.13` |
| `cockpit` | `cockpit` | `cockpit.json`, `data/cockpit/**`, `~/.config/cockpit/config.json`, `$cockpit.home/.config/cockpit/config.json`, `$cockpit.cache/**` | E4 E6 E7 E10 E11 E15; 4 picture literals | `net.hubPortFrom: cockpit.json`, `net.writes: cockpit-hub` (`packages/bridge/profiles/cockpit.json:23`) |
| `lazuli` | `lazuli` | none; `except` `data/lazuli/routines/**` (its scheduler stays off here) | E14; listing literal `06e60f0c…` as `listing-markers` | read-only: `git`, `gh`, `hc` and its own scripts stay refused |

Reported: the applied id is in `hello.hosts[].profile` and in every policy record made for a folder
(`PolicyLogRecord.profile`, PROTOCOL.md). Not profile-gated: E9 and the static asset route (§2.1).

### 2.8 Cockpit hub requests (`net.writes`; `policy/hub.ts`, `policy/hub.table.ts`)

`net.connect` (§2.7 `net.hubPortFrom`) only opens the TCP connection to the hub. Every `net.write` on it is decided for
the origin of the call — the device session the view manager resolved from the call's origin token (SECURITY.md S19;
a downgraded origin and a call without one name no device) — under the folder's `net.writes`
(`herdr/net.ts:9-16,212-256`; `policy/profiles.ts:77-85`):

- **`act`** (the default when a profile enables net and names no `writes`, `protocol/profile.ts:75-84`): the write is
  sent as written only for a connected device with `act` scope. A `read` device, a downgraded origin and a mod's own
  task (`init`, a timer) send nothing: refused "Writing to the cockpit hub needs a connected device with act scope"; a
  connected `read` device gets the toast "Read-only device" (`herdr/net.ts:235-238`; `policy/hub.ts:74-84`).
- **`cockpit-hub`** (built-in `cockpit`): the bridge reads the writes as the hub's
  newline-delimited JSON requests `{op, token, frontend?, …}` and decides each line by its `op` with the table below
  (`policy/hub.ts:111-150`).

Framing (`policy/hub.ts:1-16,173-221`; `herdr/net.ts:18-23,53-80,179-192,258-318`):

- A write is sent only when every complete line in it is admitted, and then only those lines. A trailing partial line
  is held by the bridge, never sent, until the write that completes it; it is decided then.
- A refused line — an unknown op, a line that is not a JSON object with a non-empty string `op`, a line (also a partial
  one) over 1 MiB of UTF-8 (`policy/hub.table.ts:166-167`), or a request the table refuses for this caller — sends
  nothing of that write, rejects the `net.write` with the reason and closes the connection; calls already queued on it
  reject with "the connection is closed", later ones with "no such connection". Decisions stop at the first refused
  line.
- Reads and writes are separate lanes. Writes run one at a time in call order and never wait behind a pending
  `net.read`. Reads are answered in call order from one queue of the connection's bytes in the order they came: the
  bridge's own `open_url` answers and the hub's bytes, which a single `tcp.read` fetches while a read waits (never more
  than one in flight). So an `open_url` answer given while a read waits answers that read at once, and what the
  `tcp.read` in flight then brings is kept for the next read; once the hub ends the stream and the queue is empty,
  every read answers `null`; closing the connection rejects the waiting reads with "the connection is closed"
  (`herdr/net.ts:18-23,53-80,179-192,258-301,325-335`).

The table is taken from the cockpit mod's own hub client; neither that mod nor the hub is in this repository, so a
request whose effect the client does not show is never decided as a read (`policy/hub.table.ts:1-26`). Checked in this
order (`policy/hub.ts:115-150`):

| Request | Decision | Source |
|---|---|---|
| `subscribe`, `view`, `search`, `events`, `history` | **allow** for anyone, also with no origin (a copy's subscription loop runs from `init`) | `policy/hub.table.ts:28-40` |
| `fetch` of kind `ci_log`, `failed_tests`, `review_threads`, `pr_files`, `pr_merge`, `ticket_card`, `start_plan` | **allow** for anyone ("details on demand", fetched while a row is shown) | `policy/hub.table.ts:42-61` |
| `fetch` of another kind | as an act (last row) | `policy/hub.ts:130-134` |
| `go` | **refuse** for every origin: "Showing an item in the Herdr window needs the Herdr window", toasted to the connected device that asked (the hub moves every subscriber's focus, the Mac's included) | `policy/hub.table.ts:66-74`; `policy/hub.ts:135` |
| any other op but `act`; `act` without a string `app` and `action` | **refuse** ("unknown hub request `<op>`", "an act request names an app and an action") | `policy/hub.ts:136-140` |
| `act` of the Herdr-window list below | **refuse** for every origin; toast "`<what>` needs the Herdr window" to the connected device that asked | `policy/hub.ts:86-90,141-145`; `policy/hub.table.ts:76-126` |
| `act <app> open_url [<url>]` (any app) | **intercept**: answered by the bridge, never sent (below) | `policy/hub.ts:146,152-171` |
| `act routines <action>` outside the routines list below | **refuse** for every origin: "Running a routine needs the Herdr window" | `policy/hub.ts:147-148`; `policy/hub.table.ts:128-149` |
| any other `act` (e.g. `agents seen`, `inbox merge`, `routines pause`) | **allow** only for a connected `act` device; a connected `read` device is refused with the toast "Read-only device" / "`<app> <action>` needs act scope"; a downgraded origin or none is refused without a toast | `policy/hub.ts:74-84,149` |

Herdr-window list (`policy/hub.table.ts:76-126`) — starting, running or resuming an agent opens a terminal in Herdr,
and focus or pages opened on the Mac are the Herdr window's (D3, U3):

| App | Action: toast `<what>` |
|---|---|
| `agents` | `fork`: "Forking an agent"; `focus`: "Going to an agent" |
| `home` | `resume`: "Resuming agents" |
| `inbox` | `fix_ci`: "Fixing CI with an agent"; `start`: "Starting work with an agent"; `remove_worktree`: "Removing a worktree" |
| `palette` | `fork`: "Forking into a new tab" |
| `runbook` | `focus_session`: "Going to a runbook's session"; `open_pr`: "Opening a PR from a runbook"; `run_step`: "Running a runbook step"; `talk`: "Talking a runbook over with an agent" |
| `routines` | `edit`: "Editing a routine's file"; `open_worktree`: "Opening a routine's worktree"; `cleanup`: "Removing a routine's worktree" |

Routines list (`policy/hub.table.ts:128-149`): `read`, `read_all`, `request_refresh`, `update`, `add`, `stop`, `pause`,
`model`, `looked` — the client's own literal sends — are decided as acts. Every other `routines` action (`run`,
`resume`, the actions the hub's model names) is refused for everyone: running a routine resumes its last agent run.

**`open_url`** (`policy/hub.ts:152-171`; `policy/hub.table.ts:151-164`; `herdr/net.ts:244-254`): with U3 on
(`USER_DECISIONS.openUrlOnDevice`), exactly one http(s) URL argument, a connected device of either scope, and nothing
sent yet on this connection, the device that asked gets the toast `{title:"Open link", body:url, action:{open:url}}`
(as E11) and the connection's reads get `{"note":"opened <url>","pending":{},"refreshing":{}}` before anything the
hub sends; a `net.read` already waiting gets it at once.
Otherwise refused: "opening links from mods is off", "open_url only opens http(s) links, on your device", "no device to
open the link on" (also when the toast cannot be shown), or "open_url after another request on the same hub
connection" (requests carry no id, so the bridge's answer can only come first).

Logged (rule `net`, with the folder's profile): every `net.connect`; on `net.write`, each refusal (`refuse`) and each
answered `open_url` (`intercept`), naming the request only, never the hub token (PROTOCOL.md, contract additions of
2026-11-10, item 5). Admitted request lines are not logged.

Tests: `packages/bridge/test/security/hub_gate_test.ts` (through `HerdrSource` and a fake loopback hub),
`packages/bridge/test/unit/policy/hub_stream_test.ts` (framing), `packages/bridge/test/unit/herdr/net_duplex_test.ts`
(lanes), `packages/bridge/test/unit/herdr/net_wake_test.ts` (an `open_url` answer wakes a waiting read).

---

## User decisions U1–U3

The user decided all three on 2026-11-09. The bridge applies U1 and U3 as `USER_DECISIONS`
(`policy/user-decisions.ts`); U2 is applied through profiles: a script that would do it is declared in the refuse form.

| # | Question | Decision | Applied in |
|---|---|---|---|
| **U1** | `changes` mod commits from a device (`git add -A && git commit -m <msg>`, `changes/main.js:275–276` **[V]**) | allowed for `act`-scope devices only | E5 |
| **U2** | A mod's build script regenerating the user's layouts or mods from a device (rewrites `mods/**`, `layouts/*`, `keys.json`; needs a Herdr restart) | refused for every scope: no runner can write there, and a profile declares such a script with a `refuse` reason the device sees | E2 |
| **U3** | `open <url>` from mods (`hub.js:19` **[V]**) | opens on the device that triggered it (toast with a link), never on the Mac | E11; the cockpit hub's `open_url` (§2.8) |

**R5 `herdr-app commands` classification** (§2.4): a name in none of the lists is refused — the safe default. The
lists are classified from `fixtures/herdr-app-commands.json` (71 commands, Herdr 0.1.13) and the pinned later versions
(80 names at 0.1.20, 81 at 0.1.21; [COMPATIBILITY.md](COMPATIBILITY.md)).
