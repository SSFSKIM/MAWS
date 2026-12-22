// A sheet's record as the components read it, and a Send as a press signs it (the hosted store's H7, M4:
// docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The sheet's rules for a press and a copy"; S16, S18).
// Bodies are made by H4's own `questionBody` over the pinned set's models; presses are in the shapes the store gives.
import { describe, expect, it } from 'vitest';
import { isStoreStub, type Press, type PressFate, type StoreEnvelope, type StoreRead } from 'org-protocol';
import { readerModel } from '../../../test/support/sheet-records';
import type { StorePress } from '@shared/store-host/host';
import { SheetModelSchema, type SheetLine, type SheetModel, type SheetReference } from './model';
import { summaryOf as modelSummary } from './read';
import { bodyOfBytes, pressLinesOf, questionBody, questionPressError, sentOfVerdicts, sheetOfRecord, sheetsAt, summaryOf, type CopiedSheet, type QuestionBody } from './store';
import { modelOfView, NEUTRAL_DOOR, viewItems } from './view';

const model = (name: string, side: 'before' | 'after' = 'before'): SheetModel => SheetModelSchema.parse(readerModel(name, side));
const AT = '2026-12-06T10:00:00.000Z';
const digestOf = (n: number) => n.toString(16).padStart(64, '0');
const digests = (m: SheetModel) => Object.fromEntries(m.open.map((question, i) => [question.id, digestOf(i + 1)]));
const envelope = (session: string, keeper = session): StoreEnvelope => ({ v: 1, kind: 'question', id: session, whose: { of: 'session', session: keeper, project: null, owners: [] }, lapses: null, bytes: [] });
const read = (body: QuestionBody | Record<string, unknown>, keeper?: string): Pick<StoreRead, 'envelope' | 'body'> => ({ envelope: envelope(body.session as string, keeper), body: body as Record<string, unknown> });
const recordOf = (m: SheetModel, keeper = m.session) => read(questionBody(m, keeper, digests(m)), keeper);
type Answered = Extract<PressFate, { state: 'answered' }>;
const answered = (key: string, verdicts: Record<string, Record<string, unknown>>, receipt: Record<string, unknown> = { sheet: 'appended', lines: 1 }): Answered => ({ key, state: 'answered', at: AT, receipt, verdicts });
const pressOf = (record: string, standing: StorePress<SheetLine>['standing'], lines: SheetLine[] | null = null): StorePress<SheetLine> => ({ key: 'press-0001', record, recorded: AT, lines, standing });
const sheet = (copied: CopiedSheet | null) => {
  if (copied?.is !== 'sheet') throw new Error(`not a sheet: ${copied?.is}`);
  return copied;
};

describe('sentOfVerdicts', () => {
  it('gives each verdict as the model’s entry under its line’s key, `applied` as accepted, and leaves out one that does not parse', () => {
    const fate = answered('press-0001', {
      'desk-0001': { verdict: 'applied', kind: 'answer', at: AT, id: 'q1' },
      'desk-0002': { verdict: 'closed', kind: 'dismiss', at: AT, id: 'q2', how: 'answered' },
      'desk-0003': { verdict: 'too-late', kind: 'retract', at: AT, target: 'desk-0000' },
      'desk-0004': { verdict: 'applied', kind: 'retract', at: AT }, // no verdict the sheet's schema takes
      'desk-0005': { nothing: true },
    });
    expect(sentOfVerdicts([pressOf('s', fate), pressOf('s', { state: 'waiting' })])).toEqual([
      { key: 'desk-0001', verdict: 'applied', kind: 'answer', at: AT, id: 'q1', state: 'accepted' },
      { key: 'desk-0002', verdict: 'closed', kind: 'dismiss', at: AT, id: 'q2', how: 'answered', state: 'closed' },
      { key: 'desk-0003', verdict: 'too-late', kind: 'retract', at: AT, target: 'desk-0000', state: 'too-late' },
    ]);
  });
});

