import { assertEquals } from "@std/assert";
import { Auth } from "../../../src/auth/auth.ts";
import { DeviceStore, LOCAL_DEVICE } from "../../../src/auth/devices.ts";
import { TicketBook } from "../../../src/auth/tickets.ts";
import { MirrorEndpoint } from "../../../src/mirror.ts";
import { startServer } from "../../../src/server/server.ts";

Deno.test("mirror contact requires local authenticated POST, including invalid bodies", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "mirror-contact-" });
  const state = `${root}/state`, app = `${root}/app`;
  await Deno.mkdir(state);
  await Deno.mkdir(`${app}/data/herdr-relay`, { recursive: true });
  let contacts = 0;
  const mirror = await MirrorEndpoint.start({
    appHome: app,
    stateDir: state,
    port: 7781,
    sink: { mirror: () => {} },
    log: () => {},
    onContact: () => contacts++,
  });
  const auth = new Auth({
    port: 0,
    token: "contact-token",
    devices: new DeviceStore(state),
    pairing: null,
    tickets: new TicketBook(),
    tailnetEnabled: false,
    peer: () => Promise.resolve(true),
  });
  const server = startServer({ port: 0, auth, routes: [mirror.route()], webRoot: null, log: () => {} });
  Object.assign(auth, { port: server.addr.port });
  const url = `http://127.0.0.1:${server.addr.port}/herdr-relay/mirror`;
  try {
    const request = async (method: string, token?: string, body?: string) => {
      const response = await fetch(url, {
        method,
        headers: token
          ? { authorization: `Bearer ${token}`, "content-type": "application/json" }
          : { "content-type": "application/json" },
        body,
      });
      await response.body?.cancel();
      return response.status;
    };
    assertEquals(await request("POST", "contact-token", JSON.stringify({ relayMod: "0.2.0" })), 200);
    assertEquals(contacts, 1);
    assertEquals(await request("POST", "contact-token", "{"), 400);
    assertEquals(contacts, 2);
    assertEquals(await request("GET", "contact-token"), 200);
    assertEquals(await request("POST", "wrong", "{}"), 401);
    assertEquals(await request("POST", undefined, "{}"), 401);
    const remote = await mirror.route().handle(new Request(url, { method: "POST", body: "{}" }), {
      path: "/mirror",
      via: "tailnet",
      login: null,
      device: LOCAL_DEVICE,
    });
    assertEquals(remote.status, 403);
    await remote.body?.cancel();
    assertEquals(contacts, 2);
  } finally {
    await server.shutdown();
    await mirror.close();
    await Deno.remove(root, { recursive: true });
  }
});
