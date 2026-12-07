// The sheet's memory on a store's host (the hosted store's H7, M4: docs/doperpowers/plans/2026-12-06-hosted-store-h7-
// components.md, "M4", KS12): what a press that appended nothing ends, the notes another page's verdicts make, and
// `reconcile`'s store mode, each answering the same memory when nothing changed, as a mount calls them at every render.
import { describe, expect, it } from 'vitest';
import type { SheetLine, SheetModel } from '@shared/sheet/model';
import type { PressStanding, StorePress } from '@shared/store-host/host';
import { SHEET_WORDS } from './copy';
import { EMPTY_MEMORY, closeStoreNote, editDraft, endPresses, foldVerdicts, letGoLost, reconcile, reconcileStore, seenPresses, settle, startSend, withHeaders, type SheetMemory } from './memory';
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

describe('settle’s press and seenPresses', () => {
  it('names the press on each act the host answered with one, until the presses show it, after which an erased press holds nothing', () => {
    const drafts = new Map(LINES.map((line) => [line.id!, draft]));
    const held = startSend({ ...EMPTY_MEMORY, drafts }, LINES, 0, 'a-1', { drafts });
    const queued = { ok: true as const, results: LINES.map((line) => ({ key: line.key, state: 'queued' as const })) };
    const settled = settle(held, 'a-1', queued, 'press-1');
    expect(settled.sending).toBeNull();
    expect(settled.acts.map((act) => act.press)).toEqual(['press-1', 'press-1', 'press-1']);
    expect(seenPresses(settled, MODEL, [])).toBe(settled);
    const seen = seenPresses(settled, MODEL, [pressOf({ state: 'waiting' })]);
    expect(seen.acts.every((act) => !('press' in act) && act.state === 'sending')).toBe(true);
    expect(seenPresses(seen, MODEL, [])).toBe(seen);
    expect(seenPresses(settled, MODEL, [pressOf({ state: 'waiting' }, null)])).toBe(settled); // a summary: no line to draw
    expect(settle(held, 'a-1', queued).acts.every((act) => act.press === undefined)).toBe(true); // a door's put names none
  });
});

describe('letGoLost', () => {
  it('keeps the acts of lines shown arrived and releases the rest under one note, their drafts kept', () => {
    const drafts = new Map(LINES.map((line) => [line.id!, draft]));
    const held = startSend({ ...EMPTY_MEMORY, drafts: new Map() }, LINES, 0, 'a-1', { drafts });
    const next = letGoLost(held, 'a-1', new Set([LINES[0]!.key]), 'lost');
    expect(next.sending).toBeNull();
    expect(next.acts.map((act) => [act.key, act.state, act.note])).toEqual([
      [LINES[0]!.key, 'sending', null],
      [LINES[1]!.key, 'failed', 'Not sent: lost'],
    ]);
    expect([...next.drafts.keys()]).toEqual(['q5', 'q7']);
    expect(letGoLost(held, 'a-1', new Set(LINES.map((line) => line.key)), 'lost')).toEqual({ ...held, sending: null });
    expect(letGoLost(held, 'a-2', new Set(), 'lost')).toBe(held);
  });
});

describe('endPresses', () => {
  it('ends each act of a press refused, its draft kept: one note for the Send, and one of its own where the question is gone', () => {
    const gone: SheetModel = { ...MODEL, open: MODEL.open.filter((question) => question.id !== 'q7') };
    const memory = sent();
    const next = endPresses(memory, gone, [pressOf(ended({ refusal: 'read-only' }))], 'studio');
    expect(next.acts.map((act) => [act.key, act.state, act.note, act.draft !== null, act.header ?? null])).toEqual([
      ['desk-0001', 'failed', NA['read-only']('studio'), false, null],
      ['desk-0003', 'failed', NA['read-only']('studio'), true, null], // its header is `withHeaders`'s to keep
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

describe('foldVerdicts', () => {
  // what `sheetOfRecord` puts in the model's `sent` from the presses' verdicts
  const verdicts: SheetModel = {
    ...MODEL,
    sent: [
      { key: 'desk-0101', verdict: 'closed', kind: 'answer', at: AT, id: 'q9', how: 'answered', state: 'closed' },
      { key: 'desk-0102', verdict: 'too-late', kind: 'retract', at: AT, target: 'desk-0001', state: 'too-late' },
      { key: 'desk-0103', verdict: 'applied', kind: 'answer', at: AT, id: 'q8', state: 'accepted' },
      { key: 'desk-0104', verdict: 'retracted', kind: 'answer', at: AT, id: 'q6', state: 'retracted' },
      { key: 'desk-0105', verdict: 'stale', kind: 'answer', at: AT, id: 'q5', current: 2, state: 'stale' },
    ],
  };
  const handed = pressOf({ state: 'handed' }, [answer('desk-0001', 'q4')]);

  it('makes a closed note, a too-late note naming the question its target stands on, and a listed question’s stale mark, once each, and nothing else', () => {
    const next = foldVerdicts(EMPTY_MEMORY, verdicts, [handed], 'studio', 0);
    expect(next.acts.map((act) => [act.key, act.state, act.id, act.note])).toEqual([
      ['desk-0101', 'closed', 'q9', NA.closed('studio')],
      ['desk-0102', 'too-late', 'q4', SHEET_WORDS.notes.tooLate('q4')],
      ['desk-0105', 'stale', 'q5', null],
    ]);
    expect(foldVerdicts(next, verdicts, [handed], 'studio', 0)).toBe(next);
    // closed by the person, or cleared by an edit, it is not made again
    const closed = closeStoreNote(next, 'desk-0101');
    const edited = editDraft(closed, NOTICES, { revision: 1, picks: ['Tidal restrictions'], text: '', images: [] });
    expect(edited.acts.map((act) => act.key)).toEqual(['desk-0102']);
    expect(foldVerdicts(edited, verdicts, [handed], 'studio', 0)).toBe(edited);
  });

  it('folds a verdict an act of this memory holds through `reconcile` alone, and does not make it anew once that act is cleared', () => {
    const mine = { ...sent(), acts: sent().acts.map((act) => (act.key === 'desk-0002' ? { ...act, key: 'desk-0105' } : act)) };
    const once = reconcileStore(mine, verdicts, [], 'studio', 0);
    expect(once.acts.filter((act) => act.key === 'desk-0105').map((act) => [act.state, act.draft !== null])).toEqual([['stale', true]]);
    const edited = editDraft(once, NOTICES, { revision: 1, picks: ['Bank holiday service'], text: '', images: [] });
    expect(reconcileStore(edited, verdicts, [], 'studio', 0).acts.some((act) => act.key === 'desk-0105')).toBe(false);
  });

  it('names a too-late Take back as another page’s where no source holds its target', () => {
    expect(foldVerdicts(EMPTY_MEMORY, verdicts, [], 'studio', 0).acts.find((act) => act.key === 'desk-0102')?.note).toBe(NA.tooLateElsewhere);
  });
});

describe('withHeaders', () => {
  it('keeps on each act the header of the question it names while the sheet draws it, which outlasts the question', () => {
    const memory = sent();
    const kept = withHeaders(memory);
    expect(kept.acts.map((act) => act.header ?? null)).toEqual([null, null, 'Fixture']);
    expect(withHeaders(kept)).toBe(kept);
    const gone = reconcile(kept, { ...MODEL, open: MODEL.open.filter((question) => question.id !== 'q7') }, { mac: 'studio' });
    expect(gone.headers.has('q7')).toBe(false);
    expect(gone.acts.find((act) => act.id === 'q7')?.header).toBe('Fixture');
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
