import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
  decideExec,
  FolderPolicies,
  type PolicyContext,
  policyContext,
  ProfileSet,
  ReadRoots,
} from "../../../src/policy/mod.ts";

Deno.test("E17 permits only connected act devices pinning known terminals", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const home = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "pin-policy-" }));
  try {
    const appHome = `${home}/app`;
    await Deno.mkdir(appHome);
    const roots = await ReadRoots.resolve(appHome, [{ path: appHome, kind: "dir" }]);
    const profiles = await ProfileSet.load({ log: () => {} });
    const base: PolicyContext = {
      roots,
      paths: { home, appHome, state: home, run: home, repo: home },
      loadedFolders: new Set(),
      cockpit: null,
      env: { PATH: "/bin" },
      knownTerminal: (id) => id === "t1",
      log: () => {},
    };
    const ctx = policyContext(base, new FolderPolicies(profiles, { home, appHome, spaceFolders: [], cockpit: null }));
    for (const method of ["hc", "exec"] as const) {
      const plan = (argv: string[], extra: { folder?: string; scope?: "read" | "act"; session?: string } = {}) =>
        decideExec(ctx, {
          folder: "sheet-side",
          method,
          command: method === "exec" ? "hc" : "",
          argv,
          scope: "act",
          session: "device",
          ...extra,
        });
      for (const label of ["herdr.pinned=1", "herdr.pinned="]) {
        const result = await plan(["label", "t1", label]);
        assert(result.kind === "spawn");
        assertEquals(result.rule, "E17");
        assertEquals(result.spec.command, "hc");
        assertEquals(result.spec.args, ["label", "t1", label]);
        assertEquals(result.spec.env, { HOME: home, PATH: "/bin" });
        assertEquals(result.spec.clearEnv, true);
      }
      for (
        const args of [
          ["label"],
          ["label", "t1", "herdr.pinned=2"],
          ["label", "t1", "other=1"],
          ["label", "t1", "herdr.pinned=1", "extra"],
          ["label", "missing", "herdr.pinned=1"],
          ["label", "-x", "herdr.pinned=1"],
        ]
      ) {
        const result = await plan(args);
        assert(result.kind === "refuse", args.join(" "));
        assertEquals(result.rule, "E17");
      }
      for (const extra of [{ scope: "read" as const }, { session: undefined }]) {
        const result = await plan(["label", "t1", "herdr.pinned=1"], extra);
        assert(result.kind === "refuse");
        assertEquals(result.toast, "read-only device");
      }
      for (const folder of ["cockpit", "machine-add"]) {
        const result = await plan(["label", "t1", "herdr.pinned=1"], { folder });
        assert(result.kind === "refuse");
        assertEquals(result.rule, "E17");
        assertStringIncludes(result.reason, "not enabled");
      }
      const kill = await plan(["kill", "t1"]);
      assert(kill.kind === "refuse");
      assertEquals(kill.rule, "E7");
    }
  } finally {
    await Deno.remove(home, { recursive: true });
  }
});
