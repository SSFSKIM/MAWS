// A question that closed, as a record of the hosted store: the `closed-question` kind (docs/doperpowers/specs/
// 2026-12-31-hosted-page-whole-design.md, section 3), a wire format between builds. The Mac makes them
// (src/endpoint/question/closed-kind.ts, over src/mawsd/closed-question-seam.ts) and Fleet Web reads them.
//
// One record a question, so the hub lets each go 14 days after it closed with the Mac asleep, and an open question's
// record, of the kind `question`, waits for no old picture and is erased by no old lapse. A closing happens once and is
// kept as it was, so a record changes only where its conversation moved. What is read is not held to its exact keys, so a
// later build may add one.
//
// Pure: no Node builtin and no DOM.
import { recordFits, STORE_RECORD_MAX_FILES, type StoreBytes, type StoreRead, type StoreRecord, type StoreWhose } from 'org-protocol';
import * as z from 'zod';
import { SheetClosedLineSchema, SheetClosedQuestionSchema, type SheetClosedQuestion } from './closed';
import { SheetImageTypeSchema, SheetSessionIdSchema } from './model';

export const CLOSED_KIND = 'closed-question';
/** Moved when a build makes other records of the same closings, so what the hub holds is made again. */
export const CLOSED_PROJECTION = 1;
/** How long after it closed a question is at the hub (the owner's answer of 2026-12-31). */
export const CLOSED_KEPT_MS = 14 * 86_400_000;

export const ClosedBodySchema = z.object({
  v: z.literal(1),
  session: SheetSessionIdSchema, // the record's own, as a `question` record's id is
  keeper: z.string().min(1),
  keeperGen: z.number().int().min(0),
  formerKeepers: z.array(z.string().min(1)),
  line: SheetClosedLineSchema,
  closed: SheetClosedQuestionSchema,
  cut: z.literal(true).optional(), // `closed` is a start because the whole was too large for the hub: it is on its Mac
  // the answer's own pictures the Mac still had, by the name the answer has them under
  pictures: z.array(z.object({ path: z.string().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/), type: SheetImageTypeSchema })),
});
export type ClosedBody = z.infer<typeof ClosedBodySchema>;

const ID = /^([0-9a-f-]{36})\/(q[1-9][0-9]{0,8})$/;
export const closedId = (session: string, question: string): string => `${session}/${question}`;
/** The sheet and the question a record's id names, read before its body is; null for another form. */
export function closedAt(id: string): { session: string; question: string } | null {
  const match = ID.exec(id);
  return match === null ? null : { session: match[1]!, question: match[2]! };
}

/** One closing as the Mac's record keeps it: `short`, what stands for it where the whole is too large for a record. */
export interface HeldClosing {
  line: ClosedBody['line'];
  closed: SheetClosedQuestion;
  short: SheetClosedQuestion;
  files: StoreBytes[]; // those the Mac has now, the answer's pictures first
  pictures: ClosedBody['pictures'];
}

/** A closing as it is sent. One too large for a record goes as its start and the whole answer, else as the short form has it. */
export function closedRecord(sheet: { session: string; keeper: string; keeperGen: number; formerKeepers: string[] }, held: HeldClosing, whose: StoreWhose): StoreRecord {
  const { line, closed, short, pictures } = held;
  const of = (as: SheetClosedQuestion, files: StoreBytes[], cut = false): StoreRecord => ({
    envelope: { v: 1, kind: CLOSED_KIND, id: closedId(sheet.session, line.id), whose, lapses: new Date(Date.parse(line.at) + CLOSED_KEPT_MS).toISOString(), bytes: files.slice(0, STORE_RECORD_MAX_FILES) },
    body: { v: 1, ...sheet, line, closed: as, ...(cut && { cut: true as const }), pictures: files.length === 0 ? [] : pictures } satisfies ClosedBody,
  });
  const whole = of(closed, held.files);
  if (recordFits(whole)) return whole;
  if (closed.kept === 'whole' && short.kept === 'start' && closed.answer !== undefined) {
    const answered = of({ ...short, answer: { picks: closed.answer.picks, text: closed.answer.text } }, [], true);
    if (recordFits(answered)) return answered;
  }
  return of(short, [], true);
}

const read = new WeakMap<StoreRead, ClosedBody | null>();
/** What a record of the kind says; null for one this build cannot read. */
export function closedOf(record: StoreRead): ClosedBody | null {
  let body = read.get(record);
  if (body === undefined) {
    const parsed = ClosedBodySchema.safeParse(record.body);
    body = parsed.success ? parsed.data : null;
    read.set(record, body);
  }
  return body;
}

/** What the endpoint's kind asks of mawsd. No call throws, and none loads the spine. */
export interface ClosedQuestionSource {
  /** Each record the sheet's root lists with its files' stamp; null: it could not be listed. */
  stamps(): Promise<ReadonlyArray<readonly [storage: string, stamp: string]> | null>;
  watch(changed: () => void): () => void;
  /** What closed since `since` in every record listed that this build reads; null: the root could not be listed. */
  read(since: number): Promise<ClosedSheet[] | null>;
  /** The path of a file a closing names, its bytes that hash; null: gone, which the next read finds. */
  file(sha256: string): Promise<string | null>;
}
export interface ClosedSheet {
  session: string;
  keeper: string;
  keeperGen: number;
  formerKeepers: string[];
  closings: HeldClosing[];
}
