// `zlib`: the four sync codecs Herdr declares, from Deno's node:zlib (results are Buffers; no permission needed).

import { deflateSync, gunzipSync, gzipSync, inflateSync } from "node:zlib";

export { deflateSync, gunzipSync, gzipSync, inflateSync };
