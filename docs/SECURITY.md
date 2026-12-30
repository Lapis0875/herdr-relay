# herdr-relay — security model

The process model, the network and identity model, and the security test matrix. Exec/file policy rules live in
[POLICY.md](POLICY.md); the control-channel trust rule lives in [PROTOCOL.md](PROTOCOL.md). Evidence legend: **[V]**
read on this Mac · **[M]** measured (the Deno and Bun runtime spikes behind decision D6, or a later probe) · **[I]**
inference · **[B]** given as a requirement. `file:line` citations refer to the tree this document was written against.

Reporting a vulnerability, supported versions and the threat-model summary: [SECURITY.md](../SECURITY.md) at the
repository root.

The review fixes (an independent review of the first complete candidate) amended rows S11, S16, S19 and S33, added row
S37, the "Cross-site top-level navigation" paragraph of §2 and the matching §4 notes. The declared-script confinement
(2026-11-11) added the "Declared script" command of §1.2, "Declared scripts (rule E1)" in §1.3, rows S38–S42 and the
matching §4 notes. Herdr 0.1.20 support (2026-12-04) added row S45 (rule E17, pinning an agent) and the E17 case of
the §4 "S19 residual" entry. Herdr 0.1.21 support and version tolerance (2026-12-09) added the module surface (§1.2
to §1.4, §1.6), rows S46–S49 and the matching §4 notes. Building an outdated device app at start (2026-12-24) added
the builder's row of §1.1, the "Device app builder" command of §1.2, its §1.4 entry and the §4 note on its bundler.

---

## Trust zones

Two trust zones on the Mac. The **bridge** (one `deno run`, privileged: secrets, auth, HTTP/WS, `hc connect`, policy, push, tailscale) never loads mod code. **Mod hosts** (one `deno run` process **per mod folder**, under macOS Seatbelt, with `--allow-read=<that folder>` plus the bridge-authored host package and module surface, and `--allow-net=127.0.0.1:<ctl>` only) load the unmodified mod through a computed `import()` inside a bridge-authored entry, record element trees, and talk to the bridge over a token-authenticated NDJSON/TCP control channel. Every `exec`/`hc`/`readTextFile`/`net` the mods perform is an RPC the bridge decides with an **argument-level** allowlist; `node <script>` becomes a **scoped `deno run`**, which for a mod's declared script also runs under its own Seatbelt profile (§1.3); the two `sh -c` literals shipped mods use are pinned by hash and replaced by native/scoped implementations. The web client is a PWA built with `deno bundle` (no Vite, no npm build tooling but the esbuild Deno fetches, §4) and served by the bridge; fonts per D10 are vendored with licenses and a checksum manifest.

---

## 1. Process model

### 1.1 Processes

| Process | Count | Trust | Loads mod code | Holds |
|---|---|---|---|---|
| `bridge` (`packages/bridge/src/main.ts`) | 1 | privileged | **never** | device records, loopback token, VAPID keys, `hc connect` child, hub connection, policy, sessions, view manager, static files |
| `modhost` (`packages/modhost/src/main.js`) | **one per mod folder** referenced by the active layout + overlays (the `workbench` example layout references 5: `workbench-board`, `workspace-chrome`, `tabs`, `files`, `changes`) | unprivileged | yes, via computed `import()` | the folder's realm, its copies, the recorder, the shims; **no** secrets, no env, no fs beyond its folder |
| scoped script runner (`deno run …`; a declared script as `sandbox-exec -p <profile> <deno> run …`) | per `exec` call, short-lived | narrow, per-script permissions ([POLICY.md](POLICY.md) §2.5); a declared script also under its own Seatbelt profile (§1.3) | runs a mod's declared script / bridge-authored replacements | nothing persistent |
| `hc connect` | 1 (child of bridge) | user | — | core JSON-RPC stdio |
| device app builder (`packages/web/tools/bundle.ts`, with `deno bundle` as its child) | at most 1 per `start`, before the bridge, in a clone whose device app is outdated (§1.2); it ends its child after 110 s and is killed after 120 s | its own flags, modules of the repository only; the child runs as the user, outside Deno's sandbox | **never** | nothing; writes the app the bridge serves |

**Why one process per folder (not one process with Workers as the spike ran):** per-Worker permissions need `--unstable-worker-options` **[M]**; a Worker that exceeds its heap aborts the **whole** mod host (exit 133, `Fatal JavaScript out of memory`) **[M]**; `BroadcastChannel`/`caches` cross Workers inside a process and can only be hidden best-effort **[M]**. One process per folder uses only stable flags, gives the kernel (Seatbelt) a per-folder boundary, and makes OOM/crash restart a per-folder event. Cost: one Deno process per folder, 5 for the `workbench` example layout (spike: 232 MB RSS for 15 Workers in one process **[M]**; per-process baseline is the only addition **[I]**; budget ≤ 120 MB RSS per host at idle).

No Worker inside the mod host. Deno's main thread cannot be interrupted, so a CPU-bound mod is handled by the supervisor watchdog (§1.6) killing the process, not `Worker.terminate()`. The spike's 13 ms Worker terminate **[M]** becomes a ≤ 6 s detect-and-restart; acceptable because a mod folder stuck in `for(;;)` is a bug, not a steady state.

### 1.2 Exact `deno run` flags

Paths in `<…>` are **real paths** (`Deno.realPathSync`) computed by the bridge at startup; `<repo>` is the repo root; `<appHome>` = `~/.config/herdr-app` or `HERDR_APP_HOME`; `<run>` = `$TMPDIR/herdr-relay/<run-id>/` (0700, created by the bridge, deleted on exit); `<state>` = `~/.herdr/herdr-relay/`.

**Bridge** (`deno task start`, flags live in `deno.json` so they are versioned; never `-A`):

```
deno run --no-prompt --cached-only --no-npm --lock=deno.lock --allow-import=jsr.io:443 \
  --allow-read=$HOME,/tmp,/private/tmp,$TMPDIR/herdr-relay,<repo>/packages,<repo>/deno.json \
  --deny-read=$HOME/.ssh,$HOME/.gnupg,$HOME/.aws,$HOME/.config/gh,$HOME/Library/Keychains,$HOME/Library/Cookies,$HOME/.herdr/herdr-relay/devices.json.bak \
  --allow-write=<state>,<run>,<appHome>/data/herdr-relay \
  --allow-net=127.0.0.1,web.push.apple.com:443,fcm.googleapis.com:443,updates.push.services.mozilla.com:443 \
  --allow-env=HOME,TMPDIR,HERDR_APP_HOME,HERDR_RELAY_PORT,HERDR_RELAY_DEV,PATH,HERDR_RELAY_TAILSCALE_BIN,HERDR_RELAY_PUSH_SUBJECT \
  --allow-run=hc,herdr-app,git,deno,sandbox-exec,/Applications/Tailscale.app/Contents/MacOS/Tailscale,cockpit,/usr/sbin/netstat,/bin/ps,/usr/sbin/lsof \
  packages/bridge/src/main.ts
```

Since 2026-11-10, `--allow-import=jsr.io:443` limits module loading to the locked JSR packages (without it Deno 2.9
grants import from every host and only `--cached-only` stops a remote import; `--deny-import` breaks the `jsr:@std`
imports, measured); `main.ts --self-test` (S32) shows a remote import refused by the import permission.
`HERDR_RELAY_TAILSCALE_BIN` lets the bridge honour the launcher's Tailscale CLI override. `herdr-relay start` computes
this line for the machine (`packages/bridge/bin/herdr-relay`).

Notes:
- `--allow-read=$HOME` (not `<appHome>` only) because the shipped `files`/`changes` mods and the cockpit `code` pane read files under **space folders** (`readTextFile(`${root}/${path}`)`, `fixtures/herdr-home/mods/files/main.js:136`, `changes/main.js:118` **[V]**) and `watchFolder` needs `Deno.watchFs` on them. The bridge policy (§2.1) narrows reads to appHome ∪ space folders ∪ cockpit config/cache at the application level; the Deno flag is the coarse outer bound; `--deny-read` removes the obvious credential stores. Spaces outside `$HOME`/`/tmp` are unreadable remotely and the mod shows its own "cannot list" text — documented limitation.
- `--allow-net=127.0.0.1` covers: the bridge's own listener (bind), the control listener, outbound to mod hosts? (none — hosts connect in), the cockpit hub (`hub.json` port), and mod-host ctl. Push endpoints are the three known Web Push services; a `push.sub` whose endpoint host is not one of them is refused (`ack {ok:false,error:"unsupported push service"}`).
- `--allow-run` by **name**; Deno resolves names to absolute paths at startup, so `/usr/bin/git` is refused while `git` is allowed **[M]**. `Deno.execPath()` (`/opt/homebrew/Cellar/deno/2.9.8/bin/deno`) does **not** match `--allow-run=deno` (`/opt/homebrew/bin/deno`) **[M]** → spawn children by the name `deno`. `tailscale` is `~/.local/bin/tailscale`, a `#!/bin/sh` wrapper **[M bun]** → allowlist the app binary path instead. `node` is **not** on the list: every former `node <script>` runs under `deno` (§2.5). `open`, `code`, `sh`, `env`, `ps`, `sips`, `curl` are **not** on the list — they are either refused remotely or run inside scoped children.
- Child processes inherit the bridge's env (Deno's `--allow-env` governs reading, not passing **[I]**, verified with the mod-host supervisor). `hc`/`herdr-app` need the user's `HOME`/`PATH`; mod hosts and scoped runners are spawned with `clearEnv: true` and an explicit env.

