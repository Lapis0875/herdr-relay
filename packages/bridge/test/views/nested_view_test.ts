import { assert, assertEquals, assertThrows } from "@std/assert";
import { delay } from "@std/async";
import type { HostToBridge, Origin, RecordedElement, RecordedNode, Tree } from "@herdr-relay/protocol";
import {
  closeCopy,
  Copy,
  currentStore,
  deliverCommand,
  dispatch,
  enter,
  makeCx,
  nextCommand,
  renderCopy,
  setSink,
} from "../../../modhost/src/runtime.js";
import { h_flex } from "../../../modhost/src/shims/gpui-base.js";
import { watchFolder } from "../../../modhost/src/shims/herdr.js";
import { nextTick } from "../../../modhost/src/shims/process.js";

// Nested views (`cx.new`), tested on the mod host's runtime itself: no bridge, process or sandbox is needed.

// The parts of Herdr's `Entity`, `TaskOptions`, `Context` and `View` (gpui-kit.d.ts) used here.
type Props = Record<string, unknown>;
type Handle = { set_props(props?: Props): void; release(): boolean };
type TaskOptions = { owner?: object | null };
type Cx = {
  new: (view: ViewClass, props?: Props) => Handle;
  notify(target?: Handle): void;
  bind_keys(bindings: { keystroke: string; action: string }[]): number;
  spawn(body: (cx: Cx) => unknown, options?: TaskOptions): unknown;
  sleep(ms: number): Promise<void>;
  timer: {
    after(ms: number, handler: () => unknown, options?: TaskOptions): unknown;
    every(ms: number, handler: () => unknown, options?: TaskOptions): unknown;
  };
};
type View = { init?(props: Props, cx: Cx): unknown; update?(props: Props): unknown; render(cx: Cx): unknown };
type ViewClass = new (props: Props) => View;

/** Every message the host sent, of all copies. */
const sent: HostToBridge[] = [];
setSink((message: HostToBridge) => {
  sent.push(message);
  return true;
});

const trees = (copy: Copy) => sent.flatMap((m) => m.t === "tree" && m.copy === copy.id ? [m] : []);
/** The `where` of each failure reported for `copy`. */
const errors = (copy: Copy) => sent.flatMap((m) => m.t === "error" && m.copy === copy.id ? [m.where] : []);

/** The last tree of `copy`: what a device shows. */
function latest(copy: Copy): Tree {
  const tree = trees(copy).at(-1);
  assert(tree, "no tree was sent");
  return tree;
}

/** Renders `copy` now, in place of a redraw already on its way, and returns the tree this sent. */
function draw(copy: Copy): Tree {
  const before = trees(copy).length;
  renderCopy(copy);
  assert(trees(copy).length > before, "the render sent no tree");
  return latest(copy);
}

let copies = 0;
/** A new copy with `Root` as its own view, started and drawn as the host does on `create`. */
function start<T extends View>(Root: new (props: Props) => T) {
  const copy = new Copy(`nested:${++copies}`, {}, null, null);
  const cx = makeCx(copy) as unknown as Cx;
  let root!: T;
  enter(copy, () => {
    root = copy.view = new Root(copy.props);
    root.init?.(copy.props, cx);
  });
  renderCopy(copy);
  /** Makes a nested view outside a render, as an event handler would. */
  const make = (view: ViewClass, props?: Props) => enter(copy, () => cx.new(view, props)) as Handle;
  return { copy, cx, root, make };
}

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++) await delay(5);
  assert(done(), "it did not happen within a second");
}

function elements(node: RecordedNode): RecordedElement[] {
  return "tag" in node ? [node, ...node.children.flatMap(elements)] : [];
}

/** A tree in short: `[id, ...children]` for an element, the string for a text. */
type Outline = string | Outline[];
function outline(node: RecordedNode): Outline {
  return "tag" in node ? [node.id ?? node.tag, ...node.children.map(outline)] : node.text;
}

/** Clicks element `id` of the last tree, on the device `origin`. */
function click(copy: Copy, id: string, origin: Origin | null = null): { ok: boolean; stale?: boolean } {
  const { tree, n } = latest(copy);
  const handler = elements(tree).find((e) => e.id === id)?.handlers.find((h) => h.event === "on_click");
  assert(handler, `nothing to click on ${id}`);
  return dispatch(copy, handler.id, [{ click_count: 1 }], origin, n);
}

