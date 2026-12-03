import { assert, assertEquals } from "@std/assert";
import type { ClickState, LayoutNode } from "@herdr-relay/protocol";
import { classifyCommand } from "../../../src/session/commands.ts";
import { Session } from "../../../src/session/session.ts";

Deno.test("0.1.16 terminal selection commands refuse device run with the Mac-window reason", () => {
  const tree: LayoutNode = JSON.parse(Deno.readTextFileSync("fixtures/layouts/workbench.json"));
  const clicks: ClickState = JSON.parse(Deno.readTextFileSync("fixtures/layouts/.state/workbench.json"));
  const session = new Session({
    id: "device",
    scope: "act",
    device: "phone",
    layout: { name: "workbench", tree },
    clicks,
  });
  for (
    const name of ["terminal.select", "terminal.adjust_selection", "terminal.clear_selection", "terminal.select_all"]
  ) {
    const classification = classifyCommand(name);
    assert(classification.class === "structural", name);
    assertEquals(classification.reason, "mac-window", name);
    const result = session.run(name, {}, { modFolders: [] });
    assert(result.class === "refused", name);
    assertEquals(result.message, "Acts on the Herdr window on the Mac — not available remotely", name);
  }
});
