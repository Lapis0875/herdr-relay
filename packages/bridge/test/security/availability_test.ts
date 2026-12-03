import { assert, assertEquals } from "@std/assert";
import { delay } from "@std/async";
import { join, resolve } from "@std/path";
import { type HostExit, HostSupervisor } from "../../src/hosts/supervisor.ts";
import { fixtureState } from "../fixtures/state.ts";

for (
  const [row, attack] of [
    ["S27 self-kill", "self-kill"],
    ["S27 Deno.exit", "exit"],
    ["S28 watchdog", "hog"],
    ["S29 heap exhaustion", "oom"],
  ] as const
) {
  Deno.test({
    name: `${row}: supervisor restarts hostile folder and leaves another host running`,
    ignore: Deno.build.os !== "darwin",
    async fn() {
      await Deno.mkdir(".tmp", { recursive: true });
      const dir = await Deno.makeTempDir({ dir: resolve(".tmp"), prefix: "availability-" });
      const app = join(dir, "app");
      const run = join(dir, "run");
      for (const folder of ["evil", "safe"]) {
        const mod = join(app, "mods", folder);
        await Deno.mkdir(mod, { recursive: true });
        await Deno.copyFile("fixtures/probe-mods/evil/main.js", join(mod, "main.js"));
      }
      await Deno.mkdir(run);
      const state = fixtureState("fixtures/generic-home", dir, "main");
      const exits: HostExit[] = [];
      let hogStarted = 0;
      let hogExited = 0;
      let safeRenders = 0;
      const supervisor = await HostSupervisor.create({
        appHome: app,
        modhost: "packages/modhost",
        run,
        stateDir: run,
        stateFor: (folder) => ({ ...state, folder }),
        limits: { backoffMs: [0] },
        log: (line) => {
          if (line.includes("HOG_STARTED") && hogStarted === 0) hogStarted = Date.now();
        },
        handlers: {
          tree: (host) => {
            if (host.folder === "safe") safeRenders++;
          },
          exited: (host, exit) => {
            if (host.folder === "evil") {
              exits.push(exit);
              if (hogExited === 0) hogExited = Date.now();
            }
          },
        },
      });
      try {
        supervisor.create("safe:probe", { attack: "S24" });
        const healthyDeadline = Date.now() + 10000;
        while (safeRenders === 0 && Date.now() < healthyDeadline) await delay(25);
        assert(safeRenders > 0, "control host did not render");
        const healthyPid = supervisor.info("safe")?.pid;
        assert(healthyPid !== null && healthyPid !== undefined);
        supervisor.create("evil:probe", { attack, ctlPort: supervisor.port });
        const startDeadline = Date.now() + 10000;
        while ((supervisor.info("evil")?.generation ?? 0) < 1 && Date.now() < startDeadline) await delay(10);
        assert((supervisor.info("evil")?.generation ?? 0) >= 1, `${row}: no host started`);
        if (attack === "hog") {
          while (hogStarted === 0 && Date.now() < startDeadline) await delay(5);
          assert(hogStarted !== 0, "hog did not enter its busy loop");
          const before = safeRenders;
          assert(supervisor.render("safe:probe"), "control host cannot accept a render");
          const renderDeadline = Date.now() + 1000;
          while (safeRenders === before && Date.now() < renderDeadline) await delay(5);
          assert(safeRenders > before, "control host did not render while the other host was busy");
        }
        const deadline = (attack === "hog" ? hogStarted : Date.now()) +
          (attack === "hog" ? 7000 : attack === "oom" ? 30000 : 10000);
        while (exits.length === 0 && Date.now() < deadline) await delay(5);
        assert(exits.length > 0, `${row}: host was not killed/exited within its deadline`);
        if (attack === "hog") {
          assert(hogExited - hogStarted <= 7000, `hog exit took ${hogExited - hogStarted} ms`);
          assertEquals(exits[0].reason, "no pong for 6 s");
        }
        const restartDeadline = Date.now() + 5000;
        while ((supervisor.info("evil")?.generation ?? 0) < 2 && Date.now() < restartDeadline) await delay(10);
        assert((supervisor.info("evil")?.generation ?? 0) >= 2, `${row}: no restart by deadline`);
        if (attack === "exit") assertEquals(exits[0].code, 7);
        if (attack === "oom") assertEquals(exits[0].code, 133);
        assertEquals(supervisor.info("safe")?.pid, healthyPid);
        assertEquals(supervisor.info("safe")?.status.state, "running");
      } finally {
        await supervisor.stop();
        await Deno.remove(dir, { recursive: true });
      }
    },
  });
}

