import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { decideExec, FolderPolicies, policyContext, ProfileSet, ReadRoots } from "../../../src/policy/mod.ts";

Deno.test("E4 worktree profile permits only the read-only git configuration values", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const home = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "git-config-policy-" }));
  try {
    const app = join(home, "app");
    const repo = join(home, "repo");
    await Deno.mkdir(app);
    await Deno.mkdir(repo);
    const roots = await ReadRoots.resolve(app, [{ path: repo, kind: "dir" }]);
    const profiles = await ProfileSet.load({ log: () => {} });
    const policies = new FolderPolicies(profiles, { home, appHome: app, spaceFolders: [repo], cockpit: null });
    const ctx = policyContext({
      roots,
      paths: { home, appHome: app, state: home, run: home, repo: home },
      loadedFolders: new Set(["worktree"]),
      cockpit: null,
      env: { PATH: "/bin" },
      log: () => {},
    }, policies);
    const plan = (argv: string[]) =>
      decideExec(ctx, {
        folder: "worktree",
        method: "exec",
        command: "git",
        argv,
        scope: "act",
        session: "device",
        options: { cwd: repo },
      });

    for (const config of ["core.quotePath=false", "core.fsmonitor=false", "diff.autoRefreshIndex=false"]) {
      const argv = ["-c", config, "worktree", "list", "--porcelain"];
      const result = await plan(argv);
      assert(result.kind === "spawn", config);
      assertEquals(result.rule, "E4", config);
      assertEquals(result.spec.command, "git", config);
      assertEquals(result.spec.args, argv, config);
      assertEquals(result.spec.cwd, repo, config);
      assertEquals(result.spec.env, {
        HOME: home,
        PATH: "/bin",
        GIT_TERMINAL_PROMPT: "0",
        GIT_OPTIONAL_LOCKS: "0",
      }, config);
      assertEquals(result.spec.clearEnv, true, config);
    }

    for (
      const argv of [
        ["-c", "core.quotePath=true", "status"],
        ["-c", "core.fsmonitor=true", "status"],
        ["-c", "core.pager=cat", "status"],
        ["-c", "core.sshCommand=echo", "status"],
        ["-c", "core.quotePath=false ", "status"],
        ["-c", "core.quotePath=falsey", "status"],
        ["-c"],
      ]
    ) {
      const result = await plan(argv);
      assert(result.kind === "refuse", JSON.stringify(argv));
      assertEquals(result.rule, "E4", JSON.stringify(argv));
      assertEquals(
        result.reason,
        "git -c is limited to core.fsmonitor=false, core.quotePath=false, diff.autoRefreshIndex=false",
        JSON.stringify(argv),
      );
    }

    for (
      const argv of [
        ["-c", "core.quotePath=false", "worktree", "remove", "new"],
        ["worktree", "remove", "new"],
      ]
    ) {
      const result = await plan(argv);
      assert(result.kind === "refuse", JSON.stringify(argv));
      assertEquals(result.toast, "Worktree changes — use the Herdr window", JSON.stringify(argv));
    }
  } finally {
    await Deno.remove(home, { recursive: true });
  }
});
