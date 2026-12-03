// `path`: the four functions Herdr declares, from Deno's node:path (POSIX on the Mac); the default export carries the
// same four, not node:path's whole object.

import { basename, dirname, join, resolve } from "node:path";

export { basename, dirname, join, resolve };
export default { join, resolve, dirname, basename };
