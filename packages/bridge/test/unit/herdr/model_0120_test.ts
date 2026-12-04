import { assert, assertEquals } from "@std/assert";
import type { CoreTerminal } from "../../../src/core/mod.ts";
import { buildModel, programTable } from "../../../src/herdr/model.ts";

Deno.test("0.1.20 model reports status time and pin presence without mirrored backgrounds", () => {
  const terminal = {
    address: "t1",
    argv: ["sh"],
    state: "live",
    status: { state: "working", app: "claude" },
    status_ms: 1234,
    labels: { "herdr.pinned": "1" },
  } as unknown as CoreTerminal;
  const pane = {
    pane: "p1",
    terminal: "t1",
    tab: "tab",
    title: "Shell",
    focused: true,
    zoomed: false,
    program_background: "#000000",
  };
  const input = {
    doc: {
      spaces: [{
        id: "s",
        tabs: [{
          id: "tab",
          root: {
            type: "row",
            children: [{ type: "block", id: "p1", content: { terminal: "t1" } }, {
              type: "block",
              id: "p2",
              content: { mod: "files" },
            }],
          },
        }],
      }],
    },
    terminals: new Map([["t1", terminal]]),
    programs: programTable({}),
    home: "/tmp",
    repo: () => null,
    mac: { focused: null, panes: new Map([["p1", pane]]) },
  };
  const model = buildModel(input);
  assertEquals(model.agents[0].since, 1234);
  assertEquals(model.agents[0].pinned, true);
  assertEquals(model.panes.find((p) => p.pane === "p1")?.program_background, null);
  const mod = model.panes.find((p) => p.pane === "p2");
  assert(mod);
  assertEquals(Object.hasOwn(mod, "program_background"), false);
  const without = { ...terminal, status_ms: null, labels: {} };
  const second = buildModel({ ...input, terminals: new Map([["t1", without]]) });
  assertEquals(second.agents[0].since, null);
  assertEquals(second.agents[0].pinned, false);
});
