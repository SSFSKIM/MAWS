// A session's previous questions (the question sheet's C11; docs/doperpowers/specs/2026-11-23-question-sheet-design.md,
// §3 "A closed question is kept whole", §8 "Previous questions"): what a record keeps of a question once it closed, as
// the sheet lists it and as its opened line draws it. Pure. The whole question is its own file, `closed/<id>.json`, which
// the step that closed it wrote; the short form is the entry of `state.json`'s `closed`, which every closed question has.
//
// A file is a closing's only where `closed` names its id and the two say the same time: a step that died before its
// replace leaves a file for a question still open, and an earlier sminos that closes that question later writes none, so
// the file left would describe a closing that never happened. A question with no such file, or one that does not read, is
// what the short form has: the question's first 200 characters, and for an answer its receipt or, on the 32 answered
// last, the line the model was told.
import * as z from 'zod';
import { SheetAskerSchema, SheetQuestionSchema, SheetQueuedSchema, StoredQuestionSchema, type SheetClosed, type SheetState } from './model';
import { codePoints, printable } from './text';

const Id = SheetQuestionSchema.shape.id;
const Time = SheetQuestionSchema.shape.askedAt;
const Images = SheetQueuedSchema.shape.images;
const how = { id: Id, how: z.enum(['answered', 'dismissed', 'withdrawn']), at: Time };

/** A previous question as its line draws it: `question`, its first 200 characters; `receipt`, an answered one's. */
export const SheetClosedLineSchema = z.object({ ...how, question: z.string(), receipt: z.string().optional() });
export type SheetClosedLine = z.infer<typeof SheetClosedLineSchema>;

/**
 * A previous question as its opened line draws it. `whole`: the question at the revision that closed, every field, and
 * the answer as it was given; `start`: what the short form has, its options, context and files gone.
 */
export const SheetClosedQuestionSchema = z.discriminatedUnion('kept', [
  z.object({ ...how, kept: z.literal('whole'), question: SheetQuestionSchema, answer: z.object({ picks: z.array(z.string()), text: z.string(), images: Images, at: Time }).optional() }),
  z.object({ ...how, kept: z.literal('start'), asker: SheetAskerSchema, header: z.string().optional(), question: z.string(), answer: z.object({ picks: z.array(z.string()), text: z.string() }).optional(), cut: z.literal(true).optional() /* the whole was too large for the hub, and is on its Mac */ }),
]);
export type SheetClosedQuestion = z.infer<typeof SheetClosedQuestionSchema>;

// `closed/<id>.json` as a reader takes it: loose, so a later sminos's field refuses nothing; its question held to what
// the record's open ones are held to
const ClosedFileSchema = z.looseObject({
  v: z.literal(1),
  ...how,
  question: StoredQuestionSchema,
  answer: z.looseObject({ picks: z.array(z.string()), text: z.string(), images: Images, at: Time }).optional(),
});

const START_MAX = 200; // the short form's cut of a question, in code points

/** The start of a question as a surface draws it: one the short form cut ends with an ellipsis. */
export const drawnStart = (start: string): string => (codePoints(start) >= START_MAX ? `${start}…` : start);

// The short form's `question` and `answer`, read here and nowhere else of the reader: a value of another type is none
const textOf = (entry: SheetClosed, field: 'question' | 'answer'): string => (typeof entry[field] === 'string' ? entry[field] : '');
const own = (closed: SheetState['closed'], id: string): SheetClosed | undefined => (Object.hasOwn(closed, id) ? closed[id] : undefined);
const numberOf = (id: string): number => Number(id.slice(1));

/** Every closed question of a record, the one closed last first; two closed in one step, the later asked first. */
export function closedLines(closed: SheetState['closed']): SheetClosedLine[] {
  const lines = Object.entries(closed).flatMap(([id, entry]): SheetClosedLine[] =>
    Id.safeParse(id).success ? [{ id, how: entry.how, at: entry.at, question: textOf(entry, 'question'), ...(entry.how === 'answered' ? { receipt: entry.receipt } : {}) }] : [],
  );
  return printable(lines.sort((a, b) => (a.at === b.at ? numberOf(b.id) - numberOf(a.id) : a.at < b.at ? 1 : -1)));
}

/** The question `id` closed as, whole where `file` (its parsed `closed/<id>.json`, null: none) is that closing's; null where the record names no closing of it. */
export function closedQuestion(closed: SheetState['closed'], id: string, file: unknown): SheetClosedQuestion | null {
  const entry = own(closed, id);
  if (entry === undefined || !Id.safeParse(id).success) return null;
  const head = { id, how: entry.how, at: entry.at };
  const read = ClosedFileSchema.safeParse(file);
  if (read.success && read.data.id === id && read.data.question.id === id && read.data.how === entry.how && read.data.at === entry.at && (entry.how === 'answered') === (read.data.answer !== undefined)) {
    const { question, answer } = read.data;
    return printable({
      ...head,
      kept: 'whole' as const,
      question: {
        ...question,
        // whether a file has changed since is a question still to be answered's fact: of a previous one nothing is said
        references: question.references.map((reference) => ({ ...reference, changed: null })),
        handle: question.revision === 1 ? id : `${id}@${question.revision}`,
      },
      ...(answer === undefined ? {} : { answer: { picks: answer.picks, text: answer.text, images: answer.images, at: answer.at } }),
    });
  }
  return printable({
    ...head,
    kept: 'start' as const,
    asker: entry.asker,
    ...(entry.header === undefined ? {} : { header: entry.header }),
    question: textOf(entry, 'question'),
    ...(entry.how === 'answered' ? { answer: answerOf(entry.receipt, entry.places.length > 0, textOf(entry, 'answer')) } : {}),
  });
}

// The answer the short form has: its labels are the receipt's, joined; its text, the told line's, or with neither line
// nor labels the receipt, which is the text's own start
function answerOf(receipt: string, picked: boolean, line: string): { picks: string[]; text: string } {
  const told = toldText(line);
  return picked ? { picks: [receipt], text: told ?? '' } : { picks: [], text: told ?? receipt };
}

// The typed text in the line the model was told of an answer (sminos's `said`), or null where it holds none that reads:
// `"<question>" → <labels>. Their text: "<text>"`, or `→ their text: "<text>"` with no label, both quoted as JSON
// strings, the whole cut at 2,000 characters; a text that cut left open is closed where it stands, with an ellipsis.
const TOLD_QUESTION = /^"(?:[^"\\]|\\.)*" → /;
const ALONE = 'their text: "';
const LABELLED = '. Their text: "';
function toldText(line: string): string | null {
  const question = TOLD_QUESTION.exec(line);
  if (question === null) return null;
  const said = line.slice(question[0].length);
  const labelled = said.indexOf(LABELLED);
  const quoted = said.startsWith(ALONE) ? said.slice(ALONE.length - 1) : labelled < 0 ? null : said.slice(labelled + LABELLED.length - 1);
  if (quoted === null) return null;
  const whole = stringOf(quoted);
  if (whole !== null) return whole;
  // cut: the longest start that is a string once closed, so an escape the cut went through is left out
  for (let k = 0; k <= 6 && k < quoted.length; k += 1) {
    const start = stringOf(`${quoted.slice(0, quoted.length - k)}"`);
    if (start !== null) return `${start}…`;
  }
  return null;
}
function stringOf(json: string): string | null {
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}
