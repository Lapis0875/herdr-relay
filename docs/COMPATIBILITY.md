# Herdr compatibility

herdr-relay renders Herdr's own mods and runs their requests through a policy built from one Herdr release's code.
When Herdr changes, the bridge notices by comparing the running Herdr with **contract pins**. It reports any
difference to devices and to `herdr-relay doctor`, and it never widens what mods may do.

Path shorthand: `bridge/` = `packages/bridge/src/`. Line numbers refer to the tree this document was written against.

## 1. Tested versions

| Herdr app | Status in this tree | What a device sees |
|---|---|---|
| **0.1.20** | **tested**: pinned (`bridge/compat/pins.json`, generated from `fixtures/contract/0.1.20/`; shipped mods synced at tag `v0.1.20`, commit `4db83ff8e282`, `fixtures/generic-home/MANIFEST.json:2-3`) | no banner when nothing drifted |
| 0.1.17 to 0.1.19 | supported, **not tested**: no contract pins and no E14 listing literal; their generated `gpui-kit.d.ts` can no longer be captured (§9) | banner `herdr-relay was not tested with Herdr <v> (tested: 0.1.14, 0.1.15, 0.1.16, 0.1.20).`; surfaces compared with 0.1.20's pins, the newest (§4); the `files` listing is refused |
| **0.1.16** | **tested**: pinned (`bridge/compat/pins.json`, generated from `fixtures/contract/0.1.16/`; its shipped mods were synced at tag `v0.1.16`, commit `034f8b85f7e6`, until 0.1.20 replaced them in `fixtures/generic-home`) | no banner when nothing drifted; surfaces compared with 0.1.16's own pins |
| **0.1.15** | **tested**: pinned (`bridge/compat/pins.json`, generated from `fixtures/contract/0.1.15/`; its shipped mods were synced at tag `v0.1.15`, commit `9950887361af`, until 0.1.16 replaced them in `fixtures/generic-home`) | no banner when nothing drifted; surfaces compared with 0.1.15's own pins |
| **0.1.14** | **tested**: pinned (`bridge/compat/pins.json`, generated from `fixtures/contract/0.1.14/`; its shipped mods were synced at tag `v0.1.14`, commit `2405bf388c56`, until 0.1.15 replaced them in `fixtures/generic-home`) | no banner when nothing drifted; surfaces compared with 0.1.14's own pins |
| 0.1.13 | supported, **not tested**: no contract pins (`SUPPORTED_FROM = "0.1.13"`, `bridge/compat/pins.ts:29-33`); its E14 listing literal is pinned (below) | banner `herdr-relay was not tested with Herdr 0.1.13 (tested: 0.1.14, 0.1.15, 0.1.16, 0.1.20).`; surfaces compared with 0.1.20's pins, the newest (§4) |
| < 0.1.13 | unsupported; the bridge still runs | banner `Herdr <v> is older than herdr-relay supports (0.1.13 or newer).` |
| > 0.1.20 | untested; the bridge still runs | banner `Herdr <v> is newer than herdr-relay was tested with (0.1.20).` |
| unknown | the version could not be read | banner `herdr-relay cannot tell which Herdr version is running; it was tested with Herdr 0.1.14, 0.1.15, 0.1.16, 0.1.20.` |

Banner texts: `bridge/compat/check.ts:281-305`. The built-in profiles for Herdr's shipped mods declare
`requires.herdr: ">=0.1.13"` (`packages/bridge/profiles/herdr-shipped.json`).

**E14 under 0.1.13 to 0.1.16 and 0.1.20:** Herdr's `files` listing literal is pinned for these five versions
(`HERDR_SH_LITERALS`, `bridge/policy/exec.table.ts:182-219`), so the `files` mod lists folders on each.
`defaults/mods/files/main.js` is the same git blob at the first four tags (§6, §7, §8); at `v0.1.20` the file changed,
but the literal is byte-identical (§9). The 0.1.13 entry rests on the literal alone: it adds no contract pins, so 0.1.13
stays "not tested". Any other version, 0.1.17 to 0.1.19 included, refuses the listing with
`Herdr <v> is not a version this bridge knows: its sh -c literals stay off` (`bridge/policy/exec.ts:494-510`).

## 2. The running version

The bridge runs two read-only commands once at start, each with a 5 s deadline and an environment cleared to `HOME`,
`PATH` and `HERDR_APP_HOME` (`bridge/herdr/version.ts:27-75`):

- `herdr-app --version`;
- `herdr-app commands`.

A bridge started with `--lease` also runs `herdr-app status` the same way, at most once per 45 s without the mirror
(`version.ts:77-91`, [PROTOCOL.md](PROTOCOL.md) §4); it only reads its exit code.

The version the bridge goes by (`HerdrVersion.current()`, `bridge/herdr/version.ts`) is, in order: the mirror mod's
`updates().app.version` while the mirror is **fresh** (the window may still run an older process than the installed
binary); else the live `herdr-app --version`; else unknown. A stale or cached mirror never decides the version: its value
is logged once as `last seen`. Before 2026-11-27 a cached mirror from 0.1.16 kept winning after Herdr moved to 0.1.18,
so devices compared 0.1.18 with 0.1.16's pins. The version, and the compat outcome for it, are logged whenever the
version changes, e.g. `Herdr 0.1.18 (herdr-app --version)`.

When Herdr rewrites `herdr.d.ts` or `installed.json` in the app home (an update), the bridge probes and compares again,
once per burst (`HERDR_REOBSERVE_DEBOUNCE_MS` = 1 s), without a restart. The next `hello` carries the new outcome;
devices already connected see it when they reconnect.

The same version gates Herdr's own `sh -c` literals (E14, see [PROFILES.md](PROFILES.md) §7). It is also what the
profiles' `requires.herdr` is checked against, at start, when the mirror changes and after a re-observation.

## 3. Contract pins

`deno task contract:update` generates `packages/bridge/src/compat/pins.json` from `fixtures/contract/<ver>/`. Never
edit the file by hand. The bridge ships the pins because releases do not include the fixtures (`bridge/compat/pins.ts:1-5`).
Per pinned version (`pins.ts:9-19`):

