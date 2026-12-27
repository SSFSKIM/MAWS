// The hosted store's `inbox` kind (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md, section 2): what a Mac's
// Messages page shows, as records of the store, a wire format between builds. The Mac makes them
// (src/services/messages/inbox.ts) and Fleet Web reads them; nothing between reads a body.
//
// Two sorts, told apart by `is` and by the id's first part, each of one UTC day of when a message was said:
//   head   one a project and day: which messages there are and how each stands, and no word of one
//   text   one a session, project and day: the words, by the message's name
// Either is split into parts where it grows large, so a day can have several of each. A head names the text records that
// hold a message's words (`words`); those of one message can lie in more than one of them, and are put together again
// by `wordsIn`. The two arrive apart: a text record can lack a message its head names, or hold one no head does, until
// the other is read again. What is read is not held to its exact keys, so a later build may add one.
//
// Pure: no Node builtin and no DOM.
import * as z from 'zod';
import { ToldReplySchema } from '../messages/model';

export const INBOX_KIND = 'inbox';
/** Moved when a build makes other records of the same messages, so what the hub holds is made again. */
export const INBOX_PROJECTION = 1;
/** A message is at the hub at most this long after it was said, the Mac off or on. */
export const INBOX_KEPT_MS = 30 * 86_400_000;

/** A message's name: which message is meant, the same whenever the Mac's index is made again. It says nothing of where words go. */
export const isMessageName = (value: unknown): value is string => typeof value === 'string' && /^m[A-Za-z0-9_-]{21}$/.test(value);
const NameSchema = z.string().refine(isMessageName);
const At = z.iso.datetime();
const DaySchema = z.string().regex(/^\d{4}-\d\d-\d\d$/);

/** A reply of the owner's: its press's or its own key, when it was sent, and what became of it, as the Mac's own page says it. */
export const InboxReplySchema = ToldReplySchema.omit({ text: true }).strip();
export type InboxReply = z.infer<typeof InboxReplySchema>;

export const InboxMessageSchema = z.object({
  name: NameSchema,
  session: z.number().int().nonnegative(), // its place in the head's `sessions`
  kind: z.enum(['message', 'question']),
  at: At,
  unread: z.boolean(),
  answered: z.boolean(), // a question's: its answer is among its words
  // where a question still waits: in the session itself, or on a sheet, by the sheet's own session
  open: z.union([z.object({ in: z.literal('session') }), z.object({ in: z.literal('sheet'), sheet: z.string().min(1) })]).nullable(),
  replies: z.array(InboxReplySchema).optional(), // the owner's, oldest first; absent with none
  words: z.array(z.string().min(1)).min(1), // the text records that hold its words, by id
});
export type InboxMessage = z.infer<typeof InboxMessageSchema>;

export const InboxHeadSchema = z.object({
  v: z.literal(1),
  is: z.literal('head'),
  day: DaySchema,
  project: z.object({ id: z.string().min(1), name: z.string().nullable() }), // sminos's project, by the app's name; null: the sessions that belong to none
  sessions: z.array(z.object({ id: z.string().min(1).nullable(), title: z.string() })), // the engine session a reply now goes to, null where the Mac knows none; '' for no title
  messages: z.array(InboxMessageSchema).min(1), // oldest first
  older: z.literal(true).optional(), // the project has older messages, which are on the Mac alone
});
export type InboxHead = z.infer<typeof InboxHeadSchema>;

/** Words of one message, or some of them. `replies`: without those the Mac may not tell (more than one owner). */
export const InboxWordsSchema = z.object({
  name: NameSchema,
  text: z.string().optional(),
  choices: z.array(z.string()).optional(), // absent with none
  answer: z.string().optional(),
  replies: z.array(z.object({ key: z.string().min(1), text: z.string() })).optional(),
});
export type InboxWords = z.infer<typeof InboxWordsSchema>;
export const InboxTextSchema = z.object({ v: z.literal(1), is: z.literal('text'), day: DaySchema, words: z.array(InboxWordsSchema).min(1) });
export type InboxText = z.infer<typeof InboxTextSchema>;

/** Which sort a record is, from its id alone, before its body is read; null for neither. */
export const inboxSort = (id: string): 'head' | 'text' | null => (id.startsWith('head/') ? 'head' : id.startsWith('text/') ? 'text' : null);

export interface SaidWords { text: string; choices: string[]; answer: string | null; replies: ReadonlyMap<string, string> }

/** A message's words out of the text records read; null while its own text is in none of them. */
export function wordsIn(texts: readonly InboxText[], name: string): SaidWords | null {
  const found = texts.flatMap((text) => text.words.filter((words) => words.name === name));
  const text = found.find((words) => words.text !== undefined)?.text;
  if (text === undefined) return null;
  return {
    text,
    choices: found.find((words) => words.choices !== undefined)?.choices ?? [],
    answer: found.find((words) => words.answer !== undefined)?.answer ?? null,
    replies: new Map(found.flatMap((words) => words.replies ?? []).map((reply) => [reply.key, reply.text])),
  };
}
