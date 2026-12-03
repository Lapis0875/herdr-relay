import { ProfileSet } from "../../../packages/bridge/src/policy/profiles.ts";

// Synthetic fixture: no files from the real Herdr home or from a private setup.
export const sourceFiles: Record<string, string> = {
  "layouts/workbench.svg": "<svg>source</svg>\n",
  "layouts/.state/workbench.json": '{"active":"source"}\n',
  "mods/workbench/main.js": "source main\n",
  "mods/workbench/components/nested.js": "source nested\n",
  "mods/workbench/.build-stamp.json": '{"version":1}\n',
  "mods/workbench/gpui-kit.d.ts": "excluded declaration\n",
  "mods/workbench/components/jsconfig.json": "excluded config\n",
  "mods/workbench-board/main.js": "cockpit source\n",
  "mods/workbench-board/nested/gpui-kit.d.ts": "excluded declaration\n",
  "mods/workbench-board/jsconfig.json": "excluded config\n",
  "mods/tabs/main.js": "shipped tabs\n",
  "mods/files/main.js": "shipped files\n",
  "mods/changes/main.js": "shipped changes\n",
  "mods/workspace-chrome/main.js": "shipped chrome\n",
  "mods/workbench-other/main.js": "not an included mod\n",
  "themes/dark.json": '{"theme":"dark"}\n',
  "themes/light.json": '{"theme":"light"}\n',
  "themes/not-json.txt": "not a theme\n",
  "themes/nested/not-in-glob.json": "not a direct theme\n",
  "programs.json": '{"programs":["source"]}\n',
  "my-icons/nested/star.svg": "<svg>star</svg>\n",
  "keys.json": JSON.stringify(
    {
      "mod:workbench": { "alt-m": "source-mod" },
      "mod:workbench-board": { "alt-c": "source-cockpit" },
      global: { "alt-a": "source-global" },
      "layout:workbench": { "alt-z": "source-z", "alt-a": "source-a" },
      "layout:other": { "alt-o": "source-other" },
    },
    null,
    2,
  ) + "\n",
  "settings.json": '{"font":"Source","zoom":2}\n',
  "shared.json": "source shared\n",
  "view.json": "source view\n",
  "window.json": "source window\n",
  "seen.json": "source seen\n",
  "cockpit.json": "source cockpit\n",
  "data/cache.json": "source cache\n",
};

export const targetFiles: Record<string, string> = {
  "layouts/workbench.json": '{"layout":"old"}\n',
  "mods/tabs/main.js": "target shipped tabs\n",
  "keys.json": JSON.stringify(
    {
      global: { "alt-a": "target-global" },
      "layout:workbench": { "alt-old": "old" },
      "mod:workbench": { "alt-old": "target-mod" },
      "layout:other": { "alt-o": "target-other" },
      terminal: { "ctrl-c": "target-terminal" },
    },
    null,
    2,
  ) + "\n",
  "settings.json": '{"font":"Target","zoom":1}\n',
  "shared.json": "target shared\n",
  "view.json": "target view\n",
  "window.json": "target window\n",
  "seen.json": "target seen\n",
  "cockpit.json": "target cockpit\n",
  "data/cache.json": "target cache\n",
  "unrelated.txt": "target unrelated\n",
};

export const copiedPaths = [
  "layouts/workbench.json",
  "layouts/workbench.svg",
  "mods/workbench/main.js",
  "mods/workbench/components/nested.js",
  "mods/workbench/.build-stamp.json",
  "mods/workbench-board/main.js",
];

export async function writeTree(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    const destination = `${root}/${path}`;
    await Deno.mkdir(destination.slice(0, destination.lastIndexOf("/")), { recursive: true });
    await Deno.writeTextFile(destination, content);
  }
}

export async function readTree(root: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  async function walk(directory: string, prefix: string): Promise<void> {
    for await (const entry of Deno.readDir(directory)) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory) await walk(`${directory}/${entry.name}`, path);
      else if (entry.isFile) result[path] = await Deno.readTextFile(`${directory}/${entry.name}`);
      else throw new Error(`Unexpected fixture entry: ${path}`);
    }
  }
  try {
    await walk(root, "");
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return result;
}

/**
 * The user profile the fixture's sync reads (`--profiles`): the layout's board mod is synced with the source folder it
 * is generated from. No built-in profile names either folder.
 */
export const userProfile = { id: "workbench", folders: ["workbench", "workbench-board"] };

/** The fixture's `--profiles` folder, its {@link ProfileSet} and what loading it prints on the command line. */
export interface FixtureProfiles {
  dir: string;
  set: ProfileSet;
  /** The `sync-config: profiles: …` lines `main` writes to stderr for `dir`. */
  stderr: string;
}

export async function withFixture(
  fn: (source: string, target: string, profiles: FixtureProfiles) => Promise<void>,
): Promise<void> {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "sync-config-" });
  try {
    const source = `${root}/source`;
    const target = `${root}/target`;
    const dir = `${root}/profiles`;
    await writeTree(source, await readTree("fixtures/generic-home"));
    await writeTree(source, sourceFiles);
    await writeTree(source, {
      "layouts/workbench.json": await Deno.readTextFile("fixtures/layouts/workbench.json"),
    });
    await writeTree(target, targetFiles);
    await Deno.mkdir(dir, { mode: 0o700 });
    await Deno.writeTextFile(`${dir}/workbench.json`, JSON.stringify(userProfile), { mode: 0o600 });
    const lines: string[] = [];
    const set = await ProfileSet.load({ userDir: dir, log: (line) => lines.push(`sync-config: profiles: ${line}`) });
    await fn(source, target, { dir, set, stderr: lines.join("\n") });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}
