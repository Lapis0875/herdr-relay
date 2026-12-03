import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { join, resolve } from "@std/path";
import { BRIDGE_ENTRY, bridgeArgs } from "../../bin/start.ts";
import { hostPlatform } from "../../src/platform.ts";
import { prepareLink } from "./git_link.ts";

const PROBE = "packages/bridge/test/security/declared_runner_prod_flags_probe.ts";

/** Reads its second argument; prints `ALLOWED`, or the error's code (`EPERM`: the kernel refused the read). */
const READER = `import { readFileSync } from "node:fs";
try {
  readFileSync(Deno.args[1]);
  console.log("ALLOWED");
} catch (error) {
  console.log(error.code ?? error.name);
}
`;

interface Outcome {
  kind: string;
  rule?: string;
  reason?: string;
  code?: number;
  stdout?: string;
  stderr?: string;
  secrets?: string[];
  flags?: string[];
}

/** One request of the probe: an exec argv of the `workbench` folder, or its `herdr.readTextFile(read)`. */
type Request = string[] | { read: string };

/**
 * Runs the probe under `args` (the bridge's flags) for `home`, `run` and the space folders `spaces`: one outcome per
 * request, in order.
 */
async function decideAndRun(
  args: string[],
  env: Record<string, string>,
  probe: { home: string; run: string; spaces: string[] },
  requests: Request[],
): Promise<Outcome[]> {
  const { home, run, spaces } = probe;
  const result = await new Deno.Command("deno", {
    args: [...args.slice(0, -1), PROBE, home, run, JSON.stringify(spaces), ...requests.map((r) => JSON.stringify(r))],
    clearEnv: true,
    env,
    stdout: "piped",
    stderr: "piped",
  }).output();
  const stdout = new TextDecoder().decode(result.stdout);
  const stderr = new TextDecoder().decode(result.stderr);
  assertEquals(result.code, 0, `decision failed under the production flags:\n${stdout}\n${stderr}`);
  const outcomes = stdout.trim().split("\n").map((line) => JSON.parse(line) as Outcome);
  assertEquals(outcomes.length, requests.length, stdout);
  return outcomes;
}

