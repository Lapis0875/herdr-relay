import { assertEquals } from "@std/assert";
import { definition, type JsonObject, pruneToSchema } from "@herdr-relay/protocol";
import { LOCAL_DEVICE } from "../../../src/auth/devices.ts";
import { HerdrSource, type MirrorSnapshot } from "../../../src/herdr/source.ts";
import { MirrorEndpoint } from "../../../src/mirror.ts";
import { ProfileSet } from "../../../src/policy/profiles.ts";

const pane = { pane: "p", terminal: null, tab: "t", title: "Pane", focused: true, zoomed: false, name: "Renamed" };
const windowInfo = {
  platform: "macos",
  titlebar: "system",
  buttons: true,
  maximized: false,
  fullscreen: false,
  active: true,
  visible: false,
} as const;
const focused = { space: "s", tab: "t", pane: "p", terminal: null, shown: null, agent: null, cwd: null };

Deno.test("pruneToSchema preserves input and returns document-order pointers through refs, arrays and anyOf", () => {
  const schema: JsonObject = {
    type: "object",
    additionalProperties: false,
    properties: {
      items: { type: "array", items: { $ref: "#/$defs/PaneInfo" } },
      choice: {
        anyOf: [{
          type: "object",
          properties: { yes: { type: "string" } },
          required: ["yes"],
          additionalProperties: false,
        }, { type: "null" }],
      },
    },
  };
  const input = {
    items: [{ ...pane, future_field: 1 }, { ...pane, future_field: 2 }],
    choice: { yes: "ok", extra: true },
    "top/key": true,
  };
  const before = structuredClone(input);
  const result = pruneToSchema(schema, input, definition);
  assertEquals(input, before, "pruning never mutates the received body");
  assertEquals(
    result.dropped,
    ["/items/0/future_field", "/items/1/future_field", "/choice/extra", "/top~1key"],
    "dropped JSON pointers follow document order and escape keys",
  );
  assertEquals(result.value, { items: [pane, pane], choice: { yes: "ok" } });
  const invalid = { choice: { yes: 42, extra: true } };
  assertEquals(
    pruneToSchema(schema, invalid, definition),
    { value: invalid, dropped: [] },
    "anyOf leaves an invalid value unchanged when no branch validates",
  );
});

