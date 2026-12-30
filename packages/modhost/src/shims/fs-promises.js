// `fs/promises`: the seven functions Herdr declares. Reads are RPCs the bridge answers under the folder's read roots
// (POLICY.md §2.1). Writes happen only in the Herdr window's own copy of the mod, never in a relay copy: every write
// goes through `mutate`, which refuses it for every device scope.

import { rpc } from "../runtime.js";

/** The one refusal every write gets, the same text as `herdr.writeTextFile`'s. */
const WRITES_REFUSED = "not supported remotely: writes happen in the Herdr window";

/** The file's bytes, or its text with an encoding (Herdr declares only "utf8"). */
export async function readFile(path, encoding) {
  const bytes = Uint8Array.fromBase64(await rpc("fs.readFile", [String(path)]));
  return encoding ? new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) : bytes;
}

/** Entry names, or `Dirent`s with `withFileTypes`. */
export async function readdir(path, options) {
  const entries = await rpc("fs.readdir", [String(path)]);
  return entries.map(({ name, dir }) => options?.withFileTypes ? { name, isDirectory: () => dir } : name);
}

export const exists = (path) => rpc("fs.exists", [String(path)]);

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
