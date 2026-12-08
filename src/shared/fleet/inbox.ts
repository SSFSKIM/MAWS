// The message inbox as Fleet View reads it (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md,
// G5, G6 and G8; the composite's D5): every part's `message` records as conversations, one a session on one machine,
// with what is unread by the hub's marks, which unread message asks something of the owner, the owner's own kept
// replies, and how far a mark may move. Pure.
//
// - A conversation is one session's message streams on one machine (a stream names its session and no thread). It is
//   named from the session's record where the part holds one, else from its newest message's sender (R38's opt-out).
// - Unread is the store's: a message whose number is past its stream's mark. A stream of the owner's own replies (H5's
//   MS17, a body with `reply`) is never unread and counts nowhere.
// - "Needs you" is H5's own reader of a body (`messageNotice`), the push's rule; a stub, which has no text, takes it only
//   where its envelope carries the notice.
// - A mark is one number a stream that never lowers, so it moves only along the unbroken run of unread messages, oldest
//   first, whose ends have each been on screen (G6).
import { isStoreStub, type StoreRead, type StoreStub } from 'org-protocol';
import { messageNotice } from '@shared/message-store/notice';
import { MESSAGE_KEPT_MS, MessageBodySchema, ReplyBodySchema } from '@shared/message-store/records';
import type { StoreMachine } from '@shared/store-host/host';
import type { FleetPart, FleetStream } from './parts';
import { fleetSessions, type FleetSession } from './view';

export type InboxMessage = {
  id: string;
  project: string;
  writer: string;
  seq: number;
  at: string;
  /** The alias that sent it; empty where the event named none. */
  from: string;
  /** Its Markdown; null for a stub, whose body is not here. */
  text: string | null;
  /** A message too large to send: what the machine could still say of it. */
  stub: { title: string } | null;
  /** It asks something of the owner: bold italics, by H5's reader. */
  asks: boolean;
  unread: boolean;
};

/** One of the owner's replies as the store keeps it for them (MS17). */
export type KeptReply = { id: string; key: string; at: string; text: string };

export type StreamMark = { project: string; writer: string; seq: number };

export type Conversation = {
  key: string;
  part: FleetPart;
  machine: StoreMachine;
  session: string;
  name: string;
  project: string | null;
  /** The session's record, where the part holds one. */
  record: FleetSession | null;
  /** Oldest first. */
  messages: InboxMessage[];
  replies: KeptReply[];
  unread: number;
  needsYou: boolean;
  /** The newest message's time, or the newest reply's. */
  newest: string;
  streams: FleetStream[];
};

export const conversationKey = (machine: string, session: string) => `${machine}\n${session}`;

/** What H5's reader says of a body, kept by the record's digest: a message never changes, and a long one costs a parse. */
const asked = new Map<string, boolean>();
function asksOf(read: StoreRead, text: string): boolean {
  let held = asked.get(read.digest);
  if (held === undefined) {
    held = messageNotice(text) !== null;
    if (asked.size > 5_000) asked.clear();
    asked.set(read.digest, held);
  }
  return held;
}

/** A stub's time: a message lapses `MESSAGE_KEPT_MS` after it was written (H5's MS4), which is all its envelope says. */
const stubTime = (read: StoreRead): string => new Date(read.envelope.lapses === null ? 0 : Date.parse(read.envelope.lapses) - MESSAGE_KEPT_MS).toISOString();

const byTime = (a: { at: string; seq?: number }, b: { at: string; seq?: number }) => Date.parse(a.at) - Date.parse(b.at) || (a.seq ?? 0) - (b.seq ?? 0);

