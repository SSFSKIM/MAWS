import * as z from 'zod';
import { MessageUuidSchema } from '../graph/ids';

// What a transcript says between its session and the person (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md,
// "The facts it needs"; src/engine-host/fs/person-facts.ts). `v`, the rule that read it: a summary without these facts, or
// with an older rule's, is read again, so an index an older build wrote to is made whole at the next scan.
// The whole summary comes with that reading, so a mended rule of another of its fields (4: the first prompt) raises it too.
// 5: an answer the turn went on from is no word to the person, a turn that ended is timed by its last answer, dismissing
// a sheet's questions answers none of them, and a program's session is known as one at any age.
// 7: each word to the person is told, not the newest alone (`words`). 8: a subagent's message to the person is one of the
// session's, and their reply to it says that they were there. (6 was each of them alone, in the builds before they met.)
// 9: an error is over once the agent answered again, whoever it answered, and a file not read to its start says so (`cut`).
// 10: the newest answer to the person is told apart from what else was said to them (`answered`).
// 11: framed human chat, even without a quote, says nothing about what the person saw in the session.
export const PERSON_FACTS_VERSION = 11;
const MomentSchema = z.strictObject({ uuid: MessageUuidSchema, at: z.string() });
export const PersonFactsSchema = z.strictObject({
  v: z.number().int(),
  promptAt: z.string().nullable(), // the person's newest prompt, a steer or a queued one included
  // Present where that prompt came through sminos as a human message (including a reply from Messages), or was an older
  // quoted reply. It read nothing else the session had said: when, before such replies, they had last prompted it otherwise or been
  // at its terminal; null where the reading did not reach that
  repliedAfter: z.string().nullable().optional(),
  presentAt: z.string().nullable(), // the newest local command typed at its terminal since (`/model`, `/exit`): they were there, and asked nothing
  addressed: MomentSchema.nullable(), // the newest message to the person since that prompt, or the answer that ended a turn of theirs
  // The newest answer that ended a turn of theirs since that prompt, settled as `addressed` is: what a member of a team is
  // raised for, where its messages are not (./place.ts). Absent: this file does not say, or an older build read it.
  answered: MomentSchema.nullable().optional(),
  // Every such word since that prompt, oldest first, `addressed` the last of them; absent when there is none. Where the
  // prompt was a reply to one message (`repliedAfter`), those since the prompt before such replies. A message goes
  // by the id of the call that sent it, any other by its row's: a message can be read alone, on the Messages page, and the
  // rest are still unread then. The newest WORDS_MAX of them.
  words: z.array(z.strictObject({ id: z.string(), at: z.string() })).min(1).max(200).optional(),
  // Present only while the file cannot say whether a turn of theirs is over: its newest answer, which a Stop hook may
  // still send the turn on from. Nothing may ever follow it (an SDK session writes no end), so whoever reads it asks
  // whether the turn runs.
  answer: MomentSchema.optional(),
  error: MomentSchema.nullable(), // a turn's error with no prompt of the person's and no answer of the agent's since
  // null: the facts are known; else a word to the person may lie at or before this time that the reading did not find: the
  // file goes further back than it looks, or a turn ended here whose opening another file holds (a session moved midway)
  unsure: z.string().nullable(),
  // Present only where `unsure` stands for no more than this: the file goes further back than the reading looked, and no
  // prompt of the person's was met. A session written to that much since is not placed by what may lie there.
  cut: z.literal(true).optional(),
  errorUnsure: z.string().optional(), // no longer written or read (rule 9); a machine of an older build still sends it
  script: z.boolean(), // a program's session, which nobody typed in after its first prompt
});
export type PersonFacts = z.infer<typeof PersonFactsSchema>;
export const WORDS_MAX = 200;
/** When the newest word to the person was said that is not among `read`, those they read on the Messages page. */
export function unreadWordAt(person: PersonFacts | undefined, read: readonly string[] = []): string | null {
  if (person?.words === undefined || read.length === 0) return person?.addressed?.at ?? null;
  const seen = new Set(read);
  return person.words.findLast(({ id }) => !seen.has(id))?.at ?? null;
}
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
