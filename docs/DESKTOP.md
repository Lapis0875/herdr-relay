# herdr-relay — desktop path

Using Herdr natively on another computer (a PC) with the Mac added as a machine, and copying the user's own layouts and
mods there with `tools/sync-config`. Evidence legend: **[V]** read on this Mac · **[B]** given as a requirement ·
**[I]** inference.

**D9:** herdr-relay ships `tools/sync-config` for this path and nothing else: the desktop path is Herdr configuration,
and sync-config never writes the Mac's app home.

---

## 1. Desktop path: native Herdr on another PC + `hc machine add` + config sync

Facts **[V]**: Herdr keeps spaces/tabs/splits per machine in that machine's core `herdr-app` document; adding the Mac as a machine shows its spaces with a `<machine>/` id prefix (AGENTS.md "The model"). `hc machine add` is over SSH **[B]**, so macOS Remote Login must be on (System Settings → General → Sharing → Remote Login), ideally restricted to the Tailscale interface (`tailscale ip`) and key-only auth.

What must sync Mac → PC (one-way, Mac is source of truth; a `herdr-relay sync-config` script over the same SSH/rsync):

| Item | Sync? | Why / conflict |
|---|---|---|
| the user's layouts: `layouts/<L>.json` + its preview | yes | the layout itself |
| the user's mods those layouts reference, with the other folders of their policy profile (a generated mod's source) | yes | personal mods; exclude `gpui-kit.d.ts`, `jsconfig.json` (app-written) |
| `mods/workspace-chrome, tabs, files, changes` | **no** | shipped mods, replaced on every start; require the **same Herdr version** on the PC or behaviour drifts |
| `keys.json` section `layout:<L>` | yes (merge section only) | PC's own global keys must survive |
| `themes/*.json`, `programs.json`, `my-icons/` | yes | look + agent menu |
| `settings.json` | partial | its `font` must be installed on the PC; `zoom` is per screen |
| `shared.json`, `view.json`, `layouts/.state/*.json`, `window.json`, `seen.json` | **no** | "this screen only" state; syncing would fight the app's writes |
| `cockpit.json`, `~/.cache/cockpit/**`, `~/.config/cockpit/config.json` | **no** — install cockpit on the PC | hub is a 127.0.0.1 process with Mac paths; copying `cockpit.json` makes hub.js exec a non-existent binary |
| `data/**` | no | machine-specific caches |

What breaks for Mac spaces viewed from the PC:
- **A mod that runs its own script** (a declared script, like `tools/scan.mjs` of the `workbench` example in [PROFILES.md](PROFILES.md) §10) **[I]**: `exec("node", [script…])` runs on the PC and reads the PC's files → empty or wrong results for Mac spaces. The fix is in the mod: pass `{ on: space.machine }` to `exec` and `readTextFile`, resolve the script's path on the Mac, and have `node` there. A generated mod is fixed in its source and regenerated, never edited.
- **Cockpit apps** (inbox/meetings/mail/monitor/routines/runbook/show/review) **[V]**: a PC hub fetches its own data (GitHub/Linear/calendar tokens must be configured on the PC); `act` calls with `mac/t7` addresses target the PC's hub, which does not know Mac terminals → degraded.
- **code pane** (`code.js:37` exec of `~/.local/bin/herdr-app do pane.split`) **[V]** works on the PC (its own window), but file reads are PC-local; needs `on:`.
- **`files`/`changes` shipped mods** **[V]**: use `exec(..., {on})`? They import `exec, readTextFile, watchFolder` — `watchFolder` is "here only" (herdr.d.ts) → remote spaces fall back to timers; acceptable.
- Simultaneous structural edits: "newest accepted document wins (no merging)" **[V]** — no merge logic needed, but expect lost updates under concurrent drags.

