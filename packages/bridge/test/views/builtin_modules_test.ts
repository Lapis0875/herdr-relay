import { assert, assertEquals, assertMatch } from "@std/assert";
import { delay } from "@std/async";
import { join, resolve } from "@std/path";
import type { RecordedTree, Rpc } from "@herdr-relay/protocol";
import { HostSupervisor } from "../../src/hosts/supervisor.ts";
import { HerdrSource } from "../../src/herdr/source.ts";
import { ProfileSet } from "../../src/policy/profiles.ts";
import type { HerdrData } from "../../src/views/data.ts";
import { ViewManager } from "../../src/views/manager.ts";
import { fixtureState } from "../fixtures/state.ts";

Deno.test({
  name: "S0 built-in modules link, compute and refuse remote capabilities under Seatbelt",
  ignore: Deno.build.os !== "darwin",
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await Deno.mkdir(".tmp", { recursive: true });
    const run = await Deno.makeTempDir({ dir: resolve(".tmp"), prefix: "builtin-modules-" });
    const app = join(run, "app");
    const mod = join(app, "mods", "probe");
    const dataDir = join(mod, "data");
    await Deno.mkdir(dataDir, { recursive: true });
    const file = join(dataDir, "keep.txt");
    const directory = join(dataDir, "keep-dir");
    const newDirectory = join(dataDir, "new-dir");
    await Deno.writeTextFile(file, "original");
    await Deno.mkdir(directory);
    await Deno.writeTextFile(join(directory, "sentinel"), "untouched");
    // The largest file a mod may read, and names that take six bytes a character as JSON: over one control line.
    const large = join(mod, "large");
    await Deno.writeFile(large, new Uint8Array(2 * 1024 * 1024));
    const loud = join(mod, "loud");
    await Deno.mkdir(loud);
    for (let i = 0; i < 4000; i++) Deno.writeFileSync(join(loud, "\x01".repeat(200) + i), new Uint8Array());
    await Deno.writeTextFile(
      join(mod, "main.js"),
      `
import { View, div } from "gpui-kit";
import { createHash, randomBytes, randomUUID, webcrypto } from "crypto";
import path, { join, resolve, dirname, basename } from "path";
import { URL, URLSearchParams } from "url";
import { deflateSync, inflateSync, gzipSync, gunzipSync } from "zlib";
import console from "console";
import os, { platform, arch, EOL } from "os";
import * as osNamespace from "os";
import process, { run, exit, nextTick, platform as processPlatform, arch as processArch } from "process";
import * as processNamespace from "process";
import { readFile, readdir, exists, writeFile, unlink, mkdir, rmdir } from "fs/promises";
import { WebSocket } from "websocket";
import { fps_monitor, show_fps_monitor, hide_fps_monitor, fps_monitor_visible } from "gpui-fps";
import buffer, { Buffer } from "buffer";
import net, { connect } from "net";
import "gpui-component";
import "gpui-shell";
import { exec, pickFiles, writeTextFile } from "herdr";
const file = ${JSON.stringify(file)};
const directory = ${JSON.stringify(directory)};
const newDirectory = ${JSON.stringify(newDirectory)};
const dataDir = ${JSON.stringify(dataDir)};
const large = ${JSON.stringify(large)};
const loud = ${JSON.stringify(loud)};
const rejection = async (fn) => { try { await fn(); return "RESOLVED"; } catch (e) { return e.message; } };
export default class Probe extends View {
  render(cx) {
    this.renders = (this.renders || 0) + 1;
    if (!this.started) {
      this.started = true;
      const pure = {
        hash: createHash("sha256").update("abc").digest("hex"), uuid: randomUUID(),
        bytes: randomBytes(4).length,
        gzip: gunzipSync(gzipSync(Buffer.from("hello"))).toString(),
        deflate: inflateSync(deflateSync(Buffer.from("hello"))).toString(),
        join: join("a", "b", "..", "c"), basename: basename("/x/y.txt", ".txt"),
        query: new URL("https://h/p?q=1").searchParams.get("q"), platform: platform(), eol: EOL,
        osKeys: Object.keys(osNamespace).sort(), osDefaultKeys: Object.keys(os).sort(),
        processKeys: Object.keys(processNamespace).sort(), processDefaultKeys: Object.keys(process).sort(),
      };
      let exitError = "DID NOT THROW";
      try { exit(); } catch (e) { exitError = e.message; }
      const tick = Promise.withResolvers();
      nextTick(() => tick.resolve(exec("compat-tick-command", ["tick"])));
      for (let i = 0; i < 5; i++) readFile("stuck");
      Promise.all([
        rejection(() => writeFile(file, "changed")), rejection(() => unlink(file)),
        rejection(() => mkdir(newDirectory)), rejection(() => mkdir(directory, { recursive: true })),
        rejection(() => rmdir(directory)), rejection(() => readFile("/etc/hosts")),
        rejection(() => readdir("/etc")), rejection(() => exists("/etc/hosts")),
        rejection(() => pickFiles()), rejection(() => WebSocket.connect("wss://example.invalid")),
        rejection(() => writeTextFile(file, "changed")),
        rejection(() => readFile(newDirectory)),
        run("compat-denied-command", ["same"]),
        exec("compat-denied-command", ["same"]),
        tick.promise,
        readFile(file, "utf8"), readFile(file, { encoding: "utf8" }), readFile(file).then((b) => [...b]),
        readdir(dataDir), readdir(dataDir, { withFileTypes: true }).then((l) => l.map((e) => [e.name, e.isDirectory()])),
        Promise.all([exists(file), exists(directory), exists(newDirectory)]),
        exists(file + "/below"),
        Promise.all(Array.from({ length: 24 }, () => readFile(large).then((b) => b.length))),
        rejection(() => readdir(loud)),
      ]).then(refusals => { this.result = { pure, exitError, refusals }; cx.notify(); });
    }
    return div().child(this.result ? "RESULT:" + btoa(JSON.stringify({ ...this.result, renders: this.renders })) : "pending");
  }
}`,
    );
    const badMod = join(app, "mods", "undeclared");
    await Deno.mkdir(badMod, { recursive: true });
    await Deno.writeTextFile(join(badMod, "main.js"), 'import "child_process";\nexport default class Probe {}\n');
    const state = fixtureState("fixtures/generic-home", run, "main");
    const source = await HerdrSource.start({
      appHome: app,
      home: run,
      core: {
        state: "closed",
        session: null,
        terminals: new Map(),
        on: () => () => {},
        docGet: () => Promise.reject(new Error("no core")),
      },
      paths: { home: run, appHome: app, state: run, run, repo: run },
      env: { PATH: join(run, "no-bin") },
      profiles: await ProfileSet.load({ log: () => {} }),
      denied: { current: () => Promise.resolve([]) },
      policyLog: () => {},
      log: () => {},
    });
    const data: HerdrData = {
      layout: () => ({ layout: { name: "main", tree: state.layout }, clicks: null }),
      world: () => ({ spaces: state.spaces, panes: state.panes, agents: state.agents, focused: state.focused }),
      commands: () => state.commands,
      hostState: (folder) => ({ ...state, folder }),
      look: () => ({
        theme: state.theme,
        settings: state.settings,
        fonts: { ui: "sans-serif", mono: "monospace", terminal: "monospace" },
      }),
      snapshot: () => ({
        spaces: state.spaces,
        panes: state.panes,
        agents: state.agents,
        terminals: state.terminals,
        focused: state.focused,
        shared: state.shared,
      }),
      subscribe: () => () => {},
      emit: () => {},
      sessionClosed: () => {},
      passthrough: () => Promise.reject(new Error("unexpected passthrough")),
      rpc: (host, msg, origin) => {
        calls.push(msg);
        // A read that never ends (a network folder that is gone) holds up no other.
        if (msg.method === "fs.readFile" && msg.args[0] === "stuck") return new Promise(() => {});
        return source.rpc(host, msg, origin);
      },
    };
    let supervisor!: HostSupervisor;
    let recorded: RecordedTree | undefined;
    const errors: { folder: string; where: string; error: string }[] = [];
    const calls: Rpc[] = [];
    let failure = "";
    const manager = await ViewManager.start({
      data,
      roots: [],
      hosts: async (wiring) => {
        supervisor = await HostSupervisor.create({
          appHome: app,
          modhost: "packages/modhost",
          run,
          stateDir: run,
          stateFor: wiring.stateFor,
          handlers: {
            ...wiring.handlers,
            tree: (host, msg) => {
              if (host.folder === "probe") recorded = msg.tree;
              wiring.handlers.tree?.(host, msg);
            },
            error: (host, msg) => {
              errors.push({ folder: host.folder, where: msg.where, error: msg.error });
              wiring.handlers.error?.(host, msg);
            },
            exited: (host, exit) => {
              if (host.folder === "undeclared") failure = exit.reason;
              wiring.handlers.exited?.(host, exit);
            },
          },
        });
        return supervisor;
      },
    });
    try {
      supervisor.create("probe:probe", {}, null);
      supervisor.create("undeclared:probe", {}, null);
      const result = () => {
        const match = JSON.stringify(recorded)?.match(/RESULT:([A-Za-z0-9+/=]+)/);
        return match ? JSON.parse(atob(match[1])) : undefined;
      };
      const deadline = Date.now() + 15000;
      while ((!result() || !failure) && !errors.some((e) => e.where !== "unknown-api") && Date.now() < deadline) {
        await delay(20);
      }
      assertEquals(errors.filter((e) => e.where !== "unknown-api"), [], "S0 no load or render errors");
      assertEquals(
        errors.map((e) => `${e.folder}: ${e.error}`).sort(),
        [
          "probe: herdr:pickFiles",
          "probe: process:exit",
          "probe: websocket:WebSocket.connect",
        ].sort(),
        "S0 each stub reports unknown-api once; writes report none",
      );
      const first = result();
      assert(first, "S0 all declared runtime imports link and render a result");
      assertMatch(
        failure,
        /main\.js failed to load:.*child_process/i,
        "S0 undeclared module fails to load and names child_process",
      );
      assertEquals(
        first.pure.hash,
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        "S0 sha256 abc",
      );
      assertMatch(
        first.pure.uuid,
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        "S0 randomUUID v4",
      );
      assertEquals(first.pure.bytes, 4, "S0 randomBytes length");
      assertEquals(first.pure.gzip, "hello", "S0 gzip round-trip");
      assertEquals(first.pure.deflate, "hello", "S0 deflate round-trip");
      assertEquals(first.pure.join, "a/c", "S0 path join");
      assertEquals(first.pure.basename, "y", "S0 path basename suffix");
      assertEquals(first.pure.query, "1", "S0 URL search parameters");
      assertEquals(first.pure.platform, "darwin", "S0 macOS platform");
      assertEquals(first.pure.eol, "\n", "S0 macOS EOL");
      assertEquals(
        first.pure.osKeys,
        ["EOL", "arch", "default", "platform"],
        "S0 os namespace has exactly declared keys",
      );
      assertEquals(first.pure.osDefaultKeys, ["EOL", "arch", "platform"], "S0 os default has exactly declared keys");
      assertEquals(
        first.pure.processKeys,
        ["arch", "default", "exit", "nextTick", "platform", "run"],
        "S0 process namespace has exactly declared keys",
      );
      assertEquals(
        first.pure.processDefaultKeys,
        ["arch", "exit", "nextTick", "platform", "run"],
        "S0 process default has exactly declared keys",
      );
      const execCalls = calls.filter((call) => call.method === "exec");
      assertEquals(execCalls.map((call) => [call.copy, call.args, call.origin ?? null]), [
        ["probe:probe", ["compat-denied-command", ["same"], {}], null],
        ["probe:probe", ["compat-denied-command", ["same"], {}], null],
        ["probe:probe", ["compat-tick-command", ["tick"], {}], null],
      ], "S0 process.run and herdr.exec use identical RPCs; nextTick preserves copy and render origin");
      assertEquals(
        first.refusals[12],
        first.refusals[13],
        "S0 process.run and herdr.exec receive the same policy result",
      );
      assertEquals(first.refusals[12].code, 126, "S0 process.run is refused by bridge exec policy");
      assertMatch(first.refusals[12].stderr, /^herdr-relay:/, "S0 process.run returns the policy refusal");
      assertEquals(first.refusals[14].code, 126, "S0 nextTick callback reaches bridge exec policy");
      assertMatch(first.refusals[11], /no such file or directory$/, "S0 readFile of a missing file rejects");
      assertEquals(first.refusals.slice(15), [
        "original",
        "original",
        [...new TextEncoder().encode("original")],
        ["keep-dir", "keep.txt"],
        [["keep-dir", true], ["keep.txt", false]],
        [true, true, false],
        false,
        Array(24).fill(2 * 1024 * 1024),
        "fs.readdir: the answer is too large to send",
      ], "S0 fs/promises reads answer inside the mod's own folder");
      for (const [i, name] of ["writeFile", "unlink", "mkdir", "mkdir recursive existing", "rmdir"].entries()) {
        assertEquals(
          first.refusals[i],
          "not supported remotely: writes happen in the Herdr window",
          `S0 ${name} exact refusal`,
        );
      }
      for (const [i, name] of ["readFile", "readdir", "exists"].entries()) {
        assertMatch(first.refusals[i + 5], /is outside the readable folders$/, `S0 ${name} read refusal`);
      }
      assertMatch(first.refusals[8], /not supported remotely/, "S0 pickFiles rejects");
      assertMatch(first.refusals[9], /not supported remotely/, "S0 WebSocket.connect rejects");
      assertMatch(first.exitError, /not supported remotely/, "S0 process.exit throws");
      assertEquals(
        first.refusals[10],
        "not supported remotely: writes happen in the Herdr window",
        "S1 mod-visible writeTextFile exact refusal",
      );
      assertEquals(await Deno.readTextFile(file), "original", "S0 writeFile and unlink leave file unchanged");
      assertEquals(
        await Deno.readTextFile(join(directory, "sentinel")),
        "untouched",
        "S0 rmdir and recursive mkdir leave directory unchanged",
      );
      assertEquals(await Array.fromAsync(Deno.readDir(directory)).then((entries) => entries.map((e) => e.name)), [
        "sentinel",
      ], "S0 existing directory contents unchanged");
      await assertRejectsNotFound(newDirectory);
      assert(supervisor.render("probe:probe"), "S0 host accepts another render after process.exit");
      const laterDeadline = Date.now() + 5000;
      while ((result()?.renders ?? 0) <= first.renders && Date.now() < laterDeadline) await delay(20);
      assert((result()?.renders ?? 0) > first.renders, "S0 host answers another render after process.exit");
    } finally {
      manager.stop();
      await supervisor.stop();
      source.close();
      await Deno.remove(run, { recursive: true });
    }
  },
});

async function assertRejectsNotFound(path: string): Promise<void> {
  try {
    await Deno.lstat(path);
  } catch (error) {
    assert(error instanceof Deno.errors.NotFound, "S0 mkdir leaves target absent");
    return;
  }
  throw new Error("S0 mkdir leaves target absent");
}
