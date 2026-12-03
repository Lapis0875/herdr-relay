/**
 * deny-targets.ts — prints the real path of each entry of the bridge's deny list, which the bridge cannot resolve
 * itself: its own `--deny-read` closes those paths to it. `DenyListTargets` (`packages/bridge/src/policy/scripts.ts`)
 * runs this script under the `deno` the bridge may run, with `--allow-read` of exactly the entries:
 *
 *   deno run --no-prompt --no-config --no-remote --no-npm --no-lock --allow-read=<entries> deny-targets.ts <entries>
 *
 * It resolves names only (`Deno.realPath`) and reads no file's contents. Output: one JSON object on stdout, each
 * absolute entry → its real path, or null when it resolves to nothing (missing, a dangling link, a loop, a file on the
 * way). Any other error exits non-zero, and the caller then refuses declared scripts. No imports.
 */

const targets: Record<string, string | null> = {};
for (const entry of Deno.args) {
  try {
    targets[entry] = await Deno.realPath(entry);
  } catch (e) {
    const none = e instanceof Deno.errors.NotFound || e instanceof Deno.errors.NotADirectory ||
      e instanceof Deno.errors.FilesystemLoop;
    if (!none) throw e;
    targets[entry] = null;
  }
}
console.log(JSON.stringify(targets));
