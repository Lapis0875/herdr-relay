import { assert, assertNotEquals } from "@std/assert";
import { join } from "@std/path";
import { ModSurface } from "../../../src/hosts/surface.ts";

Deno.test("changing declarations produces a distinct surface for subsequent hosts", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "surface-refresh-" });
  try {
    const appHome = join(root, "app"), run = join(root, "run");
    await Deno.mkdir(appHome);
    await Deno.mkdir(run);
    const declarations = join(appHome, "herdr.d.ts");
    await Deno.writeTextFile(declarations, "export function home(): string;\n");
    const surface = await ModSurface.create({
      appHome,
      modhost: "packages/modhost",
      run,
      runReal: await Deno.realPath(run),
      log: () => {},
    });
    const before = surface.current();
    assert(before);
    await Deno.writeTextFile(declarations, "export function home(): string;\nexport function future(): void;\n");
    assert(await surface.refresh());
    const after = surface.current();
    assert(after);
    assertNotEquals(after.dir, before.dir);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
