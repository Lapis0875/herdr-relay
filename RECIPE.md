# herdr-relay mirror

An invisible helper for [herdr-relay](https://github.com/Lapis0875/herdr-relay), which shows this Herdr window on
phones and tablets. Nothing changes in the window itself. On the devices, the window looks and behaves like this one
from then on: the same theme colors (also Herdr's built-in `graphite`, `ink`, `moss` and `paper`, which exist only
inside the app), the same fonts and settings, and the pane and tab that are focused here. Once you turn on herdr-relay's
autostart (`herdr-relay autostart on`), it also starts the herdr-relay bridge while Herdr runs.

![herdr-relay mirror](preview.png)

<!-- preview.png (1600×1000): herdr-relay on an iPad (landscape) and an iPhone, relaying Herdr's shipped `main` layout
     in its default theme with the same focused tab and pane on both; the mod itself draws nothing. Captured in headless
     Chromium from a dev-mode bridge with a scratch home and a fake herdr-core; spaces, terminals and agents are made
     up. -->

## What you see

Nothing. The mod is a floating block that draws no content, so Herdr hides it: no frame, no space taken, no clicks
caught. Its effect is on the devices that herdr-relay serves; they do not show the mod itself (herdr-relay leaves its
entry out of the layouts it relays).

## How it behaves

- Agent statuses (working, blocked, done, idle): not drawn. They reach the devices through `panes()`, as they are.
- Clicks, keys, hovers: none.
- Every time Herdr redraws the window (a theme switch, a focus change, an agent's title, a `shared` value), it sends
  one snapshot to the herdr-relay bridge on this Mac, 250 ms after a burst settles and only when something changed.
- Every 10 s it sends an unchanged snapshot again if the last one is older than 5 s, so the bridge knows the window
  is still there. After 30 s without one (the window is closed, a layout without the mirror is shown, or the mod is
  gone), the bridge marks the mirror stale: the devices keep the last theme, settings, fonts, commands, keys and
  versions, and take focus, panes and `shared` from herdr-core and `shared.json` again.
- When the bridge is not running, it sends nothing.
- Autostart, only after `herdr-relay autostart on` wrote `~/.herdr/herdr-relay/autostart.json`: when a POST finds no
  bridge (no port file, no token, or the connection fails), it runs the one program that file names (below), which
  starts the bridge in the herdr-core terminal `herdr-relay`; 3 s after a start that exited 0 it sends the snapshot.
  Attempts are at least 15 s, 30 s, 60 s, 120 s, then 300 s apart; any answer from the bridge resets the count and the
  wait. The third attempt of one outage also posts a warning toast ("herdr-relay did not start"). It never stops the
  bridge: the bridge stops itself after Herdr quits.
- It starts nothing without that file, without a window (as in `herdr-app check`), when the bridge answers at all
  (any HTTP status), after a POST that only timed out, or while a start is still running (cut off after 60 s).

## Built from

- `mods/herdr-relay-mirror/`: `mod.json` (`{"place": "none", "title": "herdr-relay mirror", "version": "0.2.0"}`),
  `main.js`, one `View` whose `render` returns an empty `div()` and arms a 250 ms `cx.timer.after`, and
  `autostart.js` (no imports): the checks `autostart.json` must pass and the retry schedule and state between start
  attempts. No `props`, no art, no `keys.json`.
- Placement: one floating entry on the root node of each layout you show (add to `floating` if the root has one):

  ```json
  "floating": [ { "id": "herdr-relay-mirror", "content": { "mod": "herdr-relay-mirror" }, "edge": "bottom", "align": "end" } ]
  ```

- `herdr` functions used: `theme`, `settings`, `fonts`, `layout`, `focused`, `panes`, `updates`, `window`,
  `commands`, `keys`, `shared(key)`, `home`, `appHome`, `readTextFile`, and for autostart `exec` and `notify`
  (`{title: "herdr-relay did not start", body: "See ~/Library/Logs/herdr-relay.log or run herdr-relay doctor", level:
  "warning"}`). No Herdr commands are run.
- Program run (autostart only): exactly one, `exec("/usr/bin/env", ["PATH=<path>", "/bin/sh", <launcher>,
  "autostart", "run"], {timeout: 60000})`, with `launcher` and `path` from `autostart.json`. It runs only when the
  file has `v` 1, a `launcher` that is absolute, ends in `/packages/bridge/bin/herdr-relay` and holds no control
  character, and a `path` of 1 to 8192 characters without control characters; otherwise nothing runs.
- Network: `fetch` POST to `http://127.0.0.1:<port>/herdr-relay/mirror`, headers `Authorization: Bearer <token>` and
  `Content-Type: application/json`, body `{relayMod, theme, settings, fonts, layout, focused, panes, updates, window,
  commands, keys, shared}`: each value exactly as the `herdr` function returns it (a value that throws or is null is
  left out; `focused` may be null), `shared` holding every key, `relayMod` the version above.
- Files read (outside its folder): `~/.herdr/herdr-relay/mirror-endpoint.json` (`{"v":1,"port":7781,"pid":…}`,
  written by the bridge while it runs) for the port, `~/.herdr/herdr-relay/token` (the bridge's loopback token) for
  the header, `<appHome>/shared.json` for the list of shared keys, and, only while the bridge is not answering,
  `~/.herdr/herdr-relay/autostart.json` (`{"v":1,"launcher":…,"path":…}`, written by `herdr-relay autostart on`).
- The bridge answers `200 {"ok":true,"changed":…,"staleAfterMs":…,"bundledMod":…,"outdated":…}`, `401` for a wrong
  token, `400` with JSON Pointers when a value does not match Herdr 0.1.14's `herdr.d.ts` shapes. `GET` on the same URL
  with the token returns `{"state":"none"|"fresh"|"stale","receivedAt","relayMod","bundledMod","outdated","staleAfterMs"}`:
  `bundledMod` is the version of the copy herdr-relay ships, `outdated` whether `relayMod` is older than it. The bridge
  caches the last snapshot in `<appHome>/data/herdr-relay/mirror.json`.

## Watch out

- Tell the person before adding it: the mod itself reaches the network only at this Mac's `127.0.0.1`, and reads four
  files outside its folder (above), one of them the bridge's token. It runs one program, the herdr-relay launcher,
  only when `~/.herdr/herdr-relay/autostart.json` exists (they ran `herdr-relay autostart on`) and the bridge is not
  answering; without that file it runs no program. That launcher is herdr-relay itself, not the mod: on its first run,
  or after a herdr-relay upgrade changed `deno.lock`, it downloads the locked JSR modules once (`deno install
  --frozen`) before it starts the bridge.
- Placement is the part a fresh build gets wrong:
  - A `hidden` block never runs: a copy starts the first time it shows.
  - `place` other than `none` docks a visible panel.
  - A pane mod belongs to one tab.
  - An overlay window needs `mod.open` each time its layout shows.
  - A floating block that renders nothing is Herdr's own way to hide one ("render nothing to hide it"; the shipped
    `win98` Clippy does the same). It starts with the layout, keeps running while columns, stacks and tabs are hidden,
    and takes no space.
- Herdr starts mods per layout, so the mirror runs only in layouts that place it; add the entry to each one you show.
  Herdr's shipped layouts (`main`, `terminals`, `win98`) are read-only: `layout.clone` one and add it to the clone.
  With autostart, only a shown layout with the entry starts the bridge.
- `render` must not call `cx.notify()` (that throws); scheduling `cx.timer.after` there is fine.
- `shared()` has no "all keys" form in 0.1.14 (`shared("*")` is null), hence the key list from `shared.json`; a key
  set moments ago appears once Herdr has saved the file.
- `fetch` has no timeout: a POST not answered within 5 s is abandoned (raced against `cx.sleep`), so a stuck bridge
  never stops later snapshots.
- `window()`, `layout()` and `focused()` are null until a window shows (as in `herdr-app check`); those are left out,
  and nothing is started there.
- The bridge rejects the whole snapshot when one value has a shape `herdr.d.ts` 0.1.14 does not describe. A Herdr
  upgrade that changes a shape needs a herdr-relay update; the bridge log names the field.
- Keep `RELAY_MOD` in `main.js` equal to `mod.json`'s `version`: the bridge compares it with the version it ships. An
  older one is logged on the Mac and toasted to the connected devices once per version; `herdr-relay install-mod`
  installs the shipped copy.

## Done when

- `herdr-app check mods/herdr-relay-mirror` passes and starts nothing (`hc get herdr-relay` still fails when no bridge
  ran before).
- With the bridge running and the entry in the shown layout, within a second:
  `curl -s -H "Authorization: Bearer $(cat ~/.herdr/herdr-relay/token)" http://127.0.0.1:7781/herdr-relay/mirror`
  prints `"state":"fresh"` and `"relayMod":"0.2.0"`.
- Switching the theme in Herdr changes a paired device's colors within a second.
- Quitting the Herdr window turns the same `curl` to `"state":"stale"` within 30 s, and the device keeps the theme.
- Autostart: after `herdr-relay autostart on`, with no bridge running and the entry in the shown layout, within 15 s
  `hc get herdr-relay --json` says `live`, the same `curl` prints `"state":"fresh"`, and `herdr-relay doctor` shows
  `autostart` as `ok`. After quitting Herdr, within a minute `hc get herdr-relay` fails and
  `~/Library/Logs/herdr-relay.log` ends with `lease: no mirror for 45 s and Herdr is not running; stopping` and
  `stopped`.