/** Every conversation the parts hold, newest first. */
export function readInbox(parts: readonly FleetPart[]): Conversation[] {
  const sessions = new Map(fleetSessions(parts).map((s) => [conversationKey(s.machine.ref, s.session), s]));
  const out = new Map<string, Conversation>();
  for (const part of parts) {
    const marks = new Map(part.streams.map((s) => [`${s.project}\n${s.writer}`, s]));
    for (const read of part.messages) {
      const at = read.envelope.stream;
      if (at === undefined) continue;
      const stream = marks.get(`${at.project}\n${at.writer}`);
      const reply = ReplyBodySchema.safeParse(read.body);
      const body = reply.success ? null : MessageBodySchema.safeParse(read.body);
      const stub: StoreStub | null = isStoreStub(read.body) ? read.body : null;
      const session = reply.success ? reply.data.session : body?.success ? body.data.session : (stream?.session ?? (read.envelope.whose.of === 'session' ? read.envelope.whose.session : null));
      if (session === null || (!reply.success && !body?.success && stub === null)) continue;
      const key = conversationKey(part.machine.ref, session);
      let conversation = out.get(key);
      if (conversation === undefined) {
        const record = sessions.get(key) ?? null;
        conversation = { key, part, machine: part.machine, session, name: record?.alias ?? '', project: record?.project ?? null, record, messages: [], replies: [], unread: 0, needsYou: false, newest: '', streams: [] };
        out.set(key, conversation);
      }
      if (reply.success) {
        conversation.replies.push({ id: read.envelope.id, key: reply.data.reply.key, at: reply.data.reply.at, text: reply.data.reply.text });
        continue;
      }
      if (stream !== undefined && !conversation.streams.includes(stream)) conversation.streams.push(stream);
      const unread = at.seq > (stream?.mark ?? 0);
      const message: InboxMessage = body?.success
        ? { id: read.envelope.id, project: at.project, writer: at.writer, seq: at.seq, at: body.data.at, from: body.data.from, text: body.data.text, stub: null, asks: asksOf(read, body.data.text), unread }
        : { id: read.envelope.id, project: at.project, writer: at.writer, seq: at.seq, at: stubTime(read), from: '', text: null, stub: { title: stub!.title }, asks: read.envelope.notice !== undefined, unread };
      conversation.messages.push(message);
      if (body?.success && conversation.project === null) conversation.project = body.data.project;
    }
  }
  const conversations = [...out.values()].filter((c) => c.messages.length > 0 || c.replies.length > 0);
  for (const c of conversations) {
    c.messages.sort(byTime);
    c.replies.sort(byTime);
    c.unread = c.messages.filter((m) => m.unread).length;
    c.needsYou = c.messages.some((m) => m.unread && m.asks);
    const last = c.messages.at(-1);
    const lastReply = c.replies.at(-1);
    c.newest = [last?.at, lastReply?.at].filter((t): t is string => t !== undefined).sort().at(-1) ?? '';
    if (c.name === '') c.name = [...c.messages].reverse().find((m) => m.from !== '')?.from || 'A session';
  }
  return conversations.sort((a, b) => Date.parse(b.newest) - Date.parse(a.newest) || (a.key < b.key ? -1 : 1));
}

/** How many conversations hold an unread message: Messages' number (R36). */
export const unreadConversations = (conversations: readonly Conversation[]): number => conversations.filter((c) => c.unread > 0).length;

/**
 * The marks the page may write once `seen` (message ids whose ends have been on screen while the page was visible and
 * focused): for each stream, the last of the unbroken run of its unread messages, oldest first, each of them seen, where
 * that is past the stream's mark. Never past a message not seen (G6).
 */
export function marksToWrite(conversation: Conversation, seen: ReadonlySet<string>): StreamMark[] {
  const out: StreamMark[] = [];
  for (const stream of conversation.streams) {
    const unread = conversation.messages.filter((m) => m.project === stream.project && m.writer === stream.writer && m.unread).sort((a, b) => a.seq - b.seq);
    let upTo: number | null = null;
    for (const message of unread) {
      if (!seen.has(message.id)) break;
      upTo = message.seq;
    }
    if (upTo !== null && upTo > (stream.mark ?? 0)) out.push({ project: stream.project, writer: stream.writer, seq: upTo });
  }
  return out;
}

/** "Mark all read": every stream with a number past its mark, marked to its last. */
export function marksForAll(conversations: readonly Conversation[]): Array<StreamMark & { machine: string }> {
  return conversations.flatMap((c) => c.streams.filter((s) => s.to > (s.mark ?? 0) && c.messages.some((m) => m.writer === s.writer && m.project === s.project && m.unread)).map((s) => ({ machine: c.machine.ref, project: s.project, writer: s.writer, seq: s.to })));
}
