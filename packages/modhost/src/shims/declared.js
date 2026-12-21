// `declared(area, real)`: the names the running Herdr declares (its herdr.d.ts and gpui-kit.d.ts) that the shim of
// module `area` does not export. The bridge generates one module per declared specifier
// (packages/bridge/src/hosts/surface.ts) that re-exports the shim (`real`, its namespace, or null when there is none)
// and binds each missing name to `pick(name, kind, rejects)`, so a mod's import of it links. Nothing is reported when
// a placeholder is made; using it fails with `not supported remotely: <area>.<name>` (`unsupported`, which reports the
// name once as `unknown-api`), and it never reaches the bridge.

import { unsupported } from "../runtime.js";
import { stub } from "./stub.js";

/** A class whose constructor throws, so `class X extends <it>` loads and `new X()` fails. It has no statics. */
function placeholderClass(area, name) {
  return class {
    constructor() {
      throw unsupported(area, name);
    }
  };
}

/**
 * A value: calling or constructing it throws, and every string property is a function that throws
 * `<name>.<property>`. A symbol and `then` (so awaiting it does not call into it) read as undefined; `prototype` reads
 * as null, so `class Y extends <it>` loads (an instance of Y has no inherited methods) and `new Y()` throws through
 * `super()`.
 */
function placeholderValue(area, name) {
  const fail = (what) => {
    throw unsupported(area, what);
  };
  // A function, so the proxy can be called and constructed; its `prototype` is writable, so `get` may replace it.
  function target() {}
  return new Proxy(target, {
    apply: () => fail(name),
    construct: () => fail(name),
    get(_target, key) {
      if (typeof key !== "string" || key === "then") return undefined;
      if (key === "prototype") return null;
      return () => fail(`${name}.${key}`);
    },
  });
}

/**
 * `pick(name, kind, rejects)`: the shim's own export when it has one, else a placeholder of the declared `kind`: a
 * `"function"` throws (`rejects`: returns a rejected promise), a `"class"` throws when constructed, a `"const"` (or
 * any other kind) throws when called, constructed or when one of its properties is called.
 */
export function declared(area, real) {
  return function pick(name, kind, rejects) {
    if (real !== null && Object.hasOwn(real, name)) return real[name];
    if (kind === "function") return stub(area, name, { async: rejects });
    if (kind === "class") return placeholderClass(area, name);
    return placeholderValue(area, name);
  };
}
