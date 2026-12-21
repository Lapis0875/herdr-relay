import { assertEquals } from "@std/assert";
import { mergeDeclarations, parseGpuiKitDts, parseHerdrDts } from "../../../src/hosts/declarations.ts";
import { missingNames, type ShimManifest } from "../../../src/hosts/surface.ts";

const names =
  `agents appHome checking closeOverlay commands exec feedbackAttachImages feedbackClearImages feedbackPasteImage feedbackPickImages feedbackPreview focused fonts hc home keys knownAgents layout layoutOptions layouts machines nextCommand notify openOverlay panes pickFiles pickFolder placement playSound presentUpdateNotes props readTextFile run sendFeedback setAgentOrder setBadge setShared setWindowTitle settings shared spaces telemetry terminalRows terminals theme themes updates watchFolder window writeTextFile`
    .split(" ").sort();

Deno.test("0.1.20 and 0.1.21 declaration contracts have the pinned Herdr names and no missing shim names", async () => {
  const manifest: ShimManifest = JSON.parse(await Deno.readTextFile("packages/modhost/src/shims/exports.json"));
  for (const version of ["0.1.20", "0.1.21"]) {
    const base = `fixtures/contract/${version}`;
    const herdr = parseHerdrDts(await Deno.readTextFile(`${base}/herdr.d.ts`));
    assertEquals(herdr.modules[0].exports.map((entry) => entry.name), names, version);
    const gpui = parseGpuiKitDts(await Deno.readTextFile(`${base}/gpui-kit.d.ts`));
    const merged = mergeDeclarations(herdr, gpui);
    const expected =
      "buffer console crypto fs/promises gpui gpui-base gpui-component gpui-fps gpui-kit gpui-shell herdr net os path process url websocket zlib"
        .split(" ")
        .map((specifier) => ({ specifier, missing: [] }));
    assertEquals(missingNames(merged.modules, manifest), expected, version);
  }
});
