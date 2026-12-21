import { assert, assertEquals } from "@std/assert";
import type { PolicyLogRecord } from "@herdr-relay/protocol";
import { impactBanner, ImpactTracker } from "../../../src/compat/impact.ts";
import { LOAD_FAILED } from "../../../src/hosts/mod.ts";
import { classifyExec, REVIEWED_REFUSED_SH } from "../../../src/policy/exec.table.ts";

Deno.test("impact banners reflect blocked commands, shipped loads and refused calls only", () => {
  const tracker = new ImpactTracker({ shipped: (id) => id === "herdr-shipped", onChange: () => {} });
  assertEquals(impactBanner("9.0.0", tracker.list()), undefined);
  tracker.commands(["future.command"]);
  assertEquals(tracker.list().length, 1);
  assert(impactBanner("9.0.0", tracker.list())?.includes("future.command"));
  tracker.commands([]);
  tracker.host({ folder: "files", profile: "herdr-shipped", state: "failed", reason: LOAD_FAILED + "secret" });
  assertEquals(tracker.list(), [{ kind: "mod-load", folder: "files", detail: "files did not load" }]);
  tracker.host({ folder: "files", profile: "herdr-shipped", state: "running" });
  assertEquals(tracker.list(), []);
  const record: PolicyLogRecord = {
    ts: 1,
    folder: "files",
    method: "exec",
    argv: ["git"],
    decision: "refuse",
    rule: "E16",
    session: "s",
    profile: "herdr-shipped",
  };
  tracker.policy({ ...record, profile: "default" });
  tracker.policy({ ...record, rule: "E8" });
  assertEquals(tracker.list(), []);
  for (const rule of ["E16", "run.unknown", "rpc.unknown"] as const) {
    tracker.policy({ ...record, rule });
    assert(tracker.list().some((entry) => entry.detail.includes("git")));
    tracker.host({ folder: "files", profile: "herdr-shipped", state: "starting" });
    assertEquals(tracker.list(), []);
  }
  for (let i = 0; i < 12; i++) tracker.policy({ ...record, argv: [`tool${i}`] });
  assertEquals(tracker.list().length, 8);
  for (const entry of tracker.list()) {
    assert(!entry.detail.includes("/"));
    assert(!entry.detail.includes("/Users/"));
  }
});

Deno.test("impact command details never disclose absolute paths outside the app home", () => {
  const tracker = new ImpactTracker({ shipped: () => true, onChange: () => {} });
  tracker.commands(["/outside/private/secret"]);
  assertEquals(tracker.list().length, 1);
  assert(!tracker.list()[0].detail.includes("/outside/private/secret"));
});

const apiError = (error: string, where = "unknown-api") => ({ t: "error" as const, copy: "files:files", where, error });

Deno.test("a shipped folder's call to an unimplemented API is a blocked call, named only when it is a plain API name", () => {
  let changes = 0;
  const tracker = new ImpactTracker({ shipped: (id) => id === "herdr-shipped", onChange: () => changes++ });
  tracker.hostError("files", "herdr-shipped", apiError("herdr:futureSync"));
  assertEquals(tracker.list(), [{
    kind: "mod-call",
    folder: "files",
    detail: "files uses herdr.futureSync, which herdr-relay does not support yet",
  }]);
  assertEquals(changes, 1);
  // The same key again (a second render, a second copy): one entry, no change.
  tracker.hostError("files", "herdr-shipped", apiError("herdr:futureSync"));
  assertEquals(tracker.list().length, 1);
  assertEquals(changes, 1);
  // A nested name is a property of its export.
  tracker.hostError("files", "herdr-shipped", apiError("websocket:WebSocket.connect"));
  assert(
    tracker.list().some((e) =>
      e.detail === "files uses websocket.WebSocket.connect, which herdr-relay does not support yet"
    ),
  );
  // An unnameable key is counted as "an API", never quoted; two of them are one entry.
  for (
    const key of ["no-colon", "herdr:/etc/passwd", "herdr:a b", "/outside/me/secret:x", "herdr:" + "x".repeat(80), ":x"]
  ) {
    tracker.hostError("other", "herdr-shipped", apiError(key));
  }
  const other = tracker.list().filter((e) => e.folder === "other");
  assertEquals(other, [{
    kind: "mod-call",
    folder: "other",
    detail: "other uses an API, which herdr-relay does not support yet",
  }]);
  for (const entry of tracker.list()) {
    assert(!entry.detail.includes("/etc") && !entry.detail.includes("secret"));
  }
});

