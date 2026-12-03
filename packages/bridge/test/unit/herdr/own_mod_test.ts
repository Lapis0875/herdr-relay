import { assert, assertEquals } from "@std/assert";
import { loadAppFiles } from "../../../src/herdr/files.ts";
import { layoutBlocks } from "../../../src/views/copies.ts";

Deno.test("loaded layouts hide mirror floating entries at every depth without altering other entries", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "own-mod-" });
  const mirror = { id: "mirror", content: { mod: "herdr-relay-mirror" }, edge: "right" };
  const other = {
    id: "other",
    content: { mod: "other-mod" },
    edge: "left",
    floating: [{ ...mirror, id: "nested-floating" }],
  };
  const tree = {
    id: "root",
    type: "row",
    floating: [mirror, other],
    children: [{ id: "child", type: "row", floating: [{ ...mirror, id: "nested" }], children: [] }],
  };
  const clean = {
    id: "clean",
    type: "row",
    floating: [{ id: "keep", content: { mod: "other-mod" }, edge: "right" }],
    children: [],
  };
  try {
    await Deno.mkdir(`${root}/layouts`);
    await Deno.writeTextFile(`${root}/layouts/main.json`, JSON.stringify(tree));
    await Deno.writeTextFile(`${root}/layouts/clean.json`, JSON.stringify(clean));
    const loaded = (await loadAppFiles(root, () => {}, "main")).layout.tree;
    assertEquals(loaded, {
      id: "root",
      type: "row",
      floating: [{ id: "other", content: { mod: "other-mod" }, edge: "left" }],
      children: [{ id: "child", type: "row", children: [] }],
    });
    const copies = layoutBlocks(loaded);
    assert([...copies.keys()].some((key) => key.startsWith("other-mod:")));
    assertEquals([...copies.keys()].some((key) => key.startsWith("herdr-relay-mirror:")), false);
    assertEquals((await loadAppFiles(root, () => {}, "clean")).layout.tree, clean);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
