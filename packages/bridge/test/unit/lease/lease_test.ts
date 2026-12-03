import { assertEquals, assertStringIncludes } from "@std/assert";
import { FakeTime } from "@std/testing/time";
import { Lease } from "../../../src/lease.ts";

Deno.test("lease renew resets nine-tick lapse and expiry stops further probes", async () => {
  const time = new FakeTime();
  let probes = 0, expired = 0;
  const lease = new Lease({
    herdrRunning: () => {
      probes++;
      return Promise.resolve(false);
    },
    onExpire: () => expired++,
    log: () => {},
  });
  try {
    lease.start();
    await time.tickAsync(40_000);
    lease.renew();
    await time.tickAsync(40_000);
    assertEquals([probes, expired], [0, 0]);
    await time.tickAsync(5_000);
    assertEquals([probes, expired], [1, 1]);
    await time.tickAsync(90_000);
    assertEquals([probes, expired], [1, 1]);
  } finally {
    lease.stop();
    time.restore();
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

Deno.test("lease renewal or stop during probe cancels expiry and overlapping ticks", async () => {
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
        assertEquals(probes, 1);
      } else {
        await time.tickAsync(40_000);
        assertEquals(probes, 1);
      }
    } finally {
      lease.stop();
      time.restore();
    }
  }
});

Deno.test("lease treats probe rejection as Herdr stopped", async () => {
  const time = new FakeTime();
  let expired = 0, probes = 0;
  const lease = new Lease({
    herdrRunning: () => {
      probes++;
      return Promise.reject(new Error("unavailable"));
    },
    onExpire: () => expired++,
    log: () => {},
  });
  try {
    lease.start();
    await time.tickAsync(90_000);
    assertEquals([probes, expired], [1, 1]);
  } finally {
    lease.stop();
    time.restore();
  }
});