| Pin | What it covers | 0.1.14 | 0.1.15 | 0.1.16 | 0.1.20 |
|---|---|---|---|---|---|
| `herdrDts` | sha256 of `<appHome>/herdr.d.ts`: the `herdr` functions (44; 47 from 0.1.16; 50 at 0.1.20) and their docs | `814d0115fbf9…` | `373dd8c46367…` | `d749daecd72e…` | `d3ab90bc13d2…` |
| `gpuiKitDts` | sha256 of the `gpui-kit.d.ts` Herdr writes into every mod folder: element and style names | `40558058a396…` | `3b0992fbea25…` | `6258d95fbb65…` | `b55eb68cbbcc…` |
| `installed` | `<appHome>/installed.json`: Herdr's own 16-hex hash of every file of every shipped mod and layout | 21 mods + `layout:main`, `layout:terminals`, `layout:win98` | the same 24 keys; 11 mods' hashes differ (§7) | the same 24 keys; 7 files of 6 mods differ (§8) | 27 keys: 24 mods (new `sheet-pane`, `sheet-side`, `sheet-tabs`) + the 3 layouts; 14 mods and the 3 layouts differ, each layout entry gains a `json_ordered` hash (§9) |
| `commands` | sorted names `herdr-app commands` lists | 71 names | the same 71 names | 75 names: 4 new `terminal.*` selection commands (§8) | 80 names: 5 new (§9) |

Two pins live outside `pins.json`, because they are code:

- Herdr's E14 listing literal per version (0.1.13 to 0.1.16, 0.1.20), in `HERDR_SH_LITERALS` (`exec.table.ts:182-219`)
  and in the `herdr-shipped` profile's `shLiterals` (`packages/bridge/profiles/herdr-shipped.json`);
- the class of every command name, in `bridge/policy/commands.json`. A name in no class is refused on devices
  (`bridge/session/commands.ts:1-5,75`).

`fixtures/contract/0.1.14/`, `fixtures/contract/0.1.15/`, `fixtures/contract/0.1.16/` and `fixtures/contract/0.1.20/`
hold the captured files: `herdr.d.ts`, `gpui-kit.d.ts`, `installed.json`, `herdr-app-commands.json`, `keys.json`.
`keys.json` is Herdr's `defaults/keys.json` at that tag (`fixtures/generic-home/keys.json` right after the sync), copied
by hand; the compat check does not read it.

## 4. What drift means

At start the bridge reads the app home without writing anything (`bridge/compat/check.ts:83-99`):

- `herdr.d.ts`;
- `installed.json`;
- the most recently written `gpui-kit.d.ts` among the shipped mods' folders.

It compares them, and the `herdr-app commands` names, with the pins of the running version. If that version is not
pinned, it compares with the newest pinned version (`check.ts:101-154`).

| Drift entry (`surface`) | Meaning for herdr-relay |
|---|---|
| `herdr.d.ts differs from Herdr <v>'s` | the `herdr` API changed: functions, arguments or documented behaviour the bridge implements (`bridge/herdr/source.ts:13-35`) may differ |
| `mods/<mod>/gpui-kit.d.ts differs from Herdr <v>'s` | gpui-kit's element or style names may differ from what the device renderer knows; a view can lose styling or fail to render |
| `shipped files differ from Herdr <v>'s: changed …; new …; missing …` | Herdr's own mods or layouts changed. The exec rows were derived from the pinned releases' call sites (`exec.table.ts:1-10`); a new call shape that no row describes is refused, so a changed mod may lose a feature on devices. The allowed forms stay the same |
| `installed.json is not the list of shipped-file hashes herdr-relay reads` | the file's format changed |
| `herdr-app commands differs from Herdr <v>'s: new …; gone …` | the command list changed |
| `<n> command(s) herdr-relay does not classify, refused on devices: …` | listed names without a class in `bridge/policy/commands.json`: devices are refused them, deny by default |

A surface that cannot be read (no `installed.json`, `herdr-app` not on `PATH`) is a `not compared:` note for doctor,
not drift (`check.ts:12-13`). Drift details name files and commands, never paths, because they reach devices.

Where it shows:

- **Devices:** `hello.compat = {herdrVersion, tested, drift[], banner?}` (`packages/protocol/src/messages.ts:107-129`,
  `bridge/compat/check.ts:156-161`). There is a banner when the version is untested or anything drifted.
- **`herdr-relay doctor`:** `compatSummary` lines (`check.ts:163-183`, `bridge/compat/doctor.ts`), e.g. with a changed
  `herdr.d.ts` and one new command:

  ```text
  Herdr 0.1.20: tested (herdr-relay was tested with Herdr 0.1.14, 0.1.15, 0.1.16, 0.1.20)
  drift (herdr.d.ts): herdr.d.ts differs from Herdr 0.1.20's
  drift (commands): herdr-app commands differs from Herdr 0.1.20's: new new.thing
  drift (commands): 1 command herdr-relay does not classify, refused on devices: new.thing
  commands: 81 listed by herdr-app commands, 1 unclassified (refused on devices)
  device banner: This Herdr 0.1.20 differs from the one herdr-relay was tested with (herdr.d.ts, commands); some views or commands may not work.
  ```

- **Bridge log:** the same lines with the prefix `compat: ` (`version.ts:144`).

Drift never changes the policy. Profiles, rows and pins stay as they are. Unknown commands stay refused, and Herdr
literals stay off for versions that are not pinned.

## 5. Pinning a new Herdr version: `deno task contract:update`

```sh
deno task contract:update --tag v<major.minor.patch> [--from <appHome>] [--no-sync] [--check]
```

Defined in `deno.json:70`; implemented in `tools/contract/update.ts:1-17`. Steps:

1. `--from <appHome>` captures `fixtures/contract/<ver>/` from an installed Herdr of exactly that version (read only).
   It runs `herdr-app --version`, which must report `<ver>`, and `herdr-app commands` with `HERDR_APP_HOME=<appHome>`.
   It copies `herdr.d.ts`, `installed.json` and the newest shipped mod's `gpui-kit.d.ts`, which Herdr generates and the
   upstream repository does not contain (`update.ts:89-113`).
2. Unless `--no-sync` or `--check`, it refreshes `fixtures/generic-home` from `herdrdev/herdr-app` at the tag
   (`tools/fixtures/sync.ts`, `update.ts:115-131`). The sync accepts a tag only when `fixtures/contract/<ver>/` already
   holds that version's `herdr.d.ts` and `gpui-kit.d.ts`, and the upstream `defaults/herdr.d.ts` must equal the
   captured one. The tag must ship exactly the expected mods, else the sync stops with `Unexpected shipped mods`: the 21
   mods up to 0.1.18, and also `sheet-pane`, `sheet-side` and `sheet-tabs` from 0.1.19 on (`sync.ts:108-115`). After
   writing the tag's files it deletes every fixture file the tag no longer ships, so `--check` passes after an upstream
   deletion (`sync.ts:143-146`). `deno run --allow-read=fixtures tools/fixtures/sync.ts --check` (offline) verifies
   `fixtures/generic-home` against its `MANIFEST.json` at the newest captured version, or at `--tag`.