// The bridge itself may not read its deny list (`--deny-read`), so deciding a declared script must not resolve a
// deny-listed path; a resolver child the bridge starts does, and the confinement closes each entry by its path, through
// its parent's real path and at its real path, in the kernel and in the script's own `--deny-read` (S43). A mod's own
// reads refuse the same paths, under whatever folder they are reached (S44).
Deno.test({
  name: "S43 S44 under the bridge's production flags, declared scripts and mod reads keep deny-listed paths closed",
  ignore: Deno.build.os !== "darwin",
  async fn() {
    // The installed Deno cache (under the real HOME) serves --cached-only; every path the bridge uses is scratch.
    const realHome = Deno.env.get("HOME");
    assert(realHome, "HOME is required for the installed Deno cache");
    await Deno.mkdir(".tmp", { recursive: true });
    const dir = await Deno.makeTempDir({ dir: resolve(".tmp"), prefix: "declared-prod-flags-" });
    try {
      const root = await Deno.realPath(dir);
      const home = join(root, "home");
      const tmp = join(root, "tmp");
      const run = join(tmp, "herdr-relay/run");
      const app = join(home, "app");
      const tools = join(app, "mods/workbench/tools");
      const profiles = join(home, ".herdr/herdr-relay/profiles");
      const sshTarget = join(home, "dotfiles/ssh");
      const configTarget = join(home, "dotfiles/config");
      // A space folder outside `~` (readable to the bridge: under `$TMPDIR/herdr-relay`) holding `~/.aws`'s target.
      const outsideSpace = join(tmp, "herdr-relay/space");
      const awsTarget = join(outsideSpace, "aws");
      const folders = [tools, profiles, run, join(home, ".cache/workbench"), join(home, "safe"), sshTarget, awsTarget];
      for (const path of [...folders, join(configTarget, "gh")]) {
        await Deno.mkdir(path, { recursive: true, mode: 0o700 });
      }
      await Deno.writeTextFile(join(home, "notes.txt"), "benign");
      await Deno.writeTextFile(join(sshTarget, "id_test"), "canary");
      await Deno.writeTextFile(join(configTarget, "gh/hosts.yml"), "canary");
      await Deno.writeTextFile(join(home, "dotfiles/notes.md"), "dotfiles notes");
      await Deno.writeTextFile(join(awsTarget, "credentials"), "canary");
      await Deno.writeTextFile(join(outsideSpace, "notes.md"), "space notes");
      const links = [
        // A deny-listed entry that is itself a link: `~/.ssh` → `~/dotfiles/ssh`, inside the `~/**` the scripts read.
        [join(home, ".ssh"), sshTarget],
        // An alias to that entry, and another alias to its target.
        [join(home, "safe/ssh"), join(home, ".ssh")],
        [join(home, "safe/keys"), sshTarget],
        // A deny-listed entry whose parent is a link (`.config/gh` under `~/.config` → `~/dotfiles/config`), aliased.
        [join(home, ".config"), configTarget],
        [join(home, "safe/gh"), join(configTarget, "gh")],
        // A deny-listed entry that links outside `~`: `~/.aws` → `$TMPDIR/herdr-relay/space/aws`.
        [join(home, ".aws"), awsTarget],
      ];
      for (const [i, [link, target]] of links.entries()) {
        const linkRoot = join(root, `link-${i}`);
        await Deno.mkdir(linkRoot);
        await (await prepareLink(linkRoot, link, target))();
      }
      await Deno.copyFile("fixtures/probe-mods/workbench/tools/scan.mjs", join(tools, "scan.mjs"));
      await Deno.writeTextFile(join(tools, "peek.mjs"), READER);
      await Deno.writeTextFile(join(tools, "keys.mjs"), READER);
      const profile = {
        id: "workbench",
        folders: ["workbench"],
        exec: { rows: ["E1"] },
        scripts: {
          "mods/workbench/tools/scan.mjs": {
            subcommands: ["tree", "detail", "run", "call", "transcript"],
            maxArgs: 3,
            allow: { read: ["~/**"], write: ["~/.cache/workbench/**"], run: ["ps"] },
          },
          "mods/workbench/tools/peek.mjs": { subcommands: ["read"], maxArgs: 1, allow: { read: ["~/**"] } },
          "mods/workbench/tools/keys.mjs": { subcommands: ["read"], maxArgs: 1, allow: { read: ["~/.ssh/**"] } },
        },
      };
      const profilePath = join(profiles, "workbench.json");
      await Deno.writeTextFile(profilePath, JSON.stringify(profile));
      await Deno.chmod(profilePath, 0o600);

      // `deno task start`'s flags (`bridgeArgs` equals the task, launcher_test.ts) for the scratch home and TMPDIR.
      const args = bridgeArgs({ platform: hostPlatform(), home, tmpDir: tmp, appHome: app });
      assertEquals(args.at(-1), BRIDGE_ENTRY);
      assertStringIncludes(args.find((a) => a.startsWith("--deny-read=")) ?? "", `${home}/.ssh,`);
      const env = { HOME: realHome, TMPDIR: tmp, PATH: Deno.env.get("PATH") ?? "/usr/bin:/bin" };
      const spaces = [join(home, "dotfiles"), outsideSpace];
      const peek = (path: string) => [join(tools, "peek.mjs"), "read", path];
      const [scan, notes, target, alias, otherAlias, configAlias, keys, ...spaceReads] = await decideAndRun(
        args,
        env,
        { home, run, spaces },
        [
          [join(tools, "scan.mjs"), "tree"],
          peek(join(home, "notes.txt")),
          peek(join(sshTarget, "id_test")),
          peek(join(home, "safe/ssh/id_test")),
          peek(join(home, "safe/keys/id_test")),
          peek(join(home, "safe/gh/hosts.yml")),
          [join(tools, "keys.mjs"), "read", join(home, ".ssh/id_test")],
          // The mod's own reads under its space folders: `~/dotfiles`, which holds `.ssh`'s and `.config/gh`'s
          // targets, and one outside `~` holding `.aws`'s.
          { read: join(home, "dotfiles/notes.md") },
          { read: join(outsideSpace, "notes.md") },
          { read: join(sshTarget, "id_test") },
          { read: join(configTarget, "gh/hosts.yml") },
          { read: join(awsTarget, "credentials") },
        ],
      );
      const [spaceNotes, outsideNotes, ...spaceSecrets] = spaceReads;

      assertEquals([scan.kind, scan.code, scan.stdout], ["script", 0, `{"nodes":[]}`], scan.stderr);
      assertEquals([notes.kind, notes.code, notes.stdout], ["script", 0, "ALLOWED"], notes.stderr);
      // The target by its own path: the script's `--deny-read` names it (Deno refuses before the kernel is asked).
      assertEquals([target.kind, target.code, target.stdout], ["script", 0, "NotCapable"], target.stderr);
      // Aliases Deno does not resolve: the kernel refuses them at the real path.
      for (const read of [alias, otherAlias, configAlias]) {
        assertEquals([read.kind, read.code, read.stdout], ["script", 0, "EPERM"], read.stderr);
      }
      assertEquals(keys, { kind: "refuse", rule: "E1", reason: "~/.ssh/** is not readable by the bridge" });
      assertEquals(spaceNotes, { kind: "read", stdout: "dotfiles notes" });
      assertEquals(outsideNotes, { kind: "read", stdout: "space notes" });
      for (const read of spaceSecrets) {
        assertEquals(read, { kind: "refuse", rule: "read", reason: "path is on the bridge's deny list" });
      }
      // Behind those refusals: each entry by its path, through its parent's real path and at its real path (Seatbelt),
      // and at its real path in the script's own `--deny-read`.
      const secrets = new Set(scan.secrets);
      for (const closed of [join(home, ".ssh"), sshTarget, join(home, ".config/gh"), join(configTarget, "gh")]) {
        assert(secrets.has(closed), `${closed} is not closed: ${scan.secrets}`);
      }
      const denyFlag = (scan.flags ?? []).find((f) => f.startsWith("--deny-read=")) ?? "";
      const denyRead = denyFlag.slice("--deny-read=".length).split(",");
      for (const closed of [join(home, ".ssh"), sshTarget, join(configTarget, "gh")]) {
        assert(denyRead.includes(closed), `${closed} is not in --deny-read: ${denyRead}`);
      }

      // Fail closed: when the resolver cannot run (its DENO_DIR is a file here), declared scripts and every mod read,
      // under `~` or not, are refused.
      const blockedRun = join(tmp, "herdr-relay/blocked");
      await Deno.mkdir(join(blockedRun, "deno-dir"), { recursive: true, mode: 0o700 });
      await Deno.writeTextFile(join(blockedRun, "deno-dir/deny-targets"), "");
      const blocked = await decideAndRun(args, env, { home, run: blockedRun, spaces }, [
        [join(tools, "scan.mjs"), "tree"],
        { read: join(home, "dotfiles/notes.md") },
        { read: join(outsideSpace, "notes.md") },
        { read: join(awsTarget, "credentials") },
      ]);
      const unresolved = "credential folders could not be resolved";
      assertEquals(blocked, [
        { kind: "refuse", rule: "E1", reason: unresolved },
        { kind: "refuse", rule: "read", reason: unresolved },
        { kind: "refuse", rule: "read", reason: unresolved },
        { kind: "refuse", rule: "read", reason: unresolved },
      ]);
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  },
});