Deno.test("unknown-api entries share the per-folder cap with policy entries and clear with the host", () => {
  const tracker = new ImpactTracker({ shipped: () => true, onChange: () => {} });
  for (let i = 0; i < 6; i++) tracker.hostError("files", "herdr-shipped", apiError(`herdr:fn${i}`));
  assertEquals(tracker.list().length, 6);
  const record: PolicyLogRecord = {
    ts: 1,
    folder: "files",
    method: "exec",
    argv: ["tool0"],
    decision: "refuse",
    rule: "E16",
    session: "s",
    profile: "herdr-shipped",
  };
  // Two policy entries fit (6 + 2 = 8); the third and any further unknown-api entry do not.
  tracker.policy(record);
  tracker.policy({ ...record, argv: ["tool1"] });
  tracker.policy({ ...record, argv: ["tool2"] });
  tracker.hostError("files", "herdr-shipped", apiError("herdr:fn99"));
  assertEquals(tracker.list().length, 8);
  assert(!tracker.list().some((e) => e.detail.includes("tool2") || e.detail.includes("fn99")));
  // Another folder has its own 8 (the list is cut at 8 in all, and `files` sorts first).
  tracker.hostError("other", "herdr-shipped", apiError("herdr:fn0"));
  assertEquals(tracker.list().filter((e) => e.folder === "files").length, 8);
  // Running keeps them; restarting or stopping clears that folder's.
  tracker.host({ folder: "files", profile: "herdr-shipped", state: "running" });
  assertEquals(tracker.list().filter((e) => e.folder === "files").length, 8);
  tracker.host({ folder: "files", profile: "herdr-shipped", state: "starting" });
  assertEquals(tracker.list().filter((e) => e.folder === "files"), []);
  for (const state of ["restarting", "stopped"] as const) {
    tracker.hostError("files", "herdr-shipped", apiError("herdr:futureSync"));
    assertEquals(tracker.list().filter((e) => e.folder === "files").length, 1);
    tracker.host({ folder: "files", profile: "herdr-shipped", state });
    assertEquals(tracker.list().filter((e) => e.folder === "files"), [], state);
  }
  assertEquals(tracker.list().filter((e) => e.folder === "other").length, 1);
});

Deno.test("unknown-api from a user's own folder, another error, or a bad folder name raises nothing", () => {
  const tracker = new ImpactTracker({ shipped: (id) => id === "herdr-shipped", onChange: () => {} });
  tracker.hostError("mine", "default", apiError("herdr:futureSync"));
  tracker.hostError("mine", undefined, apiError("herdr:futureSync"));
  tracker.hostError("files", "herdr-shipped", apiError("herdr:futureSync", "render"));
  tracker.hostError("files", "herdr-shipped", apiError("herdr:futureSync", "load"));
  tracker.hostError("../etc", "herdr-shipped", apiError("herdr:futureSync"));
  tracker.hostError("/abs/folder", "herdr-shipped", apiError("herdr:futureSync"));
  assertEquals(tracker.list(), []);
});

Deno.test("a program given as a path is never named, and path programs under one rule are one entry", () => {
  const tracker = new ImpactTracker({ shipped: () => true, onChange: () => {} });
  const record: PolicyLogRecord = {
    ts: 1,
    folder: "files",
    method: "exec",
    argv: ["/outside/private/git"],
    decision: "refuse",
    rule: "E16",
    session: "s",
    profile: "herdr-shipped",
  };
  tracker.policy(record);
  tracker.policy({ ...record, argv: ["/outside/other/tool"] });
  tracker.policy({ ...record, argv: ["./rel/tool", "x"] });
  assertEquals(tracker.list(), [{
    kind: "mod-call",
    folder: "files",
    detail: "files uses exec, which herdr-relay does not allow",
  }]);
  tracker.policy({ ...record, argv: ["git"] });
  assertEquals(tracker.list().length, 2);
});

