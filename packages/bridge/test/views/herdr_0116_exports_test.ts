import { assert, assertEquals } from "@std/assert";
import { delay } from "@std/async";
import { join, resolve } from "@std/path";
import type { Emit, RecordedTree, Rpc } from "@herdr-relay/protocol";
import { HostSupervisor } from "../../src/hosts/supervisor.ts";
import type { HerdrData } from "../../src/views/data.ts";
import { ViewManager } from "../../src/views/manager.ts";
import { fixtureState } from "../fixtures/state.ts";

Deno.test({
  name: "0.1.16 modhost exports render and cancel one matching watchFolder RPC",
  ignore: Deno.build.os !== "darwin",
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await Deno.mkdir(".tmp", { recursive: true });
    const run = await Deno.makeTempDir({ dir: resolve(".tmp"), prefix: "exports-0116-" });
    const app = join(run, "app");
    const mod = join(app, "mods", "probe");
    await Deno.mkdir(mod, { recursive: true });
    await Deno.writeTextFile(
      join(mod, "main.js"),
      `
import { View, div } from "gpui-kit";
import { checking, setWindowTitle, setBadge, watchFolder } from "herdr";
export default class Probe extends View {
  render(cx) {
    if (!this.started) {
      this.started = true;
      this.exports = [checking(), setWindowTitle("title"), setBadge("badge")];
      const pending = watchFolder("/probe");
      this.isPromise = pending instanceof Promise;
      this.ownCancel = Object.hasOwn(pending, "cancel");
      pending.then(value => { this.value = value; cx.notify(); });
      pending.cancel();
      pending.cancel();
    }
    return div().child(JSON.stringify([this.exports, this.isPromise, this.ownCancel, this.value ?? "pending"]));
  }
}`,
    );
    const state = fixtureState("fixtures/generic-home", run, "main");
    const messages: Emit[] = [];
    const calls: Rpc[] = [];
    const pending = Promise.withResolvers<[]>();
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
      rpc: () => Promise.reject(new Error("unexpected RPC")),
    };
    let supervisor!: HostSupervisor;
    let recorded: RecordedTree | undefined;
    const errors: string[] = [];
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
              recorded = msg.tree;
              wiring.handlers.tree?.(host, msg);
            },
            error: (host, msg) => {
              errors.push(`${host.folder}: ${msg.error}`);
              wiring.handlers.error?.(host, msg);
            },
            rpc: (_host, msg) => {
              calls.push(msg);
              return pending.promise;
            },
            emit: (_host, msg) => {
              messages.push(msg);
              if (msg.method === "watchFolder.cancel") pending.resolve([]);
            },
          },
        });
        return supervisor;
      },
    });
    try {
      supervisor.create("probe:probe", {}, null);
      const deadline = Date.now() + 15000;
      while (
        (!recorded || !JSON.stringify(recorded).includes("[[false,null,null],true,true,[]]")) && !errors.length &&
        Date.now() < deadline
      ) await delay(20);
      assertEquals(errors, []);
      assert(
        recorded && JSON.stringify(recorded).includes("[[false,null,null],true,true,[]]"),
        "exports and cancelled promise must render their results",
      );
      assertEquals(calls.length, 1);
      assertEquals(calls[0].method, "watchFolder");
      assertEquals(messages.length, 1);
      assertEquals(messages[0].method, "watchFolder.cancel");
      assertEquals(messages[0].args, [calls[0].id]);
    } finally {
      pending.resolve([]);
      manager.stop();
      await supervisor.stop();
      await Deno.remove(run, { recursive: true });
    }
  },
});
