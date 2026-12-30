# herdr-relay — devices

Device classes, device checks, and operating the bridge (start/stop/logs/pairing, launchd, doctor); installation:
[INSTALL.md](INSTALL.md). Decisions in force: D1 (PWA now), D4 (never resize the Mac terminal), D7 (`tailscale serve`,
no Funnel), D11 (Web Push only). Pairing and the auth gate: [SECURITY.md](SECURITY.md) §2. Evidence legend: **[V]**
read on this Mac · **[M]** measured · **[I]** inference · **[B]** given as a requirement.

---

## Device classes

**Device classes**: `phone` (shortest side < 600 dp), `tablet-portrait` (≥ 600 dp, width < 1024), `tablet-landscape` (width ≥ 1024), `desktop` (≥ 1280, pointer). iPad Air lands in tablet-*.

---

## Verification obligations

### 5.1 Real `hc connect` (this Mac, read-only)

Facts **[V]**: herdr-core 0.1.19, generation 1, 32 methods incl. `hello, rpc.discover, doc.get, doc.set, terminal.attach, terminal.list, terminal.get, terminal.run, events.subscribe`. The live-core tests (`packages/bridge/test/live`) use **only**: `hello {generation:1, framed:true}`, `rpc.discover`, `doc.get {name:"herdr-app"}`, `terminal.list`, `terminal.get`, `events.subscribe` (≤ 3 s), `terminal.attach` observe (≤ 1 s, no input, no resize). Forbidden everywhere in tests: `doc.set`, `terminal.run`, any typing, `terminal.attach` type mode. Gate: `HERDR_RELAY_LIVE_CORE=1` and `--allow-run=hc`; the test skips (not fails) when unset. Run them with `deno task test:core` on a Mac with Herdr running; CI does not.

### 5.2 Device checks (`tools/device-tests/`)

Facts **[V]**: Xcode present with iPad device types, no simulator devices created; Android SDK at `~/Library/Android/sdk` with `system-images;android-35;google_apis;arm64-v8a`, `cmdline-tools/latest`, no AVD; Java via Homebrew openjdk.

1. **iPad Simulator** (`ios-sim.sh`): `RUNTIME=$(xcrun simctl list runtimes -j | <jq-free deno one-liner> pick latest iOS)`; `xcrun simctl create "herdr-relay iPad Air" "iPad Air (5th generation)" "$RUNTIME"`; `xcrun simctl boot <udid>`; `xcrun simctl openurl booted "http://127.0.0.1:<port>/herdr-relay/?token=<loopback token>"`; `xcrun simctl io booted screenshot .tmp/devices/ipad-{portrait,landscape}.png` (rotate via `xcrun simctl … orientation`? not available → use the Simulator menu or Playwright viewport for landscape; document). Acceptance: both orientations show the recomposed `workbench` layout (`fixtures/layouts/workbench.json`; rail + sheet in portrait; split in landscape). Web Push cannot be tested in Simulator **[B]**.
2. **Android AVD** (`android-avd.sh`): `avdmanager create avd -n herdr-relay -k "system-images;android-35;google_apis;arm64-v8a" -d pixel_tablet` (fallback `-d pixel_7`); `emulator -avd herdr-relay -no-snapshot -no-boot-anim &`; `adb wait-for-device`; `adb shell am start -a android.intent.action.VIEW -d "http://10.0.2.2:<port>/herdr-relay/?token=<token>"`; screenshot via `adb exec-out screencap -p`. Acceptance: installable PWA prompt in Chrome; phone class navigation works on `pixel_7`.
3. **Real iPad Air over tailnet** (user action): `herdr-relay serve` (tailscale serve set-path), open `https://<mac>.<tailnet>.ts.net/herdr-relay/`, `herdr-relay pair` → code → device paired as `act`; Add to Home Screen; enable notifications; on the Mac, let an agent finish → push "Finished" arrives; type one character into an observe→type terminal and confirm with `hc terminal get` that cols/rows did not change.
4. **Playwright** emulation runs headless in CI-style against `start:dev` + fake core for regressions; it is the only Node-run tool and lives in `tools/device-tests/package.json`.

---

## Operations

