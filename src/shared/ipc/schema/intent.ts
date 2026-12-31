// RW6 (docs/doperpowers/specs/2026-12-27-rw6-operations-design.md, "An intention, and its attempts"; its record as built:
// 2026-12-27-rw6-intent-report.md): what a person sent, from the press to its end. Main keeps the record
// (src/main/intents/) and alone changes it; every window reads the same one.
//
// `to` is the session's address as a window names it (`<ref>/<id>` for another machine's), a plain string: main answers
// these commands whatever machine it names, so no address in them is lowered or routed.
import * as z from 'zod';
import { CommandResultEnvelopeSchema } from '../errors';
import type { CommandSpec } from './common';
import { SessionSpawnInputSchema } from './session';
import { MachineRefSchema } from '../../machine/ref';

export const INTENT_KINDS = ['message', 'stop', 'answer'] as const;
/**
 * - `ready`: nothing of it can have left this Mac's main process;
 * - `out`: written down, and it may have left: only asked about until its end is known;
 * - `taken`: a terminal has it, and it is not in the conversation yet;
 * - `landed`: the session has it (its queue, its engine or its conversation);
 * - `not-sent`: nothing ran and nothing will;
 * - `unknown`: nobody can say. Its end, unless its terminal says later what became of it;
 * - `waits`: the person chose to have it sent when its machine is back, and nothing of it has left ("Messages that wait";
 *   2026-12-28-rw6-wait-report.md);
 * - `asks`: it waited and came back: whether it goes is the person's to say again.
 */
export const INTENT_STANDS = ['ready', 'out', 'taken', 'landed', 'not-sent', 'unknown', 'waits', 'asks'] as const;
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
  why: z.string().nullable(), // `not-sent`, `unknown`, `asks`: the whole sentence
  code: z.string().nullable(), // a refusal's code, for the surface that acts on it (`uploads-refused`, `not-running`)
  press: z.number().int(), // which press of it this is: 1, and one more with each Send again
  hidden: z.boolean(), // dismissed: drawn nowhere, and kept only until its terminal has said what became of it and its draft is cleared
  after: z.boolean(), // asked to go after the running turn, not into it
  doubt: z.boolean(), // an earlier attempt of these words may have arrived
  ...WordsShape,
  less: z.boolean(), // its files are in the session already: these words are what is left, though its stored draft still holds the files
  draft: z.string().nullable(), // the version (`updatedAt`) of the stored draft that holds exactly these words
  messageUuid: z.string().nullable(), // `landed`: its row in the conversation, where the session named one
  queueId: z.string().nullable(), // `landed`: its row in the session's queue
  waitable: z.boolean(), // `not-sent`: it may be chosen to wait, if its words are text alone (the window's to say)
  until: z.number().nullable(), // `waits`: when its wait ends
  back: z.boolean(), // `asks`, `not-sent`: it waited and didn't go, and the person hasn't decided yet; its session shows it from outside
  seen: z.boolean(), // `landed`: a window has it in the conversation or the queue; the record waits only for its draft's clear
  request: z.string().nullable(), // an answer's request, and which raise of it was on screen (the one its answer was bound to)
  appearance: z.string().nullable(),
  lane: z.enum(['A', 'B']).nullable(), // a Stop's or an answer's: a terminal session's (A) or an app session's
});
export type Intent = z.infer<typeof IntentSchema>;

/** The commands a person's message goes as. */
export const INTENT_SENDS = ['session.send', 'session.steer', 'laneA.send', 'laneA.command', 'laneA.media'] as const;
export type IntentSend = (typeof INTENT_SENDS)[number];

/**
 * RW9 F6: a chat's start on another machine, by the New chat tab it was pressed in (src/main/intents/starts.ts).
 * - `going`: pressed, or on its way; only asked about once it may have left (`asking`: its machine can't be reached now, or
 *   is being asked after a restart);
 * - `started`: the chat is there (`session`), and its first message is still where it was written, under `message` from now on;
 * - `not-started`: nothing runs, and nothing will; `why`: its folder's own word (a FolderReason), the machine's or the link's (`words`: as main says it);
 * - `unknown`: nobody can say. Only the person starts another.
 */
