/**
 * The device app's builder, `packages/web/tools/bundle.ts`: with fake build steps, then as the process `herdr-relay
 * start` runs. Always on scratch repositories: this one's `dist` may be what a running bridge serves.
 */

import { assertEquals, assertMatch, assertNotEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { deadline, delay } from "@std/async";
import { dirname, join } from "@std/path";
import {
  BUILDER_ARGS,
  BUILDER_TIMEOUT_MS,
  BUNDLE_DIST,
  BUNDLE_INPUTS,
  bundleState,
  ensureBundle,
  inputsDigest,
  writeStamp,
} from "../../bridge/bin/bundle.ts";
import { denoLauncherHost, REPO } from "../../bridge/bin/host.ts";
import { sha256Hex } from "../../bridge/src/auth/secret.ts";
import { AssetError } from "../tools/assets.ts";
import { type BuildSteps, bundleJs, bundlerFailure, cli } from "../tools/bundle.ts";

/** `deno task test:web:update` runs this folder too, with write access to its snapshots alone. */
const ignore = Deno.env.get("HERDR_RELAY_UPDATE_TREES") === "1";
const MAIN = "packages/web/src/main.tsx";
const USAGE = "usage: packages/web/tools/bundle.ts [--force]";
const ESBUILD = "delete `dl` in the Deno cache, which `deno info` locates";
const LATE = "deno bundle was not finished after 0.02 s " +
  `(check the network; if it is up, ${ESBUILD}: a damaged esbuild can hang)`;

async function write(repo: string, path: string, text: string): Promise<void> {
  await Deno.mkdir(dirname(join(repo, path)), { recursive: true });
  await Deno.writeTextFile(join(repo, path), text);
}

/** Every file under `dist`, dot-files too: its text by its path. */
async function dist(repo: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  const visit = async (folder: string) => {
    for await (const entry of Deno.readDir(join(repo, BUNDLE_DIST, folder))) {
      const path = join(folder, entry.name);
      if (entry.isDirectory) await visit(path);
      else files[path] = await Deno.readTextFile(join(repo, BUNDLE_DIST, path));
    }
  };
  await visit("");
  return files;
}

const kindOf = async (repo: string) => (await bundleState(repo)).kind;

async function inScratch(check: (repo: string) => Promise<void>): Promise<void> {
  await Deno.mkdir(".tmp", { recursive: true });
  const repo = await Deno.makeTempDir({ dir: await Deno.realPath(".tmp"), prefix: "builder-" });
  try {
    await check(repo);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
}

/** Gives `repo` a device app (and widget stories) built before the last edit of `main.tsx`, which now reads `main`. */
async function outdate(repo: string, main: string): Promise<void> {
  await write(repo, MAIN, "// older\n");
  await write(repo, `${BUNDLE_DIST}/.lock`, "");
  await write(repo, `${BUNDLE_DIST}/app.js`, "old js");
  await write(repo, `${BUNDLE_DIST}/app.css`, "old css");
  await write(repo, `${BUNDLE_DIST}/dev/widgets.js`, "the stories");
  await writeStamp(repo, await inputsDigest(repo));
  await write(repo, MAIN, main);
}

/** Runs `check` on a small repository with an outdated device app. */
const inRepository = (check: (repo: string) => Promise<void>) =>
  inScratch(async (repo) => {
    await write(repo, "packages/web/tools/bundle.ts", "// the builder\n");
    await outdate(repo, "// newer\n");
    await check(repo);
  });

/** Runs the builder on `repo`. Its steps write `new js` and `new css` unless `steps` has others; `made`: those run. */
async function build(repo: string, args: string[] = [], steps: Partial<BuildSteps> = {}, limitMs = 60_000) {
  const out: string[] = [], err: string[] = [], made: string[] = [];
  const step = (name: keyof BuildSteps): BuildSteps["js"] => async (path, limit) => {
    made.push(name);
    const given: BuildSteps["js"] | undefined = steps[name];
    if (given) return await given(path, limit);
    await Deno.writeTextFile(path, `new ${name}`);
    return "1.0 KiB";
  };
  const code = await cli(args, {
    repo,
    steps: { js: step("js"), css: step("css") },
    limitMs,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });
  return { code, out, err, made };
}

/** What `start` prints of the device app of `repo`, which it brings up to date with the real builder. */
async function start(repo: string): Promise<string[]> {
  const said: string[] = [];
  await ensureBundle({ host: { ...denoLauncherHost, repo }, err: (line) => said.push(line) });
  return said;
}

/** What `start` prints when the rebuild of an older device app fails with `cause`. */
const failed = (cause: string) =>
  `herdr-relay: device app is older than its sources and the rebuild failed: ${cause}; ` +
  "devices may show offline until `deno task bundle` succeeds";

/** `deno task bundle` in `repo`: whether it succeeded, and what the device app is then. */
async function byHand(repo: string): Promise<[boolean, string]> {
  const { success } = await new Deno.Command("deno", { args: ["task", "bundle"], cwd: repo }).output();
  return [success, await kindOf(repo)];
}

Deno.test(
  "a build replaces both files and the stamp and leaves the device app fresh",
  { ignore },
  () =>
    inRepository(async (repo) => {
      assertEquals(await kindOf(repo), "stale");
      const out = ["dist/app.js: 1.0 KiB", "dist/app.css: 1.0 KiB"];
      assertEquals(await build(repo), { code: 0, out, err: [], made: ["js", "css"] });
      assertEquals(await kindOf(repo), "fresh");
      const { ".stamp.json": _stamp, ...files } = await dist(repo);
      assertEquals(files, { ".lock": "", "app.css": "new css", "app.js": "new js", "dev/widgets.js": "the stories" });
    }),
);

Deno.test("a build that fails in either step leaves dist as it was", { ignore }, async () => {
  const half = async (path: string) => {
    await Deno.writeTextFile(path, "half of it");
    throw new AssetError("missing font files:\n  Geist");
  };
  const bug = () => Promise.reject(new TypeError("a bug"));
  const steps: [keyof BuildSteps, string[]][] = [["js", ["js"]], ["css", ["js", "css"]]];
  for (const [name, made] of steps) {
    await inRepository(async (repo) => {
      const before = await dist(repo);
      const failed = { code: 1, out: [], err: ["missing font files:\n  Geist"], made };
      assertEquals(await build(repo, [], { [name]: half }), failed);
      assertEquals(await dist(repo), before);
      const unforeseen = await build(repo, [], { [name]: bug });
      assertEquals([unforeseen.code, unforeseen.out, unforeseen.made], [1, [], made]);
      assertMatch(unforeseen.err[0], /^a bug\nTypeError: a bug\n +at /);
      assertEquals(await dist(repo), before);
      // The lock is free again.
      assertEquals((await build(repo)).code, 0);
    });
  }
});

Deno.test(
  "what a killed builder left behind is removed, also when there is nothing to build",
  { ignore },
  () =>
    inRepository(async (repo) => {
      for (const made of [["js", "css"], []]) {
        await write(repo, `${BUNDLE_DIST}/.build-1-app.js`, "half of it");
        await write(repo, `${BUNDLE_DIST}/.build-1-stamp.json`, "{");
        assertEquals((await build(repo)).made, made);
        const files = Object.keys(await dist(repo)).sort();
        assertEquals(files, [".lock", ".stamp.json", "app.css", "app.js", "dev/widgets.js"]);
      }
    }),
);

Deno.test("a fresh device app is built again with --force only", { ignore }, () =>
  inRepository(async (repo) => {
    await build(repo);
    const before = await dist(repo);
    assertEquals(await build(repo), { code: 0, out: ["dist is up to date"], err: [], made: [] });
    assertEquals(await dist(repo), before);
    assertEquals((await build(repo, ["--force"])).made, ["js", "css"]);
    assertEquals(await kindOf(repo), "fresh");
  }));

Deno.test("an edit made during the build leaves the device app stale", { ignore }, () =>
  inRepository(async (repo) => {
    const js = async (path: string) => {
      await Deno.writeTextFile(path, "js of the edit before");
      await write(repo, MAIN, "// newest\n");
      return "1.0 KiB";
    };
    assertEquals((await build(repo, [], { js })).code, 0);
    assertEquals(await kindOf(repo), "stale");
    assertEquals((await build(repo)).made, ["js", "css"]);
    assertEquals(await kindOf(repo), "fresh");
  }));

Deno.test(
  "builders started together take turns, and the second has nothing left to build",
  { ignore },
  () =>
    inRepository(async (repo) => {
      let running = 0;
      const js = async (path: string) => {
        assertEquals(++running, 1, "two builders at once");
        await delay(50);
        await Deno.writeTextFile(path, "new js");
        running--;
        return "1.0 KiB";
      };
      const two = await Promise.all([build(repo, [], { js }), build(repo, [], { js })]);
      assertEquals(two.map((r) => r.code), [0, 0]);
      assertEquals(two.flatMap((r) => r.made), ["js", "css"]);
      const forced = await Promise.all([build(repo, ["--force"], { js }), build(repo, ["--force"], { js })]);
      assertEquals(forced.flatMap((r) => r.made), ["js", "css", "js", "css"]);
      assertEquals(await kindOf(repo), "fresh");
    }),
);

Deno.test(
  "a build for start ends at its time limit and changes nothing, one by hand has none",
  { ignore },
  () =>
    inRepository(async (repo) => {
      const before = await dist(repo);
      const js = async (path: string, limit?: AbortSignal) => {
        await delay(limit ? 60_000 : 50, { signal: limit });
        await Deno.writeTextFile(path, "new js");
        return "1.0 KiB";
      };
      const ended = { code: 1, out: [], err: [LATE], made: ["js"] };
      assertEquals(await build(repo, [], { js }, 20), ended);
      assertEquals(await dist(repo), before);
      assertEquals((await build(repo, ["--force"], { js }, 20)).code, 0);
      assertEquals(await kindOf(repo), "fresh");
    }),
);

Deno.test(
  "the time a build for start waits for another builder counts",
  { ignore },
  () =>
    inRepository(async (repo) => {
      const locked = Promise.withResolvers<void>();
      const other = Promise.withResolvers<string>();
      const holding = build(repo, ["--force"], {
        js: () => {
          locked.resolve();
          return other.promise;
        },
      });
      await locked.promise;
      let upAtOnce: boolean | undefined;
      const js = (_path: string, limit?: AbortSignal) => {
        upAtOnce = limit?.aborted;
        return Promise.reject(new AssetError("ended"));
      };
      const waiting = build(repo, [], { js }, 20);
      await delay(60);
      other.reject(new AssetError("the other build failed"));
      assertEquals((await holding).code, 1);
      assertEquals((await waiting).err, [LATE]);
      assertEquals(upAtOnce, true);
    }),
);

Deno.test("a clone without dist is built", { ignore }, () =>
  inRepository(async (repo) => {
    await Deno.remove(join(repo, BUNDLE_DIST), { recursive: true });
    assertEquals((await build(repo)).code, 0);
    assertEquals(Object.keys(await dist(repo)).sort(), [".lock", ".stamp.json", "app.css", "app.js"]);
    assertEquals(await kindOf(repo), "fresh");
  }));

Deno.test(
  "an argument other than --force is a usage error that touches nothing",
  { ignore },
  () =>
    inRepository(async (repo) => {
      await Deno.remove(join(repo, BUNDLE_DIST), { recursive: true });
      for (const args of [["--watch"], ["--force", "--force"], ["--force", "app.js"], [""]]) {
        assertEquals(await build(repo, args), { code: 2, out: [], err: [USAGE], made: [] });
      }
      await assertRejects(() => Deno.stat(join(repo, BUNDLE_DIST)), Deno.errors.NotFound);
    }),
);

Deno.test("deno task bundle runs the builder start runs, with --force", async () => {
  const { tasks } = JSON.parse(await Deno.readTextFile(join(REPO, "packages/web/deno.json")));
  assertEquals(tasks.bundle, `cd ../.. && deno ${BUILDER_ARGS.join(" ")} --force`);
});

Deno.test("a bundler's failure begins with its cause, not with its progress", () => {
  // As Deno 2.9.8 prints them.
  const progress = "⚠️  deno bundle is experimental and subject to changes\nInitialize react@19.3.1\n";
  const missing = 'Module not found "file:///r/nope.ts".\n    at file:///r/main.tsx:12:8';
  assertEquals(bundlerFailure(1, `${progress}error: ${missing}\n`), missing);
  const more = `${missing}\nerror: Parse error\n    at file:///r/node_modules/react/index.js:3:27`;
  assertEquals(bundlerFailure(1, `${progress}error: ${more}\n`), more);
  const syntax = "SyntaxError: Expression expected\n   |\n12 | const x = ;\n    at file:///r/main.tsx:12:11";
  assertEquals(
    bundlerFailure(1, `${progress}error: ${syntax}\nerror: bundling failed\n`),
    `${syntax}\nerror: bundling failed`,
  );
  const lock = "The lockfile is out of date. Run `deno install --frozen=false` to update it.\n    changes:\n" +
    '     22 | +    "npm:left-pad@1.3.0": "1.3.0",';
  assertEquals(
    bundlerFailure(1, `${progress}error: Prepare module load error\n\nCaused by:\n    ${lock}\n`),
    `Prepare module load error: ${lock}`,
  );
  assertEquals(bundlerFailure(101, `${progress}panicked\n`), `deno bundle exited 101\n${progress}panicked`);
  assertEquals(bundlerFailure(137, ""), "deno bundle exited 137");
});

/** What a failure over an npm package says to do. */
const NPM = "(check the network; if it is up, run `rm -r node_modules` at the repository root)";

Deno.test("a bundler's failure that does not say what to do gets it into its first line", () => {
  const react = "file:///r/node_modules/.deno/react@19.3.1/node_modules/react";
  const esbuild = `(${ESBUILD}: the esbuild in it is damaged)`;
  const npmjs = "https://registry.npmjs.org/@esbuild";
  // As Deno 2.9.8 prints them: the first line, what is added to it, and what follows.
  const failures = [
    ["Could not resolve 'npm:marked@18.1.3'", NPM, "\n    at file:///r/packages/web/src/text.ts:14:23"],
    [`[ERR_MODULE_NOT_FOUND] Cannot find module '${react}/index.js' imported from 'file:///r/a.js'`, NPM, ""],
    ["Parse error", NPM, `\n    at ${react}/cjs/react.production.js:3:27`],
    ["failed to start esbuild: Permission denied (os error 13)", esbuild, ""],
    ["failed to send build request to esbuild: channel closed", esbuild, ""],
    [`Failed loading ${npmjs}%2fdarwin-arm64 for package "@esbuild/darwin-arm64"`, "(check the network)", ""],
    [`failed to download esbuild package tarball @esbuild/a@1 from ${npmjs}/a-1.tgz`, "(check the network)", ""],
  ];
  for (const [line, advice, below] of failures) {
    const rest = `${below}\nerror: bundling failed`;
    assertEquals(bundlerFailure(1, `Initialize\nerror: ${line}${rest}\n`), `${line} ${advice}${rest}`);
  }
  const referrer = `Could not find package 'scheduler' from referrer '${react}/index.js'`;
  assertEquals(bundlerFailure(1, `error: ${referrer}.\n`), `${referrer} ${NPM}`);
});

/**
 * Runs `check` on a repository with what this one's device app is built from and the modules its builder loads, and
 * nothing else: an input the app needs but {@link BUNDLE_INPUTS} lacks fails the build. Its font manifest is empty (the
 * font files are fetched, not committed).
 */
const inDeclaredRepository = (check: (repo: string) => Promise<void>) =>
  inScratch(async (repo) => {
    const copy = async (path: string) => {
      if (!path.endsWith("/")) return await write(repo, path, await Deno.readTextFile(join(REPO, path)));
      for await (const { name, isDirectory } of Deno.readDir(join(REPO, path))) {
        if (!name.startsWith(".")) await copy(`${path}${name}${isDirectory ? "/" : ""}`);
      }
    };
    const builder = ["deno.json", "bin/bundle.ts", "src/auth/secret.ts", "src/core/errors.ts"];
    for (const path of [...BUNDLE_INPUTS, ...builder.map((file) => `packages/bridge/${file}`)]) await copy(path);
    await write(repo, "packages/web/public/fonts/fonts.manifest.json", '{ "v": 1, "families": [] }\n');
    await check(repo);
  });

Deno.test(
  "start rebuilds an outdated device app from its declared inputs, and says why it cannot",
  { ignore },
  () =>
    inDeclaredRepository(async (repo) => {
      await outdate(repo, await Deno.readTextFile(join(REPO, MAIN)));
      const rebuilding = "herdr-relay: the device app is older than its sources; rebuilding it";
      assertEquals(await start(repo), [rebuilding]);
      assertEquals(await kindOf(repo), "fresh");
      const built = await dist(repo);
      assertNotEquals(built["app.js"], "old js");
      assertStringIncludes(built["app.css"], "/* @xterm/xterm/css/xterm.css */");
      assertEquals(Object.keys(built).sort(), [".lock", ".stamp.json", "app.css", "app.js", "dev/widgets.js"]);

      await write(repo, MAIN, 'import "./nope.ts";\n');
      const [said, failure] = await start(repo);
      assertEquals(said, rebuilding);
      assertMatch(failure, /the rebuild failed: Module not found "file:.*\/nope\.ts"; devices may show offline until /);
      assertEquals(await dist(repo), built);

      // Two starts at once, each with a builder of its own.
      await write(repo, MAIN, "console.log(1);\n");
      const builder = () => denoLauncherHost.exec("deno", [...BUILDER_ARGS], repo, BUILDER_TIMEOUT_MS);
      const [skipped, made] = (await Promise.all([builder(), builder()])).map((r) => r.stdout).sort();
      assertEquals(skipped, "dist is up to date\n");
      assertMatch(made, /^dist\/app\.js: \d+\.\d KiB\ndist\/app\.css: \d+\.\d KiB from \d+ parts\n$/);
    }),
);

Deno.test(
  "start names the way out of missing and of outdated fonts: deno task fonts, then deno task bundle",
  { ignore },
  () =>
    inDeclaredRepository(async (repo) => {
      const fonts = "packages/web/public/fonts";
      const updated = "a font's next version";
      const sha256 = await sha256Hex(updated);
      const file = { path: "Geist/Geist.woff2", sha256, format: "woff2", weight: "400", style: "normal" };
      const families = [{ family: "Geist", license_file: "Geist/OFL.txt", files: [file] }];
      await write(repo, `${fonts}/fonts.manifest.json`, JSON.stringify({ v: 1, families }));
      await write(repo, `${fonts}/Geist/OFL.txt`, "the licence");
      await outdate(repo, "console.log(1);\n");
      const before = await dist(repo);
      const missing = failed("missing or outdated font files (run `deno task fonts` in packages/web)");
      assertEquals((await start(repo))[1], missing);
      // An update that changed the manifest leaves the version it pinned before.
      await write(repo, `${fonts}/${file.path}`, "a font's first version");
      assertEquals((await start(repo))[1], missing);
      assertEquals(await dist(repo), before);

      // What `deno task fonts` does, without the network; then the other command as printed.
      await write(repo, `${fonts}/${file.path}`, updated);
      assertEquals(await byHand(repo), [true, "fresh"]);
      assertStringIncludes((await dist(repo))["app.css"], "Geist/Geist.woff2");
    }),
);

Deno.test(
  "start names the way out of an incomplete npm package: rm -r node_modules, then deno task bundle",
  { ignore },
  () =>
    inDeclaredRepository(async (repo) => {
      await outdate(repo, await Deno.readTextFile(join(REPO, MAIN)));
      assertEquals(await byHand(repo), [true, "fresh"]);
      const { imports } = JSON.parse(await Deno.readTextFile(join(repo, "deno.json")));
      const at = (path: string) => join(repo, "node_modules", path);
      const xterm = at("@xterm/xterm");
      const react = at("react/cjs/react.production.js");
      // `deno bundle` puts none of these right, and nor does `deno install`.
      const damages: [string, () => Promise<void>][] = [
        [`Could not resolve '${imports.marked}'`, () => Deno.remove(at("marked/lib"), { recursive: true })],
        ["Parse error", async () => {
          const half = (await Deno.readTextFile(react)).slice(0, 900);
          // Not in place: where Deno links packages, that would reach its cache.
          await Deno.remove(react);
          await Deno.writeTextFile(react, half);
        }],
        [`${xterm}/css/xterm.css is missing`, () => Deno.remove(join(xterm, "css/xterm.css"))],
        [`${xterm}/css/xterm.css is missing`, () => Deno.remove(xterm)],
      ];
      for (const [index, [cause, damage]] of damages.entries()) {
        await damage();
        await write(repo, "packages/web/src/styles/edit.css", `/* ${index} */\n`);
        assertEquals((await start(repo))[1], failed(`${cause} ${NPM}`));
        await Deno.remove(join(repo, "node_modules"), { recursive: true });
        assertEquals(await byHand(repo), [true, "fresh"], cause);
      }
    }),
);

Deno.test(
  "start names the network when an npm package cannot be fetched, and the app is built once it is back",
  { ignore },
  () =>
    inDeclaredRepository(async (repo) => {
      await outdate(repo, await Deno.readTextFile(join(REPO, MAIN)));
      // A registry that nothing listens for.
      const registry = Deno.listen({ hostname: "127.0.0.1", port: 0 });
      await write(repo, ".npmrc", `registry=http://127.0.0.1:${registry.addr.port}/\n`);
      registry.close();
      assertMatch((await start(repo))[1], / the rebuild failed: Could not .* 'npm:[^']+' \(check the network; /);
      await Deno.remove(join(repo, ".npmrc"));
      assertEquals(await byHand(repo), [true, "fresh"]);
    }),
);

Deno.test(
  "start names the file or folder a build fails over, also where the error itself does not",
  { ignore },
  () =>
    inDeclaredRepository(async (repo) => {
      await outdate(repo, "console.log(1);\n");
      const manifest = "packages/web/public/fonts/fonts.manifest.json";
      const kept = await Deno.readTextFile(join(repo, manifest));
      for (const broken of ["<<<<<<< HEAD\n", '{ "v": 1, "families": [{ "family": "Geist" }] }']) {
        await write(repo, manifest, broken);
        assertStringIncludes((await start(repo))[1], ` the rebuild failed: ${join(repo, manifest)}: `);
      }
      await write(repo, manifest, kept);
      const folder = join(repo, BUNDLE_DIST);
      await Deno.chmod(folder, 0o555);
      try {
        assertStringIncludes((await start(repo))[1], `Permission denied (os error 13): writefile '${folder}/`);
      } finally {
        await Deno.chmod(folder, 0o755);
      }
    }),
);

Deno.test(
  "a bundler that hangs ends when its time is up, and nothing of it is left",
  { ignore },
  () =>
    inDeclaredRepository(async (repo) => {
      // An npm registry that takes every request and answers none.
      const registry = Deno.listen({ hostname: "127.0.0.1", port: 0 });
      await write(repo, ".npmrc", `registry=http://127.0.0.1:${registry.addr.port}/\n`);
      const limit = new AbortController();
      const bundling = bundleJs(repo, join(repo, "app.js"), limit.signal);
      const request = await deadline(registry.accept(), 60_000);
      limit.abort();
      await assertRejects(() => deadline(bundling, 60_000), AssetError);
      // The bundler's end of the connection closes with its process.
      const buffer = new Uint8Array(65_536);
      const ended = async () => {
        while (await request.read(buffer) !== null);
      };
      await deadline(ended(), 60_000);
      request.close();
      registry.close();
    }),
);

Deno.test(
  "the builder starts with an empty Deno cache, as after a git clone",
  { ignore },
  () =>
    inDeclaredRepository(async (repo) => {
      const { code, stderr } = await new Deno.Command("deno", {
        args: [...BUILDER_ARGS, "--help"],
        cwd: repo,
        env: { DENO_DIR: join(repo, "deno-dir"), NO_COLOR: "1" },
      }).output();
      assertEquals(new TextDecoder().decode(stderr), `${USAGE}\n`);
      assertEquals(code, 2);
    }),
);