3. It hashes `fixtures/contract/<ver>/` into `pins.json`, keeping other versions in order. `--check` only compares and
   reports `pins.json is stale for <ver>: run without --check` (`update.ts:209-220`).
4. It cross-checks what `pins.json` cannot hold (`update.ts:133-177`). Each problem names the entry to add:
   - every listed command has a class in `packages/bridge/src/policy/commands.json`;
   - Herdr's listing literal, re-extracted from `mods/files/main.js` at the tag, is in `HERDR_SH_LITERALS[<ver>]` and in
     the `herdr-shipped` profile;
   - the bundled `packages/bridge/src/herdr/commands.json` matches the newest pinned capture.

Exit codes: 0 when everything agrees (`Herdr <ver>: contract pins, classes and the E14 literal agree`), 1 when any
problem was printed, 2 on bad usage (`update.ts:179-235`).

After pinning a version, copy `fixtures/generic-home/keys.json` into `fixtures/contract/<ver>/keys.json`, review the
diff of `fixtures/generic-home` for changed `exec`/`hc` call shapes before declaring it tested (the exec rows they map
to: [POLICY.md](POLICY.md) §2.3), name every new shipped mod in a built-in profile (a folder no profile names runs no
`exec` or `hc`, [POLICY.md](POLICY.md) §2.7), and copy a changed `fixtures/generic-home/programs.json` (Herdr's built-in
program table) into `packages/bridge/src/herdr/programs.json`, keeping its `$comment`: the bridge names and draws
terminals from that copy, and `packages/bridge/test/unit/herdr/programs_test.ts` fails while the two differ.

## 6. Herdr 0.1.13 → 0.1.14

Source: GitHub compare `herdrdev/herdr-app` `v0.1.13...v0.1.14` (45 commits, 60 files, **13 under `defaults/`**)
**[W]** https://github.com/herdrdev/herdr-app/compare/v0.1.13...v0.1.14, fetched 2026-11-10.

| File under `defaults/` | +/− | Relevance to herdr-relay |
|---|---|---|
| `herdr.d.ts` | +8 −3 | `exec` gained a `timeout` option (below); `pane.swap` argument docs; a terminal inside a window reports `pane: null` |
| `AGENTS.md` | +30 −10 | documents `exec` `timeout` ("rejects on timeout") and windows holding terminals; not a pinned surface |
| `frame/palette/main.js` | +3 −2 | Herdr's own frame; not a shipped mod, not pinned |
| `frame/settings/main.js` | +7 −4 | as above |
| `mods/agents/main.js` | +13 −3 | shipped mod: `installed.json` hash changes |
| `mods/changes/main.js` | +4 −1 | layout fix of the changes list (scrollbar); no exec change |
| `mods/confirm/main.js` | +1 −0 | shipped mod: hash changes |
| `mods/machine-add/main.js` | +36 −80 | no longer runs `hc run --bg … hc machine add` or opens an overlay; tells the user to run `hc machine add` in a terminal. herdr-relay keeps the mod host-only either way |
| `mods/menu/main.js` | +11 −4 | shipped mod: hash changes |
| `mods/spaces/main.js` | +26 −13 | shipped mod: hash changes |
| `mods/workspace-chrome/main.js` | +4 −1 | shipped mod: hash changes |
| `mods/worktree/main.js` | +6 −4 | its `git()` helper forwards a `timeout`; `git worktree add` and `git worktree remove` pass `600_000` (in the v0.1.20 fixture: `fixtures/generic-home/mods/worktree/main.js:74-75,218,270`) |
| `programs.json` | +2 −2 | `codex` runs with `--no-daemon`; `kimi` gains `match` names |

**`exec` timeout: Herdr allows up to 600 s, herdr-relay caps at 60 s.**

- 0.1.13 documented a fixed 30 s limit. 0.1.14 adds `timeout`: default 30 000 ms, capped at 600 000 ms
  (`fixtures/contract/0.1.14/herdr.d.ts:10-14`).
- The bridge applies the mod's `timeout` up to `EXEC_MAX_TIMEOUT_MS` = 60 000 ms, default 30 000 ms
  (`bridge/policy/spawn.ts:12-15,29-35`). Script runners have their own shorter deadlines (`bridge/policy/scripts.ts:42-46`).
- A timed-out program is killed and the call **resolves** with code 124 and a note on stderr
  (`spawn.ts:16-17,77-80`). Herdr 0.1.14 documents that its own `exec` **rejects** on timeout.
- The only shipped caller of the larger timeout is `worktree`. It uses it for `git worktree add` and
  `git worktree remove`, which herdr-relay refuses with a toast before anything runs (`bridge/policy/exec.ts:455-475`).
  No shipped call that herdr-relay runs asks for more than 60 s.

**E14 literal unchanged.** `mods/files/main.js` is not among the changed files: `defaults/mods/files/main.js` is git blob
`fc3c7582c31371b675966b41aa69ebde0a07cc92` at both `v0.1.13` and `v0.1.14` (GitHub contents API, fetched 2026-11-10),
the same as `fixtures/generic-home/mods/files/main.js` until the v0.1.20 sync (§9). Herdr's listing literal
(`files/main.js:28` in those tags) is therefore the same in both tags, sha256
`a3163594cfb779a6a5beefd7c0aeb4a6838b8fce63061c24c245bbb6513d4231`, and E14 is pinned for both.

**Commands unchanged.** Both captures list the same 71 names:

- 0.1.13: `fixtures/herdr-app-commands.json` (captured from Herdr 0.1.13);
- 0.1.14: `fixtures/contract/0.1.14/herdr-app-commands.json`.

Every name is classified (0 unclassified at 0.1.14).

**What a 0.1.13 home shows today [I]:** derived from the compares in §6 to §9 and `check.ts:101-154`, not observed
on a 0.1.13 install.

- The version banner of §1.
- Compared with 0.1.20's pins, the newest: a `herdr.d.ts` drift entry, because the file changed in every release since.
- A `gpui-kit.d.ts` drift entry: 0.1.15 added `ScrollHandle` (§7), 0.1.16 `on_pinch` and the input selection (§8),
  0.1.20 the window mouse events among others (§9).
