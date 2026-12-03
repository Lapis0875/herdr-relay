// `stub(area, name, {async})`: a declared Herdr API the host does not provide. Calling it fails with
// `not supported remotely: <area>.<name>` (runtime.js `unsupported`, which counts the call and reports the name once as
// `unknown-api`): thrown, or as a rejected promise for an API that returns one.

import { unsupported } from "../runtime.js";

export function stub(area, name, { async: rejects = false } = {}) {
  if (rejects) return () => Promise.reject(unsupported(area, name));
  return () => {
    throw unsupported(area, name);
  };
}
