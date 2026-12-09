import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { DECL_LIMITS, DECL_NAME, parseGpuiKitDts, parseHerdrDts } from "../../src/hosts/declarations.ts";
import { ModSurface, readDeclarations, type ShimManifest, surfaceFiles } from "../../src/hosts/surface.ts";
// Run the same real Seatbelt probe in the security suite, including its surface read/write denial checks.
import "../views/declared_surface_test.ts";

Deno.test("S46 untrusted declarations cannot inject paths or JavaScript into a surface", async () => {
  const text = [
    "export function valid(): void;",
    'export function bad"quote(): void;',
    "export function bad*/comment(): void;",
    "export function __proto__(): void;",
    "export function constructor(): void;",
    "export function class(): void;",
  ].join("\n");
  const parsed = parseHerdrDts(text);
  assert(parsed.rejected >= 2);
  assert(parsed.modules[0].exports.every((entry) => DECL_NAME.test(entry.name)));
  const invalidModules = parseGpuiKitDts(
    'declare module "../x" {\n  export function x(): void;\n}\ndeclare module "file:///etc/passwd" {\n  export function x(): void;\n}',
  );
  assertEquals(invalidModules.modules, []);
  assertEquals(invalidModules.rejected, 2);
  const manifest: ShimManifest = JSON.parse(await Deno.readTextFile("packages/modhost/src/shims/exports.json"));
  const files = surfaceFiles(parsed.modules, manifest, await Deno.realPath("packages/modhost"));
  const generated = [...files.values()].join("\n");
  assert(!generated.includes('bad"quote'));
  assert(!generated.includes("bad*/comment"));
  const manyText = Array.from({ length: 100000 }, (_, i) => `export function name${i}(): void;`).join("\n");
  const many = parseHerdrDts(manyText);
  assertEquals(many.modules[0].exports.length, DECL_LIMITS.exportsPerModule);
  assert(many.rejected > 0);

  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "surface-limit-" });
  try {
    const appHome = join(root, "app"), run = join(root, "run");
    await Deno.mkdir(appHome);
    await Deno.mkdir(run);
    await Deno.writeTextFile(join(appHome, "herdr.d.ts"), "export function valid(): void;\n");
    await Deno.writeTextFile(join(appHome, "gpui-kit.d.ts"), " ".repeat(9 * 1024 * 1024));
    const surface = await ModSurface.create({
      appHome,
      modhost: "packages/modhost",
      run,
      runReal: await Deno.realPath(run),
      log: () => {},
    });
    assertEquals(surface.current(), null);
    assert(surface.report().fallback);
    await Deno.writeTextFile(join(appHome, "gpui-kit.d.ts"), "");
    await Deno.writeTextFile(join(appHome, "herdr.d.ts"), manyText);
    await surface.refresh();
    assertEquals(surface.current(), null);
    assert(surface.report().fallback);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("a declaration file that is not a regular file falls back with its reason", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "surface-kind-" });
  try {
    await Deno.mkdir(join(root, "herdr.d.ts"));
    const read = await readDeclarations(root);
    assertEquals(read.fallback, "herdr.d.ts is not a regular file");
    await Deno.remove(join(root, "herdr.d.ts"));
    await Deno.writeTextFile(join(root, "herdr.d.ts"), "export function valid(): void;\n");
    await Deno.mkdir(join(root, "gpui-kit.d.ts"));
    const kit = await readDeclarations(root);
    assert(kit.fallback === null || !kit.fallback.includes("changed"));
    await Deno.remove(join(root, "gpui-kit.d.ts"));
    await Deno.writeTextFile(join(root, "gpui-kit.d.ts"), " ".repeat(9 * 1024 * 1024));
    assert((await readDeclarations(root)).fallback?.includes("is over"));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
