# herdr-relay — install and run

How to put herdr-relay on a Mac, reach it from phones and tablets over Tailscale, and keep it running. Decisions in
force: O2 (macOS only in v1), O3 (Tailscale only in v1), O4 (git clone or release tarball, with the `herdr-relay`
launcher; a Homebrew formula is prepared but not published). Device operations: [DEVICES.md](DEVICES.md)
§Operations. Security model: [SECURITY.md](SECURITY.md).

## 1. Requirements

| Needed | Version | How to get it |
|---|---|---|
| macOS | the Seatbelt profile was derived on 27.0; on any other version run its check (§8) | — |
| Deno | **2.9 or newer** | `brew install deno` or the official installer (`~/.deno/bin`) |
| Herdr app | 0.1.13 or newer (tested: 0.1.14, 0.1.15, 0.1.16, 0.1.20 and 0.1.21), with `herdr-app` and `hc` on `PATH` | herdr.dev |
| herdr-core | 0.1.19 or newer (comes with Herdr) | — |
| Tailscale | the macOS app, logged in, MagicDNS and HTTPS certificates on for the tailnet | tailscale.com |
| `sandbox-exec` | built into macOS | — |
| git | only for the clone path | Xcode command line tools or Homebrew |

`herdr-relay doctor` (§7) checks all of them.

## 2. Get herdr-relay

Pick one. Both give a folder (called `<repo>` below) that herdr-relay runs from. Running, it writes nothing inside a
release folder. In a clone, `herdr-relay start` may build the device app (§4), which writes `packages/web/dist` and
`node_modules`.

### 2a. git clone (follows the main branch)

```sh
git clone https://github.com/Lapis0875/herdr-relay.git
cd herdr-relay
deno install --frozen                 # the locked dependencies (web build included); deno.lock stays as it is
deno task --cwd packages/web fonts    # the bundled fonts → packages/web/public/fonts (woff2_compress optional)
deno task bundle                      # optional: the device app → packages/web/dist
```

Fetch the fonts first: the device app does not build without them. The last line is optional, as the first
`herdr-relay start` builds the app when it is not there (§4).

### 2b. Release tarball (a tagged version)

Each GitHub release (from the first tagged version on) has `herdr-relay-<version>.tar.gz` and
`herdr-relay-<version>.tar.gz.sha256`, with the device app and fonts already built:

```sh
shasum -a 256 -c herdr-relay-<version>.tar.gz.sha256
tar -xzf herdr-relay-<version>.tar.gz
cd herdr-relay-<version>
```

No build step. The launcher fetches the locked modules on its first run (§3).

## 3. The `herdr-relay` command

`<repo>/packages/bridge/bin/herdr-relay` is the launcher: a small shell script that runs the CLI with its own Deno
permissions. Put it on your `PATH` as a link (it finds `<repo>` through the link):

```sh
mkdir -p ~/.local/bin
ln -s "$PWD/packages/bridge/bin/herdr-relay" ~/.local/bin/herdr-relay   # run in <repo>; ~/.local/bin must be on PATH
herdr-relay doctor
```

Inside `<repo>`, `deno task herdr-relay <command>` runs the same script, with one difference: `deno task` puts
`<repo>/node_modules/.bin` first on `PATH`, and `autostart on` records that `PATH`. Run that command as `herdr-relay
autostart on` or `sh packages/bridge/bin/herdr-relay autostart on` instead (§9).

Before every command the launcher checks that each module `deno.lock` pins for the launcher and the bridge is in the
Deno cache (both run with `--cached-only`, so neither downloads anything while it runs; the device app's npm packages
are fetched when it is built, §4). When some are missing — the first run, or after an upgrade changed the lock — it
fetches exactly those once: `deno install --entrypoint --frozen --no-npm --no-check --lock=deno.lock …`. The lock file
is never rewritten.

Commands:

