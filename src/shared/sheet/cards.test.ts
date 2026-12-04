// The phone's cut (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q1, V4,
// V14 and V15): a pending outcome carries its receipt and nothing longer, the references a phone may fetch, the ids the
// count counts and those it keeps counted, a door's word as the model's `sent` holds it, and the part's message.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cardsItems, cardsOutcome, cardsReferences, liveIds, sentOfPut, SheetCardsBodySchema, waitingIds } from './cards';
import { SheetModelSchema, SheetOutcomeSchema, SheetPutEntrySchema, SheetSentSchema, type SheetModel, type SheetOutcome, type SheetPutEntry, type SheetQuestion } from './model';
import { summaryOf } from './read';
import { codePoints } from './text';
import { cutPages, viewItems } from './view';
import { receiptOf } from './words';
import { readerModel } from '../../../test/support/sheet-records';

const FIXTURES = join(__dirname, '../../../test/fixtures/sheet/set/fixtures');
const AT = '2026-11-30T10:00:00.000Z';
const NO_FACTS = { appSessionId: null, title: null, live: null };

const answered = (text: string, picks: string[] = []): SheetOutcome => ({
  key: 'cli-0000c630', id: 'q7', revision: 1, by: 'cli', at: AT, acceptedAt: AT, recipient: 'main', taken: false, acrossStop: false,
  kind: 'answer', images: ['uploads/sketch.png'], textFile: `texts/${'e'.repeat(64)}.txt`, picks, text, places: picks.map(() => 1),
  question: { askedAt: AT, asker: 'main', header: 'Plan', multiSelect: false, options: ['Keep it', 'Drop it'], question: 'Keep the plan?' },
});
const dismissed: SheetOutcome = { key: 'cli-0000c631', id: 'q8', revision: 2, by: 'maws', at: AT, acceptedAt: AT, recipient: { agentId: 'agent-1' }, taken: true, acrossStop: false, kind: 'dismiss', question: { askedAt: AT, asker: 'main', multiSelect: false, options: [], question: 'Later?' } };

const question = (id: string, refs: string[], queued?: boolean): SheetQuestion => ({
  id, revision: 1, asker: 'main', question: `Question ${id}?`, options: [{ label: 'Yes' }], multiSelect: false, askedAt: AT, callId: `toolu_${id}`, handle: id,
  references: refs.map((sha256) => ({ kind: 'text', path: `src/${sha256.slice(0, 4)}.ts`, abs: `/Users/me/work/proj/src/${sha256.slice(0, 4)}.ts`, sha256, bytes: 10, size: 10, mtimeMs: 1, startLine: 1, numLines: 1, totalLines: 1, changed: false })),
  ...(queued ? { queued: { key: `cli-queued-${id}`, kind: 'answer' as const, picks: ['Yes'], text: '', images: [], revision: 1, by: 'cli' as const } } : {}),
});
const model = (over: Partial<SheetModel>): SheetModel => ({ v: 1, session: '5eed0000-0000-4000-8000-0000000c6302', seq: 3, open: [], hidden: [], sent: [], pending: [], closed: {}, ...over });