/** A view that draws `children` in one element, named by its prop `id`. */
class Box {
  id: string;
  children: unknown[] = [];
  constructor(props?: Props) {
    this.id = String(props?.id ?? "box");
  }
  render() {
    return h_flex().id(this.id).children(this.children);
  }
}

function throws(): never {
  throw new Error("failed");
}
async function rejectsLater(): Promise<never> {
  await delay(1);
  throw new Error("failed");
}

Deno.test("a view that makes nested views first in init draws completely, without the one it leaves out", () => {
  class Root {
    files!: Handle;
    hidden!: Handle;
    size!: { width: number };
    init(_props: Props, cx: Cx) {
      this.files = cx.new(Box, { id: "files" });
      this.hidden = cx.new(Box, { id: "hidden" });
      this.size = { width: 240 };
    }
    render() {
      return h_flex().id("root").child(`width ${this.size.width}`).child(this.files);
    }
  }
  const { copy } = start(Root);
  try {
    assertEquals(outline(latest(copy).tree), ["root", "width 240", ["files"]]);
    assertEquals(errors(copy), []);
  } finally {
    closeCopy(copy);
  }
});

Deno.test("nested views are drawn in place, inside one another too, and a string they return is a text", () => {
  class Words {
    render() {
      return "only text";
    }
  }
  class Branch {
    leaf!: Handle;
    init(props: Props, cx: Cx) {
      this.leaf = cx.new(Box, { id: props.leaf });
    }
    render() {
      return h_flex().id("branch").child("before").child(this.leaf);
    }
  }
  const { copy, root, make } = start(Box);
  try {
    root.children = [make(Box, { id: "a" }), "between", make(Words), make(Branch, { leaf: "b" })];
    assertEquals(outline(draw(copy).tree), ["box", ["a"], "between", "only text", ["branch", "before", ["b"]]]);
  } finally {
    closeCopy(copy);
  }
});

Deno.test("two views may each draw the same nested view", () => {
  const { copy, root, make } = start(Box);
  try {
    const shared = make(Box, { id: "shared" });
    class Holder extends Box {
      override children = [shared];
    }
    root.children = [shared, make(Holder, { id: "holder" })];
    assertEquals(outline(draw(copy).tree), ["box", ["shared"], ["holder", ["shared"]]]);
  } finally {
    closeCopy(copy);
  }
});

Deno.test("a render can return a nested view, and that one another", () => {
  class Frame {
    inner!: Handle;
    init(props: Props, cx: Cx) {
      this.inner = cx.new(Box, props);
    }
    render() {
      return this.inner;
    }
  }
  const { copy, root, make } = start(Frame);
  try {
    assertEquals(outline(latest(copy).tree), ["box"]);
    root.inner = make(Frame, { id: "deep" });
    assertEquals(outline(draw(copy).tree), ["deep"]);
  } finally {
    closeCopy(copy);
  }
});

Deno.test("a click in a nested view runs with the device session of the event, and its notify() redraws", async () => {
  const sessions: unknown[] = [];
  class Counter {
    count = 0;
    render() {
      return h_flex().id("counter").child(`${this.count}`).on_click((_event: unknown, cx: Cx) => {
        sessions.push(currentStore()?.origin);
        this.count++;
        cx.notify();
      });
    }
  }
  const { copy, root, make } = start(Box);
  try {
    root.children = [make(Counter)];
    const { n } = draw(copy);
    assertEquals(click(copy, "counter", { session: "phone" }).ok, true);
    await until(() => latest(copy).n > n);
    assertEquals(outline(latest(copy).tree), ["box", ["counter", "1"]]);
    assertEquals(click(copy, "counter", { session: "tablet" }).ok, true);
    assertEquals(sessions, [{ session: "phone" }, { session: "tablet" }]);
  } finally {
    closeCopy(copy);
  }
});

Deno.test("set_props runs update, if there is one, and redraws; notify(handle) only redraws", async () => {
  let version = 0;
  const updates: Props[] = [];
  class Label {
    text = "old";
    update(props: Props) {
      updates.push(props);
      this.text = String(props.text);
    }
    render() {
      return `${this.text} ${version}`;
    }
  }
  class Plain {
    render() {
      return `plain ${version}`;
    }
  }
  const { copy, cx, root, make } = start(Box);
  try {
    const label = make(Label);
    const plain = make(Plain);
    /** What the copy draws by itself after `act`, with `child` in it. */
    const redrawn = async (child: Handle, act: () => void) => {
      root.children = [child];
      const { n } = draw(copy);
      version++;
      enter(copy, act);
      await until(() => latest(copy).n > n);
      return outline(latest(copy).tree);
    };
    assertEquals(await redrawn(label, () => label.set_props({ text: "new" })), ["box", "new 1"]);
    assertEquals(await redrawn(plain, () => plain.set_props({ text: "new" })), ["box", "plain 2"]);
    assertEquals(await redrawn(label, () => cx.notify(label)), ["box", "new 3"]);
    assertEquals(updates, [{ text: "new" }]);
    assertEquals(errors(copy), []);
  } finally {
    closeCopy(copy);
  }
});

