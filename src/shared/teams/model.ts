// The Fleet page's shapes (docs/doperpowers/specs/2026-12-27-fleet-page-design.md): what sminos's listing says of the
// sessions a window lists, as its person may see it (main's projection, src/main/peers), and what this machine keeps of
// theirs beside it: where they put a session by hand, and the answers they had written.
import * as z from 'zod';
import type { AppSessionId } from '../graph/ids';
import { isAddress } from '../machine/address';

// An address (`<ref>/<id>`) of any machine: opaque to the addressing walk, as a peer's target is (../peers/model.ts)
const TargetSchema = z.custom<AppSessionId>((value) => typeof value === 'string' && isAddress(value), 'expected a session address');

/** What the session last told sminos of itself. */
export const WordsSchema = z.strictObject({
  charge: z.string(), // what it works on
  doing: z.string(),
  made: z.string(),
  next: z.string(),
  at: z.iso.datetime().nullable(), // when `doing`, `made` and `next` were said
});
export type Words = z.infer<typeof WordsSchema>;

export const FleetSessionSchema = z.strictObject({
  session: TargetSchema,
  spawner: TargetSchema.nullable(), // the session that started it, where its person may see that one
  former: z.array(TargetSchema), // the sessions it took over by a hand-off, newest first
  channels: z.array(z.string()), // the ids of the channels it is in
  // whether its channels may be changed from here: only a thread of this Mac's own that MAWS does not run
  joins: z.enum(['yes', 'another-mac', 'maws', 'no-thread']),
  words: WordsSchema.nullable(),
});
export type FleetSession = z.infer<typeof FleetSessionSchema>;

export const FleetReadSchema = z.strictObject({
  revision: z.number().int().nonnegative(),
  known: z.boolean(), // a listing was read, now or before: with none there are no teams
  sessions: z.array(FleetSessionSchema),
  channels: z.array(z.strictObject({ id: z.string().min(1), name: z.string() })), // those the sessions here are in, by name: what there is to join
});
export type FleetRead = z.infer<typeof FleetReadSchema>;

// A line at sminos's door: `done`, it stands (`already`: it stood before, and nothing was sent for it); `passed`, sminos handed it on and has not said yet; `unknown`, no answer came
export const ChannelOutcomeSchema = z.strictObject({ is: z.enum(['done', 'passed', 'refused', 'unknown']), words: z.string().max(1_000), already: z.literal(true).optional() });
export type ChannelOutcome = z.infer<typeof ChannelOutcomeSchema>;

// Where the person put a session by hand: in the team of `lead`, or on its own, in the block `block`. Sessions are named as
// the index names them (../ipc/schema/triage.ts), this machine's by its bare id.
export const SessionKeySchema = z.string().min(1).max(200).refine((key) => !key.startsWith('unbound:'));
export const StandSchema = z.strictObject({ lead: SessionKeySchema.nullable(), block: z.string().min(1).max(4_096) });
export type Stand = z.infer<typeof StandSchema>;
export const StandEntrySchema = z.strictObject({ session: SessionKeySchema, stand: StandSchema.nullable(), revision: z.number().int().positive() });
export type StandEntry = z.infer<typeof StandEntrySchema>;

/** "Where the work stands" as it was written for the person when they asked. */
export const WrittenSchema = z.strictObject({ session: SessionKeySchema, text: z.string().min(1).max(4_000), at: z.iso.datetime() });
export type Written = z.infer<typeof WrittenSchema>;
