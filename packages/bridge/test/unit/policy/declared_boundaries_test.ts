import { assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { seatbeltSandbox } from "../../../src/hosts/seatbelt.ts";
import {
  decideExec,
  FolderPolicies,
  policyContext,
  policyExec,
  ProfileSet,
  ReadRoots,
} from "../../../src/policy/mod.ts";
import { prepareLink } from "../../security/git_link.ts";

Deno.test("declared scripts enforce arguments, locations, cache boundaries and refusal reasons", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const dir = await Deno.makeTempDir({ dir: ".tmp", prefix: "declared-boundaries-" });
  try {
    const home = await Deno.realPath(dir);
    const app = join(home, "app");
    const folder = join(app, "mods/workbench");
    const other = join(app, "mods/other");
    const users = join(home, "profiles");
    for (const path of [folder, other, users, join(home, ".cache")]) await Deno.mkdir(path, { recursive: true });
    const scan = join(folder, "scan.mjs");
    const otherScan = join(other, "scan.mjs");
    const sync = join(folder, "sync.mjs");
    const marker = join(home, ".cache/workbench/ran");
    await Deno.writeTextFile(scan, "console.log('ok')\n");
    await Deno.writeTextFile(otherScan, "console.log('other')\n");
    await Deno.writeTextFile(sync, `await Deno.writeTextFile(${JSON.stringify(marker)}, 'spawned');\n`);
    const linksA = join(home, "links-a");
    const linksB = join(home, "links-b");
    await Deno.mkdir(linksA);
    await Deno.mkdir(linksB);
    await (await prepareLink(linksA, join(folder, "escape.mjs"), otherScan))();
    const linkCache = await prepareLink(linksB, join(home, ".cache/workbench"), folder);
    const spec = { subcommands: ["tree"], maxArgs: 2, allow: { write: ["~/.cache/workbench/**"] } };
    const profile = {
      id: "workbench-test",
      folders: ["workbench", "other"],
      exec: { rows: ["E1", "E2"] },
      scripts: {
        "mods/workbench/scan.mjs": spec,
        "mods/workbench/escape.mjs": spec,
        "mods/other/scan.mjs": spec,
        "mods/workbench/sync.mjs": { refuse: "Run sync on the host" },
      },
    };
    const profilePath = join(users, "profile.json");
    await Deno.writeTextFile(profilePath, JSON.stringify(profile));
    await Deno.chmod(profilePath, 0o600);
    const profiles = await ProfileSet.load({ userDir: users, log: () => {} });
    assertEquals(profiles.profileFor("workbench").id, "workbench-test");
    const policies = new FolderPolicies(profiles, { home, appHome: app, spaceFolders: [], cockpit: null });
    const roots = await ReadRoots.resolve(app, [{ path: app, kind: "dir" }]);
    const ctx = policyContext({
      roots,
      scriptSandbox: await seatbeltSandbox("/usr/bin/true").prepare(join(home, "run")),
      paths: { home, appHome: app, state: join(home, "state"), run: join(home, "run"), repo: home },
      loadedFolders: new Set(["workbench", "other"]),
      cockpit: null,
      env: { PATH: "/bin" },
      log: () => {},
    }, policies);
    const req = {
      folder: "workbench",
      method: "exec" as const,
      command: "node",
      scope: "act" as const,
      session: "device",
    };
    assertEquals((await decideExec(ctx, { ...req, argv: [scan, "tree", "a", "b"] })).kind, "script");
    for (const args of [[], ["unknown"], ["constructor"], ["tree", "a", "b", "c"], ["tree", "-x"]]) {
      const result = await decideExec(ctx, { ...req, argv: [scan, ...args] });
      assertEquals(result.kind, "refuse", JSON.stringify(args));
      assertEquals(result.rule, "E1");
    }
    for (
      const args of [[join(folder, "missing.mjs"), "tree"], [join(folder, "escape.mjs"), "tree"], [otherScan, "tree"], [
        "-e",
        "1",
      ]]
    ) {
      const result = await decideExec(ctx, { ...req, argv: args });
      assertEquals(result.kind, "refuse", JSON.stringify(args));
      assertEquals(result.rule, "E3");
    }
    const unloaded = await decideExec({ ...ctx, loadedFolders: new Set(["other"]) }, { ...req, argv: [scan, "tree"] });
    assertEquals(unloaded.kind, "refuse");
    assertEquals(unloaded.rule, "E3");
    await Deno.mkdir(join(home, ".cache/workbench"));
    for (const scope of ["act", "read"] as const) {
      const result = await policyExec(ctx, { ...req, scope, argv: [sync, "--json"] });
      assertEquals(result.rule, "E2");
      assertEquals(result.decision, "refuse");
      assertStringIncludes(result.result.stderr, "Run sync on the host");
      assertEquals(await Deno.stat(marker).then(() => true, () => false), false);
    }
    await Deno.remove(join(home, ".cache/workbench"));
    await linkCache();
    const cache = await decideExec(ctx, { ...req, argv: [scan, "tree"] });
    assertEquals(cache.kind, "refuse");
    assertEquals(cache.rule, "E1");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
