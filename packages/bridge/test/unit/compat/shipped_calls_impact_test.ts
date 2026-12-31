import { assert, assertEquals } from "@std/assert";
import { basename, join } from "@std/path";
import type { PolicyLogRecord } from "@herdr-relay/protocol";
import { IMPACT_RULES, ImpactTracker, shippedProfiles } from "../../../src/compat/impact.ts";
import {
  decideExec,
  type ExecRequest,
  FolderPolicies,
  policyContext,
  policyExec,
  ProfileSet,
  ReadRoots,
  REVIEWED_REFUSED_SH,
  reviewedRefusal,
} from "../../../src/policy/mod.ts";
import { classifyCommand } from "../../../src/session/commands.ts";
import { type Platform, resolvePlatform } from "../../../src/platform.ts";

const DARWIN = resolvePlatform({ os: "darwin", env: () => undefined, isFile: () => false, mayRun: () => false });
const LINUX = resolvePlatform({ os: "linux", env: () => undefined, isFile: () => false, mayRun: () => false });

async function shippedFolders(): Promise<string[]> {
  const out: string[] = [];
  for await (const entry of Deno.readDir("fixtures/generic-home/mods")) {
    if (entry.isDirectory) out.push(entry.name);
  }
  return out.sort();
}

async function walkJs(dir: string): Promise<string[]> {
  const out: string[] = [];
  for await (const entry of Deno.readDir(dir)) {
    const path = join(dir, entry.name);
    if (entry.isDirectory) out.push(...(await walkJs(path)));
    else if (entry.isFile && entry.name.endsWith(".js")) out.push(path);
  }
  return out.sort();
}

/** Splits the top-level arguments of a JS call starting right after its `(`. */
function splitCallArgs(src: string, start: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let argStart = start;
  let i = start;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      i++;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === "\\") i += 2;
        else i++;
      }
      i++;
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      i += 2;
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      depth++;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      if (depth === 0 && ch === ")") {
        const piece = src.slice(argStart, i).trim();
        if (piece.length > 0 || args.length > 0) args.push(piece);
        break;
      }
      depth--;
    } else if (ch === "," && depth === 0) {
      args.push(src.slice(argStart, i).trim());
      argStart = i + 1;
    }
    i++;
  }
  return args;
}

async function world(platform: Platform) {
  await Deno.mkdir(".tmp", { recursive: true });
  const dir = await Deno.makeTempDir({ dir: ".tmp", prefix: "shipped-calls-impact-" });
  const root = await Deno.realPath(dir);
  const project = join(root, "fixture-home", "project");
  const app = join(root, "app");
  await Deno.mkdir(join(project, ".git"), { recursive: true });
  await Deno.mkdir(app);
  const roots = await ReadRoots.resolve(app, [{ path: project, kind: "dir" }]);
  const profiles = await ProfileSet.load({ log: () => {} });
  const policies = new FolderPolicies(profiles, { home: root, appHome: app, spaceFolders: [project], cockpit: null });
  const tracker = new ImpactTracker({ shipped: shippedProfiles(profiles), onChange: () => {} });
  const records: PolicyLogRecord[] = [];
  const ctx = policyContext({
    roots,
    paths: { home: root, appHome: app, state: root, run: root, repo: root },
    loadedFolders: new Set(await shippedFolders()),
    cockpit: null,
    env: { PATH: "/bin" },
    log: (r) => {
      records.push(r);
      tracker.policy(r);
    },
    platform,
  }, policies);
  return {
    root,
    project,
    ctx,
    tracker,
    records,
    dispose: () => Deno.remove(dir, { recursive: true }),
  };
}

