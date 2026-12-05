// The Task Board's notice as a reader recognizes it, for the two live rigs (the page's, apps/sheet-page/e2e/board-live.rig.ts,
// and the app's, e2e/board-live.rig.ts): the second form, `[tasks v2]`, which every act of a door at the set's version 6
// makes (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §24, W8 and W9). The pattern is the pinned
// set's own (test/fixtures/task-board/set/grammar/texts.md, "A reader recognizes one of the second form"), read from the
// pin, never copied. A notice carries the human's words as a JSON string, so it is matched on a message's decoded text,
// one line at a time (the composer keeps a notice to one line): in a serialized row or request its quotation would be
// escaped a second time. What the pattern cannot say is checked after decoding, as the grammar asks: the words are at
// most 1,500 code points, exactly 1,500 where the tail says they were cut, and hold no lone surrogate.
//
// The Task Board's B8 (M2; docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §39, §41): the fourth form too,
// `[tasks v4]`, a deferral's, by the pin's own pattern, read to its day or null for no date; the day is held to one the
// calendar has after the match, as the grammar asks.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const TEXTS = join(__dirname, '../fixtures/task-board/set/grammar/texts.md');

// The pin's pattern for a notice of a form, read from its grammar
function patternOf(form: 'v2' | 'v4', name: string): RegExp {
  const line = readFileSync(TEXTS, 'utf8')
    .split('\n')
    .map((text) => text.trim())
    .find((text) => text.startsWith(`^\\[tasks ${form}\\] `));
  if (line === undefined) throw new Error(`the pinned grammar holds no pattern for the ${name} form`);
  return new RegExp(line);
}

/** The pin's pattern for a notice of the second form: whole, its one group the task's id. */
export const NOTICE_V2: RegExp = patternOf('v2', 'second');

/** The pin's pattern for a notice of the fourth form (B8): whole, its first group the task's id, its second the day. */
export const NOTICE_V4: RegExp = patternOf('v4', 'fourth');

/** The most code points of the human's words a notice quotes (the set's NOTICE_WORDS_MAX). */
export const NOTICE_WORDS_MAX = 1_500;

/**
 * A notice of the second form, or of the fourth, read: its act's kind, its task, the human's words ('' for a done or a
 * deferral with none), and its clause, the conversation it says assigned the task, named as the pin's examples name it:
 * the asker's own ("a task you assigned"), the successor's of a /clear, or a subagent's, `agent` then that subagent's id
 * (null for the other two). A deferral's (the fourth form) has `until` too, its day, or null for no date.
 */
export interface Notice {
  kind: 'done' | 'declined' | 'comment' | 'deferred';
  task: string;
  words: string;
  clause: 'asker' | 'successor' | 'subagent';
  agent: string | null;
  until?: string | null;
  cut: boolean;
}

/** What a reader expects of a notice: everything it reads but whether the words were cut, which it expects not. */
export type NoticeWant = Omit<Notice, 'cut'>;

const KINDS = [
  ['[tasks v2] The human marked ', 'done'],
  ['[tasks v2] The human declined ', 'declined'],
  ['[tasks v2] The human commented on ', 'comment'],
] as const;
const CUT = '. Their words are cut here; the rest is in the task: sminos task show ';
const CUT_V4 = '. It stays open. Their words are cut here; the rest is in the task: sminos task show ';
// The clause, after the head's ", a task ": the pattern matched already holds one of the three
const SUCCESSOR = 'assigned by the conversation this one replaced at a /clear';
const SUBAGENT = /^your subagent ([A-Za-z0-9_.@-]{1,128}) assigned/;

const codePoints = (text: string): number => [...text].length;
const wellFormed = (text: string): boolean => !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text);
// A YYYY-MM-DD the calendar has: what the fourth form's pattern cannot say of its day
const calendarDay = (day: string): boolean => {
  const at = new Date(`${day}T00:00:00.000Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === day;
};

/** One line read as a notice of the second form or the fourth, or null where the whole line is neither. */
export function readNotice(line: string): Notice | null {
  const second = NOTICE_V2.exec(line);
  const fourth = second === null ? NOTICE_V4.exec(line) : null;
  const found = second ?? fourth;
  if (found === null) return null;
  const until = fourth === null ? undefined : (fourth[2] ?? null);
  if (until !== undefined && until !== null && !calendarDay(until)) return null;
  const kind = fourth !== null ? 'deferred' : KINDS.find(([head]) => line.startsWith(head))![1];
  const rest = line.slice(line.indexOf(', a task ') + ', a task '.length);
  const agent = SUBAGENT.exec(rest)?.[1] ?? null;
  const clause = rest.startsWith(SUCCESSOR) ? 'successor' : agent !== null ? 'subagent' : 'asker';
  // The words, where there are any, are the one JSON string: from the first `: "` (nothing before it holds one) to the
  // line's last quotation mark, since the tail holds none
  const open = line.indexOf(': "');
  const close = line.lastIndexOf('"');
  let words = '';
  if (open >= 0) {
    try {
      words = JSON.parse(line.slice(open + 2, close + 1)) as string;
    } catch {
      return null;
    }
  }
  // Whether the words were cut is the tail's to say, after the quotation closes: the words may quote the cut sentence
  const cut = open >= 0 && line.slice(close + 1).startsWith(fourth === null ? CUT : CUT_V4);
  const length = codePoints(words);
  if (length > NOTICE_WORDS_MAX || (cut && length !== NOTICE_WORDS_MAX) || !wellFormed(words)) return null;
  return { kind, task: found[1]!, words, clause, agent, ...(until !== undefined && { until }), cut };
}

/** Whether `notice` is `want`'s, uncut: a deferral's to its day too. */
export const noticeIs = (notice: Notice, want: NoticeWant): boolean =>
  !notice.cut && notice.kind === want.kind && notice.task === want.task && notice.words === want.words && notice.clause === want.clause && notice.agent === want.agent && notice.until === want.until;

/** Whether one whole text (a log event's) is the notice of `want`'s act, uncut: nothing before or after it on the text. */
export function isNotice(text: string, want: NoticeWant): boolean {
  const notice = readNotice(text);
  return notice !== null && noticeIs(notice, want);
}

/** Every notice of the second form or the fourth among the lines of `texts`, each text decoded already (a message's, a request's). */
export function noticesIn(texts: readonly string[]): Notice[] {
  return texts.flatMap((text) => text.split('\n').flatMap((line) => readNotice(line.trim()) ?? []));
}

/** Whether `texts` hold the notice of `want`'s act: its kind, its task, the human's words whole, and its clause. */
// A wrapped message (a transcript's envelope, a request's text) is scanned line by line; a log event's text is a notice
// whole or none (isNotice).
export function holdsNotice(texts: readonly string[], want: NoticeWant): boolean {
  return noticesIn(texts).some((notice) => noticeIs(notice, want));
}
