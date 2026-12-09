import { assert } from "@std/assert";
import { compatReport } from "../../../src/compat/check.ts";

Deno.test("compat drift does not disclose paths embedded in command names", () => {
  const report = compatReport({
    herdrDts: null,
    gpuiKit: null,
    installed: "absent",
    commands: { ok: true, names: ["/outside/private/secret"], list: [] },
    notes: [],
  }, "0.1.21");
  assert(report.drift.length > 0);
  for (const drift of report.drift) assert(!drift.detail.includes("/outside/private/secret"));
});

Deno.test("compat drift does not disclose paths embedded in installed keys", () => {
  const report = compatReport({
    herdrDts: null,
    gpuiKit: null,
    installed: { "/outside/private/secret": { "main.js": "abc" } },
    commands: { ok: true, names: [], list: [] },
    notes: [],
  }, "0.1.21");
  assert(report.drift.length > 0);
  for (const drift of report.drift) assert(!drift.detail.includes("/outside/private/secret"));
});
