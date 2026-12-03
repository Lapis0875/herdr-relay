import { assert, assertEquals } from "@std/assert";
import { autostartConfig, AutostartRetry, retryDelayMs } from "../../../../../mods/herdr-relay-mirror/autostart.js";
import { launcherOf, parseAutostart } from "../../../bin/autostart.ts";
import { REPO } from "../../../bin/host.ts";

Deno.test("mirror autostart validation agrees with launcher for records and boundaries", () => {
  const launcher = launcherOf(REPO);
  const record = { v: 1, launcher, path: "/usr/bin:/bin" };
  const inputs: [unknown, boolean][] = [
    [JSON.stringify(record), true],
    [JSON.stringify({ ...record, path: "x".repeat(8192) }), true],
    [null, false],
    [42, false],
    ["{", false],
    ["[]", false],
    ["null", false],
    [JSON.stringify({ ...record, v: 2 }), false],
    [JSON.stringify({ launcher, path: record.path }), false],
    [JSON.stringify({ ...record, launcher: "relative/packages/bridge/bin/herdr-relay" }), false],
    [JSON.stringify({ ...record, launcher: "/wrong" }), false],
    [JSON.stringify({ ...record, launcher: "/bad\n/packages/bridge/bin/herdr-relay" }), false],
    [JSON.stringify({ ...record, path: "" }), false],
    [JSON.stringify({ ...record, path: "x".repeat(8193) }), false],
    [JSON.stringify({ ...record, path: "a\nb" }), false],
    [JSON.stringify({ ...record, path: "a\x7fb" }), false],
    [JSON.stringify({ v: 1, launcher }), false],
  ];
  for (const [input, accepted] of inputs) {
    const result = autostartConfig(input);
    assertEquals(result !== null, accepted, String(input).slice(0, 120));
    if (typeof input === "string") assertEquals(parseAutostart(input).kind === "ok", accepted, input.slice(0, 120));
  }
  assertEquals(autostartConfig(JSON.stringify(record)), { launcher, path: record.path });
});

Deno.test("mirror autostart retry delay caps after fifth attempt", () => {
  assertEquals(Array.from({ length: 8 }, (_, i) => retryDelayMs(i)), [
    15_000,
    15_000,
    30_000,
    60_000,
    120_000,
    300_000,
    300_000,
    300_000,
  ]);
});

Deno.test("retry enforces one in-flight start, completion-based deadlines, and outage-local toast", () => {
  const retry = new AutostartRetry();
  let now = 1_000;
  for (let attempt = 1; attempt <= 6; attempt++) {
    const ticket = retry.begin(now);
    assert(ticket);
    assertEquals(retry.begin(now), null);
    assertEquals(retry.run(ticket), true);
    assertEquals(retry.run(ticket), false);
    assertEquals(retry.attempts, attempt);
    const completed = now + 2_345;
    assertEquals(retry.done(ticket, completed), attempt === 3);
    assertEquals(retry.current, null);
    assertEquals(retry.deadline, completed + retryDelayMs(attempt));
    assertEquals(retry.begin(retry.deadline - 1), null);
    now = retry.deadline;
  }
  assertEquals(retry.deadline - (now - 300_000), 300_000);
  retry.answered();
  assertEquals([retry.attempts, retry.deadline], [0, 0]);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const ticket = retry.begin(now);
    assert(ticket);
    assertEquals(retry.run(ticket), true);
    assertEquals(retry.done(ticket, now), attempt === 3);
    now = retry.deadline;
  }
});

Deno.test("retry discards stale completion and permits immediate recovery after long backoff", () => {
  const retry = new AutostartRetry();
  let now = 10;
  for (let i = 0; i < 5; i++) {
    const ticket = retry.begin(now);
    assert(ticket);
    assertEquals(retry.run(ticket), true);
    retry.done(ticket, now);
    if (i < 4) now = retry.deadline;
  }
  assertEquals(retry.deadline, now + 300_000);
  retry.answered();
  const ticket = retry.begin(now);
  assert(ticket);
  assertEquals(retry.run(ticket), true);
  retry.answered();
  assertEquals(retry.begin(now), null);
  assertEquals(retry.done(ticket, now + 100), false);
  assertEquals([retry.attempts, retry.deadline, retry.current], [0, 0, null]);
  assert(retry.begin(now));
});

Deno.test("retry frees slot without counting invalid config or a stale unrun ticket", () => {
  const retry = new AutostartRetry();
  const invalid = retry.begin(100);
  assert(invalid);
  assertEquals(retry.done(invalid, 200), false);
  assertEquals([retry.attempts, retry.deadline, retry.current], [0, 0, null]);
  const stale = retry.begin(200);
  assert(stale);
  retry.answered();
  assertEquals(retry.run(stale), false);
  assertEquals(retry.done(stale, 300), false);
  assertEquals([retry.attempts, retry.deadline, retry.current], [0, 0, null]);
  assert(retry.begin(300));
});
