import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  FolderPolicies,
  policyContext,
  policyReadTextFile,
  PolicyRefusal,
  ProfileSet,
  ReadRoots,
} from "../../../src/policy/mod.ts";
import { prepareLink } from "../../security/git_link.ts";

Deno.test("0.1.16 worktree settings read is exact and does not grant spaces or other files", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const dir = await Deno.makeTempDir({ dir: ".tmp", prefix: "worktree-settings-" });
  try {
    const root = await Deno.realPath(dir);
    const app = join(root, "app");
    await Deno.mkdir(app);
    await Deno.writeTextFile(join(app, "keys.json"), "keys");
    await Deno.writeTextFile(join(app, "settings.json.bak"), "backup");
    await Deno.writeTextFile(join(root, "x"), "outside");
    const profiles = await ProfileSet.load({ log: () => {} });
    const policies = new FolderPolicies(profiles, { home: root, appHome: app, spaceFolders: [], cockpit: null });
    const roots = await ReadRoots.resolve(app, [{ path: app, kind: "dir" }]);
    const ctx = policyContext({
      roots,
      paths: { home: root, appHome: app, state: root, run: root, repo: root },
      loadedFolders: new Set(["worktree", "spaces"]),
      cockpit: null,
      env: { PATH: "/bin" },
      log: () => {},
    }, policies);
    assert(ctx.profileFor);
    const worktree = await ctx.profileFor("worktree");
    const spaces = await ctx.profileFor("spaces");
    assertEquals(await policyReadTextFile(worktree.roots, join(app, "settings.json")), null);
    await Deno.writeTextFile(join(app, "settings.json"), "settings");
    assertEquals(await policyReadTextFile(worktree.roots, join(app, "settings.json")), "settings");
    await assertRejects(() => policyReadTextFile(worktree.roots, join(app, "settings.json.bak")), PolicyRefusal);
    await assertRejects(() => policyReadTextFile(worktree.roots, join(app, "keys.json")), PolicyRefusal);
    await assertRejects(() => policyReadTextFile(worktree.roots, `${app}/../x`), PolicyRefusal);
    await assertRejects(() => policyReadTextFile(spaces.roots, join(app, "settings.json")), PolicyRefusal);
    await Deno.remove(join(app, "settings.json"));
    const existingLinkRepo = join(root, "existing-link");
    await Deno.mkdir(existingLinkRepo);
    await (await prepareLink(existingLinkRepo, join(app, "settings.json"), join(root, "x")))();
    await assertRejects(() => policyReadTextFile(worktree.roots, join(app, "settings.json")), PolicyRefusal);
    await Deno.remove(join(app, "settings.json"));
    const dangling = join(root, "not-yet-created");
    const danglingLinkRepo = join(root, "dangling-link");
    await Deno.mkdir(danglingLinkRepo);
    await (await prepareLink(danglingLinkRepo, join(app, "settings.json"), dangling))();
    assertEquals(await policyReadTextFile(worktree.roots, join(app, "settings.json")), null);
    await Deno.writeTextFile(dangling, "outside");
    await assertRejects(() => policyReadTextFile(worktree.roots, join(app, "settings.json")), PolicyRefusal);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("file read roots refuse a retargeted parent symlink even when the target file is missing", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "file-root-retarget-" }));
  try {
    const app = join(root, "app");
    const old = join(app, "old");
    const outside = join(root, "outside");
    const alias = join(app, "alias");
    const oldLinkRepo = join(root, "old-link");
    const outsideLinkRepo = join(root, "outside-link");
    for (const dir of [old, outside, oldLinkRepo, outsideLinkRepo]) await Deno.mkdir(dir, { recursive: true });
    await Deno.writeTextFile(join(old, "settings.json"), "old");
    const oldLink = await prepareLink(oldLinkRepo, alias, old);
    const outsideLink = await prepareLink(outsideLinkRepo, alias, outside);
    await oldLink();
    const path = join(alias, "settings.json");
    const roots = await ReadRoots.resolve(app, [{ path, kind: "file" }]);
    assertEquals(await policyReadTextFile(roots, path), "old");
    await Deno.remove(alias);
    await outsideLink();
    await assertRejects(() => policyReadTextFile(roots, path), PolicyRefusal);
    await Deno.writeTextFile(join(outside, "settings.json"), "outside");
    await assertRejects(() => policyReadTextFile(roots, path), PolicyRefusal);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
