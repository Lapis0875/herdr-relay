# Changelog

All notable changes to herdr-relay are listed here. The format follows
[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [0.1.0] - Unreleased

The first public version.

### Added

- The bridge: a Deno 2.9 process on the Mac that connects to the Herdr core, renders Herdr's layouts and unmodified
  mods, and serves them on `127.0.0.1`, published to the tailnet with `herdr-relay serve` (`tailscale serve`; Funnel
  refused).
- One unprivileged mod-host process per mod folder under a macOS Seatbelt profile; every `exec`, `hc`, file read,
  folder watch and network request is decided by the bridge with argument-level rules.
- Policy profiles: built-in profiles for Herdr's shipped mods (24 from Herdr 0.1.19 on), the cockpit mod and lazuli; a
  folder without a profile reads its own files and runs nothing ([docs/PROFILES.md](docs/PROFILES.md)). A profile
  declares the mod's own scripts: the subcommands a device may run and the reads, cache folder and program each may
  use, or a reason they are refused.
- Herdr's own copies of its shipped mods get the `herdr-shipped` profile without a profile entry: a folder no profile
  names gets it while `installed.json` lists it and its files are exactly the ones Herdr installed, so a mod a later
  Herdr ships runs with the rules already reviewed for Herdr's mods. An edited copy or a mod of the same name gets
  `default`, and a profile that names the folder still applies first ([docs/PROFILES.md](docs/PROFILES.md) §5).
- The device app (PWA) for phones and tablets: layouts recomposed per device class, terminals at the Mac's size, a
  stale view while offline, and Web Push when an agent finishes or needs you.
- Notifications you can check: "Send Test Notification" in the device panel sends one to that device and shows what
  the push service answered; the notifications switch says what is missing (Home Screen app, permission in Settings,
  service worker) and lists the service worker, permission and push service; the Mac logs every send.
- `HERDR_RELAY_PUSH_SUBJECT` (`mailto:` address or `https:` URL) sets the contact in Web Push tokens. Without it the
  bridge uses its Tailscale name, else the project page; Apple refuses a `localhost` contact with `403 BadJwtToken`
  ([docs/INSTALL.md](docs/INSTALL.md) §7).
- Device layout profiles: on tablets and desktops, drag the sidebar and panel edges (or use the keyboard) to resize them for that device only; the Mac's Herdr layout never changes. Kept per paired device, layout and device class, with "Reset layout for this device". Mods' `layout.resize` calls apply to the device that triggered them, and splits inside mods are draggable on touch screens.
- Pairing with one-time codes, per-device `read` / `act` scope, and revocation.
- The `herdr-relay` launcher (`start`, `serve`, `pair`, `devices`, `revoke`, `install-mod`, `doctor`) and a launchd
  agent template ([docs/INSTALL.md](docs/INSTALL.md)).
- A Homebrew formula with a `brew services` block, prepared in `packaging/homebrew/` and not published
  ([docs/INSTALL.md](docs/INSTALL.md) §10).
- Herdr 0.1.15 scroll handles: `ScrollHandle` and `VirtualListScrollHandle` requests (`scroll_to_item`,
  `scroll_to_bottom`) reveal the item on the device, so the 0.1.15 tab bar loads and keeps the active tab in view.
- Per-device focus reaches the mods: selecting a tab or pane on a device updates what the mods draw for that device
  (e.g. the tab bar's highlight) without moving the Mac's focus.
- Hardware keyboards on iPad: Ctrl+Space, Caps Lock and the Globe key switch the input language instead of reaching
  the terminal or mods; Korean input from Safari/WebKit is sent once per finished syllable.
- iPad Home Screen app: an opaque status bar, so iPadOS 26.1+ no longer blurs and blocks the top of the app (re-add
  the app to the Home Screen once).
- A "Keyboard diagnostics" switch in the device panel that lists key and input events (typed characters redacted) for
  bug reports.
- Terminals show the name, icon and tile Herdr shows (Deno, npm, Shell, …): the bridge resolves programs as Herdr
  does, from Herdr's built-in program table with the app home's `programs.json` on top.
- The `herdr-relay-mirror` mod, which reports the Mac window's exact theme, fonts and focus ([RECIPE.md](RECIPE.md)).
- Start with Herdr: after `herdr-relay autostart on`, the `herdr-relay-mirror` mod (now 0.2.0) starts the bridge when
  its POST finds none, in the herdr-core terminal `herdr-relay` with output in `~/Library/Logs/herdr-relay.log`, and
  retries 15 s to 300 s apart. Off by default: without `~/.herdr/herdr-relay/autostart.json` (removed by
  `herdr-relay autostart off`) the mod runs no program. The launcher may run `hc` for it
  ([docs/INSTALL.md](docs/INSTALL.md) §9).
- `herdr-relay start --lease`: the bridge stops itself (exit 0) once it has had no mirror POST for 45 s and there has
  been no Herdr for a minute; autostart starts it this way ([docs/PROTOCOL.md](docs/PROTOCOL.md) §4).
- `herdr-relay doctor` reports autostart (off, on, on but no bridge running, or a file that is invalid or names
  another launcher), and `install-mod` ends with `Start the bridge with Herdr: herdr-relay autostart on`.
- In a clone, `herdr-relay start` builds the device app before the bridge when it is missing or older than its sources,
  for example after a `git pull`: about a second, announced in one line. When the build fails, the cause and what to run
  are printed and the bridge starts with the app as it was. The build runs as a separate process with its own
  permissions and fetches missing npm packages from `registry.npmjs.org`. Release folders come with the app built and
  never build it ([docs/INSTALL.md](docs/INSTALL.md) §4, [docs/SECURITY.md](docs/SECURITY.md) §1.2).
- `herdr-relay doctor` has a `bundle` line: whether the device app is up to date, outdated, changed since it was built
  or not built at all ([docs/INSTALL.md](docs/INSTALL.md) §7).
- Herdr compatibility: contract pins for Herdr 0.1.14, 0.1.15, 0.1.16, 0.1.20 and 0.1.21, and drift detection in
  `herdr-relay doctor` and the bridge log ([docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)). For Herdr 0.1.15's
  spaces sidebar, the git rules also allow `git symbolic-ref [-q] <name>` and
  `git rev-list --left-right --count <range>`, in those read forms only.
- Herdr versions herdr-relay was not tested with keep working, with every check in place
  ([docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) §2): mods may import every name the running Herdr declares in
  `herdr.d.ts` and `gpui-kit.d.ts`, and a name the mod host does not implement fails only where it is used
  (`not supported remotely: <module>.<name>`); properties Herdr adds to `updates()` and `window()` reach the mods (at
  most 64 KiB each); new commands and new call shapes stay refused. `herdr-relay doctor` lists the names Herdr
  declares that the mod host does not implement and what is blocked on devices.
- Herdr 0.1.21 support ([docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) §10, [docs/PROTOCOL.md](docs/PROTOCOL.md)
  "Herdr 0.1.21 and version tolerance"): the `files` panel lists folders; the settings dot of the sidebar and of the
  workspace chrome shows on devices as on the Mac (with the mirror mod; `updates()` carries `available`,
  `downloading`, `error`, `mode`, `off_because` and `check_failed`); the tab bar no longer throws when tabs overflow,
  as scroll handles answer `offset()`, `content_size()` and `viewport_size()` (zeros: the mod host knows no device's
  scroll position), so its overflow chips do not show on devices; `app.download_update` is refused on devices
  ("Quits or updates Herdr on the Mac — use the Herdr window").
- Herdr 0.1.16 support ([docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) §8, [docs/PROTOCOL.md](docs/PROTOCOL.md)
  "Herdr 0.1.16 additions"): mods may import `checking()` (false in a relayed copy), `setWindowTitle()` and
  `setBadge()` (no effect: the Mac's own copy owns the title and the Dock badge); `watchFolder()` returns a
  cancellable `FolderWatch`, and a cancelled call releases its watch on the bridge (`watchFolder.cancel`); text inputs
  answer `selected_range()` and `set_selected_range()`; `panes()[].scroll` and `focused().selection` from the mirror
  are accepted, and the focus and terminals the bridge builds for a device carry `selection: null`. The four new
  `terminal.*` selection commands act on the Mac window and are refused on devices. Herdr 0.1.16's worktree dialog
  may read `<appHome>/settings.json` (its `worktrees.directory`), and nothing else new; a profile's exact-file root
  that does not exist now reads as `null`, as in Herdr, instead of being refused ([docs/POLICY.md](docs/POLICY.md) §2.1).
- The program table follows Herdr 0.1.16: Cursor runs `agent`, and `goose` and `omp` (oh-my-pi) are known programs.
- Mods may import every built-in module Herdr's runtime declares (`crypto`, `path`, `url`, `zlib`, `console`, `os`,
  `process`, `fs/promises`, `websocket`, `gpui-component`, `gpui-fps`, `gpui-shell`, besides the existing ones) and
  `herdr.pickFiles`. What a device cannot do fails only where it is called: `fs/promises` writes are refused with
  `not supported remotely: writes happen in the Herdr window` (writes happen only in the Herdr window's copies), and
  `process.exit`, `WebSocket.connect` and `pickFiles` reject with `not supported remotely: …`
  ([docs/PROTOCOL.md](docs/PROTOCOL.md) "Herdr 0.1.18 and newer releases").
- Herdr 0.1.20 support ([docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) §9, [docs/PROTOCOL.md](docs/PROTOCOL.md)
  "Herdr 0.1.20 additions"): mods may import `layoutOptions()` (the shown layout's option values, with the choices
  saved in `settings.json` applied; a change re-renders the mods) and `terminalRows()` (`null`: the bridge keeps no
  terminal rows). Agents carry `since`, and terminal panes `program_background: null`; the mirror's
  `panes()[].program_background` is accepted and not passed on. Herdr's new shipped mods `sheet-pane`, `sheet-side`
  and `sheet-tabs` (Herdr 0.1.19 on) join the `herdr-shipped` profile, and `sheet-side` may pin and unpin an agent
  with `hc label <terminal> herdr.pinned=1` or `herdr.pinned=` for a connected `act` device (new exec row E17; every
  other `hc label` form is refused). `agent.select` is a session command; `pane.rename`, `pane.resize`,
  `terminal.send_key` and `app.restart` are refused on devices. Herdr 0.1.20's `files` listing literal is pinned, and
  the git rules also allow `-c core.quotePath=false` (the worktree dialog's lock check).
  gpui-kit's `on_window_mouse_move` and `on_window_mouse_up` are dropped with a diagnostic, as devices report no
  window-wide mouse events. Herdr's new `main` layout is recomposed for every device class, and the shell button goes
  to the first row bar with content, not to an empty spacer row.
- The policy log names a refused `sh -c` call's literal by its sha256 (`literal`, 64 lowercase hex digits), also when
  `argv` cuts the literal short ([docs/PROTOCOL.md](docs/PROTOCOL.md)).
- Publishing files: Apache-2.0 [LICENSE](LICENSE), [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES),
  [SECURITY.md](SECURITY.md) with private vulnerability reporting, [CONTRIBUTING.md](CONTRIBUTING.md), README in
  English and Korean, and `deno task scrub:check`, which fails when a file about to be published holds a personal
  path, host name or secret.

### Changed

- **Breaking:** a policy profile's `scripts` value is now a declared-script spec instead of the name of a runner built
  into the bridge: `{"subcommands": [...], "maxArgs": n, "allow": {"read": [...], "write": [...], "run": ["ps"]}}`
  runs the script under `deno run` with exactly those permissions, and `{"refuse": "<reason>"}` refuses it with that
  reason. A user profile still in the old form no longer validates and is logged and ignored: rewrite its `scripts`
  ([docs/PROFILES.md](docs/PROFILES.md) §4.2).
- Declared scripts run under a macOS Seatbelt profile of their own, built from the declaration, besides their Deno
  permissions. The kernel checks every access by real path: a link inside an allowed folder reaches nothing the
  declaration does not cover, the app home is closed except the script's own mod folder (also under `~/**`), and the
  bridge's deny list and state stay closed, also at the real path a deny-listed folder links to (`~/.ssh` →
  `~/dotfiles/ssh`, resolved by a small child process of the bridge); such accesses fail with `EPERM`. `ps` runs
  outside the profile, as macOS starts no setuid program inside one. A bridge without its sandbox
  (`HERDR_RELAY_DEV=insecure-no-sandbox`) or unable to resolve the deny list's real paths refuses declared scripts, a
  declared read that resolves outside `~` or that the bridge itself may not read (`~/.ssh/**`) is refused, and profile
  path patterns reject control characters ([docs/SECURITY.md](docs/SECURITY.md) §1.3,
  [docs/PROFILES.md](docs/PROFILES.md) §4.2).
- A mod's file reads, folder watches, assets and exec folders never reach the bridge's credential and browser-data
  folders, also at the real path one links to: a space folder `~/dotfiles` holding `~/.ssh`'s target stays readable,
  but nothing in that target is (`path is on the bridge's deny list`), and a watch on it reports no change there. While
  those real paths are unknown, every read is refused, in `~` or not (`credential folders could not be resolved`)
  ([docs/POLICY.md](docs/POLICY.md) §2.1).
- `tools/sync-config` reads the user's policy profiles too (`--profiles`, default `~/.herdr/herdr-relay/profiles`)
  when it brings the other folders of a synced mod's profile ([docs/DESKTOP.md](docs/DESKTOP.md)).
- A text input's `replace(text)` in a mod replaces its selection (the caret at the end of the value until the mod
  sets one), as Herdr's gpui-kit documents, instead of the whole value.
- The mirror endpoint tolerates newer Herdr data: properties the protocol does not declare are removed and reported
  (`dropped` in the answer), except in `updates` and `window`, which keep them; a key that does not validate is ignored
  alone (`ignored`), and only an invalid envelope is answered 400 ([docs/PROTOCOL.md](docs/PROTOCOL.md) §4). Herdr
  0.1.18's `panes[].name` and `window.visible` are read.
- The Herdr version comes from a fresh mirror, else `herdr-app --version`; a stale or cached mirror no longer decides
  it, and the bridge compares again when Herdr rewrites `herdr.d.ts`, `gpui-kit.d.ts` or `installed.json`
  ([docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) §2). `herdr.writeTextFile` is refused with the same "writes happen in
  the Herdr window" text.
- `window().active` is `true` in a relayed copy, as `visible` is, whatever the Mac's window shows: since Herdr 0.1.18
  `files` and `changes` skip their git scans while it is `false`.
- Without a mirror, `settings().font_size` is the layout's number, else `settings.json`'s, else 14, Herdr's default,
  so a device without a mirror draws terminals at 14 px instead of its own 13 px when neither sets a number.
- The device banner shows only while something is blocked on devices: commands herdr-relay has not classified yet (in
  Herdr's `commands()` as the bridge serves it or in the last `herdr-app commands` list), or one of Herdr's own mods
  that did not load, made a call herdr-relay refuses or uses an API herdr-relay does not support yet, listed under the
  banner. An untested Herdr version or a
  contract difference alone no longer shows a banner; `herdr-relay doctor` and the bridge log report it
  ([docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) §4). A new bridge message, `compat`, carries what is blocked
  ([docs/PROTOCOL.md](docs/PROTOCOL.md)).
- Herdr's own `sh -c` listing literal is allowed by its hash alone, on every Herdr version, instead of only on the
  versions listed as shipping it: the `files` panel lists folders on Herdr 0.1.17 to 0.1.19 too, and on any later
  release that keeps the same script; a changed script is still refused ([docs/PROFILES.md](docs/PROFILES.md) §7).
- The device app applies a message from a newer bridge after dropping the properties it does not know, instead of
  dropping the whole message, so a page loaded before a bridge upgrade keeps updating; an unknown message type or a
  wrong type is still refused. Pages loaded from an earlier build need one reload ([docs/INSTALL.md](docs/INSTALL.md)
  §8).
- Until the mirror reports, Herdr's `commands()` (and the `keys.json` `name:value` shorthand) comes from the
  `herdr-app commands` list the bridge captures at start, not from the list bundled with the bridge.
- A `herdr-app commands` list with entries herdr-relay cannot read is not served as `commands()`; the bridge serves the
  mirror mod's last list or the bundled one instead and logs why once.
- A mod's `run` of a command no class covers is also recorded in the policy log (rule `run.unknown`).
- `deno task contract:update` checks Herdr's listing literal by hash and reports a shipped mod that would get no
  profile; the fixture sync takes the shipped mods a tag has, without a fixed list
  ([docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) §5).

### Removed

- The Deno and Bun runtime spikes (`spikes/`), whose measurements chose Deno (decision D6), and the internal design
  and planning notes that were under `docs/`. The user documentation states what they decided.

### Fixed

- A second bridge started while one runs no longer deletes the running bridge's `mirror-endpoint.json`, which left
  the mirror mod unable to reach it: it now exits 1 (`127.0.0.1:<port> is already in use`) before it creates a run
  folder or writes that file. The check is not a lock: two starts in the same instant can still race.
- SIGHUP (a closed terminal, `hc kill`) stops the bridge cleanly like SIGTERM, removing `<run>` and the discovery
  file, and the launcher passes it on to the bridge.
- The mirror mod's layout entry no longer reaches devices, where it showed as an empty sheet, nor starts a mod host on
  the Mac: the bridge leaves it out of the layouts it relays.
- With Herdr 0.1.16, devices rendered nothing new: the bridge rejected every mirror snapshot (`panes[].scroll`,
  `focused.selection` were unknown properties) and kept a stale 0.1.15 look, a mod importing one of 0.1.16's new
  `herdr` functions failed to load (`does not provide an export named 'checking'`), and the shipped spaces sidebar threw
  when it cancelled a folder watch.
- With Herdr 0.1.18, a layout whose mod imports `fs/promises` (or another Herdr built-in module) showed only
  `main.js failed to load: … Import "fs/promises" not a dependency and not in import map` on devices, and the banner
  named Herdr 0.1.16 because a cached mirror snapshot outranked `herdr-app --version`.
- With Herdr 0.1.19 and 0.1.20, devices showed neither the sidebar nor the tab bar of Herdr's `main` layout:
  `sheet-side` and `sheet-tabs` failed to load (`does not provide an export named 'layoutOptions'`), and the `sheet-*`
  mods had no profile, so their `exec` and `hc` calls were refused. The five new commands were refused as
  unclassified, and the `files` listing was refused on 0.1.20. With a fresh mirror and the Mac window not focused,
  `files` and `changes` stopped scanning git; without a mirror they sized their text from an absent `font_size`. The
  device app's shell button landed in an empty 8 px spacer row of the new `main`.
- One mod could stop every mod host from starting: values it stored with `setShared` grew the state sent to each host
  past the 4 MiB control line. Shared overlays now have byte budgets (1 MiB per overlay, 256 KiB and 256 keys per mod
  folder, a value's 256 KiB counted in UTF-8 bytes); a write over one is dropped and logged
  ([docs/POLICY.md](docs/POLICY.md) §2.6).
- A mod could get another folder's host killed by sending failed `hello` lines that named that host's process id. A
  failed control connection now counts against a host only through that host's own token
  ([docs/SECURITY.md](docs/SECURITY.md) S18).
- A paired device could remove or take over other devices' push subscriptions by sending many `push.sub`, or one
  naming their endpoint. A device now replaces and evicts only its own subscriptions (4 per device, 32 in all);
  otherwise `push.sub` is refused ([docs/PROTOCOL.md](docs/PROTOCOL.md)).
- Devices of a win98 user showed the banner `Herdr 0.1.21: win98 uses exec sh, which herdr-relay does not allow` for as
  long as the layout was on, and opening the worktree dialog for a remote machine raised `worktree uses exec sh, …`.
  herdr-relay refuses these `sh -c` calls of Herdr's own mods on purpose: they are still refused, but they raise no
  banner. A changed call, or the same call from another of Herdr's mods, still does
  ([docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) §4).
- A floating layout entry without `peek`, such as win98's Clippy, opened by itself as a sheet over the whole screen and
  the banner's Dismiss, and its Close (×), the scrim and Escape did not close it. Every floating entry now starts as a
  handle at its edge (in the dock on a phone): tap it to open the sheet, and Close, the scrim or Escape take it back
  to the handle. Clippy's balloon shows once its sheet is open ([docs/PROTOCOL.md](docs/PROTOCOL.md)).
- With the win98 theme and without the mirror mod, terminal text without a colour of its own was black on black.
  Terminals now use the theme file's top-level `foreground` (`#c0c0c0` for win98), as Herdr does: a theme's
  `colors.foreground` recolours only the UI text, and `colors.terminal_foreground` still wins.
- After an update without `deno task bundle`, devices kept going offline and redrawing their screen: the bridge still
  served the device app of the older version, which could not read the new bridge's messages, dropped the connection and
  started over. `herdr-relay start` now rebuilds such an app, and an app that finds the bridge serving another one when
  it connects loads that one by itself. Load the page on each device once more to get there
  ([docs/DEVICES.md](docs/DEVICES.md) "A device keeps going offline").
- A page reopened within two minutes continues its session, but could lack part of it until that part changed on the
  Mac: every pane ("No panes in this tab") after a device app too old to read them, what an update had added, or a
  dialog that was open. It now loads everything anew when the page before it could not read everything or was of an
  earlier version, and shows the open dialog once the Mac has answered.
- With the bridge not running or the Mac asleep, the app opened as a white or blank page and stayed that way. It now
  opens with the last screen, greyed, within about three seconds, says why and when it tries again, and connects by
  itself once the Mac is back. A `502`, `503` or `504` no longer ends in "Can't Open herdr-relay", and an app that
  cannot reach the Mac asks ever less often, down to every 30 s, instead of every second
  ([docs/DEVICES.md](docs/DEVICES.md) "While the Mac is away").
- A bridge started with Herdr (autostart) could stop while Herdr ran, and stay off in a layout without the mirror entry:
  a single `herdr-app status` that a busy Herdr did not answer within 5 s, or that fell into a restart of Herdr, counted
  as Herdr having quit. No answer now counts as a running Herdr, and the bridge stops only once there has been none for a
  minute ([docs/PROTOCOL.md](docs/PROTOCOL.md) §4).
- A mod that uses nested views (`cx.new` of Herdr's API) broke on devices at that call: the rest of its start did not
  run, and its block showed "Mod … can't be shown" or only a part of itself. Nested views now work
  ([docs/PROTOCOL.md](docs/PROTOCOL.md) §3).
- An app left open did not notice that the Mac had fallen asleep: it looked connected, and a tap brought "No answer from
  the Mac" after 15 s. It now notices within 15 s, or within 4 s when you come back to it, shows the last screen greyed
  and connects by itself once the Mac is back ([docs/DEVICES.md](docs/DEVICES.md) "While the Mac is away").
- A mod that read many large files at once could lose its connection to the bridge and restart. It now
  gets them a few at a time.
- Mods can read files through `fs/promises` (`readFile`, `readdir`, `exists`), in the folders and under the limits that
  already held for `readTextFile`; before, each call failed with "not supported remotely". lazuli's Home, Inbox
  and Routines show what your Mac saved, and its Files panel lists the folder: lazuli has a read-only profile for that
  listing, and still runs no program. A profile can also close paths to its mod (`reads.except`)
  ([docs/POLICY.md](docs/POLICY.md) §2.1, §2.7).

[0.1.0]: https://github.com/Lapis0875/herdr-relay/releases/tag/v0.1.0