Deno.test("a failed render sends no tree, keeps the last one working and does not spoil the next", async (t) => {
  const clicked: string[] = [];
  class Child {
    render() {
      return h_flex().id("child").on_click(() => clicked.push("child"));
    }
  }
  /** Returns what its prop `result` does. */
  class Nested {
    result: () => unknown;
    constructor(props: Props) {
      this.result = props.result as () => unknown;
    }
    render() {
      return this.result();
    }
  }
  const fine = () => "fine";
  class Root {
    child!: Handle;
    more: (cx: Cx) => unknown = fine;
    init(_props: Props, cx: Cx) {
      this.child = cx.new(Child);
    }
    render(cx: Cx) {
      return h_flex().id("root").child(this.child).child(this.more(cx)).on_click(() => clicked.push("root"));
    }
  }
  const { copy, root, make } = start(Root);
  const other = start(Root);
  try {
    const released = make(Child);
    enter(copy, () => released.release());
    const nested = (result: () => unknown) => {
      const view = make(Nested, { result });
      return () => view;
    };
    const itself: Handle = make(Nested, { result: () => itself });
    const holder = make(Nested, { result: () => root.child });
    /** Each runs in the root's render, which then draws what it returns after `child`. */
    const mistakes: Record<string, (cx: Cx) => unknown> = {
      "the same handle twice": () => root.child,
      "the same handle twice, around a view that draws it too": () => h_flex().child(holder).child(root.child),
      "a handle of another copy": () => other.root.child,
      "a released handle": () => released,
      "cx.new() in a render": (cx) => cx.new(Child),
      "set_props() in a render": () => root.child.set_props({}),
      "a nested view that draws itself": () => itself,
      "a nested render that throws": nested(throws),
      "a nested render that returns nothing": nested(() => undefined),
      "a nested render that returns false": nested(() => false),
      "a nested render that returns an object": nested(() => ({})),
    };
    for (const [mistake, more] of Object.entries(mistakes)) {
      await t.step(mistake, () => {
        root.more = fine;
        const last = draw(copy);
        const reported = errors(copy).length;
        clicked.length = 0;

        root.more = more;
        renderCopy(copy);
        assertEquals(errors(copy).slice(reported), ["render"]);
        assertEquals(latest(copy), last);
        assertEquals([click(copy, "child").ok, click(copy, "root").ok], [true, true]);
        assertEquals(clicked, ["child", "root"]);

        root.more = fine;
        assertEquals(outline(draw(copy).tree), ["root", ["child"], "fine"]);
      });
    }
  } finally {
    closeCopy(copy);
    closeCopy(other.copy);
  }
});

for (const [how, fail] of [["throws", throws], ["rejects later", rejectsLater]] as const) {
  Deno.test(`a nested view whose init ${how} is reported, and it and its parent are still drawn`, async () => {
    class Child {
      init() {
        return fail();
      }
      render() {
        return "child";
      }
    }
    const { copy, root, make } = start(Box);
    try {
      root.children = [make(Child)];
      await until(() => errors(copy).length > 0);
      assertEquals(errors(copy), ["init"]);
      assertEquals(outline(draw(copy).tree), ["box", "child"]);
    } finally {
      closeCopy(copy);
    }
  });

  Deno.test(`a nested view whose update ${how} is reported, and it and its parent are still drawn`, async () => {
    class Child {
      text = "old";
      update(props: Props) {
        if (props.fail) return fail();
        this.text = String(props.text);
      }
      render() {
        return this.text;
      }
    }
    const { copy, root, make } = start(Box);
    try {
      const child = make(Child);
      root.children = [child];
      enter(copy, () => child.set_props({ fail: true }));
      await until(() => errors(copy).length > 0);
      assertEquals(errors(copy), ["update"]);
      assertEquals(outline(draw(copy).tree), ["box", "old"]);
      enter(copy, () => child.set_props({ text: "new" }));
      assertEquals(outline(draw(copy).tree), ["box", "new"]);
    } finally {
      closeCopy(copy);
    }
  });
}

