// `os`: platform constants in Node's names (`darwin`, `arm64`, `x64`), read from `Deno.build` before mod code runs.
// Nothing comes from node:os or the environment: no hostname, home directory or user (those need permissions the host
// lacks, and a mod has `herdr.home()`).

const NODE_PLATFORMS = new Map([["windows", "win32"], ["solaris", "sunos"], ["illumos", "sunos"]]);
const NODE_ARCHES = new Map([["x86_64", "x64"], ["aarch64", "arm64"]]);

const PLATFORM = NODE_PLATFORMS.get(Deno.build.os) ?? Deno.build.os;
const ARCH = NODE_ARCHES.get(Deno.build.arch) ?? Deno.build.arch;

export const platform = () => PLATFORM;
export const arch = () => ARCH;
export const EOL = PLATFORM === "win32" ? "\r\n" : "\n";
export default { platform, arch, EOL };
