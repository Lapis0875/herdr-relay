// `crypto`: the four runtime names Herdr declares. Deno's node:crypto gives Node's behaviour (hex/base64 digests,
// `randomBytes` as a Buffer) without a permission; `webcrypto` is the global Web Crypto, captured before mod code runs.

import { createHash, randomBytes, randomUUID } from "node:crypto";

export { createHash, randomBytes, randomUUID };
export const webcrypto = globalThis.crypto;
