import { assert, assertEquals } from "@std/assert";
import { ImpactTracker } from "../../../src/compat/impact.ts";
import { HerdrSource } from "../../../src/herdr/source.ts";

interface Ctl {
  /** What the next `herdr-app commands` prints (a list of entries), or "fails". */
  capture: unknown[] | "fails";
  logs: string[];
  app: string;
}

const known = { name: "app.download_update", args: [], about: "known" };
const future = { name: "future.sync_thing", args: [], about: "unclassified" };

/** A source whose `herdr-app commands` capture lists `capture` (or fails), with an impact tracker. */
async function withSource(
  initial: unknown[] | "fails",
  body: (source: HerdrSource, tracker: ImpactTracker, ctl: Ctl) => void | Promise<void>,
): Promise<void> {
  const ctl: Ctl = { capture: initial, logs: [], app: "" };
  const log = (line: string) => ctl.logs.push(line);
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "commands-impact-" }));
  const app = `${root}/app`;
  await Deno.mkdir(app);
  ctl.app = app;
  const descriptor = Object.getOwnPropertyDescriptor(Deno, "Command")!;
  class FakeCommand {
    constructor(readonly command: string, readonly options: Deno.CommandOptions) {}
    spawn() {
      const commands = this.options.args?.[0] === "commands";
      const body = commands && ctl.capture !== "fails" ? JSON.stringify(ctl.capture) : "herdr-app 0.1.21";
      const bytes = new TextEncoder().encode(body);
      const once = () =>
        new ReadableStream({
          start(c) {
            c.enqueue(bytes);
            c.close();
          },
        });
      return {
        stdout: once(),
        stderr: new ReadableStream({ start: (c) => c.close() }),
        status: Promise.resolve({ code: commands && ctl.capture === "fails" ? 1 : 0 }),
        kill() {},
      };
    }
  }
  Object.defineProperty(Deno, "Command", { configurable: true, value: FakeCommand });
  const tracker = new ImpactTracker({ shipped: () => true, onChange: () => {} });
  try {
    const source = await HerdrSource.start({
      appHome: app,
      home: root,
      core: {
        state: "closed",
        session: null,
        terminals: new Map(),
        on: () => () => {},
        docGet: () => Promise.reject(new Error("no core")),
      },
      paths: { home: root, appHome: app, state: root, run: root, repo: root },
      env: { PATH: `${root}/no-bin` },
      profiles: undefined,
      denied: { current: () => Promise.resolve([]) },
      policyLog: () => {},
      impact: tracker,
      log,
    });
    try {
      await body(source, tracker, ctl);
    } finally {
      source.close();
    }
  } finally {
    Object.defineProperty(Deno, "Command", descriptor);
    await Deno.remove(root, { recursive: true });
  }
}

const commandEntries = (tracker: ImpactTracker) => tracker.list().filter((e) => e.kind === "command");

Deno.test("the command impact follows the served list: a fresh mirror's, then the capture again when it goes stale", async () => {
  await withSource([known], (source, tracker) => {
    assertEquals(commandEntries(tracker), [], "the capture lists nothing unclassified");
    source.mirror({ fresh: true, commands: [known, future] });
    assertEquals(source.commands(), [known, future]);
    const entries = commandEntries(tracker);
    assertEquals(entries.length, 1);
    assert(entries[0].detail.includes("future.sync_thing"), entries[0].detail);
    // The mirror goes stale: the capture is served again, and it has no unclassified name.
    source.mirror({ fresh: false, commands: [known, future] });
    assertEquals(source.commands(), [known]);
    assertEquals(commandEntries(tracker), []);
    // A fresh report that lists none clears it again after another one raised it.
    source.mirror({ fresh: true, commands: [future] });
    assertEquals(commandEntries(tracker).length, 1);
    source.mirror({ fresh: true, commands: [known] });
    assertEquals(commandEntries(tracker), []);
    source.mirror(null);
    assertEquals(commandEntries(tracker), []);
  });
});

Deno.test("an unclassified name the capture lists keeps its command entry whatever list is served", async () => {
  await withSource([known, future], (source, tracker) => {
    assertEquals(commandEntries(tracker).length, 1);
    source.mirror({ fresh: true, commands: [known] });
    assertEquals(source.commands(), [known], "the fresh mirror's list is served");
    const entries = commandEntries(tracker);
    assertEquals(entries.length, 1, "the capture still lists the name");
    assert(entries[0].detail.includes("future.sync_thing"), entries[0].detail);
    source.mirror({ fresh: false, commands: [known] });
    assertEquals(source.commands(), [known, future], "stale: the capture's list is served again");
    assertEquals(commandEntries(tracker).length, 1);
  });
});