Everything runs through the launcher `packages/bridge/bin/herdr-relay` (on `PATH` as `~/.local/bin/herdr-relay`, or
`deno task herdr-relay` in the repository, except `autostart on`, which records the calling `PATH`:
[INSTALL.md](INSTALL.md) §3); setup steps are in [INSTALL.md](INSTALL.md). The bridge runs one of three ways, one at a
time: in a terminal, started with Herdr by the mirror mod (autostart, [INSTALL.md](INSTALL.md) §9), or as the launchd
agent.

### Start, stop, logs

| | In a terminal | With Herdr (autostart, herdr-core terminal `herdr-relay`) | As the launchd agent `io.github.lapis0875.herdr-relay` |
|---|---|---|---|
| start | `herdr-relay start` (foreground) | `herdr-relay autostart on` once; the mirror mod then starts it whenever Herdr shows a layout with its entry and no bridge answers | `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/io.github.lapis0875.herdr-relay.plist` (also at every login) |
| restart | Ctrl-C, then `herdr-relay start` | `hc kill herdr-relay` (an exit 3 `not_found … was removed` still means it worked: the terminal goes with the bridge); the mirror mod starts a new one within about 10 s | `launchctl kickstart -k gui/$(id -u)/io.github.lapis0875.herdr-relay` |
| stop | Ctrl-C (or SIGTERM or SIGHUP to the launcher: it passes them on) | by itself within about two minutes after Herdr quits; for good: `herdr-relay autostart off`, then `hc kill herdr-relay` (exit 3 as above) | `launchctl bootout gui/$(id -u)/io.github.lapis0875.herdr-relay` |
| logs | the terminal (stderr, `herdr-relay: …` lines) | `~/Library/Logs/herdr-relay.log` | `~/Library/Logs/herdr-relay.log` |
| state | — | `hc get herdr-relay` | `launchctl print gui/$(id -u)/io.github.lapis0875.herdr-relay` |

- `herdr-relay start` computes the bridge's `deno run` flags for this Mac and runs it with the repository as working
  directory; `herdr-relay start --print-flags` prints that line. On a default setup it is byte-identical to `deno task
  start` (which now also carries `--allow-import=jsr.io:443` and `HERDR_RELAY_TAILSCALE_BIN` in `--allow-env`). Computed
  where a fixed line cannot know the machine: the Tailscale CLI in `--allow-run` (`HERDR_RELAY_TAILSCALE_BIN`, the
  app bundle in `/Applications` or `~/Applications`, `tailscale` on `PATH`), `<appHome>/data/herdr-relay` of
  `HERDR_APP_HOME` in `--allow-write` (and an app home outside `$HOME`/`/tmp` in `--allow-read`), `/tmp` for an unset
  `TMPDIR`.