describe('a pending outcome on the phone (V14)', () => {
  it('carries at most its receipt of a long answer with no pick, and no image or text file', () => {
    const long = answered('x'.repeat(20_000));
    const mapped = cardsOutcome(long);
    expect(mapped.kind).toBe('answer');
    if (mapped.kind !== 'answer') return;
    expect(codePoints(mapped.text)).toBeLessThanOrEqual(codePoints(receiptOf([], long.kind === 'answer' ? long.text : '')));
    expect(mapped.text).toBe('x'.repeat(80));
    expect(mapped.images).toEqual([]);
    expect('textFile' in mapped).toBe(false);
    expect(SheetOutcomeSchema.safeParse(mapped).success).toBe(true);
    expect({ ...mapped, text: undefined, images: undefined, receiptCut: undefined }).toEqual({ ...long, text: undefined, images: undefined, textFile: undefined });
  });

  // The owner's look (2026-12-01): the phone holds only the receipt, so it is told that the answer ran past it
  it('says beside the receipt that the answer ran past it, and only then; the flag survives the part’s parse', () => {
    expect(cardsOutcome(answered('x'.repeat(81)))).toMatchObject({ text: 'x'.repeat(80), receiptCut: true });
    expect('receiptCut' in cardsOutcome(answered('x'.repeat(80)))).toBe(false);
    expect('receiptCut' in cardsOutcome(answered('y'.repeat(500), ['Keep it']))).toBe(false);
    expect('receiptCut' in cardsOutcome(dismissed)).toBe(false);
    const items = cardsItems(model({ pending: [answered('x'.repeat(81))] }));
    const page = { v: 1, session: '5eed0000-0000-4000-8000-0000000c6302', exists: true, seq: 3, cut: '0'.repeat(32), page: 0, pages: 1, items, door: { known: false } };
    const parsed = SheetCardsBodySchema.parse({ sheet: { state: 'page', page, unreadable: false, fresh: true } });
    expect(parsed.sheet.state === 'page' && parsed.sheet.page.items[0]).toMatchObject({ part: 'pending', outcome: { receiptCut: true } });
    expect(SheetOutcomeSchema.safeParse({ ...answered('x'), receiptCut: false }).success).toBe(false); // true, or absent
  });

  it('carries no text for an answer with picks, which its receipt draws instead, and a dismissal as it is', () => {
    const mapped = cardsOutcome(answered('and a note of 20,000 characters'.padEnd(20_000, '.'), ['Keep it']));
    expect(mapped).toMatchObject({ kind: 'answer', picks: ['Keep it'], text: '', images: [] });
    expect(SheetOutcomeSchema.safeParse(mapped).success).toBe(true);
    expect(cardsOutcome(dismissed)).toEqual(dismissed);
  });

  it('cuts a record whose pending outcomes hold forty answers of 20,000 characters into one page, which the view cuts into several', () => {
    const pending = Array.from({ length: 40 }, (_, n) => ({ ...answered('t'.repeat(20_000)), key: `cli-pend${String(n).padStart(4, '0')}`, id: `q${100 + n}` }));
    const heavy = model({ open: [question('q1', [])], pending });
    expect(cutPages(viewItems(heavy)).length).toBeGreaterThan(1);
    const pages = cutPages(cardsItems(heavy));
    expect(pages).toHaveLength(1);
    expect(pages[0]!.map((item) => item.part)).toEqual([...pending.map(() => 'pending'), 'open']);
  });

  it('leaves every item but a pending outcome as the view has it', () => {
    const sheet = model({ open: [question('q1', ['a'.repeat(64)], true)], hidden: [{ id: 'q4', key: 'cli-queued-d4' }], sent: [{ key: 'cli-queued-d4', state: 'queued', kind: 'dismiss', id: 'q4' }], pending: [answered('short')] });
    const view = viewItems(sheet);
    const cards = cardsItems(sheet);
    expect(cards.slice(1)).toEqual(view.slice(1));
    expect(cards[0]).toEqual({ part: 'pending', outcome: cardsOutcome(sheet.pending[0]!) });
  });
});

