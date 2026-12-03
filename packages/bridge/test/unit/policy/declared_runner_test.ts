import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { declaredScriptRun, scopedArgv } from "../../../src/policy/scripts.ts";

Deno.test("declared ps and cache script retains the scoped runner contract", () => {
  const paths = { home: "/home/test", appHome: "/app", state: "/state", run: "/run", repo: "/repo" };
  const script = "/app/mods/workbench/scan.mjs";
  const run = declaredScriptRun(
    paths,
    script,
    {
      subcommands: ["tree"],
      maxArgs: 3,
      allow: { read: ["~/**"], write: ["~/.cache/workbench/**"], run: ["ps"] },
    },
    ["tree", "one"],
    [],
  );
  const platform = Deno.build.os === "darwin"
    ? ["Library/Keychains", "Library/Cookies"]
    : [".local/share/keyrings", ".mozilla", ".config/google-chrome", ".password-store", ".docker/config.json"];
  const denied = [".ssh", ".gnupg", ".aws", ".config/gh", ...platform, ".herdr/herdr-relay/devices.json.bak"]
    .map((path) => join(paths.home, path));
  assertEquals(scopedArgv(run), [
    "run",
    "--no-prompt",
    "--no-config",
    "--no-remote",
    "--no-npm",
    "--no-lock",
    `--allow-read=${paths.home},${script}`,
    `--deny-read=${[...denied, paths.state].join(",")}`,
    "--allow-write=/home/test/.cache/workbench",
    "--allow-env",
    "--allow-sys=homedir",
    "--allow-run=/bin/ps",
    script,
    "tree",
    "one",
  ]);
  assertEquals(run.env, { HOME: paths.home, NO_COLOR: "1", PATH: "/bin", DENO_DIR: "/run/deno-dir/scripts" });
  assertEquals(run.cwd, "/app/mods/workbench");
  assertEquals(run.timeoutMs, 30_000);
});