| Command | What it does |
|---|---|
| `herdr-relay start [--print-flags] [--lease]` | runs the bridge in the foreground, after building an outdated device app (§4); `--print-flags` prints its `deno run` line instead; `--lease` lets it stop itself after Herdr quits (§4) |
| `herdr-relay serve [--dry-run] [--port N]` | publishes the bridge on the tailnet (§5) |
| `herdr-relay pair [--scope read\|act] [--name NAME]` | a one-time pairing code (§6) |
| `herdr-relay devices` / `revoke <id\|name>` | paired devices / unpair one |
| `herdr-relay install-mod [--app-home DIR]` | installs the mirror mod into Herdr (§6) |
| `herdr-relay autostart on\|off\|run` | starts the bridge with Herdr: `on` and `off` switch it, `run` is what the mirror mod runs (§9) |
| `herdr-relay doctor [--port N]` | checks the installation (§7) |

Exit codes: 0 success, 1 failure or refusal, 2 usage or configuration error; `start` exits with the bridge's code
(3: no working sandbox).

The launcher's own permissions (in the script): read `$HOME`, `<repo>`, the app home and the Tailscale app binary
(`~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.config/gh`, `~/Library/Keychains`, `~/Library/Cookies` denied); write
`~/.herdr/herdr-relay`, `<appHome>/mods` and `<appHome>/data/herdr-relay`; network `127.0.0.1` only; run `deno`,
`herdr-app`, `hc` (`autostart run`), `sandbox-exec`, `/usr/bin/sw_vers` and the Tailscale CLI; JSR imports only. It
cannot write `<repo>`: the device app is built by a separate process with permissions of its own (§4,
[SECURITY.md](SECURITY.md) §1.2).

## 4. Start the bridge

```sh
herdr-relay start
```

It listens on `http://127.0.0.1:7781/herdr-relay/` (loopback only) and stops cleanly on Ctrl-C, SIGTERM or SIGHUP. The
`deno run` flags are computed for this machine (`herdr-relay start --print-flags` shows them): on a default macOS
setup they are byte-identical to `deno task start` in the repository. They differ where the fixed task line cannot know
the machine:

- `--allow-run` names the Tailscale CLI the launcher finds: `HERDR_RELAY_TAILSCALE_BIN`, else
  `/Applications/Tailscale.app/Contents/MacOS/Tailscale`, else the same under `~/Applications`, else `tailscale` on
  `PATH`. The variable is in the bridge's `--allow-env` too, so both resolve the same CLI.
- `--allow-write` names `<appHome>/data/herdr-relay` of the app home in use (`HERDR_APP_HOME` when set).
- An app home outside `$HOME` and `/tmp` is added to `--allow-read`.
- Without `TMPDIR` (launchd may not set it), the run directory is `/tmp/herdr-relay/<run>`.

One bridge per port: a `start` while a bridge (or any other program) holds `127.0.0.1:<port>` exits 1 with
`127.0.0.1:7781 is already in use (set HERDR_RELAY_PORT)` before it creates its run folder or writes the discovery file
(`mirror-endpoint.json`), so the running bridge keeps its file. (By then the launcher's `start` has already built an
outdated device app and rewritten `environment.json`, §8.) The check is a test listen, not a lock: two starts in the
same instant can both pass it, and the later one then fails to bind with the same message; in that race the running
bridge's discovery file can still be removed, which a restart of that bridge repairs.

`herdr-relay start --lease` is what autostart runs (§9). It appends `--lease` after the bridge entry (`--print-flags`
shows it; the flags before it do not change), and the bridge then stops itself once Herdr has quit: after 45 s without
a POST from the mirror mod it runs `herdr-app status`. A Herdr that runs keeps it up, also one too busy to answer; once
there has been none for a minute, the bridge stops as on SIGTERM and exits 0 ([PROTOCOL.md](PROTOCOL.md) §4). The log
says `lease: on (…)` at start and `lease: … stopping` before it stops.

Settings, all optional:

