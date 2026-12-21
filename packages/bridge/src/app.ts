/**
 * The bridge's session layer (SECURITY.md §1.1, PROTOCOL.md §3): everything behind `/ws` and the extension routes,
 * composed for one bridge run.
 *
 * - `<run>` = `$TMPDIR/herdr-relay/<run-id>/` (0700): the mod hosts' Seatbelt profiles, DENO_DIRs and module surfaces
 *   and the scoped runners' DENO_DIR. The bridge's own file operations use its lexical path (Deno's permission
 *   allowlists do not follow symlinks such as macOS `/var` → `/private/var`); real paths only go into Seatbelt
 *   profiles and host flags. Removed when the layer stops.
 * - One {@link CoreClient} (`hc connect`) shared by the herdr data source, the terminal relay and the push triggers.
 * - The policy profiles (PROFILES.md, {@link ProfileSet}): the built-ins and `<state>/profiles/*.json`, loaded once;
 *   an invalid built-in stops the layer, an invalid user file is logged and ignored. Every mod folder's exec, hc, net
 *   and reads are decided under its profile; its id is in `hello.hosts[].profile` and every policy record. A folder
 *   no profile names gets `herdr-shipped` while it is Herdr's own copy of a shipped mod ({@link ShippedFolders},
 *   verified before every host spawn and again after `installed.json` changes; a folder whose result changed is
 *   restarted).
 * - The mod hosts' module surface ({@link ModSurface}, U3): generated from Herdr's declarations at start, read again
 *   after Herdr's contract files change (every host restarts when it changed) and before a spawn when a declaration
 *   file's size or time changed since the last read (Herdr rewrites a mod's own `gpui-kit.d.ts` when it runs that mod;
 *   its folder watch restarts that host only, which then starts on the new surface).
 * - What is blocked on devices ({@link ImpactTracker}, U5): the unclassified commands `commands()` serves, and the load
 *   failures, refused calls and unimplemented APIs of Herdr's own mods, from the host statuses and errors and the
 *   policy log; a change reaches devices as `compat`.
 * - {@link HerdrSource} feeds the {@link ViewManager}, which owns the device sessions and runs mod copies through the
 *   {@link HostSupervisor} (Seatbelt; unconfined only in `insecure-no-sandbox`). What the view manager does not handle
 *   goes on: `term.open`/`term.close` and binary input to the {@link TerminalRelay}, `visible`/`push.sub`/`push.test`
 *   to the {@link PushService}; a closed socket is dropped from both.
 * - The devices' layout profiles ({@link LayoutProfileStore}, `<state>/layout-profiles/`, D12): loaded once; the
 *   profiles of devices no longer paired are removed at start (when the device list is readable; `local` stays) and
 *   after every device-list sweep of the server (`ViewManager.retainDevices`); pending writes are flushed at stop.
 * - The real paths of the bridge's deny list ({@link denyListTargets}), resolved at start by a child the bridge may
 *   run and again by the policy once a minute old: declared scripts (E1) and every mod read are refused while they
 *   are unknown, and a mod never reads anything under them.
 * - The mirror endpoint ({@link MirrorEndpoint}, `/mirror`): the `herdr-relay-mirror` mod's snapshots feed
 *   {@link HerdrSource.mirror}; every loopback `POST` to it reaches `onContact` (a `--lease` bridge's renewal).
 * - Routes: mod assets (`/assets/…`, under the herdr read roots), the VAPID key (`/push/key`) and the mirror.
 *
 * `stop()` runs in reverse start order: view manager → host supervisor → push and relay → mirror → layout profiles →
 * herdr data → core → `<run>`.
 */

