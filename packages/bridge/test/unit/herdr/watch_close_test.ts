import { assert, assertRejects } from "@std/assert";
import { delay } from "@std/async";
import { join } from "@std/path";
import type { Rpc } from "@herdr-relay/protocol";
import { HerdrSource } from "../../../src/herdr/source.ts";
import { FolderWatches, WATCH_DEBOUNCE_MS } from "../../../src/herdr/watch.ts";
import { ProfileSet } from "../../../src/policy/profiles.ts";

const STOPPING = "the bridge is stopping";

/** `call`, or a rejection naming `what` when it has not settled in 2 s (a regression would wait on a new watch). */
async function settled<T>(call: Promise<T>, what: string): Promise<T> {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => late.reject(new Error(`${what} did not settle`)), 2_000);
  try {
    return await Promise.race([call, late.promise]);
  } finally {
    clearTimeout(timer);
  }
}

Deno.test("FolderWatches rejects a wait after close without opening a watch", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const dir = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "watch-closed-" }));
  try {
    const watches = new FolderWatches(() => {});
    watches.close();
    // The resource sanitizer fails the test if this opened a `Deno.watchFs`.
    await assertRejects(() => settled(watches.wait("probe", 1, dir), "the wait"), Error, STOPPING);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("watchFolder settles without watching again when the source closes while a batch is filtered", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "watch-close-" }));
  try {
    const appHome = join(root, "app");
    const folder = join(appHome, "mods/probe");
    await Deno.mkdir(folder, { recursive: true });
    // The deny list: known at once for the call's folder check; held for the first batch until the test releases it,
    // then naming the whole folder, so the batch filters to nothing.
    let calls = 0;
    const release = Promise.withResolvers<readonly string[]>();
    const denied = {
      current(): Promise<readonly string[] | null> {
        return ++calls === 1 ? Promise.resolve([]) : release.promise;
      },
    };
    const source = await HerdrSource.start({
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
    const msg = { t: "rpc", id: 1, copy: "probe:b", method: "watchFolder", args: [folder] } as Rpc;
    const call = source.rpc({ folder: "probe", generation: 1 }, msg, null);
    // Change the folder until a batch reaches the deny list (a new watch may miss the first events), slower than the
    // watch's debounce, which each change restarts.
    for (let i = 0; i < 20 && calls < 2; i++) {
      await Deno.writeTextFile(join(folder, "changed"), String(i));
      await delay(WATCH_DEBOUNCE_MS * 3);
    }
    assert(calls >= 2, "no change reached the deny list");
    source.close();
    release.resolve([folder]);
    // Settles with the shutdown, without waiting again (the resource sanitizer fails the test on a new watch).
    await assertRejects(() => settled(call, "the watchFolder call"), Error, STOPPING);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
