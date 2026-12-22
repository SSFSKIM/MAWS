// A message as a record of the hosted store, the `message` kind (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md,
// MS4 and MS6; Interfaces, "The record and the notice"): one message a session sent the owner, as the endpoint's journal
// keeps it (src/endpoint/message/journal.ts), its envelope placing it in its stream and carrying its notice for a day
// from its journaling. Which streams are sent, under whose owners, and when, are the kind's (src/endpoint/message/).
//
// A message never changes once journaled, so a record is a function of the journaled message, whose it is and the
// moment of the read: only the notice comes and goes, by that moment.
//
// Pure: no Node builtin and no DOM, so a page can read a body with `MessageBodySchema`.
import * as z from 'zod';
import { isStoreName, STORE_KINDS, type MemberId, type StoreNotice, type StoreRecord, type StoreWhose } from 'org-protocol';
import { cutUnits, NOTICE_LINE_MAX } from './notice';

export const MESSAGE_KIND = STORE_KINDS.message;
/** A message is kept thirty days from its time, on the machine and at the hub. */
export const MESSAGE_KEPT_MS = 30 * 86_400_000;
/** The messages the journal keeps of one project, the oldest dropped: the channel's journal's own bound. */
export const MESSAGE_KEPT_MAX = 2_000;
/** A message's notice id: an id need only be its own within one record, and the constant says the cause. */
export const MESSAGE_NOTICE_ID = 'bold-italic';
/** MS6: how long from its journaling a message carries its notice. */
export const MESSAGE_NOTICE_MS = 86_400_000;
/** What a message's `from` is cut to (the notice's `alias`, `isStoreNotice`): UTF-16 units. */
export const MESSAGE_FROM_MAX = 64;

/** A `message` record's body. `from`: the alias that sent it, empty where the event named none; `src`: the event's own, a tool call's id or a span's. */
export type MessageBody = { v: 1; project: string; session: string; from: string; text: string; at: string; src: string | null };

/** A body as the kind sends it and a page reads it, closed. */
export const MessageBodySchema = z.strictObject({
  v: z.literal(1),
  project: z.string().refine((value) => isStoreName(value, 64)),
  session: z.string().refine((value) => isStoreName(value, 128)),
  from: z.string().max(MESSAGE_FROM_MAX),
  text: z.string().min(1),
  at: z.iso.datetime(),
  src: z.string().nullable(),
});

/** One message as the journal keeps it. `journaled`: when it was first taken. `notice`: MS6's, decided once; null: none. */
export type JournaledMessage = {
  project: string;
  writer: string;
  seq: number;
  session: string;
  from: string;
  text: string;
  at: string;
  src: string | null;
  journaled: string;
  notice: { line: string; alias?: string } | null;
};

/**
 * MS17: a kept reply's body, the owner's words as pressed (`reply.key` the press's key, `reply.at` the time the hub
 * recorded it). Closed, beside `MessageBodySchema`; told from a `MessageBody` by `reply`.
 */
export type ReplyBody = { v: 1; project: string; session: string; reply: { key: string; at: string; text: string } };

/** A kept reply's body as the kind sends it and a page reads it, closed. */
export const ReplyBodySchema = z.strictObject({
  v: z.literal(1),
  project: z.string().refine((value) => isStoreName(value, 64)),
  session: z.string().refine((value) => isStoreName(value, 128)),
  reply: z.strictObject({ key: z.string().min(1), at: z.iso.datetime(), text: z.string().min(1) }),
});

/** One reply as the journal keeps it (MS17); `writer` is the stream's (`<session writer>~<audience digest>`), `member` its replier. */
export type JournaledReply = { project: string; writer: string; seq: number; session: string; member: MemberId; key: string; at: string; text: string; journaled: string };

/** `<project>/<writer>/<seq>`, as H0's fixture names a message. */
export function messageId(at: { project: string; writer: string; seq: number }): string {
  return `${at.project}/${at.writer}/${at.seq}`;
}

/** MS4's envelope and body; the notice only within `MESSAGE_NOTICE_MS` of `journaled` at `now`. Passes isStoreRecord. */
export function messageRecord(message: JournaledMessage, whose: StoreWhose, now: number): StoreRecord {
  const { project, writer, seq, session, from, text, at, src, journaled } = message;
  const fresh = message.notice !== null && now - Date.parse(journaled) < MESSAGE_NOTICE_MS;
  const notice: StoreNotice | undefined = fresh ? { id: MESSAGE_NOTICE_ID, line: message.notice!.line, ...(message.notice!.alias !== undefined && { alias: message.notice!.alias }) } : undefined;
  const body: MessageBody = { v: 1, project, session, from, text, at, src };
  return {
    envelope: {
      v: 1,
      kind: MESSAGE_KIND,
      id: messageId(message),
      stream: { project, writer, seq },
      whose,
      lapses: new Date(Date.parse(at) + MESSAGE_KEPT_MS).toISOString(),
      bytes: [],
      ...(notice !== undefined && { notice }),
    },
    body,
  };
}

/**
 * MS17's envelope and body: the replier its one owner, kept thirty days from the press's recorded time, never a
 * notice. Passes isStoreRecord.
 */
export function replyRecord(reply: JournaledReply): StoreRecord {
  const { project, writer, seq, session, member, key, at, text } = reply;
  const body: ReplyBody = { v: 1, project, session, reply: { key, at, text } };
  return {
    envelope: {
      v: 1,
      kind: MESSAGE_KIND,
      id: messageId(reply),
      stream: { project, writer, seq },
      whose: { of: 'session', session, project, owners: [member] },
      lapses: new Date(Date.parse(at) + MESSAGE_KEPT_MS).toISOString(),
      bytes: [],
    },
    body,
  };
}

/** What a page can still say of a message too large to send: the notice's line, else the text's first line that is not blank, cut, else `Message`. */
export function messageStub(record: StoreRecord): { title: string; state: string } {
  const notice = record.envelope.notice?.line;
  const reply = record.body.reply as { text?: unknown } | undefined; // MS17: a kept reply's words
  const text = typeof record.body.text === 'string' ? record.body.text : typeof reply?.text === 'string' ? reply.text : '';
  const first = text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '');
  return { title: notice ?? (first === undefined ? 'Message' : cutUnits(first, NOTICE_LINE_MAX)), state: 'message' };
}
