import { assertEquals, assertStringIncludes } from "@std/assert";
import { FakeTime } from "@std/testing/time";
import { Lease, LEASE_TICK_MS } from "../../../src/lease.ts";

/** Lets `ms` pass tick by tick: each probe is answered before the next tick. */
async function pass(time: FakeTime, ms: number): Promise<void> {
  for (; ms > 0; ms -= LEASE_TICK_MS) {
    await time.tickAsync(LEASE_TICK_MS);
    await time.runMicrotasks();
  }
}

Deno.test("lease ends once Herdr stayed away for a minute after a nine-tick lapse, and probes no more", async () => {
  const absent: Record<string, () => Promise<boolean>> = {
    "Herdr does not run": () => Promise.resolve(false),
    "Herdr cannot be asked": () => Promise.reject(new Error("unavailable")),
  };
  for (const [why, answer] of Object.entries(absent)) {
    const time = new FakeTime();
    let probes = 0, expired = 0;
    const lease = new Lease({
      herdrRunning: () => {
        probes++;
        return answer();
      },
      onExpire: () => expired++,
      log: () => {},
    });
    try {
      lease.start();
      await pass(time, 40_000);
      lease.renew();
      await pass(time, 40_000);
      assertEquals([probes, expired], [0, 0], why);
      await pass(time, 5_000);
      assertEquals([probes, expired], [1, 0], why);
      await pass(time, 55_000);
      assertEquals([probes, expired], [12, 0], why);
      await pass(time, 5_000);
      assertEquals([probes, expired], [13, 1], why);
      await pass(time, 180_000);
      assertEquals([probes, expired], [13, 1], why);
    } finally {
      lease.stop();
      time.restore();
    }
  }
});

Deno.test("lease goes on when Herdr or the mirror is back within the minute, and counts it anew", async () => {
  for (const back of ["Herdr", "the mirror"]) {
    const time = new FakeTime();
    let running = false, probes = 0, expired = 0;
    const lease = new Lease({
      herdrRunning: () => {
        probes++;
        return Promise.resolve(running);
      },
      onExpire: () => expired++,
      log: () => {},
    });
    try {
      lease.start();
      await pass(time, 45_000 + 55_000);
      assertEquals([probes, expired], [12, 0], back);
      if (back === "Herdr") {
        running = true;
        await pass(time, 5_000);
        assertEquals([probes, expired], [13, 0], back);
        running = false;
      } else {
        lease.renew();
      }
      probes = 0;
      // Asked again after a whole lapse only, and gone for a whole minute again before the end.
      await pass(time, 40_000);
      assertEquals([probes, expired], [0, 0], back);
      await pass(time, 5_000 + 55_000);
      assertEquals([probes, expired], [12, 0], back);
      await pass(time, 5_000);
      assertEquals([probes, expired], [13, 1], back);
    } finally {
      lease.stop();
      time.restore();
    }
  }
});

Deno.test("lease running probe resets count and logs once per renewed streak", async () => {
  const time = new FakeTime();
  let probes = 0, expired = 0;
  const lines: string[] = [];
  const lease = new Lease({
    herdrRunning: () => {
      probes++;
      return Promise.resolve(true);
    },
    onExpire: () => expired++,
    log: (line) => lines.push(line),
  });
  try {
    lease.start();
    await time.tickAsync(45_000);
    assertEquals([probes, expired, lines.length], [1, 0, 1]);
    assertStringIncludes(lines[0], "staying up");
    await time.tickAsync(40_000);
    assertEquals(probes, 1);
    await time.tickAsync(5_000);
    assertEquals([probes, lines.length], [2, 1]);
    lease.renew();
    await time.tickAsync(45_000);
    assertEquals([probes, expired, lines.length], [3, 0, 2]);
  } finally {
    lease.stop();
    time.restore();
  }
});

Deno.test("lease renewal or stop during the last probe cancels expiry and overlapping ticks", async () => {
  for (const action of ["renew", "stop"] as const) {
    const time = new FakeTime();
    const gate = Promise.withResolvers<boolean>();
    let probes = 0, expired = 0;
    const lease = new Lease({
      herdrRunning: () => {
        probes++;
        return gate.promise;
      },
      onExpire: () => expired++,
      log: () => {},
      goneTicks: 0,
    });
    try {
      lease.start();
      await time.tickAsync(45_000);
      await time.tickAsync(90_000);
      assertEquals(probes, 1);
      if (action === "renew") lease.renew();
      else {
        lease.stop();
        lease.stop();
      }
      gate.resolve(false);
      await Promise.resolve();
      assertEquals(expired, 0);
      if (action === "stop") {
        await time.tickAsync(90_000);
        assertEquals([probes, expired], [1, 0]);
      } else {
        await time.tickAsync(40_000);
        assertEquals([probes, expired], [1, 0]);
        await time.tickAsync(5_000);
        assertEquals([probes, expired], [2, 1]);
      }
    } finally {
      lease.stop();
      time.restore();
    }
  }
});
