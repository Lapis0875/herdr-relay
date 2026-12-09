import { assert, assertEquals } from "@std/assert";
import { delay } from "@std/async";
import { join } from "@std/path";
import { HostSupervisor } from "../../src/hosts/supervisor.ts";
import { decideExec, FolderPolicies, policyContext, ReadRoots } from "../../src/policy/mod.ts";
import { fixtureState } from "../fixtures/state.ts";
import { ProfileSet } from "../../src/policy/profiles.ts";
import { fnv1a64, ShippedFolders } from "../../src/policy/shipped.ts";
import { prepareLink } from "./git_link.ts";

Deno.test("S47 modified and linked folders lose automatic shipped privileges", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "shipped-profile-" }));
  try {
    const app = join(root, "app"), folder = join(app, "mods", "future");
    await Deno.mkdir(folder, { recursive: true });
    const file = join(folder, "main.js"), bytes = new TextEncoder().encode("original");
    await Deno.writeFile(file, bytes);
    await Deno.writeTextFile(
      join(app, "installed.json"),
      JSON.stringify({ future: { "main.js": fnv1a64(bytes) }, linked: { "main.js": fnv1a64(bytes) } }),
    );
    const shipped = new ShippedFolders({ appHome: app, log: () => {} });
    const profiles = await ProfileSet.load({ log: () => {} });
    profiles.useShipped(shipped);
    assertEquals(await shipped.verify("future"), true);
    assertEquals(profiles.profileFor("future").id, "herdr-shipped");
    await Deno.writeTextFile(file, "changed");
    assertEquals(await shipped.refresh(), ["future"]);
    assertEquals(profiles.profileFor("future").id, "default");
    assertEquals(profiles.profileFor("future").exec, undefined);
    const linkRoot = join(root, "links");
    await Deno.mkdir(linkRoot);
    await (await prepareLink(linkRoot, join(app, "mods", "linked"), folder))();
    assertEquals(await shipped.verify("linked"), false);
    assertEquals(profiles.profileFor("linked").id, "default");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test({
  name: "S47 restarting a modified shipped folder removes its exec authority",
  ignore: Deno.build.os !== "darwin",
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await Deno.mkdir(".tmp", { recursive: true });
    const root = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "shipped-restart-" }));
    const app = join(root, "app"), folder = join(app, "mods", "future");
    await Deno.mkdir(folder, { recursive: true });
    const file = join(folder, "main.js");
    const script =
      'import { View, div } from "gpui-kit"; export default class extends View { render() { return div(); } }';
    await Deno.writeTextFile(file, script);
    await Deno.writeTextFile(
      join(app, "installed.json"),
      JSON.stringify({ future: { "main.js": fnv1a64(new TextEncoder().encode(script)) } }),
    );
    const shipped = new ShippedFolders({ appHome: app, log: () => {} });
    const profiles = await ProfileSet.load({ log: () => {} });
    profiles.useShipped(shipped);
    const policies = new FolderPolicies(profiles, { home: root, appHome: app, spaceFolders: [root], cockpit: null });
    const roots = await ReadRoots.resolve(app, [{ path: root, kind: "dir" }]);
    const ctx = policyContext({
      roots,
      paths: { home: root, appHome: app, state: root, run: root, repo: root },
      loadedFolders: new Set(["future"]),
      cockpit: null,
      env: { PATH: "/bin" },
      log: () => {},
    }, policies);
    const request = {
      folder: "future",
      method: "hc" as const,
      command: "",
      argv: ["machine", "ls", "--json"],
      scope: "act" as const,
      session: "device",
    };
    const execRequest = {
      ...request,
      method: "exec" as const,
      command: "git",
      argv: ["rev-parse", "--path-format=absolute", "--show-toplevel"],
      options: { cwd: root },
    };
    const state = fixtureState("fixtures/generic-home", root, "main");
    const supervisor = await HostSupervisor.create({
      appHome: app,
      modhost: "packages/modhost",
      run: root,
      stateDir: root,
      stateFor: (name) => ({ ...state, folder: name }),
      beforeLaunch: async (name) => {
        await shipped.verify(name);
      },
      profileOf: (name) => profiles.profileFor(name).id,
    });
    const waitFor = async (generation: number) => {
      const deadline = Date.now() + 10000;
      while (
        (supervisor.info("future")?.generation ?? 0) < generation ||
        supervisor.info("future")?.status.state !== "running"
      ) {
        assert(Date.now() < deadline, "host did not reach running state");
        await delay(20);
      }
    };
    try {
      supervisor.create("future:probe", {}, null);
      await waitFor(1);
      assertEquals((await decideExec(ctx, request)).kind, "spawn");
      assertEquals((await decideExec(ctx, execRequest)).kind, "spawn");
      await Deno.writeTextFile(file, script + "\n// modified\n");
      supervisor.restart("future");
      await waitFor(2);
      assertEquals(supervisor.info("future")?.status.profile, "default");
      assertEquals((await decideExec(ctx, request)).kind, "refuse");
      assertEquals((await decideExec(ctx, execRequest)).kind, "refuse");
    } finally {
      await supervisor.stop();
      await Deno.remove(root, { recursive: true });
    }
  },
});
