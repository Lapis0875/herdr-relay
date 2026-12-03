// herdr-relay-mirror: tells the herdr-relay bridge on this Mac what this Herdr window shows, so phones and
// tablets look and behave like it, and, only when autostart is on, starts the bridge while it is not answering.
// It draws nothing: place it as a floating block (see RECIPE.md).
//
// What it sends: the values of theme(), settings(), fonts(), layout(), focused(), panes(), updates(),
// window(), commands(), keys() and every shared() key, plus `relayMod` (this build's version), as one JSON
// POST to http://127.0.0.1:<port>/herdr-relay/mirror with `Authorization: Bearer <token>`.
// - <port>: `~/.herdr/herdr-relay/mirror-endpoint.json` `{ port }`, written by the bridge while it runs.
//   No file: the bridge is not running, nothing is sent.
// - <token>: `~/.herdr/herdr-relay/token`, the bridge's loopback token. No file: nothing is sent.
// - shared keys: the ones in `shared.json` (and `layout`), each read live with shared(key).
// When: Herdr re-renders this copy on every live change; a burst becomes one POST 250 ms later, and only
// when the snapshot changed. Every 10 s it re-sends an unchanged snapshot older than 5 s, so the bridge
// knows the window is still there (it marks the mirror stale after 30 s without one).
//
// Autostart (opt-in): only while `~/.herdr/herdr-relay/autostart.json` exists (written by `herdr-relay autostart on`,
// removed by `herdr-relay autostart off`, validated by autostart.js) and a POST finds no bridge (no port file, no
// token, or the connection failed), it runs exactly one program, with `launcher` and `path` from that file:
//   /usr/bin/env PATH=<path> /bin/sh <launcher> autostart run
// That command starts the bridge in the herdr-core terminal `herdr-relay`; the bridge stops itself after Herdr quits,
// so this mod never stops it.
// - Files read: the three above, plus `autostart.json`, only while the bridge is not answering.
// - It runs nothing without that file, without a window (`herdr-app check`), once the bridge answers at all (any
//   HTTP status), after a POST that only timed out, or while a start is in flight (cut off after 60 s).
// - The 10 s heartbeat drives retries (AutostartRetry in autostart.js): within one outage, attempts are 15 s, 30 s,
//   60 s, 120 s, then 300 s apart, and the third attempt also posts a warning toast. An answer from the bridge ends
//   the outage: the count and the gap are cleared, and a start still running then changes neither. 3 s after a start
//   that exited 0 it sends the snapshot again.

import { div, View } from "gpui-kit";
import {
  appHome,
  commands,
  exec,
  focused,
  fonts,
  home,
  keys,
  layout,
  notify,
  panes,
  readTextFile,
  settings,
  shared,
  theme,
  updates,
  window,
} from "herdr";
import { AUTOSTART_FILE, autostartConfig, AutostartRetry } from "./autostart.js";

/** This build; keep equal to mod.json's "version". */
const RELAY_MOD = "0.2.0";
const DEBOUNCE_MS = 250;
const HEARTBEAT_MS = 10_000;
/** A POST the bridge has not answered by then is abandoned (fetch has no timeout of its own). */
const POST_TIMEOUT_MS = 5_000;
/** `herdr-relay autostart run` returns once the bridge's terminal started or was found live; a hung one is cut off. */
const START_TIMEOUT_MS = 60_000;
/** After a start that exited 0: the wait before the next POST, time for the new bridge to write its port file. */
const STARTED_WAIT_MS = 3_000;

export default class HerdrRelayMirror extends View {
  init(_props, cx) {
    this.soon = null; // the debounce timer, while one is pending
    this.busy = false; // a POST is in flight
    this.again = false; // something changed while it was
    this.sent = ""; // the body the bridge last accepted
    this.sentAt = 0;
    this.sharedKeys = ["layout"];
    this.retry = new AutostartRetry(); // when a start may begin; one outage's attempts
    cx.timer.every(HEARTBEAT_MS, (cx) => this.flush(cx, true));
    this.flush(cx, false);
  }

  render(cx) {
    if (!this.soon) {
      this.soon = cx.timer.after(DEBOUNCE_MS, (cx) => {
        this.soon = null;
        this.flush(cx, false);
      });
    }
    return div();
  }