| Variable | Default | Meaning |
|---|---|---|
| `HERDR_RELAY_PORT` | `7781` | loopback port |
| `HERDR_APP_HOME` | `~/.config/herdr-app` | Herdr's app home |
| `HERDR_RELAY_TAILSCALE_BIN` | found as above | absolute path of the Tailscale CLI |
| `HERDR_RELAY_PUSH_SUBJECT` | unset | contact the Web Push token names (VAPID `sub`): `mailto:you@example.com` or an `https:` URL of a public host; read at start, an invalid value is logged and ignored (§7 "Notifications") |
| `HERDR_RELAY_DEV` | unset | `1`: also answer the Android emulator's `10.0.2.2`; `insecure-no-sandbox`: mod hosts unconfined, pairing and tailnet off (development only) |

Each start compares this Mac with the last one (`~/.herdr/herdr-relay/environment.json`: macOS version, `deno` path and
version) and prints a prompt when either changed (§8).

### The device app

Phones and tablets load the device app from `<repo>/packages/web/dist`. An app older than the bridge may not understand
what the bridge sends ([DEVICES.md](DEVICES.md) "A device keeps going offline"). So in a clone, `start` first checks
that the app was built from the sources `<repo>` has now. When it was not (the first time, after a `git pull` or an
edit), it says so, for example `herdr-relay: the device app is older than its sources; rebuilding it`, and builds it
before the bridge starts. That takes about a second, or a few when npm packages have to be fetched from
`registry.npmjs.org` (the first time, or after an upgrade changed them); `start` waits two minutes at most. Devices load
the new app when they next connect.

A build that fails never keeps the bridge from starting. The bridge serves the app as it was (none, if it was never
built), and the terminal or the log (§9) says what went wrong: ``herdr-relay: device app is older than its sources and
the rebuild failed: <cause>; devices may show offline until `deno task bundle` succeeds``. Do what the cause asks for,
then run `deno task bundle` in `<repo>`. It prints the whole error if there is another, it has no time limit, and a
running bridge serves what it builds without a restart. The usual causes:

- `missing or outdated font files`: the fonts were never fetched, or an update changed them. Run
  `deno task --cwd packages/web fonts`.
- No network for a package that is not in the Deno cache.
- An installed npm package that lost a file: the line names the package or `node_modules`. If the network is up, run
  `rm -r node_modules` in `<repo>`; the next build installs the packages again.

Two cases are left to you:

- `deno task start` and `deno task start:dev` run the bridge without the launcher and neither check nor build the device
  app. Run `deno task bundle` before them; `herdr-relay doctor` says when the app is outdated (§7).
- The check does not cover the font files. After fetching them again although `fonts.manifest.json` did not change (for
  example to get `.woff2` files once `woff2_compress` is installed), run `deno task bundle`.

A release folder (§2b) comes with its device app built and has no sources, so `start` never builds there.

## 5. Publish it on your tailnet

```sh
herdr-relay serve --dry-run    # shows the plan
herdr-relay serve              # tailscale serve --bg --set-path /herdr-relay 7781
```

Devices then open `https://<mac>.<tailnet>.ts.net/herdr-relay/`. herdr-relay is tailnet-only: `serve` refuses while
Tailscale Funnel is on anywhere on this Mac, and undoes its own share if Funnel shows up for it. Only the tailnet
account that owns this Mac is let in, and only on paired devices (§6).

## 6. Pair devices and install the mirror mod

Pair each phone or tablet once:

```sh
herdr-relay pair --scope act --name "iPad"    # --scope read: view only (default)
```

On the device, open the printed URL, enter the 6-digit code within 2 minutes, then Add to Home Screen. `herdr-relay
devices` lists paired devices, `herdr-relay revoke <id|name>` unpairs one (its open sessions close within 2 s).

iPhone and iPad read the app's status-bar setting only when it is added to the Home Screen. An icon added before
herdr-relay switched to the opaque system status bar keeps the old one: on iOS/iPadOS 26.1 and later a blur covers the
top of the app and taps there do nothing. Remove that icon from the Home Screen and add the app again. The opaque bar
takes the device's light or dark appearance, not the Herdr theme.

The mirror mod makes devices show this Herdr window's exact theme, fonts, focus and `shared` values
([RECIPE.md](../RECIPE.md)):

