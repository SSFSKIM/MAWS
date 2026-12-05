// The sheet part as the page holds it (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// §Q4, §Q6; M5's Proves): page 0 of two leaves the model shown as it was, and the components keep its drafts (by
// `reconcile`); both pages make the model; a subscription's end drops the model and keeps the memory; the `unavailable`
// state keeps the last model and says so; an unreadable record says so; a door that moved under an unchanged cut is a
// change; each whole view says when its subscription was asked for and which keys an earlier view of it held queued; and
// what this surface was told of its own keys is the model's `sent`.
import { describe, expect, it } from 'vitest';
import type { SheetQuestion } from '@shared/sheet/model';
import type { DoorState, SheetViewItem, SheetViewPage } from '@shared/sheet/view';
import type { MachineChannel } from './client';
import { editDraft, reconcile } from '../../../../src/renderer/src/sheet/memory';
import { MemoryStorage } from '../../test/storage';
import { readMemory, updateMemory } from './sheet-memory';
import { SheetPart } from './sheet-part';

const SESSION = '5eed0000-0000-4000-8000-0000000000c6';
const question = (id: string): SheetQuestion => ({ id, revision: 1, asker: 'main', question: `Question ${id}?`, options: [{ label: 'Yes' }], multiSelect: false, askedAt: '2026-11-30T09:00:00.000Z', callId: `toolu_${id}`, references: [], handle: id });
const open = (id: string): SheetViewItem => ({ part: 'open', question: question(id) });
const page = (cut: string, n: number, pages: number, items: SheetViewItem[], exists = true, door: DoorState = { known: false }): SheetViewPage => ({ v: 1, session: SESSION, exists, seq: 1, cut: cut.repeat(32), page: n, pages, items, door });
const sentQueued = (key: string): SheetViewItem => ({ part: 'sent', sent: { key, state: 'queued', kind: 'answer', id: 'q1' } });
const channel = {} as MachineChannel;
const body = (p: SheetViewPage, unreadable = false, fresh = true) => ({ sheet: { state: 'page', page: p, unreadable, fresh } });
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

  it('takes a door that moved under an unchanged cut: a Mac that can take answers again, its questions as they were', () => {
    const part = new SheetPart();
    const closed: DoorState = { known: true, available: false, reason: 'The Mac is locked.' };
    expect(part.take(body(page('a', 0, 1, [open('q1')], true, closed)))).toBe(true);
    expect(part.whole?.door).toEqual(closed);
    expect(part.take(body(page('a', 0, 1, [open('q1')], true, closed)))).toBe(false);
    expect(part.take(body(page('a', 0, 1, [open('q1')], true, { known: true, available: true })))).toBe(true);
    expect(part.whole?.door).toEqual({ known: true, available: true });
    expect(ids(part)).toEqual(['q1']);
  });

  it('says of each whole view when its subscription was asked for, and the keys an earlier view of it held queued', () => {
    const part = new SheetPart();
    part.over(channel, 1_000);
    part.take(body(page('a', 0, 1, [sentQueued('desk-key1'), open('q1')])));
    expect(part.state).toMatchObject({ since: 1_000, before: new Set() });
    part.take(body(page('b', 0, 1, [open('q1')])));
    expect(part.state).toMatchObject({ since: 1_000, before: new Set(['desk-key1']) });
    // a new subscription: its first view, of the same cut, is a change (it was cut after its asking), and remembers nothing
    part.over(channel, 5_000);
    expect(part.state.since).toBe(1_000); // the view held stays shown until the new one sends a whole view
    expect(part.take(body(page('b', 0, 1, [open('q1')])))).toBe(true);
    expect(part.state).toMatchObject({ since: 5_000, before: new Set() });
    // a refresh asks through what the page registered
    let asked = 0;
    part.follows(() => (asked += 1));
    part.refresh();
    part.follows(null);
    part.refresh();
    expect(asked).toBe(1);
  });

  // the branch review: a cut the machine drew from the model it last verified (the record being written) is drawn, says so,
  // and the same cut verified is a change, so the page judges it then
  it('says whether its whole view is fresh, and takes the same cut verified as a change', () => {
    const part = new SheetPart();
    part.over(channel, 1_000);
    expect(part.take(body(page('a', 0, 1, [open('q1')]), false, false))).toBe(true);
    expect(part.state).toMatchObject({ fresh: false });
    expect(ids(part)).toEqual(['q1']);
    expect(part.take(body(page('a', 0, 1, [open('q1')]), false, false))).toBe(false);
    expect(part.take(body(page('a', 0, 1, [open('q1')])))).toBe(true);
    expect(part.state).toMatchObject({ fresh: true });
  });

  it('says an unreadable record, with no model', () => {
    const part = new SheetPart();
    part.take(body(page('0', 0, 1, [], false), true));
    expect(part.view([])).toMatchObject({ model: null, unreadable: true });
  });

  // The branch review: a sheet that fell back, opened with nothing remembered on the device, says what it withdrew
  it('holds the questions a fallback withdrew, from page 0, as withdrawn closings of its model', () => {
    const part = new SheetPart();
    const withdrawn = [{ id: 'q1', revision: 1, at: '2026-11-30T09:00:00.000Z', header: 'Auth method' }];
    expect(part.take(body({ ...page('e', 0, 1, []), withdrawn }))).toBe(true);
    expect(part.view([]).model?.closed).toEqual({ q1: { how: 'withdrawn', reason: 'moved', at: '2026-11-30T09:00:00.000Z', revision: 1, asker: 'main', header: 'Auth method' } });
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
