import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { seatbeltSandbox } from "../../../src/hosts/seatbelt.ts";
import { FolderPolicies, policyContext, policyExec, ProfileSet, ReadRoots } from "../../../src/policy/mod.ts";

Deno.test("documented probe scan runs successfully under the declared policy", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const dir = await Deno.makeTempDir({ dir: ".tmp", prefix: "declared-probe-" });
  try {
    const home = await Deno.realPath(dir);
    const app = join(home, "app");
    const tools = join(app, "mods/workbench/tools");
    const users = join(home, "profiles");
    await Deno.mkdir(tools, { recursive: true });
    await Deno.mkdir(users);
    const script = join(tools, "scan.mjs");
    await Deno.copyFile("fixtures/probe-mods/workbench/tools/scan.mjs", script);
    const profile = join(users, "workbench.json");
    await Deno.copyFile("fixtures/probe-mods/workbench/profile.json", profile);
    await Deno.chmod(profile, 0o600);
    const profiles = await ProfileSet.load({ userDir: users, log: () => {} });
    assertEquals(profiles.profileFor("workbench").id, "workbench");
    const policies = new FolderPolicies(profiles, { home, appHome: app, spaceFolders: [], cockpit: null });
    const roots = await ReadRoots.resolve(app, [{ path: app, kind: "dir" }]);
    const ctx = policyContext({
      roots,
      scriptSandbox: await seatbeltSandbox("/usr/bin/true").prepare(join(home, "run")),
      paths: { home, appHome: app, state: join(home, "state"), run: join(home, "run"), repo: home },
      loadedFolders: new Set(["workbench"]),
      cockpit: null,
      env: { PATH: "/bin" },
      log: () => {},
    }, policies);
    const result = await policyExec(ctx, {
      folder: "workbench",
      method: "exec",
      command: "node",
      argv: [script, "tree"],
      scope: "act",
      session: "device",
    });
    assertEquals(result.rule, "E1");
    assertEquals(result.decision, "allow");
    assertEquals(result.result.code, 0, result.result.stderr);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
