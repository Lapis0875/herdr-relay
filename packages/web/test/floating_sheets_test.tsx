/**
 * R4 floating sheets (`FloatingSheets` in `app/ui/Navigator.tsx`) mounted with react-dom on an in-memory document
 * (`fake_dom.ts`): floating entries without `peek` (win98's Clippy) start as a 44 px handle and open only when tapped;
 * Close, the scrim and Escape take them back to the handle; `peek` entries and the peek terminal behave as before; on
 * a phone the handle sits in the dock row and the sheet is a bottom sheet; handles on one edge get their own place (a
 * rail per edge, grouped by align, in graph order) and open their own sheet; a layout entry whose id starts with
 * `peek:` is a handle like any other, and closing the peek terminal removes only the session's peek; Escape closes
 * only the sheet on top (the last opened, drawn highest); a layout entry with the peek terminal's own id is a separate
 * handle and sheet.
 */

import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { BridgeHello, DeviceClass, ScreenSheet } from "@herdr-relay/protocol";
import { blankState, getState, initStore, setState, shownGraph, useApp } from "../src/app/store.ts";
import { titleOf } from "../src/app/nav.ts";
import { FloatingSheets } from "../src/app/ui/Navigator.tsx";
import { elementsWhere, elementsWithClass, type FakeElement, fire, installDom, quietly } from "./fake_dom.ts";

const { doc } = installDom();
const hello: BridgeHello = JSON.parse(await Deno.readTextFile("packages/protocol/samples/bridge/hello.json"));

const clippy: ScreenSheet = {
  id: "clippy",
  edge: "left",
  align: "end",
  rule: "R4",
  screen: { kind: "block", id: "clippy", view: "win98:clippy" },
};
const notes: ScreenSheet = {
  id: "notes",
  edge: "right",
  align: "center",
  peek: 60,
  rule: "R4",
  screen: { kind: "block", id: "notes", view: "notes:notes" },
};
const peekTerminal: ScreenSheet = {
  id: "peek:t1",
  edge: "bottom",
  align: "center",
  screen: { kind: "terminal", id: "peek:t1", terminal: "t1" },
};
const peekNotes: ScreenSheet = {
  id: "peek:notes",
  edge: "right",
  align: "start",
  rule: "R4",
  screen: { kind: "block", id: "peek:notes", view: "notes:peek-notes" },
};
/** A layout floating entry whose id is the peek terminal's own. */
const layoutT1: ScreenSheet = {
  id: "peek:t1",
  edge: "left",
  align: "start",
  rule: "R4",
  screen: { kind: "block", id: "peek:t1", view: "test:peek-t1" },
};
const blockSheet = (
  id: string,
  edge: ScreenSheet["edge"],
  align: ScreenSheet["align"],
  peek?: number,
): ScreenSheet => ({
  id,
  edge,
  align,
  ...(peek === undefined ? {} : { peek }),
  rule: "R4",
  screen: { kind: "block", id, view: `test:${id}` },
});
const alpha = blockSheet("alpha", "top", "center");
const beta = blockSheet("beta", "top", "center");
const gamma = blockSheet("gamma", "top", "start");
const eta = blockSheet("eta", "bottom", "end");
const delta = blockSheet("delta", "left", "center");
const epsilon = blockSheet("epsilon", "left", "center", 60);
const zeta = blockSheet("zeta", "left", "end");

const NONE: readonly ScreenSheet[] = [];
function Floating({ phone }: { phone: boolean }) {
  const sheets = useApp((s) => shownGraph(s)?.sheets ?? NONE);
  return <FloatingSheets sheets={sheets} phone={phone} />;
}

/** Mounts the floating sheets for `deviceClass` with `sheets` in the store, runs `body`, and always unmounts. */
async function withSheets(
  deviceClass: DeviceClass,
  sheets: readonly ScreenSheet[],
  body: (container: FakeElement) => Promise<void>,
): Promise<void> {
  initStore(blankState(deviceClass));
  setState({ hello, graph: { ...hello.screens, class: deviceClass, sheets: [...sheets] } });
  const container = doc.body.appendChild(doc.createElement("div"));
  const root = createRoot(container as unknown as Element);
  try {
    await act(() => root.render(<Floating phone={deviceClass === "phone"} />));
    await body(container);
  } finally {
    await act(() => root.unmount());
    doc.body.removeChild(container);
  }
}

