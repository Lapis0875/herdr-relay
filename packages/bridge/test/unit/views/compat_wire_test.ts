import { assert, assertEquals } from "@std/assert";
import type { BridgeMessage, CompatStatus } from "@herdr-relay/protocol";
import type { SessionConnection } from "../../../src/server/connection.ts";
import type { HerdrData } from "../../../src/views/data.ts";
import { ViewManager } from "../../../src/views/manager.ts";
import { fixtureState } from "../../fixtures/state.ts";

Deno.test("greeting remains compatible and sends impact separately afterwards", async () => {
  const state = fixtureState("fixtures/generic-home", ".tmp", "main");
  const compat: CompatStatus = {
    herdrVersion: "0.1.21",
    tested: true,
    drift: [],
    banner: "Blocked",
    impact: [{ kind: "command", detail: "future command" }],
  };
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
    compat: () => compat,
    subscribe: () => () => {},
    emit: () => {},
    sessionClosed: () => {},
    passthrough: () => Promise.reject(new Error("unexpected")),
    rpc: () => Promise.resolve(null),
  };
  const manager = await ViewManager.start({
    data,
    roots: [],
    hosts: () => ({
      create() {},
      close: () => true,
      event: () => true,
      command: () => true,
      shared() {},
      stateChanged() {},
      statuses: () => [],
      info: () => null,
    }),
  });
  const messages: BridgeMessage[] = [];
  const conn: SessionConnection = {
    id: "session",
    via: "local",
    device: { id: "device", name: "device", scope: "act" },
    bufferedAmount: 0,
    send: (msg) => {
      messages.push(msg);
      return true;
    },
    sendBinary: () => true,
    close() {},
  };
  try {
    await manager.open(conn, {
      t: "hello",
      v: 1,
      device: "device",
      class: "desktop",
      viewport: { w: 1280, h: 800, dpr: 1 },
    });
    const hello = messages.findIndex((m) => m.t === "hello");
    assert(hello >= 0);
    const greeting = messages[hello];
    assert(greeting.t === "hello" && greeting.compat);
    assertEquals(greeting.compat.banner, "Blocked");
    assertEquals("impact" in greeting.compat, false);
    assertEquals(messages[hello + 1], { t: "compat", compat });
  } finally {
    manager.stop();
  }
});