  flush(cx, beat) {
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const result = await this.post(cx, beat);
        if (result === "up") this.retry.answered();
        else if (result === "down") this.ensure(cx);
      } catch (_) {
        // Nothing is known about the bridge: the next change or heartbeat tries again.
      } finally {
        this.busy = false;
        if (this.again) {
          this.again = false;
          this.flush(cx, false);
        }
      }
    });
  }

  /**
   * Sends the snapshot when it changed, or on a heartbeat when the last accepted one is 5 s old. Returns "up" when
   * the bridge answered (any HTTP status), "down" when there is no port file or token or the request failed, "idle"
   * when there was nothing to send or no answer within 5 s.
   */
  async post(cx, beat) {
    const state = stateDir();
    const port = endpointPort(await readText(`${state}/mirror-endpoint.json`));
    const token = (await readText(`${state}/token`))?.trim();
    if (!port || !token) return "down";
    this.sharedKeys = sharedKeys(await readText(`${appHome()}/shared.json`), this.sharedKeys);
    const body = JSON.stringify(snapshot(this.sharedKeys));
    if (body === this.sent && !(beat && Date.now() - this.sentAt >= HEARTBEAT_MS / 2)) return "idle";
    const res = await Promise.race([
      fetch(`http://127.0.0.1:${port}/herdr-relay/mirror`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body,
      }).catch(() => "down"),
      cx.sleep(POST_TIMEOUT_MS).then(() => "idle"),
    ]);
    if (typeof res === "string") return res;
    if (res.ok) {
      this.sent = body;
      this.sentAt = Date.now();
    }
    return "up";
  }

  /**
   * The bridge did not answer: runs `autostart run` from `autostart.json` when there is a window (none under
   * `herdr-app check`), `this.retry` lets a start begin (none in flight, the retry gap passed) and the file names a
   * valid start command. A rejected or nonzero start is a failed attempt; nothing escapes the task.
   */
  ensure(cx) {
    if (!hasWindow()) return;
    const ticket = this.retry.begin(Date.now());
    if (ticket === null) return;
    cx.spawn(async (cx) => {
      try {
        if ((await this.start(ticket)) !== 0) return;
        await cx.sleep(STARTED_WAIT_MS);
        this.flush(cx, true);
      } catch (_) {
        // A replaced build or a failed host call: the next heartbeat decides again.
      }
    });
  }

  /**
   * The start `ticket` claimed: its exit code, or null when no program ran (no valid file, or the outage ended) or it
   * could not start or timed out. Its slot is freed whatever happens, and the outage's third attempt posts the toast.
   */
  async start(ticket) {
    let code = null;
    try {
      const config = autostartConfig(await readText(`${stateDir()}/${AUTOSTART_FILE}`));
      if (config && this.retry.run(ticket)) {
        const args = [`PATH=${config.path}`, "/bin/sh", config.launcher, "autostart", "run"];
        code = (await exec("/usr/bin/env", args, { timeout: START_TIMEOUT_MS })).code;
      }
    } catch (_) {
      // It could not start or timed out: a failed attempt.
    } finally {
      if (this.retry.done(ticket, Date.now())) {
        notify({
          title: "herdr-relay did not start",
          body: "See ~/Library/Logs/herdr-relay.log or run herdr-relay doctor",
          level: "warning",
        });
      }
    }
    return code;
  }
}

/** The bridge's state folder: its port file and token, and the file `herdr-relay autostart on` writes. */
function stateDir() {
  return `${home()}/.herdr/herdr-relay`;
}

/** True in a Herdr window; `herdr-app check` has none (window() is null there), so nothing is started under it. */
function hasWindow() {
  try {
    const shown = window();
    return shown !== null && shown !== undefined;
  } catch (_) {
    return false;
  }
}

/** The snapshot: each value as Herdr returns it; one that throws or is null (no window yet) is left out. */
function snapshot(sharedKeys) {
  const out = { relayMod: RELAY_MOD };
  const take = (name, read) => {
    try {
      const value = read();
      if (value !== null && value !== undefined) out[name] = value;
    } catch (_) {
      // Not available in this Herdr: left out.
    }
  };
  take("theme", theme);
  take("settings", settings);
  take("fonts", fonts);
  take("layout", layout);
  take("panes", panes);
  take("updates", updates);
  take("window", window);
  take("commands", commands);
  take("keys", keys);
  try {
    out.focused = focused() ?? null;
  } catch (_) {
    // Left out.
  }
  const all = {};
  for (const key of sharedKeys) {
    try {
      const value = shared(key);
      if (value !== undefined) all[key] = value;
    } catch (_) {
      // Left out.
    }
  }
  out.shared = all;
  return out;
}

/** The keys `shared.json` holds, plus `layout`; the previous list when the file can't be read. */
function sharedKeys(text, previous) {
  if (text === null) return previous;
  try {
    const map = JSON.parse(text);
    if (map === null || typeof map !== "object" || Array.isArray(map)) return previous;
    return [...new Set(["layout", ...Object.keys(map)])];
  } catch (_) {
    return previous;
  }
}

/** The bridge's port from `mirror-endpoint.json`, or null. */
function endpointPort(text) {
  if (text === null) return null;
  try {
    const port = JSON.parse(text)?.port;
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
  } catch (_) {
    return null;
  }
}

/** A file's text, or null when it is missing or unreadable. */
async function readText(path) {
  try {
    return await readTextFile(path);
  } catch (_) {
    return null;
  }
}
