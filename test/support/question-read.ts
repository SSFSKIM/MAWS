// A question record as the hub's copy gives it to a reader, for the suites of the hosted store's H8: a body of the kind's
// own schema with the questions a case names, its envelope and its digest.
import { recordDigest, type StoreRead } from 'org-protocol';
import type { SheetMark, SheetQuestion } from '@shared/sheet/model';
import { QuestionBodySchema } from '@shared/sheet/store';

export const NONCE = 'a'.repeat(32);
export const ASKED = '2026-12-22T10:00:00.000Z';
export const markOf = (seq: number, bytes = 0, nonce = NONCE): SheetMark => ({ nonce, seq, bytes });

export const askedQuestion = (id: string, fields: Partial<SheetQuestion> = {}): SheetQuestion => ({
  id,
  revision: 1,
  asker: 'main',
  question: `Question ${id}?`,
  header: `Header ${id}`,
  options: [{ label: 'Yes', description: 'Go on' }, { label: 'No', description: 'Stop' }],
  multiSelect: false,
  askedAt: ASKED,
  callId: `call-${id}`,
  handle: id,
  references: [],
  ...fields,
} as SheetQuestion);

export type QuestionReadOptions = {
  open?: ReadonlyArray<string | SheetQuestion>;
  mark?: SheetMark | null;
  appSessionId?: string;
  archived?: true;
  keeper?: string;
  /** The newest question ever asked, as the notice names it; by default the last open one's. */
  newest?: string;
};

export function questionRead(session: string, { open = [], mark = markOf(3), appSessionId, archived, keeper = session, newest }: QuestionReadOptions = {}): StoreRead {
  const questions = open.map((q) => (typeof q === 'string' ? askedQuestion(q) : q));
  const body = {
    v: 1,
    session,
    keeper,
    keeperGen: 0,
    formerKeepers: [],
    seq: mark?.seq ?? 1,
    items: questions.map((question) => ({ part: 'open', question })),
    digests: Object.fromEntries(questions.map((question) => [question.id, 'd'.repeat(64)])),
    ...(mark !== null && { mark }),
    ...(appSessionId !== undefined && { appSessionId }),
    ...(archived !== undefined && { archived }),
  };
  QuestionBodySchema.parse(body);
  const notice = newest ?? questions.at(-1)?.id;
  const envelope: StoreRead['envelope'] = { v: 1, kind: 'question', id: session, whose: { of: 'session', session: keeper, project: null, owners: ['0a1b2c3d4e5f60718293a4b5c6d7e8f9'] }, lapses: null, bytes: [], ...(notice !== undefined && { notice: { id: notice, line: 'A question' } }) };
  return { envelope, body: JSON.parse(JSON.stringify(body)) as StoreRead['body'], digest: recordDigest(envelope, body) };
}
