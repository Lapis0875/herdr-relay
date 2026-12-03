// herdr-relay-mirror's autostart rules: which start command `autostart.json` names, how long to wait between start
// attempts, and when a start may begin (AutostartRetry). No imports, no Herdr calls and no clock (callers pass the
// time), so the bridge's Deno tests load this file as it ships and drive it with any time they like.
//
// `herdr-relay autostart on` writes `~/.herdr/herdr-relay/autostart.json` (mode 0600); its presence turns autostart on:
//   {"v":1,"launcher":"<repo>/packages/bridge/bin/herdr-relay","path":"<PATH of the shell that ran autostart on>"}
// main.js runs `/usr/bin/env PATH=<path> /bin/sh <launcher> autostart run` only with a file this module accepts.

/** The file `herdr-relay autostart on` writes, in the bridge's state folder `~/.herdr/herdr-relay`. */
export const AUTOSTART_FILE = "autostart.json";

/** The end of every accepted `launcher`: the repository's launcher shim. */
const LAUNCHER_SUFFIX = "/packages/bridge/bin/herdr-relay";
/** The longest accepted `path`, in UTF-16 code units. */
const PATH_MAX = 8192;
/** The wait after start attempt 1, 2, 3, 4, 5; every later attempt waits as long as the last. */
const RETRY_MS = [15_000, 30_000, 60_000, 120_000, 300_000];
/** The start attempt of one outage that also asks for the warning toast. */
const WARN_AT_ATTEMPT = 3;

/**
 * The start command `autostart.json`'s text names, or null when it names none. Accepted: a JSON object with `v` 1, a
 * `launcher` that is absolute, ends with `/packages/bridge/bin/herdr-relay` and holds no control character, and a
 * `path` string of 1 to 8192 characters without control characters (U+0000-U+001F, U+007F). Other fields are
 * ignored; anything else (no file, not JSON, another `v`) is null. Never throws.
 *
 * @param {unknown} text the file's text; null when it is missing or unreadable
 * @returns {{ launcher: string, path: string } | null}
 */
export function autostartConfig(text) {
  if (typeof text !== "string") return null;
  let file = null;
  try {
    file = JSON.parse(text);
  } catch (_) {
    return null;
  }
  if (file === null || typeof file !== "object" || Array.isArray(file) || file.v !== 1) return null;
  const { launcher, path } = file;
  if (typeof launcher !== "string" || !launcher.startsWith("/") || !launcher.endsWith(LAUNCHER_SUFFIX)) return null;
  if (typeof path !== "string" || path.length < 1 || path.length > PATH_MAX) return null;
  if (hasControl(launcher) || hasControl(path)) return null;
  return { launcher, path };
}

/**
 * How long to wait after start attempt `attempts` (counted from 1) before the next one: 15 s, 30 s, 60 s, 120 s,
 * 300 s, then 300 s for every later attempt. Zero, negative or non-numeric counts wait 15 s.
 *
 * @param {number} attempts start attempts made in this outage, this one included
 * @returns {number} milliseconds
 */
export function retryDelayMs(attempts) {
  if (!(attempts >= 1)) return RETRY_MS[0];
  return RETRY_MS[Math.min(Math.floor(attempts), RETRY_MS.length) - 1];
}

/**
 * When main.js may start the bridge, as a state machine over the time it is handed (`now`, ms since the epoch). An
 * outage runs from the first time the bridge does not answer until it answers again ({@link AutostartRetry.answered});
 * each outage has its own attempt count, retry gaps and toast. At most one start is in flight:
 *
 *   const ticket = retry.begin(now);                       // null: not now
 *   try { if (config && retry.run(ticket)) await <the program>; }
 *   finally { if (retry.done(ticket, now)) <the warning toast>; }
 *
 * The fields are for reading (tests); only the methods change them.
 */
export class AutostartRetry {
  constructor() {
    /** Programs run in the current outage; 0 again once the bridge answers. */
    this.attempts = 0;
    /** No start begins before this time (ms since the epoch); 0 when no gap is pending. */
    this.deadline = 0;
    /** The current outage's number, from 0; every {@link AutostartRetry.answered} ends it and starts the next. */
    this.outage = 0;
    /** The ticket of the start in flight, from its `begin` until its `done`; null when none is. */
    this.current = null;
  }

  /**
   * The bridge answered (any HTTP status): the outage ends. Attempts become 0, the deadline is cleared and `outage`
   * moves on. A start in flight keeps the slot until its `done`, which then changes nothing else.
   */
  answered() {
    this.attempts = 0;
    this.deadline = 0;
    this.outage++;
  }

  /**
   * Claims the one start slot: a new ticket when no start is in flight and `now >= deadline`; otherwise null and
   * nothing changes.
   *
   * @param {number} now ms since the epoch
   * @returns {{ outage: number, attempt: number } | null} opaque to callers: hand it to `run` and `done`
   */
  begin(now) {
    if (this.current !== null || now < this.deadline) return null;
    this.current = { outage: this.outage, attempt: 0 };
    return this.current;
  }

  /**
   * The program is about to run for `ticket`: counts the attempt and returns true. Returns false and counts nothing
   * when the outage `ticket` began in has ended (the bridge answered meanwhile: run nothing), when `ticket` is not the
   * start in flight, or when it already ran. Either way the caller still calls `done`.
   *
   * @param {{ outage: number, attempt: number }} ticket from `begin`
   * @returns {boolean} true: run the program now
   */
  run(ticket) {
    if (this.current !== ticket || ticket.outage !== this.outage || ticket.attempt !== 0) return false;
    ticket.attempt = ++this.attempts;
    return true;
  }

  /**
   * The start `ticket` is over, however it went: call it once per ticket, also after an invalid config or a false
   * `run`. It frees the slot. When the ticket's program ran and its outage is still current, the next start waits
   * until `now + retryDelayMs(attempts)`, and the result is true for that outage's third attempt (post the warning
   * toast; attempts 4 and later give false). When no program ran, or the outage ended while it ran, attempts and
   * deadline stay as they are and the result is false. A ticket that is not the start in flight changes nothing and
   * gives false.
   *
   * @param {{ outage: number, attempt: number }} ticket from `begin`
   * @param {number} now ms since the epoch, when the start ended
   * @returns {boolean} true: post the warning toast
   */
  done(ticket, now) {
    if (this.current !== ticket) return false;
    this.current = null;
    if (ticket.attempt === 0 || ticket.outage !== this.outage) return false;
    this.deadline = now + retryDelayMs(this.attempts);
    return this.attempts === WARN_AT_ATTEMPT;
  }
}

/** True when `text` holds a C0 control character or DEL. */
function hasControl(text) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}
