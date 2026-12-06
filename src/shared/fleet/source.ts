// What the endpoint's two Fleet View kinds ask of mawsd (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// Interfaces, "The machine's side"): the machine's listing and its channels service across the spine. mawsd's seam
// (src/mawsd/fleet-seam.ts) makes one; each call loads the spine as an event and never throws. The type lives here, not
// in src/services/, because the endpoint module imports nothing of the services library; so a listing's rows are
// untyped here, and the reader holds each to `fleetRow` (./records.ts).

/** A listing read after the call that asked for it. `why`: the listing service's word for a failure, or the seam's. */
export type FleetListing = { ok: true; readAt: string; rows: readonly unknown[] } | { ok: false; why: string };

/** What one run of the door came to, uninterpreted. */
export type FleetActRun = { started: false } | { started: true; timedOut: boolean; code: number | null; stdout: string };

/** The door's published set, as `sminos channel act --set` says it. `token`: a mark of the installed sminos, so a changed sminos is a changed door. */
export type FleetDoorSet = { is: 'set'; set: number; acts: string[]; token: string } | { is: 'none'; token: string } | { is: 'unknown' };

export interface FleetSource {
  /** PeersListingService.fresh(), unheld: a read that starts after the call. */
  fresh(): Promise<FleetListing>;
  /** `sminos channel show <id> --json`, parsed and not interpreted. */
  channel(id: string): Promise<{ ok: true; shown: unknown } | { ok: false }>;
  /**
   * One line to `sminos channel act`, run only where the installed sminos is the one `token` (`doorSet`'s) names and
   * `stands`, asked synchronously once the command is found and before it is spawned, is true; else not started.
   */
  act(line: string, token: string, stands: () => boolean): Promise<FleetActRun>;
  /** `sminos channel act --set`. */
  doorSet(): Promise<FleetDoorSet>;
}
