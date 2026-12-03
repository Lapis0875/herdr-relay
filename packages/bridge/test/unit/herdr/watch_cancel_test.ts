import { assert, assertEquals, assertThrows } from "@std/assert";
import { delay } from "@std/async";
import { join } from "@std/path";
import type { Emit, Rpc } from "@herdr-relay/protocol";
import { HerdrSource } from "../../../src/herdr/source.ts";
import { ProfileSet } from "../../../src/policy/profiles.ts";
import { FolderWatches, MAX_WATCHES_PER_FOLDER, WATCH_DEBOUNCE_MS } from "../../../src/herdr/watch.ts";

async function settled<T>(promise: Promise<T>): Promise<T> {
  const timer = Promise.withResolvers<never>();
  const id = setTimeout(() => timer.reject(new Error("watch did not settle")), 2000);
  try {
    return await Promise.race([promise, timer.promise]);
  } finally {
    clearTimeout(id);
  }
}

Deno.test("watch cancel resolves only its keyed waiter; another receives a later change", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const dir = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "watch-cancel-" }));
  const watches = new FolderWatches(() => {});
  try {
    const first = watches.wait("probe", 1, dir, 1);
    const second = watches.wait("probe", 1, dir, 2);
    watches.cancel("probe", 1, 1);
    void first.catch(() => {});
    void second.catch(() => {});
    assertEquals(await settled(first), []);
    const file = join(dir, "changed");
    await Deno.writeTextFile(file, "changed");
    assert((await settled(second)).includes(file));
  } finally {
    watches.close();
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("watch cancel ignores unknown keys, other folders, and different generations", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const dir = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "watch-key-" }));
  const watches = new FolderWatches(() => {});
  try {
    const wait = watches.wait("probe", 3, dir, 42);
    watches.cancel("probe", 3, 99);
    watches.cancel("other", 3, 42);
    watches.cancel("probe", 2, 42);
    watches.cancel("probe", 4, 42);
    // A genuine filesystem batch may arrive at any time, but must never be the empty cancellation result.
    const file = join(dir, "changed");
    await Deno.writeTextFile(file, "changed");
    assert((await settled(wait)).length > 0);
    watches.cancel("probe", 3, 42);
  } finally {
    watches.close();
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("watch cancel releases a full folder's watch slot", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "watch-slots-" }));
  const watches = new FolderWatches(() => {});
  const waits: Promise<string[]>[] = [];
  try {
    for (let i = 0; i <= MAX_WATCHES_PER_FOLDER; i++) await Deno.mkdir(join(root, String(i)));
    for (let i = 0; i < MAX_WATCHES_PER_FOLDER; i++) {
      const wait = watches.wait("probe", 1, join(root, String(i)), i);
      waits.push(wait);
      void wait.catch(() => {});
    }
    const extra = join(root, String(MAX_WATCHES_PER_FOLDER));
    assertThrows(() => watches.wait("probe", 1, extra, 999));
    watches.cancel("probe", 1, 0);
    assertEquals(await settled(waits[0]), []);
    const replacement = watches.wait("probe", 1, extra, 999);
    void replacement.catch(() => {});
    watches.cancel("probe", 1, 999);
    assertEquals(await settled(replacement), []);
  } finally {
    watches.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("watchFolder cancellation during deny-list filtering discards a non-empty batch", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "watch-filter-cancel-" }));
  const release = Promise.withResolvers<readonly string[]>();
  let source: HerdrSource | undefined;
  try {
    const appHome = join(root, "app");
    const folder = join(appHome, "mods/probe");
    await Deno.mkdir(folder, { recursive: true });
    let calls = 0;
    const denied = {
      current(): Promise<readonly string[] | null> {
        return ++calls === 1 ? Promise.resolve([]) : release.promise;
      },
    };
    source = await HerdrSource.start({
      appHome,
      home: root,
      core: {
        state: "closed" as const,
        session: null,
        terminals: new Map(),
        on: () => () => {},
        docGet: () => Promise.reject(new Error("no core in this test")),
      },
      paths: { home: root, appHome, state: join(root, "state"), run: root, repo: root },
      env: { PATH: join(root, "no-bin") },
      profiles: await ProfileSet.load({ log: () => {} }),
      policyLog: () => {},
      denied,
      log: () => {},
    });
    const host = { folder: "probe", generation: 1 };
    const msg = { t: "rpc", id: 71, copy: "probe:b", method: "watchFolder", args: [folder] } as Rpc;
    const call = source.rpc(host, msg, null);
    void call.catch(() => {});
    for (let i = 0; i < 20 && calls < 2; i++) {
      await Deno.writeTextFile(join(folder, "changed"), String(i));
      await delay(WATCH_DEBOUNCE_MS * 3);
    }
    assert(calls >= 2, "no batch reached the deny-list filter");
    source.emit(host, { t: "emit", copy: "probe:b", method: "watchFolder.cancel", args: [71] } as Emit, null);
    release.resolve([]);
    assertEquals(await settled(call), []);
  } finally {
    release.resolve([]);
    source?.close();
    await Deno.remove(root, { recursive: true });
  }
});
