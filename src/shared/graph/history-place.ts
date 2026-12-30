// A place in a conversation, and the window of history around it (RW10 X9;
// docs/doperpowers/specs/2026-12-30-rw10-g4-long-conversations-design.md, P1 to P3). A conversation is named by the
// engine's session id, whose transcript it is: an app session names another one after a `/clear`, and a fork holds its
// original's messages under their own ids. Which machine it is on goes beside a place, never in it.
import * as z from 'zod';
import { SessionEventSchema, type SessionEvent } from './events';
import { AppSessionIdSchema, EventIdSchema, MessageUuidSchema, SessionIdSchema } from './ids';

/** `block` and `words` say where in the message to land and what to mark; what they name may be gone and the place not. */
export const PlaceSchema = z.strictObject({
  conversation: SessionIdSchema,
  message: MessageUuidSchema,
  block: z.number().int().nonnegative().optional(),
  words: z.string().min(1).optional(),
});
export type Place = z.infer<typeof PlaceSchema>;

/**
 * Where a window ends, for the ask that goes on from there: the host's own, good for the `branch` it came with and not
 * read by anyone else.
 */
export const HistoryEdgeSchema = z.string().min(1).max(512).brand<'HistoryEdge'>();
export type HistoryEdge = z.infer<typeof HistoryEdgeSchema>;

/** The same limits as an older page's (`session.events`' `maxBytes`). */
export const HISTORY_WINDOW_MIN_ASK = 8 * 1024;
export const HISTORY_WINDOW_MAX_ASK = 1024 * 1024;

/** What a window is asked around, or on from which edge. */
export const HistoryFromSchema = z.union([
  z.strictObject({ end: z.literal(true) }),
  z.strictObject({ around: PlaceSchema.pick({ message: true, block: true, words: true }) }),
  z.strictObject({ on: HistoryEdgeSchema, branch: z.string().min(1) }), // around a Find match, inside a piece of text too
  z.strictObject({ before: HistoryEdgeSchema, branch: z.string().min(1) }),
  z.strictObject({ after: HistoryEdgeSchema, branch: z.string().min(1) }),
]);
export type HistoryFrom = z.infer<typeof HistoryFromSchema>;

/**
 * Whose history: a conversation, or, from a caller that holds only an app session (a notification from before places
 * named their conversation), the one that session is in now and no other. `exact`: that conversation alone, never the one
 * it went on in; a machine's own endpoint sets it, which has judged the right to that one, whatever its peer asked with.
 */
export const HistoryOfSchema = z.union([z.strictObject({ conversation: SessionIdSchema, exact: z.literal(true).optional() }), z.strictObject({ appSessionId: AppSessionIdSchema })]);
export type HistoryOf = z.infer<typeof HistoryOfSchema>;

/** Part of an event's text, where the whole is past the answer's bound: characters `[from, to)` of `of`. */
export const HistoryPieceSchema = z.strictObject({
  event: EventIdSchema,
  from: z.number().int().nonnegative(),
  to: z.number().int().positive(),
  of: z.number().int().positive(),
});
export type HistoryPiece = z.infer<typeof HistoryPieceSchema>;

/** What a piece indexes, in UTF-16 units like String.slice. No separator between a prompt's text blocks. */
export function pieceText(event: SessionEvent): string | null {
  if (event.kind === 'subagent.message' || event.kind === 'peer.message' || event.kind === 'notice.posted') return event.text;
  if (event.kind === 'user.message') {
    if (typeof event.content === 'string') return event.content;
    return event.content.map((block) => block.type === 'text' && typeof block.text === 'string' ? block.text : '').join('');
  }
  if (event.kind !== 'assistant.block.complete') return null;
  const { block } = event;
  const text = block.type === 'thinking' ? block.thinking : block.type === 'text' ? block.text : null;
  return typeof text === 'string' ? text : null;
}

/** One spelling for a piece and for the pieces joined. A signature belongs to a whole thought, not a part. */
export function withPieceText(event: SessionEvent, text: string): SessionEvent {
  if (event.kind === 'subagent.message' || event.kind === 'peer.message' || event.kind === 'notice.posted') return { ...event, text };
  // A bash prompt repeats the command in `bash`; a part is text, never a command of its own.
  if (event.kind === 'user.message') return { ...event, content: text, bash: null };
  if (event.kind === 'assistant.block.complete') return { ...event, block: event.block.type === 'thinking' ? { type: 'thinking', thinking: text } : { type: 'text', text } };
  throw new TypeError('not a text event');
}

