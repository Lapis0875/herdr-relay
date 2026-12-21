import { assertEquals } from "@std/assert";
import { type JsonObject, PolicyLogRecordSchema, type Schema, validate, validateJson } from "../mod.ts";

const base = JSON.parse(Deno.readTextFileSync("packages/protocol/samples/shapes/PolicyLogRecord.json"));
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

Deno.test("policy log records carry an optional sh -c literal hash, 64 lowercase hex digits, in both schemas", () => {
  const hash = "690a972751e65352abe68724883b26fc5b11acc81984d17f9cdc57c1acc36cab";
  both(PolicyLogRecordSchema, "policy-log-record", base, true);
  both(PolicyLogRecordSchema, "policy-log-record", { ...base, literal: hash }, true);
  both(PolicyLogRecordSchema, "policy-log-record", { ...base, literal: "xyz" }, false);
  both(PolicyLogRecordSchema, "policy-log-record", { ...base, literal: hash.toUpperCase() }, false);
  both(PolicyLogRecordSchema, "policy-log-record", { ...base, literal: hash.slice(0, -1) }, false);
  both(PolicyLogRecordSchema, "policy-log-record", { ...base, literal: 7 }, false);
});
