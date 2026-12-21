/**
 * Version and drift detection (COMPATIBILITY.md): contract pins, the start-time check, `hello.compat`, what is blocked
 * on devices (the device banner), doctor.
 */

export {
  COMMANDS_LIST_MAX,
  type CommandsCapture,
  type CompatObservation,
  type CompatReport,
  compatReport,
  compatSummary,
  type CompatSummaryExtra,
  helloCompat,
  type InstalledHashes,
  observeCompat,
  parseCommandsCapture,
} from "./check.ts";
export { compatDoctorLines } from "./doctor.ts";
export {
  IMPACT_MAX,
  IMPACT_RULES,
  impactBanner,
  ImpactTracker,
  type ImpactTrackerOptions,
  shippedProfiles,
} from "./impact.ts";
export {
  compareVersions,
  CONTRACT_PINS,
  type ContractPins,
  SUPPORTED_FROM,
  testedVersions,
  type VersionPins,
} from "./pins.ts";
