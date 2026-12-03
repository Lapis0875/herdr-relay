import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { seatbeltSandbox } from "../../../src/hosts/seatbelt.ts";
import {
  decideExec,
  type ExecRequest,
  FolderPolicies,
  policyContext,
  ProfileSet,
  ReadRoots,
} from "../../../src/policy/mod.ts";

const PROBE = "fixtures/probe-mods/workbench";

Deno.test("documented workbench profile runs its declared scan, refuses sync (E2) and keeps unsafe variants out", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const dir = await Deno.makeTempDir({ dir: ".tmp", prefix: "workbench-" });
  try {
    const home = await Deno.realPath(dir);
    const app = join(home, "app");
    const mod = join(app, "mods/workbench");
    const pictureDir = join(app, "data/cockpit/show");
    const users = join(home, "profiles");
    await Deno.mkdir(join(mod, "tools"), { recursive: true });
    await Deno.mkdir(pictureDir, { recursive: true });
    await Deno.mkdir(users);
    await Deno.copyFile(`${PROBE}/tools/scan.mjs`, join(mod, "tools/scan.mjs"));
    await Deno.copyFile(`${PROBE}/sync.mjs`, join(mod, "sync.mjs"));
    const file = join(users, "probe.json");
    await Deno.copyFile(`${PROBE}/profile.json`, file);
    await Deno.chmod(file, 0o600);
    const profiles = await ProfileSet.load({ userDir: users, log: () => {} });
    assertEquals(profiles.profileFor("workbench").id, "workbench");
    const source = await Deno.readTextFile(`${PROBE}/main.js`);
    const listing = source.match(/const listing = '([^']+)'/)?.[1].replaceAll("\\\\", "\\");
    const picture = source.match(/const picture = '([^']+)'/)?.[1].replaceAll("\\\\", "\\");
    assert(listing && picture);
    const bin = join(home, ".local/bin/cockpit");
    const cockpit = { bin, home };
    const policies = new FolderPolicies(profiles, { home, appHome: app, spaceFolders: [], cockpit });
    const roots = await ReadRoots.resolve(app, [{ path: app, kind: "dir" }]);
    const ctx = policyContext({
      roots,
      scriptSandbox: await seatbeltSandbox("/usr/bin/true").prepare(join(home, "run")),
      paths: { home, appHome: app, state: join(home, "state"), run: home, repo: home },
      loadedFolders: new Set(["workbench"]),
      cockpit,
      env: { PATH: "/bin" },
      log: () => {},
      herdrVersion: "0.1.14",
    }, policies);
    const decide = async (command: string, argv: string[], extra: Partial<ExecRequest> = {}) =>
      await decideExec(ctx, {
        folder: "workbench",
        method: "exec",
        scope: "act",
        session: "device",
        ...extra,
        command,
        argv,
      });
    const scan = join(mod, "tools/scan.mjs");
    const sync = join(mod, "sync.mjs");
    const envArgs = [`HOME=${home}`, `HERDR_APP_HOME=${app}`, "COCKPIT_FRONTEND=app", bin, "hub", "start"];
    const pictureArgs = ["-c", picture, "sh", join(pictureDir, "picture"), "https://example.com/image.png"];

    // The five calls of main.js (docs/PROFILES.md §10, step 8).
    const tree = await decide("node", [scan, "tree"]);
    assertEquals(tree.kind, "script");
    assertEquals(tree.kind === "script" && tree.rule, "E1");
    assertEquals(tree.kind === "script" && tree.run.profile, "declared");
    for (const scope of ["act", "read"] as const) {
      const refused = await decide("node", [sync, "--json"], { scope });
      assertEquals(refused, {
        kind: "refuse",
        rule: "E2",
        reason: "Run Sync on the Mac: it rewrites this layout's mods",
      });
    }
    assertEquals((await decide("env", envArgs)).kind, "spawn");
    assertEquals((await decide("sh", ["-c", listing, "files", app])).kind, "listing");
    assertEquals((await decide("sh", pictureArgs)).kind, "script");

    // What the profile still refuses.
    for (
      const argv of [[scan, "purge"], [scan, "tree", "a", "b", "c", "d"], [scan, "tree", "--all"], [scan]]
    ) {
      const refused = await decide("node", argv);
      assertEquals(refused.kind === "refuse" && refused.rule, "E1", argv.join(" "));
    }
    for (
      const argv of [["-e", "1"], [join(mod, "main.js"), "tree"], [join(app, "mods/other/tools/scan.mjs"), "tree"]]
    ) {
      const refused = await decide("node", argv);
      assertEquals(refused.kind === "refuse" && refused.rule, "E3", argv.join(" "));
    }
    assertEquals((await decide("env", ["DYLD_INSERT_LIBRARIES=x", ...envArgs])).kind, "refuse");
    assertEquals((await decide("sh", ["-c", listing + " ", "files", app])).kind, "refuse");
    assertEquals((await decide("sh", [...pictureArgs.slice(0, 4), "file:///etc/hosts"])).kind, "refuse");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
