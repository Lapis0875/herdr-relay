/**
 * Herdr's data shapes as the `herdr` module returns them to mods (`fixtures/herdr-home/herdr.d.ts`, Herdr for
 * gpui-shell 0.7.1). The bridge builds them, pushes them to mod hosts in `HostState` and to devices
 * in `snapshot`.
 */

import {
  array,
  boolean,
  define,
  enumOf,
  integer,
  type JsonObject,
  jsonObjectRef,
  jsonValueRef,
  nullable,
  number,
  object,
  openObject,
  record,
  type Same,
  type Schema,
  type Static,
  string,
} from "./schema.ts";

const nullableString = () => nullable(string());
const nullableNumber = () => nullable(number());

/** An agent's status. */
export const StatusSchema = define("Status", () => enumOf(["working", "blocked", "done", "idle"]));
export type Status = Static<typeof StatusSchema>;

export const TabInfoSchema = define("TabInfo", () =>
  object({
    id: string(),
    index: integer({ minimum: 1 }),
    name: string(),
    named: boolean(),
    active: boolean(),
    status: nullable(StatusSchema),
    panes: integer({ minimum: 0 }),
    zoomed: boolean(),
    settled: boolean(),
    settled_at: nullableNumber(),
    changed_at: nullableNumber(),
    working_since: nullableNumber(),
  }));
export type TabInfo = Static<typeof TabInfoSchema>;

export const SpaceInfoSchema = define("SpaceInfo", () =>
  object({
    id: string(),
    index: integer({ minimum: 1 }),
    name: string(),
    named: boolean(),
    folder: string(),
    machine: nullableString(),
    branch: nullableString(),
    active: boolean(),
    status: nullable(StatusSchema),
    tabs: array(TabInfoSchema),
  }));
export type SpaceInfo = Static<typeof SpaceInfoSchema>;

/** How a terminal shows, from programs.json. */
export const ProgramSchema = define("Program", () =>
  object({
    key: string(),
    name: string(),
    icon: nullableString(),
    tint: boolean(),
    tile: nullableString(),
    color: nullableString(),
    shell: boolean(),
    agent: boolean(),
  }));
export type Program = Static<typeof ProgramSchema>;

/**
 * `pane_name` (Herdr 0.1.18: its pane's `pane.rename` name, or null) and `since` (Herdr 0.1.20: epoch ms of the last
 * reported state change, or null) are optional so a 0.1.16 shape validates.
 */
export const AgentInfoSchema = define("AgentInfo", () =>
  object({
    address: string(),
    pane: string(),
    space: string(),
    space_name: string(),
    tab: string(),
    tab_index: integer({ minimum: 1 }),
    tab_name: string(),
    status: StatusSchema,
    app: nullableString(),
    program: ProgramSchema,
    title: string(),
    seq: number(),
    pinned: boolean(),
    focused: boolean(),
  }, { pane_name: nullableString(), since: nullableNumber() }));
export type AgentInfo = Static<typeof AgentInfoSchema>;

/**
 * History scroll as Ghostty reports it (`panes()`, Herdr 0.1.16): rows from the top of retained history; `from_bottom`
 * is 0 at the end.
 */
export const PaneScrollSchema = define("PaneScroll", () =>
  object({
    total: number({ minimum: 0 }),
    offset: number({ minimum: 0 }),
    len: number({ minimum: 0 }),
    from_bottom: number({ minimum: 0 }),
  }));
export type PaneScroll = Static<typeof PaneScrollSchema>;

/** A zero-based terminal cell; rows count from the oldest retained history through the active screen. */
export const TerminalCellSchema = define(
  "TerminalCell",
  () => object({ row: integer({ minimum: 0 }), col: integer({ minimum: 0 }) }),
);
export type TerminalCell = Static<typeof TerminalCellSchema>;

/** A view-local terminal selection: inclusive endpoints, `start` the anchor, `end` the moving end (may precede it). */
export const TerminalSelectionSchema = define(
  "TerminalSelection",
  () => object({ start: TerminalCellSchema, end: TerminalCellSchema }),
);
export type TerminalSelection = Static<typeof TerminalSelectionSchema>;

/**
 * One pane. For a mod pane (`terminal: null`, `mod` set) Herdr sets only pane, mod, tab, title, name, focused and
 * zoomed, so the terminal-only fields are optional here. `scroll` (Herdr 0.1.16) is null for mod panes, the alternate
 * screen or no attached view; `name` (Herdr 0.1.18) is the `pane.rename` name or null, optional so older shapes
 * validate. `program_background` (Herdr 0.1.20) is optional for the same reason; the bridge always builds `null` for
 * terminal panes (a device renderer draws the usual header) and never passes the mirror's value on. The bridge passes
 * on only the mirror's `scroll` and `name`.
 */
export const PaneInfoSchema = define("PaneInfo", () =>
  object({
    pane: string(),
    terminal: nullableString(),
    tab: string(),
    title: string(),
    focused: boolean(),
    zoomed: boolean(),
  }, {
    mod: string(),
    cwd: nullableString(),
    branch: nullableString(),
    status: nullable(StatusSchema),
    app: nullableString(),
    program: ProgramSchema,
    movable: boolean(),
    scroll: nullable(PaneScrollSchema),
    name: nullableString(),
    program_background: nullableString(),
  }));
export type PaneInfo = Static<typeof PaneInfoSchema>;

