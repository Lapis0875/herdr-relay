# herdr-relay

[한국어](README.ko.md)

[![herdr-relay intro](docs/media/intro.gif)](docs/media/intro.mp4)

*23 seconds, with music: Herdr's own `main` layout, a custom one (lazuli) and an installed one (Flockbook) on a Mac, an iPad and a phone, switched in turn and tapped through on the iPad and the phone. Real herdr-relay renders of placeholder content; click for the MP4 with sound.*

herdr-relay puts your [Herdr](https://herdr.dev) window on your phone and tablet. It runs on the Mac next to Herdr,
renders the same layouts and mods there, and serves them over your Tailscale network to a web app you add to the home
screen. You see your spaces, tabs, agents and terminals, rearranged for a small screen, and you can act on them: switch
views, run a mod's commands, type into a terminal, and get a push notification when an agent finishes or needs you.

The mods themselves are not changed and never leave the Mac. Each mod folder runs in its own sandboxed process; devices
receive only the element trees the mods draw, and every file, process or network request a mod makes is checked by the
bridge first.

## Status and limitations

herdr-relay is at **0.1.0**, the first public version.

- **macOS only.** The mod sandbox is macOS Seatbelt. Linux (bubblewrap) is planned; Windows is not supported
  ([docs/PLATFORMS.md](docs/PLATFORMS.md)).
- **Tailscale only.** Devices reach the Mac through `tailscale serve` on your tailnet. Funnel (public internet) is
  refused, and there is no reverse-proxy mode yet.
- **Tested with Herdr 0.1.14, 0.1.15, 0.1.16, 0.1.20 and 0.1.21.** Other versions run with every check still in
  place; devices show a banner only when something is blocked on them ([Compatibility](#compatibility)).
- Devices see the Mac's terminals at the Mac's size. Viewing a terminal never resizes it on the Mac; typing into it
  may briefly resize it, because of a herdr-core attach limitation
  ([docs/PROTOCOL.md](docs/PROTOCOL.md) §1, "Typing into a terminal").
- Structural changes (creating worktrees, adding machines and similar) stay on the Mac; devices are told so.

## Requirements

| | Version |
|---|---|
| macOS | the sandbox profile was derived on macOS 27; on another version, run its check ([docs/INSTALL.md](docs/INSTALL.md) §8) |
| [Deno](https://deno.com) | 2.9 or newer |
| [Herdr](https://herdr.dev) app | 0.1.13 or newer (tested up to 0.1.21), with `herdr-app` and `hc` on `PATH` |
| [Tailscale](https://tailscale.com) | the macOS app, logged in, with MagicDNS and HTTPS certificates on |
| Devices | iPhone or iPad with Safari, or Android with Chrome, on the same tailnet |

## Install

The full guide is [docs/INSTALL.md](docs/INSTALL.md): release tarballs, starting with Herdr or at login with launchd,
upgrades and uninstalling. From a clone:

```sh
git clone https://github.com/Lapis0875/herdr-relay.git
cd herdr-relay
deno install --frozen
deno task --cwd packages/web fonts     # the bundled fonts
deno task bundle                       # the device app (optional: the first start builds it)
ln -s "$PWD/packages/bridge/bin/herdr-relay" ~/.local/bin/herdr-relay
herdr-relay doctor                     # checks Deno, the sandbox, Tailscale and Herdr
herdr-relay install-mod                # the mirror mod: exact theme, fonts and focus on devices
herdr-relay autostart on               # the mirror mod starts the bridge while Herdr runs
```

Add the entry `install-mod` prints to the layout Herdr shows. The bridge runs one of three ways: started with Herdr
(autostart, once that entry is shown), in a terminal with `herdr-relay start`, or at login as the launchd agent
([docs/INSTALL.md](docs/INSTALL.md) §9). With it running:

```sh
herdr-relay serve                              # publish it on your tailnet
herdr-relay pair --scope act --name "iPad"     # a one-time code for one device
```

Open `https://<mac>.<tailnet>.ts.net/herdr-relay/` on the device, enter the code, and add the page to the home screen.
A Homebrew formula is prepared in `packaging/homebrew/` but not published yet.

## Your own mods: profiles

Herdr's shipped mods (24 from Herdr 0.1.19 on) come with built-in profiles, and a mod a later Herdr ships gets the same
one while its files are exactly the ones Herdr installed. A mod folder that no profile names may read its own files
and the space folders, and nothing else: its `exec`, `hc` and network calls are refused, and it still renders. To let
your own mod run what it needs, write a policy profile, a small JSON file naming the folder and the request types it
may use. If the mod runs scripts of its own, the profile declares each one: the subcommands a device may start and
what the script may read, write and run, or the message a device gets instead. [docs/PROFILES.md](docs/PROFILES.md)
explains the fields, the limits and how to test a profile; a personal profile stays in
`~/.herdr/herdr-relay/profiles`.

## Security

- Only the Tailscale account that owns the Mac is let in, and only from devices paired with a one-time code. Each
  device is paired as `read` (view only) or `act` (also typing and commands), and can be revoked at any time.
- Devices never receive mod code. Each mod folder runs as its own unprivileged Deno process under a macOS Seatbelt
  profile, and the bridge decides every `exec`, `hc`, file read and network connection with argument-level rules.
- Herdr treats mods as trusted code, and so does herdr-relay: it limits what a device can make a mod do, but it does
  not make a hostile mod safe to install.

The threat model and how to report a vulnerability: [SECURITY.md](SECURITY.md). The full model and its test matrix:
[docs/SECURITY.md](docs/SECURITY.md).

## Compatibility

| Herdr app | Status |
|---|---|
| 0.1.21 | tested |
| 0.1.20 | tested |
| 0.1.17 to 0.1.19 | supported, not tested |
| 0.1.16 | tested |
| 0.1.15 | tested |
| 0.1.14 | tested |
| 0.1.13 | supported, not tested |
| older than 0.1.13 | unsupported; the bridge still runs |
| newer than 0.1.21 | not tested yet; runs with every check in place |

A version that was not tested runs under the same policy. Mods may import every name it declares (one the bridge
cannot provide fails only where it is called), and data it adds reaches the mods; new commands and new call shapes
stay refused until herdr-relay classifies them, so it never widens what mods may do. Devices show a banner only while
something is blocked on them: commands not classified yet, or one of Herdr's own mods that did not load, made a call
herdr-relay refuses or uses an API herdr-relay does not support yet. How the running Herdr differs from the tested
versions is in `herdr-relay doctor` and the bridge log. Details: [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).

## Documentation

| Document | Contents |
|---|---|
| [docs/INSTALL.md](docs/INSTALL.md) | install, run, upgrade, uninstall |
| [docs/DEVICES.md](docs/DEVICES.md) | device classes, pairing, operations |
| [docs/PROFILES.md](docs/PROFILES.md) | policy profiles for your own mods |
| [docs/SECURITY.md](docs/SECURITY.md) | process model, sandbox, security test matrix |
| [docs/POLICY.md](docs/POLICY.md), [docs/PROTOCOL.md](docs/PROTOCOL.md) | exec and file policy; wire protocols |
| [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md), [docs/PLATFORMS.md](docs/PLATFORMS.md) | Herdr versions; operating systems |
| [RECIPE.md](RECIPE.md) | the mirror mod |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## License

Copyright 2026 Lapis0875. Licensed under the [Apache License 2.0](LICENSE). Third-party components and their licenses:
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