export const ChatStartSchema = z.strictObject({
  tab: z.string().min(1),
  machine: MachineRefSchema,
  name: z.string(), // the machine's, for words
  message: IdSchema,
  pressedAt: z.number(),
  stands: z.enum(['going', 'started', 'not-started', 'unknown']),
  asking: z.boolean(),
  cut: z.boolean(), // its message doesn't go by itself any more: the page or the app ended, or the machine was away too long
  session: z.string().nullable(),
  why: z.strictObject({ from: z.enum(['folder', 'machine', 'link']), reason: z.string(), words: z.string().optional() }).nullable(),
});
export type ChatStart = z.infer<typeof ChatStartSchema>;
const ChatStartInputSchema = ChatStartSchema.pick({ tab: true, machine: true, name: true, message: true, pressedAt: true }).extend({ spawn: SessionSpawnInputSchema });
export type ChatStartInput = z.infer<typeof ChatStartInputSchema>;
const ofTab = z.strictObject({ tab: z.string().min(1) });

const one = z.strictObject({ id: IdSchema });
/** The uuids of the last rows the window was given of the conversation, as it was pressed; empty where it has none, null where it isn't given any. */
export const ROWS_MAX = 200;
const RowsSchema = z.array(z.string()).max(ROWS_MAX).nullable();
// What a person does with a line is done to the press the line shows; one that has another by now is another window's.
// `press`: the press the caller was given, by `intent.begin` or `intent.again`. One that is no longer the record's, or was
// handed over already, changes nothing: each press is one message at most, whichever run of a window comes late.
const given = { id: IdSchema, press: z.number().int() };
// A remote terminal's caption, kept in memory before the files can go. Null: the files are the entire message.
const RemainingSchema = z.strictObject({ text: z.string(), doc: z.unknown() });
export type Remaining = z.infer<typeof RemainingSchema>;