const broken = { name: "future.broken", args: "not a list", about: "unreadable entry" };
const BUNDLED_LINE = "herdr-app commands: 1 of 2 entries unreadable; serving the bundled list";
const MIRROR_LINE = "herdr-app commands: 1 of 2 entries unreadable; serving the mirror mod's last list";

Deno.test("an incomplete capture is not served: bundled or the mirror's list, logged once per distinct line", async () => {
  await withSource([known, broken], (source, tracker, ctl) => {
    const ours = () => ctl.logs.filter((l) => l.startsWith("herdr-app commands:"));
    const bundled = source.commands();
    assert(
      bundled.length > 1 && bundled.some((c) => c.name === known.name) &&
        !bundled.some((c) => c.name === "future.broken"),
    );
    assertEquals(ours(), [BUNDLED_LINE]);
    // The unreadable entry's name still counts for the impact, though bundled is served.
    const entries = commandEntries(tracker);
    assertEquals(entries.length, 1);
    assert(entries[0].detail.includes("future.broken"), entries[0].detail);
    // The same state again logs nothing.
    source.mirror(null);
    source.mirror(null);
    assertEquals(ours(), [BUNDLED_LINE]);
    // A stale mirror list is served instead: another line, once.
    source.mirror({ fresh: false, commands: [known] });
    assertEquals(source.commands(), [known]);
    assertEquals(ours(), [BUNDLED_LINE, MIRROR_LINE]);
    source.mirror({ fresh: false, commands: [known] });
    assertEquals(ours(), [BUNDLED_LINE, MIRROR_LINE]);
    // While a fresh list is served the capture is not consulted: nothing logged.
    source.mirror({ fresh: true, commands: [known, future] });
    assertEquals(ours(), [BUNDLED_LINE, MIRROR_LINE]);
    assertEquals(commandEntries(tracker).length, 1);
    assert(
      commandEntries(tracker)[0].detail.includes("future.broken") &&
        commandEntries(tracker)[0].detail.includes("future.sync_thing"),
    );
  });
});

Deno.test("a capture of more than 512 entries is incomplete and serves the bundled list", async () => {
  const many = Array.from({ length: 600 }, (_, i) => ({ name: `area.cmd${i}`, args: [], about: "x" }));
  await withSource(many, (source, _tracker, ctl) => {
    assert(source.commands().length < 600);
    assertEquals(
      ctl.logs.filter((l) => l.startsWith("herdr-app commands:")),
      ["herdr-app commands: 88 of 600 entries unreadable; serving the bundled list"],
    );
  });
});

Deno.test("a complete capture again serves its list and rearms the log", async () => {
  await withSource([known, broken], async (source, _tracker, ctl) => {
    const ours = () => ctl.logs.filter((l) => l.startsWith("herdr-app commands:"));
    source.commands();
    assertEquals(ours(), [BUNDLED_LINE]);
    // Herdr's declarations change: the capture is taken again, now complete.
    ctl.capture = [known, future];
    await Deno.writeTextFile(`${ctl.app}/herdr.d.ts`, "export function valid(): void;\n");
    const deadline = Date.now() + 10_000;
    while (source.commands().length !== 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
    assertEquals(source.commands(), [known, future]);
    // Incomplete again: the same line is logged again.
    ctl.capture = [known, broken];
    await Deno.writeTextFile(`${ctl.app}/herdr.d.ts`, "export function valid2(): void;\n");
    while (source.commands().length === 2 && Date.now() < deadline + 10_000) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assertEquals(ours(), [BUNDLED_LINE, BUNDLED_LINE]);
  });
});

Deno.test("a failed capture serves the bundled list (no entry) until a stale mirror lists an unclassified name", async () => {
  await withSource("fails", (source, tracker) => {
    assert(source.commands().some((c) => c.name === known.name), "bundled list served");
    assertEquals(commandEntries(tracker), [], "the bundled list has nothing unclassified");
    source.mirror({ fresh: false, commands: [future] });
    assertEquals(source.commands(), [future]);
    assertEquals(commandEntries(tracker).length, 1, "a stale mirror stands in when the capture failed");
    source.mirror(null);
    assertEquals(commandEntries(tracker), []);
  });
});