import { dirname, join } from "@std/path";
import { type Auth, LOCAL_DEVICE } from "./auth/mod.ts";
import { ImpactTracker, shippedProfiles } from "./compat/impact.ts";
import type { BridgeConfig } from "./config.ts";
import { CoreClient } from "./core/mod.ts";
import { messageOf } from "./core/errors.ts";
import { HerdrSource } from "./herdr/mod.ts";
import { HostSupervisor, ModSurface } from "./hosts/mod.ts";
import { denyListTargets, fileLog, type PolicyLog, ProfileSet, ShippedFolders } from "./policy/mod.ts";
import { MirrorEndpoint } from "./mirror.ts";
import { PushService, subjectOverride, vapidSubject } from "./push/mod.ts";
import type { Route, SessionConnection, SessionHandler } from "./server/mod.ts";
import { LayoutProfileStore } from "./session/profiles.ts";
import { assetRoute } from "./static.ts";
import { TerminalRelay } from "./terminal/mod.ts";
import { type PathRoot, ViewManager } from "./views/mod.ts";

export interface SessionLayerOptions {
  cfg: BridgeConfig;
  /** Its device list decides which push subscriptions stay; its tailnet name is the VAPID subject (unless overridden). */
  auth: Auth;
  /** Teardown failures. */
  log: (line: string) => void;
  /** Passed to the mirror endpoint: called for every `POST` that passed the loopback-token check. */
  onContact?: () => void;
}

export interface SessionLayer {
  /** The server's `/ws` handler: the view manager (its `revokeDevice`/`retainDevices` serve the device sweep). */
  readonly sessions: ViewManager;
  readonly routes: readonly Route[];
  /** Stops everything in reverse start order and removes `<run>`. Idempotent; never rejects. */
  stop(): Promise<void>;
}

