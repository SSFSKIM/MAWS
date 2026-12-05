// What Fleet View's reader keeps across a restart, `fleet-kept.json` (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// F7 and M2; Interfaces, "The pace"): the pace, the steadied ages and the `appSessionId` last seen for each session sent,
// and each channel's copy as `channel show` printed it, less what F5 never sends. A unit daemon re-executes after every
// release of the spine, so a pace held in memory alone would let every restart read. The state directory keeps it beside
// `store-synced.json`, under the enrollment it was made under (state/store.ts); losing it costs one read.
import * as z from 'zod';
import { ChannelBodySchema } from '@shared/fleet/records';
import type { EndpointState, StoreOf } from '../state/store';

const age = z.number().nullable().optional(); // absent where sminos printed none

export const FleetPaceSchema = z.strictObject({
  v: z.literal(1),
  /** The churn mark last let through, when, and when its trailing read is due. */
  churn: z.strictObject({ value: z.string(), at: z.number(), trail: z.number().nullable() }),
  /** Counters; each only rises. */
  owed: z.strictObject({ session: z.number().int().nonnegative(), channel: z.number().int().nonnegative() }),
  /** The digest the last channel read was made from. */
  basis: z.string(),
  /**
   * Each session sent: `digest`, its row less the ages as last sent (what a new row is compared with, F3), the moment and
   * the ages it was sent with, and its `appSessionId` as last resolved.
   */
  sessions: z.record(
    z.string().min(1),
    z.strictObject({ digest: z.string(), read_at: z.string(), state_age: age, charge_age: age, summary_age: age, appSessionId: z.string().nullable() }),
  ),
  /** Each local row's first sight on its thread (F3's fields drawn from the thread's other sessions; `ThreadSeen`). */
  seen: z.record(z.string().min(1), z.strictObject({ thread: z.string(), at: z.string(), status: z.string().nullable(), live: z.string().nullable(), past: z.record(z.string(), z.string()) })),
  /** Each channel's copy, cut with every thread kept (the cut of the read is applied again at every read), and when it was shown. */
  channels: z.record(z.string().min(1), z.strictObject({ shownAt: z.number().nonnegative(), shown: ChannelBodySchema })),
  /**
   * The follow-ups owed (M2's review): when a session read is owed for a held session with no row, or whose row's channels
   * lag its record, and when a channel read is owed for a channel that could not be shown and has no copy; each session's
   * tries (twice at most) and the shows' tries (the wait doubles). Kept, since a restart with nothing moved reads nothing.
   */
  follow: z.strictObject({
    session: z.number().nullable(),
    channel: z.number().nullable(),
    arrivals: z.record(z.string().min(1), z.number().int().positive()),
    shows: z.number().int().nonnegative(),
  }),
});
export type FleetPace = z.infer<typeof FleetPaceSchema>;

/** `fleet-kept.json` as the reader reads and writes it, in the state directory `state` gives (null: none open). */
export function keptIn(state: () => EndpointState | null): { read(): { of: StoreOf; pace: FleetPace | null } | null; write(of: StoreOf, pace: FleetPace): void } {
  return {
    read: () => {
      const held = state();
      const of = held?.storeOf() ?? null;
      if (held === null || of === null) return null;
      const file = held.fleetKept(of);
      if (file === null) return { of, pace: null };
      return { of, pace: { v: file.v, churn: file.churn, owed: file.owed, basis: file.basis, sessions: file.sessions, seen: file.seen, channels: file.channels, follow: file.follow } };
    },
    write: (of, pace) => state()?.setFleetKept({ ...pace, of }),
  };
}