/** A core terminal as `hc ls --json` describes it (open: herdr-core adds fields), plus `status`/`report`/`program`. */
export const TerminalInfoSchema = define("TerminalInfo", () => openObject({ address: string() }));
export type TerminalInfo = Static<typeof TerminalInfoSchema>;

/**
 * `focused()`. `selection` (Herdr 0.1.16, optional so a 0.1.15 mirror validates) is the selection of the terminal
 * that receives terminal commands; null on a device, which has no Herdr terminal view.
 */
export const FocusedSchema = define("Focused", () =>
  object({
    space: string(),
    tab: string(),
    pane: nullableString(),
    terminal: nullableString(),
    shown: nullableString(),
    agent: nullableString(),
    cwd: nullableString(),
  }, { selection: nullable(TerminalSelectionSchema) }));
export type Focused = Static<typeof FocusedSchema>;

/** One entry of `commands()`. */
export const CommandInfoSchema = define("CommandInfo", () =>
  object({
    name: string(),
    args: array(object({ name: string(), required: boolean() })),
    about: string(),
  }));
export type CommandInfo = Static<typeof CommandInfoSchema>;

/** One entry of `keys()`. */
export const KeyBindingInfoSchema = define(
  "KeyBindingInfo",
  () => object({ section: string(), keys: string(), action: string() }),
);
export type KeyBindingInfo = Static<typeof KeyBindingInfoSchema>;

/**
 * `window()`. `visible` (Herdr 0.1.18: whether the platform presents the window) is optional so older shapes validate.
 * The bridge's `HostState` always says `active: true` and `visible: true` (a device is looking). Herdr 0.1.18 returns
 * null without a window. Open: a property a later Herdr adds is kept and reaches mods.
 */
export const WindowInfoSchema = define("WindowInfo", () =>
  openObject({
    platform: enumOf(["linux", "macos", "windows"]),
    titlebar: enumOf(["system", "none"]),
    buttons: boolean(),
    maximized: boolean(),
    fullscreen: boolean(),
    active: boolean(),
  }, { visible: boolean() }));
export type WindowInfo = Static<typeof WindowInfoSchema>;

/** One entry of `themes()`. */
export const ThemeInfoSchema = define(
  "ThemeInfo",
  () => object({ name: string(), light: boolean(), colors: record(string()) }),
);
export type ThemeInfo = Static<typeof ThemeInfoSchema>;

/** One entry of `machines()`; `name: null` is this computer. */
export const MachineInfoSchema = define(
  "MachineInfo",
  () => object({ name: nullableString(), layout: enumOf(["loading", "ready", "unavailable"]) }),
);
export type MachineInfo = Static<typeof MachineInfoSchema>;

/**
 * `updates()`. Herdr 0.1.21 adds `app.available` (a version that can be downloaded), `app.downloading`, `app.error`,
 * `mode` (the update setting, `auto`, `notify` or `off`; any string here, so a later value still validates),
 * `off_because` (the environment override that turned updates off) and `check_failed`; they are optional so a 0.1.20
 * shape validates. Open at the top, in `app`, in `core` and in each `notes` entry: a property a later Herdr adds there
 * is kept and reaches mods.
 */
export const UpdatesInfoSchema = define("UpdatesInfo", () =>
  openObject({
    app: openObject(
      { version: string(), ready: nullableString(), updates: boolean() },
      { available: nullableString(), downloading: boolean(), error: nullableString() },
    ),
    notes: array(openObject({
      version: string(),
      date: string(),
      items: array(object({
        headline: string(),
        detail: string(),
        fixed: boolean(),
        media: array(object({ path: string(), width: number(), height: number() })),
      })),
      spotlight: boolean(),
    })),
    core: openObject({
      version: nullableString(),
      managed: nullableString(),
      ready: nullableString(),
      updating: boolean(),
      error: nullableString(),
    }),
    checked: nullableNumber(),
    checks: boolean(),
    checking: boolean(),
  }, { mode: string(), off_because: nullableString(), check_failed: boolean() }));
export type UpdatesInfo = Static<typeof UpdatesInfoSchema>;

/**
 * A node of `layouts/<name>.json` (`layout()`): `row`/`column`/`stack`/`block` with `children`, the root's `floating`
 * entries, sizes, and a block's `content` (`{mod, props}`, `{agent:"focused"}`, `{tab:"active", pane}`,
 * `{terminal}`). Herdr's layout format is open (look keys such as `radius`, `border`, `background`), so unknown keys
 * are kept; the keys `recompose()` reads are typed.
 */
export interface LayoutNode {
  id?: string;
  type?: string;
  children?: LayoutNode[];
  floating?: LayoutNode[];
  hidden?: boolean;
  active?: string;
  size?: { px?: number; weight?: number; [key: string]: unknown };
  min?: number;
  max?: number;
  content?: JsonObject;
  [key: string]: unknown;
}

export const LayoutNodeSchema: Schema<LayoutNode> = define("LayoutNode", () => layoutNodeBody);

const layoutNodeBody = openObject({}, {
  id: string(),
  type: string({ description: "row | column | stack | block (floating entries have none)" }),
  children: array(LayoutNodeSchema),
  floating: array(LayoutNodeSchema),
  hidden: boolean(),
  active: string(),
  size: openObject({}, { px: number(), weight: number() }),
  min: number(),
  max: number(),
  content: jsonObjectRef,
});

const _layoutNodeMatches: Same<Static<typeof layoutNodeBody>, LayoutNode> = true;

/** `shared()` values: any JSON. */
export const SharedSchema = define("Shared", () => record(jsonValueRef));
export type Shared = Static<typeof SharedSchema>;
