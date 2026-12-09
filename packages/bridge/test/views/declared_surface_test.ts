import { assert, assertEquals } from "@std/assert";
import { delay } from "@std/async";
import { join, resolve } from "@std/path";
import type { BridgeMessage, ElementNode, PolicyLogRecord, RecordedTree } from "@herdr-relay/protocol";
import { applyPatch } from "../../../web/src/app/jsonpatch.ts";
import { ImpactTracker } from "../../src/compat/impact.ts";
import { ModSurface } from "../../src/hosts/surface.ts";
import { HostSupervisor } from "../../src/hosts/supervisor.ts";
import type { SessionConnection } from "../../src/server/connection.ts";
import type { HerdrData } from "../../src/views/data.ts";
import { ViewManager } from "../../src/views/manager.ts";
import { fixtureState } from "../fixtures/state.ts";

Deno.test({
  name: "declared future exports load under Seatbelt, fail on use, and refresh on restart",
  ignore: Deno.build.os !== "darwin",
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await Deno.mkdir(".tmp", { recursive: true });
    const run = await Deno.makeTempDir({ dir: resolve(".tmp"), prefix: "surface-probe-" });
    const app = join(run, "app"), mod = join(app, "mods", "probe");
    await Deno.mkdir(mod, { recursive: true });
    const manifest = JSON.parse(await Deno.readTextFile("packages/modhost/src/shims/exports.json"));
    const config = JSON.parse(await Deno.readTextFile("packages/modhost/deno.json"));
    assertEquals(Object.keys(config.imports).sort(), Object.keys(manifest.modules).sort());
    for (const [specifier, entry] of Object.entries(manifest.modules) as [string, { file: string }][]) {
      assertEquals(config.imports[specifier], `./src/shims/${entry.file}`);
    }
    const declarations = join(app, "herdr.d.ts");
    await Deno.writeTextFile(
      declarations,
      "export function futureAsync(): Promise<void>;\nexport function futureSync(): string;\n",
    );
    await Deno.writeTextFile(
      join(app, "gpui-kit.d.ts"),
      'declare module "gpui-base" {\n  export const FutureWidget: unknown;\n  export class FutureBase {}\n}\ndeclare module "future-mod" {\n  export function future(): void;\n}\n',
    );
    const surface = await ModSurface.create({
      appHome: app,
      modhost: "packages/modhost",
      run,
      runReal: await Deno.realPath(run),
      log: () => {},
    });
    const first = surface.current();
    assert(first);
    await Deno.writeTextFile(
      join(mod, "main.js"),
      `
import { View, div } from "gpui-kit";
import { futureAsync, futureSync, exec, run } from "herdr";
import { FutureWidget, FutureBase } from "gpui-base";
import { future } from "future-mod";
const expected = ${JSON.stringify(manifest.modules)};
const namespaceFailures = [];
// The manifest is the runtime registry whose import-map boundaries this probe checks.
for (const [specifier, entry] of Object.entries(expected)) {
  const namespace = await import(specifier);
  const actual = Object.keys(namespace).filter(name => !["futureAsync", "futureSync", "futureLater", "FutureWidget", "FutureBase"].includes(name)).sort();
  const names = [...entry.names, ...(entry.default ? ["default"] : [])].sort();
  if (JSON.stringify(actual) !== JSON.stringify(names)) namespaceFailures.push(specifier);
}
class Derived extends FutureBase {}
class FromConst extends FutureWidget {}
class FromConstSuper extends FutureWidget { constructor() { super(); } }
const failures = [];
for (const f of [futureSync, () => FutureWidget(), () => new Derived(), future]) {
  try { f(); failures.push("missing failure"); } catch (e) { failures.push(e.message); }
}
for (const f of [() => new FromConst(), () => new FromConstSuper(), () => FutureWidget.foo()]) {
  try { f(); failures.push("missing failure"); } catch (e) { failures.push(e.message); }
}
failures.push("then:" + typeof FutureWidget.then);
try { await futureAsync(); failures.push("missing rejection"); } catch (e) { failures.push(e.message); }
try { await Deno.readTextFile(${
        JSON.stringify(declarations)
      }); failures.push("read allowed"); } catch { failures.push("read denied"); }
try { await Deno.writeTextFile(${
        JSON.stringify(join(first.dir, "escape"))
      }, "bad"); failures.push("write allowed"); } catch { failures.push("write denied"); }
export default class Probe extends View {
  render(cx) {
    if (!this.started) {
      this.started = true;
      exec("probe", []).then(result => { this.result = result; cx.notify(); });
    }
    return div().on_click(() => run("future.unknown")).child(JSON.stringify([failures, this.result, namespaceFailures]));
  }
}
`,
    );
    const state = fixtureState("fixtures/generic-home", run, "main");
    let calls = 0;
    const data: HerdrData = {
      layout: () => ({
        layout: { name: "main", tree: { id: "probe", type: "block", content: { mod: "probe" } } },
        clicks: null,
      }),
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
      rpc: () => {
        calls++;
        return Promise.resolve({ stdout: "bridge-reached", stderr: "", exitCode: 0 });
      },
    };
    let supervisor!: HostSupervisor;
    let recorded: RecordedTree | undefined;
    const errors: string[] = [];
    const apiErrors: string[] = [];
    const impact = new ImpactTracker({ shipped: (id) => id === "herdr-shipped", onChange: () => {} });
    const records: PolicyLogRecord[] = [];
    const messages: BridgeMessage[] = [];
    const conn: SessionConnection = {
      id: "session",
      via: "local",
      device: { id: "device", name: "device", scope: "act" },
      bufferedAmount: 0,
      send: (message) => {
        messages.push(message);
        return true;
      },
      sendBinary: () => true,
      close() {},
    };
    const manager = await ViewManager.start({
      data,
      roots: [],
      policyLog: (record) => records.push(record),
      hosts: async (wiring) => {
        supervisor = await HostSupervisor.create({
          appHome: app,
          modhost: "packages/modhost",
          run,
          stateDir: run,
          profileOf: () => "herdr-shipped",
          surface: () => surface.current(),
          stateFor: wiring.stateFor,
          handlers: {
            ...wiring.handlers,
            tree: (host, msg) => {
              recorded = msg.tree;
              wiring.handlers.tree?.(host, msg);
            },
            error: (host, msg) => {
              impact.hostError(host.folder, "herdr-shipped", msg);
              if (msg.where === "unknown-api") apiErrors.push(msg.error);
              if (msg.where !== "unknown-api") errors.push(`${host.folder}: ${msg.error}`);
              wiring.handlers.error?.(host, msg);
            },
          },
        });
        return supervisor;
      },
    });
    try {
      await manager.open(conn, {
        t: "hello",
        v: 1,
        device: "device",
        class: "desktop",
        viewport: { w: 1280, h: 800, dpr: 1 },
      });
      const deviceTree = (): ElementNode | undefined => {
        let tree: ElementNode | undefined;
        for (const message of messages) {
          if (message.t === "view.tree" && message.view === "probe:probe") tree = message.tree;
          if (message.t === "patch" && tree) {
            for (const patch of message.views) if (patch.view === "probe:probe") tree = applyPatch(tree, patch.ops);
          }
        }
        return tree;
      };
      const waitFor = async (count: number) => {
        const deadline = Date.now() + 15000;
        while (
          (calls < count || !recorded || !JSON.stringify(recorded).includes("bridge-reached") ||
            !JSON.stringify(deviceTree() ?? null).includes("bridge-reached")) &&
          !errors.length &&
          Date.now() < deadline
        ) await delay(20);
        assertEquals(errors, []);
        assert(calls >= count && recorded);
      };
      await waitFor(1);
      const view = deviceTree();
      assert(view);
      const handler = view.on?.click;
      assert(typeof handler === "number");
      await manager.message(conn, {
        t: "event",
        id: 1,
        view: "probe:probe",
        handler,
        kind: "click",
        data: {
          click_count: 1,
          modifiers: { shift: false, control: false, alt: false, platform: false, function: false },
        },
      });
      const deadline = Date.now() + 5000;
      while (!records.some((record) => record.rule === "run.unknown") && Date.now() < deadline) await delay(20);
      const refusal = records.find((record) => record.rule === "run.unknown");
      assert(
        refusal,
        `missing refusal; messages=${JSON.stringify(messages.filter((m) => m.t === "ack" || m.t === "toast"))}`,
      );
      assertEquals({
        folder: refusal.folder,
        method: refusal.method,
        argv: refusal.argv,
        decision: refusal.decision,
        profile: refusal.profile,
      }, {
        folder: "probe",
        method: "run",
        argv: ["future.unknown"],
        decision: "refuse",
        profile: "herdr-shipped",
      });
      assertEquals(refusal.reason, "unknown command: future.unknown");
      assertEquals(refusal.session, "session");
      const tree = JSON.stringify(recorded);
      for (
        const text of [
          "not supported remotely: herdr.futureSync",
          "not supported remotely: herdr.futureAsync",
          "not supported remotely: gpui-base.FutureWidget",
          "not supported remotely: gpui-base.FutureBase",
          "not supported remotely: future-mod.future",
          "read denied",
          "write denied",
          "bridge-reached",
        ]
      ) assert(tree.includes(text), text);
      // R2: each declared-but-unimplemented name the shipped-profile folder used is a blocked call on devices.
      assertEquals(
        impact.list().map((entry) => [entry.kind, entry.folder, entry.detail]),
        [
          "future-mod.future",
          "gpui-base.FutureBase",
          "gpui-base.FutureWidget",
          "gpui-base.FutureWidget.foo",
          "herdr.futureAsync",
          "herdr.futureSync",
        ].map((api) => ["mod-call", "probe", `probe uses ${api}, which herdr-relay does not support yet`]),
      );
      // A `const` placeholder is a valid base class: the mod loaded, `new` of its subclasses fails like a call does.
      assert(!JSON.stringify(messages).includes("valid prototype property"));
      // FutureWidget(), new FromConst() and new FromConstSuper() each fail with exactly the call's message.
      assertEquals(tree.match(/not supported remotely: gpui-base\.FutureWidget(?![.\w])/g)?.length, 3);
      assert(tree.includes("then:undefined"), "FutureWidget.then reads as undefined");
      assert(tree.includes("not supported remotely: gpui-base.FutureWidget.foo"));
      assertEquals(apiErrors.filter((e) => e === "gpui-base:FutureWidget").length, 1, "reported once");
      assert(tree.includes(",[]]"), "every static shim namespace matches the manifest");
      assert(!tree.includes("missing failure") && !tree.includes("allowed"));
      await Deno.writeTextFile(
        declarations,
        "export function futureAsync(): Promise<void>;\nexport function futureSync(): string;\nexport function futureLater(): void;\n",
      );
      assert(await surface.refresh());
      assert(surface.current()?.dir !== first.dir);
      recorded = undefined;
      supervisor.restartAll("declarations changed");
      await waitFor(2);
    } finally {
      manager.stop();
      await supervisor.stop();
      await Deno.remove(run, { recursive: true });
    }
  },
});
