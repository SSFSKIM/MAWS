// A sheet as the store's `question` record (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS5 to QS8):
// the notice and its line, the newest question asked, the files a record names and its
// body, each held to the envelope's guard where the envelope carries it.
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isStoreNotice } from 'org-protocol';
import { SHEET_FIXTURES, readerModel } from '../../../test/support/sheet-records';
import type { AppSessionId } from '../graph/ids';
import { questionOfItem, sheetItemsOf } from '../attention/sheet-item';
import { SheetModelSchema, waitingQuestions, type SheetModel, type SheetQuestion } from './model';
import { summaryOf } from './read';
import type { Press } from 'org-protocol';
import { byOf } from '../../services/sheet/remote';
import { newestQuestion, pressBy, pressUploadHash, pressUploadName, QuestionBodySchema, questionBody, questionBytes, questionLine, questionNotice, questionPressError } from './store';

const model = (name: string, side: 'before' | 'after'): SheetModel => SheetModelSchema.parse(readerModel(name, side));
const SESSION = '5e550000-0000-4000-8000-000000000001';
const empty = (): SheetModel => ({ v: 1, session: SESSION, seq: 1, open: [], hidden: [], sent: [], pending: [], closed: {} });
const question = (n: number, fields: Partial<SheetQuestion> = {}): SheetQuestion => ({
  id: `q${n}`,
  revision: 1,
  asker: 'main',
  question: `Question ${n}?`,
  header: `Header ${n}`,
  options: [],
  multiSelect: false,
  askedAt: '2026-12-05T10:00:00.000Z',
  callId: `call-${n}`,
  references: [],
  handle: `q${n}`,
  ...fields,
});
const queued = { key: 'page-00000001', kind: 'answer' as const, picks: [], text: 'yes', images: [], revision: 1, by: 'page' as const };

describe('newestQuestion', () => {
  it('is the highest number among open, hidden, pending and closed entries, compared as numbers', () => {
    const m = empty();
    m.open = [question(9)];
    m.hidden = [{ id: 'q10', key: 'page-00000002' }];
    m.closed = { q2: { how: 'dismissed', at: '2026-12-05T10:00:00.000Z', revision: 1, asker: 'main' } };
    expect(newestQuestion(m)).toBe('q10');
    m.closed.q11 = { how: 'dismissed', at: '2026-12-05T10:00:00.000Z', revision: 1, asker: 'main' };
    expect(newestQuestion(m)).toBe('q11');
    expect(newestQuestion(empty())).toBeNull();
    expect(newestQuestion(model('fallback-asked', 'after'))).toBe('q5'); // every question closed or pending
  });
});

describe('questionNotice (QS7)', () => {
  it('names the newest question asked and the newest waiting one’s line, while one waits', () => {
    const m = empty();
    m.open = [question(1), question(2)];
    expect(questionNotice(m)).toEqual({ id: 'q2', line: 'Header 2' });
    // the newer one answered at the Mac: the older one waits, under the id that only a new ask can raise
    m.open = [question(1)];
    m.closed = { q2: { how: 'answered', at: '2026-12-05T10:00:00.000Z', revision: 1, asker: 'main', receipt: 'yes', places: [] } };
    expect(questionNotice(m)).toEqual({ id: 'q2', line: 'Header 1' });
    // an answer queued on the only waiting one: nothing waits
    m.open = [question(1, { queued })];
    expect(questionNotice(m)).toBeUndefined();
    expect(questionNotice(empty())).toBeUndefined();
  });

  it('keeps a line the envelope’s guard takes: the text for an empty header, `Question` for both empty, a long one cut whole', () => {
    expect(questionLine(question(1, { header: '' }))).toBe('Question 1?');
    expect(questionLine(question(1, { header: undefined }))).toBe('Question 1?');
    expect(questionLine(question(1, { header: '', question: '' }))).toBe('Question');
    const astral = '\u{1F600}'.repeat(300); // 600 UTF-16 units, every one a pair
    const line = questionLine(question(1, { header: astral }));
    expect(line.length).toBe(240);
    expect(line).toBe('\u{1F600}'.repeat(120));
    const odd = `a${astral}`; // the 240th unit is a pair's first half
    expect(questionLine(question(1, { header: odd }))).toBe(`a${'\u{1F600}'.repeat(119)}`);
    for (const header of ['', astral, odd, 'x'.repeat(300)]) {
      const m = empty();
      m.open = [question(3, { header, question: header === '' ? '' : 'text' })];
      expect(isStoreNotice(questionNotice(m))).toBe(true);
    }
  });
});