describe('the references a phone may fetch (V4)', () => {
  it('are every reference of every open question, and nothing of a hidden, closed or pending one', () => {
    const sheet = model({ open: [question('q1', ['a'.repeat(64), 'b'.repeat(64)]), question('q2', ['c'.repeat(64)], true)], hidden: [{ id: 'q4', key: 'cli-queued-d4' }], pending: [answered('short')] });
    expect([...cardsReferences(sheet)].sort()).toEqual(['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)]);
    expect(cardsReferences(model({})).size).toBe(0);
  });
});

describe('the ids the count counts (V15, V16)', () => {
  it('number the summary’s open for every model of the pinned set', () => {
    let models = 0;
    for (const name of readdirSync(FIXTURES)) {
      for (const side of ['before', 'after'] as const) {
        const raw = readerModel(name, side); // C10 (§W11): the model this build's reader computes
        if (raw === null) continue; // a side with no readable record
        const sheet = SheetModelSchema.parse(raw);
        expect(waitingIds(sheet), `${name} ${side}`).toHaveLength(summaryOf(sheet, NO_FACTS).open);
        models += 1;
      }
    }
    expect(models).toBeGreaterThan(10);
  });

  it('leave out a question with a queued answer and one hidden by a queued dismissal, which stay live', () => {
    const sheet = model({ open: [question('q1', []), question('q2', [], true), question('q3', [])], hidden: [{ id: 'q4', key: 'cli-queued-d4' }] });
    expect(waitingIds(sheet)).toEqual(['q1', 'q3']);
    expect(liveIds(sheet)).toEqual(['q1', 'q2', 'q3', 'q4']);
  });
});

describe('a door’s word as the model’s sent holds it', () => {
  // Each verdict the door prints, as sminos's put prints it: `{ key, state: <the verdict>, ...<the verdict's fields> }`
  const entries: SheetPutEntry[] = [
    { key: 'desk-0000c601', state: 'applied', verdict: 'applied', kind: 'answer', at: AT, id: 'q1' },
    { key: 'desk-0000c602', state: 'applied', verdict: 'applied', kind: 'dismiss', at: AT, id: 'q2' },
    { key: 'desk-0000c603', state: 'stale', verdict: 'stale', kind: 'answer', at: AT, id: 'q3', current: 2 },
    { key: 'desk-0000c604', state: 'closed', verdict: 'closed', kind: 'answer', at: AT, id: 'q4', how: 'withdrawn' },
    { key: 'desk-0000c605', state: 'retracted', verdict: 'retracted', kind: 'answer', at: AT, id: 'q5' },
    { key: 'desk-0000c606', state: 'retracted', verdict: 'retracted', kind: 'retract', at: AT, target: 'desk-0000c605' },
    { key: 'desk-0000c607', state: 'retracted', verdict: 'retracted', kind: 'unseen', at: AT, by: 'desk-0000c608' },
    { key: 'desk-0000c609', state: 'too-late', verdict: 'too-late', kind: 'retract', at: AT, target: 'desk-0000c601' },
  ];

  it('is an entry the model’s schema takes for each verdict, `applied` as `accepted`, and nothing for `queued`', () => {
    for (const entry of entries) {
      expect(SheetPutEntrySchema.safeParse(entry).success, entry.key).toBe(true);
      const sent = sentOfPut(entry);
      expect(sent, entry.key).not.toBeNull();
      expect(SheetSentSchema.safeParse(sent).success, entry.key).toBe(true);
      expect(sent!.state, entry.key).toBe(entry.state === 'applied' ? 'accepted' : entry.state);
      expect(sent!.key).toBe(entry.key);
    }
    expect(sentOfPut({ key: 'desk-0000c610', state: 'queued' })).toBeNull();
  });

  it('claims no verdict an entry does not carry the fields of', () => {
    expect(sentOfPut({ key: 'desk-0000c611', state: 'stale', kind: 'answer', at: AT })).toBeNull();
  });
});

describe('the part’s message (§Q4)', () => {
  it('is a page with its unreadable flag, or the unavailable state, and nothing else', () => {
    const page = { v: 1, session: '5eed0000-0000-4000-8000-0000000c6302', exists: true, seq: 3, cut: '0'.repeat(32), page: 0, pages: 1, items: cardsItems(model({ open: [question('q1', [])] })), door: { known: false } };
    expect(SheetCardsBodySchema.safeParse({ sheet: { state: 'page', page, unreadable: false, fresh: true } }).success).toBe(true);
    expect(SheetCardsBodySchema.safeParse({ sheet: { state: 'page', page, unreadable: false } }).success).toBe(false); // the branch review: a page says whether it is fresh
    expect(SheetCardsBodySchema.safeParse({ sheet: { state: 'unavailable' } }).success).toBe(true);
    expect(SheetCardsBodySchema.safeParse({ sheet: { state: 'unavailable' }, pendingItems: [] }).success).toBe(false);
    expect(SheetCardsBodySchema.safeParse({ sheet: { state: 'page', page } }).success).toBe(false);
    expect(SheetCardsBodySchema.safeParse({ sheet: { state: 'unavailable', page } }).success).toBe(false);
  });
});
