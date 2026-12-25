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
export const InboxOverviewSchema = z.strictObject({ projects: z.array(InboxPlaceSchema) }); // the last spoken first
export type InboxOverview = z.infer<typeof InboxOverviewSchema>;
// Two of them can be one row of the app's, so it asks for several at once; null is every one
export const MessagesProjectsSchema = z.array(z.string().min(1).max(200)).max(1_000).nullable();
export const MessagesMarkSchema = z.union([
  z.strictObject({ ids: z.array(z.string().regex(/^[1-9]\d{0,15}$/)).min(1).max(READ_MAX) }),
  z.strictObject({ projects: z.array(z.strictObject({ id: z.string().min(1).max(200), through: At })).min(1).max(1_000) }), // each up to the newest the window knew of it
]);
export type MessagesMark = z.infer<typeof MessagesMarkSchema>;
export type FiledMessage = ToldMessage & { project: string }; // the place's id
export interface MessagesList { messages: FiledMessage[]; more: boolean } // newest first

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

// ---- the rule ---------------------------------------------------------------------------------------------------------

const ms = (at: string | null | undefined): number => {
  const time = at == null ? Number.NaN : Date.parse(at);
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
};

/** The word of `PersonFacts.words` that a message's key is of: its call, or for one written into a reply (sminos's `<row>#<n>`), the reply's row. */
export const wordOf = (key: string): string => key.replace(/#\d+$/, '');

type Read = Pick<SessionRecord, 'archived' | 'pinned' | 'lastSeen' | 'person' | 'readAhead'>;
export interface Told { key: string; kind: 'message' | 'question'; at: number; answered: boolean }

/** The person's last act on the session: they looked at it, prompted it, or were at its terminal. */
export const metAt = ({ lastSeen, person }: Pick<Read, 'lastSeen' | 'person'>): number => Math.max(ms(lastSeen.at), ms(person?.promptAt), ms(person?.presentAt));

/**
 * Which of what a session told the person they have not read: said since they last met it, and not read on the page. A
 * session they put away has none, by archiving it or by its three days of silence (`movedAt`, its last sign), as in the app.
 *
 * `at`, the journal's time, is when sminos wrote the message down, mostly a second after it was said and at worst hours.
 * One read live in the app can so be stamped after the look, and the transcript's own time (`words`) settles it. Where the
 * transcript has not been read that far, the message counts: unread once too often rather than never seen.
 */
export function unreadOf(record: Read, movedAt: number, now: number): (told: Told) => boolean {
  if (record.archived || (!record.pinned && movedAt + QUIET_MS <= now)) return () => false;
  const met = metAt(record);
  const read = new Set(record.readAhead);
  const words = new Map(record.person?.words?.map(({ id, at }) => [id, ms(at)]));
  return ({ key, kind, at, answered }) => !read.has(key) && !(kind === 'question' && answered) && (words.get(wordOf(key)) ?? at) > met;
}