Deno.test("Herdr's shipped mods' recorded calls raise no banner entry through the real policy", async () => {
  const w = await world(DARWIN);
  try {
    const prefix = ".tmp/fixture-home";
    const remap = (s: string) => s.startsWith(prefix) ? join(w.root, "fixture-home") + s.slice(prefix.length) : s;
    const files = [
      "fixtures/trees/generic/main/calls.json",
      "fixtures/trees/generic/terminals/calls.json",
      "fixtures/trees/generic/win98/calls.json",
    ];
    for (const file of files) {
      const byFolder = JSON.parse(await Deno.readTextFile(file)) as Record<string, string[]>;
      for (const [folder, calls] of Object.entries(byFolder)) {
        for (const raw of calls) {
          const parsed = JSON.parse(raw) as unknown[];
          let req: ExecRequest;
          if (parsed[0] === "exec") {
            const command = String(parsed[1]);
            const argv = (parsed[2] as string[]).map(remap);
            const rawOpts = (parsed[3] ?? {}) as { cwd?: string | null; on?: string | null };
            const options: ExecRequest["options"] = {};
            if (typeof rawOpts.cwd === "string") options.cwd = remap(rawOpts.cwd);
            else if (rawOpts.cwd === null) options.cwd = null;
            if (rawOpts.on !== undefined) options.on = rawOpts.on;
            req = { folder, method: "exec", command, argv, options, scope: "read", session: null };
          } else if (parsed[0] === "hc") {
            const argv = (parsed[1] as string[]).map(remap);
            req = { folder, method: "hc", command: "hc", argv, scope: "read", session: null };
          } else {
            throw new Error(`unexpected call kind ${String(parsed[0])} in ${file}`);
          }
          const plan = await decideExec(w.ctx, req);
          if (plan.kind === "refuse") await policyExec(w.ctx, req);
        }
      }
    }
    assertEquals(w.tracker.list(), []);
    const impactRules = new Set<string>(IMPACT_RULES);
    const impacted = w.records.filter((r) => r.decision === "refuse" && impactRules.has(r.rule));
    const sorted = impacted
      .map((r) => ({ folder: r.folder, rule: r.rule, literal: r.literal }))
      .sort((a, b) => ((a.literal ?? "") < (b.literal ?? "") ? -1 : (a.literal ?? "") > (b.literal ?? "") ? 1 : 0));
    assertEquals(sorted, [
      {
        folder: "win98",
        rule: "E16",
        literal: "690a972751e65352abe68724883b26fc5b11acc81984d17f9cdc57c1acc36cab",
      },
      {
        folder: "win98",
        rule: "E16",
        literal: "df99eb5afbc43eea2f0ea19ff52e9543be005ed0beb4b9935ad750e789c05c24",
      },
    ]);
    for (const r of impacted) {
      assert(reviewedRefusal(r.folder, r.literal));
      assertEquals(r.decision, "refuse");
      assertEquals(r.reason, "sh is not on the exec allowlist");
    }
  } finally {
    await w.dispose();
  }
});

Deno.test("interaction-time shipped calls are refused under rules that raise no banner entry", async () => {
  const worktreeLiteral = Object.entries(REVIEWED_REFUSED_SH).find(([, v]) => v.folder === "worktree")?.[0];
  assert(worktreeLiteral !== undefined);
  const cases: {
    label: string;
    req: ExecRequest;
    darwin: string;
    linux: string;
    literal?: string;
  }[] = [
    {
      label: "worktree main.js:159",
      req: {
        folder: "worktree",
        method: "exec",
        command: "sh",
        argv: ["-c", 'printf %s "$HOME"'],
        options: { on: "remote" },
        scope: "read",
        session: null,
      },
      darwin: "E16",
      linux: "E16",
      literal: worktreeLiteral,
    },
    {
      label: "worktree main.js:160",
      req: {
        folder: "worktree",
        method: "exec",
        command: "powershell.exe",
        argv: ["-NoProfile", "-Command", "[Console]::Write($HOME)"],
        options: { on: "remote" },
        scope: "read",
        session: null,
      },
      darwin: "E12",
      linux: "E12",
    },
    {
      label: "files main.js:67",
      req: {
        folder: "files",
        method: "exec",
        command: "powershell",
        argv: ["-NoProfile", "-Command", "Get-ChildItem"],
        options: { on: "remote" },
        scope: "read",
        session: null,
      },
      darwin: "E12",
      linux: "E12",
    },
    {
      label: "win98 kit.js:398 (not macOS)",
      req: {
        folder: "win98",
        method: "exec",
        command: "xdg-open",
        argv: ["https://example.com/"],
        scope: "read",
        session: null,
      },
      darwin: "E12",
      linux: "E11",
    },
    {
      label: "win98 kit.js:398 (macOS)",
      req: {
        folder: "win98",
        method: "exec",
        command: "open",
        argv: ["https://example.com/"],
        scope: "read",
        session: null,
      },
      darwin: "E11",
      linux: "E12",
    },
    {
      label: "machine-add main.js:216",
      req: {
        folder: "machine-add",
        method: "exec",
        command: "open",
        argv: ["x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"],
        options: { on: "mac" },
        scope: "read",
        session: null,
      },
      darwin: "E11",
      linux: "E12",
    },
  ];
  for (const platform of [DARWIN, LINUX]) {
    const w = await world(platform);
    try {
      for (const c of cases) {
        await policyExec(w.ctx, c.req);
        const rec = w.records.at(-1)!;
        const expected = platform.os === "darwin" ? c.darwin : c.linux;
        assertEquals(rec.rule, expected, `${platform.os} ${c.label}`);
        assert(rec.decision !== "allow", `${platform.os} ${c.label}`);
        if (c.literal !== undefined) assertEquals(rec.literal, c.literal, `${platform.os} ${c.label}`);
      }
      assertEquals(w.tracker.list(), [], platform.os);
    } finally {
      await w.dispose();
    }
  }
});