Deno.test("mirror logs equivalent partial sets once despite document key order", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "mirror-partials-" });
  const app = `${root}/app`, state = `${root}/state`;
  await Deno.mkdir(`${app}/data/herdr-relay`, { recursive: true });
  await Deno.mkdir(state);
  const logs: string[] = [];
  const received: MirrorSnapshot[] = [];
  const endpoint = await MirrorEndpoint.start({
    appHome: app,
    stateDir: state,
    port: 7781,
    sink: {
      mirror: (snapshot) => {
        if (snapshot) received.push(snapshot);
      },
    },
    log: (line) => logs.push(line),
  });
  try {
    const route = endpoint.route();
    const context = { path: "/mirror", via: "local" as const, login: null, device: LOCAL_DEVICE };
    const post = async (body: unknown) => {
      const response = await route.handle(
        new Request("http://127.0.0.1/mirror", {
          method: "POST",
          body: JSON.stringify(body),
        }),
        context,
      );
      assertEquals(response.status, 200);
      return await response.json();
    };
    const first = await post({
      relayMod: "1.0.0",
      futureA: true,
      panes: [{ ...pane, title: 5 }],
      window: { ...windowInfo, future: true },
      focused: 42,
      futureB: true,
    });
    const second = await post({
      futureB: true,
      focused: 42,
      window: { future: true, ...windowInfo },
      panes: [{ ...pane, title: 5 }],
      futureA: true,
      relayMod: "1.0.0",
    });
    assertEquals(received[0].window, { ...windowInfo, future: true });
    assertEquals(received[1].window, { ...windowInfo, future: true });
    assertEquals(
      first.dropped,
      ["/futureA", "/futureB"],
      "first response preserves dropped document order",
    );
    assertEquals(
      second.dropped,
      ["/futureB", "/futureA"],
      "second response preserves dropped document order",
    );
    assertEquals(first.ignored, ["panes", "focused"], "first response preserves ignored key order");
    assertEquals(second.ignored, ["focused", "panes"], "second response preserves ignored key order");
    assertEquals(
      logs.filter((line) => line.startsWith("snapshot:")).length,
      1,
      "equivalent dropped/ignored sets are logged once",
    );
  } finally {
    await endpoint.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("mirror tolerates new fields, isolates invalid keys and validates the envelope", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "mirror-tolerant-" });
  const app = `${root}/app`, state = `${root}/state`;
  await Deno.mkdir(`${app}/data/herdr-relay`, { recursive: true });
  await Deno.mkdir(state);
  const snapshots: (MirrorSnapshot | null)[] = [];
  const endpoint = await MirrorEndpoint.start({
    appHome: app,
    stateDir: state,
    port: 7781,
    sink: { mirror: (s) => snapshots.push(s) },
    log: () => {},
  });
  try {
    const route = endpoint.route();
    const context = { path: "/mirror", via: "local" as const, login: null, device: LOCAL_DEVICE };
    const post = async (raw: string) => {
      const response = await route.handle(
        new Request("http://127.0.0.1/mirror", { method: "POST", body: raw }),
        context,
      );
      return { status: response.status, body: await response.json() };
    };
    let result = await post(
      JSON.stringify({
        relayMod: "1.0.0",
        panes: [{ ...pane, future_field: 9 }],
        window: windowInfo,
        future_field: true,
      }),
    );
    assertEquals(result.status, 200, "0.1.18 shape and future fields are accepted");
    assertEquals(
      result.body.dropped,
      ["/panes/0/future_field", "/future_field"],
      "nested and top-level unknown fields reported",
    );
    assertEquals(result.body.ignored, []);
    assertEquals(snapshots.at(-1)?.panes, [pane], "pane name retained and unknown field pruned");
    assertEquals(snapshots.at(-1)?.window?.visible, false, "mirror window visibility retained");
    result = await post(JSON.stringify({ relayMod: "1.0.0", window: null }));
    assertEquals(result.status, 200, "null window is accepted");
    assertEquals(snapshots.at(-1)?.window, undefined, "null window means no window update");
    result = await post(
      JSON.stringify({ relayMod: "1.0.0", panes: [{ ...pane, title: 5 }], theme: { bg: "#123" }, focused }),
    );
    assertEquals(result.status, 200, "invalid individual key does not reject envelope");
    assertEquals(result.body.ignored, ["panes"], "only invalid panes ignored");
    assertEquals(snapshots.at(-1)?.panes, undefined, "invalid panes not applied");
    assertEquals(snapshots.at(-1)?.theme, { bg: "#123" }, "valid theme applied");
    assertEquals(snapshots.at(-1)?.focused, focused, "valid focused applied");
    const extras = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`future${i}`, i]));
    result = await post(JSON.stringify({ relayMod: "1.0.0", ...extras }));
    assertEquals(result.body.dropped.length, 20, "response caps dropped pointers at 20");
    for (
      const [raw, description] of [["{", "invalid JSON"], ["[]", "array"], ["{}", "missing relayMod"], [
        '{"relayMod":"bad"}',
        "invalid relayMod",
      ], [JSON.stringify({ relayMod: "1.0.0", extra: "x".repeat(1024 * 1024) }), "over 1 MiB"]]
    ) {
      assertEquals((await post(raw)).status, 400, `${description} is rejected`);
    }
  } finally {
    await endpoint.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("cached future fields load stale; relay host window remains visible", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "mirror-cache-tolerant-" }));
  const app = `${root}/app`, state = `${root}/state`;
  await Deno.mkdir(`${app}/data/herdr-relay`, { recursive: true });
  await Deno.mkdir(state);
  await Deno.writeTextFile(
    `${app}/data/herdr-relay/mirror.json`,
    JSON.stringify({
      v: 1,
      receivedAt: new Date().toISOString(),
      snapshot: { relayMod: "1.0.0", theme: { bg: "#abc" }, panes: [{ ...pane, future_field: true }], future_field: 7 },
    }),
  );
  let cached: MirrorSnapshot | null = null;
  const endpoint = await MirrorEndpoint.start({
    appHome: app,
    stateDir: state,
    port: 7781,
    sink: {
      mirror: (s) => {
        cached = s;
      },
    },
    log: () => {},
  });
  try {
    assertEquals(endpoint.status().state, "stale", "cache with future fields is loaded stale");
    assertEquals(cached, { fresh: false, theme: { bg: "#abc" } }, "stale cache preserves look fields, not live panes");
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
      paths: { home: root, appHome: app, state, run: root, repo: root },
      env: { PATH: `${root}/no-bin` },
      profiles: await ProfileSet.load({ log: () => {} }),
      denied: { current: () => Promise.resolve([]) },
      policyLog: () => {},
      log: () => {},
    });
    try {
      source.mirror({ fresh: true, window: { ...windowInfo, active: false } as MirrorSnapshot["window"] });
      assertEquals(
        source.hostState("probe", null).window.visible,
        true,
        "bridge-built host window is visible even when Mac window is hidden",
      );
      assertEquals(source.hostState("probe", null).window.active, true, "relay window stays active");
      const updates = JSON.parse(await Deno.readTextFile("packages/protocol/samples/shapes/HostState.json")).updates;
      Object.assign(updates.app, { available: "0.1.22", downloading: true, error: null, future: "app" });
      Object.assign(updates, { mode: "notify", off_because: null, check_failed: false, future: { flag: true } });
      source.mirror({ fresh: true, updates });
      assertEquals(source.hostState("probe", null).updates, updates);
    } finally {
      source.close();
    }
  } finally {
    await endpoint.close();
    await Deno.remove(root, { recursive: true });
  }
});
