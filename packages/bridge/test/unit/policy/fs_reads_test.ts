import { assertEquals, assertRejects } from "@std/assert";
import { dirname, join } from "@std/path";
import {
  decideExec,
  FolderPolicies,
  FS_READ_MAX_BYTES,
  FS_READDIR_MAX_ENTRIES,
  listDirectory,
  policyContext,
  policyExists,
  policyReadDir,
  policyReadFile,
  PolicyRefusal,
  ProfileSet,
  ReadRoots,
  runPlan,
} from "../../../src/policy/mod.ts";
import { prepareLink } from "../../security/git_link.ts";

// `fs/promises` reads and lazuli's folder listing: what a mod may see of the disk through them.

async function link(target: string, path: string): Promise<void> {
  const work = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "fs-reads-link-" }));
  try {
    await (await prepareLink(work, path, target))();
  } finally {
    await Deno.remove(work, { recursive: true });
  }
}

/** A scratch home with a `space` a mod may read, `other` it may not, and `space/keys` on the deny list. */
async function world(run: (w: { home: string; space: string; other: string; roots: ReadRoots }) => Promise<void>) {
  await Deno.mkdir(".tmp", { recursive: true });
  const home = await Deno.realPath(await Deno.makeTempDir({ dir: ".tmp", prefix: "fs-reads-" }));
  const [space, other] = [join(home, "space"), join(home, "other")];
  try {
    for (const dir of [space, other, join(space, "keys")]) await Deno.mkdir(join(dir, ".git"), { recursive: true });
    await Deno.writeTextFile(join(other, "secret"), "secret");
    await Deno.writeTextFile(join(space, "keys", "id"), "secret");
    await link(other, join(space, "out"));
    await link(join(space, "keys"), join(space, "to-keys"));
    const denied = { current: () => Promise.resolve([join(space, "keys")]) };
    await run({ home, space, other, roots: await ReadRoots.resolve(home, [{ path: space, kind: "dir" }], denied) });
  } finally {
    await Deno.remove(home, { recursive: true });
  }
}

Deno.test("fs reads answer inside the roots and refuse everything else, links and the deny list included", () =>
  world(async ({ space, other, roots }) => {
    const bytes = new Uint8Array([0, 0xff, 10]);
    await Deno.writeFile(join(space, "bytes"), bytes);
    await Deno.writeFile(join(space, "empty"), new Uint8Array());
    assertEquals(await policyReadFile(roots, join(space, "bytes")), bytes);
    assertEquals(await policyReadFile(roots, join(space, "empty")), new Uint8Array());
    assertEquals(await policyReadDir(roots, space), [
      { name: ".git", dir: true },
      { name: "bytes", dir: false },
      { name: "empty", dir: false },
      { name: "keys", dir: true },
      { name: "out", dir: false },
      { name: "to-keys", dir: false },
    ]);
    assertEquals(await policyExists(roots, join(space, "bytes")), true);
    assertEquals(await policyExists(roots, join(space, "none")), false);
    for (const read of [policyReadFile, policyReadDir, policyExists]) {
      const closed = [
        other,
        join(other, "secret"),
        join(other, "none"),
        join(space, "../other/secret"),
        join(space, "out/secret"),
        join(space, "out/none"),
        join(space, "keys/id"),
        join(space, "to-keys/id"),
        "",
        "\0",
      ];
      for (const path of closed) await assertRejects(() => read(roots, path), PolicyRefusal);
    }
    await assertRejects(() => policyReadFile(roots, join(space, "none")), Error, "no such file or directory");
    await assertRejects(() => policyReadDir(roots, join(space, "none")), Error, "no such file or directory");
    await assertRejects(() => policyReadFile(roots, space), PolicyRefusal, "is not a file");
    await assertRejects(() => policyReadDir(roots, join(space, "bytes")), PolicyRefusal, "is not a folder");
  }));

