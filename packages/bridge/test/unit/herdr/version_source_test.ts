import { assertEquals, assertRejects } from "@std/assert";
import { FakeTime } from "@std/testing/time";
import { HerdrVersion } from "../../../src/herdr/version.ts";

Deno.test("version source prefers fresh mirror, ignores stale reports and falls back to probe", async () => {
  for (
    const scenario of [
      { mirror: { version: "0.1.16", fresh: false }, probe: "0.1.18", expected: "0.1.18", source: "herdr-app" },
      { mirror: { version: "0.1.17", fresh: true }, probe: "0.1.18", expected: "0.1.17", source: "mirror" },
      { mirror: { version: "0.1.16", fresh: false }, probe: null, expected: null, source: null },
    ] as const
  ) {
    const version = new HerdrVersion({
      home: "fixtures/generic-home",
      appHome: "fixtures/generic-home",
      PATH: "",
      log: () => {},
      mirrorVersion: () => scenario.mirror,
      probe: () => Promise.resolve(scenario.probe),
      commands: () => Promise.resolve({ ok: true, names: [], list: [] }),
      debounceMs: 0,
    });
    try {
      await version.start();
      assertEquals(version.current(), scenario.expected, "version resolves from the correct fresh source");
      assertEquals(version.source(), scenario.source, "source identifies the selected version");
      await version.refresh();
    } finally {
      version.close();
    }
  }
});

Deno.test("version re-observation coalesces watch bursts and notifies the new version", async () => {
  const time = new FakeTime();
  let changed!: () => void;
  let stopped = false;
  let probes = 0;
  let observed = "0.1.16";
  const notifications: (string | null)[] = [];
  const version = new HerdrVersion({
    home: "fixtures/generic-home",
    appHome: "fixtures/generic-home",
    PATH: "",
    log: () => {},
    probe: () => {
      probes++;
      return Promise.resolve(observed);
    },
    commands: () => Promise.resolve({ ok: true, names: [], list: [] }),
    watch: (callback) => {
      changed = callback;
      return () => {
        stopped = true;
      };
    },
    debounceMs: 100,
    onChange: () => notifications.push(version.current()),
  });
  try {
    await version.start();
    observed = "0.1.18";
    changed();
    await time.tickAsync(50);
    changed();
    changed();
    const settled = version.refresh();
    await time.tickAsync(99);
    assertEquals(probes, 1, "watch burst does not probe before debounce");
    await time.tickAsync(1);
    await settled;
    assertEquals(probes, 2, "watch burst causes exactly one additional probe");
    assertEquals(version.current(), "0.1.18", "re-observation updates current version");
    assertEquals(notifications, ["0.1.16", "0.1.18"], "onChange sees the newly observed version");
  } finally {
    version.close();
    time.restore();
  }
  assertEquals(stopped, true, "close stops the watcher");
});

Deno.test("start and watch refresh serialize observations", async () => {
  const time = new FakeTime();
  const first = Promise.withResolvers<string | null>();
  let changed!: () => void;
  let calls = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  const notifications: (string | null)[] = [];
  const version = new HerdrVersion({
    home: "fixtures/generic-home",
    appHome: "fixtures/generic-home",
    PATH: "",
    log: () => {},
    commands: () => Promise.resolve({ ok: true, names: [], list: [] }),
    probe: () => {
      calls++;
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return (calls === 1 ? first.promise : Promise.resolve("0.1.18")).finally(() => inFlight--);
    },
    watch: (callback) => {
      changed = callback;
      return () => {};
    },
    debounceMs: 0,
    onChange: () => notifications.push(version.current()),
  });
  const starting = version.start();
  try {
    changed();
    const refreshed = version.refresh();
    await time.tickAsync(0);
    assertEquals(calls, 1, "refresh waits for the held start probe");
    first.resolve("0.1.16");
    await starting;
    await refreshed;
    assertEquals(calls, 2, "one refresh probe runs after start");
    assertEquals(maxInFlight, 1, "probes never overlap");
    assertEquals(version.current(), "0.1.18", "refresh becomes the final current version");
    assertEquals(notifications, ["0.1.16", "0.1.18"], "each successful observation notifies once");
  } finally {
    first.resolve(null);
    version.close();
    await starting;
    time.restore();
  }
});

Deno.test("an observation completing after close does not change version or notify", async () => {
  const pending = Promise.withResolvers<string | null>();
  const notifications: (string | null)[] = [];
  const version = new HerdrVersion({
    home: "fixtures/generic-home",
    appHome: "fixtures/generic-home",
    PATH: "",
    log: () => {},
    commands: () => Promise.resolve({ ok: true, names: [], list: [] }),
    probe: () => pending.promise,
    onChange: () => notifications.push(version.current()),
  });
  const starting = version.start();
  version.close();
  pending.resolve("0.1.18");
  await starting;
  assertEquals(version.current(), null, "post-close probe cannot update current version");
  assertEquals(version.source(), null, "post-close probe cannot set the source");
  assertEquals(notifications, [], "post-close observation cannot notify");
});

Deno.test("failed start does not poison a subsequent refresh", async () => {
  let commands = 0;
  const version = new HerdrVersion({
    home: "fixtures/generic-home",
    appHome: "fixtures/generic-home",
    PATH: "",
    log: () => {},
    probe: () => Promise.resolve("0.1.18"),
    commands: () =>
      ++commands === 1
        ? Promise.reject(new Error("capture failed"))
        : Promise.resolve({ ok: true, names: [], list: [] }),
    debounceMs: 0,
  });
  try {
    await assertRejects(() => version.start(), Error, "capture failed");
    await version.refresh();
    assertEquals(commands, 2, "refresh runs the commands capture again");
    assertEquals(version.current(), "0.1.18", "refresh after a rejected start applies its version");
  } finally {
    version.close();
  }
});
