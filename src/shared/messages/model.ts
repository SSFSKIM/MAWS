// The Messages page's shapes and its one rule (docs/doperpowers/specs/2026-12-24-messages-page-design.md): what this
// Mac's sessions told the person, by project. The spine answers them (src/services/messages/service.ts), the page server
// passes them on as JSON, and the page holds each answer to its schema before it uses it.
import * as z from 'zod';
import { LINKED_KINDS } from '../attached-files/linked';
import { ProjectIdSchema } from '../graph/ids';
import type { SessionRecord } from '../graph/session';
import { QUIET_MS } from '../triage/place';

const At = z.iso.datetime();
export const PAGE = 40; // the messages one answer holds
export const READ_MAX = 200; // the messages one mark names

export const MessagesProjectSchema = z.strictObject({
  id: z.string().min(1), // sminos's project id
  name: z.string().nullable(), // null: the sessions that belong to no project
  unread: z.number().int().nonnegative(),
  lastAt: At,
  // moves whenever a message, a read mark, an answer or a session's name of the project does: a tab reads it again then
  stamp: z.string(),
});
export type MessagesProject = z.infer<typeof MessagesProjectSchema>;
export const MessagesOverviewSchema = z.strictObject({ projects: z.array(MessagesProjectSchema) }); // the last spoken first
export type MessagesOverview = z.infer<typeof MessagesOverviewSchema>;

// A reply of the person's to a message, sent from where it is listed (the spec's "Replying")
const ReplyKeySchema = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
export const ToldReplySchema = z.strictObject({
  key: ReplyKeySchema, // the press's own: the same one sent again is the same reply
  at: At,
  text: z.string(),
  // `sent`: sminos has it, for a session that runs or is being started. `held`: sminos keeps it until the session runs
  // again (`why`, in its words). `unsure`: it may not have arrived. One on its way is not listed
  state: z.enum(['sent', 'held', 'unsure']),
  why: z.string().nullable(),
  undelivered: z.literal(true).optional(), // with `unsure`, which is all a reader of an earlier build makes of it: it never arrived, and `why`
});
export type ToldReply = z.infer<typeof ToldReplySchema>;

export const ToldMessageSchema = z.strictObject({
  id: z.string().min(1), // the journal's own number
  kind: z.enum(['message', 'question']),
  session: z.strictObject({ id: z.string().min(1), app: z.string().min(1).nullable(), title: z.string() }), // the engine's id, and MAWS's record where it has one
  at: At,
  text: z.string(),
  choices: z.array(z.string()),
  unread: z.boolean(),
  answer: z.string().nullable(), // a question's, once it has one
  open: z.enum(['sheet', 'session']).nullable(), // where a question still waits: on the session's sheet, or in the session itself
  replies: z.array(ToldReplySchema).min(1).optional(), // the person's, oldest first; absent with none
});
export type ToldMessage = z.infer<typeof ToldMessageSchema>;
export const MessagesPageSchema = z.strictObject({ messages: z.array(ToldMessageSchema), more: z.boolean() }); // newest first
export type MessagesPage = z.infer<typeof MessagesPageSchema>;

// What the person read: the messages named, or every one of the project up to the newest the tab knew (`through`)
export const MessagesReadSchema = z.union([
  z.strictObject({ project: z.string().min(1).max(200), ids: z.array(z.string().regex(/^[1-9]\d{0,15}$/)).min(1).max(READ_MAX) }),
  z.strictObject({ project: z.string().min(1).max(200), through: At }),
]);
export type MessagesRead = z.infer<typeof MessagesReadSchema>;
// The app's Inbox (docs/doperpowers/specs/2026-12-25-inbox-design.md) files a message as the app files its session: under
// sminos's project where a folder of the app is known to be it, else under the session's own folder (`folder`), since
// sminos has one project for every folder that is no repository. `id` names either, and is what a list and a mark ask by.
export const InboxPlaceSchema = MessagesProjectSchema.extend({ folder: ProjectIdSchema.nullable() });
export type InboxPlace = z.infer<typeof InboxPlaceSchema>;
export const InboxOverviewSchema = z.strictObject({
  projects: z.array(InboxPlaceSchema), // the last spoken first
  // the sessions with something unread, by MAWS's bare record id: what a row, a team and a count over some of them say
  sessions: z.array(z.strictObject({ app: z.string().min(1), project: z.string().min(1), unread: z.number().int().positive(), through: At })).optional(), // `through`: its newest; absent, a service of an older build
});
export type InboxOverview = z.infer<typeof InboxOverviewSchema>;
// Two of them can be one row of the app's, so it asks for several at once; null is every one
export const MessagesProjectsSchema = z.array(z.string().min(1).max(200)).max(1_000).nullable();
// The messages of these sessions alone, or of every other: a list is parted before it is paged, so members of teams, however
// much they say, never stand before a lead (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Messages")
export const MessagesWithinSchema = z.strictObject({ sessions: z.array(z.string().min(1).max(200)).max(10_000), listed: z.boolean() });
export type MessagesWithin = z.infer<typeof MessagesWithinSchema>;
export const MessagesMarkSchema = z.union([
  z.strictObject({ ids: z.array(z.string().regex(/^[1-9]\d{0,15}$/)).min(1).max(READ_MAX) }),
  z.strictObject({ projects: z.array(z.strictObject({ id: z.string().min(1).max(200), through: At })).min(1).max(1_000), within: MessagesWithinSchema.optional() }), // each up to the newest the window knew of it
]);
export type MessagesMark = z.infer<typeof MessagesMarkSchema>;
export type FiledMessage = ToldMessage & { project: string }; // the place's id
export interface MessagesList { messages: FiledMessage[]; more: boolean } // newest first

