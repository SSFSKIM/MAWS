import * as z from 'zod';
import { MessageUuidSchema } from '../graph/ids';

// What a transcript says between its session and the person (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md,
// "The facts it needs"; src/engine-host/fs/person-facts.ts). `v`, the rule that read it: a summary without these facts, or
// with an older rule's, is read again, so an index an older build wrote to is made whole at the next scan.
// The whole summary comes with that reading, so a mended rule of another of its fields (4: the first prompt) raises it too.
// 5: an answer the turn went on from is no word to the person, a turn that ended is timed by its last answer, dismissing
// a sheet's questions answers none of them, and a program's session is known as one at any age.
// 6: a subagent's message to the person is one of the session's, and their reply to it says that they were there.
export const PERSON_FACTS_VERSION = 6;
const MomentSchema = z.strictObject({ uuid: MessageUuidSchema, at: z.string() });
export const PersonFactsSchema = z.strictObject({
  v: z.number().int(),
  promptAt: z.string().nullable(), // the person's newest prompt, a steer or a queued one included
  presentAt: z.string().nullable(), // the newest local command typed at its terminal since (`/model`, `/exit`): they were there, and asked nothing
  addressed: MomentSchema.nullable(), // the newest message to the person since that prompt, or the answer that ended a turn of theirs
  // Present only while the file cannot say whether a turn of theirs is over: its newest answer, which a Stop hook may
  // still send the turn on from. Nothing may ever follow it (an SDK session writes no end), so whoever reads it asks
  // whether the turn runs.
  answer: MomentSchema.optional(),
  error: MomentSchema.nullable(), // a turn's error with no prompt of the person's since, whoever's turns followed it
  // null: the facts are known; else a word to the person may lie at or before this time that the reading did not find: the
  // file goes further back than it looks, or a turn ended here whose opening another file holds (a session moved midway)
  unsure: z.string().nullable(),
  // Present only while `error` is null and the reading cannot say whether one stands: a turn may have failed at or before
  // this time, in a part of the file further back than it looks. Absent: `error` null means that none stands.
  errorUnsure: z.string().optional(),
  script: z.boolean(), // a program's session, which nobody typed in after its first prompt
});
export type PersonFacts = z.infer<typeof PersonFactsSchema>;
/** The newest thing said to the person that is known of, whether or not its turn may still go on from it. */
export const lastWord = (person: PersonFacts | undefined): z.infer<typeof MomentSchema> | null => person?.answer ?? person?.addressed ?? null;

// How a session that a terminal or a background job holds stands, as its process says it in the engine's own files: its
// registry record's `status`, and its job's `tempo`. Such a session reports its requests to MAWS only through a live
// bridge; without one this is the only word of a wait. `waiting`: a dialog of the engine's is open there. `blocked`: the
// job says that it cannot go on without the person. `shell`: the turn is over and a background command runs. `unknown`:
// a live process that says nothing (an older engine, or a session on its way to another process).
export const HeldStateSchema = z.strictObject({
  state: z.enum(['busy', 'shell', 'idle', 'waiting', 'blocked', 'unknown']),
  since: z.string().nullable(), // since when, where the file says
  what: z.string().nullable(), // what it waits for, in the engine's words
});
export type HeldState = z.infer<typeof HeldStateSchema>;
export const heldWaits = (held: HeldState | null | undefined): held is HeldState => held?.state === 'waiting' || held?.state === 'blocked';
