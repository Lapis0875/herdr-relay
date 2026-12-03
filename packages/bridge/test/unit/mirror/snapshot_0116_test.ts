import { assert, assertEquals } from "@std/assert";
import { definition, validateJson } from "@herdr-relay/protocol";
import { MIRROR_POST_SCHEMA } from "../../../src/mirror.ts";

const pane = { pane: "p", terminal: "t", tab: "tab", title: "terminal", focused: true, zoomed: false };
const focused = { space: "s", tab: "tab", pane: "p", terminal: "t", shown: null, agent: null, cwd: null };
const validate = (body: unknown) => validateJson(MIRROR_POST_SCHEMA, body, definition);

Deno.test("0.1.16 mirror accepts scroll and terminal selection while retaining 0.1.15 compatibility", () => {
  const scroll = { total: 100, offset: 20, len: 30, from_bottom: 50 };
  const selection = { start: { row: 0, col: 1 }, end: { row: 2, col: 3 } };
  assertEquals(
    validate({
      relayMod: "0.1.16",
      panes: [{ ...pane, scroll }, { ...pane, scroll: null }],
      focused: { ...focused, selection },
    }),
    [],
  );
  assertEquals(
    validate({ relayMod: "0.1.16", panes: [{ ...pane, scroll: null }], focused: { ...focused, selection: null } }),
    [],
  );
  assertEquals(validate({ relayMod: "0.1.15", panes: [pane], focused }), []);
  assert(validate({ relayMod: "0.1.16", panes: [{ ...pane, scroll: "x" }], focused }).length > 0);
  assert(
    validate({ relayMod: "0.1.16", panes: [pane], focused: { ...focused, selection: { start: selection.start } } })
      .length > 0,
  );
});
