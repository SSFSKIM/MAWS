// The door's lines a surface builds, and the check of a line as it came (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md
// §7, P10). A surface sends a line as `lineText` writes it, compact and in B1's §3 order, and sends the same text again
// for a line it did not hear answered: the door keeps every line's first verdict by its key, and answers the same
// line again with it. The service hands the door each line as the text it was given, never one written again from its
// parse, so `readLine` only reads a copy: whether the text is exactly the compact form of its own parse (which a
// fraction, an exponent, a repeated member, an escape the serializer would not write or stray white space fails),
// whether its strings are well formed, and whether it is a line a surface may send.
import type * as z from 'zod';
import { hasLoneSurrogate } from '@shared/sheet/text';
import { BoardActLineSchema, BoardTellLineSchema, TELL_KEYS_MAX, type BoardActLine, type BoardTellLine } from './model';

export { TELL_KEYS_MAX };

/** The door takes at most this many lines in one call. */
export const BOARD_ACT_MAX = 50;

type Line<A extends BoardActLine['act']> = Extract<BoardActLine, { act: A }>;
type Fields<A extends BoardActLine['act']> = Omit<Line<A>, 'v' | 'act'>;

/** The human's Done, with the revision the card showed, the note (`""` for none) and the wake choice (null: none shown). */
export const doneLine = ({ key, task, revision, text, wake }: Fields<'done'>): Line<'done'> => ({ v: 1, key, act: 'done', task, revision, text, wake });
/** The human's Decline, with the revision the card showed and the reason, which must say something. */
export const declineLine = ({ key, task, revision, text, wake }: Fields<'decline'>): Line<'decline'> => ({ v: 1, key, act: 'decline', task, revision, text, wake });
/** The human's comment; a comment is never refused as stale, so it names no revision. */
export const commentLine = ({ key, task, text, wake }: Fields<'comment'>): Line<'comment'> => ({ v: 1, key, act: 'comment', task, text, wake });
/** The human opened the card drawn from the snapshot `seq`: "Updated" is cleared up to it. */
export const seenLine = ({ key, task, seq }: Fields<'seen'>): Line<'seen'> => ({ v: 1, key, act: 'seen', task, seq });
/**
 * The human's Reopen of a closed task (the set's version 6; B6's W11), with the revision the closed card showed and the
 * reason (`""` for none); no wake. Sent only where a read on the present connection said the door takes one.
 */
export const reopenLine = ({ key, task, revision, text }: Fields<'reopen'>): Line<'reopen'> => ({ v: 1, key, act: 'reopen', task, revision, text });

/**
 * MAWS's waker's `tell` (B3's §20): the door is asked to send the board's notice for `keys`, outcomes of `task`, to
 * `session`, the task's target the waker brought up or found running.
 */
export const tellLine = (key: string, task: string, session: string, keys: readonly string[]): BoardTellLine => ({ v: 1, key, act: 'tell', task, session, keys: [...keys] });

/**
 * The compact text a line is sent as, its members in B1's §3 order (B6's §23 for a reopen) whatever order the object
 * holds them in: a surface's five acts, and the waker's `tell`.
 */
export function lineText(line: BoardActLine | BoardTellLine): string {
  switch (line.act) {
    case 'tell':
      return JSON.stringify({ v: line.v, key: line.key, act: line.act, task: line.task, session: line.session, keys: line.keys });
    case 'done':
    case 'decline':
      return JSON.stringify({ v: line.v, key: line.key, act: line.act, task: line.task, revision: line.revision, text: line.text, wake: line.wake });
    case 'comment':
      return JSON.stringify({ v: line.v, key: line.key, act: line.act, task: line.task, text: line.text, wake: line.wake });
    case 'seen':
      return JSON.stringify({ v: line.v, key: line.key, act: line.act, task: line.task, seq: line.seq });
    case 'reopen':
      return JSON.stringify({ v: line.v, key: line.key, act: line.act, task: line.task, revision: line.revision, text: line.text });
  }
}

// Every string of a parsed value, its members' names among them, holds no lone surrogate.
function wellFormed(value: unknown): boolean {
  if (typeof value === 'string') return !hasLoneSurrogate(value);
  if (Array.isArray(value)) return value.every(wellFormed);
  if (typeof value === 'object' && value !== null) return Object.entries(value).every(([name, member]) => !hasLoneSurrogate(name) && wellFormed(member));
  return true;
}

/**
 * The line a text is, for the service to read and never to send: null unless the text is exactly the compact
 * serialization of its own parse, its strings are well formed, and its parse is a `done`, a `decline`, a `comment`, a
 * `seen` or a `reopen` of the pin's closed shape.
 */
export function readLine(text: string): BoardActLine | null {
  return readAs(text, BoardActLineSchema);
}

/**
 * The `tell` line a text is, by readLine's rule and one more: the text is `lineText`'s own output for the line, its
 * members in the pin's order, so that the bytes the waker sends again are the bytes a reader of them would write.
 */
export function readTellLine(text: string): BoardTellLine | null {
  const line = readAs(text, BoardTellLineSchema);
  return line !== null && lineText(line) === text ? line : null;
}

function readAs<T>(text: string, schema: z.ZodType<T>): T | null {
  // It never throws: the flat shape is checked before anything walks or writes the parse again, so a deeply nested
  // value is refused by the schema and never reaches a recursion; and the whole check is caught besides.
  try {
    if (hasLoneSurrogate(text)) return null;
    const parsed: unknown = JSON.parse(text);
    const line = schema.safeParse(parsed);
    if (!line.success || JSON.stringify(parsed) !== text || !wellFormed(parsed)) return null;
    return line.data;
  } catch {
    return null;
  }
}
