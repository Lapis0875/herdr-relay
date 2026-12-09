import { assert, assertEquals } from "@std/assert";
import { renderToString } from "react-dom/server";
import type { BridgeHello } from "@herdr-relay/protocol";
import { blankState, type HeldHello, initStore } from "../src/app/store.ts";
import { StatusBanner } from "../src/app/ui/Status.tsx";

Deno.test("compat banner displays impact, not drift alone", () => {
  const hello: HeldHello = JSON.parse(
    Deno.readTextFileSync("packages/protocol/samples/bridge/hello.json"),
  ) as BridgeHello;
  hello.compat = { herdrVersion: "9.0.0", tested: false, drift: [{ surface: "commands", detail: "future" }] };
  initStore({ ...blankState("phone"), hello, conn: { kind: "live", since: 1 } });
  assertEquals(renderToString(<StatusBanner />), "");
  hello.compat = { ...hello.compat, banner: "Blocked", impact: [{ kind: "mod-load", detail: "files did not load" }] };
  initStore({ ...blankState("phone"), hello, conn: { kind: "live", since: 1 } });
  const html = renderToString(<StatusBanner />);
  assert(html.includes("Blocked"));
  assert(html.includes("files did not load"));
  assert(!html.includes("future"));
});