describe('questionBytes (QS6)', () => {
  const ref = (n: number, fields: Record<string, unknown> = {}) => ({ path: `f${n}`, abs: `/scratch/f${n}`, sha256: n.toString(16).padStart(64, '0'), bytes: n, size: n, mtimeMs: 0, kind: 'text' as const, startLine: 1, numLines: 1, totalLines: 1, changed: null, ...fields });

  it('names at most 64 distinct hashes, the first, and none past the store’s bound for a file; another image is plain bytes', () => {
    const m = empty();
    const refs = Array.from({ length: 70 }, (_, i) => ref(i + 1));
    m.open = [question(1, { references: [...refs.slice(0, 35), refs[0]!] as SheetQuestion['references'] }), question(2, { references: refs.slice(35) as SheetQuestion['references'] })];
    const bytes = questionBytes(m);
    expect(bytes).toHaveLength(64);
    expect(bytes.map((b) => b.size)).toEqual(Array.from({ length: 64 }, (_, i) => i + 1));
    m.open = [question(1, { references: [ref(1, { bytes: 65 * 1024 * 1024 }), ref(2, { kind: 'image', mediaType: 'image/svg+xml' })] as SheetQuestion['references'] })];
    expect(questionBytes(m)).toEqual([{ sha256: ref(2).sha256, size: 2, type: 'application/octet-stream' }]);
  });
});

describe('questionBody (QS5)', () => {
  it('sends a fallen-back record’s not-delivered outcomes with their `at`, and the successor nowhere', () => {
    const m = model('fallback-asked', 'after');
    const successor = m.fallback!.successor;
    const body = questionBody(m, m.keeper ?? m.session, {});
    expect(JSON.stringify(body)).not.toContain(successor);
    expect(body).toMatchObject({ v: 1, session: m.session, fellBack: true, seq: m.seq });
    const items = 'items' in body ? body.items : [];
    expect(items.filter((i) => i.part === 'pending').map((i) => (i.part === 'pending' ? i.outcome.notDelivered : null))).toEqual(m.pending.map((o) => ({ at: o.notDelivered!.at, ...(o.notDelivered!.sent === true ? { sent: true } : {}) })));
    expect('withdrawn' in body && body.withdrawn).toEqual([{ id: 'q1', revision: 1, at: '2026-11-23T10:00:00.000Z', header: 'Auth method' }]);
    expect(QuestionBodySchema.safeParse(body).success).toBe(true);
  });
});

// The hosted store's H8 (Q1): both roads name the questions `sheetItemsOf` makes an item of, and no other
describe('the open questions, by either road', () => {
  it('are the attention items’ own, on every record of the set: the summary’s, the count’s and the body’s', () => {
    let told = 0;
    for (const name of readdirSync(SHEET_FIXTURES)) {
      for (const side of ['before', 'after'] as const) {
        const raw = readerModel(name, side);
        const parsed = SheetModelSchema.safeParse(raw);
        if (!parsed.success) continue; // `null`, or a record that is not one
        const m = parsed.data;
        const items = sheetItemsOf('app' as AppSessionId, m).map((item) => questionOfItem(item.id)!.questionId);
        const summary = summaryOf(m, { appSessionId: null, title: null, live: null });
        expect(summary.openIds, `${name} ${side}`).toEqual(items);
        expect(summary.open).toBe(items.length);
        const body = questionBody(m, m.keeper ?? m.session, Object.fromEntries(m.open.map((q) => [q.id, 'a'.repeat(64)])));
        const open = 'items' in body ? body.items.flatMap((item) => (item.part === 'open' ? [item.question] : [])) : [];
        expect(waitingQuestions({ open }).map((q) => q.id), `${name} ${side}`).toEqual(items);
        if (m.open.length > items.length || m.hidden.length > 0) told += 1;
      }
    }
    expect(told).toBeGreaterThan(0); // records with a queued answer or dismissal are among them
  });
});