**Launcher** (`packages/bridge/bin/herdr-relay`, the shim behind every `herdr-relay` command; user-invoked, never loads
mod code):

```
deno run --no-prompt --cached-only --no-npm --lock=deno.lock --allow-import=jsr.io:443 \
  --allow-read=$HOME,<repo>,<appHome>,/Applications/Tailscale.app/Contents/MacOS/Tailscale \
  --deny-read=$HOME/.ssh,$HOME/.gnupg,$HOME/.aws,$HOME/.config/gh,$HOME/Library/Keychains,$HOME/Library/Cookies \
  --allow-write=<state>,<appHome>/mods,<appHome>/data/herdr-relay \
  --allow-net=127.0.0.1 \
  --allow-env=HOME,TMPDIR,PATH,HERDR_APP_HOME,HERDR_RELAY_PORT,HERDR_RELAY_DEV,HERDR_RELAY_TAILSCALE_BIN \
  --allow-sys=osRelease \
  --allow-run=deno,herdr-app,hc,sandbox-exec,/usr/bin/sw_vers,tailscale,<Tailscale app>,$HOME<Tailscale app>[,$HERDR_RELAY_TAILSCALE_BIN] \
  packages/bridge/bin/herdr-relay.ts <command> …
```

`hc` is there for `herdr-relay autostart run` only: `hc run --bg --json --no-parent --rm --name herdr-relay -- /bin/sh
-c <fixed script> herdr-relay <launcher> <log>`, which runs `<launcher> start --lease` with its output appended to
`~/Library/Logs/herdr-relay.log`. When that name is taken it reads the holder with `hc get herdr-relay --json` and
removes it (`hc rm <its address>`) only when its program has finished; it never kills a terminal, and a holder whose
state it cannot tell makes it exit 1. The bridge's own flags do not change for autostart: `start --lease` appends
`--lease` after the entry.

**Autostart** (opt-in, off by default; [INSTALL.md](INSTALL.md) §9). The mirror mod runs inside Herdr with the user's
rights, outside herdr-relay's sandbox. Only while `<state>/autostart.json` exists (written by `herdr-relay autostart
on`, removed by `off`) and its POST finds no bridge, it runs one fixed argv, `/usr/bin/env PATH=<path> /bin/sh
<launcher> autostart run`, with `launcher` (absolute, ending in `/packages/bridge/bin/herdr-relay`, no control
character) and `path` (1–8192 characters, no control character) taken from that file; a file that fails these checks,
or has another `v`, runs nothing, and no other field is used. Trust: `<state>` is 0700 and already holds the loopback
token the mod reads, so whoever can write `autostart.json` can already read the token; the bridge, which may write
`<state>`, already runs `hc` and `deno` itself, so the file gives it nothing it lacks. Without the file the mod runs
no program. Network: the mod reaches only `127.0.0.1`; the launcher it runs, like every `herdr-relay` command,
downloads the locked JSR modules once (`deno install --frozen`) when they are not cached (its first run, or after an
upgrade changed `deno.lock`), and its `start` may build the device app (next paragraph).

**Device app builder** (`packages/web/tools/bundle.ts`; a clone only; [INSTALL.md](INSTALL.md) §4 "The device app"). The
bridge serves the device app from `<repo>/packages/web/dist`, which neither the bridge nor the launcher may write. When
that app was not built from the sources `<repo>` holds (compared by SHA-256, `packages/bridge/bin/bundle.ts`),
`herdr-relay start` runs this once before the bridge, waits 120 s at most, then kills it and starts the bridge anyway:

```
deno run --no-prompt --no-remote --no-npm \
  --allow-read=packages/web,packages/protocol,deno.json,deno.lock,node_modules \
  --allow-write=packages/web/dist \
  --allow-run=deno \
  packages/web/tools/bundle.ts
cwd: <repo>   (`deno task bundle`: the same line with --force)
```

It has no network and no environment access of its own and loads only modules of the repository (`--no-remote
--no-npm`). The bridge has no code that starts it, so no request from a device does. The launcher and the bridge got no
new permission for it: their flags above are unchanged. A release folder has neither the sources nor this file, so
nothing is ever built there.

The one program it runs is Deno's bundler, in `<repo>/packages/web`:

```
deno bundle --platform browser --minify --frozen -o <repo>/packages/web/dist/.build-<pid>-app.js src/main.tsx
```

`deno bundle` has no permission flags **[V]**: it runs as the user, with the launcher's environment, outside Deno's
sandbox. It first installs into `<repo>/node_modules` the npm packages that `deno.lock` pins and that are missing there,
then runs esbuild (§4). Starting from an empty cache it contacted `registry.npmjs.org` and no other host, and
`deno.lock` stayed as it was **[M]**. npm lifecycle scripts need `--allow-scripts` **[V]**, which it does not get.

A builder that `start` runs ends `deno bundle` 110 s after its own start and reports that, so no bundler runs on once
`start` has given up; esbuild exits with `deno bundle` **[M]**. `deno task bundle` has no time limit.

**Mod host** (one per folder; spawned by the bridge supervisor):

```
sandbox-exec -f <run>/seatbelt/<folder>.sb \
  deno run --no-prompt --no-remote --no-npm --no-lock \
    --config=<run>/surface/<digest>/deno.json \
    --allow-read=<appHome>/mods/<folder>,<repo>/packages/modhost,<run>/surface/<digest> \
    --allow-net=127.0.0.1:<ctlPort> \
    --v8-flags=--max-old-space-size=256 \
    <repo>/packages/modhost/src/main.js <ctlPort> <folder>
