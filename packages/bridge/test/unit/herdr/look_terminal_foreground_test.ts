import { assertEquals, assertNotEquals } from "@std/assert";
import type { LayoutNode } from "@herdr-relay/protocol";
import { parseThemeFile, resolveTheme, themeColors } from "../../../src/herdr/look.ts";

Deno.test("themeColors preserves top-level foreground as terminal_foreground for win98 fixture", () => {
  const raw = JSON.parse(Deno.readTextFileSync("fixtures/generic-home/themes/win98.json"));
  const theme = parseThemeFile(raw);
  assertNotEquals(theme, null);
  const colors = themeColors(theme!);
  assertEquals(colors.terminal_foreground, "#c0c0c0");
  assertEquals(colors.background, "#000000");
  assertEquals(colors.foreground, "#000000");
});

Deno.test("themeColors lets colors.terminal_foreground override top-level foreground", () => {
  const colors = themeColors({
    background: "#101010",
    foreground: "#e0e0e0",
    colors: { terminal_foreground: "#ff8800" },
  });
  assertEquals(colors.terminal_foreground, "#ff8800");
  assertEquals(colors.foreground, "#e0e0e0");
});

Deno.test("themeColors defaults terminal_foreground to top-level foreground when colors is absent", () => {
  const colors = themeColors({
    background: "#101010",
    foreground: "#e0e0e0",
  });
  assertEquals(colors.terminal_foreground, "#e0e0e0");
});

Deno.test(
  "resolveTheme keeps the theme's terminal_foreground when settings colors override only background and foreground",
  () => {
    const root: LayoutNode = { id: "root", type: "row", children: [] };
    const themes = new Map([["custom", { background: "#101010", foreground: "#e0e0e0" }]]);

    const onlyUi = resolveTheme(
      root,
      { theme: "custom", colors: { background: "#ffffff", foreground: "#000000" } },
      themes,
    );
    assertEquals(onlyUi.colors.terminal_foreground, "#e0e0e0");
    assertEquals(onlyUi.colors.background, "#ffffff");
    assertEquals(onlyUi.colors.foreground, "#000000");

    const withTerminalFg = resolveTheme(
      root,
      { theme: "custom", colors: { background: "#ffffff", foreground: "#000000", terminal_foreground: "#336699" } },
      themes,
    );
    assertEquals(withTerminalFg.colors.terminal_foreground, "#336699");
  },
);
