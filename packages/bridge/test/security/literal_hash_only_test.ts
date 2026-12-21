import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { decideExec, FolderPolicies, policyContext, ProfileSet, ReadRoots } from "../../src/policy/mod.ts";

Deno.test("S49 exact reviewed literal requires both its pin and E14, independently of version", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "literal-profile-" }));
  try {
    const home = await Deno.realPath("fixtures/generic-home");
    const source = await Deno.readTextFile(join(home, "mods/files/main.js"));
    const match = source.match(/const script = '([^']+)'/);
    assert(match);
    const literal = match[1].replaceAll("\\\\", "\\");
    const hash = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(literal))),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
    const userDir = join(root, "profiles");
    await Deno.mkdir(userDir);
    for (
      const [name, profile] of Object.entries({
        noPin: { id: "no-pin", folders: ["no-pin"], exec: { rows: ["E14"] } },
        noRow: { id: "no-row", folders: ["no-row"], exec: { rows: ["E4"] } },
        invalid: { id: "invalid", folders: ["invalid"], shLiterals: { [hash]: "listing" } },
      })
    ) {
      const file = join(userDir, `${name}.json`);
      await Deno.writeTextFile(file, JSON.stringify(profile));
      await Deno.chmod(file, 0o600);
    }
    const profiles = await ProfileSet.load({ userDir, log: () => {} });
    assertEquals(profiles.profileFor("no-pin").id, "no-pin");
    assertEquals(profiles.profileFor("no-row").id, "no-row");
    assertEquals(profiles.profileFor("invalid").id, "default");
    const policies = new FolderPolicies(profiles, { home, appHome: home, spaceFolders: [home], cockpit: null });
    const roots = await ReadRoots.resolve(home, [{ path: home, kind: "dir" }]);
    const ctx = policyContext({
      roots,
      paths: { home, appHome: home, state: home, run: home, repo: home },
      loadedFolders: new Set(["files", "no-pin", "no-row"]),
      cockpit: null,
      env: { PATH: "/bin" },
      log: () => {},
    }, policies);
    const decide = (folder: string, script: string) =>
      decideExec(ctx, {
        folder,
        method: "exec",
        command: "sh",
        argv: ["-c", script, "files", home],
        scope: "act",
        session: "device",
      });
    assertEquals((await decide("files", literal)).kind, "listing");
    assertEquals((await decide("files", literal + " ")).kind, "refuse");
    assertEquals((await decide("no-pin", literal)).kind, "refuse");
    assertEquals((await decide("no-row", literal)).kind, "refuse");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
