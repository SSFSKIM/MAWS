// The sheet part as the page holds it (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// §Q4, §Q6; M5's Proves): page 0 of two leaves the model shown as it was, and the components keep its drafts (by
// `reconcile`); both pages make the model; a subscription's end drops the model and keeps the memory; the `unavailable`
// state keeps the last model and says so; an unreadable record says so; and what this surface was told of its own keys
// is the model's `sent`.
import { describe, expect, it } from 'vitest';
import type { SheetQuestion } from '@shared/sheet/model';
import type { SheetViewItem, SheetViewPage } from '@shared/sheet/view';
import { editDraft, reconcile } from '../../../../src/renderer/src/sheet/memory';
import { MemoryStorage } from '../../test/storage';
import { readMemory, updateMemory } from './sheet-memory';
import { SheetPart } from './sheet-part';

const SESSION = '5eed0000-0000-4000-8000-0000000000c6';
const question = (id: string): SheetQuestion => ({ id, revision: 1, asker: 'main', question: `Question ${id}?`, options: [{ label: 'Yes' }], multiSelect: false, askedAt: '2026-11-30T09:00:00.000Z', callId: `toolu_${id}`, references: [], handle: id });
const open = (id: string): SheetViewItem => ({ part: 'open', question: question(id) });
const page = (cut: string, n: number, pages: number, items: SheetViewItem[], exists = true): SheetViewPage => ({ v: 1, session: SESSION, exists, seq: 1, cut: cut.repeat(32), page: n, pages, items, door: { known: false } });
const body = (p: SheetViewPage, unreadable = false) => ({ sheet: { state: 'page', page: p, unreadable } });
const ids = (part: SheetPart) => part.view([]).model?.open.map((q) => q.id) ?? null;

describe('the part as the page holds it', () => {
  it('draws nothing until one cut is held whole, then the model of it, with the engine session a put names', () => {
    const part = new SheetPart();
    expect(part.view([])).toMatchObject({ model: null, unavailable: false, unreadable: false, session: null });
    expect(part.take(body(page('a', 0, 2, [open('q1')])))).toBe(false);
    expect(ids(part)).toBeNull();
    expect(part.take(body(page('a', 1, 2, [open('q2')])))).toBe(true);
    expect(ids(part)).toEqual(['q1', 'q2']);
    expect(part.view([]).session).toBe(SESSION);
  });

  it('keeps the model it shows while page 0 of a new cut of two waits for its second page, and the drafts with it', () => {
    const storage = new MemoryStorage();
    const scope = { member: 'm1', device: 'dev-1', machine: 'ref-1', session: SESSION };
    const part = new SheetPart();
    part.take(body(page('a', 0, 1, [open('q1'), open('q2')])));
    updateMemory(scope, (m) => editDraft(m, question('q2'), { revision: 1, picks: ['Yes'], text: '', images: [] }), { storage });
    expect(part.take(body(page('b', 0, 2, [open('q1')])))).toBe(false);
    const shown = part.view([]).model!;
    expect(shown.open.map((q) => q.id)).toEqual(['q1', 'q2']);
    const memory = readMemory(scope, storage);
    expect(reconcile(memory, shown).drafts.get('q2')).toEqual(memory.drafts.get('q2')); // the draft stays on a part of a view
    expect(reconcile(memory, { ...shown, open: shown.open.slice(0, 1) }).drafts.has('q2')).toBe(false); // which a part handed over as the whole would drop
    part.take(body(page('b', 1, 2, [open('q3')])));
    expect(ids(part)).toEqual(['q1', 'q3']);
  });

  it('drops the model when the subscription ends, the memory staying in storage', () => {
    const storage = new MemoryStorage();
    const scope = { member: 'm1', device: 'dev-1', machine: 'ref-1', session: SESSION };
    const part = new SheetPart();
    part.take(body(page('a', 0, 1, [open('q1')])));
    updateMemory(scope, (m) => editDraft(m, question('q1'), { revision: 1, picks: ['Yes'], text: '', images: [] }), { storage });
    part.end();
    expect(part.view([]).model).toBeNull();
    expect(part.whole).toBeNull();
    expect(readMemory(scope, storage).drafts.has('q1')).toBe(true);
  });

  it('keeps the last model under the `unavailable` state, says so until a whole view comes again', () => {
    const part = new SheetPart();
    part.take(body(page('a', 0, 1, [open('q1')])));
    expect(part.take({ sheet: { state: 'unavailable' } })).toBe(true);
    expect(part.view([])).toMatchObject({ unavailable: true });
    expect(ids(part)).toEqual(['q1']);
    expect(part.take({ sheet: { state: 'unavailable' } })).toBe(false);
    expect(part.take(body(page('a', 0, 1, [open('q1')])))).toBe(true);
    expect(part.view([]).unavailable).toBe(false);
  });

  it('says an unreadable record, with no model', () => {
    const part = new SheetPart();
    part.take(body(page('0', 0, 1, [], false), true));
    expect(part.view([])).toMatchObject({ model: null, unreadable: true });
  });

  it('leaves a body that is not the part’s', () => {
    const part = new SheetPart();
    expect(part.take({ sheet: { state: 'page' } })).toBe(false);
    expect(part.take({ pendingItems: [] })).toBe(false);
    expect(part.whole).toBeNull();
  });

  it('makes the model’s `sent` of what this surface was told of its keys, before the view’s queued lines', () => {
    const part = new SheetPart();
    const queued: SheetViewItem = { part: 'sent', sent: { key: 'cli-00000001', state: 'queued', kind: 'answer', id: 'q1' } };
    part.take(body(page('a', 0, 1, [queued, open('q1')])));
    const told = { key: 'desk-key1', state: 'accepted' as const, verdict: 'applied' as const, kind: 'answer' as const, at: '2026-11-30T10:00:00.000Z', id: 'q2' };
    expect(part.view([told]).model!.sent.map((s) => s.key)).toEqual(['desk-key1', 'cli-00000001']);
  });
});
