// The door's lines a surface builds, and the check of a line as it came (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md
// §7, P10). A surface sends a line as `lineText` writes it, compact and in B1's §3 order, and sends the same text again
// for a line it did not hear answered: the door keeps every line's first verdict by its key, and answers the same
// line again with it. The service hands the door each line as the text it was given, never one written again from its
// parse, so `readLine` only reads a copy: whether the text is exactly the compact form of its own parse (which a
// fraction, an exponent, a repeated member, an escape the serializer would not write or stray white space fails),
// whether its strings are well formed, and whether it is a line a surface may send.
//
// The Task Board's B7 (M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32): a done, a decline and a
// comment may name staged files, written last and only where there is one, so a line with none is byte for byte the
// line it was before the set's version 7.
//
// The Task Board's B8 (M2; docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §38, §41): the human's `defer`, with
// the revision the card showed, the note, the day (null for no date) and the wake choice, and the `undefer`, naming the
// task alone. From the set's version 9 (M5, §43, §46), the human's `dismiss`, with the revision the card showed and the
// note, and no wake and no files.
//
// The hosted store's H8 (T7; docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 4): from the set's version
// 12 a `defer` and an `undefer` may name the deferral their card showed, null for none, written last and only where the
// line has it, so a line without is byte for byte the line it was.
import type * as z from 'zod';
import { hasLoneSurrogate } from '@shared/sheet/text';
import { BoardActLineSchema, BoardTellLineSchema, TELL_KEYS_MAX, type BoardActLine, type BoardTellLine } from './model';

export { TELL_KEYS_MAX };

/** The door takes at most this many lines in one call. */
export const BOARD_ACT_MAX = 50;

type Line<A extends BoardActLine['act']> = Extract<BoardActLine, { act: A }>;
type Fields<A extends BoardActLine['act']> = Omit<Line<A>, 'v' | 'act'>;

// A line's files where it has some, and nothing where it has none (B7): an empty list is never written
const filesOf = (files: LineFile[] | undefined): { files?: LineFile[] } => (files !== undefined && files.length > 0 ? { files: files.map(({ id, name }) => ({ id, name })) } : {});

/** What a line names of a staged file (the set's version 7): its id and the name the act gives it. */
export type LineFile = { id: string; name: string };

/**
 * The human's Done, with the revision the card showed, the note (`""` for none), the wake choice (null: none shown) and
 * the files staged for it, if any (B7).
 */
export const doneLine = ({ key, task, revision, text, wake, files }: Fields<'done'>): Line<'done'> => ({ v: 1, key, act: 'done', task, revision, text, wake, ...filesOf(files) });
/** The human's Decline, with the revision the card showed, the reason, which must say something, and its files (B7). */
export const declineLine = ({ key, task, revision, text, wake, files }: Fields<'decline'>): Line<'decline'> => ({ v: 1, key, act: 'decline', task, revision, text, wake, ...filesOf(files) });
/**
 * The human's comment; a comment is never refused as stale, so it names no revision. It says something, or carries a
 * file and may then say nothing (B7's Y13).
 */
export const commentLine = ({ key, task, text, wake, files }: Fields<'comment'>): Line<'comment'> => ({ v: 1, key, act: 'comment', task, text, wake, ...filesOf(files) });
/** The human opened the card drawn from the snapshot `seq`: "Updated" is cleared up to it. */
export const seenLine = ({ key, task, seq }: Fields<'seen'>): Line<'seen'> => ({ v: 1, key, act: 'seen', task, seq });
/**
 * The human's Reopen of a closed task (the set's version 6; B6's W11), with the revision the closed card showed and the
 * reason (`""` for none); no wake. Sent only where a read on the present connection said the door takes one.
 */
export const reopenLine = ({ key, task, revision, text }: Fields<'reopen'>): Line<'reopen'> => ({ v: 1, key, act: 'reopen', task, revision, text });
// The deferral a line was drawn over, where it names one (null: none was shown), and nothing where it does not (H8)
const deferralOf = (deferral: string | null | undefined): { deferral?: string | null } => (deferral === undefined ? {} : { deferral });

/**
 * The human's Defer (the set's version 8; B8's §38), with the revision the card showed, the note (`""` for none), the day
 * it returns as YYYY-MM-DD or null for no date, and the wake choice (null: none shown). Whether the day has come is the
 * door's to say. Sent only where a read on the present connection said the service and the door take one (L16). `deferral`:
 * the model's `deferralShown`, given where `readNamesDeferral` says so, and always on a store's press.
 */
export const deferLine = ({ key, task, revision, text, until, wake, deferral }: Fields<'defer'>): Line<'defer'> => ({ v: 1, key, act: 'defer', task, revision, text, until, wake, ...deferralOf(deferral) });
/** The human's Move to Open (the set's version 8): the task, and `deferral` as a Defer's; there is nobody to tell. */
export const undeferLine = ({ key, task, deferral }: Fields<'undefer'>): Line<'undefer'> => ({ v: 1, key, act: 'undefer', task, ...deferralOf(deferral) });
/**
 * The human's Dismiss (the set's version 9; B8's §43): an open task closed as done with nobody told, with the revision the
 * card showed and the note (`""` for none); no wake and no files. Sent only where a read on the present connection said
 * the service and the door take one (L36).
 */
export const dismissLine = ({ key, task, revision, text }: Fields<'dismiss'>): Line<'dismiss'> => ({ v: 1, key, act: 'dismiss', task, revision, text });

/**
 * MAWS's waker's `tell` (B3's §20): the door is asked to send the board's notice for `keys`, outcomes of `task`, to
 * `session`, the task's target the waker brought up or found running.
 */
export const tellLine = (key: string, task: string, session: string, keys: readonly string[]): BoardTellLine => ({ v: 1, key, act: 'tell', task, session, keys: [...keys] });

/**
 * The compact text a line is sent as, its members in B1's §3 order (B6's §23 for a reopen; B7's §29 for a line's files,
 * after `wake` and only where there are some; B8's §38 for a defer and an undefer, whose `deferral` is last; §43 for a dismiss) whatever order the
 * object holds them in: a surface's eight acts, and the waker's `tell`.
 */
export function lineText(line: BoardActLine | BoardTellLine): string {
  switch (line.act) {
    case 'tell':
      return JSON.stringify({ v: line.v, key: line.key, act: line.act, task: line.task, session: line.session, keys: line.keys });
    case 'done':
    case 'decline':
      return JSON.stringify({ v: line.v, key: line.key, act: line.act, task: line.task, revision: line.revision, text: line.text, wake: line.wake, ...filesOf(line.files) });
    case 'comment':
      return JSON.stringify({ v: line.v, key: line.key, act: line.act, task: line.task, text: line.text, wake: line.wake, ...filesOf(line.files) });
    case 'seen':
      return JSON.stringify({ v: line.v, key: line.key, act: line.act, task: line.task, seq: line.seq });
    case 'reopen':
      return JSON.stringify({ v: line.v, key: line.key, act: line.act, task: line.task, revision: line.revision, text: line.text });
    case 'defer':
      return JSON.stringify({ v: line.v, key: line.key, act: line.act, task: line.task, revision: line.revision, text: line.text, until: line.until, wake: line.wake, ...deferralOf(line.deferral) });
    case 'undefer':
      return JSON.stringify({ v: line.v, key: line.key, act: line.act, task: line.task, ...deferralOf(line.deferral) });
    case 'dismiss':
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
 * `seen`, a `reopen`, a `defer`, an `undefer` or a `dismiss` of the pin's closed shape (from the set's version 7, a done's,
 * a decline's or a comment's files among it; a defer's `until` a day the calendar has).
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