- In a clone, `herdr-relay start` builds the device app first when its sources changed since the last build: about a
  second, and a failed build is reported without keeping the bridge from starting ([INSTALL.md](INSTALL.md) §4 "The
  device app"). `deno task start` and `start:dev` do not.
- Exit codes: 0 stopped (a signal, or a `--lease` bridge stopping itself after Herdr quit: no mirror POST for 45 s, then
  no Herdr for a minute, [PROTOCOL.md](PROTOCOL.md) §4), 1 failure (port in use, also a second start while a
  bridge runs, which exits before it writes the discovery file or creates a run folder; session layer), 2
  configuration, 3 no working sandbox. The launchd agent restarts on a non-zero exit, at most every 30 s; autostart
  retries after at least 15 s, 30 s, 60 s, 120 s, then every 300 s.
- `herdr-relay start --lease` is `start` with `--lease` after the bridge entry; autostart runs it in the herdr-core
  terminal `herdr-relay` (`hc run --bg --no-parent --rm`), which `--rm` removes once the bridge exits.
- `tools/launchd/io.github.lapis0875.herdr-relay.plist` is a template (`__REPO__`, `__HOME__`; `plutil -lint` OK):
  `/bin/sh <repo>/packages/bridge/bin/herdr-relay start`, `RunAtLoad`, `KeepAlive` on failure, its own `PATH`
  (`~/.local/bin`, `~/.deno/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, system), both streams to the log above.

### Pairing

1. The bridge runs and is published: `herdr-relay serve` (`--dry-run` shows the plan; refused while Funnel is on).
2. `herdr-relay pair --scope read|act [--name NAME]` prints a 6-digit code (one use, 2 min) and the URL.
3. On the device: open the URL, enter the code, Add to Home Screen, allow notifications.
4. `herdr-relay devices` lists paired devices; `herdr-relay revoke <id|name>` unpairs one, closing its sessions within
   2 s.

### Checks and state

- `herdr-relay doctor`: deno (≥ 2.9), platform against the last start, sandbox, access mode, Tailscale login and
  `tailscale serve`, Herdr compatibility, lock cache, the device app against its sources (`bundle`), paired devices,
  mirror mod, the running bridge and autostart. Read-only; exit 1 when a check fails.
- `<state>` = `~/.herdr/herdr-relay/` (0700): `token`, `devices.json` (`v: 1`), `environment.json` (`v: 1`: macOS
  version, `deno` path and version at the last start), `mirror-endpoint.json` (while the bridge runs),
  `autostart.json` (`v: 1`, while autostart is on: the launcher and the `PATH` it runs with), `vapid.json`,
  `push.json`, `storage/`, `log/`, `profiles/`. A `devices.json` or `environment.json` with a higher `v` comes from a
  newer herdr-relay: refused with that message and never rewritten (the bridge then pairs no device); such an
  `autostart.json` is left unchanged by `autostart on`, ignored by the mirror mod and reported by `doctor`.
- After a macOS or Deno change, `start` prints what changed and the Seatbelt re-derivation command
  ([INSTALL.md](INSTALL.md) §8); `doctor` reports it until the next start.
- Mirror mod: `herdr-relay install-mod` copies `mods/herdr-relay-mirror` (0.2.0) into `<appHome>/mods/` (never over a
  newer or hand-edited copy; never edits layouts — it prints the `floating` entry to add, then `Start the bridge with
  Herdr: herdr-relay autostart on`). The bridge logs, and toasts connected devices, once per reported `relayMod` older
  than the bundled `mod.json` version.
- Devices never show the mirror mod: the bridge leaves every `floating` entry of `herdr-relay-mirror` (at any depth)
  out of the layouts it relays, so no device draws a handle for it that opens an empty sheet, and the Mac hosts no
  copy of it.

### A device keeps going offline

The bridge runs, but a device shows `Connecting to the Mac…`, `Reconnecting…` or `Offline` again and again and draws
its whole screen anew each time. Most likely the device app it loaded is older than the bridge: it cannot read what the
bridge sends, drops the connection and starts over.

1. On the Mac, run `herdr-relay doctor` and look at the `bundle` line ([INSTALL.md](INSTALL.md) §7).
2. `warn`: restart the bridge (the table under "Start, stop, logs"). `herdr-relay start` rebuilds the device app before
   the bridge starts; if you run the bridge with `deno task start`, run `deno task bundle` first.
3. On the device, load the app again: in a browser, reload the page; a Home Screen app, close it and open it again.

An app loaded since 2026-12-24 does step 3 by itself: when it connects and the bridge serves another app, it loads that
one, once. An app older than that needs step 3 one last time; leave it open for a few seconds then.

With `bundle` at `ok`, begin with step 3: the page on the device was probably loaded before the last update. If that
does not help, restart the bridge too: it may still run the code from before that update.

### While the Mac is away

With the bridge not running, or the Mac asleep or off the network, the app opens with the last screen, greyed: at once,
or after three seconds when the Mac does not answer at all. A banner counts down to the next try and says why, for
example `the bridge is not running` or `the bridge did not answer`, and from when the data is. The app tries again after
1, 2, 5 and 10 s, then every 30 s, and at once when you tap `Retry Now` or bring it back to the front. What you tap or
type until then does not reach the Mac.

An app that is open while the Mac falls asleep notices within 15 seconds and greys the screen in the same way. Coming
back to the app, or to a network, checks the connection at once: without an answer within 4 seconds the app reconnects.
Where a connection is so slow that this cuts it off, every cut doubles the time the open app waits, up to a minute.

The device keeps the app and the last screen from its last visit. Before the first one there is nothing to show: the page
stays blank, or the browser says that it cannot open it.
