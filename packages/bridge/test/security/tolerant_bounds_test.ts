import { assert, assertEquals } from "@std/assert";
import { decodeBridgeMessageTolerant } from "@herdr-relay/protocol";
import { LOCAL_DEVICE } from "../../src/auth/devices.ts";
import { MirrorEndpoint } from "../../src/mirror.ts";

Deno.test("S48 tolerant mirror bounds and prototype-safe device decoding", async () => {
  await Deno.mkdir(".tmp", { recursive: true });
  const root = await Deno.makeTempDir({ dir: ".tmp", prefix: "tolerant-bounds-" });
  const app = `${root}/app`, state = `${root}/state`;
  await Deno.mkdir(`${app}/data/herdr-relay`, { recursive: true });
  await Deno.mkdir(state);
  const endpoint = await MirrorEndpoint.start({
    appHome: app,
    stateDir: state,
    port: 7781,
    sink: { mirror: () => {} },
    log: () => {},
  });
  try {
    const route = endpoint.route();
    const context = { path: "/mirror", via: "local" as const, login: null, device: LOCAL_DEVICE };
    const updates = JSON.parse(await Deno.readTextFile("packages/protocol/samples/shapes/HostState.json")).updates;
    const post = async (value: unknown) =>
      await (await route.handle(
        new Request("http://127.0.0.1/mirror", {
          method: "POST",
          body: JSON.stringify(value),
        }),
        context,
      )).json();
    const oversized = await post({ relayMod: "1.0.0", updates: { ...updates, future: "x".repeat(65536) }, future: 1 });
    assertEquals(oversized.ignored, ["updates"]);
    assertEquals(oversized.dropped, ["/future"]);
    const wrong = await post({ relayMod: "1.0.0", updates: { ...updates, checking: "yes" } });
    assertEquals(wrong.ignored, ["updates"]);
    assert(!decodeBridgeMessageTolerant('{"t":"future"}').ok);
    assert(!decodeBridgeMessageTolerant('{"t":"ack","id":1,"ok":"yes"}').ok);
    const before = Object.prototype;
    const decoded = decodeBridgeMessageTolerant('{"t":"ack","id":1,"ok":true,"__proto__":{"polluted":true}}');
    assert(decoded.ok);
    assertEquals(decoded.dropped, ["/__proto__"]);
    assertEquals(Object.getPrototypeOf(decoded.value), before);
    assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
  } finally {
    await endpoint.close();
    await Deno.remove(root, { recursive: true });
  }
});