```sh
herdr-relay install-mod
```

It copies `<repo>/mods/herdr-relay-mirror` (version 0.2.0) into `<appHome>/mods/herdr-relay-mirror` (a copy, never a
link), replacing an older copy such as 0.1.0. It refuses, writing nothing, when the installed copy is newer, or the
same version with edited files. It never edits a layout: add the entry it prints to the root node's `floating` list of
each layout you show (Herdr's shipped layouts are read-only: clone one first with `layout.clone`), then check it with
`herdr-app check <appHome>/mods/herdr-relay-mirror`. Its last line, `Start the bridge with Herdr: herdr-relay autostart
on`, is §9. After an upgrade, a mirror older than the bundled copy is named in the bridge log and as a toast on
connected devices; run `herdr-relay install-mod` again.

## 7. Check the installation

```sh
herdr-relay doctor
```

One line per check, `ok`, `info`, `warn` or `FAIL`, then a count; exit 1 when anything failed. It only reads: `deno`
(2.9 or newer), the platform against the last start, the sandbox (`sandbox-exec` works), the access mode (Tailscale),
Tailscale login and `tailscale serve status`, Herdr compatibility (`herdr-app --version`, `herdr-app commands`, the app
home's contract files, the names Herdr declares that mods cannot use yet, and the commands devices are refused), the
lock cache, the device app (`bundle`, below), the paired devices file, the mirror mod (installed against bundled
version), the running bridge with its mirror status, and autostart (`info` while off; `warn` when `autostart.json` is
invalid or names another launcher, or when it is on and no bridge runs).

### The `bundle` line

It compares the device app with the sources in `<repo>`, by content and not by file times (§4 "The device app"):

- `ok`: up to date, or `prebuilt`, the app that came with a release folder.
- `warn` with `older than its sources` (they changed since the build, by a `git pull` or an edit), `built before
  herdr-relay recorded its sources` (by a version without this check), `… differs from what was built` (a built file
  was changed, or a build was cut short) or `not built`: restart the bridge (§8, step 4), and `start` builds the app.
  Devices load it when they next connect.
- `warn` with `not checked`: the files could not be read; the line says why.
- `FAIL`: the app is missing, and the folder has no sources to build it from. Unpack the release again (§2b).

### Notifications

- **iPhone and iPad:** notifications work only in the Home Screen app (iOS or iPadOS 16.4 or later), not in a Safari
  tab. Open herdr from the Home Screen, then the device panel → Notifications, and turn the switch on there: iOS asks
  for permission only from that tap.
- **Blocked:** on iPhone and iPad, Settings → Notifications → herdr (the app's Home Screen name) → Allow Notifications,
  then go back to the app; elsewhere, the browser's site settings. The panel reads the state again when the app comes
  back into view, and lists the service worker, the permission and the push service it uses.
- **Send Test Notification** (under the switch while it is on) sends one notification to this device only, also while
  the app is open (alerts are never sent while any device has the app on screen); at most one every 5 s. The line
  under the button is what the push service answered: `sent to 1 subscription (201)` means it took the message;
  `no subscription for this device` or `410`: turn the switch off and on again.
- **The Mac's log** has one line per send, `herdr-relay: push: <service host> <status> [<apns-id or reason>]`, in the
  terminal running `herdr-relay start` or in `~/Library/Logs/herdr-relay.log` under launchd or autostart (§9).
- **`403: BadJwtToken`** (from `web.push.apple.com`): Apple refused the token the Mac signs each notification with.
  Its contact field must be a `mailto:` address or an `https:` URL Apple accepts, and the Mac's clock must be right.
  herdr-relay uses `HERDR_RELAY_PUSH_SUBJECT` when it is valid, else `https://<mac>.<tailnet>.ts.net` once the bridge
  knows its Tailscale name, else the project page. Set `HERDR_RELAY_PUSH_SUBJECT=mailto:you@example.com` where
  `herdr-relay start` runs (for the launchd agent, in the `EnvironmentVariables` of its copied plist), restart the
  bridge and send a test again. The start log says `VAPID subject from HERDR_RELAY_PUSH_SUBJECT: …`, or why the value
  was ignored.

## 8. Upgrade

1. Clone: `git pull`. The restart in step 4 rebuilds the device app (§4). Only when the pull changed
   `packages/web/public/fonts/fonts.manifest.json`, run `deno task --cwd packages/web fonts`, then `deno task bundle`.
   Tarball: unpack the new one (and point the `~/.local/bin/herdr-relay` link and the launchd agent at it; with
   autostart, run its `herdr-relay autostart on`).
2. Run `herdr-relay doctor`. The launcher fetches the modules a changed `deno.lock` pins on this first run. In a clone,
   a `bundle` warning is normal here: step 4 clears it.
3. A `mirror` warning: `herdr-relay install-mod`.
4. Restart the bridge (`launchctl kickstart -k gui/$(id -u)/io.github.lapis0875.herdr-relay` under launchd;
   `hc kill herdr-relay` with autostart, after which the mirror mod starts the new one; an exit 3 `not_found … was
   removed` from `hc kill` still means it worked, §9). A bridge you run with `deno task start` or `start:dev` does not
   rebuild the device app: run `deno task bundle` first (`doctor` reports an outdated one).
5. Reload the device app on each device once if its page was loaded from a herdr-relay build before 2026-12-24: in a
   browser, reload the page; a Home Screen app, close it and open it again; then leave it open for a few seconds. From
   that build on the app does this by itself: when it connects and the bridge serves another app, it loads that one.
   Without the reload, a page from a build before 2026-12-09 drops every message a newer bridge extends, so its lists
   stop updating, or it goes offline and redraws again and again ([DEVICES.md](DEVICES.md) "A device keeps going
   offline"); a later one keeps updating and lacks only what the new app adds.

After Herdr updates, nothing needs doing: the bridge notices the new version without a restart, restarts the mod
hosts when Herdr's declarations changed, and devices keep updating without a reload. They show a banner only while
something is blocked on them (commands herdr-relay has not classified yet, or one of Herdr's mods that did not load,
made a call herdr-relay refuses or uses an API herdr-relay does not support yet); `herdr-relay doctor` lists what
differs from the tested versions ([COMPATIBILITY.md](COMPATIBILITY.md) §2, §4).

After a macOS or Deno upgrade, `start` and `doctor` say what changed. The mod-host Seatbelt profile was derived for one
macOS and one Deno; re-run its check in `<repo>`:

```sh
deno run --allow-read --allow-write --allow-net=127.0.0.1 --allow-env --allow-run=deno,sandbox-exec \
  packages/bridge/scripts/seatbelt-derive.ts
```

Exit 0 means the profile still holds. Otherwise report it (the JSON report names the failing check).

State files keep a schema version `v`. A file written by a newer herdr-relay (`devices.json` or `environment.json`
with a higher `v`) is refused with a message saying so and left unchanged; for `devices.json` the bridge then treats
no device as paired until herdr-relay is upgraded again.

## 9. Start with Herdr or at login

Two ways to keep the bridge running without a terminal; use one. Started with Herdr, it runs while Herdr runs and
stops after Herdr quits. The launchd agent runs it from login on, Herdr or not.

### Start with Herdr

```sh
herdr-relay install-mod     # the mirror mod 0.2.0 (§6)
herdr-relay autostart on    # writes ~/.herdr/herdr-relay/autostart.json
herdr-relay serve           # once, if not done yet (§5)
```

Then add the entry `install-mod` prints to each layout you show (§6). Autostart is off until `autostart on`; without
its file the mirror mod runs no program.

- `autostart on` writes `~/.herdr/herdr-relay/autostart.json` (0600):
  `{"v":1,"launcher":"<repo>/packages/bridge/bin/herdr-relay","path":"<PATH>"}`, this launcher and the `PATH` of the
  shell it ran in. The bridge later runs with that `PATH`: run `herdr-relay autostart on` (or `sh
  <repo>/packages/bridge/bin/herdr-relay autostart on`) from a shell that finds `deno`, `hc`, `herdr-app`, `git` and
  `cockpit`, not `deno task herdr-relay autostart on`, which records `<repo>/node_modules/.bin` first. Run it again
  after `<repo>`, `deno` or `hc` moves. It exits 2 when `PATH` is unset or empty, and leaves a file written by a newer
  herdr-relay unchanged (exit 1).
- While Herdr shows a layout with the entry, the mirror mod looks for the bridge on every change and every 10 s. When
  a POST finds no bridge (no `mirror-endpoint.json`, no token, or the connection fails) and the file is valid, the mod
  runs `/usr/bin/env PATH=<path> /bin/sh <launcher> autostart run`. Attempts are at least 15 s, 30 s, 60 s, 120 s,
  then 300 s apart until the bridge answers; an answer resets the count and the wait. The third attempt of one outage
  also shows a warning toast, "herdr-relay did not start". Under `herdr-app check` (no window) it starts nothing.
- `autostart run` starts `herdr-relay start --lease` (§4) in the herdr-core terminal `herdr-relay` (`hc run --bg
  --no-parent --rm --name herdr-relay`), with that `PATH` and `<repo>` as working directory. When that terminal is
  already live it starts nothing (exit 0). When the name is held by a terminal whose program has finished, it removes
  that terminal by its address (`hc rm`) and starts again; when it cannot tell the holder's state, it starts nothing
  (exit 1) and the mod tries again after the next gap. It never kills a terminal. The terminal belongs to no space or
  tab, so Herdr's screens do not show it; `hc ls` lists it.
- The bridge stops itself within about two minutes after Herdr quits (45 s without a mirror POST, then no Herdr for a
  minute; exit 0), and `--rm` removes its terminal. While Herdr runs it stays up, also when Herdr restarts or is too busy
  to answer, and in a layout without the entry (logged once: `lease: no mirror for 45 s, Herdr is running; staying up`).
  The next Herdr start starts it again.
- A bridge that crashed is started again by the next POST that finds none, with the gaps above.
- Its log is `~/Library/Logs/herdr-relay.log`, the launchd agent's file too: each start adds
  `--- herdr-relay autostart <date> ---`, then the bridge's own lines.

| To | Run |
|---|---|
| see its terminal | `hc get herdr-relay` |
| read its log | `tail -f ~/Library/Logs/herdr-relay.log` |
| restart it | `hc kill herdr-relay`: the bridge stops (SIGHUP) and the mirror starts a new one within about 10 s |
| check it | `herdr-relay doctor`, line `autostart` |
| turn it off | `herdr-relay autostart off`, then `hc kill herdr-relay` (`off` leaves a running bridge running) |

`hc kill herdr-relay` may print `not_found … was removed` and exit 3 even though it worked: the terminal is removed
(`--rm`) as the bridge exits, before `hc kill` answers. With no such terminal it fails too, and nothing was running.

The entry must be in the layout Herdr shows: Herdr runs a mod only in layouts that place it, so a window showing a
layout without the entry never starts the bridge. `doctor` then warns `on (…); not running: is the mirror's entry in
the layout Herdr shows?`. Removing the entry from a layout opts that layout out.

Use one of a manual `herdr-relay start`, the launchd agent and autostart. Whichever bridge listens first keeps the
port, and the mirror's POSTs reach it, so autostart runs nothing. A later start exits 1 (`127.0.0.1:7781 is already in
use`) before it writes the discovery file and leaves the running bridge alone (§4); the launchd agent would repeat
that in the log every 30 s. To move from autostart to launchd: `herdr-relay autostart off`, `hc kill herdr-relay`
(exit 3 included, above), then load the agent below.

### Start at login (launchd)

`tools/launchd/io.github.lapis0875.herdr-relay.plist` is a per-user agent template running `herdr-relay start`. In
`<repo>`:

```sh
sed -e "s|__REPO__|$PWD|g" -e "s|__HOME__|$HOME|g" tools/launchd/io.github.lapis0875.herdr-relay.plist \
  > ~/Library/LaunchAgents/io.github.lapis0875.herdr-relay.plist
plutil -lint ~/Library/LaunchAgents/io.github.lapis0875.herdr-relay.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/io.github.lapis0875.herdr-relay.plist
```

| To | Run |
|---|---|
| see its state | `launchctl print gui/$(id -u)/io.github.lapis0875.herdr-relay` |
| restart it | `launchctl kickstart -k gui/$(id -u)/io.github.lapis0875.herdr-relay` |
| stop it until the next login | `launchctl bootout gui/$(id -u)/io.github.lapis0875.herdr-relay` |
| read its log | `tail -f ~/Library/Logs/herdr-relay.log` |

The agent starts at login and is restarted after a non-zero exit, at most every 30 s. Its `PATH` is
`~/.local/bin:~/.deno/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`: edit the copy if `deno`,
`hc`, `herdr-app` or `cockpit` live elsewhere. A configuration error (exit 2) or a missing sandbox (exit 3) repeats in
the log every 30 s until fixed; `herdr-relay doctor` names the cause.

## 10. Homebrew

The formula is prepared in the repository as `packaging/homebrew/herdr-relay.rb` (not in the release tarball) and
**not published**: the tap `Lapis0875/homebrew-herdr-relay` does not exist yet, so `brew install` cannot find it.
Publishing copies the file into that tap after a tagged release, with the release's `.sha256` (the file's header says
how).

Once published:

```sh
brew install Lapis0875/herdr-relay/herdr-relay   # also installs deno
herdr-relay doctor
brew services start herdr-relay                  # instead of the §9 agent
```

- The release tarball (§2b) goes to `$(brew --prefix)/opt/herdr-relay/libexec`, which is `<repo>` in this guide. The
  `herdr-relay` command Homebrew links runs the launcher (§3) with Homebrew's `deno` first on `PATH`.
- The service has the §9 agent's label and plist path (`io.github.lapis0875.herdr-relay`), so the `launchctl`
  commands of §8 and §9 work for it. Run `launchctl bootout gui/$(id -u)/io.github.lapis0875.herdr-relay` first if
  you loaded the §9 agent. Like that agent it restarts after a non-zero exit, at most every 30 s. Its `PATH` is
  `~/.local/bin` plus Homebrew's `bin` and `sbin` and the system folders; its log is
  `$(brew --prefix)/var/log/herdr-relay.log`. Other `PATH` entries go in Homebrew's per-service override file
  `$HOMEBREW_USER_CONFIG_HOME/services/herdr-relay.env` (`PATH=…`), then `brew services restart herdr-relay`.
- Upgrade: `brew upgrade herdr-relay`, then steps 2 to 5 of §8 (restart: `brew services restart herdr-relay`). With
  autostart, run `herdr-relay autostart on` again: the file names the launcher of the version it was written by.
- Uninstall: with autostart, `herdr-relay autostart off` and `hc kill herdr-relay` first (exit 3 `not_found` is fine,
  §9); then `brew services stop herdr-relay` and `brew uninstall herdr-relay`, then the last three commands of §11.
- `brew test herdr-relay` runs `herdr-relay doctor` in an empty home: it passes when the launcher, Homebrew's `deno`
  and a complete report work, whatever Herdr and Tailscale checks fail there.

## 11. Uninstall

```sh
herdr-relay autostart off                                    # the mirror mod starts nothing from now on
hc kill herdr-relay                                          # stops an autostarted bridge; exit 3 not_found is fine
launchctl bootout gui/$(id -u)/io.github.lapis0875.herdr-relay
rm ~/Library/LaunchAgents/io.github.lapis0875.herdr-relay.plist ~/.local/bin/herdr-relay
tailscale serve --https=443 --set-path /herdr-relay off
rm -rf ~/.herdr/herdr-relay                                  # devices, token, push keys, environment, autostart.json
rm -rf ~/.config/herdr-app/mods/herdr-relay-mirror ~/.config/herdr-app/data/herdr-relay
```

Then remove the mirror's entry from your layouts, and `<repo>`.