Deno.test("a profile's except closes a path by name and through a link, whatever the roots", () =>
  world(async ({ home, space }) => {
    await Deno.mkdir(join(space, "closed"));
    await Deno.writeTextFile(join(space, "closed", "file"), "closed");
    await Deno.writeTextFile(join(space, "open"), "open");
    for (const dir of ["named", "g-one"]) {
      await Deno.mkdir(join(space, dir));
      await Deno.writeTextFile(join(space, dir, "file"), "closed");
    }
    await link(join(space, "closed"), join(space, "to-closed"));
    const profile = {
      id: "p",
      folders: ["p"],
      reads: { except: ["space/closed/**", "space/later/**", "space/named", "space/g-*"] },
    };
    const set = new ProfileSet([{ profile, source: "user", file: "p.json" }], () => {});
    const input = { home, appHome: home, spaceFolders: [space], cockpit: null };
    const { roots } = await new FolderPolicies(set, input).policyFor("p");
    assertEquals(await policyReadFile(roots, join(space, "open")), new TextEncoder().encode("open"));
    await assertRejects(() => policyExists(roots, join(space, "later")), PolicyRefusal, "closed by");
    await Deno.mkdir(join(space, "later"));
    for (
      const path of [
        "closed",
        "closed/file",
        "closed/none",
        "to-closed/file",
        "later",
        "later/none",
        "named",
        "named/file",
        "g-one",
        "g-one/file",
      ]
    ) {
      for (const read of [policyReadFile, policyReadDir, policyExists]) {
        await assertRejects(() => read(roots, join(space, path)), PolicyRefusal, "closed by this mod's profile");
      }
    }
    // A closed folder that becomes a link closes what it leads to, and a folder watch does not tell of it.
    await Deno.remove(join(space, "later"));
    await Deno.mkdir(join(space, "moved"));
    assertEquals(await policyExists(roots, join(space, "moved")), true);
    await link(join(space, "moved"), join(space, "later"));
    await assertRejects(() => policyExists(roots, join(space, "moved")), PolicyRefusal, "closed by");
    const changed = ["open", "closed/file", "closed/gone", "moved/file"].map((p) => join(space, p));
    assertEquals(await roots.withoutDenied(changed), [join(space, "open")]);
  }));

Deno.test("fs reads stop at their size limits", () =>
  world(async ({ space, roots }) => {
    const file = join(space, "large");
    await Deno.writeFile(file, new Uint8Array(FS_READ_MAX_BYTES));
    assertEquals((await policyReadFile(roots, file)).length, FS_READ_MAX_BYTES);
    await Deno.truncate(file, FS_READ_MAX_BYTES + 1);
    await assertRejects(() => policyReadFile(roots, file), PolicyRefusal, "is over 2 MiB");

    const many = join(space, "many");
    await Deno.mkdir(many);
    for (let i = 0; i < FS_READDIR_MAX_ENTRIES; i++) Deno.writeFileSync(join(many, `${i}`), new Uint8Array());
    assertEquals((await policyReadDir(roots, many)).length, FS_READDIR_MAX_ENTRIES);
    await Deno.writeFile(join(many, "more"), new Uint8Array());
    await assertRejects(() => policyReadDir(roots, many), PolicyRefusal, "has over 5000 entries");
  }));

Deno.test("the listing with markers names a folder's markers only where the mod may read", () =>
  world(async ({ home, space, roots }) => {
    await Deno.mkdir(join(space, "app"));
    await Deno.writeTextFile(join(space, "app", "package.json"), "{}");
    await link("nowhere", join(space, "app", "Gemfile"));
    await link(join(space, "app"), join(space, "to-app"));
    await Deno.writeTextFile(join(space, "file"), "");
    const list = async (dir: string, names: string[]) => {
      const { code, stdout } = await listDirectory(dir, { names, roots, home });
      assertEquals(code, 0);
      const fields = stdout.split("\0");
      return Object.fromEntries(fields.flatMap((kind, i) => i % 2 === 0 && kind ? [[fields[i + 1], kind]] : []));
    };
    assertEquals(await list(space, ["Gemfile", "go.mod", "package.json"]), {
      app: "d/Gemfile/package.json",
      file: "f",
      keys: "d",
      out: "d",
      "to-app": "d/Gemfile/package.json",
      "to-keys": "d",
    });
    assertEquals((await list(space, ["package.json", "Gemfile"])).app, "d/package.json/Gemfile");
  }));

