// Fleet View's sync timing (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, F7; Interfaces, "The
// machine's side", where M1's reading of what each command costs is written): apart from the reader so the machine's
// channels service can read its budgets without the reader's imports.
export const FLEET_TIMING = {
  settleMs: 2_000, // a burst of changes is one read
  churnMs: 300_000, // a state-only change is let through at most once in this, and trailed once after it
  channelMs: 3_600_000, // a channel's kept copy older than this is shown again at the end of a session read
  arrivalMs: 15_000, // a session held with no row yet is read for again
  linkWaitMs: 10_000, // a read waits this long for sminos's restatement before it answers null
  rowsMs: 60_000, // rows the reader holds are read again past this age
  steadyMs: 90_000, // F3: how far an implied moment may move and still be the one last sent
  showMs: 60_000, // one `sminos channel show <id> --json`, finding the command included
  actMs: 60_000, // one `sminos channel act`, finding the command included
  setMs: 15_000, // one `sminos channel act --set`, finding the command included
} as const;
export type FleetTiming = { -readonly [K in keyof typeof FLEET_TIMING]: number };