Conclusion: the desktop path is a configuration task plus `on:` fixes in mods that run scripts or read files, not a
product. herdr-relay ships the sync script ([sync-config](#sync-config)) and treats the path as secondary to the remote
client.

---

## sync-config

`tools/sync-config/mod.ts` plans the Mac → PC copy of §1 for any app home: the user's own layouts and what they need,
never what Herdr ships. It reads the source app home and never writes it, and writes nothing without `--apply`. With
`--apply` it copies into a local folder, or, for `[user@]host:path`, sends the files with rsync over SSH and merges
the PC's `keys.json` ([Remote targets](#remote-targets)); rsync is the only program it runs.

```sh
# Dry run (default): prints the plan, the rsync filter and, for a remote target, the exact rsync lines --apply runs.
deno task sync-config --target me@pc:.config/herdr-app

# Same, from another app home or with review-by-hand files opted in.
deno task sync-config --source /path/to/appHome --target me@pc:.config/herdr-app --include programs.json

# Apply to the PC over SSH (Remote Login on the PC, key auth; the Mac's ssh config applies).
deno task sync-config --target me@pc:.config/herdr-app --apply

# Apply into a local folder: a mounted PC app home, or a staging folder.
deno run --allow-read --allow-env=HOME,HERDR_APP_HOME --allow-write=/path/to/pc-home \
  tools/sync-config/mod.ts --target /path/to/pc-home --apply
```

- `--source`: default `$HERDR_APP_HOME`, else `~/.config/herdr-app` (as the bridge resolves it).
- `--profiles <dir>`: the user policy profiles whose `folders` count for item 2 below, besides the built-in ones;
  default `~/.herdr/herdr-relay/profiles` (the bridge's own). They load as the bridge loads them
  ([PROFILES.md](PROFILES.md) §3): a file that is not a 0600 regular file of the folder's owner, is over 256 KiB or
  does not validate, or whose id is taken, is ignored. Each loader line is printed on stderr as
  `sync-config: profiles: <line>`. A missing folder means no user profiles.
- `--target`: a local folder, or `[user@]host:path` (rsync's rule: a `:` before any `/` is remote). The remote path
  must name the PC's app home (relative paths start at the PC user's home); `host:` alone is refused (it would mean
  the PC's home, not the app home). A remote target keeps to letters, digits and `. _ / ~ @ + -` (`:` only after the
  host, `@` only after the user): see [Remote targets](#remote-targets).
- `--apply`, local target: the folder is created when missing; everything is checked before the first write; files
  keep their modification time; nothing is deleted. Refused when the target is the source or overlaps it, and when a
  path under the target is a symbolic link.
- `--apply`, remote target: see [Remote targets](#remote-targets). Needs `--allow-run=rsync` and write access to the
  system temporary folder (`--allow-write=$TMPDIR`; on Linux without `TMPDIR`, `/tmp`).
- `--rsh <command>`: the remote shell rsync uses (its `-e`), for example `"ssh -p 2222"`; default `$RSYNC_RSH`, else
  `ssh`. Remote targets only.
- `--include <path>`: copy one file from the review list too (anything else is a usage error, exit 2).
- Exit codes: 0 done, 1 error (`sync-config: …` on stderr, nothing more written), 2 usage.

### What sync-config copies

Decided on 2026-11-10, generalising the §1 table so it holds for any setup:

1. **User layouts:** every `layouts/<L>.json` that Herdr does not ship, plus the preview its root names
   (`"preview": "layouts/<L>.svg"` or `.png`). Shipped means named in the pinned contract
   (`packages/bridge/src/compat/pins.json`, every tested version's `installed.json` keys `<mod>` and `layout:<L>`) or
   in the source's own `installed.json`; there is no hard-coded list.
2. **The mods those layouts reference** (any `mod`, a string `header`, `terminal_menu`; never inside a mod's
   `props`) that Herdr does not ship, with the other folders of the policy profile governing such a mod: the built-in
   profiles (`packages/bridge/profiles/*.json`) and the user profiles of `--profiles` (their `folders`: a generated
   mod brings its source). Every regular file under each folder, except `gpui-kit.d.ts` and `jsconfig.json` at any
   depth (Herdr writes them itself). **A user mod that no user layout references is not synced.**
3. **The themes those layouts name** (`theme`, or its `light`/`dark`), unless byte-identical to the shipped default.
4. **`keys.json` sections** `layout:<L>` and `mod:<M>` for the layouts and mods synced, when the source has them.
   They are merged, never copied: each replaces the target's section of that name whole; every other target section
   (the PC's `global`, `terminal`, …) stays, in its order; new sections are appended in sorted order. The target's file
   is rewritten (`JSON.stringify(…, null, 2)`, atomically) only when the merge changes it. A target without
   `keys.json` gets none: start Herdr there once, then run again (a file holding only these sections would replace
   Herdr's default keys **[I]**). Local and remote targets merge the same way.

Never synced: anything Herdr ships (its mods, layouts, `icons/`, `frame/`, typings), Herdr's bookkeeping and "this
screen only" files (`shared.json`, `view.json`, `layouts/.state/`, `window(s).json`, `seen.json`, `installed.json`,
`data/`), `cockpit.json`, and `settings.json` (its font must be installed on the PC and its zoom is per screen: set
them there by hand). Symbolic links and special files are never copied; inside a synced layout or mod they are listed
under `skipped`.

**Review by hand:** `themes/*.json` and `programs.json` that differ from the pinned shipped defaults
(`fixtures/generic-home/MANIFEST.json`, Herdr v0.1.20), and every file under `my-icons/`, are listed as
`--include <path>` lines and copied only when that flag is given. Files identical to the shipped defaults are not
mentioned.

The rsync filter selects exactly the planned files with `rsync -rtm` (no symbolic links or special files, empty
folders pruned); `keys.json` is never in it. Checked [V] with Homebrew rsync 3.5.1 and macOS's openrsync (2.6.9
compatible) into a scratch folder: both copied exactly what a local `--apply` copies.

### Worked example: the `workbench` layout

An app home holds the user layout `layouts/workbench.json` (preview `layouts/workbench.svg`). It references the user
mod `workbench-board` and Herdr's `workspace-chrome`, `tabs`, `files` and `changes`. `workbench-board` is generated
from the source mod `workbench`, and the user profile `~/.herdr/herdr-relay/profiles/workbench.json` (0600) names
both: `"folders": ["workbench", "workbench-board"]`. `keys.json` has a section `layout:workbench`. sync-config plans:

- copy `layouts/workbench.json` and `layouts/workbench.svg` (its preview);
- copy `mods/workbench-board/**` (the layout references it) and `mods/workbench/**` (the profile governing
  `workbench-board` names it too), without `gpui-kit.d.ts`/`jsconfig.json` anywhere;
- merge `keys.json` section `layout:workbench`;
- review by hand: `--include programs.json`, if it differs from Herdr's default.

`workspace-chrome`, `tabs`, `files` and `changes` are shipped and not synced. Sections of `keys.json` that belong to
layouts or mods the plan does not sync stay out. With `--profiles` pointing at a folder without that profile,
`mods/workbench/**` is not planned: a folder reached only through a profile needs the profile. Against
`fixtures/generic-home` (Herdr's defaults only) the plan is empty.

**Delta from the §1 table:** a mod's other folders (a generated mod's source) are reached through its policy profile,
not the layout; `themes/*.json`, `programs.json` and `my-icons/` are no longer copied wholesale (only themes a synced
layout names; the rest is the review list); `mod:<M>` sections of synced mods are merged too; `settings.json`
("partial") is not synced; the PC needs the same Herdr version as the Mac (0.1.14, 0.1.15, 0.1.16 and 0.1.20 are the
pinned ones).

### Remote targets

For `[user@]host:path`, `--apply` runs rsync, and only rsync, over the remote shell (`--rsh`, `$RSYNC_RSH` or
`ssh`), in this order; the dry run prints the same lines with `<temp>` for the local temporary folder:

```sh
# 1. Read the PC's keys.json, alone, into a fresh local temporary folder (only when there are sections to merge).
#    The filter makes an absent file no error: it is then neither merged nor created.
rsync -rt -e ssh --include=/keys.json '--exclude=*' me@pc:.config/herdr-app/ <temp>/
# 2. Send the planned files (the workbench example). No --delete; folder times on the PC are left alone.
rsync -rtm --omit-dir-times -e ssh --exclude=gpui-kit.d.ts --exclude=jsconfig.json --include=/layouts/ \
  --include=/layouts/workbench.json --include=/layouts/workbench.svg --include=/mods/ \
  '--include=/mods/workbench-board/***' '--include=/mods/workbench/***' '--exclude=*' \
  <appHome>/ me@pc:.config/herdr-app/
# 3. Send the merged keys.json back over the PC's (only when the merge changed it).
rsync -t --ignore-times -e ssh <temp>/keys.json me@pc:.config/herdr-app/keys.json
```

The merge happens on the Mac, between steps 1 and 2: a `keys.json` that is not a JSON object of sections stops the
run before anything is sent. A failed rsync stops the rest and the error says what was sent. The temporary folder is
removed. The PC's app home must exist (start Herdr there once). Nothing is ever deleted on the PC, so a file a mod
no longer has stays there until removed by hand. Between steps 1 and 3 a change to the PC's `keys.json` would be
overwritten **[I]**: don't edit keys on the PC while syncing.

**Only shell-safe remote paths.** rsync hands the remote path to the PC's shell inside a command line, and macOS's
openrsync cannot protect it (`--protect-args`). So a remote target's `[user@]host` and path, and every planned file
(it lands under that path), may contain only letters, digits and `. _ / ~ @ + -`; `:` only separates the host, `@`
the user. Anything else (a space, `;`, `$`, `` ` ``, quotes, a second `:`, …) is refused before anything runs, also in
a dry run, with exit 2 and a message naming the part: `--target me@pc:my dir: "my dir" has a space or shell
character; use a path without spaces or shell characters (letters, digits and . _ / ~ @ + -)`, or for a file
`mods/<M>/a b.js: a file with a space or shell character can't go to a remote target; … or sync to a local folder`.
Local targets are not affected. `~` stays allowed so `me@pc:~/.config/herdr-app` works.

Checked [V] on this Mac with a stand-in `--rsh` (a script that drops ssh's options and host and runs rsync's
`rsync --server` command locally, from a scratch "remote home"), against a copy of a real app home, with Homebrew
rsync 3.5.2 and with macOS's openrsync: the target received exactly the planned files, byte for byte, and kept its
own files; `keys.json` kept the PC's `global`/`terminal` and got the synced layout's section, with the same sha256 on
fresh targets and as a local `--apply`; a second run sent no keys (`already match`); a target without `keys.json` got
none; the stand-in saw only `rsync --server` commands; the source was unchanged. Not run against a real second
machine.