Deno.test("every literal run() name in Herdr's shipped mods is a classified command", async () => {
  const folders = await shippedFolders();
  const files = await walkJs("fixtures/generic-home/mods");
  const found: { name: string; file: string }[] = [];
  for (const file of files) {
    const src = await Deno.readTextFile(file);
    for (const m of src.matchAll(/(?<![\w.$])run\(/g)) {
      const firstArg = splitCallArgs(src, m.index + m[0].length)[0] ?? "";
      for (const s of firstArg.matchAll(/"([^"]*)"|'([^']*)'/g)) {
        found.push({ name: s[1] ?? s[2], file });
      }
    }
    for (const m of src.matchAll(/\brun:\s*\[\s*"([^"]*)"/g)) {
      found.push({ name: m[1], file });
    }
    for (const m of src.matchAll(/\b(?:command|action): \{ name: "([^"]*)"/g)) {
      found.push({ name: m[1], file });
    }
  }
  assert(found.length >= 30, `expected at least 30 run() names, found ${found.length}`);
  for (const { name, file } of found) {
    assert(classifyCommand(name, folders).class !== "unknown", `${file}: unclassified run() command "${name}"`);
  }
});

Deno.test("the mod host sends only the RPC methods the bridge handles", async () => {
  const files = await walkJs("packages/modhost/src");
  const rpcMethods = new Set<string>();
  const rpcAsMethods = new Set<string>();
  const rpcAsNonLiterals: string[] = [];
  const doubleQuoted = /^"([^"]*)"$/;
  for (const file of files) {
    const src = await Deno.readTextFile(file);
    for (const m of src.matchAll(/(?<![\w.$])(rpc|cancelableRpc)\(/g)) {
      if (src.slice(0, m.index).endsWith("function ")) continue;
      const first = splitCallArgs(src, m.index + m[0].length)[0] ?? "";
      const lit = doubleQuoted.exec(first);
      assert(lit !== null, `${file}: ${m[1]}() first arg is not a double-quoted literal: ${first}`);
      rpcMethods.add(lit[1]);
    }
    for (const m of src.matchAll(/(?<![\w.$])rpcAs\(/g)) {
      if (src.slice(0, m.index).endsWith("function ")) continue;
      const third = splitCallArgs(src, m.index + m[0].length)[2] ?? "";
      const lit = doubleQuoted.exec(third);
      if (lit !== null) rpcAsMethods.add(lit[1]);
      else rpcAsNonLiterals.push(`${basename(file)}:${third}`);
    }
  }
  assertEquals([...rpcMethods].sort(), [
    "exec",
    "fs.exists",
    "fs.readFile",
    "fs.readdir",
    "hc",
    "knownAgents",
    "net.connect",
    "net.read",
    "net.write",
    "readTextFile",
    "watchFolder",
    "writeTextFile",
  ]);
  assertEquals([...rpcAsMethods].sort(), ["storage.set"]);
  assertEquals(rpcAsNonLiterals.sort(), ["runtime.js:method"]);
});
