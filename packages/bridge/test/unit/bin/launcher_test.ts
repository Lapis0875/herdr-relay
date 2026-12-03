import { assert, assertEquals, assertMatch, assertRejects, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { cli } from "../../../bin/herdr-relay.ts";
import { doctor } from "../../../bin/doctor.ts";
import { type LauncherHost, REPO } from "../../../bin/host.ts";
import { bridgeArgs } from "../../../bin/start.ts";
import { autostartLogOf, autostartRunArgs, launcherOf } from "../../../bin/autostart.ts";
import { resolvePlatform } from "../../../src/platform.ts";
import type { TailscaleRun } from "../../../src/auth/tailscale.ts";
import { autostartConfig } from "../../../../../mods/herdr-relay-mirror/autostart.js";

const home = "/Users/example";
const tmp = "/private/tmp/example/";
const platform = (tailscale = "/Applications/Tailscale.app/Contents/MacOS/Tailscale") => {
  const p = resolvePlatform({ os: "darwin", env: () => undefined, isFile: () => false, mayRun: () => false });
  return { ...p, tailscaleBin: tailscale, sandbox: { ...p.sandbox!, available: () => Promise.resolve(true) } };
};
function host(values: Record<string, string>, tailscale?: string): LauncherHost {
  return {
    env: { get: (key) => values[key] },
    platform: () => platform(tailscale),
    repo: REPO,
    arch: "aarch64",
    denoPath: () => "/fake/deno",
    osRelease: () => null,
    exec: (command, args) =>
      Promise.resolve({
        code: 0,
        stdout: command === "deno" && args[0] === "--version"
          ? "deno 2.9.7\n"
          : command === "/usr/bin/sw_vers"
          ? "ProductVersion: 26.4\nBuildVersion: 25E1\n"
          : "",
        stderr: "",
      }),
    runBridge: () => Promise.resolve(0),
  };
}
const noTailscale: TailscaleRun = () => Promise.resolve({ ok: false, out: "not running" });
async function run(args: string[], stateDir: string, h: LauncherHost) {
  const out: string[] = [], err: string[] = [];
  const code = await cli(args, {
    stateDir,
    port: 7781,
    host: h,
    tailscale: noTailscale,
    out: (s) => out.push(s),
    err: (s) => err.push(s),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}
async function temp() {
  await Deno.mkdir(".tmp", { recursive: true });
  return await Deno.makeTempDir({ dir: await Deno.realPath(".tmp"), prefix: "t44-" });
}
async function tree(dir: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  async function visit(path: string, rel: string) {
    for await (const e of Deno.readDir(path)) {
      const name = rel ? `${rel}/${e.name}` : e.name;
      const full = join(path, e.name);
      if (e.isSymlink) result[name] = `link:${await Deno.readLink(full)}`;
      else if (e.isDirectory) {
        result[name] = "directory";
        await visit(full, name);
      } else result[name] = `file:${Array.from(await Deno.readFile(full)).join(",")}`;
    }
  }
  await visit(dir, "");
  return result;
}

Deno.test("macOS launcher flags match root start task and print-flags", async () => {
  const task = JSON.parse(await Deno.readTextFile(join(REPO, "deno.json"))).tasks.start as string;
  const expanded = task.replaceAll("$HOME", home).replaceAll("$TMPDIR", tmp).split(/\s+/);
  assertEquals(["deno", ...bridgeArgs({ platform: platform(), home, tmpDir: tmp })], expanded);
  const r = await run(["start", "--print-flags"], "/unused", host({ HOME: home, TMPDIR: tmp }));
  assertEquals(r.code, 0);
  assertEquals(r.out.split(" "), expanded);
  assertEquals(r.err, "");
});

Deno.test("launcher app-home and Tailscale overrides change only intended grants", () => {
  const base = bridgeArgs({ platform: platform(), home, tmpDir: tmp });
  const appHome = `${home}/custom-app`;
  const modified = bridgeArgs({ platform: platform("/opt/fake/tailscale"), home, tmpDir: tmp, appHome });
  assertEquals(
    modified,
    base.map((arg) =>
      arg.startsWith("--allow-write=")
        ? arg.replace(`${home}/.config/herdr-app/data/herdr-relay`, `${appHome}/data/herdr-relay`)
        : arg.startsWith("--allow-run=")
        ? arg.replace("/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/opt/fake/tailscale")
        : arg
    ),
  );
  const external = bridgeArgs({ platform: platform(), home, tmpDir: tmp, appHome: "/opt/herdr-app" });
  assertStringIncludes(external.find((a) => a.startsWith("--allow-read="))!, ",/opt/herdr-app");
  assertStringIncludes(external.find((a) => a.startsWith("--allow-write="))!, "/opt/herdr-app/data/herdr-relay");
});

Deno.test("install-mod installs, is idempotent and refuses unsafe replacements without writes", async () => {
  const root = await temp();
  try {
    const app = join(root, "app"), mods = join(app, "mods"), target = join(mods, "herdr-relay-mirror");
    await Deno.mkdir(mods, { recursive: true });
    const h = host({ HOME: root, HERDR_APP_HOME: app });
    const invoke = (args = ["install-mod"]) => run(args, join(root, "state"), h);
    const fresh = await invoke(["install-mod", "--app-home", app]);
    assertEquals(fresh.code, 0);
    assertStringIncludes(fresh.out, "Installed herdr-relay-mirror");
    assertEquals(await tree(target), await tree(join(REPO, "mods/herdr-relay-mirror")));
    const installed = await tree(app);
    const again = await invoke();
    assertEquals(again.code, 0);
    assertStringIncludes(again.out, "already installed");
    assertEquals(await tree(app), installed);
    const manifest = join(target, "mod.json");
    const original = await Deno.readTextFile(manifest);
    await Deno.writeTextFile(manifest, JSON.stringify({ ...JSON.parse(original), version: "9999.0.0" }));
    let before = await tree(app);
    const newer = await invoke();
    assertEquals(newer.code, 1);
    assertStringIncludes(newer.err, "not downgrading");
    assertEquals(await tree(app), before);
    await Deno.writeTextFile(manifest, original);
    await Deno.writeTextFile(join(target, "main.js"), "\n// edited\n", { append: true });
    before = await tree(app);
    const edited = await invoke();
    assertEquals(edited.code, 1);
    assertStringIncludes(edited.err, "differ");
    assertEquals(await tree(app), before);
    await Deno.remove(target, { recursive: true });
    // Git can check out a symlink with the test task's scoped permissions; Deno.symlink requires unscoped grants.
    const repository = join(root, "link-repo");
    await Deno.mkdir(repository);
    const linkContent = join(root, "link-target");
    await Deno.writeTextFile(linkContent, join(REPO, "mods/herdr-relay-mirror"));
    const git = async (args: string[]) => {
      const result = await new Deno.Command("git", {
        args: ["-C", repository, ...args],
        env: { HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
        stdout: "piped",
        stderr: "piped",
      }).output();
      assertEquals(result.code, 0, new TextDecoder().decode(result.stderr));
      return new TextDecoder().decode(result.stdout).trim();
    };
    await git(["init", "-q"]);
    await git(["config", "core.symlinks", "true"]);
    const object = await git(["hash-object", "-w", linkContent]);
    await git(["update-index", "--add", "--cacheinfo", `120000,${object},herdr-relay-mirror`]);
    await git(["checkout-index", `--prefix=${mods}/`, "herdr-relay-mirror"]);
    assertEquals((await Deno.lstat(target)).isSymlink, true);
    before = await tree(app);
    const linked = await invoke();
    assertEquals(linked.code, 1);
    assertStringIncludes(linked.err, "symbolic link");
    assertEquals(await tree(app), before);
    const other = join(root, "not-app");
    await Deno.mkdir(other);
    const refused = await invoke(["install-mod", "--app-home", other]);
    assertEquals(refused.code, 1);
    assertStringIncludes(refused.err, "not a directory");
    assertEquals(await tree(other), {});
    assertEquals((await invoke(["install-mod", "--app-home", "relative"])).code, 1);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("doctor reports served, Funnel and newer device file with correct exit codes", async () => {
  const root = await temp();
  try {
    const app = join(root, "app"), state = join(root, "state");
    await Deno.mkdir(join(app, "mods"), { recursive: true });
    await Deno.mkdir(state);
    const h = host({ HOME: root, HERDR_APP_HOME: app });
    assertEquals((await run(["install-mod"], state, h)).code, 0);
    let funnel = false;
    const tailscale: TailscaleRun = (args) =>
      Promise.resolve({
        ok: true,
        out: JSON.stringify(
          args[0] === "status"
            ? {
              BackendState: "Running",
              Self: { UserID: 1, DNSName: "mac.example.ts.net." },
              User: { 1: { ID: 1, LoginName: "owner@example.com" } },
            }
            : {
              ...(funnel ? { AllowFunnel: { "mac.example.ts.net:443": true } } : {}),
              Web: { "mac.example.ts.net:443": { Handlers: { "/herdr-relay": { Proxy: "http://127.0.0.1:7781" } } } },
            },
        ),
      });
    const check = async () => {
      const lines: string[] = [];
      const code = await doctor({
        host: h,
        stateDir: state,
        tailscale,
        port: 7781,
        out: (s) => lines.push(s),
        compat: () => Promise.resolve(["compatible"]),
      });
      return { code, text: lines.join("\n") };
    };
    let result = await check();
    assertEquals(result.code, 0);
    assertMatch(result.text, /^ok\s+serve:.*127\.0\.0\.1:7781/m);
    assertMatch(result.text, /^ok\s+devices: 0 paired/m);
    assertMatch(result.text, /^ok\s+mirror:/m);
    assertMatch(result.text, /^0 failed,/m);
    funnel = true;
    result = await check();
    assertEquals(result.code, 1);
    assertMatch(result.text, /^FAIL\s+serve: Funnel is on/m);
    assertMatch(result.text, /^1 failed,/m);
    const file = join(state, "devices.json");
    const content = '{"v":2,"devices":[]}\n';
    await Deno.writeTextFile(file, content);
    result = await check();
    assertEquals(result.code, 1);
    assertMatch(result.text, /^FAIL\s+devices:.*newer herdr-relay/m);
    assertMatch(result.text, /^2 failed,/m);
    assertEquals(await Deno.readTextFile(file), content);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("start reports environment changes and records the new environment", async () => {
  const root = await temp();
  try {
    const state = join(root, "state");
    await Deno.mkdir(state);
    await Deno.writeTextFile(
      join(state, "environment.json"),
      JSON.stringify({
        v: 1,
        recordedAt: "2026-01-01T00:00:00Z",
        os: "darwin",
        arch: "aarch64",
        osVersion: "25.0 (old)",
        deno: { path: "/fake/deno", version: "2.9.6" },
      }),
    );
    const r = await run(["start"], state, host({ HOME: root, TMPDIR: "/tmp" }));
    assertEquals(r.code, 0);
    assertStringIncludes(r.err, "since the last start");
    assertStringIncludes(r.err, "re-run its check");
    assertStringIncludes(r.err, "seatbelt-derive.ts");
    const recorded = JSON.parse(await Deno.readTextFile(join(state, "environment.json")));
    assertEquals(recorded.osVersion, "26.4 (25E1)");
    assertEquals(recorded.deno.version, "2.9.7");
    assert((await run(["start"], state, host({ HOME: root, TMPDIR: "/tmp" }))).err === "");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("start lease appends only the bridge lease argument", async () => {
  const root = await temp();
  try {
    const h = host({ HOME: root, TMPDIR: tmp });
    const calls: string[][] = [];
    h.runBridge = (args) => {
      calls.push(args);
      return Promise.resolve(0);
    };
    const plain = await run(["start", "--print-flags"], root, h);
    const leased = await run(["start", "--lease", "--print-flags"], root, h);
    assertEquals(leased.out, `${plain.out} --lease`);
    assertEquals(leased.code, 0);
    assertEquals((await run(["start"], root, h)).code, 0);
    assertEquals((await run(["start", "--lease"], root, h)).code, 0);
    assertEquals(calls[1], [...calls[0], "--lease"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("autostart on and off preserve newer records and require PATH", async () => {
  const root = await temp();
  try {
    const state = join(root, "state"), file = join(state, "autostart.json");
    const h = host({ HOME: root, PATH: "/fake/bin:/usr/bin" });
    assertEquals((await run(["autostart", "on"], state, h)).code, 0);
    const first = await Deno.readTextFile(file);
    assertEquals(JSON.parse(first), { v: 1, launcher: launcherOf(REPO), path: "/fake/bin:/usr/bin" });
    assertEquals(autostartConfig(first), { launcher: launcherOf(REPO), path: "/fake/bin:/usr/bin" });
    assertEquals((await Deno.stat(file)).mode! & 0o777, 0o600);
    assertEquals((await run(["autostart", "on"], state, h)).code, 0);
    assertEquals(await Deno.readTextFile(file), first);
    const newer = '{"v":2,"future":true}\n';
    await Deno.writeTextFile(file, newer);
    assertEquals((await run(["autostart", "on"], state, h)).code, 1);
    assertEquals(await Deno.readTextFile(file), newer);
    for (const path of [undefined, ""]) {
      const values: Record<string, string> = { HOME: root };
      if (path !== undefined) values.PATH = path;
      assertEquals((await run(["autostart", "on"], state, host(values))).code, 2);
      assertEquals(await Deno.readTextFile(file), newer);
    }
    assertEquals((await run(["autostart", "off"], state, h)).code, 0);
    await assertRejects(() => Deno.stat(file), Deno.errors.NotFound);
    assertEquals((await run(["autostart", "off"], state, h)).code, 0);
    assertEquals((await run(["autostart"], state, h)).code, 2);
    assertEquals((await run(["autostart", "bogus"], state, h)).code, 2);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("autostart run uses hc once or resolves name collision with one retry", async () => {
  const root = await temp();
  try {
    const state = join(root, "state"), h = host({ HOME: root, PATH: "/fake/bin" });
    const calls: { command: string; args: string[]; cwd?: string }[] = [];
    let replies: { code: number; stdout: string; stderr: string }[] = [];
    h.exec = (command, args, cwd) => {
      calls.push({ command, args, cwd });
      return Promise.resolve(replies.shift()!);
    };
    assertEquals((await run(["autostart", "run"], state, h)).code, 0);
    assertEquals(calls, []);
    assertEquals((await run(["autostart", "on"], state, h)).code, 0);
    const args = autostartRunArgs(launcherOf(REPO), autostartLogOf(root));
    assertEquals(args, [
      "run",
      "--bg",
      "--json",
      "--no-parent",
      "--rm",
      "--name",
      "herdr-relay",
      "--",
      "/bin/sh",
      "-c",
      'echo "--- herdr-relay autostart $(date) ---" >>"$2"; exec /bin/sh "$1" start --lease >>"$2" 2>&1',
      "herdr-relay",
      launcherOf(REPO),
      join(root, "Library/Logs/herdr-relay.log"),
    ]);
    const ok = { code: 0, stdout: "", stderr: "" };
    const taken = { code: 1, stdout: "", stderr: "name_taken" };
    replies = [ok];
    assertEquals((await run(["autostart", "run"], state, h)).code, 0);
    assertEquals(calls.splice(0), [{ command: "hc", args, cwd: REPO }]);
    const get = ["get", "herdr-relay", "--json"];
    const rm = ["rm", "t9"];
    const live = { code: 0, stdout: '{"state":"live"}', stderr: "" };
    const finished = { code: 0, stdout: '{"state":"exited","address":"t9"}', stderr: "" };
    const check = async (
      responses: typeof replies,
      expectedCode: number,
      sequence: string[][],
    ) => {
      replies = responses;
      assertEquals((await run(["autostart", "run"], state, h)).code, expectedCode);
      const actual = calls.splice(0);
      assertEquals(actual, sequence.map((argv) => ({ command: "hc", args: argv, cwd: REPO })));
      assertEquals(actual.some((call) => call.args[0] === "kill"), false);
      assertEquals(replies, []);
    };
    await check([taken, live], 0, [args, get]);
    for (
      const response of [
        { code: 1, stdout: "", stderr: "not found" },
        { code: 0, stdout: "not JSON", stderr: "" },
        { code: 0, stdout: '{"address":"t9"}', stderr: "" },
        { code: 0, stdout: '{"state":"exited"}', stderr: "" },
        { code: 0, stdout: '{"state":"exited","address":""}', stderr: "" },
        { code: 0, stdout: '{"state":"exited","address":"-option"}', stderr: "" },
        { code: 0, stdout: '{"state":"exited","address":"bad address"}', stderr: "" },
      ]
    ) {
      await check([taken, response], 1, [args, get]);
    }
    const rmGone = { code: 3, stdout: "", stderr: "not_found" };
    await check([taken, finished, rmGone, ok], 0, [args, get, rm, args]);
    await check([taken, finished, ok, taken, live], 0, [args, get, rm, args, get]);
    await check([taken, finished, ok, taken, finished], 1, [args, get, rm, args, get]);
    replies = [{ code: 1, stdout: "", stderr: "failure" }];
    assertEquals((await run(["autostart", "run"], state, h)).code, 1);
    h.exec = () => Promise.reject(new Error("cannot execute"));
    assertEquals((await run(["autostart", "run"], state, h)).code, 1);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("doctor reports autostart off, current, foreign, and invalid records", async () => {
  const root = await temp();
  try {
    const state = join(root, "state");
    await Deno.mkdir(state);
    const h = host({ HOME: root, PATH: "/usr/bin" });
    const check = async () => {
      const lines: string[] = [];
      await doctor({
        host: h,
        stateDir: state,
        port: 7781,
        tailscale: noTailscale,
        out: (s) => lines.push(s),
        compat: () => Promise.resolve([]),
        fetch: () => Promise.resolve(Response.json({ state: "fresh", relayMod: "0.2.0", outdated: false })),
      });
      return lines.join("\n");
    };
    assertMatch(await check(), /^info\s+autostart: off/m);
    assertEquals((await run(["autostart", "on"], state, h)).code, 0);
    assertMatch(await check(), /^warn\s+autostart: on .*not running/m);
    await Deno.writeTextFile(join(state, "mirror-endpoint.json"), JSON.stringify({ port: 7781, pid: 1 }));
    await Deno.writeTextFile(join(state, "token"), "a".repeat(48));
    assertMatch(await check(), /^ok\s+autostart: on/m);
    const file = join(state, "autostart.json");
    await Deno.writeTextFile(
      file,
      JSON.stringify({ v: 1, launcher: "/other/packages/bridge/bin/herdr-relay", path: "/bin" }),
    );
    assertMatch(await check(), /^warn\s+autostart:.*names \/other/m);
    await Deno.writeTextFile(file, JSON.stringify({ v: 1, launcher: launcherOf(REPO) }));
    assertMatch(await check(), /^warn\s+autostart:.*autostart on/m);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
