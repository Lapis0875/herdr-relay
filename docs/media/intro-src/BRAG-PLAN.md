# brag plan: herdr-relay — "your layout, on every screen"

Route: `/brag` on Claude Opus 5.5 → its bundled `/brag-slim`, built with HyperFrames (the README intro's source is a
HyperFrames project, and `hyperframes check` is this delivery's gate). No voice.
Options: tone `default`, format `landscape` 1920×1080, 30 fps, about 20 s, music and SFX on, English text.

## Answers

- **What is it?** herdr-relay runs next to the Herdr app on a Mac and puts Herdr's window — the same layouts and mods —
  on an iPad, a phone or a browser, rearranged for each screen.
- **Who is it for?** People who run coding agents in Herdr and want to watch and steer them away from the desk.
- **What sets it apart?** It does not ship its own mobile UI: it renders the layout you already use in Herdr, Herdr's
  `main` or one you built (here: lazuli, a layout mod by the herdr-relay author), from the same mods.
- **Most impressive claim it can back:** one layout file, three screens: switch the layout and every device follows.
- **Visual hook:** a desktop coding tool's own sidebar and split terminals, recomposed on a phone.
- **Real UI shown:** every screen is a real render of the bridge (current code, fresh device bundle) against a synthetic
  fake core and a scratch HOME: Herdr's `main`, and lazuli's Work view and Changes panel; Mac = the desktop-size render
  (the relay's own device button hidden, macOS window lights added), iPad 1180×796 pt under its status bar, phone
  402×786 pt between status bar and home indicator. Two real taps: lazuli's Changes rail icon on the iPad (before,
  "Loading changes…", after) and the Agent segment on the phone.
- **Not shown (do not render properly on the relay today):** lazuli's Plan tab, Home view, Review and Files panels;
  Herdr's `win98`. Copy claims only what the frames show.
- **Placeholder data:** spaces atlas/api/docs, three agents, fictional shell and agent transcripts, a fictional git
  diff. No real names, paths, hosts or terminal content.
- **Share caption:** "Your Herdr layout — Herdr's own or one you built — on your iPad and phone. herdr-relay renders
  it from your Mac."

## Angle

The layout is the hero, not the bridge. Open on the surprise (Herdr's desktop sidebar and split terminals on a phone),
pull back to three screens, then switch the layout file once and watch every device follow. Two real taps prove it is
live UI, and the end card states the promise.

## Look

- Ground: the README preview's light studio sweep, radial `#f4f5f7` → `#e3e6ea`; the layout switch floods it to a pale
  lapis `#eef2fb` → `#d8e0f1` (lazuli's own accent family, `#5b8fe0`).
- Ink `#16181d`, quiet `#4a505c`; accent `#2a6bcc` (the relay's guide blue darkened for a light ground), used on
  "herdr-relay" and the end mark only.
- Type: Geist (the device app's UI face) 600; hook 84 px, lines 60 px, end mark 140 px; JetBrains Mono (the app's
  terminal face) 500 for the layout-file chip, 26 px.
- Devices: Mac window 1440×900 with 14 px radius and 12 px window lights; iPad black-glass bezel 18 px, 38 px radius;
  iPhone from the stageshow kit. Soft drop shadows, no glow, no grain.
- Banned: dark void ground, glow/bloom/particles, glass cards, mockups or invented UI, every line fading up the same way,
  text moving while read, any frame with an error banner, "No plan folder", "not supported remotely", "no profile",
  an absolute path, the compat banner or Clippy.

## Music and beat grid

`happy-beats-business-moves-vol-1-by-ende-dot-app.mp3` (Sascha Ende, ende.app, CC BY 4.0), from 0 s, volume 0.35,
1 s fade-out at 19 s. 120 BPM: beats at 0.04 + 0.5·k s (librosa and the bundled cue preset agree; strong cues at
16.02–17.52 s). Every cut and big move starts on a beat; the layout switch on beat 12 (6.04 s), the end mark on the
strong cue at 17.04 s.

Music cue guidance (preset `cues/happy-beats-business-moves-vol-1-by-ende-dot-app.music-cues.json`): steady bed from
the first bar; reveal candidates 17.02, 17.52, 18.52, 20.02 s; used as hints only.

## Storyboard (20.0 s = 600 frames)

| # | Time (s) | Shot | On-screen text | Sound |
|---|---|---|---|---|
| S1 Hook | 0.00–2.54 | The phone, large on the right, shows Herdr's `main` recomposed for a phone (real render); it lands from below. | "Your Herdr layout," / "on your phone." (left, per-word blur-in, 0.2 s and 0.85 s) | music in |
| S2 Reveal | 2.54–6.04 | Pull back on beat 5: the phone shrinks to the right, the Mac window and the iPad arrive; all three show `main`. Chip over the Mac: `layouts/main.json`. | "herdr-relay brings it from your Mac." (2.9 s → 5.9 s) | card slide at 2.54 |
| S3 Switch | 6.04–10.04 | On beat 12 the chip rolls to `layouts/lazuli.json`; a wipe runs across the Mac, iPad and phone (0.08 s apart) to lazuli's Work view; the ground floods to pale lapis. | "Herdr's layout, or your own." (6.5 s → 9.9 s) | soft impact at 6.04 |
| S4 iPad | 10.04–13.54 | The iPad comes forward; a finger taps lazuli's Changes rail icon on beat 23 (11.54 s); "Loading changes…" for 3 frames, then the real diff. | "Tap through it on the iPad." (10.5 s → 13.4 s) | tap click 11.54 |
| S5 Phone | 13.54–16.54 | The iPad steps back, the phone comes forward with lazuli's Work view; a finger taps the Agent segment on beat 30 (15.04 s); the agent's terminal shows. | "Rearranged for the phone." (14.0 s → 16.4 s) | tap click 15.04 |
| S6 End | 16.54–20.00 | The three screens settle small along the bottom (lazuli). Mark `herdr-relay` wipes in on the strong cue 17.04 s, tagline at 17.4 s, address at 17.8 s; holds to 20.0 s. | "herdr-relay" / "Your layout, on every screen." / "github.com/Lapis0875/herdr-relay" | soft bell 17.04, music fades 19–20 |

Scene durations: 2.54 + 3.50 + 4.00 + 3.50 + 3.00 + 3.46 = 20.0 s.

## Deliverables

`brag-output/brag.mp4` (poster baked as frame 0), `brag.jpg`, `share-copy.txt`; the README intro in `docs/media/`
(`intro.mp4` with music, 1920×1080 H.264 ≤ 3 MB; `intro.gif` 960×540 silent ≤ 5 MB; `intro-poster.png`;
`intro-src/` = this composition with its assets and license files).
