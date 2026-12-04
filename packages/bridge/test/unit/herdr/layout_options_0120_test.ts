import { assertEquals } from "@std/assert";
import type { JsonObject, LayoutNode } from "@herdr-relay/protocol";
import { layoutOptionValues } from "../../../src/herdr/look.ts";
import { delay } from "@std/async";
import { HerdrSource } from "../../../src/herdr/source.ts";
import { ProfileSet } from "../../../src/policy/profiles.ts";

const choices = [{ value: "short", label: "Short" }, { value: "long", label: "Long" }];
const option = (options: unknown, settings: JsonObject = {}, name = "main") =>
  layoutOptionValues({ options } as LayoutNode, settings, name);

Deno.test("0.1.20 layout options validate declarations and saved values", () => {
  const options = JSON.parse(JSON.stringify({
    compact: { label: "Compact", kind: "switch", default: false },
    detail: { label: "Detail", kind: "choice", default: "short", choices },
    invalid_switch: { label: "Bad", kind: "switch", default: "yes" },
    invalid_kind: { label: "Bad", kind: "slider", default: 1 },
    no_label: { kind: "switch", default: true },
    empty_label: { label: "", kind: "switch", default: true },
    "Bad-key": { label: "Bad", kind: "switch", default: true },
    too_few: { label: "Bad", kind: "choice", default: "short", choices: [choices[0]] },
    duplicate: { label: "Bad", kind: "choice", default: "short", choices: [choices[0], choices[0]] },
    bad_default: { label: "Bad", kind: "choice", default: "missing", choices },
    bad_choice_label: {
      label: "Bad",
      kind: "choice",
      default: "short",
      choices: [choices[0], { value: "long", label: "" }],
    },
    too_many: {
      label: "Bad",
      kind: "choice",
      default: "short",
      choices: Array.from({ length: 7 }, (_, i) => ({ value: `${i}`, label: `${i}` })),
    },
  }));
  Object.defineProperty(options, "__proto__", {
    value: { label: "Bad", kind: "switch", default: true },
    enumerable: true,
  });
  assertEquals(option(options), { compact: false, detail: "short" });
  assertEquals(option(options, { layouts: { main: { compact: true, detail: "long" } } }), {
    compact: true,
    detail: "long",
  });
  assertEquals(option(options, { layouts: { main: { compact: "true", detail: "missing" } } }), {
    compact: false,
    detail: "short",
  });
  assertEquals(option(options, { layouts: { other: { compact: true, detail: "long" } } }), {
    compact: false,
    detail: "short",
  });
  const inheritedLayout = Object.create({ main: { compact: true, detail: "long" } }) as JsonObject;
  assertEquals(option(options, { layouts: inheritedLayout }), { compact: false, detail: "short" });
  const inheritedOptions = Object.create({ compact: true, detail: "long" }) as JsonObject;
  assertEquals(option(options, { layouts: { main: inheritedOptions } }), { compact: false, detail: "short" });
  assertEquals(option(undefined), {});
  assertEquals(option("invalid"), {});
});

Deno.test("layout option settings stay live and do not come from mirror settings", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "layout-options-" }));
  const app = `${root}/app`;
  await Deno.mkdir(`${app}/layouts`, { recursive: true });
  await Deno.writeTextFile(
    `${app}/layouts/main.json`,
    JSON.stringify({
      id: "root",
      type: "row",
      children: [],
      options: { compact: { label: "Compact", kind: "switch", default: false } },
    }),
  );
  await Deno.writeTextFile(`${app}/settings.json`, "{}");
  const source = await HerdrSource.start({
    appHome: app,
    home: root,
    core: {
      state: "closed",
      session: null,
      terminals: new Map(),
      on: () => () => {},
      docGet: () => Promise.reject(new Error("no core")),
    },
    paths: { home: root, appHome: app, state: root, run: root, repo: root },
    env: { PATH: `${root}/no-bin` },
    profiles: await ProfileSet.load({ log: () => {} }),
    denied: { current: () => Promise.resolve([]) },
    policyLog: () => {},
    log: () => {},
  });
  try {
    assertEquals(source.hostState("probe", null).layoutOptions, { compact: false });
    let changed = false;
    const unsubscribe = source.subscribe((event) => {
      if (event.kind === "state") changed = true;
    });
    await Deno.writeTextFile(`${app}/settings.json`, JSON.stringify({ layouts: { main: { compact: true } } }));
    const deadline = Date.now() + 5000;
    while ((!changed || !source.hostState("probe", null).layoutOptions.compact) && Date.now() < deadline) {
      await delay(25);
    }
    assertEquals(changed, true);
    assertEquals(source.hostState("probe", null).layoutOptions, { compact: true });
    source.mirror({ fresh: true, settings: { theme: "other" } });
    assertEquals(source.hostState("probe", null).layoutOptions, { compact: true });
    unsubscribe();
  } finally {
    source.close();
    await Deno.remove(root, { recursive: true });
  }
});
