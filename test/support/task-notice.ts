// The Task Board's notice as a reader recognizes it, for the two live rigs (the page's, apps/sheet-page/e2e/board-live.rig.ts,
// and the app's, e2e/board-live.rig.ts): the second form, `[tasks v2]`, which every act of a door at the set's version 6
// makes (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §24, W8 and W9). The pattern is the pinned
// set's own (test/fixtures/task-board/set/grammar/texts.md, "A reader recognizes one of the second form"), read from the
// pin, never copied. A notice carries the human's words as a JSON string, so it is matched on a message's decoded text,
// one line at a time (the composer keeps a notice to one line): in a serialized row or request its quotation would be
// escaped a second time. What the pattern cannot say is checked after decoding, as the grammar asks: the words are at
// most 1,500 code points, exactly 1,500 where the tail says they were cut, and hold no lone surrogate.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const TEXTS = join(__dirname, '../fixtures/task-board/set/grammar/texts.md');

/** The pin's pattern for a notice of the second form: whole, its one group the task's id. */
export const NOTICE_V2: RegExp = (() => {
  const line = readFileSync(TEXTS, 'utf8')
    .split('\n')
    .map((text) => text.trim())
    .find((text) => text.startsWith('^\\[tasks v2\\] '));
  if (line === undefined) throw new Error('the pinned grammar holds no pattern for the second form');
  return new RegExp(line);
})();

/** The most code points of the human's words a notice quotes (the set's NOTICE_WORDS_MAX). */
export const NOTICE_WORDS_MAX = 1_500;

/** A notice of the second form, read: its act's kind, its task, and the human's words ('' for a done with none). */
export interface Notice {
  kind: 'done' | 'declined' | 'comment';
  task: string;
  words: string;
  cut: boolean;
}

const KINDS = [
  ['[tasks v2] The human marked ', 'done'],
  ['[tasks v2] The human declined ', 'declined'],
  ['[tasks v2] The human commented on ', 'comment'],
] as const;
const CUT = '. Their words are cut here; the rest is in the task: sminos task show ';

const codePoints = (text: string): number => [...text].length;
const wellFormed = (text: string): boolean => !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text);

/** One line read as a notice of the second form, or null where the whole line is not one. */
export function readNotice(line: string): Notice | null {
  const found = NOTICE_V2.exec(line);
  if (found === null) return null;
  const kind = KINDS.find(([head]) => line.startsWith(head))![1];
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
  const cut = open >= 0 && line.slice(close + 1).startsWith(CUT);
  const length = codePoints(words);
  if (length > NOTICE_WORDS_MAX || (cut && length !== NOTICE_WORDS_MAX) || !wellFormed(words)) return null;
  return { kind, task: found[1]!, words, cut };
}

/** Whether one whole text (a log event's) is the notice of `want`'s act, uncut: nothing before or after it on the text. */
export function isNotice(text: string, want: { kind: Notice['kind']; task: string; words: string }): boolean {
  const notice = readNotice(text);
  return notice !== null && notice.kind === want.kind && notice.task === want.task && notice.words === want.words && !notice.cut;
}

/** Every notice of the second form among the lines of `texts`, each text decoded already (a message's, a request's). */
export function noticesIn(texts: readonly string[]): Notice[] {
  return texts.flatMap((text) => text.split('\n').flatMap((line) => readNotice(line.trim()) ?? []));
}

/** Whether `texts` hold the notice of `want`'s act: its kind, its task, and the human's words, whole. */
// A wrapped message (a transcript's envelope, a request's text) is scanned line by line; a log event's text is a notice
// whole or none (isNotice).
export function holdsNotice(texts: readonly string[], want: { kind: Notice['kind']; task: string; words: string }): boolean {
  return noticesIn(texts).some((notice) => notice.kind === want.kind && notice.task === want.task && notice.words === want.words && !notice.cut);
}