const dialogs = (container: FakeElement) => elementsWhere(container, (el) => el.getAttribute("role") === "dialog");
const handles = (container: FakeElement) => elementsWithClass(container, "peek");
const click = async (el: FakeElement): Promise<void> => {
  await act(() => void fire(el, "click"));
};
const pressEscape = async (): Promise<void> => {
  await act(() => void fire(globalThis, "keydown", { key: "Escape" }));
};
const closeButton = (container: FakeElement, label: string) =>
  elementsWhere(container, (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === `Close ${label}`)[0];
const scrim = (container: FakeElement) => elementsWithClass(container, "sheet__scrim")[0];
/** A dialog's `.sheet` (its `z-index` says which sheet is drawn on top). */
const zOf = (dialog: FakeElement) => Number(dialog.parentElement!.style.zIndex);
const holds = (dialog: FakeElement, cls: string) => elementsWithClass(dialog, cls).length > 0;

const EDGE_NAMES = ["top", "right", "bottom", "left"];
const ALIGN_NAMES = ["start", "center", "end"];
/**
 * Where a handle sits: `dock#<i>` (phone), or `<edge>/<align>#<i>` (its rail, its group in that rail, its place in the
 * group). The rail and the dock are children of the mount point.
 */
function placeOf(container: FakeElement, handle: FakeElement): string {
  const group = handle.parentElement!;
  const index = group.childNodes.indexOf(handle);
  if (group.classList.contains("dock")) {
    assertStrictEquals(group.parentElement, container);
    return `dock#${index}`;
  }
  assert(group.classList.contains("peek-rail__group"));
  const rail = group.parentElement!;
  assert(rail.classList.contains("peek-rail"));
  assertStrictEquals(rail.parentElement, container);
  const edge = EDGE_NAMES.find((e) => rail.classList.contains(`peek-rail--${e}`));
  const align = ALIGN_NAMES.find((a) => group.classList.contains(`peek-rail__group--${a}`));
  return `${edge}/${align}#${index}`;
}

for (const deviceClass of ["desktop", "tablet-landscape", "tablet-portrait", "phone"] as const) {
  const phone = deviceClass === "phone";

  Deno.test(
    `floating sheets (${deviceClass}): an entry without peek starts as a 44 px handle and opens only when tapped`,
    async () => {
      await quietly(() =>
        withSheets(deviceClass, [clippy], async (container) => {
          assertEquals(dialogs(container).length, 0);
          assertEquals(handles(container).length, 1);
          const handle = handles(container)[0];
          assertEquals(handle.getAttribute("aria-haspopup"), "dialog");
          assertEquals(handle.textContent, "Clippy");
          assertEquals(handle.style["--peek"], "44px");
          assert(handle.classList.contains("peek--left"));
          assert(handle.classList.contains("peek--end"));
          assertEquals(placeOf(container, handle), phone ? "dock#0" : "left/end#0");

          await click(handle);
          const openDialogs = dialogs(container);
          assertEquals(openDialogs.length, 1);
          assertEquals(openDialogs[0].getAttribute("aria-label"), "Clippy");
          const sheet = openDialogs[0].parentElement;
          assert(sheet?.classList.contains(phone ? "sheet--bottom" : "sheet--left"));
          assert(sheet?.classList.contains("sheet--floating"));
        })
      );
    },
  );

  Deno.test(
    `floating sheets (${deviceClass}): Close, the scrim and Escape each take an entry without peek back to its handle`,
    async () => {
      await quietly(() =>
        withSheets(deviceClass, [clippy], async (container) => {
          const handle = handles(container)[0];

          const closers: Array<() => Promise<void>> = [
            () => click(closeButton(container, "Clippy")),
            () => click(scrim(container)),
            () => pressEscape(),
          ];

          for (const close of closers) {
            handle.focus();
            await click(handle);
            assertEquals(dialogs(container).length, 1);
            await close();
            assertEquals(dialogs(container).length, 0);
            assertEquals(handles(container).length, 1);
            assertStrictEquals(handles(container)[0], handle);
            assertStrictEquals(doc.activeElement, handle);
          }
          assertEquals(elementsWithClass(container, "sheet__scrim").length, 0);
        })
      );
    },
  );

  Deno.test(
    `floating sheets (${deviceClass}): a peek entry and the peek terminal behave as before`,
    async () => {
      await quietly(() =>
        withSheets(deviceClass, [notes, peekTerminal], async (container) => {
          const termTitle = titleOf("peek:t1");

          assertEquals(dialogs(container).length, 1);
          assertEquals(dialogs(container)[0].getAttribute("aria-label"), termTitle);

          assertEquals(handles(container).length, 1);
          const notesHandle = handles(container)[0];
          assertEquals(notesHandle.textContent, "Notes");
          assertEquals(notesHandle.style["--peek"], "60px");
          assert(notesHandle.classList.contains("peek--right"));
          assert(notesHandle.classList.contains("peek--center"));
          assertEquals(placeOf(container, notesHandle), phone ? "dock#0" : "right/center#0");

          await click(notesHandle);
          assertEquals(dialogs(container).length, 2);

          await click(closeButton(container, "Notes"));
          assertEquals(dialogs(container).length, 1);
          assertEquals(dialogs(container)[0].getAttribute("aria-label"), termTitle);

          await click(closeButton(container, termTitle));
          assertEquals(dialogs(container).length, 0);
          const optimisticSheets = getState().optimistic?.sheets;
          assert(optimisticSheets !== undefined);
          assertEquals(optimisticSheets.map((s) => s.id), ["notes"]);
          assertEquals(handles(container).length, 1);
          assertStrictEquals(handles(container)[0], notesHandle);
        })
      );
    },
  );

  Deno.test(
    `floating sheets (${deviceClass}): an open entry that leaves the graph does not reopen when it comes back`,
    async () => {
      await quietly(() =>
        withSheets(deviceClass, [clippy], async (container) => {
          await click(handles(container)[0]);
          assertEquals(dialogs(container).length, 1);

          await act(() => setState({ graph: { ...getState().graph!, sheets: [] } }));
          assertEquals(dialogs(container).length, 0);
          assertEquals(handles(container).length, 0);

          await act(() => setState({ graph: { ...getState().graph!, sheets: [clippy] } }));
          assertEquals(dialogs(container).length, 0);
          assertEquals(handles(container).length, 1);
        })
      );
    },
  );

  Deno.test(
    `floating sheets (${deviceClass}): handles on one edge each get their own place and open their own sheet`,
    async () => {
      await quietly(() =>
        withSheets(deviceClass, [alpha, beta, gamma, eta, delta, epsilon, zeta], async (container) => {
          const mounted = [
            { sheet: alpha, place: "top/center#0" },
            { sheet: beta, place: "top/center#1" },
            { sheet: gamma, place: "top/start#0" },
            { sheet: eta, place: "bottom/end#0" },
            { sheet: delta, place: "left/center#0" },
            { sheet: epsilon, place: "left/center#1" },
            { sheet: zeta, place: "left/end#0" },
          ];
          assertEquals(dialogs(container).length, 0);
          const allHandles = handles(container);
          assertEquals(allHandles.length, 7);
          assertEquals(new Set(allHandles).size, 7);

          const handleFor = (id: string) => {
            const match = handles(container).find((h) => h.textContent === titleOf(id));
            assert(match !== undefined);
            return match;
          };

          const places: string[] = [];
          mounted.forEach(({ sheet, place }, i) => {
            const h = handleFor(sheet.id);
            const actual = placeOf(container, h);
            assertEquals(actual, phone ? `dock#${i}` : place);
            places.push(actual);
          });
          assertEquals(new Set(places).size, 7);

          if (!phone) {
            const topRail = elementsWithClass(container, "peek-rail--top")[0];
            assertEquals(
              topRail.childNodes.map((n) => (n as FakeElement).className),
              [
                "peek-rail__group peek-rail__group--start",
                "peek-rail__group peek-rail__group--center",
              ],
            );
            const leftRail = elementsWithClass(container, "peek-rail--left")[0];
            assertEquals(
              leftRail.childNodes.map((n) => (n as FakeElement).className),
              [
                "peek-rail__group peek-rail__group--center",
                "peek-rail__group peek-rail__group--end",
              ],
            );
          }

          for (const { sheet } of mounted) {
            const h = handleFor(sheet.id);
            await click(h);
            const openDialogs = dialogs(container);
            assertEquals(openDialogs.length, 1);
            assertEquals(openDialogs[0].getAttribute("aria-label"), titleOf(sheet.id));
            assert(
              openDialogs[0].parentElement?.classList.contains(phone ? "sheet--bottom" : `sheet--${sheet.edge}`),
            );
            await click(closeButton(container, titleOf(sheet.id)));
            assertEquals(dialogs(container).length, 0);
            assertStrictEquals(handleFor(sheet.id), h);
          }
        })
      );
    },
  );

  Deno.test(
    `floating sheets (${deviceClass}): a layout entry with a peek: id is a handle, not the peek terminal`,
    async () => {
      await quietly(() =>
        withSheets(deviceClass, [peekNotes, peekTerminal], async (container) => {
          const termTitle = titleOf("peek:t1");
          const notesTitle = titleOf("peek:notes");

          assertEquals(dialogs(container).length, 1);
          assertEquals(dialogs(container)[0].getAttribute("aria-label"), termTitle);

          assertEquals(handles(container).length, 1);
          const notesHandle = handles(container)[0];
          assertEquals(notesHandle.textContent, notesTitle);

          await click(notesHandle);
          assertEquals(dialogs(container).length, 2);

          await click(closeButton(container, notesTitle));
          assertEquals(dialogs(container).length, 1);
          assertEquals(dialogs(container)[0].getAttribute("aria-label"), termTitle);
          assertStrictEquals(getState().optimistic, null);

          await click(closeButton(container, termTitle));
          assertEquals(dialogs(container).length, 0);
          assertEquals(getState().optimistic?.sheets.map((s) => s.id), ["peek:notes"]);
          assertEquals(handles(container).length, 1);
          assertStrictEquals(handles(container)[0], notesHandle);
        })
      );
    },
  );

  Deno.test(
    `floating sheets (${deviceClass}): Escape closes a floating entry opened over the peek terminal, then the terminal`,
    async () => {
      await quietly(() =>
        withSheets(deviceClass, [notes, peekTerminal], async (container) => {
          const termTitle = titleOf("peek:t1");

          await click(handles(container)[0]);
          const openDialogs = dialogs(container);
          assertEquals(openDialogs.length, 2);
          const notesDialog = openDialogs.find((d) => d.getAttribute("aria-label") === "Notes");
          const termDialog = openDialogs.find((d) => d.getAttribute("aria-label") === termTitle);
          assert(notesDialog !== undefined);
          assert(termDialog !== undefined);
          assert(zOf(notesDialog) > zOf(termDialog));

          await pressEscape();
          assertEquals(dialogs(container).length, 1);
          assertEquals(dialogs(container)[0].getAttribute("aria-label"), termTitle);
          assertStrictEquals(getState().optimistic, null);

          await pressEscape();
          assertEquals(dialogs(container).length, 0);
          assertEquals(getState().optimistic?.sheets.map((s) => s.id), ["notes"]);
          assertEquals(handles(container).length, 1);
        })
      );
    },
  );

  Deno.test(
    `floating sheets (${deviceClass}): Escape closes the peek terminal first when it opened over a floating entry`,
    async () => {
      await quietly(() =>
        withSheets(deviceClass, [notes], async (container) => {
          const termTitle = titleOf("peek:t1");

          await click(handles(container)[0]);
          assertEquals(dialogs(container).length, 1);

          await act(() => setState({ graph: { ...getState().graph!, sheets: [notes, peekTerminal] } }));
          const openDialogs = dialogs(container);
          assertEquals(openDialogs.length, 2);
          const notesDialog = openDialogs.find((d) => d.getAttribute("aria-label") === "Notes");
          const termDialog = openDialogs.find((d) => d.getAttribute("aria-label") === termTitle);
          assert(notesDialog !== undefined);
          assert(termDialog !== undefined);
          assert(zOf(termDialog) > zOf(notesDialog));

          await pressEscape();
          assertEquals(dialogs(container).length, 1);
          assertEquals(dialogs(container)[0].getAttribute("aria-label"), "Notes");
          assertEquals(getState().optimistic?.sheets.map((s) => s.id), ["notes"]);

          await pressEscape();
          assertEquals(dialogs(container).length, 0);
          assertEquals(handles(container).length, 1);
        })
      );
    },
  );

  Deno.test(
    `floating sheets (${deviceClass}): a layout entry with the peek terminal's own id is a separate handle and sheet`,
    async () => {
      await quietly(() =>
        withSheets(deviceClass, [layoutT1, peekTerminal], async (container) => {
          const title = titleOf("peek:t1");

          assertEquals(dialogs(container).length, 1);
          assert(holds(dialogs(container)[0], "sn-terminal"));
          assertEquals(handles(container).length, 1);
          const entryHandle = handles(container)[0];
          assertEquals(entryHandle.textContent, title);

          await click(entryHandle);
          const openDialogs = dialogs(container);
          assertEquals(openDialogs.length, 2);
          const blockDialog = openDialogs.find((d) => holds(d, "sn-block"));
          const termDialog = openDialogs.find((d) => holds(d, "sn-terminal"));
          assert(blockDialog !== undefined);
          assert(termDialog !== undefined);
          assert(zOf(blockDialog) > zOf(termDialog));

          await pressEscape();
          assertEquals(dialogs(container).length, 1);
          assert(holds(dialogs(container)[0], "sn-terminal"));
          assertStrictEquals(getState().optimistic, null);

          await click(entryHandle);
          assertEquals(dialogs(container).length, 2);
          await act(() => setState({ graph: { ...getState().graph!, sheets: [peekTerminal] } }));
          assertEquals(dialogs(container).length, 1);
          assert(holds(dialogs(container)[0], "sn-terminal"));
          assertEquals(handles(container).length, 0);

          await act(() => setState({ graph: { ...getState().graph!, sheets: [layoutT1, peekTerminal] } }));
          assertEquals(dialogs(container).length, 1);
          assert(holds(dialogs(container)[0], "sn-terminal"));
          assertEquals(handles(container).length, 1);

          await pressEscape();
          assertEquals(dialogs(container).length, 0);
          assertEquals(getState().optimistic?.sheets, [layoutT1]);
          assertEquals(handles(container).length, 1);
        })
      );
    },
  );
}
