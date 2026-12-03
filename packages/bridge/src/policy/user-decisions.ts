/**
 * User decisions U1 and U3 (POLICY.md, last section), confirmed by the user on 2026-11-09. This is the only place
 * their values live; the exec policy reads them through `PolicyContext.decisions` (defaulting to these), so tests can
 * flip one per call. Whether a device may run a mod's own script is no switch: rule E1 runs what the folder's policy
 * profile declares, and rule E2 refuses with the reason the profile declares.
 */

export interface UserDecisions {
  /** U1: `changes` commits from a device (`git add -A`, `git commit -m <msg>`, rule E5) for `act`-scope devices. */
  readonly gitCommitFromActDevices: boolean;
  /** U3: `open <http(s) url>` (rule E11) opens on the device that triggered it (toast action), never on the Mac. */
  readonly openUrlOnDevice: boolean;
}

export const USER_DECISIONS: UserDecisions = Object.freeze({
  /** U1 = allow for `act` scope only (confirmed). */
  gitCommitFromActDevices: true,
  /** U3 = open on the triggering device (confirmed). */
  openUrlOnDevice: true,
});
