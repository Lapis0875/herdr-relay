import { assert, assertEquals } from "@std/assert";
import {
  BridgeMessageSchema,
  CompatImpactSchema,
  CompatUpdateSchema,
  decodeBridgeMessageTolerant,
  HostStateSchema,
  type JsonObject,
  validate,
  validateJson,
} from "../mod.ts";

const state = JSON.parse(Deno.readTextFileSync("packages/protocol/samples/shapes/HostState.json"));
const hostDoc = JSON.parse(Deno.readTextFileSync("packages/protocol/schema/host-state.schema.json"));
const validHostDoc = (value: unknown) =>
  validateJson(hostDoc, value, (name) => (hostDoc.$defs as Record<string, JsonObject>)[name]).length === 0;

Deno.test("0.1.21 open update and window fields preserve legacy validation and known types", () => {
  const legacy = structuredClone(state);
  assert(validate(HostStateSchema, legacy).ok);
  assert(validHostDoc(legacy));
  const modern = structuredClone(legacy);
  Object.assign(modern.updates.app, { available: "0.1.22", downloading: true, error: null, future: 1 });
  Object.assign(modern.updates, { mode: "future-mode", off_because: null, check_failed: false, future: "value" });
  modern.updates.core.future = true;
  modern.updates.notes.push({ version: "1", date: "today", items: [], spotlight: false, future: 7 });
  modern.window.future = { value: 1 };
  const valid = validate(HostStateSchema, modern);
  assert(valid.ok);
  assert(validHostDoc(modern));
  assertEquals(valid.value.updates, modern.updates);
  assertEquals(valid.value.window, modern.window);
  modern.updates.app.downloading = "yes";
  assert(!validate(HostStateSchema, modern).ok);
  assert(!validHostDoc(modern));
  modern.updates.app.downloading = true;
  modern.window.active = "yes";
  assert(!validate(HostStateSchema, modern).ok);
  assert(!validHostDoc(modern));
});

Deno.test("compat impact and update enforce their wire bounds", () => {
  const entry = { kind: "mod-call", detail: "x".repeat(300), folder: "f".repeat(128) };
  assert(validate(CompatImpactSchema, entry).ok);
  assert(!validate(CompatImpactSchema, { ...entry, detail: "" }).ok);
  assert(!validate(CompatImpactSchema, { ...entry, detail: "x".repeat(301) }).ok);
  assert(!validate(CompatImpactSchema, { ...entry, folder: "f".repeat(129) }).ok);
  const compat = { herdrVersion: "0.1.21", tested: true, drift: [], impact: Array(8).fill(entry) };
  assert(validate(CompatUpdateSchema, { t: "compat", compat }).ok);
  assert(!validate(CompatUpdateSchema, { t: "compat", compat: { ...compat, impact: Array(9).fill(entry) } }).ok);
});

Deno.test("hello.compat never carries impact: refused by both validators, pruned by the tolerant decode", () => {
  const hello = JSON.parse(Deno.readTextFileSync("packages/protocol/samples/bridge/hello.json"));
  const doc = JSON.parse(Deno.readTextFileSync("packages/protocol/schema/bridge-message.schema.json"));
  const docOk = (value: unknown) =>
    validateJson(doc, value, (name) => (doc.$defs as Record<string, JsonObject>)[name]).length === 0;
  assert(validate(BridgeMessageSchema, hello).ok);
  assert(docOk(hello));
  const withImpact = structuredClone(hello);
  withImpact.compat.impact = [{ kind: "command", detail: "1 command not available on devices yet: tab.pin" }];
  assert(!validate(BridgeMessageSchema, withImpact).ok);
  assert(!docOk(withImpact));
  const decoded = decodeBridgeMessageTolerant(JSON.stringify(withImpact));
  assert(decoded.ok);
  assertEquals(decoded.dropped, ["/compat/impact"]);
  assertEquals(decoded.value, hello);
  // The `compat` message still carries it.
  const update = { t: "compat", compat: { ...hello.compat, impact: withImpact.compat.impact } };
  assert(validate(BridgeMessageSchema, update).ok);
  assert(docOk(update));
});

Deno.test("tolerant bridge decode removes extras but refuses unknown types and mistyped fields", () => {
  const valid = decodeBridgeMessageTolerant(JSON.stringify({ t: "ack", id: 1, ok: true }));
  assert(valid.ok);
  assertEquals(valid.dropped, []);
  const extra = decodeBridgeMessageTolerant(JSON.stringify({ t: "ack", id: 1, ok: true, future: 3 }));
  assert(extra.ok);
  assertEquals(extra.dropped, ["/future"]);
  assertEquals(extra.value, { t: "ack", id: 1, ok: true });
  assert(!decodeBridgeMessageTolerant(JSON.stringify({ t: "future" })).ok);
  assert(!decodeBridgeMessageTolerant(JSON.stringify({ t: "ack", id: 1, ok: "true", future: 3 })).ok);
});
