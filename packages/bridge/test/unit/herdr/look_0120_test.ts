import { assertEquals } from "@std/assert";
import type { LayoutNode } from "@herdr-relay/protocol";
import { effectiveSettings } from "../../../src/herdr/look.ts";

Deno.test("0.1.20 settings font size defaults to 14 and respects layout precedence", () => {
  const layout: LayoutNode = { id: "root", type: "row", children: [] };
  assertEquals(effectiveSettings({}, layout, "default").font_size, 14);
  assertEquals(effectiveSettings({ font_size: 16 }, layout, "default").font_size, 16);
  assertEquals(effectiveSettings({ font_size: 16 }, { ...layout, font_size: 18 }, "default").font_size, 18);
});

Deno.test("0.1.20 settings font size ignores non-number values in layout and settings", () => {
  const layout: LayoutNode = { id: "root", type: "row", children: [] };
  const withFont = (value: unknown): LayoutNode => ({ ...layout, font_size: value } as unknown as LayoutNode);
  const size = (settings: Record<string, unknown>, root: LayoutNode) =>
    effectiveSettings(settings as never, root, "default").font_size;
  assertEquals(size({ font_size: 16 }, withFont(null)), 16);
  assertEquals(size({ font_size: 16 }, withFont("15")), 16);
  assertEquals(size({ font_size: "16" }, layout), 14);
  assertEquals(size({ font_size: null }, withFont(null)), 14);
  assertEquals(size({ font_size: 16 }, withFont(15)), 15);
});