export const commands = {
  // The press. `files`: some of it goes up by itself first, over operations of its own that outlast a short loss. `draft` is the version these words are, or are about to be, stored under: named here before that save goes
  // (`stored`: it was answered). A press of a version that already has a record joins it: its `id` is the answer, and the
  // window sends nothing (`joined`). A refusal at the press travels with the answer: intent.changed can arrive later.
  'intent.begin': {
    input: z.strictObject({ id: IdSchema, to: z.string().min(1), pressedAt: z.number(), conversation: z.string().nullable(), draft: z.string().nullable(), stored: z.boolean(), after: z.boolean(), files: z.boolean(), rows: RowsSchema, ...WordsShape }),
    output: z.strictObject({ id: IdSchema, joined: z.boolean(), press: z.number().int(), refused: z.string().optional() }),
    owner: 'main',
  },
  // Something of it goes into the session before its text does (a file to a terminal of this Mac): written down first, and
  // from here it can't be cancelled. False: it was taken back, and nothing may go.
  'intent.start': { input: z.strictObject(given), output: z.strictObject({ started: z.boolean() }), owner: 'main' },
  // The message, as the command it is; answers that command's own result at its end, however late. The record says the rest.
  // RW10 G2: `resume`, the person said to start the session a person had stopped on its machine (Resume & send).
  'intent.send': { input: z.strictObject({ ...given, name: z.enum(INTENT_SENDS), input: z.unknown(), remaining: RemainingSchema.nullable().optional(), resume: z.literal(true).optional() }), output: CommandResultEnvelopeSchema, owner: 'main' },
  // False: it had already gone out; or, with `why`, this Mac couldn't write that down, and the message goes on waiting. One
  // that `waits` is not taken back but stays, `not-sent`, with its words.
  'intent.cancel': { input: z.strictObject(given), output: z.strictObject({ won: z.boolean(), why: z.string().optional() }), owner: 'main' },
  // The window ends one it did not hand over: `back`, its words are where they were pressed and nothing is left to say;
  // `landed`, all of it was files, which are in; `not-sent` and `unknown` with `why`, the whole sentence. A
  // `not-sent` one takes another sentence this way too.
  'intent.end': { input: z.strictObject({ ...given, is: z.enum(['back', 'landed', 'not-sent', 'unknown']), why: z.string().optional(), code: z.string().optional() }), output: z.void(), owner: 'main' },
  // Send again, a new press on a `not-sent`, `unknown` or `asks` one: the first taker gets it `ready` and sends it.
  'intent.again': { input: z.strictObject({ ...given, pressedAt: z.number(), conversation: z.string().nullable(), rows: RowsSchema }), output: z.strictObject({ won: z.boolean(), press: z.number().int() }), owner: 'main' },
  // "Send when X is back", of a `waitable` one: `goes` is the text that would be sent. True once it waits, on the disk.
  'intent.wait': { input: z.strictObject({ ...given, goes: z.string().min(1) }), output: z.strictObject({ won: z.boolean() }), owner: 'main' },
  // Edit and Dismiss, of a `not-sent`, `unknown`, `waits` or `asks` one, and Dismiss of a `taken` one; the first taker's. Edit ends it. Dismiss hides it
  // (`hidden`), and it ends once nothing is left to hear of it and its draft is cleared. One whose words are on this Mac's
  // disk stays there, drawn nowhere, until the window that won its Edit has them in its box (`intent.boxed`). `why` as Cancel's.
  'intent.close': { input: z.strictObject({ ...given, as: z.enum(['edit', 'dismiss']) }), output: z.strictObject({ won: z.boolean(), why: z.string().optional() }), owner: 'main' },
  'intent.boxed': { input: one, output: z.void(), owner: 'main' },
  // A window has a `landed` one in the conversation or the queue, or its current view says there is no row to come.
  'intent.seen': { input: one, output: z.void(), owner: 'main' },
  // What became of the stored draft its words are: `of` names the version this is said of, and nothing changes where the
  // record names another by now. `draft`: the version that holds them instead, or null, said only once the store has
  // answered that this one is gone from it. `stored`: whether the store is known to hold it. And the words: read back from
  // the draft after a quit, or what is left of them once its files are in the session (`less`, from then on).
  'intent.words': { input: z.strictObject({ id: IdSchema, of: z.string().optional(), draft: z.string().nullable().optional(), stored: z.boolean().optional(), text: z.string().optional(), doc: z.unknown().optional(), less: z.literal(true).optional(), remaining: RemainingSchema.optional() }), output: z.void(), owner: 'main' },
  'intent.list': { input: z.void(), output: z.strictObject({ intents: z.array(IntentSchema) }), owner: 'main' },
  // RW9 F6: the press of Send in a chat not started yet that is to run on another machine. Joins the start the tab has.
  'intent.startChat': { input: ChatStartInputSchema, output: z.strictObject({ joined: z.boolean() }), owner: 'main' },
  // Of a `started` one: one page moves the words into the chat (`won`), and sends them there (`sends`) or leaves them in its box.
  'intent.startTake': { input: ofTab, output: z.strictObject({ won: z.boolean(), sends: z.boolean() }), owner: 'main' },
  // Its words are in the chat, or the person has heard that nothing was started: its record goes.
  'intent.startOver': { input: ofTab, output: z.void(), owner: 'main' },
  'intent.starts': { input: z.void(), output: z.strictObject({ starts: z.array(ChatStartSchema) }), owner: 'main' },
  // Whether this window holds words for a session that are stored nowhere else: they stand apart from another device's draft.
  'intent.unkept': { input: z.strictObject({ to: z.string().min(1), held: z.boolean() }), output: z.void(), owner: 'main' },
} as const satisfies Record<`intent.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  // `sameDoc`: its `doc` (whole attachments) is the one said last, left out here as null
  'intent.changed': z.strictObject({ intent: IntentSchema, sameDoc: z.boolean() }),
  'intent.gone': z.strictObject({ id: IdSchema }),
  'intent.startChanged': z.strictObject({ start: ChatStartSchema }),
  'intent.startGone': ofTab,
} as const satisfies Record<`intent.${string}`, z.ZodType>;
