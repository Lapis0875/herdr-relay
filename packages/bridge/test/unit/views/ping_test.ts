import { assert, assertEquals } from "@std/assert";
import type { BridgeMessage, HostState } from "@herdr-relay/protocol";
import { scopeRefusal } from "../../../src/auth/mod.ts";
import type { SessionConnection } from "../../../src/server/connection.ts";
import type { HerdrData } from "../../../src/views/data.ts";
import { ViewManager } from "../../../src/views/manager.ts";
import { fixtureState } from "../../fixtures/state.ts";

Deno.test("ping requires a session, permits read devices, and does not take focus", async () => {
  const state = fixtureState("fixtures/generic-home", ".tmp", "main");
  state.spaces[0].tabs.push({ ...state.spaces[0].tabs[0], id: "s1/t2", index: 2, name: "Second", active: false });
  state.panes.push({ ...state.panes[0], pane: "p2", terminal: "t2", tab: "s1/t2", focused: false, zoomed: false });
  let stateFor!: (folder: string) => HostState;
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
    rpc: () => Promise.resolve(null),
  };
  const manager = await ViewManager.start({
    data,
    roots: [],
    hosts: (wiring) => {
      stateFor = wiring.stateFor;
      return {
        create() {},
        close: () => true,
        event: () => true,
        command: () => true,
        shared() {},
        stateChanged() {},
        statuses: () => [],
        info: () => null,
      };
    },
  });
  const messages: Record<string, BridgeMessage[]> = { actor: [], reader: [], unopened: [] };
  const connection = (id: string, scope: "act" | "read"): SessionConnection => ({
    id,
    via: "local",
    device: { id, name: id, scope },
    bufferedAmount: 0,
    send: (message) => {
      messages[id].push(structuredClone(message));
      return true;
    },
    sendBinary: () => true,
    close() {},
  });
  const actor = connection("actor", "act");
  const reader = connection("reader", "read");
  const unopened = connection("unopened", "read");
  const open = (conn: SessionConnection) =>
    manager.open(conn, {
      t: "hello",
      v: 1,
      device: conn.device.id,
      class: "desktop",
      viewport: { w: 1280, h: 800, dpr: 1 },
    });
  try {
    await manager.message(unopened, { t: "ping", id: 1 });
    assertEquals(messages.unopened, []);
    assertEquals(manager.session(unopened.id), undefined);
    await open(actor);
    await open(reader);
    await manager.message(actor, { t: "command", id: 2, name: "tab.select", args: { id: "s1/t2" } });
    assert(messages.actor.some((m) => m.t === "ack" && m.id === 2 && m.ok));
    assertEquals(stateFor("tabs").focused?.tab, "s1/t2");
    messages.reader.length = 0;
    assertEquals(scopeRefusal("read", { t: "ping", id: 3 }), null);
    await manager.message(reader, { t: "ping", id: 3 });
    assertEquals(messages.reader, [{ t: "ack", id: 3, ok: true }]);
    assertEquals(stateFor("tabs").focused?.tab, "s1/t2");
  } finally {
    manager.stop();
  }
});