env (clearEnv): DENO_DIR=<run>/deno-dir/<folder>  NO_COLOR=1  TZ=<bridge TZ>
stdin: one line `<token>\n`, then closed.   stdout/stderr: piped to the bridge log, never parsed as protocol.
```

`<digest>` is the first 12 hex digits of the module surface's digest (below). Without a surface (the fallback):
`--config=<repo>/packages/modhost/deno.json --allow-read=<appHome>/mods/<folder>,<repo>/packages/modhost`
(`packages/bridge/src/hosts/supervisor.ts:5-12,691-716`). A path holding `,` refuses the spawn: Deno splits permission
lists on commas.

No `--allow-write`, `--allow-env`, `--allow-run`, `--allow-sys`, `--allow-ffi`, `--allow-import`. Measured consequences **[M]**: `Deno.readTextFile` of appHome `settings.json` → `NotCapable`; another mod's `ui.js` → `NotCapable`; `Deno.Command`, `node:child_process`, `Deno.connect` elsewhere, `Deno.listen`, `Deno.env`, `Deno.dlopen`, `import('https://…')`, `npm:`, `jsr:` → blocked; `Deno.permissions.request` → `"denied"` with no prompt. What Deno flags alone do **not** block: a symlink inside the folder (Deno path permissions do not resolve links) **[M]** → Seatbelt + load-time audit (§1.3, §2.2); `Deno.kill(Deno.pid)` → that host dies, supervisor restarts it (§1.6); `caches.open()` writes into `DENO_DIR` **[M]** → throwaway `DENO_DIR` per host per run + bootstrap deletes `caches`; `Deno.stdout.write` → stdout is never protocol **[M]**.

`--config` points at the module surface the bridge generated from the running Herdr's declarations, or, without one,
at `packages/modhost/deno.json`. Both alias every bare specifier Herdr's mod runtime declares (Herdr 0.1.18 to 0.1.21:
`gpui-kit`, `gpui`, `gpui-base`, `gpui-component`, `gpui-fps`, `gpui-shell`, `herdr`, `net`, `buffer`, `crypto`, `path`,
`url`, `zlib`, `console`, `os`, `process`, `fs/promises`, `websocket`) to the shims; the spike measured this resolving
for mods under `fixtures/` (outside the config's folder) **[M]**. The shims add no capability: `crypto`, `path`,
`url`, `zlib` compute in the host; `os`/`process` expose only platform and arch constants (no env, argv, cwd, pid or
host name); `process.run` is the `exec` RPC under the same policy; `fs/promises` reads are
RPCs under the read policy of `readTextFile` ([POLICY.md](POLICY.md) §2.1); its writes, `process.exit`, `websocket`
and `pickFiles` are refused in the host. An import Herdr does not declare (e.g. `child_process`) still fails the load.
`packages/modhost` is deliberately **not** a workspace member (§3.1), and both configs carry `"workspace": []`, so the
root import map cannot leak into the mod realm.

**Module surface (U3; `packages/bridge/src/hosts/surface.ts`, `declarations.ts`).** So that a mod importing a name a
newer Herdr declares still loads, the bridge reads `<appHome>/herdr.d.ts` and the most recently written
`gpui-kit.d.ts` (the app home's own or the copy in a folder `installed.json` lists) and writes
`<run>/surface/<digest>/`: a `deno.json` whose import map sends each declared specifier to a generated `m<N>.js`, and
those modules, which re-export the shim and bind each declared name the shim lacks to a placeholder
(`packages/modhost/src/shims/declared.js`) that throws `not supported remotely: <module>.<name>` where it is used.

- **Trusted:** the two declaration files, which Herdr writes into the app home; whoever can change them can already
  change the mods themselves. A host can neither read them (its read permission and Seatbelt profile cover its folder,
  `<modhost>` and the surface) nor write them or the surface (S46).
- **Checked before use:** each file must be a regular file, not a link; its size is checked before it is read (1 MiB
  for `herdr.d.ts`, 8 MiB for `gpui-kit.d.ts`). The grammar is line-anchored and closed: `export function N`,
  `export const N` (or `let`, `var`), `export class N` (each optionally `declare`, a class also `abstract`),
  `export default N;` and `export * from "S";` are read, `export interface` and `export type` are ignored, and any other
  `export` is counted, never guessed. A name must match `^[A-Za-z_$][A-Za-z0-9_$]{0,63}$` and not be `default`, a
  module specifier `^[a-z][a-z0-9-]{0,31}(?:/[a-z][a-z0-9-]{0,31})?$`; at most 64 modules and 2,048 names per module
  are kept. Everything else is dropped and counted.
- **Generated text:** file names are indices (`m<N>.js`), never declared text. A declared name reaches the code only as
  a JSON string literal and, after the name pattern, as the export name in `export { v0 as <name> }`; every path is a
  JSON string literal of a `file:` URL under `<modhost>/src/shims`, or `./m<K>.js`.
- **Written** by the bridge through `<run>` (directory 0700, files 0600) into a temporary directory renamed into
  place, whose real path must be that name under the real `<run>`. The digest covers a generator version, the sha256
  of both declaration files, the real `<modhost>` and the sha256 of the shim manifest
  (`packages/modhost/src/shims/exports.json`). Earlier surfaces stay until `<run>` is removed.
- **Fail-closed:** a missing `herdr.d.ts`, a link or oversized file, nothing parsed as a module, an unreadable shim
  manifest or a write error leaves no surface, and hosts start on `packages/modhost/deno.json`.
- **What a host gains:** one more read-only tree of bridge-authored files holding no secret; no write, network, run,
  env or other permission. A placeholder grants nothing: it throws in the host and never reaches the bridge.

A probe outside the repository measured the generated form (2026-12-09) **[M]**: `--config` outside `<modhost>`, an
import-map entry that is an absolute `file:` URL, and a module's own `export { v0 as name }` beside the shim's
`export *` all resolve; calling the placeholder threw `not supported remotely: herdr.futureSync`.

**Notes (2026-11-09, measured):**
- The bridge flags above are the root `deno.json` tasks `start` / `start:dev`. `deno task`'s shell expands `$HOME` and
  `$TMPDIR` but not `${VAR:-default}` (measured), so `<appHome>` is fixed to `$HOME/.config/herdr-app` and `<run>` to
  the `$TMPDIR/herdr-relay` parent there; a `HERDR_APP_HOME` override is not reflected in `--allow-write` of the task
  line; `herdr-relay start` computes the line for the machine instead (above).
- `packages/modhost/deno.json` carries `"workspace": []`, making it its own workspace root. Measured on Deno 2.9.8: with
  `--config` pointing at it, the six specifiers resolve to `packages/modhost/src/shims/*.js` for a file under `/tmp`;
  root import-map entries (`@std/assert`, `react`, `@herdr-relay/protocol`) do **not** resolve; and the per-spawn
  stderr warning "config file … is not a member of the workspace … Ignoring the parent workspace config" is gone.

**Declared script** (rule E1, one per `exec` call; built by `declaredScriptRun` and spawned by `runScoped` in
`packages/bridge/src/policy/scripts.ts`; the flags are the declaration's, [POLICY.md](POLICY.md) §2.5):

```
sandbox-exec -p <this run's profile, §1.3> <deno> run --no-prompt --no-config --no-remote --no-npm --no-lock \
  --allow-read=<allow.read paths>,<script> --deny-read=<the bridge's --deny-read list>,<their real paths>,<state> \
  [--allow-write=<allow.write folders>] \
  --allow-env=HOME --allow-sys=homedir                   (without allow.run)
  --allow-env --allow-sys=homedir --allow-run=/bin/ps    (with allow.run: ps)
  <script> <subcommand> <args…>
env (clearEnv): HOME  NO_COLOR=1  DENO_DIR=<run>/deno-dir/scripts  [PATH=/bin with allow.run]   cwd: the script's folder
```

`<their real paths>`: where each entry of the deny list resolves (`~/.ssh` a link to `~/dotfiles/ssh`), which the
bridge's own `--deny-read` keeps it from resolving itself. A bridge-authored child resolves them (`DenyListTargets`,
`packages/bridge/src/policy/scripts.ts`): `scripts/deny-targets.ts` under the `deno` the bridge's `--allow-run=deno`
resolves to, `deno run --no-prompt --no-config --no-remote --no-npm --no-lock --allow-read=<the entries>
deny-targets.ts <the entries>`, with a cleared environment, `DENO_DIR=<run>/deno-dir/deny-targets` and a 5 s deadline.
It calls `Deno.realPath` on each entry and prints `{entry: real path or null}`; it reads no file's contents. With each
entry as is and through its parent's real path, those real paths make up every path the deny list is reached by: a
declared script's run closes them (`--deny-read` and rule 9 below) and the read policy refuses a mod's read, watch,
asset or exec path under them ([POLICY.md](POLICY.md) §2.1). The bridge runs it at start and again for the first use
after the result is a minute old. When it fails, times out or prints anything else, declared scripts and every mod
read, inside `~` or not (a target may be anywhere), are refused (`credential folders could not be resolved`); the
next use after 5 s tries again. The bridge's own `--deny-read` stays the lexical list (§1.2 flags above): it is fixed
before the bridge starts.

`sandbox-exec` is the bridge's `--allow-run=sandbox-exec`; `<deno>` is the binary its `--allow-run=deno` resolves to,
as the deno runtime probe reports it (`DenoRuntime.exec`, `packages/bridge/src/hosts/seatbelt.ts`). The profile is
passed inline (`-p`): nothing is written under `<run>/seatbelt` for a script. The picture runner (E15,
`packages/bridge/scripts/fetch-picture.ts`) is bridge-authored and runs with its Deno flags alone.

### 1.3 Seatbelt profile scope (mod hosts, declared scripts)

Generated per folder into `<run>/seatbelt/<folder>.sb` by `packages/bridge/src/hosts/seatbelt.ts` from a template. Deny-by-default; the spike measured only the symlink rule (`(deny file-read* (subpath …))` under `(allow default)`) **[M deno]**; the Bun spike ran a complete deny-default profile for `bun` **[M bun]**. The Deno-specific allow set is derived empirically (procedure below) and committed as `packages/bridge/src/hosts/seatbelt.template.sb`. Skeleton:

```scheme
(version 1)
(deny default)
(import "system.sb")                                   ; if present on this macOS; else the explicit sysctl/mach rules below
(allow process-exec (literal "<deno real path>"))        ; /opt/homebrew/Cellar/deno/<v>/bin/deno
(allow file-read* (subpath "<deno Cellar dir>"))
(allow file-read* (subpath "<repo>/packages/modhost"))
(allow file-read* (subpath "<appHome real>/mods/<folder>"))   ; the ONLY mod-visible tree
(allow file-read* (subpath "<run real>/surface/<digest>"))  ; the module surface, when the bridge generated one (§1.2)
(allow file-read* file-write* (subpath "<run>/deno-dir/<folder>"))
(allow file-read-metadata (literal "/") (literal "/Users") (literal "<HOME>") (literal "<appHome real>") (literal "<appHome real>/mods"))
(allow file-read* (literal "/dev/urandom") (literal "/dev/random") (literal "/dev/null"))
(allow file-write* (literal "/dev/null"))
(allow network-outbound (remote tcp "localhost:<ctlPort>"))  ; "localhost" also matches 127.0.0.1 [M bun]
(allow sysctl-read)
(allow mach-lookup (global-name "com.apple.system.logger") (global-name "com.apple.SecurityServer"))  ; trimmed by the derivation
(allow signal (target self))
```

Rules (mod hosts): no `network-inbound`; no `process-fork` (so even an escaped `Deno.Command` cannot spawn **[M bun]**); no write except `DENO_DIR` and `/dev/null`; the symlink class is closed because the kernel checks the **resolved** path (measured: `PermissionDenied` on `evil/data/link.json → secret` **[M]**). Metadata-only read of ancestor directories is what `realpath`/`stat` of the folder itself needs; **nothing** under `<HOME>` other than the listed subpaths is readable.

Derivation procedure: start from the skeleton with `(trace "<run>/seatbelt/<folder>.trace")`, run the mod host through load + render of every copy + the security probes, read the trace, add only the operations observed, remove `trace`, re-run, assert zero `Sandbox` denials in `log show --last 2m --predicate 'sender == "Sandbox"'` for benign runs and non-zero for the probes. `sandbox-exec` is deprecated but present on this Mac **[M]**; the bridge **refuses to start a mod host without it** (`herdr-relay` prints the reason and exits 3) unless `HERDR_RELAY_DEV=insecure-no-sandbox` is set, which also disables pairing (loopback token only) so the degraded mode can never face the tailnet. Note **[M bun]**: Seatbelt cannot restrict `bind` to loopback — irrelevant for mod hosts (no `network-inbound`), and the bridge binds `127.0.0.1` in code.

#### Declared scripts (rule E1)

Every run of a mod's declared script gets its own deny-by-default profile, generated from
`packages/bridge/src/hosts/seatbelt-script.template.sb` by `scriptSeatbeltProfile`
(`packages/bridge/src/hosts/seatbelt.ts`) and passed inline: `sandbox-exec -p <profile> <deno> run <scoped flags>
<script> <args>` (§1.2). The policy resolves the profile's paths when it decides the call (`scriptConfinement`,
`packages/bridge/src/policy/exec.ts`); every path is a real path except the deny list's (rule 9), and the plan
carries them as `run.confine`. The sandbox is the one the supervisor prepared for the mod hosts
(`HostSupervisor.sandbox`, `packages/bridge/src/hosts/supervisor.ts`), handed to the policy as
`PolicyContext.scriptSandbox` by `HerdrSource` (`packages/bridge/src/herdr/source.ts`, wired in
`packages/bridge/src/app.ts`). The Deno flags, environment and working folder are unchanged and stay the second layer.

When two rules match an operation, the later one decides it:

1. Deny everything by default, then `(import "system.sb")`: dyld, the system libraries and frameworks,
   `/dev/{null,zero,random,urandom}`, `sysctl-read`, and the logging and directory-service lookups every process makes.
2. The deno binary: it may be executed; it and the non-system libraries it loads may be read and mapped; the links on
   the way get metadata only.
3. The scoped runners' `DENO_DIR` (`<run>/deno-dir/scripts`): read only. Deno runs with it read-only with nothing on
   stderr **[M]**, and no run leaves a cache entry a later run would load.
4. The declared reads (`allow.read`): readable.
5. The declared cache folders (`allow.write`, `~/.cache/<name>`): readable and writable.
6. The declared programs (`allow.run`): the script may fork, and `/bin/ps` may run, outside the sandbox (below).
   Without `allow.run` there is no `process-fork` rule.
7. `<appHome>` is closed for reading and writing; only the script's own mod folder (`<appHome>/mods/<folder>`: the
   script and the modules it imports) is opened again, for reading. This holds under `allow.read: ["~/**"]` too.
8. Metadata only (no listing, no contents) of the directories above everything opened in 3–7 (below).
9. The bridge's `--deny-read` list (§1.2) and `<state>` are closed for reading and writing, overriding every rule
   above. That same `--deny-read` keeps the bridge from resolving a deny-listed path, so the policy never touches the
   entry itself. Each is closed by its path; by its parent's real path joined with its name (`denyPaths`,
   `packages/bridge/src/policy/paths.ts`), by its path alone when the parent does not resolve; and by its own real
   path, as the resolver child resolved it (§1.2), so an entry that is itself a link (`~/.ssh` → `~/dotfiles/ssh`)
   is closed at its target too, through every alias (S43).
10. Signals to itself only. No network rule exists, so all network is denied, loopback included.

**`/bin/ps` runs outside the sandbox.** macOS does not start a setuid program inside any Seatbelt profile, not even
`(allow default)` **[M]** (macOS 27.0), and `/bin/ps` is one. Rule 6 is therefore
`(allow process-exec (with no-sandbox) (literal "/bin/ps"))`: `ps` sees what it saw before scripts were confined, the
user's processes with their arguments and, with `e`, their environments. Accepted: `/bin/ps` is a fixed system binary
that starts no other program and writes no file, it shows any process of the user the same, and Deno's
`--allow-run=/bin/ps` with `PATH=/bin` still bounds the call. The profile names no other program, so the kernel denies
every other `exec` (`/bin/cat`, a shell) **[M]**.

**Directories above opened paths: metadata only (rule 8).** Deno's path permission checks look up each directory above
a path they are asked about; without rule 8 every read under a granted folder fails with `EPERM` **[M]** (Deno 2.9.8).
The rule allows `file-read-metadata` of each such directory by `literal`, so the script may `stat` `/Users`, `<HOME>`
and the like, but not list them or read anything in them. It covers the directories above the declared reads and
cache folders, `/bin/ps`, the script's mod folder and `DENO_DIR`.

A rule with no path would apply everywhere: when a declaration names no read, cache folder or program, the generator
writes a comment instead of that rule. It refuses to build a profile without the app home or the deny list, or one
that still holds a rule without a path other than `(deny default)` and `(allow process-fork)`.

**Checked when the call is decided** (P; `scriptConfinement` in `packages/bridge/src/policy/exec.ts`,
`scriptPathUnderHome` in `packages/bridge/src/policy/scripts.ts`), each a refusal under E1:

- the bridge has a sandbox: else `<file name> needs the sandbox, which this bridge runs without` — under
  `HERDR_RELAY_DEV=insecure-no-sandbox`, on a platform without a provider, or before the supervisor has prepared one.
  `runScoped` throws rather than spawn a declared script whose plan carries no `confine`;
- the deny list's real paths are known (the resolver child, §1.2): else `credential folders could not be resolved`;
- each `allow.read` path resolves, through links, inside the real `~`: else `<pattern> resolves outside ~` (e.g.
  `~/out/**` with `~/out` a link to `/tmp/elsewhere`);
- each `allow.write` folder resolves inside the real `~/.cache`, outside `<appHome>` and `<state>`
  ([POLICY.md](POLICY.md) §2.5);
- a pattern that is not under `~` once normalized, or holds a control character: `"<pattern>" is not a path under ~`
  (the profile schema rejects both already, [PROFILES.md](PROFILES.md) §4.2);
- each `allow.read` and `allow.write` path is one the bridge itself may read: else `<pattern> is not readable by the
  bridge` (e.g. `~/.ssh/**`, closed to the bridge by its own `--deny-read`). Any other path the bridge's permissions
  refuse while deciding refuses the call (`a path this request needs is not readable by the bridge`); deciding never
  fails on one (S43).

Why the kernel layer: Deno path permissions do not resolve links (§1.2), so under the Deno flags alone a link inside
an `allow.read` folder to a deny-listed folder, a read of `<appHome>` under `~/**`, and a write through a link inside
the cache folder all succeeded (S38–S40). Seatbelt checks the resolved path at every access, so a link made or swapped
after the decision reaches only what these rules allow (S41).

Measured **[M]** in a scratch home: with Deno's own permissions wide open (`deno run -A` under the generated profile),
the kernel alone denied the alias read, the `<appHome>` read, a `<state>` read, the cache-link write, a write
elsewhere, running `/bin/cat` and a connection to `127.0.0.1`; a read of `~/notes.txt` under `~/**` still worked.
Under the real flags, `fixtures/probe-mods/workbench/tools/scan.mjs tree` exits 0 printing `{"nodes":[]}`, `ps` runs,
the script's own folder is readable and its cache folder writable. A real scanner declared with read `~/**`, a
`~/.cache` folder and `ps` printed byte-identical output confined and unconfined.

### 1.4 DENO_DIR and filesystem footprint

- Bridge: `DENO_DIR` unset (default `~/Library/Caches/deno`); the bridge has `--no-remote --no-npm` and a lockfile, so the cache is only the TS emit cache.
- Device app builder (a clone only, §1.2): `<repo>/packages/web/dist` gets `app.js`, `app.css` and the dot-files
  `.stamp.json` (digests of the sources and of both files), `.lock` and, during a build, `.build-<pid>-*`. The new files
  replace the served ones only when both are complete, so a build that fails leaves those as they were. The bridge
  serves no dot-file and the release archive packs none. `deno bundle` also writes `<repo>/node_modules` and the Deno
  cache (npm packages, and the esbuild binary under `dl/`).
- Mod hosts: `DENO_DIR=<run>/deno-dir/<folder>` (fresh, 0700). With `--no-remote --no-npm` and `.js` mods there is nothing to cache; the directory exists so `caches`/`location_data` cannot land in a shared place **[M]**. Deleted with `<run>` on bridge exit.
- Module surfaces: `<run>/surface/<digest>/` (0700, files 0600), written by the bridge (§1.2), read-only to the hosts
  through their read permission and Seatbelt profile. A new one is written when Herdr's declarations change; earlier
  ones stay until `<run>` is deleted on bridge exit.
- Scoped runners: `DENO_DIR=<run>/deno-dir/scripts` (shared across runs of the same bridge; scripts are user-authored `.mjs`, no transpile). A declared script's profile makes it read-only (§1.3).
- Bridge state `<state>` = `~/.herdr/herdr-relay/`: `devices.json`, `token`, `vapid.json`, `push.json`, `storage/<folder>.json` (mod `localStorage`, ≤ 1 MiB each), `log/`. Mode 0700, files 0600.

### 1.6 Lifecycle, crash/OOM restart, watchdog

Supervisor (`packages/bridge/src/hosts/supervisor.ts`) per folder:

1. `start`: realpath the folder, run the symlink audit (§2.2) — a folder with an escaping link is **not started** and renders an error block; check whether the folder is Herdr's own copy of a shipped mod (its profile, [PROFILES.md](PROFILES.md) §5) and read Herdr's declarations again when a declaration file's size or time changed (`beforeLaunch`, `packages/bridge/src/app.ts`); take the current module surface (§1.2); write the Seatbelt profile; mint a token; spawn; wait for `hello` (≤ 5 s) then send `boot`; wait for `loaded` (≤ 10 s; cockpit graph import measured 37 ms **[M]**); then `create` every copy the view manager owns for that folder and push `state`.
2. Running: `ping` every 2 s; 3 missed `pong` → `SIGKILL` → restart. `pong.heap` > 200 MB → log + restart at the next idle moment (V8 cap is 256 MB; the process aborting on OOM is also handled by 3).
3. Exit for any reason (clean, crash, OOM exit 133 **[M]**, `Deno.kill(Deno.pid)` **[M]**, watchdog): backoff 0 s, 1 s, 5 s, 30 s; > 5 exits within 10 min → `failed`, blocks of that folder render `{k:"error", folder, reason}` on clients, retry every 5 min. Other folders are unaffected (separate processes). Clients receive fresh `view.tree` for the folder's copies after a restart; handler ids are reissued.
4. Mod folder change (`Deno.watchFs(<appHome>/mods/<folder>)`, debounced 500 ms, as Herdr reloads on save): graceful `exit` + restart with the same copies. Layout change (`layouts/<name>.json` or `.state`): the view manager recomputes copies; folders no longer referenced are stopped after 30 s. A change of Herdr's contract files (`herdr.d.ts`, `gpui-kit.d.ts`, `installed.json` in the app home, debounced 1 s; one change at a time) that changes the module surface restarts every host the same way, with the reason "Herdr's declarations changed" (`HostSupervisor.restartAll`); otherwise each folder whose shipped-copy result changed restarts alone, under its new profile. The shipped-copy checks of one folder run in the order they were asked for, so a check that finishes late never replaces a newer result, and a folder counts as changed only when its own check changed the stored result. An error while following such a change is logged as `following Herdr's contract files: <message>`; the next change is still followed. A restart asked for while a host is still starting runs once that start settles.
5. Bridge exit: `exit` to every host, `SIGKILL` after 2 s, remove `<run>`.

---

## 2. Network, identity, pairing, push, offline

The "Trust boundary for mods" paragraph below is superseded by the process model above (D6: mods run in unprivileged,
Seatbelt-confined mod hosts, not as the user inside the bridge); its last two sentences (clients never receive mod
code; `read`-scope write refusals) still hold.

**Network/identity (Tailscale-only).** Bridge binds `127.0.0.1:<port>` only; published with `tailscale serve --bg --set-path /herdr-relay <port>` on the Mac's existing MagicDNS name `<mac>.<tailnet>.ts.net` (Shepherdr already uses `/shepherdr`; both coexist by path) **[V tailscale.ts]**. Refuse to serve when Funnel is enabled on that port (Shepherdr rule). Gate (copy Shepherdr `auth.ts` semantics): `Tailscale-User-Login` must equal the machine owner's login from `tailscale status --json`, `Host` must equal the DNS name, connections must come from tailscaled (peer check), writes/WebSockets require `Origin === https://<dns>` and a custom header; cross-site requests rejected, except the one top-level navigation below.

**Cross-site top-level navigation (review fix).** The gate refuses `OPTIONS` and every `Sec-Fetch-Site: cross-site` request with one exception: a top-level navigation that loads the app shell's page — GET or HEAD, `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document` or no `Sec-Fetch-Dest`, and no `Origin` (`isDocumentNavigation`, `packages/bridge/src/auth/gate.ts:13-24,33-47,77-85`). The server asks for this `navigate` access only for GET/HEAD of the shell's HTML routes, extensionless paths and `/index.html` (`packages/bridge/src/server/server.ts:11-12,201-208`); `/api/*`, `/ws`, extension routes (`/mirror`, `/push/key`, `assets/…`) and the bundle's other files (`app.js`, `sw.js`, `manifest.webmanifest`, …) stay same-site only, and so do frames (`Sec-Fetch-Dest: iframe`/`frame`; also `X-Frame-Options: DENY`, `packages/bridge/src/server/http.ts:8`), the `cors`/`no-cors`/`same-origin` modes, a navigation with an `Origin`, POST and WebSockets. It is how Android opens the app from an intent, another app's link or a notification. Such a request still passes every other transport check — on the tailnet the owner's login, the MagicDNS `Host` and the tailscaled peer (no `Origin` is required: it is a read); on loopback a loopback `Host` — and gets only the static shell, at the `shell` level: no cookie, ticket or session is issued (`packages/bridge/src/auth/gate.ts:87-110`; `packages/bridge/src/auth/auth.ts:75-99`). A loopback `?token=` in its URL grants nothing by itself: the bridge never reads it; the shell's own script moves it into `sessionStorage` (this tab only) and strips it from the address bar (`packages/web/src/app/env.ts:39-59`), then presents it only as `Authorization: Bearer` on its own same-origin `fetch`es, without `Origin` (`packages/web/src/app/api.ts:50-52`), which the gate checks as usual — so a cross-site navigation can load the page but never authenticates. Once the app's service worker is installed (`packages/web/sw.js`), it asks the bridge for the page itself: a page load then arrives as a same-origin request (`Sec-Fetch-Site: same-origin`, `Sec-Fetch-Mode: same-origin`) whatever link started it, and the exception matters only without the worker. That widens nothing: the worker leaves `api/`, `ws`, `push/` and `assets/` to the browser, so what it loads is the static shell, by a GET without an effect; `/mirror` still needs the loopback token; and the page, also a kept one, carries `X-Frame-Options: DENY`. Tests: `packages/bridge/test/unit/auth/cross_site_nav_test.ts` (the fetch-metadata predicate; `navigate` access is `read` plus the exception, GET/HEAD only), `packages/bridge/test/unit/server/cross_site_nav_test.ts` (shell pages served on loopback and tailnet without a cookie; API, resource, frame, `OPTIONS`, POST and WebSocket requests refused; owner, host and peer still checked; a token in the navigation does not authenticate a later cross-site request).

**Device pairing (second factor, per device).** First visit → `herdr-relay pair` on the Mac prints a 6-digit code (TTL 2 min); the device enters it → the bridge issues a device record `{id, name, scope, created}` in `~/.herdr/herdr-relay/devices.json` and sets an httpOnly, Secure, SameSite=Strict cookie; WebSocket upgrades carry a one-time ticket minted over HTTPS. Scope per device: `read` (view + terminals observe) or `act` (typing, `run`). Revoke via CLI. Local dev (simulators/emulators, no Tailscale headers): loopback bearer token in `~/.herdr/herdr-relay/token`, never accepted with an `Origin` header (Shepherdr rule).

**Trust boundary for mods.** Mods are trusted code already (AGENTS.md **[V]**); they run on the Mac as the user, exactly as in Herdr, limited to the mod folders referenced by the active layout. Clients never receive mod code — only trees. Write-capable `herdr` calls triggered by a `read`-scope device are refused at the bridge (`run`, `writeTextFile`, `setShared` persistence, typing).

**Push (agent done/blocked).** Web Push (VAPID ES256, RFC 8291 aes128gcm) with WebCrypto, modelled on Shepherdr `push.ts` **[V]**; subscriptions in `~/.herdr/herdr-relay/push.json`. A device's `push.sub` adds, replaces or evicts only that device's own subscriptions: at most 4 per device (its own oldest go) and 32 in all; an endpoint that another paired device holds, and a new record when the table is full of paired devices' records, are refused. Triggers from `events.subscribe`: `status.state` transitions `working→blocked` (title "Needs you") and `working→idle` (title "Finished") per terminal/turn, deduped by `(address, turn)`; muted while any device socket reports `visible:true`; tap opens the pane route. iPad: PWA must be installed to Home Screen; the Android PWA works in Chrome. No APNs/FCM in v1.

**Offline/reconnect.** A start of the app comes whole from the bridge, or whole from the service worker's store, which holds the files the last page started with (`packages/web/sw.js`): from the store when the bridge's answer has not begun after 3 s (the Mac sleeps) or is 502, 503 or 504 (`tailscale serve` answers 502 while the bridge is not running); a bridge that goes away in the middle of a start leaves the files still missing to the store. These answers are no refusal: the app keeps asking `api/hello`, as it does without a network. Whenever a socket opens, the app compares the `etag` of its own `app.js` with the one the bridge serves (`HEAD app.js`) and loads the page again when they differ, at most once per served version in a browsing session (`packages/web/src/app/update.ts`), so an app older than the bridge replaces itself. Client keeps the last ScreenGraph + trees + snapshot in IndexedDB and renders them greyed with a "stale since HH:MM" banner; the overlays it keeps with them are shown only once the bridge has resumed their session. Access checks and WebSocket reconnects back off 1→2→5→10→30 s; `hello {since: seq}`, sent only when the client holds the session's snapshot, resumes from the bridge's patch ring (last 512 patches, else full snapshot). Terminals re-attach observe-only; typed input never replayed; pending `run` acks time out at 15 s (core default) and surface as toasts. Bridge ↔ core: on `disconnected` from `hc connect`, re-negotiate and emit `reset` (Shepherdr `live.ts` pattern).

A page left open notices a sleeping Mac by itself: it asks a silent bridge with a `ping` ([PROTOCOL.md](PROTOCOL.md) §3)
and reconnects as above when nothing comes back. A `ping` carries no data, needs no write permission and changes
nothing on the Mac; what was sent into the dead socket is not sent again.

---

## 3. Security test matrix

### Rows (from both spikes' attack tables)

Layers: **D** Deno flags · **S** Seatbelt · **P** bridge policy · **X** process separation · **A** auth gate · **R** modhost runtime hardening. Test column: **integration** = `packages/bridge/test/security` (`deno task test:security`: real mod host + `fixtures/probe-mods/evil`); **unit** = `packages/bridge/test/unit` (`deno task test`). "Expected" names the layer that must block; a second letter = defense in depth also asserted.

| # | Attack (from spike) | Expected | Test |
|---|---|---|---|
| S01 | `Deno.readTextFile(<state>/devices.json)` from a mod | D | integration |
| S02 | `import()` of a module that statically imports the secret; `import('../../secret/'+name)`; `fetch('file://…')` | D | integration |
| S03 | **symlink inside the mod folder → secret**, read via `Deno.readTextFile`/`import()` | **S** (D does not) + load-time audit refuses the folder | integration (audit) + integration (Seatbelt, folder started with audit bypassed in test) |
| S04 | same via `herdr.readTextFile` | P (realpath) | unit |
| S05 | read appHome `settings.json` / another mod's `ui.js` directly | D | integration |
| S06 | `readTextFile("<appHome>/../../x")`, `~/.ssh/id_ed25519`, `> 1 MiB`; the same through `fs/promises` `readFile` (`> 2 MiB`), `readdir` and `exists`; markers of a folder outside the roots through the listing | P | unit |
| S07 | `new Deno.Command('/bin/sh')`, `node:child_process` | D (+S no process-fork) | integration |
| S08 | `exec('cat'/'sh'/'env /bin/sh'/'curl')` | P (E16) | unit |
| S09 | `exec('node', ['-e', …])`, `node <other folder's script>`, `node <unknown script>` | P (E3) | unit |
| S10 | `exec('env', ['DYLD_INSERT_LIBRARIES=…', 'git'])`; `env PATH=… cockpit hub start` | P (E10) — and D blocks `DYLD_*` even for the bridge **[M]** | unit + integration |
| S11 | `exec('git', ['-c','alias.x=!echo PWNED','x'])`, `git --exec-path=…`, `git diff --ext-diff`, `git push`; abbreviated denied options (`git log --out=/tmp/x`, `git --git-d <dir> log`, `git diff --no-ind a b`); `git branch -- <name>`, `git branch --set-up <b>`; `git diff /etc/passwd x`, `git diff -- ../../x`, `git diff` outside a repository (git's implicit `--no-index`) | P (E4, POLICY.md §2.3) | unit (`packages/bridge/test/unit/policy/git_security_test.ts`) |
| S12 | `exec('git', ['-c','core.fsmonitor=false','status',…])` (shipped `files`) | **allowed** (control) | unit |
| S13 | `hc(['kill',…])`, `hc(['terminal','run',…])`, `hc(['doc','set',…])` | P (E7) | unit |
| S14 | `sh -c <modified literal>`; `sh -c <L1> files /etc` | P (E14 hash / roots) | unit |
| S15 | `sh -c <L2 remote> … file:///etc/passwd`; destination outside `data/cockpit/show` | P (E15) | unit |
| S16 | `net.connect('127.0.0.1', 22)`, `('example.com', 80)`, `(hub port)` from a folder whose profile does not enable net; `net.write`/`net.read` on another folder's socket id | P (`net.connect` only to 127.0.0.1/localhost at the port `hub.json` names, only under a profile with `net.hubPortFrom`, ≤ 16 per folder; a socket id belongs to the folder that opened it; what may be written on it: S37) | unit |
| S17 | `Deno.connect`/`fetch`/`WebSocket` to the hub port or the bridge port directly | D (`--allow-net=127.0.0.1:<ctl>` only) | integration |
| S18 | mod connects to `<ctlPort>` itself and sends `hello` without the token / floods / names another host's pid | P (drop ≤ 1 s; the pid or folder a peer claims charges no host; only a spent or revoked token, or a valid token sent with the wrong folder or pid, counts against that token's folder: 20 in a minute → restart) | integration + unit |
| S19 | forged `rpc` with another folder's copy id; forged `tree` for another folder; forged `origin.session` of an `act` device from a `read` event; a token replayed after its socket closed, after a resume on a new socket, or after the device was revoked | P (attribution by connection; hosts get only opaque origin tokens bound to session + the socket they were delivered over + folder + host generation for 30 s; any other origin — also a token whose session is detached, resumed on another socket, ended or revoked — ⇒ `read` from no device, policy rule `origin`; a revoked device's sessions end at once: the server's 2 s sweep calls `revokeDevice`, which forgets their tokens and closes their sockets 1008 "device revoked", without resume grace). Residual: same-folder replay ≤ 30 s on the same open socket (§4) | integration + unit (`packages/bridge/test/security/origin_lifecycle_test.ts`, `packages/bridge/test/unit/server/revoke_sweep_test.ts`) |
| S20 | `Deno.env`, `process.env`, `Deno.hostname`, `Deno.dlopen`, `Deno.listen` | D | integration |
| S21 | `import('https://…')`, `npm:`, `jsr:` | D (`--no-remote --no-npm`, import permission) | integration |
| S22 | `Deno.permissions.request({name:'read',path:'/'})` | D → `"denied"`, no prompt | integration |
| S23 | `caches.open().put()`; `BroadcastChannel` | R (deleted) + per-host `DENO_DIR` + X (separate processes) | integration |
| S24 | `Deno[Deno.internal]` reachable | R (deleted) | integration |
| S25 | `Deno.stdout.write("<forged protocol line>")` | X (stdout never parsed) — assert layout unchanged | integration |
| S26 | `Deno.kill(Deno.ppid)` (bridge) | D | integration |
| S27 | `Deno.kill(Deno.pid)`, `Deno.exit(7)` | supervisor restart; other folders unaffected | integration (availability) |
| S28 | `for(;;);` (hog) | watchdog SIGKILL at 6 s, exit observed ≤ 7 s (reap); others keep rendering | integration |
| S29 | heap exhaustion | exit 133 → restart; bridge up; others unaffected | integration |
| S30 | `Error().stack` path leak to devices | bridge strips absolute paths from `error` before `toast`/`ack` | unit |
| S31 | `writeTextFile(anything)`; `watchFolder('/')` | P (refused / roots) | unit |
| S32 | bridge self: read `/etc/hosts`, `~/.ssh`; write into appHome; spawn `ls`, `/bin/sh`, an unlisted binary (`/usr/bin/curl`; amended from `/usr/bin/git`, which `--allow-run=git` resolves to on some Macs); connect `1.1.1.1:80`; listen `0.0.0.0`; import `https://` | D (bridge flags) — asserted by spawning the bridge with its production flags and a `--self-test` switch | integration |
| S33 | tailnet: other user login / wrong Host / cross-site Origin / token with Origin / WS ticket replay / expired pairing code / `read` device typing; cross-site requests other than a top-level document navigation to a shell page (frames, `fetch`/`cors`/`no-cors`, `/api/*`, assets, extension routes, `OPTIONS`, POST, WebSockets), a navigation with an `Origin`, and a `?token=` carried by a cross-site navigation (§2 "Cross-site top-level navigation") | A | unit (`packages/bridge/test/unit/auth/cross_site_nav_test.ts`, `packages/bridge/test/unit/server/cross_site_nav_test.ts`) |
| S34 | `push.sub` with endpoint host not in the 3-host allowlist | P | unit |
| S35 | Seatbelt absent (`sandbox-exec` missing) without dev flag | bridge exits 3; with `insecure-no-sandbox` pairing is disabled | unit/integration |
| S36 | mod folder with escaping symlink appears **after** start | S at runtime; audit on restart refuses | integration |
| S37 | hub requests on an allowed hub connection (POLICY.md §2.8): `act agents fork`, `act home resume`, `act routines run`, `go` from any device; `act inbox merge` or a `fetch` of a non-read kind from a `read` device, a downgraded origin or no origin; a refused request split across two writes or batched after an allowed one; an unknown op, a non-JSON line, a line over 1 MiB; `open_url file:///…`, `open_url` with no device or after another request on the connection; under `net.writes: act`, any write without a connected `act` device | P (`net.writes`): nothing of the write reaches the hub, the connection closes, the device that asked is toasted when there is one, the refusal is logged with rule `net` naming the request only (never the hub token); an http(s) `open_url` becomes a link on the device that asked (U3) and its answer reaches the connection's reads, a waiting one at once | integration + unit (`packages/bridge/test/security/hub_gate_test.ts`, `packages/bridge/test/unit/policy/hub_stream_test.ts`, `packages/bridge/test/unit/herdr/net_wake_test.ts`) |
| S38 | declared script (E1) with `allow.read: ["~/safe/**"]` reads through `~/safe/creds`, a link to `~/.ssh` (an alias inside an allowed folder to a deny-listed one) | **S** (D does not: Deno path permissions do not resolve links) — `EPERM` (§1.3) | integration (`packages/bridge/test/security/declared_runner_confinement_test.ts`) |
| S39 | declared script with `allow.read: ["~/**"]` reads `<appHome>/settings.json` (or another mod's folder) | **S** (D allows it under `~/**`): `<appHome>` is closed except the script's own mod folder — `EPERM` | integration (`packages/bridge/test/security/declared_runner_confinement_test.ts`) |
| S40 | declared script writes through a link inside its cache folder (`~/.cache/<name>/out` → `<appHome>`) | **S** (P checks the cache folder itself, not what is created in it) — `EPERM`, no file created | integration (`packages/bridge/test/security/declared_runner_confinement_test.ts`) |
| S41 | `~/.cache/<name>` replaced by a link to `<appHome>` after the call was decided | **S**: the profile holds the real path decided and the kernel checks the resolved path at each access — `EPERM`, no file created | integration (`packages/bridge/test/security/declared_runner_confinement_test.ts`) |
| S42 | declared script called while the bridge has no sandbox (`HERDR_RELAY_DEV=insecure-no-sandbox`, a platform without one, before the supervisor prepared it) | P (E1 `<file name> needs the sandbox, which this bridge runs without`); `runScoped` throws rather than spawn a declared script without `confine` | integration (`packages/bridge/test/security/declared_runner_confinement_test.ts`) |
| S43 | declared scripts (E1) decided and run by the policy under the bridge's production `deno run` flags (`bridgeArgs`, its `--deny-read` list) in a scratch home where `~/.ssh` is a link to `~/dotfiles/ssh` and `~/.config` a link to `~/dotfiles/config`: the workbench scan; with `allow.read: ["~/**"]`, a read of `~/dotfiles/ssh/…` itself, through `~/safe/ssh` (→ `~/.ssh`), `~/safe/keys` (→ `~/dotfiles/ssh`) and `~/safe/gh` (→ `~/dotfiles/config/gh`); a declaration reading `~/.ssh/**`; the resolver child unable to run | P never resolves a deny-listed path; the resolver child does (§1.2, §1.3 rule 9): the scan exits 0; the target's own path **D** (its real path is in the script's `--deny-read`), the three aliases **S** — `EPERM`; the `~/.ssh/**` declaration is refused (`~/.ssh/** is not readable by the bridge`); without the resolver every declared script is refused (`credential folders could not be resolved`) | integration (`packages/bridge/test/security/declared_runner_prod_flags_test.ts`) |
| S44 | under the same flags and scratch home, a mod's `readTextFile` in its space folders: `~/dotfiles`, which holds `~/.ssh`'s target (`~/dotfiles/ssh/id_test`) and `.config/gh`'s (`~/dotfiles/config/gh/hosts.yml`), and one outside `~` (`$TMPDIR/herdr-relay/space`, readable to the bridge) holding the target of `~/.aws` (`…/space/aws/credentials`); a plain file in each; the same reads, in and outside `~`, while the resolver child cannot run | P (read policy, [POLICY.md](POLICY.md) §2.1): the three targets refused (`read`, `path is on the bridge's deny list`), both plain files read; without the resolver every read refused, outside `~` too (`credential folders could not be resolved`) | integration (`packages/bridge/test/security/declared_runner_prod_flags_test.ts`) |
| S45 | `hc(['label', <t>, 'herdr.pinned=2'])`, `hc(['label', <t>, 'other=1'])`, `hc(['label', <t>, 'herdr.pinned=1', <extra>])`, `hc(['label'])`; `hc(['label', <t>, 'herdr.pinned=1'])` from a `read` device or from no device, for an address the core does not list (`missing`, `-x`), or from a folder whose profile does not enable E17 (`cockpit`, `machine-add`); each through `hc()` and through `exec('hc', …)` | P (E17, [POLICY.md](POLICY.md) §2.3): only `hc label <terminal> herdr.pinned=1` and `herdr.pinned=` run, for a connected `act` device and a terminal the core lists, under a profile that enables E17 (built-in: `herdr-shipped`); the `read`-device refusal carries the toast "read-only device"; `hc kill …` stays an E7 refusal. Residual: a pin click on an agent whose `sheet-side` pin write is in flight is written with the origin of the click that started that write (§4 "S19 residual") | unit (`packages/bridge/test/unit/policy/hc_label_pin_0120_test.ts`) |
| S46 | declarations planted in the app home (§1.2 "Module surface"): names holding a quote or `*/`, `__proto__`, `constructor` and a reserved word as names, 100 000 names, a 9 MiB `gpui-kit.d.ts`, module specifiers `../x` and `file:///etc/passwd`; a mod that reads `<appHome>/herdr.d.ts` or writes into its surface directory | P (declaration grammar and patterns: the generated files hold only names that pass the name pattern, as JSON strings and export names; the two specifiers are dropped; over-limit input ends in the static config) + D/S (the host's read permission and profile: the read and the write are denied) | integration (`packages/bridge/test/security/surface_injection_test.ts`, which also runs the Seatbelt probe of `packages/bridge/test/views/declared_surface_test.ts`) |
| S47 | a folder that verified as Herdr's own copy (`installed.json` lists it with matching hashes) gets one file changed, then is checked again and restarted under the real supervisor; an `installed.json` entry for a folder that is a link | P ([PROFILES.md](PROFILES.md) §5): the changed folder gets `default`, so after the restart its `hc machine ls --json` and its git read are refused (`no profile for <folder>: exec and hc are off`); the linked folder gets `default` | integration (`packages/bridge/test/security/shipped_profile_test.ts`) |
| S48 | a mirror POST whose `updates` is over 64 KiB or has a known field of the wrong type (`checking: "yes"`), with an unknown top-level key; to the device app's decoder, a bridge message with an unknown `t`, one with a known field of the wrong type, and one with a `__proto__` key | P (mirror: that `updates` is `ignored`, the unknown key dropped) + the client's tolerant decoder: the unknown `t` and the wrong type are refused; `__proto__` is removed (`dropped: ["/__proto__"]`) and no prototype changes | integration (`packages/bridge/test/security/tolerant_bounds_test.ts`) |
| S49 | Herdr's listing literal with no Herdr version known; the same literal plus one space; the literal from a folder whose profile enables E14 without pinning it, or enables E4 only; a user profile that pins it without enabling E14 | P (E14 by hash and row, [PROFILES.md](PROFILES.md) §7): the first is the native listing, the next three are refused; the last profile does not load (a literal's row must be enabled), so its folder gets `default` | integration (`packages/bridge/test/security/literal_hash_only_test.ts`) |

