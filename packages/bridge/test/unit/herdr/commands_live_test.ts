import { assert, assertEquals } from "@std/assert";
import { HerdrSource } from "../../../src/herdr/source.ts";

Deno.test("fresh mirror, live capture, stale mirror and bundle have the specified precedence", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "commands-live-" }));
  const app = `${root}/app`;
  await Deno.mkdir(app);
  const capture = [{ name: "live.capture", args: [], about: "live" }];
  const fresh = [{ name: "mirror.fresh", args: [], about: "fresh" }];
  const stale = [{ name: "mirror.stale", args: [], about: "stale" }];
  const descriptor = Object.getOwnPropertyDescriptor(Deno, "Command")!;
  let failCapture = false;
  class FakeCommand {
    constructor(readonly command: string, readonly options: Deno.CommandOptions) {}
    spawn() {
      assertEquals(this.command, "herdr-app");
      const commands = this.options.args?.[0] === "commands";
      const body = commands ? JSON.stringify(capture) : "herdr-app 0.1.21";
      const bytes = new TextEncoder().encode(body);
      return {
        stdout: new ReadableStream({
          start(c) {
            c.enqueue(bytes);
            c.close();
          },
        }),
        stderr: new ReadableStream({
          start(c) {
            c.close();
          },
        }),
        status: Promise.resolve({ code: commands && failCapture ? 1 : 0 }),
        kill() {},
      };
    }
  }
  Object.defineProperty(Deno, "Command", { configurable: true, value: FakeCommand });
  const start = () =>
    HerdrSource.start({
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
      log: () => {},
    });
  try {
    const source = await start();
    try {
      assertEquals(source.commands(), capture);
      source.mirror({ fresh: false, commands: stale });
      assertEquals(source.commands(), capture);
      source.mirror({ fresh: true, commands: fresh });
      assertEquals(source.commands(), fresh);
    } finally {
      source.close();
    }
    failCapture = true;
    const fallback = await start();
    try {
      const bundled = fallback.commands();
      assert(bundled.some((command) => command.name === "app.download_update"));
      fallback.mirror({ fresh: false, commands: stale });
      assertEquals(fallback.commands(), stale);
    } finally {
      fallback.close();
    }
  } finally {
    Object.defineProperty(Deno, "Command", descriptor);
    await Deno.remove(root, { recursive: true });
  }
});