describe('sheetOfRecord', () => {
  it('over a body made by questionBody gives the model viewItems was made from, as far as a view carries it, and what the body would have the sheet draw', () => {
    for (const name of ['answer-applied', 'batch', 'stopped-queue', 'references', 'fallback-asked', 'keeper-chain']) {
      const m = model(name);
      const copied = sheet(sheetOfRecord(recordOf(m), []));
      // what a body leaves out of the view: each reference's `changed`, an outcome's successor (questionBody, QS5)
      const sent: SheetModel = {
        ...m,
        open: m.open.map((question) => ({ ...question, references: question.references.map((reference) => ({ ...reference, changed: null })) })),
        pending: m.pending.map((outcome) => (outcome.notDelivered === undefined ? outcome : { ...outcome, notDelivered: { at: outcome.notDelivered.at, ...(outcome.notDelivered.sent === true ? { sent: true as const } : {}) } })),
      };
      const viewed = modelOfView({ session: m.session, exists: true, seq: m.seq, cut: '', items: viewItems(sent), door: NEUTRAL_DOOR }, { sent: [], closed: {} })!.model;
      expect(copied.model, name).toEqual({ ...viewed, closed: copied.model.closed });
      expect(Object.keys(copied.model.closed).every((id) => m.closed[id]?.how === 'withdrawn'), name).toBe(true);
      expect(copied.shown, name).toEqual({ keeper: m.session, keeperGen: m.keeperGen ?? 0, questions: Object.fromEntries(m.open.map((q, i) => [q.id, { revision: q.revision, digest: digestOf(i + 1) }])) });
      expect(copied.settling.size, name).toBe(0);
    }
  });

  it('keeps the keeper, its generation and its chain, and whether the record fell back', () => {
    const m = model('fallback-asked', 'after');
    const keeper = '5eed0000-0000-4000-8000-0000000000aa';
    const copied = sheet(sheetOfRecord(recordOf({ ...m, keeperGen: 2, formerKeepers: [m.session] }, keeper), []));
    expect(copied).toMatchObject({ session: m.session, keeper, keeperGen: 2, formerKeepers: [m.session], fellBack: true, shown: { keeper, keeperGen: 2 } });
  });

  it('strikes a key whose verdict the presses hold wherever the lagging body still carries it, and says which questions settle', () => {
    const m = model('batch'); // q1 and q2 queued, q3 hidden
    const fate = answered('press-0001', {
      'page-1401a001': { verdict: 'applied', kind: 'answer', at: AT, id: 'q1' },
      'page-1401a002': { verdict: 'stale', kind: 'answer', at: AT, id: 'q2', current: 2 },
      'page-1401d003': { verdict: 'closed', kind: 'dismiss', at: AT, id: 'q3', how: 'answered' },
    });
    const copied = sheet(sheetOfRecord(recordOf(m), [pressOf(m.session, fate)]));
    const q = (id: string) => copied.model.open.find((question) => question.id === id)!;
    expect(q('q1').queued?.key).toBe('page-1401a001'); // applied: the card says it is updating
    expect(q('q2').queued).toBeUndefined(); // stale: answerable again
    expect(copied.model.hidden).toEqual([{ id: 'q3', key: 'page-1401d003' }]);
    expect(copied.settling).toEqual(new Map([['q1', 'applied'], ['q3', 'other']]));
    // each key once, by its verdict: no queued entry stands beside it
    expect(copied.model.sent.map((entry) => [entry.key, entry.state])).toEqual([['page-1401a001', 'accepted'], ['page-1401a002', 'stale'], ['page-1401d003', 'closed']]);
  });

  it('strikes the line a retract took back, while the lagging body still carries it; one too late strikes nothing', () => {
    const m = model('batch'); // q1 and q2 queued, q3 hidden
    const retracts = (verdict: 'retracted' | 'too-late') =>
      answered('press-0001', {
        'page-1401r001': { verdict, kind: 'retract', at: AT, target: 'page-1401a001' },
        'page-1401r003': { verdict, kind: 'retract', at: AT, target: 'page-1401d003' },
      });
    const took = sheet(sheetOfRecord(recordOf(m), [pressOf(m.session, retracts('retracted'))]));
    expect(took.model.open.find((question) => question.id === 'q1')!.queued).toBeUndefined(); // no Take back nor Edit on it
    expect(took.model.hidden).toEqual([{ id: 'q3', key: 'page-1401d003' }]);
    expect(took.settling).toEqual(new Map([['q3', 'other']])); // the hidden row is updating, with no Take back
    expect(took.model.sent.some((entry) => entry.key === 'page-1401a001' || entry.key === 'page-1401d003')).toBe(false);
    const late = sheet(sheetOfRecord(recordOf(m), [pressOf(m.session, retracts('too-late'))]));
    expect(late.model.open.find((question) => question.id === 'q1')!.queued?.key).toBe('page-1401a001');
    expect(late.settling.size).toBe(0);
  });

  it('reads only the presses of its own record', () => {
    const m = model('batch');
    const fate = answered('press-0001', { 'page-1401a002': { verdict: 'stale', kind: 'answer', at: AT, id: 'q2', current: 2 } });
    const copied = sheet(sheetOfRecord(recordOf(m), [pressOf('5eed0000-0000-4000-8000-0000000000ff', fate)]));
    expect(copied.model.open.find((question) => question.id === 'q2')!.queued?.key).toBe('page-1401a002');
    expect(copied.model.sent.every((entry) => entry.state === 'queued')).toBe(true);
  });

  it('over a real stub gives its session, keeper and title; an unreadable body its keeper; anything else null', () => {
    const session = '5eed0000-0000-4000-8000-0000000000e1';
    const keeper = '5eed0000-0000-4000-8000-0000000000e2';
    const stub = { stub: 'too-large', title: 'Winter timetable import', state: 'open' };
    expect(isStoreStub(stub)).toBe(true);
    expect(sheetOfRecord({ envelope: envelope(session, keeper), body: stub }, [])).toEqual({ is: 'too-large', session, keeper, title: 'Winter timetable import' });
    expect(sheetOfRecord(read({ v: 1, session, keeper, keeperGen: 3, unreadable: true }, keeper), [])).toEqual({ is: 'unreadable', session, keeper, keeperGen: 3 });
    expect(sheetOfRecord(read({ v: 2, session }), [])).toBeNull();
  });
});