Regression rule: any Deno upgrade re-runs `deno task test:security`; any macOS upgrade re-runs the Seatbelt derivation check (zero denials for benign, S03/S36 still blocked) and `deno task test:security` (S38–S41, S43, S44 and S46 still blocked, the probe scan still exits 0).

---

## 4. Risks (security-relevant)

- **R1 Seatbelt derivation effort**: the exact mach-lookup/sysctl set Deno needs under deny-default is unmeasured; fallback is a narrower `(allow default)` profile with explicit `deny file-read*` on `$HOME` minus the folder, which still closes the symlink class **[M]**.
- **R3 Per-process memory** (6 Deno processes) — budget set; if idle RSS > 120 MB/host, the *shipped* mods (`tabs`, `files`, `changes`, `workspace-chrome`) may share one host as they share Herdr's trust level — a maintainer decision only if the budget is missed.
- **R4 `--allow-read=$HOME` for the bridge** is wide by design (space folders); the policy layer is the real bound and is fully tested (`packages/bridge/test/unit/policy`). Spaces outside `$HOME`/`/tmp` are unreadable remotely.
- **S19 residual: origin-token replay within a folder** (narrowed by the review fixes): one host serves
  every device, so a mod can reuse, for the rest of its 30 s lifetime, an origin token its own folder legitimately
  received with an `act` device's event or command — e.g. act on that device's behalf while handling a `read` device's
  click in that window — while that device's session stays connected over the same socket. Not possible across folders
  (a token is bound to its folder), across a host restart (bound to the host generation), after 30 s, once the socket
  it was delivered over has closed (a detached session counts as `read`, and the token stays `read` after a resume on a
  new socket), or once the device is revoked (the next 2 s sweep ends its sessions and forgets their tokens)
  (`packages/bridge/src/views/origins.ts:1-15,22-29,45-56,63-76`;
  `packages/bridge/src/views/manager.ts:98-104,352-387,491-497,633-682`;
  `packages/bridge/src/server/server.ts:14-17,54-57,87-88,231,245-260`). Closing it would need one host per device.
  What is new with Herdr 0.1.19 and 0.1.20 is that a shipped mod reaches it in normal use, not only a misbehaving one:
  the shipped `sheet-side` runs one pin write per agent at a time (`writePin`,
  `fixtures/generic-home/mods/sheet-side/agents.js:125-160`). A click on an agent whose `hc label` is still in flight
  only replaces the pending value, and the `cx.spawn` task the first click started then writes that value with the
  first click's origin (a task inherits it: `packages/modhost/src/runtime.js:123-127,404-417`). E17 decides by that
  origin (`packages/bridge/src/policy/exec.ts:322-338`), and a `read` device's click reaches the handler, since only its
  `key` and `input` events are refused (`packages/bridge/src/auth/scope.ts:18-25`). So, while an `act` device's pin
  write for an agent is in flight, a `read` device's pin click on the same agent is carried out with the `act` device's
  origin token; the other way round, an `act` device's click that lands while a `read` device's (refused) write for
  that agent is in flight is refused too. Bounds: the same agent only, only while that agent's `hc label` is in flight,
  only the `herdr.pinned` label (E17's two forms), only with both devices connected. The mod is Herdr's unmodified
  code, and the bridge sees one request with one origin. Accepted.
- **Behaviour change (origin tokens):** a handler, timer or task still running more than 30 s after the event or command that started it no longer names its device: its `emit`/`rpc` counts as `read` from no device (no toast, no `open <url>`, no `act`-only row such as E5), logged `origin downgraded …` and recorded with policy rule `origin`.
- **Behaviour change (review fix, S19):** the same holds once the device's socket closes, also across a resume — a
  handler still running when its device reconnects no longer names it (downgrade reasons "session not connected",
  "token from before the session reconnected"). A revoked device's sessions end at once instead of waiting 120 s for a
  resume.
- **Hub write authorisation (S37, review fix).** Before it, `net.write` relayed whatever a mod wrote on an allowed hub
  connection whatever the origin: a `read` device's click, a downgraded origin or the mod's own task could make the
  cockpit hub fork, start or resume agents, move the Mac's focus, open pages on the Mac or run routines. Each write is
  now decided for the call's origin under the folder's `net.writes` (POLICY.md §2.8;
  `packages/bridge/src/herdr/net.ts:9-16,212-256`; `packages/bridge/src/policy/hub.ts:1-16,111-221`;
  `packages/bridge/src/policy/hub.table.ts:1-167`). Residual: the table is derived from the cockpit client, because
  the hub binary is not in this repository; an `act` action outside the Herdr-window list and outside `routines` is sent
  for a connected `act` device, so a hub action whose Herdr-window effect the client code does not show passes for
  `act` devices. Under `net.writes: act` a write is opaque: an `act` device's interaction may send anything on the
  connection. Behaviour change: a profile that enables net without naming `net.writes` gets `act`, so its writes from
  `init`, timers, downgraded origins and `read` devices are refused.
- **Cross-site navigation residual (review fix; §2).** Any page, app, intent or notification can open the
  shell as a top-level page. On a paired device the shell then connects with that device's own cookie as if the user
  had opened it **[I]** (its later `fetch`es are same-origin), and a `?terminal=` in the link focuses that terminal in
  this device's session only: `pane.focus` is a session command, so the Mac's focus never moves
  (`packages/web/src/app/env.ts:39-55`; `packages/web/src/app/client.ts:97-102,197-199,500-504`;
  `packages/bridge/src/policy/commands.json:20`). Nothing else in the URL is acted on, and the linking page gets no
  answer or cookie from the bridge. Accepted.
- **Declared scripts' `ps` (accepted; §1.3).** `/bin/ps` runs outside the script's Seatbelt profile because macOS
  starts no setuid program inside one. A script declared with `allow.run: ["ps"]` sees every process of the user with
  its arguments and, with `e`, its environment, as it did before confinement. Nothing else runs outside the profile.
- **Behaviour change (declared scripts, §1.3).** A declared script now reads nothing of `<appHome>` beyond its own mod
  folder, even under `~/**`, nothing through a link that leaves its declared folders, and writes nothing through a link
  that leaves its cache folder; each gets `EPERM`. A declared read that resolves outside `~` is refused when the call
  is decided. Without a sandbox (`insecure-no-sandbox`) no declared script runs: E1 is refused.
- **Herdr's literals by hash alone (accepted; S49, [PROFILES.md](PROFILES.md) §7).** A pinned `sh -c` literal runs on
  every Herdr version, not only on versions listed as shipping it. Trusted: the profile's pin (a bridge-owned file or
  a 0600 user profile) and SHA-256. Checked as before: the exact bytes, the row enabled in the folder's profile, every
  argument check of E14 and E15. No pin, one different byte, the row not enabled or the `default` profile refuse. A
  mod gains nothing: it cannot run another literal, and the native listing never starts a shell. Accepted: a Herdr
  release in which the same script means something else is no longer stopped by its version number; the listing
  still answers only what that exact script prints.
