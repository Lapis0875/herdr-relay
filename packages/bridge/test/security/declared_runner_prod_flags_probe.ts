// Run by declared_runner_prod_flags_test.ts with the bridge's production `deno run` flags (`bridgeArgs`) against a
// scratch home: builds the policy as `app.ts` and `HerdrSource` do (profiles from `<state>/profiles`, the space folders
// given as a JSON list, the deny list's resolver for `<run>`, the platform's sandbox prepared for `<run>`), then
// answers each request of the `workbench` folder, one JSON line per request: an argv (an exec, decided and run) or
// `{read: path}` (`herdr.readTextFile`). A failure to decide or read (an exception other than a refusal) exits non-zero.
import { dirname, join } from "@std/path";
import {
  decideExec,
  denyListTargets,
  FolderPolicies,
  policyContext,
  policyReadTextFile,
  PolicyRefusal,
  ProfileSet,
  ReadRoots,
  runPlan,
} from "../../src/policy/mod.ts";
import { hostPlatform } from "../../src/platform.ts";

const [home, run, spaces, ...requests] = Deno.args;
const appHome = join(home, "app");
const state = join(home, ".herdr/herdr-relay");
const paths = { home, appHome, state, run, repo: dirname(await Deno.realPath("packages")) };
const platform = hostPlatform();
if (platform.sandbox === null) throw new Error("this platform has no sandbox for declared scripts");
const profiles = await ProfileSet.load({ userDir: join(state, "profiles"), log: (line) => console.error(line) });
const denied = denyListTargets(paths);
const spaceFolders = JSON.parse(spaces) as string[];
const policies = new FolderPolicies(profiles, { home, appHome, spaceFolders, cockpit: null, denied });
const ctx = policyContext({
  roots: await ReadRoots.resolve(appHome, [], denied),
  paths,
  loadedFolders: new Set(["workbench"]),
  cockpit: null,
  env: { PATH: "/bin" },
  log: () => {},
  platform,
  scriptSandbox: await platform.sandbox.prepare(run),
}, policies);
for (const request of requests) {
  const parsed = JSON.parse(request) as string[] | { read: string };
  if (!Array.isArray(parsed)) {
    try {
      const text = await policyReadTextFile((await policies.policyFor("workbench")).roots, parsed.read);
      console.log(JSON.stringify({ kind: "read", stdout: text }));
    } catch (e) {
      if (!(e instanceof PolicyRefusal)) throw e;
      console.log(JSON.stringify({ kind: "refuse", rule: e.rule, reason: e.message }));
    }
    continue;
  }
  const plan = await decideExec(ctx, {
    folder: "workbench",
    method: "exec",
    command: "node",
    argv: parsed,
    scope: "act",
    session: "device",
  });
  if (plan.kind === "refuse") {
    console.log(JSON.stringify({ kind: plan.kind, rule: plan.rule, reason: plan.reason }));
    continue;
  }
  if (plan.kind !== "script") throw new Error(`unexpected ${plan.kind} plan`);
  const { code, stdout, stderr } = await runPlan(plan);
  const secrets = plan.run.confine?.launch.secrets ?? [];
  console.log(JSON.stringify({ kind: plan.kind, code, stdout: stdout.trim(), stderr, secrets, flags: plan.run.flags }));
}
