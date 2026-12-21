import { assert, assertEquals } from "@std/assert";
import { CONTRACT_PINS } from "../../../src/compat/pins.ts";
import { classifyCommand } from "../../../src/session/commands.ts";

Deno.test("all 0.1.21 commands are classified, including download update", () => {
  for (const name of CONTRACT_PINS.versions["0.1.21"].commands) {
    assert(classifyCommand(name).class !== "unknown", name);
  }
  const command = classifyCommand("app.download_update");
  assert(command.class === "structural");
  assertEquals(command.reason, "mac-app");
});