describe('pressLinesOf (S16)', () => {
  const shown = { keeper: 'k', keeperGen: 0, questions: { q1: { revision: 2, digest: digestOf(7) }, q2: { revision: 1, digest: digestOf(8) } } };
  const answer: SheetLine = { v: 1, key: 'desk-0001', kind: 'answer', id: 'q1', revision: 2, picks: ['Yes'], by: 'desk' };
  const dismiss: SheetLine = { v: 1, key: 'desk-0002', kind: 'dismiss', id: 'q2', by: 'desk' };
  const retract: SheetLine = { v: 1, key: 'desk-0003', kind: 'retract', target: 'page-0001', by: 'desk' };

  it('signs no `by`, and each answer and dismissal under the bound that was drawn; a retract under none', () => {
    expect(pressLinesOf([retract, answer, dismiss], shown)).toEqual([
      { v: 1, key: 'desk-0003', kind: 'retract', target: 'page-0001' },
      { v: 1, key: 'desk-0001', kind: 'answer', id: 'q1', revision: 2, picks: ['Yes'], bound: { id: 'q1', revision: 2, digest: digestOf(7) } },
      { v: 1, key: 'desk-0002', kind: 'dismiss', id: 'q2', bound: { id: 'q2', revision: 1, digest: digestOf(8) } },
    ]);
  });

  it('is null for a question `shown` does not hold, and for an answer to a revision not drawn', () => {
    expect(pressLinesOf([{ ...answer, id: 'q3' }], shown)).toBeNull();
    expect(pressLinesOf([{ ...answer, revision: 1 }], shown)).toBeNull();
    expect(pressLinesOf([{ ...dismiss, id: '__proto__' }], shown)).toBeNull();
  });

  it('over the pin’s queued lines gives lines questionPressError takes', () => {
    const m = model('batch');
    const copied = sheet(sheetOfRecord(recordOf(m), []));
    const lines: SheetLine[] = m.open.map((question) => ({ v: 1, key: question.queued!.key, kind: 'answer', id: question.id, revision: question.revision, picks: question.queued!.picks, ...(question.queued!.text === '' ? {} : { text: question.queued!.text }), by: 'desk' }));
    lines.push({ v: 1, key: 'desk-1401d009', kind: 'dismiss', id: 'q1', by: 'desk' }, { v: 1, key: 'desk-1401r010', kind: 'retract', target: 'page-1401d003', by: 'desk' });
    const signed = pressLinesOf(lines, copied.shown)!;
    expect(signed).toHaveLength(4);
    const press = { v: 1, key: 'press-0001', org: 'o', machine: 'm', member: 'a'.repeat(32), device: 'd', kind: 'question', record: m.session, bound: { keeper: copied.shown.keeper, keeperGen: copied.shown.keeperGen }, lines: signed, bytes: [], signed: AT, sig: {} } as unknown as Press;
    expect(questionPressError(press)).toBeNull();
  });
});