export const REPLY_MAX = 20_000; // in UTF-16 units: with its quote, under what sminos takes (64 KiB)
export const MessageReplySchema = z.strictObject({ message: z.string().regex(/^[1-9]\d{0,15}$/), key: ReplyKeySchema, text: z.string().max(REPLY_MAX).refine((text) => text.trim() !== '') });
export type MessageReply = z.infer<typeof MessageReplySchema>;
export const MessageRepliedSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), reply: ToldReplySchema }),
  z.strictObject({ ok: z.literal(false), why: z.string().min(1) }), // nothing was sent, and why, in words for the person
]);
export type MessageReplied = z.infer<typeof MessageRepliedSchema>;
/** What became of a press, as a surface knows it. `unsure`: it left, and no answer came. `unreached`: this time nobody was asked, which says nothing of an earlier press. */
export type ReplyAnswer = MessageReplied | 'unsure' | { ok: false; why: string; unreached: true };
/** A question that still waits is answered as one: words beside it would leave it open. */
export const takesReply = ({ kind, answer }: Pick<ToldMessage, 'kind' | 'answer'>): boolean => kind === 'message' || answer !== null;

export const MessagesOpenSchema = z.strictObject({ session: z.string().min(1).max(200) });

// A file a message links (docs/doperpowers/specs/2026-12-25-page-files-design.md), asked for by the message and the
// link's path as the window's click reads it; its bytes are had at `url`, which is the page server's own and lasts as long
// as the pairing and its place among a browser's latest
export const MessageFileAskedSchema = z.strictObject({ message: z.string().regex(/^[1-9]\d{0,15}$/), path: z.string().min(1).max(4096) });
export const MessageFileSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), name: z.string().min(1), kind: z.enum(LINKED_KINDS), bytes: z.number().int().nonnegative(), changedAt: At, url: z.string().regex(/^\/media\/[\w-]{43}$/) }),
  z.strictObject({ ok: z.literal(false), why: z.enum(['gone', 'folder', 'failed']) }), // no such file or no link of that message's; a folder; not read now
]);
export type MessageFile = z.infer<typeof MessageFileSchema>;

// ---- read here ---------------------------------------------------------------------------------------------------------

/** The person's replies to a message that never arrived: each makes it unread again, whatever was read of it before. */
export const undeliveredTo = ({ replies = [] }: { replies?: readonly Pick<ToldReply, 'key' | 'undelivered'>[] }): string[] => replies.flatMap(({ key, undelivered }) => (undelivered === true ? [key] : []));
type Marked = Pick<ToldMessage, 'id' | 'replies'>;
/** What a surface keeps of the messages read on it, so that an answer already on its way does not show them unread again:
 * a message's id, and the replies to it known by then not to have arrived. */
export const markHere = (marked: Set<string>, message: Marked): void => void [message.id, ...undeliveredTo(message)].forEach((each) => marked.add(each));
export const readHere = (marked: ReadonlySet<string>, message: Marked): boolean => marked.has(message.id) && undeliveredTo(message).every((key) => marked.has(key));

// ---- the rule ---------------------------------------------------------------------------------------------------------

const ms = (at: string | null | undefined): number => {
  const time = at == null ? Number.NaN : Date.parse(at);
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
};

/** The word of `PersonFacts.words` that a message's key is of: its call, or for one written into a reply (sminos's `<row>#<n>`), the reply's row. */
export const wordOf = (key: string): string => key.replace(/#\d+$/, '');

type Read = Pick<SessionRecord, 'archived' | 'pinned' | 'lastSeen' | 'person' | 'readAhead'>;
export interface Told { key: string; kind: 'message' | 'question'; at: number; answered: boolean }

/**
 * When the person last had what the session said in front of them there: at their newest prompt, or at its terminal. A
 * reply to one message is a prompt that read that message alone, sent from a list where the session's others may stand
 * unread, so the time before it stands (`repliedAfter`), and no less than what is `known` of it from elsewhere.
 */
export const spokeAt = (person: SessionRecord['person'], known: number): number =>
  Math.max(person?.repliedAfter === undefined ? ms(person?.promptAt) : Math.max(ms(person.repliedAfter), known), ms(person?.presentAt));

/** The person's last act on the session as a whole: they looked at it, prompted it, or were at its terminal. */
export const metAt = ({ lastSeen, person }: Pick<Read, 'lastSeen' | 'person'>, known: number): number => Math.max(ms(lastSeen.at), spokeAt(person, known));

/** A session the person put away, by archiving it or by its three days of silence (`movedAt`, its last sign). */
export const putAway = ({ archived, pinned }: Pick<Read, 'archived' | 'pinned'>, movedAt: number, now: number): boolean => archived || (!pinned && movedAt + QUIET_MS <= now);

/**
 * Which of what a session told the person they have not read: said since they last met it, and not read on the page. A
 * session they put away has none, by archiving it or by its three days of silence (`movedAt`, its last sign), as in the app.
 *
 * `at`, the journal's time, is when sminos wrote the message down, mostly a second after it was said and at worst hours.
 * One read live in the app can so be stamped after the look, and the transcript's own time (`words`) settles it. Where the
 * transcript has not been read that far, the message counts: unread once too often rather than never seen.
 */
export function unreadOf(record: Read, movedAt: number, now: number, known = Number.NEGATIVE_INFINITY): (told: Told) => boolean {
  if (putAway(record, movedAt, now)) return () => false;
  const met = metAt(record, known);
  const read = new Set(record.readAhead);
  const words = new Map(record.person?.words?.map(({ id, at }) => [id, ms(at)]));
  return ({ key, kind, at, answered }) => !read.has(key) && !(kind === 'question' && answered) && (words.get(wordOf(key)) ?? at) > met;
}
