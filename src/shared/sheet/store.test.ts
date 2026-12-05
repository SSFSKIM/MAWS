// A sheet as the store's `question` record (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS5 to QS8):
// the notice and its line, the newest question asked, the keyed id of a private count, the files a record names and its
// body, each held to the envelope's guard where the envelope carries it.
import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isStoreBytes, isStoreNotice } from 'org-protocol';
import { readerModel } from '../../../test/support/sheet-records';
import { sha256Bytes } from '@shared/composer/sha256';
import { SheetModelSchema, type SheetModel, type SheetQuestion } from './model';
import { newestQuestion, privateNoticeId, QuestionBodySchema, questionBody, questionBytes, questionLine, questionNotice } from './store';
import { sheetCalm } from './store-source';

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

describe('privateNoticeId (QS8)', () => {
  const secret = new Uint8Array(32).map((_, i) => i + 1);

  it('is the first 32 hexadecimal digits of HMAC-SHA-256 of the storage session, a line feed and the question, under the secret', () => {
    const expected = createHmac('sha256', secret).update(`${SESSION}\nq7`).digest('hex').slice(0, 32);
    expect(privateNoticeId(secret, SESSION, 'q7')).toBe(expected);
    // a known vector, so the id never moves with an implementation
    expect(privateNoticeId(new Uint8Array(32), SESSION, 'q1')).toBe(createHmac('sha256', new Uint8Array(32)).update(`${SESSION}\nq1`).digest('hex').slice(0, 32));
    // a key longer than a block is hashed first, as HMAC states
    const long = new Uint8Array(100).fill(7);
    expect(privateNoticeId(long, SESSION, 'q1')).toBe(createHmac('sha256', long).update(`${SESSION}\nq1`).digest('hex').slice(0, 32));
  });

  it('is not the unkeyed digest’s prefix, differs between sheets and between secrets, and is the same at every call', () => {
    const unkeyed = createHash('sha256').update(`${SESSION}\nq7`).digest('hex').slice(0, 32);
    expect(privateNoticeId(secret, SESSION, 'q7')).not.toBe(unkeyed);
    expect(privateNoticeId(secret, SESSION, 'q7')).toBe(privateNoticeId(secret, SESSION, 'q7'));
    expect(privateNoticeId(secret, SESSION, 'q7')).not.toBe(privateNoticeId(secret, '5e550000-0000-4000-8000-000000000002', 'q7'));
    expect(privateNoticeId(secret, SESSION, 'q7')).not.toBe(privateNoticeId(new Uint8Array(32), SESSION, 'q7'));
    expect(privateNoticeId(secret, SESSION, 'q7')).toMatch(/^[0-9a-f]{32}$/);
  });

  it('rests on a SHA-256 of bytes that is the standard one', () => {
    for (const bytes of [new Uint8Array(0), new Uint8Array(55).fill(1), new Uint8Array(64).fill(2), new Uint8Array(1000).map((_, i) => i)]) {
      expect(Buffer.from(sha256Bytes(bytes)).toString('hex')).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
  });
});

describe('questionBytes (QS6)', () => {
  const ref = (n: number, fields: Record<string, unknown> = {}) => ({ path: `f${n}`, abs: `/scratch/f${n}`, sha256: n.toString(16).padStart(64, '0'), bytes: n, size: n, mtimeMs: 0, kind: 'text' as const, startLine: 1, numLines: 1, totalLines: 1, changed: null, ...fields });

  it('names each open question’s references once, in the sheet’s order, by hash, size and type', () => {
    const m = model('references', 'before');
    const bytes = questionBytes(m);
    expect(bytes.map((b) => b.type)).toEqual(['text/plain', 'text/plain', 'image/png']);
    expect(bytes.every(isStoreBytes)).toBe(true);
    expect(bytes[2]).toEqual({ sha256: '36c907715b80d7cdad0e196256966a3353b771387aefb1116d8769dacc81b675', size: 68, type: 'image/png' });
  });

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

  it('sends every reference’s `changed` null, the keeper and its chain, and a digest under each open question', () => {
    const m = model('references', 'before');
    const digests = Object.fromEntries(m.open.map((q) => [q.id, 'a'.repeat(64)]));
    const body = questionBody(m, m.session, digests);
    expect(body).toMatchObject({ keeper: m.session, keeperGen: 0, formerKeepers: [], digests });
    const refs = 'items' in body ? body.items.flatMap((i) => (i.part === 'open' ? i.question.references : [])) : [];
    expect(refs.length).toBeGreaterThan(0);
    expect(refs.every((r) => r.changed === null)).toBe(true);
    expect('fellBack' in body).toBe(false);
  });

  it('refuses a body out of shape, and takes the unreadable one', () => {
    expect(QuestionBodySchema.safeParse({ v: 1, session: SESSION, keeper: SESSION, keeperGen: 0, unreadable: true }).success).toBe(true);
    expect(QuestionBodySchema.safeParse({ v: 1, session: SESSION, keeper: SESSION, keeperGen: 0, unreadable: true, items: [] }).success).toBe(false);
  });
});

describe('sheetCalm', () => {
  it('is calm with nothing in its view, and not with a not-delivered outcome', () => {
    expect(sheetCalm(empty())).toBe(true);
    expect(sheetCalm(model('fallback-asked', 'after'))).toBe(false);
    expect(sheetCalm(model('references', 'before'))).toBe(false);
  });
});