/**
 * Consecutive history: the current branch's messages, each once, in order. `before` is null at the beginning.
 * At the end, `end` is true and `after` still names the edge: ask there again to read what has arrived since.
 * A client joins an answer only to one of the same `branch`.
 */
export const HistoryStretchSchema = z.strictObject({
  is: z.literal('window'),
  conversation: SessionIdSchema, // which one answered: another than was asked for where the engine continued it there
  branch: z.string().min(1),
  events: z.array(SessionEventSchema),
  pieces: z.array(HistoryPieceSchema).optional(),
  omitted: z.array(z.strictObject({ event: EventIdSchema, bytes: z.number().int().positive(), picture: z.number().int().nonnegative().optional(), digest: z.string().regex(/^[a-f0-9]{64}$/).optional() })).optional(), // a result, picture or file past the bound
  before: HistoryEdgeSchema.nullable(),
  after: HistoryEdgeSchema.nullable(),
  end: z.boolean(), // nothing is written past this window's last event
  // whether the session is there; one that ended has nothing to go back to, and says when
  session: z.union([z.strictObject({ is: z.literal('there'), appSessionId: AppSessionIdSchema.nullable() }), z.strictObject({ is: z.literal('ended'), at: z.string().nullable(), title: z.string().nullable() })]),
});
export type HistoryStretch = z.infer<typeof HistoryStretchSchema>;

/** Why a place comes to nothing where it was asked for (P2's table). The tab and listings decide moved-on and elsewhere. */
export const PlaceGoneSchema = z.strictObject({
  is: z.literal('gone'),
  why: z.enum(['rewound', 'replaced', 'absent', 'not-here', 'cleaned']),
});
export type PlaceGone = z.infer<typeof PlaceGoneSchema>;

const historyStates = [
  PlaceGoneSchema,
  z.strictObject({ is: z.literal('reading'), share: z.number().min(0).max(1) }), // being read for the first time: ask again
  z.strictObject({ is: z.literal('stale') }), // the edge or its branch is no longer the host's: ask `around` what is on screen
  z.strictObject({ is: z.literal('unread') }), // readable by the asker, and in no folder this host reads
  z.strictObject({ is: z.literal('unavailable') }), // not to be read, not there, or not sure: never told apart
] as const;
export const HistoryAnswerSchema = z.union([HistoryStretchSchema, ...historyStates]);
export type HistoryAnswer = z.infer<typeof HistoryAnswerSchema>;

/** The capability an endpoint lists once it serves `history.window` (P9). */
export const PLACES_CAPABILITY = 'rl2.places';
export const PLACES_ENDED_CAPABILITY = 'rl2.places.ended';
export const PLACES_FIND_CAPABILITY = 'rl2.places.find';

// P7. A window's edge can start a search. A search's next edge carries on in the same
// direction. A match's edge opens a window on that occurrence, not the first of those words.
export const HistoryFindFromSchema = z.union([
  z.strictObject({ end: z.literal(true) }),
  z.strictObject({ branch: z.string().min(1), edge: HistoryEdgeSchema }),
  z.strictObject({ branch: z.string().min(1), place: PlaceSchema.pick({ message: true, block: true, words: true }) }),
]);
export const HistoryMatchSchema = PlaceSchema.extend({
  edge: HistoryEdgeSchema,
  // Pieces and edges count source units. The drawing's start and end omit Markdown syntax.
  source: z.strictObject({ from: z.number().int().nonnegative(), to: z.number().int().positive() }),
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
});
export const HistorySearchSchema = z.strictObject({
  is: z.literal('searched'),
  conversation: SessionIdSchema,
  branch: z.string().min(1),
  match: HistoryMatchSchema.nullable(),
  share: z.number().min(0).max(1),
  next: HistoryEdgeSchema,
  done: z.boolean(),
});
export type HistorySearch = z.infer<typeof HistorySearchSchema>;
export const HistoryFindAnswerSchema = z.union([HistorySearchSchema, ...historyStates]);
export type HistoryFindAnswer = z.infer<typeof HistoryFindAnswerSchema>;