// Nothing binds a control connection to the pid its first line claims, so that pid must not pick the host that
// pays for the failed connection.
Deno.test({
  name: "S18 failed hellos that claim another host's pid leave that host running",
  ignore: Deno.build.os !== "darwin",
  async fn() {
    await Deno.mkdir(".tmp", { recursive: true });
    const dir = await Deno.makeTempDir({ dir: resolve(".tmp"), prefix: "availability-" });
    const app = join(dir, "app");
    const run = join(dir, "run");
    for (const folder of ["evil", "safe"]) {
      const mod = join(app, "mods", folder);
      await Deno.mkdir(mod, { recursive: true });
      await Deno.copyFile("fixtures/probe-mods/evil/main.js", join(mod, "main.js"));
    }
    await Deno.mkdir(run);
    const state = fixtureState("fixtures/generic-home", dir, "main");
    const safeExits: string[] = [];
    const evilExits: string[] = [];
    let safeRenders = 0;
    const evilTrees = new Map<string, string>();
    const supervisor = await HostSupervisor.create({
      appHome: app,
      modhost: "packages/modhost",
      run,
      stateDir: run,
      stateFor: (folder) => ({ ...state, folder }),
      limits: { backoffMs: [0] },
      log: () => {},
      handlers: {
        tree: (host, msg) => {
          if (host.folder === "safe") safeRenders++;
          else evilTrees.set(msg.copy, JSON.stringify(msg.tree));
        },
        exited: (host, exit) => {
          if (host.folder === "safe") safeExits.push(exit.reason);
          else evilExits.push(exit.reason);
        },
      },
    });
    try {
      supervisor.create("safe:probe", { attack: "S24" });
      const healthyDeadline = Date.now() + 10000;
      while (safeRenders === 0 && Date.now() < healthyDeadline) await delay(25);
      assert(safeRenders > 0, "control host did not render");
      const healthyPid = supervisor.info("safe")?.pid;
      assert(healthyPid !== null && healthyPid !== undefined);
      supervisor.create("evil:probe", {
        attack: "flood",
        ctlPort: supervisor.port,
        hello: { t: "hello", token: "x", folder: "safe", pid: healthyPid },
      });
      const floodDeadline = Date.now() + 15000;
      while (!evilTrees.get("evil:probe")?.includes("allowed") && Date.now() < floodDeadline) await delay(25);
      assert(
        evilTrees.get("evil:probe")?.includes("allowed"),
        `the probe did not finish its 30 connections: ${evilTrees.get("evil:probe")}`,
      );
      // A kill is sent at once but its exit is reported later.
      const settled = Date.now() + 1500;
      while (safeExits.length === 0 && Date.now() < settled) await delay(25);
      assertEquals(
        { exits: safeExits, pid: supervisor.info("safe")?.pid, state: supervisor.info("safe")?.status.state },
        { exits: [], pid: healthyPid, state: "running" },
      );
      supervisor.create("evil:default", { attack: "flood", ctlPort: supervisor.port });
      const defaultDeadline = Date.now() + 15000;
      while (!evilTrees.get("evil:default")?.includes("allowed") && Date.now() < defaultDeadline) await delay(25);
      assert(
        evilTrees.get("evil:default")?.includes("allowed"),
        `the default flood did not finish: ${evilTrees.get("evil:default")}`,
      );
      const defaultSettled = Date.now() + 1500;
      while (evilExits.length === 0 && safeExits.length === 0 && Date.now() < defaultSettled) await delay(25);
      assertEquals(
        {
          exits: evilExits,
          generation: supervisor.info("evil")?.generation,
          state: supervisor.info("evil")?.status.state,
        },
        { exits: [], generation: 1, state: "running" },
      );
      assertEquals(
        { exits: safeExits, pid: supervisor.info("safe")?.pid, state: supervisor.info("safe")?.status.state },
        { exits: [], pid: healthyPid, state: "running" },
      );
    } finally {
      await supervisor.stop();
      await Deno.remove(dir, { recursive: true });
    }
  },
});

