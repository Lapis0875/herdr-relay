/**
 * Bridge-side policy (POLICY.md §2): read roots and realpath checks, the load-time symlink audit, the exec allowlist
 * E1–E17 with its scoped runners, the policy profiles that decide which rows and roots each mod folder gets
 * (PROFILES.md), Herdr's own copies of its shipped mods (which get the `herdr-shipped` profile when no profile names
 * them), and the decision log. `run()` command classes live in `commands.json` (session code).
 */

export * from "./decision.ts";
export * from "./exec.ts";
export * from "./exec.table.ts";
export * from "./listing.ts";
export * from "./paths.ts";
export * from "./read.ts";
export * from "./profiles.ts";
export * from "./scripts.ts";
export * from "./shipped.ts";
export * from "./spawn.ts";
export * from "./symlink.ts";
export * from "./user-decisions.ts";