Deno.test("release() returns true once, and the handle then refuses props and notify", () => {
  const { copy, cx, make } = start(Box);
  try {
    const child = make(Box);
    enter(copy, () => {
      assertEquals(child.release(), true);
      assertEquals(child.release(), false);
      assertThrows(() => child.set_props({}));
      assertThrows(() => cx.notify(child));
    });
  } finally {
    closeCopy(copy);
  }
});

Deno.test("release() ends the view's timers, sleeps and folder watches, and nothing of another view", async () => {
  const log = new Set<string>();
  const over = Promise.withResolvers<void>();
  class Busy extends Box {
    init({ name, ms }: { name: string; ms: number }, cx: Cx) {
      cx.timer.after(ms, () => log.add(`${name} after`));
      cx.timer.every(ms, () => log.add(`${name} every`));
      void cx.sleep(ms).then(() => log.add(`${name} sleep`));
      // A loop that waits for something else at the release ends at its next sleep.
      void over.promise.then(() => cx.sleep(ms)).then(() => log.add(`${name} later sleep`));
      void watchFolder("/folder").then((paths: unknown) => log.add(`${name} folder ${JSON.stringify(paths)}`));
    }
  }
  const { copy, make } = start(Box);
  try {
    const released = make(Busy, { name: "released", ms: 5 });
    // Later than the released view's: once these have fired, those would have too.
    make(Busy, { name: "live", ms: 20 });
    enter(copy, () => released.release());
    over.resolve();
    await until(() => log.size >= 5);
    assertEquals(log, new Set(["released folder []", "live after", "live every", "live sleep", "live later sleep"]));
  } finally {
    closeCopy(copy);
  }
});

Deno.test("a released view takes no command, whenever it asks; the copy's other waiter does", async () => {
  const log: unknown[] = [];
  const released = Promise.withResolvers<void>();
  /** Logs the next command with its origin. A released view may wait for ever or be refused. */
  const take = async (who: string) => {
    try {
      const command = await nextCommand();
      log.push([who, command, currentStore()?.origin]);
    } catch {
      // Refused: it takes no command either.
    }
  };
  class Child extends Box {
    async init(_props: Props, cx: Cx) {
      cx.spawn(() => take("waiting at the release"));
      nextTick(() => take("in a tick after the release"));
      await released.promise;
      await take("asking after the release");
    }
  }
  const { copy, make } = start(Box);
  try {
    const child = make(Child);
    enter(copy, () => child.release());
    deliverCommand(copy, "first", { session: "phone" }); // queued: nobody waits for it
    released.resolve();
    await delay(0); // the released view has asked twice more
    void enter(copy, async () => {
      await take("root");
      await take("root");
    });
    await until(() => log.length > 0);
    deliverCommand(copy, "second", { session: "tablet" });
    await until(() => log.length > 1);
    assertEquals(log, [["root", "first", { session: "phone" }], ["root", "second", { session: "tablet" }]]);
  } finally {
    closeCopy(copy);
  }
});

Deno.test("a click on a released view in the last tree is refused as stale", () => {
  const clicked: string[] = [];
  class Button {
    id: string;
    constructor(props: Props) {
      this.id = String(props.id);
    }
    render() {
      return h_flex().id(this.id).on_click(() => clicked.push(this.id));
    }
  }
  const { copy, root, make } = start(Box);
  try {
    const gone = make(Button, { id: "gone" });
    root.children = [gone, make(Button, { id: "live" })];
    draw(copy);
    enter(copy, () => gone.release());
    const { ok, stale } = click(copy, "gone");
    assertEquals({ ok, stale }, { ok: false, stale: true });
    assertEquals(click(copy, "live").ok, true);
    assertEquals(clicked, ["live"]);
  } finally {
    closeCopy(copy);
  }
});