Deno.test({
  name: "S18 a host's spent token replayed to the limit restarts that host only",
  ignore: Deno.build.os !== "darwin",
  async fn() {
    await Deno.mkdir(".tmp", { recursive: true });
    const dir = await Deno.makeTempDir({ dir: resolve(".tmp"), prefix: "availability-" });
    const app = join(dir, "app");
    const run = join(dir, "run");
    for (const folder of ["safe", "evil"]) {
      const mod = join(app, "mods", folder);
      await Deno.mkdir(mod, { recursive: true });
      await Deno.copyFile("fixtures/probe-mods/evil/main.js", join(mod, "main.js"));
    }
    await Deno.mkdir(run);
    const state = fixtureState("fixtures/generic-home", dir, "main");
    const tokens: string[] = [];
    const safeExits: HostExit[] = [];
    const evilExits: HostExit[] = [];
    let safeRenders = 0;
    let evilRenders = 0;
    const supervisor = await HostSupervisor.create({
      appHome: app,
      modhost: "packages/modhost",
      run,
      stateDir: run,
      stateFor: (folder) => ({ ...state, folder }),
      mintToken: () => {
        const token = `known-token-${tokens.length + 1}`;
        tokens.push(token);
        return token;
      },
      limits: { backoffMs: [0], rejectsPerMinute: 3 },
      log: () => {},
      handlers: {
        tree: (host) => {
          if (host.folder === "safe") safeRenders++;
          if (host.folder === "evil") evilRenders++;
        },
        exited: (host, exit) => {
          if (host.folder === "safe") safeExits.push(exit);
          if (host.folder === "evil") evilExits.push(exit);
        },
      },
    });
    try {
      supervisor.create("safe:probe", { attack: "S24" });
      const safeDeadline = Date.now() + 10000;
      while (safeRenders === 0 && Date.now() < safeDeadline) await delay(25);
      assert(safeRenders > 0, "safe host did not render");
      const safePid = supervisor.info("safe")?.pid;
      assert(safePid !== null && safePid !== undefined);
      assertEquals(tokens[0], "known-token-1");

      supervisor.create("evil:probe", { attack: "S24" });
      const evilDeadline = Date.now() + 10000;
      while (evilRenders === 0 && Date.now() < evilDeadline) await delay(25);
      assert(evilRenders > 0, "neighbour host did not render");
      const evilPid = supervisor.info("evil")?.pid;
      assert(evilPid !== null && evilPid !== undefined);

      const replay = async () => {
        const conn = await Deno.connect({ hostname: "127.0.0.1", port: supervisor.port });
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          conn.close();
        }, 5000);
        try {
          const bytes = new TextEncoder().encode(
            JSON.stringify({ t: "hello", token: tokens[0], folder: "safe", pid: safePid }) + "\n",
          );
          for (let offset = 0; offset < bytes.length;) offset += await conn.write(bytes.subarray(offset));
          const buffer = new Uint8Array(256);
          while (await conn.read(buffer) !== null) { /* wait for the rejected connection to close */ }
        } finally {
          clearTimeout(timer);
          if (!timedOut) conn.close();
        }
      };

      await replay();
      await replay();
      const settled = Date.now() + 300;
      while (safeExits.length === 0 && Date.now() < settled) await delay(25);
      assertEquals(
        { exits: safeExits.length, pid: supervisor.info("safe")?.pid, state: supervisor.info("safe")?.status.state },
        { exits: 0, pid: safePid, state: "running" },
      );

      await replay();
      const exitDeadline = Date.now() + 10000;
      while (safeExits.length === 0 && Date.now() < exitDeadline) await delay(25);
      assertEquals(safeExits.map((exit) => exit.reason), ["3 failed control connections within a minute"]);
      const restartDeadline = Date.now() + 10000;
      while (
        (supervisor.info("safe")?.generation !== 2 || supervisor.info("safe")?.status.state !== "running") &&
        Date.now() < restartDeadline
      ) await delay(25);
      const restarted = supervisor.info("safe");
      assertEquals(restarted?.generation, 2);
      assertEquals(restarted?.status.state, "running");
      assert(restarted?.pid !== null && restarted?.pid !== undefined && restarted.pid !== safePid);
      assertEquals(safeExits.length, 1);
      assertEquals(
        { exits: evilExits.length, pid: supervisor.info("evil")?.pid, state: supervisor.info("evil")?.status.state },
        { exits: 0, pid: evilPid, state: "running" },
      );
    } finally {
      await supervisor.stop();
      await Deno.remove(dir, { recursive: true });
    }
  },
});