describe('summaryOf', () => {
  it('counts a sheet as a machine’s summary does, with the host’s title, no `live`, its keeper where another, and a fallen-back record as moved', () => {
    const m = model('fallback-asked', 'after');
    const keeper = '5eed0000-0000-4000-8000-0000000000aa';
    const copied = sheet(sheetOfRecord(recordOf(m, keeper), []));
    const row = summaryOf(copied, 'Export');
    expect(row).toEqual({ ...modelSummary(copied.model, { appSessionId: null, title: 'Export', live: null }), keeper, moved: true });
    expect(row.notDelivered).toBeGreaterThan(0);
    expect(summaryOf(sheet(sheetOfRecord(recordOf(model('answer-applied')), [])), null)).toMatchObject({ title: null, open: 1, queued: 1 });
  });

  it('gives an unreadable record’s row', () => {
    const session = '5eed0000-0000-4000-8000-0000000000e1';
    expect(summaryOf({ is: 'unreadable', session, keeper: session, keeperGen: 0 }, null)).toEqual({ session, appSessionId: null, title: null, live: null, seq: 0, open: 0, queued: 0, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: true });
  });
});

describe('sheetsAt (S18)', () => {
  it('names all three roles of an id that is a storage session, a keeper and a former keeper at once', () => {
    const id = '5eed0000-0000-4000-8000-000000000001';
    const other = (n: number) => `5eed0000-0000-4000-8000-00000000010${n}`;
    const m = model('answer-applied');
    const own = sheet(sheetOfRecord(recordOf({ ...m, session: id }, other(9)), []));
    const keeps = sheet(sheetOfRecord(recordOf({ ...m, session: other(1) }, id), []));
    const stubKept: CopiedSheet = { is: 'too-large', session: other(2), keeper: id, title: 'Big' };
    const kept = sheet(sheetOfRecord(read(questionBody({ ...m, session: other(3), keeperGen: 1, formerKeepers: [id] }, other(4), digests(m)), other(4)), []));
    const unrelated = sheet(sheetOfRecord(recordOf({ ...m, session: other(5) }), []));
    expect(sheetsAt([unrelated, kept, stubKept, keeps, own], id)).toEqual({ own: id, keeps: [other(2), other(1)], kept: [other(3)] });
    expect(sheetsAt([own], other(9))).toEqual({ own: null, keeps: [id], kept: [] });
    expect(sheetsAt([unrelated], other(5))).toEqual({ own: other(5), keeps: [], kept: [] }); // a record that keeps itself is its own alone
  });
});

describe('bodyOfBytes', () => {
  const base = { path: 'a', abs: '/a', sha256: 'ab'.repeat(32), bytes: 3, size: 3, mtimeMs: 0, changed: null };
  it('reads a text reference by its own kind from bytes the store answered as application/octet-stream', () => {
    const reference: SheetReference = { ...base, kind: 'text', startLine: 1, numLines: 1, totalLines: 1 };
    expect(bodyOfBytes(reference, new TextEncoder().encode('héllo\n'))).toEqual({ kind: 'text', text: 'héllo\n' });
  });

  it('gives an image of the four types as base64 under its own type, and `gone` for an image of a type no viewer takes', () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]);
    expect(bodyOfBytes({ ...base, kind: 'image', mediaType: 'image/png' }, bytes)).toEqual({ kind: 'image', mediaType: 'image/png', data: Buffer.from(bytes).toString('base64') });
    expect(bodyOfBytes({ ...base, kind: 'image', mediaType: 'image/tiff' }, bytes)).toEqual({ kind: 'gone' });
  });
});
