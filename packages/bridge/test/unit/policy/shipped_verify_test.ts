import { assert, assertEquals } from "@std/assert";
import { delay } from "@std/async";
import { join } from "@std/path";
import { fnv1a64, ShippedFolders, verifyShippedFolder } from "../../../src/policy/shipped.ts";
import { prepareLink } from "../../security/git_link.ts";

Deno.test("FNV-1a matches an independent BigInt reference", () => {
  let seed = 123456789;
  for (let size = 0; size < 512; size++) {
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      bytes[i] = seed >>> 24;
    }
    let hash = 0xcbf29ce484222325n;
    for (const byte of bytes) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
    assertEquals(fnv1a64(bytes), hash.toString(16).padStart(16, "0"));
  }
});

Deno.test("every 0.1.21 installed mod matches the generic app home", async () => {
  const installed: Record<string, Record<string, string>> = JSON.parse(
    await Deno.readTextFile("fixtures/contract/0.1.21/installed.json"),
  );
  const home = await Deno.realPath("fixtures/generic-home");
  for (const [folder, files] of Object.entries(installed)) {
    if (folder.startsWith("layout:")) continue;
    assertEquals(await verifyShippedFolder(home, folder, files), { ok: true }, folder);
  }
});

Deno.test("shipped verification rejects modified, missing, extra, linked and unsafe paths", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "shipped-" });
  try {
    const home = await Deno.realPath(root);
    const folder = join(home, "mods", "probe");
    await Deno.mkdir(folder, { recursive: true });
    const file = join(folder, "main.js");
    await Deno.writeTextFile(file, "original");
    const listed = { "main.js": fnv1a64(new TextEncoder().encode("original")) };
    assert((await verifyShippedFolder(home, "probe", listed)).ok);
    assert(!(await verifyShippedFolder(home, "probe", { "../main.js": listed["main.js"] })).ok);
    await Deno.writeTextFile(file, "modified");
    assert(!(await verifyShippedFolder(home, "probe", listed)).ok);
    await Deno.writeTextFile(file, "original");
    await Deno.writeTextFile(join(folder, "extra"), "x");
    assert(!(await verifyShippedFolder(home, "probe", listed)).ok);
    await Deno.remove(join(folder, "extra"));
    await Deno.remove(file);
    assert(!(await verifyShippedFolder(home, "probe", listed)).ok);
    await Deno.writeTextFile(join(home, "target"), "original");
    const linkRoot = join(home, "link-work");
    await Deno.mkdir(linkRoot);
    await (await prepareLink(linkRoot, file, join(home, "target")))();
    assert(!(await verifyShippedFolder(home, "probe", listed)).ok);
    const folderLinkRoot = join(home, "folder-link-work");
    await Deno.mkdir(folderLinkRoot);
    await (await prepareLink(folderLinkRoot, join(home, "mods", "link"), folder))();
    assert(!(await verifyShippedFolder(home, "link", listed)).ok);
    const shipped = new ShippedFolders({ appHome: home, log: () => {} });
    assertEquals(await shipped.verify("probe"), false);
    await Deno.writeTextFile(join(home, "installed.json"), "not json");
    assertEquals(await shipped.verify("probe"), false);
    await Deno.writeTextFile(join(home, "installed.json"), " ".repeat((1 << 20) + 1));
    assertEquals(await shipped.verify("probe"), false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

/** An app home whose `mods/probe` lists two large files (slow to hash) and a small `main.js`. */
async function slowHome() {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "shipped-race-" });
  const home = await Deno.realPath(root);
  const folder = join(home, "mods", "probe");
  await Deno.mkdir(folder, { recursive: true });
  const big = new Uint8Array(7 << 20).map((_, i) => (i * 31) & 255);
  await Deno.writeFile(join(folder, "a.bin"), big);
  await Deno.writeFile(join(folder, "b.bin"), big.map((v) => v ^ 1));
  await Deno.writeTextFile(join(folder, "main.js"), "export default 1");
  const listing = {
    "a.bin": fnv1a64(big),
    "b.bin": fnv1a64(big.map((v) => v ^ 1)),
    "main.js": fnv1a64(new TextEncoder().encode("export default 1")),
  };
  const list = (value: Record<string, string>) =>
    Deno.writeTextFile(join(home, "installed.json"), JSON.stringify({ probe: value }));
  return { root, home, folder, listing, list, wrong: { ...listing, "a.bin": "0000000000000000" } };
}

