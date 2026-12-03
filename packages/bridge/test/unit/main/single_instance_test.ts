import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { EXIT_FAILURE, runBridge } from "../../../src/main.ts";
import { resolvePlatform } from "../../../src/platform.ts";

Deno.test("busy bridge port preserves discovery bytes and creates no run root", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.makeTempDir({ dir: await Deno.realPath(".tmp"), prefix: "single-instance-" });
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  try {
    const state = join(root, ".herdr/herdr-relay");
    await Deno.mkdir(state, { recursive: true });
    const file = join(state, "mirror-endpoint.json");
    const bytes = new TextEncoder().encode('{"v":1,"pid":123,"port":7781}\n');
    await Deno.writeFile(file, bytes);
    const values: Record<string, string> = {
      HOME: root,
      TMPDIR: root,
      HERDR_RELAY_PORT: String((listener.addr as Deno.NetAddr).port),
      HERDR_RELAY_DEV: "insecure-no-sandbox",
    };
    const platform = resolvePlatform({ os: "darwin", env: () => undefined, isFile: () => false, mayRun: () => false });
    assertEquals(await runBridge({ platform: () => platform, env: { get: (key) => values[key] } }), EXIT_FAILURE);
    assertEquals(await Deno.readFile(file), bytes);
    assertEquals([...await Array.fromAsync(Deno.readDir(state))].map((e) => e.name), ["mirror-endpoint.json"]);
    assertEquals([...await Array.fromAsync(Deno.readDir(root))].map((e) => e.name).sort(), [".herdr"]);
  } finally {
    listener.close();
    await Deno.remove(root, { recursive: true });
  }
});
