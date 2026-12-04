import { assert, assertEquals } from "@std/assert";
import { delay } from "@std/async";
import { join, resolve } from "@std/path";
import type { RecordedTree } from "@herdr-relay/protocol";
import { HostSupervisor } from "../../src/hosts/supervisor.ts";
import type { HerdrData } from "../../src/views/data.ts";
import { ViewManager } from "../../src/views/manager.ts";
import { fixtureState } from "../fixtures/state.ts";

Deno.test({
  name: "0.1.20 exports rerender layout options without replacing the view instance",
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await Deno.mkdir(".tmp", { recursive: true });
    const run = await Deno.makeTempDir({ dir: resolve(".tmp"), prefix: "exports-0120-" });
    const app = join(run, "app");
    const mod = join(app, "mods", "probe");
    await Deno.mkdir(mod, { recursive: true });
    await Deno.writeTextFile(
      join(mod, "main.js"),
      `
import { View, div } from "gpui-kit";
import { layoutOptions, terminalRows } from "herdr";
let instances = 0;
export default class Probe extends View {
  constructor(...args) { super(...args); this.instance = ++instances; }
  render() { return div().child(JSON.stringify([this.instance, layoutOptions(), terminalRows("t1", 0, 10)])); }
}`,
    );
    const state = fixtureState("fixtures/generic-home", run, "main");
    state.layoutOptions = { compact: false };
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
          },
        });
        return supervisor;
      },
    });
    try {
      supervisor.create("probe:probe", {}, null);
      const waitFor = async (text: string) => {
        const deadline = Date.now() + 15000;
        while (!(recorded && JSON.stringify(recorded).includes(text)) && errors.length === 0 && Date.now() < deadline) {
          await delay(20);
        }
        assertEquals(errors, []);
        assert(recorded && JSON.stringify(recorded).includes(text), `missing ${text}`);
      };
      await waitFor('[1,{\\"compact\\":false},null]');
      state.layoutOptions = { compact: true };
      supervisor.stateChanged();
      await waitFor('[1,{\\"compact\\":true},null]');
    } finally {
      manager.stop();
      await supervisor.stop();
      await Deno.remove(run, { recursive: true });
    }
  },
});