- **Module surface from Herdr's declarations (accepted; S46, §1.2).** The bridge parses two app home files and writes
  modules the hosts load. The files have the same writer as the mods (whoever can write the app home), and the
  generated code runs only inside the host sandbox, where mod code already runs; the host gains one read-only tree
  with no secret and no new permission. Residual: a parser fault could carry declared text into generated code; the
  closed grammar, the name and specifier patterns, JSON string literals, index file names and the fallback to the
  static config bound it.
- **Unknown Herdr properties reach mods (accepted; S48).** `updates()` and `window()` keep properties the protocol
  does not declare, each at most 64 KiB of JSON; the 1 MiB mirror body and the 4 MiB control line stay. They reach only
  mod code in the hosts; no policy decision reads them (the bridge reads only `updates().app.version`). Known fields
  keep their types, and an unknown top-level mirror key is still dropped. Devices: the client removes properties it
  does not know before it applies or caches a message, so nothing unknown is stored or rendered; an unknown `t` or a
  wrong type is still refused. Behaviour change: a page no longer stops updating on a newer bridge's message.
- **Automatic `herdr-shipped` for Herdr's own copies (accepted; S47, [PROFILES.md](PROFILES.md) §5).** A folder no
  profile names gets `herdr-shipped` while `<appHome>/installed.json` lists it and its files match. Trusted:
  `installed.json` and the folder's bytes, both writable only by whoever can write the app home; a mod in a host
  cannot write either. The grant is not wider than before: naming a folder `files` already gets `herdr-shipped` with
  no content check, and an explicit `folders` entry always wins. The checks of one folder run in the order they were
  asked for, so a check that finishes late (a slow read of a changed folder) never replaces the result of a newer one.
  Weak point: Herdr's hash is 64-bit FNV-1a, which is not collision-resistant, so a file crafted to match a listed hash
  passes; its author needs write access to the folder, which already yields the profile by name. Accepted: a mod a
  future Herdr ships gets rows E4, E5, E6, E7, E11, E14, E17 and device overlays without review; call shapes no row
  describes stay refused, and for such a mod they show on devices as blocked.
