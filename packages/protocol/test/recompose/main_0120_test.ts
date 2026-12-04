import { assert, assertEquals } from "@std/assert";
import { type LayoutNode, recomposeTree, ScreenGraphSchema, screenNodes, validate } from "../../mod.ts";

const tree: LayoutNode = JSON.parse(Deno.readTextFileSync("fixtures/generic-home/layouts/main.json"));
for (const device of ["phone", "tablet-portrait", "tablet-landscape", "desktop"] as const) {
  Deno.test(`0.1.20 main graph validates on ${device}`, () => {
    const graph = recomposeTree("main", tree, device);
    assert(validate(ScreenGraphSchema, graph).ok);
    if (device === "tablet-portrait") assertEquals(graph.routes.find((r) => r.path === "/panel")?.open, "sheet");
    if (device !== "phone") return;
    const home = graph.routes.find((r) => r.path === "/");
    const drawer = graph.routes.find((r) => r.path === "/drawer");
    const panel = graph.routes.find((r) => r.path === "/panel");
    assert(home && drawer && panel);
    assertEquals(home.screen.id, "work");
    assertEquals(drawer.screen.id, "sidebar");
    assertEquals(panel.open, "push");
    assertEquals(panel.mounted, false);
    assert(panel.screen.kind === "group");
    assertEquals(panel.screen.destinations.map((d) => d.id), ["files", "changes"]);
    const nodes = graph.routes.flatMap((r) => [...screenNodes(r.screen)]);
    const views = nodes.filter((n) => n.kind === "block").map((n) => n.view);
    for (
      const view of [
        "sheet-side:sidebar-top",
        "sheet-side:spaces",
        "sheet-side:agents",
        "sheet-side:sidebar-footer",
        "sheet-tabs:tabs",
      ]
    ) assert(views.includes(view), view);
    const panes = nodes.find((n) => n.kind === "panes");
    assert(panes?.kind === "panes");
    assertEquals(panes.header, { folder: "sheet-pane", props: {}, height: 32, position: "top" });
    assert(!nodes.some((n) => n.id === "sheet-left-margin"));
  });
}
