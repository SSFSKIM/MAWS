// The sheet's memory on a store's host (the hosted store's H7, M4: docs/doperpowers/plans/2026-12-06-hosted-store-h7-
// components.md, "M4", KS12): what a press that appended nothing ends, the notes another page's verdicts make, and
// `reconcile`'s store mode, each answering the same memory when nothing changed, as a mount calls them at every render.
import { describe, expect, it } from 'vitest';
import type { SheetLine, SheetModel } from '@shared/sheet/model';
import type { PressStanding, StorePress } from '@shared/store-host/host';
import { SHEET_WORDS } from './copy';
import { EMPTY_MEMORY, closeStoreNote, endPresses, notesOfVerdicts, reconcile, reconcileStore, startSend, type SheetMemory } from './memory';
import { CLASH, FIXTURE, NOTICES, sheetOf } from './test-support/questions';

const NA = SHEET_WORDS.store.notApplied;
const AT = '2026-12-06T10:00:00.000Z';
const MODEL = sheetOf([CLASH, NOTICES, FIXTURE]);
const answer = (key: string, id: string): SheetLine => ({ v: 1, key, kind: 'answer', id, revision: 1, picks: ['x'], by: 'desk' });
const LINES = [answer('desk-0001', 'q4'), answer('desk-0002', 'q5'), answer('desk-0003', 'q7')];
const draft = { revision: 1, picks: ['x'], text: '', images: [] };
/** The memory after a Send of `LINES` released by the host's answer: the acts as `startSend` made them, the slot free. */
const sent = (): SheetMemory => {
  const drafts = new Map(LINES.map((line) => [line.id!, draft]));
  return { ...startSend({ ...EMPTY_MEMORY, drafts, headers: new Map([['q7', 'Fixture']]) }, LINES, 0, 'a-1', { drafts }), sending: null };
};
const pressOf = (standing: PressStanding, lines: SheetLine[] | null = LINES): StorePress<SheetLine> => ({ key: 'press-1', record: MODEL.session, recorded: AT, lines, standing });
const ended = (fields: Record<string, unknown>) => ({ key: 'press-1', state: 'answered', at: AT, ...fields }) as PressStanding;

describe('endPresses', () => {
  it('ends each act of a press refused, its draft kept: one note for the Send, and one of its own where the question is gone, with its header', () => {
    const gone: SheetModel = { ...MODEL, open: MODEL.open.filter((question) => question.id !== 'q7') };
    const memory = sent();
    const next = endPresses(memory, gone, [pressOf(ended({ refusal: 'read-only' }))], 'studio');
    expect(next.acts.map((act) => [act.key, act.state, act.note, act.draft !== null, act.header ?? null])).toEqual([
      ['desk-0001', 'failed', NA['read-only']('studio'), false, null],
      ['desk-0003', 'failed', NA['read-only']('studio'), true, 'Fixture'],
    ]);
    expect([...next.drafts.keys()]).toEqual(['q4', 'q5', 'q7']);
    expect(endPresses(next, gone, [pressOf(ended({ refusal: 'read-only' }))], 'studio')).toBe(next);
  });

  it('says nothing of a cancel, touches no line with a verdict or one a Send in flight holds, and nothing of a press that appended its lines', () => {
    const memory = sent();
    expect(endPresses(memory, MODEL, [pressOf(ended({ end: 'cancelled' }))], 'studio').acts).toEqual([]);
    expect(endPresses(memory, MODEL, [pressOf(ended({ receipt: { sheet: 'appended', lines: 3 }, verdicts: {} }))], 'studio')).toBe(memory);
    expect(endPresses(memory, MODEL, [pressOf({ state: 'waiting' })], 'studio')).toBe(memory);
    expect(endPresses(memory, MODEL, [pressOf(ended({ end: 'cancelled' }), null)], 'studio')).toBe(memory); // no lines: no act is named
    const held = { ...memory, sending: { attempt: 'a-1', lines: LINES, state: 'sending' as const, note: null } };
    expect(endPresses(held, MODEL, [pressOf(ended({ end: 'cancelled' }))], 'studio')).toBe(held);
  });
});

describe('notesOfVerdicts', () => {
  const verdicts = ended({
    receipt: { sheet: 'appended', lines: 4 },
    verdicts: {
      'desk-0101': { verdict: 'closed', kind: 'answer', at: AT, id: 'q9', how: 'answered' },
      'desk-0102': { verdict: 'too-late', kind: 'retract', at: AT, target: 'desk-0001' },
      'desk-0103': { verdict: 'applied', kind: 'answer', at: AT, id: 'q8' },
      'desk-0104': { verdict: 'retracted', kind: 'answer', at: AT, id: 'q6' },
    },
  });

  it('notes a closed and a too-late verdict no act holds, once, and nothing else; a closed note stays closed', () => {
    const next = notesOfVerdicts(EMPTY_MEMORY, MODEL, [pressOf(verdicts, null), pressOf({ state: 'handed' }, [answer('desk-0001', 'q4')])], 'studio', 0);
    expect(next.acts.map((act) => [act.key, act.state, act.id, act.note])).toEqual([
      ['desk-0101', 'closed', 'q9', NA.closed('studio')],
      ['desk-0102', 'too-late', 'q4', SHEET_WORDS.notes.tooLate('q4')],
    ]);
    expect(notesOfVerdicts(next, MODEL, [pressOf(verdicts, null)], 'studio', 0)).toBe(next);
    const closed = closeStoreNote(next, 'desk-0101');
    expect(notesOfVerdicts(closed, MODEL, [pressOf(verdicts, null)], 'studio', 0)).toBe(closed);
    expect(reconcileStore(closed, MODEL, [pressOf(verdicts, null)], 'studio', 0).acts.map((act) => act.key)).toEqual(['desk-0102']);
  });
});

describe('reconcile on a store’s sheet', () => {
  it('forgets an applied line at its verdict, which a door’s sheet keeps until delivered', () => {
    const memory = sent();
    const model: SheetModel = { ...MODEL, sent: [{ key: 'desk-0001', verdict: 'applied', kind: 'answer', at: AT, id: 'q4', state: 'accepted' }] };
    expect(reconcile(memory, model, { mac: 'studio' }).acts.map((act) => act.key)).toEqual(['desk-0002', 'desk-0003']);
    expect(reconcile(memory, model).acts.map((act) => [act.key, act.state])).toEqual([['desk-0001', 'accepted'], ['desk-0002', 'sending'], ['desk-0003', 'sending']]);
  });

  it('answers the same memory when nothing changed, through every step', () => {
    const once = reconcileStore(sent(), MODEL, [pressOf(ended({ refusal: 'old-door' }))], 'studio');
    expect(reconcileStore(once, MODEL, [pressOf(ended({ refusal: 'old-door' }))], 'studio')).toBe(once);
  });
});