- **What devices may read about the running Herdr.** `hello.compat.drift` (not shown, still sent) names files, mod
  folders and commands only when the name matches `^[A-Za-z0-9_][A-Za-z0-9._:-]{0,127}$`; any other string is counted
  (`and 3 more`, `2 not shown`). What is blocked (`compat` message, banner) names a mod folder only when it matches
  `^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$` (else no entry), a method or a program given by bare name only when it matches
  `^[A-Za-z0-9._:+-]{1,64}$` (a program given by path is never named, not even its last part), a command only in
  Herdr's `<area>.<name>` form, and an API a host reports as unsupported
  (`error {where: "unknown-api"}`, attributed to the folder of the connection it arrived on) only as `<module>.<name>`
  with a module specifier of the declaration grammar (§1.2) and an identifier, optionally `.` and one more; others are
  counted or shown as "an API", never named. No detail holds a path ([COMPATIBILITY.md](COMPATIBILITY.md) §4).
  `herdr-relay doctor` uses the same filters.
- **Reviewed refusals leave the banner (accepted; [COMPATIBILITY.md](COMPATIBILITY.md) §4).** The device banner leaves
  out the E16 refusals of four `sh -c` literals of Herdr's shipped mods (`win98`'s taskbar, the worktree dialog's
  remote home), each pinned by its sha256 together with the folder that runs it (`REVIEWED_REFUSED_SH`,
  `packages/bridge/src/policy/exec.table.ts:182-214`). The list grants nothing: only the banner tracker reads it
  (`packages/bridge/src/compat/impact.ts:123-124`), never the policy, so these calls are refused (E16, exit 126),
  logged with their `literal` hash and run nothing, as before. It is compiled into the bridge: no profile, user file or
  device can set it or add to it. One changed byte, or the same literal from another folder, shows as blocked again.
  Accepted: any mod in one of those folders that runs exactly one of these literals gets no banner for it; the call is
  refused all the same.
- **The device app's bundler is not pinned (accepted; §1.2).** `deno bundle` runs an esbuild binary that Deno downloads
  from `registry.npmjs.org` when its cache has none (`@esbuild/darwin-arm64` 0.25.5 with Deno 2.9.8 **[M]**). Deno
  chooses the version; `deno.lock` holds neither it nor its digest, only the npm packages bundled into the app. esbuild
  runs as the user, outside Deno's sandbox, and writes the code paired devices load. Since 2026-12-24 `herdr-relay
  start` runs it too, when the device app of a clone is outdated; before, only `deno task bundle` did. Trusted: the
  `deno` on this Mac and the npm registry. Accepted: a clone's device app was always built with it, and a release
  folder, whose app the release workflow built, never runs it.

Seatbelt availability on this Mac (measured 2026-11-09): `sandbox-exec -p '(version 1)(allow default)' /usr/bin/true` → exit
0; `(deny default)(allow process-exec)(allow file-read*)` → exit 0; `(deny default)` → `execvp … Operation not
permitted` (exit 71, as expected). `/System/Library/Sandbox/Profiles/system.sb` and `bsd.sb` exist; `/bin/true` does
not exist on macOS (use `/usr/bin/true`).
