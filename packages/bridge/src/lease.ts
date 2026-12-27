/**
 * The lifetime of a bridge started with `--lease` (`herdr-relay start --lease`, which `herdr-relay autostart run`
 * starts in the herdr-core terminal `herdr-relay`): it runs while the `herdr-relay-mirror` mod reaches it or Herdr
 * runs, and stops itself once neither holds.
 *
 * - Renewal: {@link Lease.renew}, called by the mirror endpoint for every `POST` that passed the loopback-token check
 *   (`MirrorEndpointOptions.onContact`; the mod POSTs at most 15 s apart while its layout entry is shown).
 * - Time is counted in ticks of {@link LEASE_TICK_MS}, never compared with the wall clock: a Mac waking from sleep
 *   adds at most one tick. Every tick adds one miss; a renewal sets the count back to 0. The count starts at 0, so the
 *   first lapse is also the startup grace.
 * - After {@link LEASE_MISSED_TICKS} misses in a row (a lapse, 45 s) the lease asks `herdrRunning()` (a rejection
 *   counts as not running). Ticks during that probe neither count nor probe again. Running (the shown layout has no
 *   mirror entry, or the mod's timers are throttled): the count restarts at 0, so Herdr is asked again every lapse.
 *   Only the first such lapse of a streak — since start or since the last renewal — logs one line; the lapses after it
 *   with Herdr still running log nothing, and a renewal arms the line again.
 * - Not running: Herdr may only be restarting, after an update for instance, and in a layout without the mirror entry
 *   nothing would start the bridge again. So every tick asks from then on, and the lease ends once Herdr has stayed away
 *   for {@link LEASE_GONE_TICKS} more (a minute): it stops and `onExpire` is called, exactly once. A Herdr that is back
 *   or a renewal, also while a probe runs, starts everything over; {@link Lease.stop} cancels a probe too.
 * - The tick timer is unref'd: the lease never keeps the process alive by itself.
 *
 * Tests drive it with fake time (`@std/testing/time` `FakeTime`) and may shorten `tickMs` and `missedTicks`.
 */

/** One lease tick. */
export const LEASE_TICK_MS = 5_000;
/** Ticks in a row without a renewal before Herdr is probed: 9 × 5 s = 45 s, three times the mod's worst gap. */
export const LEASE_MISSED_TICKS = 9;
/** Ticks for which Herdr must stay away, after the first probe that found none, before the lease ends: 12 × 5 s. */
export const LEASE_GONE_TICKS = 12;

export interface LeaseOptions {
  /** Whether Herdr runs (the bridge: `herdrAppRunning`); asked once per lapse, and every tick while it does not. */
  herdrRunning: () => Promise<boolean>;
  /** Called once, after the lease stopped, when Herdr stayed away. */
  onExpire: () => void;
  /** Gets one line for the first lapse of a streak that found Herdr running (again after each renewal). */
  log: (line: string) => void;
  /** Default {@link LEASE_TICK_MS}. */
  tickMs?: number;
  /** Default {@link LEASE_MISSED_TICKS}. */
  missedTicks?: number;
  /** Default {@link LEASE_GONE_TICKS}. */
  goneTicks?: number;
}

export class Lease {
  readonly #o: LeaseOptions;
  readonly #tickMs: number;
  readonly #missedTicks: number;
  readonly #goneTicks: number;
  #timer: ReturnType<typeof setInterval> | undefined;
  #missed = 0;
  /** Probes in a row that found no Herdr. */
  #gone = 0;
  /** Bumped by every renewal: a probe that finds another value when it settles was overtaken by a POST. */
  #renewals = 0;
  #probing = false;
  /** The current streak's "staying up" line was logged; a renewal clears it. */
  #announced = false;
  #stopped = false;

  constructor(o: LeaseOptions) {
    this.#o = o;
    this.#tickMs = o.tickMs ?? LEASE_TICK_MS;
    this.#missedTicks = o.missedTicks ?? LEASE_MISSED_TICKS;
    this.#goneTicks = o.goneTicks ?? LEASE_GONE_TICKS;
  }

  /** How long a lapse lasts, in seconds (45 with the defaults); the bridge's lease log lines name it. */
  get lapseSeconds(): number {
    return (this.#tickMs * this.#missedTicks) / 1000;
  }

  /** How long Herdr must stay away, in seconds (60 with the defaults). */
  get goneSeconds(): number {
    return (this.#tickMs * this.#goneTicks) / 1000;
  }

  /** Starts ticking with the count at 0. Does nothing when already started or stopped. */
  start(): void {
    if (this.#timer !== undefined || this.#stopped) return;
    this.#timer = setInterval(() => this.#tick(), this.#tickMs);
    Deno.unrefTimer(this.#timer);
  }

  /**
   * The mirror reached the bridge: both counts go back to 0, a probe in flight changes nothing any more, and the next
   * lapse that finds Herdr running logs its line again.
   */
  renew(): void {
    this.#missed = 0;
    this.#gone = 0;
    this.#renewals++;
    this.#announced = false;
  }

  /** Stops ticking for good; a probe in flight is ignored when it settles. Idempotent. */
  stop(): void {
    this.#stopped = true;
    clearInterval(this.#timer);
  }

  #tick(): void {
    if (this.#stopped || this.#probing) return;
    this.#missed++;
    if (this.#missed >= this.#missedTicks) void this.#probe();
  }

  async #probe(): Promise<void> {
    this.#probing = true;
    const renewals = this.#renewals;
    let running = false;
    try {
      running = (await this.#o.herdrRunning()) === true;
    } catch {
      // Herdr's state is unknown: counted as not running.
    } finally {
      this.#probing = false;
    }
    if (this.#stopped || this.#renewals !== renewals) return;
    if (running) {
      this.#missed = 0;
      this.#gone = 0;
      if (!this.#announced) {
        this.#announced = true;
        this.#o.log(`lease: no mirror for ${this.lapseSeconds} s, Herdr is running; staying up`);
      }
      return;
    }
    if (this.#gone++ < this.#goneTicks) return;
    this.stop();
    this.#o.onExpire();
  }
}
