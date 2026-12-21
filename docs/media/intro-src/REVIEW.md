# REVIEW: herdr-relay intro ("your layout, on every screen")

Made with `/brag` (its `/brag-slim` route) in HyperFrames; plan and storyboard: `BRAG-PLAN.md`. 23.0 s, 1920 x 1080,
30 fps, music and sound effects.

## How the screens were captured

Every product screen is a real render of the bridge, run from a copy of the current tree with a freshly built device
bundle, on a free loopback port, against a synthetic fake core (a stand-in `hc connect` serving placeholder spaces,
agents and ANSI screens) and a scratch HOME (Herdr 0.1.21's shipped app-home files from `fixtures/generic-home`, plus
copies of the lazuli and lazuli-plan mods, and of Flockbook's layout, mod, themes and keys from its repository at commit
f8964e5; its sidecar was not installed). No real terminal, no real Herdr data, no tailnet.

- Mac: the device app's desktop-size render at 1440 x 900, the relay's own device button hidden (the Herdr window has
  none); the window lights are the stageshow kit's.
- iPad: the device app at 1180 x 796 pt under a 24 pt status bar; phone: 402 x 786 pt between the kit iPhone's 62 pt
  status bar and its home indicator.
- Layouts: Herdr's `main`, then lazuli (`shared.json` switched on the scratch home; lazuli's Work view opened by a tap),
  then Flockbook (on the Mac and iPad its sidebar toggle and Overview, on the phone its Tab segment, each opened by a
  real tap and captured settled).
- Two taps shown with a finger: lazuli's Changes rail icon on the iPad (before, "Loading changes...", the diff; 3 frames
  of loading as measured) and the Agent segment on the phone. The finger is the registry's `touch-indicator`, one copy
  per device.

## Not shown

These do not render properly on the relay today, so they are left out of the video:

- lazuli's Plan tab (lazuli-plan): it always says "No plan folder", even with a plan present, because its `sh -c` probe
  is refused by the policy (no profile for the folder) and its next step, `python3 plan_loop.py`, is not an exec row any
  profile can enable.
- lazuli's Home view: "Could not read the agents your Mac saved" (`fs/promises.exists` is not supported in the mod
  host); on a phone the Home board's sections overlap and wrap letter by letter.
- lazuli's Review and Files panels: Review says "Not a git repository" and prints the folder's absolute path; Files
  says "no profile for lazuli: exec and hc are off" (git and the listing need a profile).
- Herdr's `win98`: default-colour terminal text is invisible (the theme's `colors.foreground` #000000 is used for the
  terminal on its #000000 pane, without the mirror mod's exact theme); Clippy opens as a sheet with a scrim over the
  whole layout and its Close does not close it; a compat banner reads "win98 uses exec sh, which herdr-relay does not
  allow".
- Flockbook's Chat (its default screen, on every device): "The conversation could not be loaded", because the mod
  reads conversations through its native sidecar, which it runs by absolute path (`<app home>/flockbook/bin/...`): the
  policy refuses that for every folder (no exec row runs a program by path), and its config reads under
  `<app home>/flockbook/` are outside the readable folders.
- Flockbook's History: "Update the Flockbook helper to see the history" (it needs the same sidecar).
- Flockbook's Overview on a phone: the detail column wraps letter by letter and the cards lose their titles.
- Flockbook's Needs you on a phone: the list renders, but its detail pane is pushed off the right edge.

## Sound

Music: the first 23 s of "Happy Beats / Business Moves Vol. 1" by Sascha Ende (ende.app, CC BY 4.0), 1 s fade-out,
volume 0.35. Effects (Kenney, CC0) on the beat grid (120 BPM): pull-back, the two layout switches, the two taps, the
end mark. The delivered files are mastered after render (gentle compression, limiter, -14.8 LUFS integrated,
-1.9 dBTP). Measured, not heard: `earshot critique` 23 of 23 metrics in range.

## Measured

- `hyperframes check`: ok, 0 errors. Warnings kept: `css_transition_used` x3 and `negative_z_index` (the kit CSS copy;
  inert, the scenes force `transition: none`), `timeline_track_too_dense` (lines.html, 9 timed lines).
- Snapshots at every scene, at both sides of each seam, and frame by frame around both taps; decoded frames of the
  rendered file. ffprobe: 23.000 s, 690 frames, 30 fps; frame 0 is the poster (the end card).
