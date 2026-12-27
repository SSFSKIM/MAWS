// RW6 (docs/doperpowers/specs/2026-12-27-rw6-operations-design.md, "An intention, and its attempts"; its record as built:
// 2026-12-27-rw6-intent-report.md): what a person sent, from the press to its end. Main keeps the record
// (src/main/intents/) and alone changes it; every window reads the same one.
//
// `to` is the session's address as a window names it (`<ref>/<id>` for another machine's), a plain string: main answers
// these commands whatever machine it names, so no address in them is lowered or routed.
import * as z from 'zod';
import { CommandResultEnvelopeSchema } from '../errors';
import type { CommandSpec } from './common';

export const INTENT_KINDS = ['message', 'stop', 'answer'] as const;
/**
 * - `ready`: nothing of it can have left this Mac's main process;
 * - `out`: written down, and it may have left: only asked about until its end is known;
 * - `taken`: a terminal has it, and it is not in the conversation yet;
 * - `landed`: the session has it (its queue, its engine or its conversation);
 * - `not-sent`: nothing ran and nothing will;
 * - `unknown`: nobody can say. Final.
 */
export const INTENT_STANDS = ['ready', 'out', 'taken', 'landed', 'not-sent', 'unknown'] as const;
export type IntentStands = (typeof INTENT_STANDS)[number];

const IdSchema = z.uuid();
/** The composer's document, opaque here, with its plain text beside it; null when no one holds the words any more. */
const WordsShape = { text: z.string().nullable(), doc: z.unknown() };

export const IntentSchema = z.strictObject({
  id: IdSchema,
  kind: z.enum(INTENT_KINDS),
  to: z.string().min(1),
  machine: z.string().nullable(), // the other machine's name; null: a session of this Mac's
  pressedAt: z.number(),
  stands: z.enum(INTENT_STANDS),
  asking: z.boolean(), // `out`: its machine is being asked whether it came
  hold: z.enum(['panel', 'stalled']).nullable(), // `taken`: what the terminal says it waits for
  why: z.string().nullable(), // `not-sent`, `unknown`: the whole sentence
  code: z.string().nullable(), // a refusal's code, for the surface that acts on it (`uploads-refused`, `not-running`)
  doubt: z.boolean(), // an earlier attempt of these words may have arrived
  ...WordsShape,
  draft: z.string().nullable(), // the version (`updatedAt`) of the stored draft that holds exactly these words
  messageUuid: z.string().nullable(), // `landed`: its row in the conversation, where the session named one
  queueId: z.string().nullable(), // `landed`: its row in the session's queue
  seen: z.boolean(), // `landed`: a window has it in the conversation or the queue; the record waits only for its draft's clear
  request: z.string().nullable(), // an answer's request
});
export type Intent = z.infer<typeof IntentSchema>;

/** The commands a person's message goes as. */
export const INTENT_SENDS = ['session.send', 'session.steer', 'laneA.send', 'laneA.command'] as const;
export type IntentSend = (typeof INTENT_SENDS)[number];

const one = z.strictObject({ id: IdSchema });

export const commands = {
  // The press. `draft` is the version these words are, or are about to be, stored under: named here before that save goes
  // (`stored`: it was answered). A press of a version that already has a record joins it: its `id` is the answer, and the
  // window sends nothing (`joined`).
  'intent.begin': {
    input: z.strictObject({ id: IdSchema, to: z.string().min(1), pressedAt: z.number(), conversation: z.string().nullable(), draft: z.string().nullable(), stored: z.boolean(), ...WordsShape }),
    output: z.strictObject({ id: IdSchema, joined: z.boolean() }),
    owner: 'main',
  },
  // Something of it goes into the session before its text does (a file to a terminal of this Mac): written down first, and
  // from here it can't be cancelled. False: it was taken back, and nothing may go.
  'intent.start': { input: one, output: z.strictObject({ started: z.boolean() }), owner: 'main' },
  // The message, as the command it is; answers that command's own result at its end, however late. The record says the rest.
  'intent.send': { input: z.strictObject({ id: IdSchema, name: z.enum(INTENT_SENDS), input: z.unknown() }), output: CommandResultEnvelopeSchema, owner: 'main' },
  // False: it had already gone out.
  'intent.cancel': { input: one, output: z.strictObject({ won: z.boolean() }), owner: 'main' },
  // The window ends one it sent nothing of: `why` null, the box has the words again and nothing is left to say; else it
  // stands `not-sent` with that sentence, holding `text` and `doc` where only part of it is left to send.
  'intent.end': { input: z.strictObject({ id: IdSchema, why: z.string().nullable(), code: z.string().optional(), text: z.string().optional(), doc: z.unknown().optional() }), output: z.void(), owner: 'main' },
  // Send again, a new press on a `not-sent` or `unknown` one: the first taker gets it `ready` and sends it.
  'intent.again': { input: z.strictObject({ id: IdSchema, pressedAt: z.number() }), output: z.strictObject({ won: z.boolean() }), owner: 'main' },
  // Edit and Dismiss: ends a `not-sent`, `unknown` or `taken` one. The first taker's.
  'intent.close': { input: one, output: z.strictObject({ won: z.boolean() }), owner: 'main' },
  // A window has a `landed` one in the conversation or the queue, or its current view says there is no row to come.
  'intent.seen': { input: one, output: z.void(), owner: 'main' },
  // Which stored draft its words are now (null: none any more: cleared, or another version is kept there), whether that
  // save was answered, and the words, read back from the draft after a quit.
  'intent.words': { input: z.strictObject({ id: IdSchema, draft: z.string().nullable().optional(), stored: z.boolean().optional(), text: z.string().optional(), doc: z.unknown().optional() }), output: z.void(), owner: 'main' },
  'intent.list': { input: z.void(), output: z.strictObject({ intents: z.array(IntentSchema) }), owner: 'main' },
  // Whether this window holds words for a session that are stored nowhere else: they stand apart from another device's draft.
  'intent.unkept': { input: z.strictObject({ to: z.string().min(1), held: z.boolean() }), output: z.void(), owner: 'main' },
} as const satisfies Record<`intent.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  // `sameDoc`: its `doc` (whole attachments) is the one said last, left out here as null
  'intent.changed': z.strictObject({ intent: IntentSchema, sameDoc: z.boolean() }),
  'intent.gone': z.strictObject({ id: IdSchema }),
} as const satisfies Record<`intent.${string}`, z.ZodType>;