- An `installed.json` entry. Changed: the 18 shipped mods changed in any release since (agents, changes, confirm,
  files, help, machine-add, menu, new-menu, pane, peek, picker, spaces, tabs, toast, win98, workspace-chrome,
  workspace-status, worktree) and the 3 layouts, whose 0.1.20 entries also carry `json_ordered`. Missing: `sheet-pane`,
  `sheet-side`, `sheet-tabs`. The entry names the first 6 changed keys and "and 15 more".
- A commands entry: `gone agent.select, app.restart, pane.rename, pane.resize, terminal.adjust_selection,
  terminal.clear_selection and 3 more`.

## 7. Herdr 0.1.14 → 0.1.15

Source: GitHub compare `herdrdev/herdr-app` `v0.1.14...v0.1.15` (41 commits, 72 files, **15 under `defaults/`**)
**[W]** https://github.com/herdrdev/herdr-app/compare/v0.1.14...v0.1.15, fetched 2026-11-11. Pinned with
`deno task contract:update --tag v0.1.15 --from ~/.config/herdr-app` against the installed Herdr 0.1.15 (herdr-core
0.1.20); `fixtures/generic-home` became the `v0.1.15` set (commit `9950887361af3ba218b9ce7a347cb8ec7b66c71d`).

| File under `defaults/` | +/− | Relevance to herdr-relay |
|---|---|---|
| `herdr.d.ts` | +4 −2 | doc only: `knownAgents` "Rejects if the check fails; failed checks are not cached" (the bridge keeps only a completed answer, `bridge/herdr/source.ts:620-629`); `terminals()` parent addresses use machine names. The `herdrDts` pin changes |
| `AGENTS.md` | +24 −6 | not a pinned surface |
| `frame/settings/main.js`, `frame/welcome/main.js` | +32 −8, +5 −1 | Herdr's own frame; not shipped mods, not pinned |
| `mods/agents/main.js` | +4 −14 | a viewed done agent no longer stays in Done; path titles; no `herdr` call change |
| `mods/changes/main.js` | +7 −4 | tabs in diff lines drawn as spaces; no exec change (E4 at `:74/77/129`, E5 at `:160–161`) |
| `mods/help/main.js` | +1 −1 | the Esc label is a button: `closeOverlay(props().overlay)` |
| `mods/machine-add/main.js` | +17 −4 | the `Include` glob runs a new `sh -c` literal (E16, refused; the overlay is host-only, so it never runs from a device); a Copy button for `hc machine add …` (`cx.write_to_clipboard`); an Esc button |
| `mods/new-menu/main.js` | +3 −3 | "Could not check installed agents" when `knownAgents()` rejects |
| `mods/pane/main.js` | +20 −2 | reads `layout()` to put the header border on top when the pane's header is at the bottom |
| `mods/picker/main.js` | +19 −10 | the "earlier" row is keyboard-selectable; an Esc button; same `run()` names |
| `mods/spaces/main.js` | +30 −23 | git status replaced by ref-only reads (new E4 shapes, below); "needs a login" guidance with Copy (`cx.write_to_clipboard`); the rail head of such a machine runs `app.settings` `{section: "machines"}` (class `mac-window`, already classified) |
| `mods/tabs/main.js` | +14 −2 | imports `ScrollHandle` from `gpui-base` (new in 0.1.15's `gpui-kit.d.ts`), `track_scroll(handle)`, `scroll_to_item(i)`, `on_size_change`: the mod host must export `ScrollHandle`, else `main.js` fails to load |
| `mods/toast/main.js` | +10 −2 | a "needs login; run hc machine login <m>" toast shows the command with Copy (`cx.write_to_clipboard`) |
| `mods/worktree/main.js` | +10 −8 | keyboard focus while loading; `space.new` passes `machine: ""` for this computer (structural, refused on devices as before); no exec change |

Unchanged: `programs.json` (git blob `a1b17af918880f52589528e9ff68298fbb0859d1` at both tags), `keys.json`,
`keys.macos.json`, layouts, themes, icons, and the other 10 shipped mods, `files` included.

**New call shapes.** Every changed mod was diffed for `exec`, `hc`, `net`, `readTextFile`, `run()`, `shared`/`setShared`
and other `herdr` calls. Only `spaces` changed what it runs (the same four forms in the v0.1.20 fixture:
`fixtures/generic-home/mods/spaces/main.js:252-267`), each with `{cwd, on}`:

| Call | 0.1.14 | Decision |
|---|---|---|
| `git rev-parse --path-format=absolute --show-toplevel` | `git rev-parse --show-toplevel` | E4 as before: `rev-parse` is read-only as a whole |
| `git rev-parse --path-format=absolute --git-common-dir` | unchanged | E4 as before |
| `git symbolic-ref -q HEAD` | new (the branch) | **E4 widened:** `symbolic-ref [-q\|--quiet] <name>`, exactly one name; two names (which set the ref), `-d`/`--delete`, `-m`, `--short`, `--` stay refused (`bridge/policy/exec.ts:571-577`) |
| `git rev-list --left-right --count HEAD...@{upstream}` | new (ahead/behind) | **E4 widened:** `rev-list --left-right --count <range>`, exactly one operand that is not an option (`exec.ts:578-591`); the unpushed form is unchanged |
| `git --no-optional-locks -c core.fsmonitor=false status --porcelain=v2 --branch` | removed | still allowed (E4) |

Both new forms only read refs. They run under E4's existing rules: the `herdr-shipped` profile's `exec.rows` (unchanged),
`cwd` under the read roots, the denied-option check, `on` ≠ null refused, the cleared env with
`GIT_TERMINAL_PROMPT=0` and `GIT_OPTIONAL_LOCKS=0`. `machine-add`'s new `sh -c` literal stays E16 (refused). No new
`hc`, `net`, `readTextFile` or `shared` shape; the new `run()` name is `app.settings` (classified); the new `herdr`/`cx`
uses (`layout()`, `closeOverlay`, `cx.write_to_clipboard`) are existing calls; the new `gpui-base` export is
`ScrollHandle`.

**E14 literal unchanged.** `defaults/mods/files/main.js` is git blob `fc3c7582c31371b675966b41aa69ebde0a07cc92` at
`v0.1.13`, `v0.1.14` and `v0.1.15` (GitHub contents API, fetched 2026-11-11), the same as the installed 0.1.15
`mods/files/main.js` and, until the v0.1.20 sync, `fixtures/generic-home/mods/files/main.js`. The listing literal is
sha256 `a3163594cfb779a6a5beefd7c0aeb4a6838b8fce63061c24c245bbb6513d4231`; `HERDR_SH_LITERALS` pins it for `0.1.15`.

**`gpui-kit.d.ts`** (same gpui-shell 0.7.1 header): adds `ScrollHandle` (`ScrollHandle.new()`, `scroll_to_item(index)`,
`release()`), and `track_scroll` takes a `VirtualListScrollHandle` or a `ScrollHandle`.

**Commands unchanged.** `fixtures/contract/0.1.15/herdr-app-commands.json` is byte-identical to 0.1.14's: 71 names, 0
unclassified.

**Observed on the installed 0.1.15 home** (2026-11-11, `compatDoctorLines`, read only):

```text
Herdr 0.1.15: tested (herdr-relay was tested with Herdr 0.1.14, 0.1.15)
no drift from Herdr 0.1.15's pinned contract
commands: 71 listed by herdr-app commands, 0 unclassified (refused on devices)
```

No device banner. A 0.1.14 home is compared with 0.1.14's own pins and stays "tested" too.

## 8. Herdr 0.1.15 → 0.1.16

Source: GitHub compare `herdrdev/herdr-app` `v0.1.15...v0.1.16` (77 commits, 79 files, **16 under `defaults/`**)
**[W]** https://github.com/herdrdev/herdr-app/compare/v0.1.15...v0.1.16, fetched 2026-11-17. Pinned with
`deno task contract:update --tag v0.1.16 --from ~/.config/herdr-app` against the installed Herdr 0.1.16 (herdr-core
0.1.21); `fixtures/generic-home` became the `v0.1.16` set (commit `034f8b85f7e6bb71f8ff55cb4a80c548b2578c0f`). The
capture finished but the sync step it starts did not return; `tools/fixtures/sync.ts --tag v0.1.16` run on its own
assembled the 515 files, then `contract:update --tag v0.1.16 --no-sync` wrote the pins and `--check` exits 0.

**What broke before the pins (observed, bridge log of 2026-11-17):** every mirror POST was answered 400
(`/panes/N/scroll: unexpected property "scroll"`, `/focused/selection: unexpected property "selection"`), so the
mirror stayed on its cached 0.1.15 snapshot, and a mod importing a new `herdr` export failed to load
(`The requested module 'herdr' does not provide an export named 'checking'`).

| File under `defaults/` | +/− | Relevance to herdr-relay |
|---|---|---|
| `herdr.d.ts` | +70 −11 | `checking()`, `setWindowTitle()`, `setBadge()`; `PaneInfo.scroll`; `selection` on `terminals()` and `focused()`; `watchFolder` returns a `FolderWatch` with `cancel()`; `space.new`/`tab.new` `focus`, `tab.move` `by` (structural: refused on devices as before); the four selection commands; layout `terminal_line_height`, `terminal_cell_width`, `terminal_scroll_speed`. Host and bridge side: [PROTOCOL.md](PROTOCOL.md) "Herdr 0.1.16 additions" |
| `AGENTS.md`, `frame/settings/main.js` | +126 −20, +62 −14 | not pinned surfaces |
| `mods/agents/main.js` | +9 −4 | title cleaning, guarded `localStorage` parsing; no `herdr` call change |
| `mods/machine-add/main.js` | +23 −3 | a "stops when you disconnect" card with Copy; polls `hc machine ls --json` (E6) also after a machine was added; host-only overlay as before |
| `mods/spaces/main.js` | +96 −29 | the same four git forms (E4), at most 6 places at once (`both()`); keeps each `watchFolder(repo)` and calls `cancel()` on repos no longer shown (needs the `FolderWatch` above, else a `TypeError`); `ScrollHandle` reveals the active space; a ⚠ on a machine whose agents stop at logout opens the host-only `machine-add` overlay |
| `mods/tabs/main.js` | +46 −4 | labels follow the agent's live title; the wheel switches one tab per notch or per 60 px of a swipe (`run("tab.prev"/"tab.next")`, session class) |
| `mods/win98/dialog.js`, `taskbar.js` | +5 −1, +1 −1 | the clock shows a UTC offset; the taskbar's `sh -c` probes `agent` instead of `cursor-agent` (E16, refused as before) |
| `mods/worktree/main.js` | +23 −6 | reads `<appHome>/settings.json` for `worktrees.directory` when the dialog opens: **the `herdr-shipped-worktree` profile may read exactly that file** (nothing else in the app home; it holds the look settings the mirror already sends devices); Unicode branch slugs; git forms unchanged, `worktree add/remove` refused as before |
| `programs.json` | +3 −1 | Cursor runs `agent` and also matches `agent`; new `goose`; `omp` (oh-my-pi). Copied to `packages/bridge/src/herdr/programs.json` |
| `keys.macos.json` | +2 | `cmd-m` `window.minimize`, `cmd-a` `terminal.select_all` (both `mac-window`) |
| `icons/` | goose.svg, omp.svg, LICENSE-oh-my-pi.txt | [THIRD_PARTY_NOTICES](../THIRD_PARTY_NOTICES) §4 |

**Commands.** `fixtures/contract/0.1.16/herdr-app-commands.json` lists 75 names: 0.1.15's 71 and `terminal.select`,
`terminal.adjust_selection`, `terminal.clear_selection`, `terminal.select_all`. They change the selection of the Mac
window's terminal view, so they are `mac-window` like `terminal.copy` (`bridge/policy/commands.json`): refused on
devices with "Acts on the Herdr window on the Mac — not available remotely". 0 unclassified.

**E14 literal unchanged.** `defaults/mods/files/main.js` is still git blob `fc3c7582c31371b675966b41aa69ebde0a07cc92` at
`v0.1.16` (GitHub contents API, fetched 2026-11-17); `HERDR_SH_LITERALS` pins the same listing literal for `0.1.16`.

**`gpui-kit.d.ts`** (same gpui-shell 0.7.1 header): `PinchEvent` and `on_pinch`, `drag_paths`, and `selected_range`,
`set_selected_range`, `replace`, `focus` on the text states. Pinches and path drags are not delivered to devices (the
converter drops them with a diagnostic); the text states keep their selection in the mod host. The top-level
`<appHome>/gpui-kit.d.ts` no longer embeds `declare module "herdr"`; the per-mod copies, which are pinned, still do.

**Observed on the installed 0.1.16 home** (2026-11-17, `observeCompat` + `compatSummary`, read only):

```text
Herdr 0.1.16: tested (herdr-relay was tested with Herdr 0.1.14, 0.1.15, 0.1.16)
no drift from Herdr 0.1.16's pinned contract
commands: 75 listed by herdr-app commands, 0 unclassified (refused on devices)
```

## 9. Herdr 0.1.16 → 0.1.20

Source: the GitHub git trees of `herdrdev/herdr-app` at `v0.1.16` and `v0.1.20` and the compare `v0.1.16...v0.1.20`
(289 commits) **[W]**, https://github.com/herdrdev/herdr-app/compare/v0.1.16...v0.1.20, fetched 2026-12-04. The +/−
counts are the compare's; for the files `fixtures/generic-home` holds they equal the fixture diff. Pinned with
`deno task contract:update --tag v0.1.20 --from ~/.config/herdr-app` against the installed Herdr 0.1.20 (herdr-core
0.1.23); `fixtures/generic-home` is now the `v0.1.20` set (commit `4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e`, 532
files). The first run stopped in the sync step with `Unexpected shipped mods`: the sync held a fixed list of the 21
shipped mods, and `sheet-pane`, `sheet-side` and `sheet-tabs` first ship in `v0.1.19` (`v0.1.17` and `v0.1.18` ship
the 21). The sync now expects them from 0.1.19 on and deletes fixture files that left upstream; before, the deleted
`frame/settings/check.svg` made `sync.ts --check` fail (§5). 0.1.17, 0.1.18 and 0.1.19 are not pinned and have no
`HERDR_SH_LITERALS` entry: their generated `gpui-kit.d.ts` can no longer be captured, so they stay "not tested" (§1).

**What broke before this work.** Observed on the installed 0.1.20 home (2026-12-04, bridge log and
`herdr-relay doctor`, read only):

```text
Herdr 0.1.20: not tested (herdr-relay was tested with Herdr 0.1.14, 0.1.15, 0.1.16)
drift (herdr.d.ts): herdr.d.ts differs from Herdr 0.1.16's
drift (gpui-kit.d.ts): mods/tabs/gpui-kit.d.ts differs from Herdr 0.1.16's
drift (installed.json): shipped files differ from Herdr 0.1.16's: changed agents, changes, files, help, layout:main, layout:terminals and 11 more; new sheet-pane, sheet-side, sheet-tabs
drift (commands): herdr-app commands differs from Herdr 0.1.16's: new agent.select, app.restart, pane.rename, pane.resize, terminal.send_key
drift (commands): 5 commands herdr-relay does not classify, refused on devices: agent.select, app.restart, pane.rename, pane.resize, terminal.send_key
commands: 80 listed by herdr-app commands, 5 unclassified (refused on devices)
```

What that meant on devices with Herdr 0.1.19 and 0.1.20 (the load error reproduced in the mod host's import map; the
rest read from the code and the shipped mods):

- A mod importing `layoutOptions` (or `terminalRows`) failed to load:
  `The requested module 'herdr' does not provide an export named 'layoutOptions'`. The shipped `main` layout's
  `sheet-side` (four blocks) and `sheet-tabs` import it, so devices got no sidebar and no tab bar.
- `sheet-pane`, `sheet-side` and `sheet-tabs` had no profile: `exec` and `hc` were off for them.
- The five new commands were refused as unclassified, and the `files` listing was refused on 0.1.20, which had no
  `HERDR_SH_LITERALS` entry.
- With a fresh mirror and an unfocused Mac window, `window().active` was `false` on devices; since Herdr 0.1.18
  `files` and `changes` skip their git scans then.
- Without a mirror, `settings().font_size` was absent unless `settings.json` or the layout root set it; since Herdr
  0.1.17 `files` and `changes` size their text from it (`text_size(undefined)`, a NaN `min_w`).
- The new `main` layout has empty spacer rows (`sheet-right-margin`, `work-bottom`, `sheet-left-margin`); the device
  app's shell button landed in the first of them, an 8 px strip.

| File under `defaults/` | +/− | Relevance to herdr-relay |
|---|---|---|
| `herdr.d.ts` | +95 −15 | `layoutOptions()` and `terminalRows()`; `pickFiles()` (0.1.18, already importable); `AgentInfo.since` and `pane_name`, `PaneInfo.name` and `program_background`, `window().visible` and a `null` window; layout docs for the root `options`, `link_handlers` and the tab block's `content.pane.corners`; commands `agent.select {index}`, `pane.rename`, `pane.resize`, `terminal.send_key`, and `to` on `terminal.select`; types `LinkClick`, `HandleLink`. Host and bridge side: [PROTOCOL.md](PROTOCOL.md) "Herdr 0.1.20 additions" |
| `AGENTS.md` | +421 −73 | documents layout options, whose values `settings.json` keeps under `layouts.<layout>.<key>`; not a pinned surface |
| `frame/palette/main.js`, `frame/settings/main.js`, `frame/welcome/main.js`, `frame/whatsnew/main.js`, `frame/whatsnew/release-notes.js` | +175 −23, +453 −226, +50 −4, +4 −2, +1 −1 | Herdr's own frame; not shipped mods, not pinned. `frame/settings/check.svg` is deleted upstream, and the sync deletes the fixture's copy (§5) |
| `layouts/main.json` | +333 −75 | rewritten (below). Every `installed.json` layout entry gains a `json_ordered` hash beside `json`, so the pins of `terminals` and `win98` change although their content does not |
| `mods/sheet-pane/` | new: `main.js`, `mod.json` (+95) | the pane header of the new `main`; reads `panes()[].program_background` (`fixtures/generic-home/mods/sheet-pane/main.js:59`) |
| `mods/sheet-side/` | new: `agents.js`, `main.js`, `menus.js`, `sidebar.js`, `spaces.js`, `mod.json` (+1385) | the sidebar, one block per `props.part` (`top`, `spaces`, `agents`, `foot`); imports `layoutOptions` (`agents.js:3`, `sidebar.js:1`, `spaces.js:8`); the exec and hc shapes below; `setShared("space.colors", …)` (`menus.js:135`); `run("space.move")` (structural) |
| `mods/sheet-tabs/` | new: `main.js`, `sidebar.js`, `mod.json`, `foot-left.svg`, `foot-right.svg`, `preview.svg` (+353) | the tab bar; imports `layoutOptions` (`sidebar.js:1`); reads `program_background` (`main.js:200`); `run("tab.move")` (structural); `window.minimize`, `window.maximize`, `window.close` (`mac-window`) |
| `mods/changes/main.js` | +174 −50 | runs the status form 0.1.16 `files` already ran (`changes/main.js:26`, E4); skips its git scans while `window()?.active === false` unless forced or visiting (`:19,23,108`); sizes its text from `settings().font_size` |
| `mods/files/main.js` | +139 −28 | the same `active` checks (`files/main.js:20,24,95`) and `font_size` read; the listing literal moves to `:73` and is unchanged (below) |
| `mods/menu/main.js` | +53 −5 | the pane menu's Rename runs `pane.rename` (`menu/main.js:41`; structural, refused on devices) |
| `mods/worktree/main.js` | +45 −16 | Remove worktree checks the checkout for a lock with `git -c core.quotePath=false worktree list --porcelain` (`worktree/main.js:251`), a read E4 now allows (below); then it runs `space.close` and waits up to 10 s for the space's terminals before `git worktree remove` (`:258-270`) |
| `mods/agents`, `help`, `new-menu`, `pane`, `peek`, `picker`, `spaces`, `toast`, `workspace-status` (`main.js` each) | +14 −6, +52 −3, +51 −15, +1 −1, +34 −8, +9 −1, +24 −3, +7 −3, +50 −6 | no new `exec` or `hc` argument array |
| `mods/workspace-chrome/` | `panel-right.svg` +12 −1, `panel-bottom.svg` new | icons; `installed.json` hashes change |

Unchanged: `programs.json` (equal to `packages/bridge/src/herdr/programs.json` apart from its `$comment`), `keys.json`
(`fixtures/contract/0.1.20/keys.json` equals 0.1.16's), `keys.macos.json`, themes, icons, and the shipped mods
`confirm`, `machine-add`, `prompt`, `tabs`, `terminals-bar`, `terminals-pane`, `win98`.

**The new `main` layout.** The root declares `options` (`pane_gaps`, `sidebar_button`, `space_marks`, `helpers`, all
of kind `choice`; `pane_gaps` has a `set` that patches the nodes `sheet`, `main` and `panel`), `titlebar: "none"` and
`traffic_lights`. It shows four `sheet-side` blocks, one `sheet-tabs` block, a tab block whose pane header is the
`sheet-pane` mod (32 px, `program_background: true`) with `veil`, `focus_lone` and `gap`, a hidden `panel` column with
a stack of `files` and `changes` (`props: {bare: true}`), empty spacer rows (`sheet-left-margin`, hidden;
`sheet-right-margin`; `work-bottom`) and nodes with `corners`. Recomposed for devices
(`packages/protocol/test/recompose/main_0120_test.ts`): on a phone the home screen is `work`, the drawer `sidebar`, and
`/panel` an unmounted push route to a group of `files` and `changes`; on tablet-portrait `/panel` opens as a sheet;
the block views are `sheet-side:sidebar-top`, `sheet-side:spaces`, `sheet-side:agents`, `sheet-side:sidebar-footer` and
`sheet-tabs:tabs`; the pane header is `sheet-pane`, 32 px, on top. The recorded trees are under
`fixtures/trees/generic/main/`. The device app's shell button now goes to the first row bar with content
(`packages/web/src/app/nav.ts:67-68`), so an empty spacer no longer takes it.

**What herdr-relay does about the rest.**

- `herdr` in the mod host exports `layoutOptions()`, read from the bridge's new `HostState.layoutOptions`, and
  `terminalRows()`, which returns `null` (`packages/modhost/src/shims/herdr.js:52,55`). The bridge computes the option
  values from the shown layout and the raw `settings.json` (`bridge/herdr/look.ts:240-285`,
  `bridge/herdr/source.ts:739`); [PROTOCOL.md](PROTOCOL.md) "Herdr 0.1.20 additions" has the rules.
- The agents the bridge builds carry `since` = the core's `status_ms`, which `hc schema` describes as "When that word
  last changed, ms since the epoch; null if it never said." (`bridge/herdr/model.ts:476`). Terminal panes carry
  `program_background: null` (`model.ts:410-411`).
- `window().active` is `true` in a relayed copy, as `visible` is (`bridge/herdr/source.ts:741-743`).
- Without a mirror, `settings().font_size` is the layout root's `font_size` when it is a number, else `settings.json`'s
  when it is a number, else 14 (`bridge/herdr/look.ts:232-236`), as Herdr's `Settings::default` takes the layout's,
  else the person's, else 14 (upstream `src/settings.rs:568` at `v0.1.20` **[W]**). When neither sets a number, a
  device without a mirror therefore draws terminals at 14 px instead of the client's own 13 px fallback.
- `sheet-pane`, `sheet-side` and `sheet-tabs` join the `herdr-shipped` profile (22 folders), whose `exec.rows` gain
  E17 (`packages/bridge/profiles/herdr-shipped.json`).

**New call shapes.** `sheet-side` runs the four git forms 0.1.16 `spaces` runs (E4, each with `{cwd, on}`,
`sheet-side/spaces.js:301-302,315-316`, `menus.js:78-79`), `hc machine ls --json` (E6, `spaces.js:102`) and the
`hc machine rm|add … --json` requests 0.1.16 `spaces` makes (`spaces.js:249,259`; E7, refused with the
toast "Machine changes — use the Herdr window"), and watches repos with `watchFolder`. Of the changed mods, only
`worktree` adds an `exec` argument array (below); `changes` now runs a status form E4 already allows. Two shapes are
new:

| Call | Where | Decision |
|---|---|---|
| `hc label <address> herdr.pinned=1`, `hc label <address> herdr.pinned=` | `sheet-side/agents.js:147`: pin or unpin an agent | **new row E17**: allowed in exactly these two forms for a connected `act` device when `<address>` is a terminal the core lists, spawned as E6 and E7 are (`hc`, cleared env `{HOME, PATH}`); refused for a `read` device (toast "read-only device") and for a call from no device; every other `hc label` form is refused (`bridge/policy/exec.table.ts:157-164`, `bridge/policy/exec.ts:322-338`; [POLICY.md](POLICY.md) §2.3). Only `herdr-shipped` enables E17 |
| `git -c core.quotePath=false worktree list --porcelain` | `worktree/main.js:251`: the lock check of Remove worktree | **E4, widened by exactly this `-c` value**: a read; `core.quotePath=false` only changes how git prints paths. Every other `-c` value stays refused (`git -c is limited to core.fsmonitor=false, core.quotePath=false, diff.autoRefreshIndex=false`; `bridge/policy/exec.table.ts:271-276`, `bridge/policy/exec.ts:527-529`; [POLICY.md](POLICY.md) §2.3) |

A device with `act` scope can already pin through the `terminal.pin` pass-through (E9). `hc label --help` (hc 0.1.23)
says "Set labels (key=value; key= removes)": `herdr.pinned=` removes the label, so the bridge's `pinned` (a
`herdr.pin…` label is present, `bridge/herdr/model.ts:481`) stays as it was.

E17 decides by the origin of the call, and `sheet-side` writes one pin per agent at a time from a task that keeps the
origin of the click that started it (`sheet-side/agents.js:125-160`), so pinning reaches the accepted S19 residual
([SECURITY.md](SECURITY.md) §4): while an `act` device's pin write for an agent is in flight, a `read` device's pin
click on the same agent is written with the `act` device's origin, and an `act` device's click that lands during a
`read` device's refused write is refused. This holds only for the same agent, only while its `hc label` is in flight,
only for the `herdr.pinned` label and only with both devices connected.

**Remove worktree from a device with Herdr 0.1.20 [I]:** read from the code and
`fixtures/generic-home/mods/worktree/main.js`, not observed. After its checks the dialog runs `space.close` (`:261`),
which is structural: refused with the toast "Structural change — use the Herdr window". It then waits up to 10 s for
the space's terminals to stop (`:258-268`). They keep running, so a space with live terminals ends there with "The
space's terminals haven't stopped yet. Press Enter to check again." (`:266`); otherwise `git worktree remove` (`:270`)
is refused with the toast "Worktree changes — use the Herdr window". A device still cannot remove a worktree.

**Commands.** `fixtures/contract/0.1.20/herdr-app-commands.json` lists 80 names: 0.1.16's 75 and five new ones. Each
has a class in `bridge/policy/commands.json`; 0 unclassified.

| Command | Class | On a device |
|---|---|---|
| `agent.select {index}` | `session` | shows the agent at `index` (1 = first) in the order `agent.next`/`agent.prev` use (the mods' `setAgentOrder` list, then model order), without wrapping; `0`, a fraction, a position past the end or no index is refused with `no such agent` (`bridge/session/focus.ts:211-217`). `read` devices may use it; on a phone it shows the pane group's route |
| `pane.rename`, `pane.resize` | `structural` (`structure`, as `tab.rename` and `pane.swap`) | refused: "Structural change — use the Herdr window" |
| `terminal.send_key` | `structural` (`mac-window`, as `terminal.paste`) | refused: "Acts on the Herdr window on the Mac — not available remotely". A mod could type into a shell and so get around the exec policy |
| `app.restart` | `structural` (`mac-app`, as `app.quit`) | refused: "Quits or updates Herdr on the Mac — use the Herdr window" |

`terminal.select` gained a `to` argument and stays `mac-window`. The bundled `packages/bridge/src/herdr/commands.json`
is regenerated from the 0.1.20 capture.

**E14 literal unchanged.** `defaults/mods/files/main.js` changed, but its listing literal (`const script = '…'`,
`fixtures/generic-home/mods/files/main.js:73`, run at `:75`) is byte-identical to 0.1.16's: sha256
`a3163594cfb779a6a5beefd7c0aeb4a6838b8fce63061c24c245bbb6513d4231`. `HERDR_SH_LITERALS` pins it for `0.1.20`
(`bridge/policy/exec.table.ts:213-218`).

**`gpui-kit.d.ts`** (same gpui-shell 0.7.1 header):

- Handled: `on_window_mouse_move` and `on_window_mouse_up` (Herdr 0.1.18) are known handlers that devices do not
  report. `BEHAVIOURAL_METHODS` has 107 names (3,146 generated + 59 arg + 107 behavioural = 3,312), and the converter
  drops both with the diagnostic `a gpui-kit event devices do not report`, as it does `on_pinch`
  (`packages/protocol/src/tree.ts:647-649`). The shipped `sheet-tabs` and `sheet-side` use `on_window_mouse_move` only
  to cancel a tab or space drag whose release the Mac window missed (`sheet-tabs/main.js:258`,
  `sheet-side/main.js:113`); such drags end in `tab.move` or `space.move`, which devices are refused. The bridge logs
  the drop once per view (`<copy>: 1 recorded call(s) dropped (…)`, `bridge/views/manager.ts:1042-1049`).
- Not handled, and no shipped mod calls them: `on_selection_change` (`TextViewSelection`), `highlight_range`,
  `raw_html`, `offset()`, `content_size()` and `viewport_size()` on `ScrollHandle` and `VirtualListScrollHandle`
  (`ScrollPosition`), `blur()`, `set_tab_size`, `set_soft_wrap`, the editor options `tab_size` and `hard_tabs`, and the
  mouse buttons `"back"` and `"forward"`. A mod that calls one of these methods gets a diagnostic or an `unknown-api`
  note. `pressed_button` on mouse-move events is read only inside the `on_window_mouse_move` handlers above.

**Known differences on devices** (not implemented):

- `corners`, `veil`, `focus_lone`, the pane `gap` and `divider` look keys are not drawn.
- A header's `program_background: true` is not painted: `panes()[].program_background` is `null`, so `sheet-pane` and
  `sheet-tabs` draw themed headers.
- Option `set` patches (Pane gaps) are not applied to the tree devices get; `layoutOptions()` reports the values.
- The spacer rows show as empty 8 px strips.
- `window().platform === "macos"` keeps room for the traffic lights.
- Tablet-portrait draws the sidebar as the 44 px rail while `sheet-side` lays out for 268 px, as the 0.1.16 `main` did.
- Link handler mods (`link.js`, `link_handlers`) and command-palette entries do not run on devices.
- `terminalRows()` is `null`.

**Observed on the installed 0.1.20 home** (2026-12-04, `herdr-relay doctor`, read only):

```text
Herdr 0.1.20: tested (herdr-relay was tested with Herdr 0.1.14, 0.1.15, 0.1.16, 0.1.20)
no drift from Herdr 0.1.20's pinned contract
commands: 80 listed by herdr-app commands, 0 unclassified (refused on devices)
```

No device banner. 0.1.14, 0.1.15 and 0.1.16 homes are still compared with their own pins.