describe('a question press (QS10, Interfaces "The press")', () => {
  const HASH = 'ab'.repeat(32);
  const OTHER_HASH = 'cd'.repeat(32);
  const DIGEST = 'ef'.repeat(32);
  const answer = (fields: Record<string, unknown> = {}) => ({ v: 1, key: 'desk-00000001', kind: 'answer', id: 'q1', revision: 2, picks: ['Yes'], bound: { id: 'q1', revision: 2, digest: DIGEST }, ...fields });
  const press = (fields: Partial<Press> = {}): Press => ({
    v: 1,
    key: 'press-0001',
    org: 'org-store',
    machine: 'mref-store-0000001',
    member: 'a'.repeat(32),
    device: 'dev-browser',
    kind: 'question',
    record: SESSION,
    bound: null,
    lines: [answer()],
    bytes: [],
    signed: '2026-12-05T10:00:00.000Z',
    sig: { alg: 'ES256', kid: 'k', sig: 's' } as unknown as Press['sig'],
    ...fields,
  });

  it('names an upload by its hash, and reads the hash back only from that form', () => {
    expect(pressUploadName(HASH, 'image/png')).toBe(`uploads/store-${HASH}.png`);
    expect(pressUploadName(HASH, 'image/jpeg')).toBe(`uploads/store-${HASH}.jpg`);
    expect(pressUploadName(HASH, 'image/gif')).toBe(`uploads/store-${HASH}.gif`);
    expect(pressUploadName(HASH, 'image/webp')).toBe(`uploads/store-${HASH}.webp`);
    expect(pressUploadHash(`uploads/store-${HASH}.png`)).toBe(HASH);
    for (const other of [`uploads/store-${HASH}.jpeg`, `uploads/store-${HASH.toUpperCase()}.png`, `uploads/maws-${HASH}.png`, `uploads/store-${HASH.slice(2)}.png`, `store-${HASH}.png`, `uploads/store-${HASH}.png/x`]) {
      expect(pressUploadHash(other)).toBeNull();
    }
  });

  it('stamps a line `desk` for the hosted page and `maws` for a Mac, as the service’s remote put does', () => {
    for (const deviceClass of ['web-cards', 'native-mac'] as const) expect(pressBy(deviceClass)).toBe(byOf(deviceClass));
    expect(pressBy('web-cards')).toBe('desk');
    expect(pressBy('native-mac')).toBe('maws');
  });

  it('takes an answer, a dismissal and a retract as the set’s press lines less what the machine and the door add', () => {
    expect(questionPressError(press())).toBeNull();
    expect(questionPressError(press({ lines: [{ v: 1, key: 'desk-00000002', kind: 'dismiss', id: 'q1', bound: { id: 'q1', revision: 2, digest: DIGEST } }] }))).toBeNull();
    expect(questionPressError(press({ lines: [{ v: 1, key: 'desk-00000003', kind: 'retract', target: 'desk-00000001' }] }))).toBeNull();
    expect(questionPressError(press({ bound: { keeper: SESSION, keeperGen: 3 } }))).toBeNull();
    const image = pressUploadName(HASH, 'image/png');
    expect(questionPressError(press({ lines: [answer({ images: [image] }), answer({ key: 'desk-00000004', id: 'q2', bound: { id: 'q2', revision: 2, digest: DIGEST }, images: [image] })], bytes: [HASH] }))).toBeNull();
  });

  it('refuses each shape the door, or the machine, would not take, in its order', () => {
    const cases: Array<[string, Partial<Press>]> = [
      ['a record that is no session id', { record: 'not-a-session' }],
      ['no record', { record: null }],
      ['a bound of another shape', { bound: { keeper: SESSION } }],
      ['a bound with a member more', { bound: { keeper: SESSION, keeperGen: 1, page: 'x' } }],
      ['a bound whose generation is no count', { bound: { keeper: SESSION, keeperGen: -1 } }],
      ['a bound whose keeper is no session', { bound: { keeper: 'k', keeperGen: 1 } }],
      ...(['by', 'press', 'at', 'batch'] as const).map((field): [string, Partial<Press>] => [`a line naming ${field}`, { lines: [answer({ [field]: field === 'press' ? { at: '2026-12-05T10:00:00.000Z' } : field === 'by' ? 'desk' : field === 'at' ? '2026-12-05T10:00:00.000Z' : 'batch-0001' })] }]),
      ['an answer with no bound', { lines: [answer({ bound: undefined })] }],
      ['a retract with a bound', { lines: [{ v: 1, key: 'desk-00000003', kind: 'retract', target: 'desk-00000001', bound: { id: 'q1', revision: 2, digest: DIGEST } }] }],
      ['a line of a kind no press carries', { lines: [{ v: 1, key: 'desk-00000003', kind: 'delivered', keys: ['desk-00000001'] }] }],
      ['an image not named by its hash', { lines: [answer({ images: ['uploads/maws-1.png'] })], bytes: [] }],
      ['an image whose hash the press does not bring', { lines: [answer({ images: [pressUploadName(OTHER_HASH, 'image/png')] })], bytes: [HASH] }],
      ['a file no line names', { bytes: [HASH] }],
      ['more lines than one Send', { lines: Array.from({ length: 51 }, (_, i) => answer({ key: `desk-${String(i).padStart(8, '0')}` })) }],
    ];
    for (const [what, fields] of cases) expect(questionPressError(press(fields)), what).toEqual(expect.any(String));
  });
});