Deno.test(
  "a reviewed sh -c refusal of a shipped folder raises nothing; a changed literal, another folder or no literal does",
  async () => {
    const hashOf = async (text: string) => {
      const s = await classifyExec("exec", "sh", ["-c", text]);
      assertEquals(s.rule, "E16");
      return s.literal!;
    };
    const reviewed = [
      { folder: "win98", profile: "herdr-shipped", text: 'ps -o etime= -p "$PPID"' },
      {
        folder: "win98",
        profile: "herdr-shipped",
        text: "for c in claude codex pi opencode amp gemini agent copilot grok kimi crush; " +
          'do command -v "$c" >/dev/null 2>&1 && echo "$c"; done',
      },
      {
        folder: "win98",
        profile: "herdr-shipped",
        text: "for c in claude codex pi opencode amp gemini cursor-agent copilot grok kimi crush; " +
          'do command -v "$c" >/dev/null 2>&1 && echo "$c"; done',
      },
      { folder: "worktree", profile: "herdr-shipped-worktree", text: 'printf %s "$HOME"' },
    ] as const;

    const hashed = await Promise.all(reviewed.map(async (r) => ({ ...r, literal: await hashOf(r.text) })));
    assertEquals(new Set(Object.keys(REVIEWED_REFUSED_SH)), new Set(hashed.map((r) => r.literal)));
    for (const r of hashed) {
      assertEquals(REVIEWED_REFUSED_SH[r.literal].folder, r.folder);
    }

    const entries = (records: PolicyLogRecord[]) => {
      const t = new ImpactTracker({
        shipped: (id) => id?.startsWith("herdr-shipped") === true,
        onChange: () => {},
      });
      for (const r of records) t.policy(r);
      return t.list();
    };
    const recordOf = (
      folder: string,
      profile: string,
      text: string,
      literal?: string,
    ): PolicyLogRecord => ({
      ts: 1,
      folder,
      method: "exec",
      argv: ["sh", "-c", text],
      decision: "refuse",
      rule: "E16",
      profile,
      ...(literal === undefined ? {} : { literal }),
    });

    assertEquals(entries(hashed.map((r) => recordOf(r.folder, r.profile, r.text, r.literal))), []);

    const ps = hashed[0];
    const changedText = 'ps -o etime= -p "$PID"';
    assertEquals(entries([recordOf("win98", "herdr-shipped", changedText, await hashOf(changedText))]), [{
      kind: "mod-call",
      folder: "win98",
      detail: "win98 uses exec sh, which herdr-relay does not allow",
    }]);

    assertEquals(entries([recordOf("files", "herdr-shipped", ps.text, ps.literal)]), [{
      kind: "mod-call",
      folder: "files",
      detail: "files uses exec sh, which herdr-relay does not allow",
    }]);

    const worktree = hashed[3];
    assertEquals(entries([recordOf("win98", "herdr-shipped", worktree.text, worktree.literal)]).length, 1);

    assertEquals(entries([recordOf("win98", "herdr-shipped", ps.text)]).length, 1);

    assertEquals(
      entries([{
        ts: 1,
        folder: "win98",
        method: "exec",
        argv: ["python3", "-c", "print(1)"],
        decision: "refuse",
        rule: "E16",
        profile: "herdr-shipped",
      }]),
      [{
        kind: "mod-call",
        folder: "win98",
        detail: "win98 uses exec python3, which herdr-relay does not allow",
      }],
    );

    assertEquals(
      entries([{ ...recordOf("win98", "herdr-shipped", ps.text, ps.literal), rule: "rpc.unknown" }]).length,
      1,
    );
  },
);
