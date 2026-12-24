import { assertEquals } from "@std/assert";
import { dirname, join, relative, toFileUrl } from "@std/path";
import {
  BUILDER_ENTRY,
  BUNDLE_DIST,
  bundleState,
  ensureBundle,
  inputsDigest,
  STAMP_FILE,
  writeStamp,
} from "../../../bin/bundle.ts";
import { denoLauncherHost, REPO } from "../../../bin/host.ts";

const APP_JS = "packages/web/dist/app.js";
const APP_CSS = "packages/web/dist/app.css";
/** One small file for everything the device app is built from. */
const INPUTS: Readonly<Record<string, string>> = {
  "deno.json": '{ "imports": {} }\n',
  "deno.lock": '{ "version": "5" }\n',
  "packages/protocol/deno.json": '{ "exports": "./mod.ts" }\n',
  "packages/protocol/mod.ts": 'export * from "./src/herdr.ts";\n',
  "packages/protocol/src/herdr.ts": "export interface Agent {\n  id: string;\n}\n",
  "packages/web/deno.json": '{ "tasks": {} }\n',
  "packages/web/public/fonts/fonts.manifest.json": '{ "v": 1, "families": [] }\n',
  "packages/web/src/app/shell.tsx": "export const shell = 1;\n",
  "packages/web/src/main.tsx": 'import "./app/shell.tsx";\n',
  "packages/web/src/styles/base.css": "body { margin: 0 }\n",
  "packages/web/tools/assets.ts": "// app.css\n",
  "packages/web/tools/bundle.ts": "// the builder\n",
};
/** Their neighbours the bundle does not contain: the bridge, tests, and what is served from source. */
const OTHERS: Readonly<Record<string, string>> = {
  "packages/bridge/src/main.ts": "// the bridge\n",
  "packages/protocol/test/herdr_test.ts": "// a test\n",
  "packages/web/index.html": "<!doctype html>\n",
  "packages/web/sw.js": "// the service worker\n",
  "packages/web/test/shell_test.ts": "// a test\n",
};

async function write(repo: string, path: string, text: string): Promise<void> {
  await Deno.mkdir(dirname(join(repo, path)), { recursive: true });
  await Deno.writeTextFile(join(repo, path), text);
}