Deno.test("a slower, older check never overwrites a newer result (match then mismatch)", async () => {
  const h = await slowHome();
  try {
    await h.list(h.listing);
    const logs: string[] = [];
    const shipped = new ShippedFolders({ appHome: h.home, log: (line) => logs.push(line) });
    const older = shipped.verify("probe"); // hashes 14 MiB
    await delay(15);
    await h.list(h.wrong);
    const newer = shipped.verify("probe");
    assertEquals(await newer, false);
    await older;
    assertEquals(shipped.has("probe"), false, "the last call's result stands");
    assertEquals(logs.length, 1, logs.join("\n"));
    assert(logs[0].startsWith("mods/probe:") && logs[0].endsWith("; not taken as Herdr's own copy"), logs[0]);
  } finally {
    await Deno.remove(h.root, { recursive: true });
  }
});

Deno.test("a slower, older check never overwrites a newer result (mismatch then match)", async () => {
  const h = await slowHome();
  try {
    await h.list(h.wrong);
    const logs: string[] = [];
    const shipped = new ShippedFolders({ appHome: h.home, log: (line) => logs.push(line) });
    const older = shipped.verify("probe");
    await delay(15);
    await h.list(h.listing);
    const newer = shipped.verify("probe");
    assertEquals(await newer, true);
    await older;
    assertEquals(shipped.has("probe"), true, "the last call's result stands");
    // Whatever the older check saw, a mismatch is never logged after the match that replaced it.
    const lastMismatch = logs.findLastIndex((l) => l.includes("not taken"));
    const again = logs.findIndex((l) => l.includes("installed it again"));
    assert(again === -1 ? lastMismatch <= 0 : lastMismatch < again, logs.join("\n"));
  } finally {
    await Deno.remove(h.root, { recursive: true });
  }
});

Deno.test("refresh alongside verify reports a change once and logs it once", async () => {
  const h = await slowHome();
  try {
    await h.list(h.listing);
    const logs: string[] = [];
    const shipped = new ShippedFolders({ appHome: h.home, log: (line) => logs.push(line) });
    assertEquals(await shipped.verify("probe"), true);
    assertEquals(logs, []);
    const main = join(h.folder, "main.js");
    // verify first: its check made the change, refresh's own check saw none.
    await Deno.writeTextFile(main, "edited");
    const [verified, refreshed] = await Promise.all([shipped.verify("probe"), shipped.refresh()]);
    assertEquals(verified, false);
    assertEquals(refreshed, []);
    assertEquals(logs.length, 1, logs.join("\n"));
    // The folder is Herdr's again (logged once), then refresh first: it reports the change, verify does not log twice.
    await Deno.writeTextFile(main, "export default 1");
    assertEquals(await shipped.verify("probe"), true);
    assertEquals(logs.length, 2);
    assert(logs[1].includes("installed it again"), logs[1]);
    await Deno.writeTextFile(main, "edited again");
    const [changed, again] = await Promise.all([shipped.refresh(), shipped.verify("probe")]);
    assertEquals(changed, ["probe"]);
    assertEquals(again, false);
    assertEquals(logs.length, 3, logs.join("\n"));
    assertEquals(shipped.has("probe"), false);
  } finally {
    await Deno.remove(h.root, { recursive: true });
  }
});

Deno.test("an unusable installed.json is logged once per reason, in the order the reads started", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "shipped-installed-" });
  try {
    const home = await Deno.realPath(root);
    const logs: string[] = [];
    const shipped = new ShippedFolders({ appHome: home, log: (line) => logs.push(line) });
    const tail = ": no mod folder is taken as Herdr's own copy";
    await Promise.all([shipped.verify("a"), shipped.verify("b"), shipped.verify("c")]);
    assertEquals(logs, [`no installed.json${tail}`]);
    await Deno.writeTextFile(join(home, "installed.json"), "not json");
    await Promise.all([shipped.verify("a"), shipped.verify("b")]);
    await shipped.verify("a");
    assertEquals(logs, [`no installed.json${tail}`, `installed.json is not JSON${tail}`]);
    await Deno.remove(join(home, "installed.json"));
    await shipped.verify("c");
    assertEquals(logs.length, 3);
    assertEquals(logs[2], `no installed.json${tail}`);
    // Unlisted folders are not logged by name.
    await Deno.writeTextFile(join(home, "installed.json"), "{}");
    await shipped.verify("a");
    assertEquals(logs.length, 3);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("many queued checks of one folder finish in call order and leave it usable", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "shipped-queue-" });
  try {
    const home = await Deno.realPath(root);
    await Deno.mkdir(join(home, "mods", "probe"), { recursive: true });
    await Deno.writeTextFile(join(home, "mods", "probe", "main.js"), "x");
    await Deno.writeTextFile(
      join(home, "installed.json"),
      JSON.stringify({ probe: { "main.js": fnv1a64(new TextEncoder().encode("x")) } }),
    );
    const shipped = new ShippedFolders({ appHome: home, log: () => {} });
    const results = await Promise.all(Array.from({ length: 300 }, () => shipped.verify("probe")));
    assertEquals(results.every((ok) => ok), true);
    assertEquals(await shipped.refresh(), []);
    assertEquals(await shipped.verify("probe"), true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
