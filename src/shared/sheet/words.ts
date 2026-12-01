// A question's words as a line shows them, a receipt as the record writes it, and the draft and the Send every surface
// builds its answers with (§B `words.ts`; the composite's §4.1, §4.2 and §8). Pure.
import type { SheetBy, SheetLine, SheetOutcome, SheetQuestion } from './model';
import { codePoints, cut } from './text';

// A sentence ends at a run of `.`, `?` or `!` that whitespace or the line's end follows, or at a run of the full-width
// marks `。？！` whatever follows; closing quotes and brackets after either run are kept with it. One definition with
// C2's terminal row (the composite's §8.1), held by the same eleven cases.
const SENTENCE_END = /(?:[.?!]+["'”’)\]]*(?=\s|$)|[。？！]+["'”’)\]」』）]*)/g;
// A sentence asks when its ending run holds a question mark of either width.
const ASKS = /[?？]/;

/**
 * The question's first sentence that ends in a question mark, or its first sentence when none does: a row line or a
 * waiting line shows what is asked, not the statement before it. A sentence runs to a line break or through the first
 * run of marks that ends it (`SENTENCE_END`).
 */
export function questionSentence(text: string): string {
  const sentences: { text: string; asks: boolean }[] = [];
  const add = (sentence: string, asks: boolean): void => {
    const trimmed = sentence.trim();
    if (trimmed !== '') sentences.push({ text: trimmed, asks });
  };
  for (const line of text.split(/\r?\n/)) {
    let start = 0;
    for (const end of line.matchAll(SENTENCE_END)) {
      const stop = end.index + end[0].length;
      add(line.slice(start, stop), ASKS.test(end[0]));
      start = stop;
    }
    add(line.slice(start), false);
  }
  return (sentences.find((sentence) => sentence.asks) ?? sentences[0])?.text ?? '';
}

const RECEIPT_MAX = 80;

/** A receipt: the picked labels joined by ", ", or with none the text's first 80 characters (C2's I2, the record's). */
export const receiptOf = (labels: readonly string[], text: string): string =>
  labels.length > 0 ? labels.join(', ') : cut(text, RECEIPT_MAX);

/**
 * Whether `receiptOf(labels, text)` cut the text: it read the text and the text ran past 80 code points. Known only where
 * the whole text is: a receipt alone never says it, whatever its length (the owner's look, 2026-12-01).
 */
export const receiptCut = (labels: readonly string[], text: string): boolean =>
  labels.length === 0 && text.length > RECEIPT_MAX && codePoints(text) > RECEIPT_MAX;

/**
 * A receipt as a surface draws it: a cut one ends with an ellipsis. The mark is drawn only, never written: the record's
 * receipt, the phone's and the delivery's stay the text's first 80 code points.
 */
export const drawnReceipt = (receipt: string, isCut: boolean): string => (isCut ? `${receipt}…` : receipt);

/**
 * Whether a pending outcome's receipt is cut: from its own text, or from the phone's `receiptCut`, where the endpoint
 * sent the receipt as the text (`cardsOutcome`). A dismissal has no receipt.
 */
export const outcomeReceiptCut = (outcome: SheetOutcome): boolean =>
  outcome.kind === 'answer' && (outcome.receiptCut === true || receiptCut(outcome.picks, outcome.text));

/**
 * What the person typed for one question, and the revision they typed it against. `picks` are labels, `images` are
 * `uploads/<name>`, and `replaces` is the key of a queued answer this draft edits. A draft is never moved onto another
 * revision by code: only the person's act on the rewritten card does that (`confirmDraft`).
 */
export interface QuestionDraft {
  revision: number;
  picks: string[];
  text: string;
  images: string[];
  replaces?: string;
}

const hasText = (text: string): boolean => text.trim() !== '';

/** A pick, or text that is not blank. An image alone is no answer (composite §4.1). */
export const hasAnswer = (draft: QuestionDraft | undefined): boolean => draft !== undefined && (draft.picks.length > 0 || hasText(draft.text));

/** Whether the draft was typed against the question's wording as it stands. */
export const isConfirmed = (draft: QuestionDraft, question: SheetQuestion): boolean => draft.revision === question.revision;

/** The person's act on a rewritten card: the draft takes the question's revision, keeping the picks that are still labels. */
export function confirmDraft(draft: QuestionDraft, question: SheetQuestion): QuestionDraft {
  const labels = question.options.map((option) => option.label);
  const picks = draft.picks.filter((pick) => labels.includes(pick));
  return { ...draft, revision: question.revision, picks: question.multiSelect ? picks : picks.slice(0, 1) };
}

/** An inbox line's text is at most this many code points (the line schema's bound). */
export const TEXT_MAX = 20000;

/** A text the line schema would refuse: the draft is kept and edited, and stays out of Send until it is short enough. */
export const isTooLong = (draft: QuestionDraft): boolean => draft.text.length > TEXT_MAX && codePoints(draft.text) > TEXT_MAX;

/**
 * Whether the answer the card shows is no longer the one the draft was written against: another surface queued an
 * answer on the question while this draft was written (it replaces nothing), or the queued answer it edits is no longer
 * the one standing. Such a draft is kept, and is out of Send until the person chooses.
 */
export const draftConflict = (draft: QuestionDraft, question: SheetQuestion): boolean => draft.replaces !== question.queued?.key;

/** One call of the door takes at most fifty inbox lines (I3), and one Send is one call. */
export const SEND_MAX_LINES = 50;

/**
 * One Send: the inbox lines of the confirmed drafts with an answer, the open questions taken in their order, but for a
 * draft in conflict with the answer its card shows and one whose text is too long. A draft
 * that edits a queued answer gives a retract of that answer's key and then its answer, never parted. It stops before
 * the draft whose lines would pass `SEND_MAX_LINES`: `ids` are the questions it answers, `left` the confirmed drafts
 * with an answer it did not take, which stay drafts for the next Send. A question in `skip` (one a remote view sent as
 * too large to show, C6.1's N16) gives no line, is not among `ids` and is not counted in `left`: its draft is kept, and
 * no Send carries an answer to a question the person cannot see.
 */
export function sendOf(
  open: readonly SheetQuestion[],
  drafts: ReadonlyMap<string, QuestionDraft>,
  by: SheetBy,
  newKey: () => string,
  skip: ReadonlySet<string> = new Set(),
): { lines: SheetLine[]; ids: string[]; left: number } {
  const lines: SheetLine[] = [];
  const ids: string[] = [];
  let left = 0;
  for (const question of open) {
    if (skip.has(question.id)) continue;
    const draft = drafts.get(question.id);
    if (draft === undefined || !hasAnswer(draft) || !isConfirmed(draft, question) || draftConflict(draft, question) || isTooLong(draft)) continue;
    const size = draft.replaces === undefined ? 1 : 2;
    if (left > 0 || lines.length + size > SEND_MAX_LINES) {
      left += 1;
      continue;
    }
    if (draft.replaces !== undefined) lines.push({ v: 1, key: newKey(), kind: 'retract', target: draft.replaces, by });
    lines.push({
      v: 1,
      key: newKey(),
      kind: 'answer',
      id: question.id,
      revision: draft.revision,
      ...(draft.picks.length > 0 ? { picks: [...draft.picks] } : {}),
      ...(hasText(draft.text) ? { text: draft.text } : {}),
      ...(draft.images.length > 0 ? { images: [...draft.images] } : {}),
      by,
    });
    ids.push(question.id);
  }
  return { lines, ids, left };
}
