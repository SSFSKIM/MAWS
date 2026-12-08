// The lines the page signs (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G8 and G10): a
// channel act written through FV2's guards (`isActLine`, the door's set 3), its `session` the one the row drew, and a
// reply as H5's MS10 has it, refused before anything is signed where the door would refuse it. Pure.
import { isReplyLine, REPLY_ACT, REPLY_TEXT_MAX, type ReplyLine } from '@shared/message-store/reply';
import { isActLine, THREAD_ACT_FLOOR, type ActLine } from './acts';

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/** Why the words door would refuse a reply's text, or null: empty, past `REPLY_TEXT_MAX` characters as the set counts
 *  them, or holding a lone surrogate. */
export function replyTextRefusal(text: string): 'empty' | 'too-long' | 'surrogate' | null {
  if (text.trim() === '') return 'empty';
  if (LONE_SURROGATE.test(text)) return 'surrogate';
  return [...text].length > REPLY_TEXT_MAX ? 'too-long' : null;
}

/** MS10's line: `{ v: 1, key, act: 'reply', session, text }`; null where the text is refused, or the door's own guard
 *  refuses the line (a session or a key that is no uuid). */
export function replyLine(key: string, session: string, text: string): ReplyLine | null {
  const line: ReplyLine = { v: 1, key, act: REPLY_ACT, session, text };
  return replyTextRefusal(text) === null && isReplyLine(line) ? line : null;
}

/** An act's fields, less the two every line has. */
export type ActFields = ActLine extends infer L ? (L extends ActLine ? Omit<L, 'v' | 'key'> : never) : never;

/** An act's line as the door takes it; null where its fields are not the door's (a thread or a session that is no
 *  uuid, a name out of bounds): the act is then not offered. */
export function actLine(fields: ActFields, key: string): ActLine | null {
  const line = { v: 1, key, ...fields };
  return isActLine(line) ? line : null;
}

/** Whether a machine's channel door takes an act on a thread: its status says set 3 or above (G10). */
export const takesThreadActs = (set: number | null): boolean => set !== null && set >= THREAD_ACT_FLOOR;
/** Whether it takes a pin and an unpin: a door of any set. */
export const takesPins = (set: number | null): boolean => set !== null && set >= 1;