/** Starts the session layer; on failure whatever already started is stopped again and `<run>` is removed. */
export async function startSessionLayer(o: SessionLayerOptions): Promise<SessionLayer> {
  const { cfg, auth, log } = o;
  const teardown: (() => void | Promise<void>)[] = [];
  const unwind = async () => {
    for (const step of teardown.splice(0).reverse()) {
      try {
        await step();
      } catch (e) {
        log(`shutdown: ${messageOf(e)}`);
      }
    }
  };

  try {
    await Deno.mkdir(cfg.runRoot, { recursive: true, mode: 0o700 });
    const run = await Deno.makeTempDir({ dir: cfg.runRoot, prefix: `${Deno.pid}-` });
    teardown.push(() => Deno.remove(run, { recursive: true }));
    await Deno.chmod(run, 0o700);
    // `--allow-read` covers `<repo>/packages`, not the repository root itself.
    const [runReal, home, appHome, packages, modhost] = await Promise.all(
      [run, cfg.home, cfg.appHome, `${cfg.repo}/packages`, cfg.modhost].map((p) => Deno.realPath(p)),
    );
    const repo = dirname(packages);

    const core = new CoreClient();
    teardown.push(() => core.close());
    core.start();

    // Device sockets by session id, for toasts a mod's call raises on the device it came from (E11 `open <url>`).
    const sockets = new Map<string, SessionConnection>();
    const sessionOf = new Map<SessionConnection, string>();
    let supervisor: HostSupervisor | null = null;
    let views: ViewManager | null = null;
    let source: HerdrSource | null = null;

    const profiles = await ProfileSet.load({
      userDir: join(cfg.stateDir, "profiles"),
      log: (line) => log(`profiles: ${line}`),
    });
    const shipped = new ShippedFolders({ appHome: cfg.appHome, log: (line) => log(`profiles: ${line}`) });
    profiles.useShipped(shipped);
    const impact = new ImpactTracker({ shipped: shippedProfiles(profiles), onChange: () => source?.compatChanged() });
    const policyFile = fileLog(cfg.stateDir);
    const policyLog: PolicyLog = (record) => {
      policyFile(record);
      impact.policy(record);
    };

    // The declaration files' stamp at the last read of the surface, and that read.
    let declarations = { stamp: await declarationsStamp(cfg.appHome), read: Promise.resolve(false) };
    const surface = await ModSurface.create({
      appHome: cfg.appHome,
      modhost: cfg.modhost,
      run,
      runReal,
      log: (line) => log(`surface: ${line}`),
    });
    // The surface digest every host was last started or restarted on (null: the static shims). A spawn may move one
    // host to a newer surface first, so a contract change compares with this, not with the read before it.
    let hostsDigest = surface.current()?.digest ?? null;
    /** Reads the declarations again when `always` or when their stamp changed since the last read, and waits. */
    const refreshSurface = async (always: boolean): Promise<void> => {
      const stamp = await declarationsStamp(cfg.appHome);
      if (always || stamp !== declarations.stamp) declarations = { stamp, read: surface.refresh() };
      await declarations.read;
    };
    // A change of Herdr's contract files (one run at a time): another surface restarts every host; otherwise the
    // folders that became, or stopped being, Herdr's own copies restart under their new profile. A failed run is
    // logged; the next change still runs.
    let contract = Promise.resolve();
    const onContract = () => {
      contract = contract.then(async () => {
        await refreshSurface(true);
        const folders = await shipped.refresh();
        const digest = surface.current()?.digest ?? null;
        if (digest !== hostsDigest) {
          hostsDigest = digest;
          supervisor?.restartAll("Herdr's declarations changed");
        } else for (const folder of folders) supervisor?.restart(folder);
      }).catch((e) => log(`following Herdr's contract files: ${messageOf(e)}`));
    };
    // `run` stays lexical: the policy creates the scoped runners' DENO_DIR under it from the bridge.
    const paths = { home, appHome, state: cfg.stateDir, run, repo };
    if ((await denyListTargets(paths).current()) === null) {
      log("credential folders could not be resolved; declared scripts and mod reads are refused until they are");
    }
    const herdr = await HerdrSource.start({
      appHome: cfg.appHome,
      home: cfg.home,
      core,
      paths,
      env: cfg.programEnv,
      policyLog,
      profiles,
      platform: cfg.platform,
      loadedFolders: () =>
        new Set(
          (supervisor?.statuses() ?? []).filter((s) => s.state === "starting" || s.state === "running")
            .map((s) => s.folder),
        ),
      // Declared scripts run under the mod hosts' prepared sandbox; none yet (or `insecure-no-sandbox`): E1 is refused.
      scriptSandbox: () => supervisor?.sandbox ?? null,
      toast: (session, toast) => sockets.get(session)?.send(toast) ?? false,
      impact,
      onContract,
    });
    teardown.push(() => herdr.close());
    source = herdr;

    const layoutProfiles = await LayoutProfileStore.open(cfg.stateDir, (line) => log(`layout profiles: ${line}`));
    teardown.push(() => layoutProfiles.flush());
    if (auth.devices.error === null) layoutProfiles.retain((id) => id === LOCAL_DEVICE.id || auth.devices.has(id));

    const mirror = await MirrorEndpoint.start({
      appHome: cfg.appHome,
      stateDir: cfg.stateDir,
      port: cfg.port,
      sink: herdr,
      log: (line) => log(`mirror: ${line}`),
      onOutdated: (text) => {
        for (const conn of sockets.values()) conn.send({ t: "toast", title: text, level: "warning" });
      },
      onContact: o.onContact,
    });
    teardown.push(() => mirror.close());

    const relay = new TerminalRelay(core);
    teardown.push(() => relay.dispose());
    const subject = subjectOverride((line) => log(`push: ${line}`));
    const push = new PushService({
      stateDir: cfg.stateDir,
      subject: () => vapidSubject(subject, auth.tailnet?.dns ?? null),
      machineName: () => core.session?.hello.core.name || auth.tailnet?.dns.split(".")[0] || "the Mac",
      devicePaired: (id) => id === LOCAL_DEVICE.id || auth.devices.has(id),
    });
    teardown.push(push.watch(core));

    const next: SessionHandler = {
      open(conn) {
        const id = views?.session(conn.id)?.id;
        if (id === undefined) return;
        sessionOf.set(conn, id);
        sockets.set(id, conn);
      },
      message(conn, msg) {
        switch (msg.t) {
          case "term.open":
          case "term.close":
            return relay.message(conn, msg);
          case "visible":
          case "push.sub":
          case "push.test":
            return push.message(conn, msg);
          default:
            // `nav`, `event`, `command` and `layout` are the view manager's own.
            conn.send({ t: "ack", id: msg.id, ok: false, error: "refused", message: "not available" });
        }
      },
      binary(conn, frame) {
        return relay.input(conn, frame);
      },
      close(conn) {
        relay.drop(conn);
        push.drop(conn);
        const id = sessionOf.get(conn);
        sessionOf.delete(conn);
        if (id !== undefined && sockets.get(id) === conn) sockets.delete(id);
      },
    };

    const roots: PathRoot[] = [
      { path: appHome, label: "" },
      { path: cfg.appHome, label: "" },
      { path: modhost, label: "modhost/" },
      { path: cfg.modhost, label: "modhost/" },
      { path: runReal, label: "run/" },
      { path: run, label: "run/" },
    ];
    views = await ViewManager.start({
      data: herdr,
      roots,
      policyLog,
      profiles: layoutProfiles,
      hosts: async (wiring) => {
        const hosts = await HostSupervisor.create({
          appHome: cfg.appHome,
          modhost: cfg.modhost,
          run,
          stateDir: cfg.stateDir,
          stateFor: wiring.stateFor,
          // Host statuses and errors also feed what is blocked on devices (a shipped mod that did not load, or that
          // used an API its host does not implement).
          handlers: {
            ...wiring.handlers,
            status: (status) => {
              impact.host(status);
              wiring.handlers.status?.(status);
            },
            error: (host, msg) => {
              impact.hostError(host.folder, profiles.profileFor(host.folder).id, msg);
              wiring.handlers.error?.(host, msg);
            },
          },
          sandbox: cfg.dev === "insecure-no-sandbox" ? null : cfg.platform.sandbox,
          policyLog,
          profileOf: (folder) => profiles.profileFor(folder).id,
          surface: () => surface.current(),
          // Before the profile is read: the surface is current and the folder's shipped result is fresh.
          beforeLaunch: async (folder) => {
            await refreshSurface(false);
            await shipped.verify(folder);
          },
        });
        teardown.push(() => hosts.stop());
        supervisor = hosts;
        return hosts;
      },
      next,
    });
    const vm = views;
    teardown.push(() => vm.stop());

    let stopping: Promise<void> | null = null;
    return {
      sessions: vm,
      routes: [assetRoute(() => herdr.roots), push.route(), mirror.route()],
      stop: () => (stopping ??= unwind()),
    };
  } catch (e) {
    await unwind();
    throw e;
  }
}

/**
 * The size and modification time of every file the mod hosts' module surface may be read from (`hosts/surface.ts`):
 * `<appHome>/herdr.d.ts`, `gpui-kit.d.ts` and `installed.json`, and `gpui-kit.d.ts` in every folder of
 * `<appHome>/mods`. Another stamp means a declaration file may have changed since the stamp was taken.
 */
async function declarationsStamp(appHome: string): Promise<string> {
  const files = ["herdr.d.ts", "gpui-kit.d.ts", "installed.json"];
  try {
    for await (const entry of Deno.readDir(join(appHome, "mods"))) files.push(`mods/${entry.name}/gpui-kit.d.ts`);
  } catch {
    // No readable `mods` folder: the app home's own files only.
  }
  files.sort();
  const lines = await Promise.all(files.map(async (file) => {
    try {
      const info = await Deno.lstat(join(appHome, file));
      return `${file} ${info.isFile ? "file" : "other"} ${info.size} ${info.mtime?.getTime() ?? 0}`;
    } catch {
      return `${file} absent`;
    }
  }));
  return lines.join("\n");
}
