// `process`: the module Herdr declares (`run`, `exit`, `nextTick`, `platform`, `arch`); the global `process` stays
// Deno's. `run` is `herdr.exec`: the same `exec` RPC under the same bridge policy. `exit` is refused: the host serves
// every copy of the folder, and only the bridge stops it.

import { currentStore, enter } from "../runtime.js";
import { exec } from "./herdr.js";
import { arch as osArch, platform as osPlatform } from "./os.js";
import { stub } from "./stub.js";

const microtask = globalThis.queueMicrotask.bind(globalThis);

/** Resolves `{code, stdout, stderr}` exactly as `herdr.exec(command, args)` does. */
export const run = (command, args) => exec(command, args);
/** Throws `not supported remotely: process.exit`; the host keeps running. */
export const exit = stub("process", "exit");
/** Calls `callback(...args)` in a microtask, in the calling view's context (its copy and device session). */
export function nextTick(callback, ...args) {
  if (typeof callback !== "function") throw new TypeError("process.nextTick: callback is not a function");
  const store = currentStore();
  microtask(() => {
    if (store) enter(store.copy, () => callback(...args), store.origin, store.nested);
    else callback(...args);
  });
}
export const platform = osPlatform();
export const arch = osArch();
export default { run, exit, nextTick, platform, arch };
