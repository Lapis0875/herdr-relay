import { assertEquals } from "@std/assert";
import { definition, pruneToSchema, validateJson } from "@herdr-relay/protocol";
import { MIRROR_POST_SCHEMA } from "../../../src/mirror.ts";

Deno.test("0.1.20 mirror preserves pane name and program background; 0.1.16 remains valid", () => {
  const pane = { pane: "p", terminal: "t", tab: "tab", title: "terminal", focused: true, zoomed: false };
  const focused = { space: "s", tab: "tab", pane: "p", terminal: "t", shown: null, agent: null, cwd: null };
  const body = { relayMod: "0.1.20", panes: [{ ...pane, name: "Shell", program_background: "#000000" }], focused };
  assertEquals(validateJson(MIRROR_POST_SCHEMA, body, definition), []);
  assertEquals(pruneToSchema(MIRROR_POST_SCHEMA, body, definition), { value: body, dropped: [] });
  assertEquals(validateJson(MIRROR_POST_SCHEMA, { relayMod: "0.1.16", panes: [pane], focused }, definition), []);
});
