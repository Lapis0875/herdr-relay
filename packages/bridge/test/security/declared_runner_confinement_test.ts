import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { join, resolve } from "@std/path";
import { seatbeltSandbox } from "../../src/hosts/seatbelt.ts";
import {
  decideExec,
  type ExecPlan,
  FolderPolicies,
  policyContext,
  ProfileSet,
  ReadRoots,
  runPlan,
} from "../../src/policy/mod.ts";
import { prepareLink } from "./git_link.ts";

async function fixture(
  fn: (f: {
    home: string;
    app: string;
    cache: string;
    script: string;
    link: (path: string, target: string) => Promise<void>;
    decide: () => Promise<ExecPlan>;
    withoutSandbox: () => Promise<ExecPlan>;
  }) => Promise<void>,
  read = "~/**",
) {
  await Deno.mkdir(".tmp", { recursive: true });
  const dir = await Deno.makeTempDir({ dir: resolve(".tmp"), prefix: "declared-confinement-" });
  try {
    await Deno.mkdir(join(dir, "home"));
    const home = await Deno.realPath(join(dir, "home"));
    const app = join(home, "app");
    const folder = join(app, "mods/workbench");
    const cache = join(home, ".cache/workbench");
    const users = join(home, "profiles");
    for (const path of [folder, cache, users]) await Deno.mkdir(path, { recursive: true });
    const script = join(folder, "scan.mjs");
    await Deno.writeTextFile(
      script,
      `import { readFileSync, writeFileSync } from "node:fs";
try {
  if (Deno.args[1] === "read") readFileSync(Deno.args[2]);
  else writeFileSync(Deno.args[2], "unexpected");
  console.log("ALLOWED");
} catch (error) { console.log(error.code); }
`,
    );
    const profile = {
      id: "confinement-test",
      folders: ["workbench"],
      exec: { rows: ["E1"] },
      scripts: {
        "mods/workbench/scan.mjs": {
          subcommands: ["tree"],
          maxArgs: 2,
          allow: { read: [read], write: ["~/.cache/workbench/**"] },
        },
      },
    };
    const profilePath = join(users, "profile.json");
    await Deno.writeTextFile(profilePath, JSON.stringify(profile));
    await Deno.chmod(profilePath, 0o600);
    const profiles = await ProfileSet.load({ userDir: users, log: () => {} });
    assertEquals(profiles.profileFor("workbench").id, "confinement-test");
    const policies = new FolderPolicies(profiles, { home, appHome: app, spaceFolders: [], cockpit: null });
    const roots = await ReadRoots.resolve(app, [{ path: app, kind: "dir" }]);
    const ctx = policyContext({
      roots,
      paths: { home, appHome: app, state: join(home, "state"), run: join(home, "run"), repo: home },
      loadedFolders: new Set(["workbench"]),
      cockpit: null,
      env: { PATH: "/bin" },
      log: () => {},
      scriptSandbox: await seatbeltSandbox("/usr/bin/true").prepare(join(home, "run")),
    }, policies);
    const req = {
      folder: "workbench",
      method: "exec" as const,
      command: "node",
      argv: [script, "tree"],
      scope: "act" as const,
      session: "device",
    };
    let linkIndex = 0;
    const link = async (path: string, target: string) => {
      const root = join(dir, `link-${linkIndex++}`);
      await Deno.mkdir(root);
      await (await prepareLink(root, path, target))();
    };
    await fn({
      home,
      app,
      cache,
      script,
      link,
      decide: () => decideExec(ctx, req),
      withoutSandbox: () => decideExec({ ...ctx, scriptSandbox: undefined }, req),
    });
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

async function execute(plan: ExecPlan, operation: string, path: string) {
  assertEquals(plan.kind, "script");
  if (plan.kind !== "script") throw new Error("expected declared script");
  plan.run.args.push(operation, path);
  const result = await runPlan(plan);
  assertEquals(result.code, 0, result.stderr);
  assertEquals(result.stdout.trim(), "EPERM", result.stderr);
}

Deno.test({
  name: "declared runner blocks reads through an allowed alias to a denied directory",
  ignore: Deno.build.os !== "darwin",
  async fn() {
    await fixture(async ({ home, link, decide }) => {
      await Deno.mkdir(join(home, ".ssh"));
      await Deno.writeTextFile(join(home, ".ssh/secret"), "canary");
      await Deno.mkdir(join(home, "safe"));
      await link(join(home, "safe/alias"), join(home, ".ssh"));
      await execute(await decide(), "read", join(home, "safe/alias/secret"));
    });
  },
});

Deno.test({
  name: "declared runner blocks app home reads",
  ignore: Deno.build.os !== "darwin",
  async fn() {
    await fixture(async ({ app, decide }) => {
      await Deno.writeTextFile(join(app, "settings.json"), "canary");
      await execute(await decide(), "read", join(app, "settings.json"));
    });
  },
});

Deno.test({
  name: "declared runner blocks cache descendant links into app home",
  ignore: Deno.build.os !== "darwin",
  async fn() {
    await fixture(async ({ app, cache, link, decide }) => {
      await link(join(cache, "out"), app);
      await execute(await decide(), "write", join(cache, "out/created"));
      assertEquals(await Deno.stat(join(app, "created")).then(() => true, () => false), false);
    });
  },
});

Deno.test({
  name: "declared runner blocks a cache swapped to a link after decision",
  ignore: Deno.build.os !== "darwin",
  async fn() {
    await fixture(async ({ app, cache, link, decide }) => {
      const plan = await decide();
      assertEquals(plan.kind, "script");
      await Deno.remove(cache);
      await link(cache, app);
      await execute(plan, "write", join(cache, "created"));
      assertEquals(await Deno.stat(join(app, "created")).then(() => true, () => false), false);
    });
  },
});

Deno.test({
  name: "declared runner refuses without a sandbox",
  ignore: Deno.build.os !== "darwin",
  async fn() {
    await fixture(async ({ withoutSandbox }) => {
      const plan = await withoutSandbox();
      assertEquals(plan.kind, "refuse");
      assertEquals(plan.rule, "E1");
      assert(plan.kind === "refuse");
      assertStringIncludes(plan.reason, "needs the sandbox, which this bridge runs without");
    });
  },
});

Deno.test({
  name: "declared runner refuses a read resolving outside home at decision time",
  ignore: Deno.build.os !== "darwin",
  async fn() {
    await fixture(async ({ home, link, decide }) => {
      await link(join(home, "outside"), resolve(".tmp"));
      const plan = await decide();
      assertEquals(plan.kind, "refuse");
      assertEquals(plan.rule, "E1");
      assert(plan.kind === "refuse");
      assertStringIncludes(plan.reason, "resolves outside ~");
    }, "~/outside/**");
  },
});

Deno.test({
  name: "declared runner executes the probe scan tree",
  ignore: Deno.build.os !== "darwin",
  async fn() {
    await fixture(async ({ script, decide }) => {
      await Deno.copyFile("fixtures/probe-mods/workbench/tools/scan.mjs", script);
      const plan = await decide();
      assertEquals(plan.kind, "script");
      if (plan.kind !== "script") throw new Error("expected declared script");
      const result = await runPlan(plan);
      assertEquals(result.code, 0, result.stderr);
    });
  },
});