const endings = [
  ["end with it, unless their owner is another view or null", "maker", "own"],
  ["end with another view that is their owner", "other", "other"],
] as const;
for (const [what, released, ended] of endings) {
  Deno.test(`timers and tasks of a nested view ${what}`, async () => {
    /** What ran after the release, by owner. */
    const ran = { own: new Set<string>(), other: new Set<string>(), none: new Set<string>() };
    let other!: object;
    class Other extends Box {
      init() {
        other = this;
      }
    }
    class Maker extends Box {
      init(_props: Props, cx: Cx) {
        const begin = (kinds: Set<string>, ms: number, options?: TaskOptions) => {
          cx.timer.after(ms, () => kinds.add("after"), options);
          cx.timer.every(ms, () => kinds.add("every"), options);
          cx.spawn((cx) => cx.sleep(ms).then(() => kinds.add("spawn")), options);
        };
        begin(ran.own, 5);
        begin(ran.other, 5, { owner: other });
        begin(ran.none, 20, { owner: null }); // fires last: the others have had their time
      }
    }
    const { copy, make } = start(Box);
    try {
      const views = { other: make(Other), maker: make(Maker) };
      enter(copy, () => views[released].release());
      await until(() => ran.none.size === 3);
      const all = new Set(["after", "every", "spawn"]);
      assertEquals(ran, { own: all, other: all, none: all, [ended]: new Set() });
    } finally {
      closeCopy(copy);
    }
  });
}

Deno.test("a view made with a nested view's cx outlives that view", async () => {
  const log: string[] = [];
  let made!: Handle;
  class Made {
    init(_props: Props, cx: Cx) {
      cx.timer.after(5, () => log.push("timer"));
    }
    render() {
      return h_flex().id("made").on_click(() => log.push("click"));
    }
  }
  class Maker {
    init(_props: Props, cx: Cx) {
      made = cx.new(Made);
    }
    render() {
      return h_flex().id("maker").child(made);
    }
  }
  const { copy, root, make } = start(Box);
  try {
    const maker = make(Maker);
    root.children = [maker];
    assertEquals(outline(draw(copy).tree), ["box", ["maker", ["made"]]]);
    assertEquals(enter(copy, () => maker.release()), true);
    root.children = [made];
    assertEquals(outline(draw(copy).tree), ["box", ["made"]]);
    assertEquals(click(copy, "made").ok, true);
    await until(() => log.includes("timer"));
    assertEquals(log, ["click", "timer"]);
    assertEquals(enter(copy, () => made.release()), true);
  } finally {
    closeCopy(copy);
  }
});

Deno.test("closing the copy ends the timers and waits of its nested views, and cx.new then throws", async () => {
  const log: string[] = [];
  let nested!: Cx;
  class Busy extends Box {
    init(_props: Props, cx: Cx) {
      nested = cx;
      cx.timer.after(5, () => log.push("after"));
      cx.timer.every(5, () => log.push("every"));
      void cx.sleep(5).then(() => log.push("sleep"));
      void nextCommand().then(() => log.push("command"));
      void watchFolder("/folder").then((paths: unknown) => log.push(`folder ${JSON.stringify(paths)}`));
    }
  }
  const { copy, cx, make } = start(Box);
  try {
    make(Busy);
  } finally {
    closeCopy(copy);
  }
  deliverCommand(copy, "late", null);
  assertThrows(() => enter(copy, () => cx.new(Box)));
  assertThrows(() => enter(copy, () => nested.new(Box)));
  await delay(20); // longer than the timers
  assertEquals(log, ["folder []"]);
});

Deno.test("a key press held for a chord reaches no listener of a view released since, only those around it", async () => {
  const log: string[] = [];
  class Keys {
    render() {
      return h_flex().id("keys")
        .on_action("go", () => log.push("released action"))
        .on_key_down(() => log.push("released key"));
    }
  }
  class Root {
    keys!: Handle;
    init(_props: Props, cx: Cx) {
      this.keys = cx.new(Keys);
    }
    render() {
      return h_flex().id("root").on_action("go", () => log.push("root action")).child(this.keys);
    }
  }
  const held = [start(Root), start(Root)];
  try {
    held[0].cx.bind_keys([
      { keystroke: "x", action: "go" },
      { keystroke: "x y", action: "other" },
      { keystroke: "z y", action: "other" },
    ]);
    // "z" alone means nothing and would go to the key listener; "x" alone is an action. Both wait for a "y" first.
    for (const [i, key] of ["z", "x"].entries()) {
      const { copy, root } = held[i];
      const { tree, n } = latest(copy);
      const listener = elements(tree).flatMap((e) => e.handlers).find((h) => h.event === "on_key_down");
      assert(listener);
      const modifiers = { control: false, alt: false, shift: false, platform: false, function: false };
      assertEquals(dispatch(copy, listener.id, [{ key, modifiers, key_char: key }], null, n).ok, true);
      enter(copy, () => root.keys.release());
    }
    assertEquals(log, []);
    await delay(1_000);
    await until(() => log.length > 0);
    assertEquals(log, ["root action"]);
  } finally {
    for (const { copy } of held) closeCopy(copy);
  }
});
