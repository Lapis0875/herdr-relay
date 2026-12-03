// `fs/promises`: the seven functions Herdr declares. Reads are not relayed yet: they reject as unsupported (reported
// once as `unknown-api`). Writes happen only in the Herdr window's own copy of the mod, never in a relay copy: every
// write goes through `mutate`, which refuses it for every device scope.

import { stub } from "./stub.js";

/** The one refusal every write gets, the same text as `herdr.writeTextFile`'s. */
const WRITES_REFUSED = "not supported remotely: writes happen in the Herdr window";

export const readFile = stub("fs/promises", "readFile", { async: true });
export const readdir = stub("fs/promises", "readdir", { async: true });
export const exists = stub("fs/promises", "exists", { async: true });

/**
 * Every write: `op` names the fs/promises function, `path` its target and `meta` its other argument (writeFile's
 * contents, mkdir's `recursive`). It rejects for every op and path, `mkdir` of an existing folder included.
 */
function mutate(_op, _path, _meta) {
  return Promise.reject(new Error(WRITES_REFUSED));
}

export const writeFile = (path, contents) => mutate("writeFile", path, { contents });
export const unlink = (path) => mutate("unlink", path, null);
export const rmdir = (path) => mutate("rmdir", path, null);
export const mkdir = (path, options) => mutate("mkdir", path, { recursive: options?.recursive === true });