/** Runs `check` on a scratch repository whose device app was just built from {@link INPUTS}. */
async function inRepository(check: (repo: string) => Promise<void>): Promise<void> {
  await Deno.mkdir(".tmp", { recursive: true });
  const repo = await Deno.makeTempDir({ dir: await Deno.realPath(".tmp"), prefix: "bundle-" });
  try {
    for (const [path, text] of Object.entries({ ...INPUTS, ...OTHERS })) await write(repo, path, text);
    await write(repo, APP_JS, "built js");
    await write(repo, APP_CSS, "built css");
    await writeStamp(repo, await inputsDigest(repo));
    await check(repo);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
}

const kindOf = async (repo: string) => (await bundleState(repo)).kind;

Deno.test("the device app is stale after an edit of any input and fresh again once it is undone", () =>
  inRepository(async (repo) => {
    assertEquals(await kindOf(repo), "fresh");
    for (const [path, text] of Object.entries(INPUTS)) {
      await write(repo, path, `${text}\n`);
      assertEquals(await kindOf(repo), "stale", path);
      await write(repo, path, text);
      assertEquals(await kindOf(repo), "fresh", path);
    }
    for (const [path, text] of Object.entries(OTHERS)) await write(repo, path, `${text}\n`);
    assertEquals(await kindOf(repo), "fresh");
  }));

Deno.test("an edit that keeps a source's size and mtime makes the device app stale, a touch does not", () =>
  inRepository(async (repo) => {
    const path = "packages/web/src/app/shell.tsx";
    const { mtime, size } = await Deno.stat(join(repo, path));
    await Deno.utime(join(repo, path), new Date(), new Date(Date.now() + 3_600_000));
    assertEquals(await kindOf(repo), "fresh");
    await write(repo, path, INPUTS[path].replace("1", "2"));
    await Deno.utime(join(repo, path), mtime!, mtime!);
    const edited = await Deno.stat(join(repo, path));
    assertEquals([edited.mtime, edited.size], [mtime, size]);
    assertEquals(await kindOf(repo), "stale");
  }));

Deno.test("deleted, added and renamed sources make the device app stale, added dot-files do not", async () => {
  const shell = "packages/web/src/app/shell.tsx";
  const changes: Record<string, (repo: string) => Promise<void>> = {
    deleted: (repo) => Deno.remove(join(repo, shell)),
    added: (repo) => write(repo, "packages/web/src/widgets/card.css", ".card { margin: 0 }\n"),
    renamed: (repo) => Deno.rename(join(repo, shell), join(repo, "packages/web/src/app/frame.tsx")),
  };
  for (const [change, apply] of Object.entries(changes)) {
    await inRepository(async (repo) => {
      await write(repo, "packages/web/src/.DS_Store", "finder");
      await write(repo, "packages/protocol/src/.cache/herdr.ts", "an editor's");
      assertEquals(await kindOf(repo), "fresh");
      await apply(repo);
      assertEquals(await kindOf(repo), "stale", change);
    });
  }
});

Deno.test("a device app built before the protocol gained a field is stale although it is newer than every source", () =>
  inRepository(async (repo) => {
    // The reported loop: app.js from before the field, sources from after it. File times cannot tell (a restored
    // backup, rsync -t, a skewed clock).
    const path = "packages/protocol/src/herdr.ts";
    await write(repo, path, INPUTS[path].replace("id: string;", "id: string;\n  since: number;"));
    for (const input of Object.keys(INPUTS)) await Deno.utime(join(repo, input), 1_000, 1_000);
    assertEquals(await kindOf(repo), "stale");
  }));

Deno.test("an edit made while the device app was being built leaves it stale", () =>
  inRepository(async (repo) => {
    const before = await inputsDigest(repo);
    await write(repo, "packages/web/src/main.tsx", "// edited during the build\n");
    await write(repo, APP_JS, "built from the older main.tsx");
    await writeStamp(repo, before);
    assertEquals(await kindOf(repo), "stale");
    await writeStamp(repo, await inputsDigest(repo));
    assertEquals(await kindOf(repo), "fresh");
    const left = (await Array.fromAsync(Deno.readDir(join(repo, BUNDLE_DIST)))).map((entry) => entry.name).sort();
    assertEquals(left, [".stamp.json", "app.css", "app.js"]);
  }));

Deno.test("the builder start runs may digest and stamp the device app, which the next start leaves alone", () =>
  inRepository(async (repo) => {
    const bundle = toFileUrl(join(REPO, "packages/bridge/bin/bundle.ts")).href;
    await write(
      repo,
      BUILDER_ENTRY,
      `import { inputsDigest, writeStamp } from ${JSON.stringify(bundle)};
      const repo = decodeURIComponent(new URL("../../..", import.meta.url).pathname);
      const inputs = await inputsDigest(repo);
      await Deno.writeTextFile(repo + "packages/web/dist/app.js", "rebuilt js");
      await writeStamp(repo, inputs);`,
    );
    const said = ["herdr-relay: the device app is older than its sources; rebuilding it"];
    const err: string[] = [];
    const ensure = () => ensureBundle({ host: { ...denoLauncherHost, repo }, err: (line) => err.push(line) });
    await ensure();
    assertEquals(err, said);
    assertEquals(await Deno.readTextFile(join(repo, APP_JS)), "rebuilt js");
    const built = await bundleState(repo);
    assertEquals(built.kind, "fresh");
    await ensure();
    assertEquals(await bundleState(repo), built, "built again");
    assertEquals(err, said);
  }));

Deno.test("the inputs' digest does not depend on how the repository's path is written", () =>
  inRepository(async (repo) => {
    const digest = await inputsDigest(repo);
    assertEquals(await inputsDigest(`${repo}/`), digest);
    assertEquals(await inputsDigest(relative(Deno.cwd(), repo)), digest);
  }));

Deno.test("a stamp that is absent, malformed, incomplete or of another version is no stamp", () =>
  inRepository(async (repo) => {
    const stamp = JSON.parse(await Deno.readTextFile(join(repo, STAMP_FILE)));
    const invalid = [
      "",
      "not JSON",
      "null",
      "[]",
      JSON.stringify({ ...stamp, v: 2 }),
      JSON.stringify({ ...stamp, inputs: undefined }),
      JSON.stringify({ ...stamp, outputs: undefined }),
      JSON.stringify({ ...stamp, outputs: { "app.js": stamp.outputs["app.js"] } }),
      JSON.stringify({ ...stamp, builtAt: undefined }),
    ];
    for (const text of invalid) {
      await write(repo, STAMP_FILE, text);
      assertEquals(await bundleState(repo), { kind: "no-stamp" }, text);
    }
    await Deno.remove(join(repo, STAMP_FILE));
    assertEquals(await bundleState(repo), { kind: "no-stamp" });
  }));

Deno.test("an output that is absent is not built, one that differs from the stamp is damaged", async () => {
  for (const file of [APP_JS, APP_CSS]) {
    await inRepository(async (repo) => {
      await write(repo, file, "half-writ");
      assertEquals(await bundleState(repo), { kind: "damaged", file });
      await Deno.remove(join(repo, file));
      assertEquals(await bundleState(repo), { kind: "not-built" }, file);
    });
  }
});

Deno.test("a folder without sources or without the builder holds a prebuilt device app, or none", async () => {
  for (const absent of ["packages/web/src", "packages/web/tools"]) {
    await inRepository(async (repo) => {
      await Deno.remove(join(repo, absent), { recursive: true });
      assertEquals(await bundleState(repo), { kind: "prebuilt" }, absent);
      await Deno.remove(join(repo, APP_JS));
      assertEquals(await bundleState(repo), { kind: "missing" }, absent);
    });
  }
});