Deno.test({
  name: "the listing with markers does not look into folders macOS guards",
  ignore: Deno.build.os !== "darwin",
  fn: () =>
    world(async ({ home }) => {
      for (const dir of ["Documents", "code", "Library/Mail"]) {
        await Deno.mkdir(join(home, dir, ".git"), { recursive: true });
      }
      const roots = await ReadRoots.resolve(home, [{ path: home, kind: "dir" }]);
      const list = async (dir: string) => (await listDirectory(dir, { names: [".git"], roots, home })).stdout;
      assertEquals(await list(home), "d\0Documents\0d\0Library\0d/.git\0code\0d/.git\0other\0d/.git\0space\0");
      assertEquals(await list(join(home, "Library")), "d\0Mail\0");
    }),
});

Deno.test("lazuli may list folders it can read by its own literal, and run nothing", () =>
  world(async ({ home, space, other }) => {
    const literal = await Deno.readTextFile(new URL("./fixtures/lazuli-listing.sh", import.meta.url));
    const policies = new FolderPolicies(await ProfileSet.load({ log: () => {} }), {
      home,
      appHome: home,
      spaceFolders: [space],
      cockpit: null,
    });
    const ctx = policyContext({
      roots: await ReadRoots.resolve(home, []),
      paths: { home, appHome: home, state: home, run: home, repo: dirname(home) },
      loadedFolders: new Set(["lazuli", "files"]),
      cockpit: null,
      env: { PATH: "/bin" },
      log: () => {},
    }, policies);
    const decide = (command: string, argv: string[], folder = "lazuli") =>
      decideExec(ctx, { folder, method: "exec", command, argv, scope: "act", session: "device" });

    const plan = await decide("sh", ["-c", literal, "lazuli-files", space, ".git"]);
    assertEquals(plan.kind, "listing");
    assertEquals((await runPlan(plan)).stdout, "d/.git\0keys\0d\0out\0d/.git\0to-keys\0");
    const { roots } = await policies.policyFor("lazuli");
    const data = join(home, "data/lazuli");
    await Deno.mkdir(join(data, "routines"), { recursive: true });
    assertEquals(await policyExists(roots, join(data, "snap/fleet.json")), false);
    await assertRejects(() => policyReadDir(roots, join(data, "routines")), PolicyRefusal);
    const refused: [string, string[], string?][] = [
      ["sh", ["-c", literal, "lazuli-files", other, ".git"]],
      ["sh", ["-c", literal, "lazuli-files", space, "../../other/secret"]],
      ["sh", ["-c", literal, "lazuli-files", space, ".."]],
      ["sh", ["-c", literal, "lazuli-files", space, ...Array(33).fill("a")]],
      ["sh", ["-c", literal, "files", space]],
      ["sh", ["-c", literal, "lazuli-files"]],
      ["sh", ["-c", `${literal} `, "lazuli-files", space, ".git"]],
      ["sh", ["-c", literal, "lazuli-files", space, ".git"], "files"],
      ["git", ["-C", space, "status"]],
      ["hc", ["ls", "--json"]],
      ["node", [join(home, "mods/lazuli/bin/scan.mjs"), "usage"]],
      ["true", []],
    ];
    for (const [command, argv, folder] of refused) {
      assertEquals((await decide(command, argv, folder)).kind, "refuse", JSON.stringify([command, argv.slice(2)]));
    }
  }));
