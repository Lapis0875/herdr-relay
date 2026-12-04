import { assert, assertEquals } from "@std/assert";
import { CONTRACT_PINS } from "../../../src/compat/pins.ts";
import { classifyCommand } from "../../../src/session/commands.ts";

Deno.test("0.1.20 command capture is classified and new refusals match their existing categories", () => {
  for (const name of CONTRACT_PINS.versions["0.1.20"].commands) assert(classifyCommand(name).class !== "unknown", name);
  assertEquals(classifyCommand("agent.select").class, "session");
  for (
    const [name, precedent] of [["pane.rename", "tab.rename"], ["pane.resize", "pane.swap"], [
      "app.restart",
      "app.quit",
    ], ["terminal.send_key", "terminal.paste"]]
  ) {
    const actual = classifyCommand(name);
    const existing = classifyCommand(precedent);
    assert(actual.class === "structural" && existing.class === "structural");
    assertEquals(actual.reason, existing.reason, name);
    assertEquals(actual.message, existing.message, name);
  }
});
