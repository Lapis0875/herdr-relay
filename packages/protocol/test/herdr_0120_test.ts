import { assert, assertEquals } from "@std/assert";
import {
  HostStateSchema,
  type JsonObject,
  PolicyLogRecordSchema,
  PolicyProfileSchema,
  type Schema,
  validate,
  validateJson,
} from "../mod.ts";

const state = JSON.parse(Deno.readTextFileSync("packages/protocol/samples/shapes/HostState.json"));
const log = JSON.parse(Deno.readTextFileSync("packages/protocol/samples/shapes/PolicyLogRecord.json"));
const doc = (name: string) => JSON.parse(Deno.readTextFileSync(`packages/protocol/schema/${name}.schema.json`));
function both(
  schema: Schema<unknown>,
  file: string,
  value: unknown,
  ok: boolean,
) {
  assertEquals(validate(schema, value).ok, ok);
  const json = doc(file);
  assertEquals(validateJson(json, value, (name) => (json.$defs as Record<string, JsonObject>)[name]).length === 0, ok);
}

Deno.test("0.1.20 host fields are optional except layoutOptions, in both schemas", () => {
  const legacy = structuredClone(state);
  delete legacy.agents[0].since;
  delete legacy.agents[0].pane_name;
  delete legacy.panes[0].name;
  delete legacy.panes[0].program_background;
  delete legacy.window.visible;
  both(HostStateSchema, "host-state", legacy, true);
  const modern = structuredClone(legacy);
  Object.assign(modern.agents[0], { since: 123, pane_name: "Shell" });
  Object.assign(modern.panes[0], { name: "Shell", program_background: "#000000" });
  modern.window.visible = true;
  both(HostStateSchema, "host-state", modern, true);
  modern.agents[0].since = "yesterday";
  both(HostStateSchema, "host-state", modern, false);
  delete legacy.layoutOptions;
  both(HostStateSchema, "host-state", legacy, false);
  const invalid = JSON.parse(
    Deno.readTextFileSync("packages/protocol/samples/invalid/shapes/HostState.layout-option-number.json"),
  );
  both(HostStateSchema, "host-state", invalid, false);
  invalid.layoutOptions.compact = false;
  both(HostStateSchema, "host-state", invalid, true);
});

Deno.test("0.1.20 E17 is a policy rule and an enabled profile row", () => {
  both(PolicyLogRecordSchema, "policy-log-record", { ...log, rule: "E17" }, true);
  both(PolicyLogRecordSchema, "policy-log-record", { ...log, rule: "E99" }, false);
  const profile = { id: "example", folders: ["example"], exec: { rows: ["E17"] } };
  assert(validate(PolicyProfileSchema, profile).ok);
  assert(!validate(PolicyProfileSchema, { ...profile, exec: { rows: ["E18"] } }).ok);
});
