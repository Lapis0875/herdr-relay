/**
 * `herdr-relay doctor`'s Herdr compatibility section (T44 calls it): the bridge's start-time check, run once on its
 * own — `herdr-app --version`, `herdr-app commands` (both read-only) and the app home's contract surfaces — as the
 * lines `compatSummary` (`./check.ts`) prints, with the names Herdr declares that the mod hosts do not implement
 * (`../hosts/surface.ts`, read only: no surface is written) and the commands blocked on devices. What only a running
 * bridge sees (a shipped mod that failed to load or was refused a call) is not in it. Needs read access to the app
 * home and `--allow-run=herdr-app`.
 */

import shims from "../../../modhost/src/shims/exports.json" with { type: "json" };
import { type HerdrAppEnv, HerdrVersion } from "../herdr/version.ts";
import { missingNames, readDeclarations, type ShimManifest, type SurfaceReport } from "../hosts/mod.ts";
import { ImpactTracker } from "./impact.ts";

/** The compat lines for the app home in `o` (`appHome` as the bridge resolves it: `HERDR_APP_HOME` or the default). */
export async function compatDoctorLines(o: HerdrAppEnv): Promise<string[]> {
  const version = new HerdrVersion({ ...o, log: () => {} });
  const [, surface] = await Promise.all([version.start(), declaredSurface(o.appHome)]);
  const impact = new ImpactTracker({ shipped: () => false, onChange: () => {} });
  impact.commands(version.unclassified());
  return version.summary({ impact: impact.list(), surface });
}

/** What the app home's declarations give the mod hosts against the shims this checkout ships (nothing is written). */
async function declaredSurface(appHome: string): Promise<SurfaceReport> {
  const read = await readDeclarations(appHome);
  const mods = read.parsed.modules;
  const declared = new Map(mods.map((m) => [m.specifier, m.exports.length]));
  const modules = read.fallback !== null
    ? []
    : missingNames(mods, shims as ShimManifest).map((m) => ({ ...m, declared: declared.get(m.specifier) ?? 0 }));
  return {
    digest: null,
    herdrDts: read.herdrDts,
    gpuiKit: read.gpuiKit,
    modules,
    rejected: read.parsed.rejected,
    unparsed: read.parsed.unparsed,
    fallback: read.fallback,
  };
}
