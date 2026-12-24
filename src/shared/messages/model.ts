// The Messages page's shapes and its one rule (docs/doperpowers/specs/2026-12-24-messages-page-design.md): what this
// Mac's sessions told the person, by project. The spine answers them (src/services/messages/service.ts), the page server
// passes them on as JSON, and the page holds each answer to its schema before it uses it.
import * as z from 'zod';
import type { SessionRecord } from '../graph/session';
import { lastWord } from '../triage/facts';
import { QUIET_MS } from '../triage/place';

const At = z.iso.datetime();
/** Whether a message can be read is counted for as long as a session may be silent before the app puts it away. */
export const UNREAD_MS = QUIET_MS;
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
export const MessagesOpenSchema = z.strictObject({ session: z.string().min(1).max(200) });

// ---- the rule ---------------------------------------------------------------------------------------------------------

const ms = (at: string | null | undefined): number => {
  const time = at == null ? Number.NaN : Date.parse(at);
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
};

type Read = Pick<SessionRecord, 'archived' | 'lastSeen' | 'person' | 'readAhead'>;
export interface Told { key: string; kind: 'message' | 'question'; at: number; answered: boolean }

/** The person's last word on the session: they looked at it, prompted it, or were at its terminal. */
export const metAt = ({ lastSeen, person }: Pick<Read, 'lastSeen' | 'person'>): number => Math.max(ms(lastSeen.at), ms(person?.promptAt), ms(person?.presentAt));

/**
 * Which of what a session told the person they have not read. The journal's time is when sminos wrote a message down,
 * seconds and at worst minutes after it was said, so one read live in the app can be stamped after the look: a message
 * counts only while the app too holds the session to have said something since.
 */
export function unreadOf(record: Read, now: number): (told: Told) => boolean {
  if (record.archived) return () => false;
  const met = metAt(record);
  const owes = record.person === undefined || ms(lastWord(record.person)?.at) > met;
  const ahead = new Set(record.readAhead);
  return ({ key, kind, at, answered }) => at > now - UNREAD_MS && at > met && !ahead.has(key) && (kind === 'question' ? !answered : owes);
}
