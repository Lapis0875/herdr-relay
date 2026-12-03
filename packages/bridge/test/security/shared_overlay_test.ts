import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { CONTROL_MAX_LINE_BYTES, type Emit } from "@herdr-relay/protocol";
import { HerdrSource, SHARED_FOLDER_MAX_KEYS } from "../../src/herdr/source.ts";
import { ProfileSet } from "../../src/policy/profiles.ts";
import type { ResolvedOrigin } from "../../src/views/mod.ts";

async function withSource(run: (source: HerdrSource) => void): Promise<void> {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "shared-overlay-" }));
  try {
    const appHome = join(root, "app");
    await Deno.mkdir(appHome);
    const source = await HerdrSource.start({
      appHome,
      home: root,
      core: {
        state: "closed",
        session: null,
        terminals: new Map(),
        on: () => () => {},
        docGet: () => Promise.reject(new Error("no core in this test")),
      },
      paths: { home: root, appHome, state: join(root, "state"), run: root, repo: root },
      env: { PATH: join(root, "no-bin") },
      profiles: await ProfileSet.load({ log: () => {} }),
      denied: { current: () => Promise.resolve([]) },
      policyLog: () => {},
      log: () => {},
    });
    try {
      run(source);
    } finally {
      source.close();
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

function set(
  source: HerdrSource,
  folder: string,
  key: string,
  value: string | number,
  origin: ResolvedOrigin | null = null,
) {
  const emit: Emit = { t: "emit", copy: `${folder}:b`, method: "setShared", args: [key, value] };
  source.emit({ folder, generation: 1 }, emit, origin);
}

function flood(source: HerdrSource, origin: ResolvedOrigin | null = null) {
  const value = "x".repeat(250_000);
  for (let i = 0; i < 17; i++) set(source, "a", `key-${i}`, value, origin);
}

function assertFits(source: HerdrSource, lead: string | null) {
  const line = JSON.stringify({ t: "state", state: source.hostState("b", lead) }) + "\n";
  const bytes = new TextEncoder().encode(line).length;
  assert(bytes <= CONTROL_MAX_LINE_BYTES, `state line is ${bytes} bytes`);
}

Deno.test("origin-less shared flood keeps another folder's state line within the control limit", async () => {
  await withSource((source) => {
    flood(source);
    assertFits(source, null);
  });
});

Deno.test("another folder can write after a shared flood", async () => {
  await withSource((source) => {
    flood(source);
    set(source, "b", "b-key", "v");
    assertEquals(source.hostState("b", null).shared["b-key"], "v");
  });
});

Deno.test("shared values are limited by UTF-8 bytes", async () => {
  await withSource((source) => {
    set(source, "a", "korean", "한".repeat(100_000));
    set(source, "a", "ascii", "x".repeat(200_000));
    const shared = source.hostState("b", null).shared;
    assert(!Object.hasOwn(shared, "korean"));
    assertEquals(shared.ascii, "x".repeat(200_000));
  });
});

Deno.test("replacing a shared value frees its old charge", async () => {
  await withSource((source) => {
    set(source, "a", "k1", "x".repeat(200_000));
    set(source, "a", "k1", "small");
    set(source, "a", "k2", "x".repeat(200_000));
    assertEquals(source.hostState("b", null).shared.k2, "x".repeat(200_000));
  });
});

Deno.test("overwriting shared state moves the charge to the writer", async () => {
  await withSource((source) => {
    set(source, "a", "k", "x".repeat(200_000));
    set(source, "b", "k", "x");
    set(source, "a", "k3", "x".repeat(200_000));
    const shared = source.hostState("b", null).shared;
    assertEquals(shared.k, "x");
    assertEquals(shared.k3, "x".repeat(200_000));
  });
});

Deno.test("shared key quota leaves room for another folder", async () => {
  await withSource((source) => {
    for (let i = 0; i < 300; i++) set(source, "a", `key-${i}`, 1);
    set(source, "b", "b-key", "v");
    const shared = source.hostState("b", null).shared;
    assertEquals(Object.keys(shared).filter((key) => key.startsWith("key-")).length, SHARED_FOLDER_MAX_KEYS);
    assertEquals(shared["b-key"], "v");
  });
});

Deno.test("session shared flood keeps the state line within the control limit", async () => {
  await withSource((source) => {
    const origin: ResolvedOrigin = { session: "s", scope: "act", connected: true };
    flood(source, origin);
    assertFits(source, "s");
  });
});

Deno.test("shared map byte quota limits writes across folders", async () => {
  await withSource((source) => {
    const value = "x".repeat(250_000);
    for (let i = 0; i < 17; i++) set(source, `f${i}`, `key-${i}`, value);
    assertFits(source, null);
    const shared = source.hostState("b", null).shared;
    const count = Object.keys(shared).filter((key) => key.startsWith("key-")).length;
    assert(count > 0 && count < 17, `expected some but not all writes, got ${count}`);
  });
});
