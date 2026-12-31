// The owner's acts on the hosted Messages page (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md, section
// 3), as presses of kind `inbox`: `read`, which names the messages they read; `reply`, whose one line is the words
// door's (../message-store/reply.ts) and whose `record` is the name of the message it answers; and `file`, which asks for
// a file a message links (./file.ts) and names no record, since a page of before reads a press that names a message as a
// reply. The page makes them here and the Mac reads them here (src/endpoint/inbox/kind.ts, src/endpoint/rl10/press.ts).
//
// Pure: no Node builtin and no DOM.
import type { Press, PressLine } from 'org-protocol';
import { isReplyLine, REPLY_ACT, type ReplyLine } from '../message-store/reply';
import { INBOX_KIND, isMessageName } from './records';

export const READ_ACT = 'read';
export const FILE_ACT = 'file';
const FILE_PATH_MAX = 4_096;
/** The messages one press names: with their receipt, well within the store's bounds on both. */
export const INBOX_READ_MAX = 1_000;

export type ReadLine = { v: 1; key: string; act: 'read'; names: string[] };
/** A `read`'s receipt: the messages marked, so a page made after the hub dropped the press's lines still knows them. */
export type ReadReceipt = { v: 1; key: string; act: 'read'; read: string[] };
/** `path`: the link as the message holds it, which is what the Mac looks for among the message's own links. */
export type FileLine = { v: 1; key: string; act: 'file'; message: string; path: string };
export type InboxAct = { act: 'read'; line: ReadLine } | { act: 'file'; line: FileLine } | { act: 'reply'; line: ReplyLine; message: string };

const isNames = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.length <= INBOX_READ_MAX && value.every(isMessageName) && new Set(value).size === value.length;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const exactly = (value: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

const isReadLine = (value: unknown): value is ReadLine => isObject(value) && exactly(value, ['v', 'key', 'act', 'names']) && value.v === 1 && typeof value.key === 'string' && value.act === READ_ACT && isNames(value.names);
const isFileLine = (value: unknown): value is FileLine =>
  isObject(value) && exactly(value, ['v', 'key', 'act', 'message', 'path']) && value.v === 1 && typeof value.key === 'string' && value.act === FILE_ACT && isMessageName(value.message) && typeof value.path === 'string' && value.path !== '' && value.path.length <= FILE_PATH_MAX;

/** What a press of the kind asks; null for one out of shape. */
export function inboxActOf(press: Pick<Press, 'kind' | 'record' | 'bound' | 'lines' | 'bytes'>): InboxAct | null {
  if (press.kind !== INBOX_KIND || press.bound !== null || press.bytes.length !== 0 || press.lines.length !== 1) return null;
  const [line] = press.lines as unknown[];
  if (press.record === null) return isReadLine(line) ? { act: 'read', line } : isFileLine(line) ? { act: 'file', line } : null;
  return isMessageName(press.record) && isReplyLine(line) ? { act: 'reply', line, message: press.record } : null;
}

/** The names an answered `read` marked; none for any other receipt. */
export const readIn = (receipt: Record<string, unknown>): string[] => (receipt.act === READ_ACT && Array.isArray(receipt.read) ? receipt.read.filter(isMessageName) : []);

/** What the page presses (`PressAct`, ../store-client/press.ts), less the machine. */
export interface InboxPress { kind: typeof INBOX_KIND; record: string | null; bound: null; lines: PressLine[]; bytes: [] }

/** The messages read, in as many presses as they take. */
export function readPresses(names: readonly string[]): InboxPress[] {
  const all = [...new Set(names)];
  const presses: InboxPress[] = [];
  for (let from = 0; from < all.length; from += INBOX_READ_MAX) {
    const line: ReadLine = { v: 1, key: crypto.randomUUID(), act: READ_ACT, names: all.slice(from, from + INBOX_READ_MAX) };
    presses.push({ kind: INBOX_KIND, record: null, bound: null, lines: [line], bytes: [] });
  }
  return presses;
}

/** Asks for the file `message` links by `path`. */
export function filePress(message: string, path: string): InboxPress {
  const line: FileLine = { v: 1, key: crypto.randomUUID(), act: FILE_ACT, message, path };
  return { kind: INBOX_KIND, record: null, bound: null, lines: [line], bytes: [] };
}

/** A reply to `message`, for the engine session its head showed: `text` is what the session will read. */
export function replyPress(message: string, session: string, text: string): InboxPress {
  const line: ReplyLine = { v: 1, key: crypto.randomUUID(), act: REPLY_ACT, session, text };
  return { kind: INBOX_KIND, record: message, bound: null, lines: [line], bytes: [] };
}
