// The phone's memory of a sheet (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// §Q6, V23, V23a; M5's Proves): keys under the member, the pairing, the machine and the engine session; another member's
// and another pairing's keys swept, everything forgotten at Forget; the same draft objects restored on a read; a Send's
// entry written at its press, keeping the bound it was first sent with when pressed again, and gone only when the hold
// is; the door's words kept until their act leaves; and what a whole view no longer holds queued settled by §Q6's
// second table, on a sequence of views that skips the queued one and on one that shows it.
import { describe, expect, it, vi } from 'vitest';
import type { SheetLine, SheetModel, SheetQuestion } from '@shared/sheet/model';
import type { QuestionDraft } from '@shared/sheet/words';
import { editDraft, EMPTY_MEMORY, reconcile, settle, startSend } from '../../../../src/renderer/src/sheet/memory';
import { MemoryStorage } from '../../test/storage';
import { forgetSheets, knownSent, markSend, noteView, readMemory, readSend, scopePrefix, storeVerdicts, sweepSheets, updateMemory, type SheetScope } from './sheet-memory';

const SESSION = '5eed0000-0000-4000-8000-0000000000c6';
const scope: SheetScope = { member: 'm1', device: 'dev-1', machine: 'ref-1', session: SESSION };
const question = (id: string, revision = 1): SheetQuestion => ({ id, revision, asker: 'main', question: `Question ${id}?`, options: [{ label: 'Yes' }, { label: 'No' }], multiSelect: false, askedAt: '2026-11-30T09:00:00.000Z', callId: `toolu_${id}`, references: [], handle: id });
const modelOf = (parts: Partial<SheetModel>): SheetModel => ({ v: 1, session: SESSION, seq: 1, open: [], hidden: [], sent: [], pending: [], closed: {}, ...parts });
const draft = (revision = 1, picks = ['Yes']): QuestionDraft => ({ revision, picks, text: '', images: [] });
const answer = (key: string, id = 'q1', revision = 1): SheetLine => ({ v: 1, key, kind: 'answer', id, revision, picks: ['Yes'], by: 'desk' });
const dismiss = (key: string, id = 'q1'): SheetLine => ({ v: 1, key, kind: 'dismiss', id, by: 'desk' });
const retract = (key: string, target: string): SheetLine => ({ v: 1, key, kind: 'retract', target, by: 'desk' });

/** A Send of `lines` pressed over the drafts the memory holds, as the components press one. */
function press(storage: MemoryStorage, lines: SheetLine[], attempt: string, targets = new Map<string, string>()): void {
  updateMemory(scope, (current) => startSend(current, lines, 1000, attempt, { drafts: current.drafts, targets }), { storage });
}

describe('where the memory is kept', () => {
  it('keeps every key under the member, the pairing, the machine and the engine session', () => {
    const storage = new MemoryStorage();
    updateMemory(scope, (m) => editDraft(m, question('q1'), draft()), { storage });
    press(storage, [answer('desk-key1')], 'w-1');
    expect(storage.keys().length).toBeGreaterThan(0);
    for (const key of storage.keys()) expect(key.startsWith(`desk.sheet.m1.dev-1.ref-1.${SESSION}.`)).toBe(true);
    expect(scopePrefix(scope)).toBe(`desk.sheet.m1.dev-1.ref-1.${SESSION}.`);
  });

  it('sweeps another member’s and another pairing’s keys, and what was untouched for 30 days, and keeps this one’s', () => {
    const storage = new MemoryStorage();
    const now = Date.parse('2026-11-30T10:00:00.000Z');
    for (const other of [scope, { ...scope, member: 'm2' }, { ...scope, device: 'dev-2' }, { ...scope, machine: 'ref-2' }]) updateMemory(other, (m) => editDraft(m, question('q1'), draft()), { storage, now });
    updateMemory({ ...scope, session: '5eed0000-0000-4000-8000-0000000000c7' }, (m) => editDraft(m, question('q1'), draft()), { storage, now: now - 31 * 86_400_000 });
    storage.setItem('desk.depth', '{}');
    sweepSheets('m1', 'dev-1', { storage, now });
    const kept = storage.keys();
    expect(kept).toContain('desk.depth');
    expect(kept).toContain(`desk.sheet.m1.dev-1.ref-1.${SESSION}.draft.q1`);
    expect(kept).toContain(`desk.sheet.m1.dev-1.ref-2.${SESSION}.draft.q1`);
    expect(kept.filter((key) => key.startsWith('desk.sheet.') && !key.startsWith('desk.sheet.m1.dev-1.'))).toEqual([]);
    expect(kept.filter((key) => key.includes('0000000000c7'))).toEqual([]);
  });

  it('forgets every sheet key at Forget, and nothing else', () => {
    const storage = new MemoryStorage();
    updateMemory(scope, (m) => editDraft(m, question('q1'), draft()), { storage });
    updateMemory({ ...scope, member: 'm2' }, (m) => editDraft(m, question('q1'), draft()), { storage });
    storage.setItem('desk.depth', '{}');
    forgetSheets(storage);
    expect(storage.keys()).toEqual(['desk.depth']);
  });

  it('restores the same draft objects on a read: an act’s draft is its question’s draft', () => {
    const storage = new MemoryStorage();
    updateMemory(scope, (m) => editDraft(m, question('q1'), draft()), { storage });
    press(storage, [answer('desk-key1')], 'w-1');
    for (const read of [readMemory(scope, storage), readMemory(scope, storage)]) {
      expect(read.drafts.get('q1')).toEqual(draft());
      expect(read.acts[0]!.draft).toBe(read.drafts.get('q1'));
    }
    expect(readMemory({ ...scope, member: 'm2' }, storage)).toBe(EMPTY_MEMORY);
  });
});

describe('a Send’s entry', () => {
  const bound = [{ key: 'desk-key1', id: 'q1', revision: 1, digest: 'a'.repeat(64) }];

  it('is written at the press, given its act before the act leaves, and kept with its bound when the same lines are pressed again', () => {
    const storage = new MemoryStorage();
    updateMemory(scope, (m) => editDraft(m, question('q1'), draft()), { storage });
    press(storage, [answer('desk-key1')], 'w-1');
    expect(readSend(scope, storage)).toMatchObject({ attempt: 'w-1', state: 'sending', opId: null, bound: null });
    expect(markSend(scope, [answer('desk-key1')], { opId: 'op-1', opCreated: '2026-11-30T10:00:00.000Z', bound }, { storage })).toBe(true);
    expect(readSend(scope, storage)).toMatchObject({ attempt: 'w-1', opId: 'op-1', bound });
    // the door's `busy` holds the lines: the entry stays, its bound with it
    updateMemory(scope, (m) => settle(m, 'w-1', { ok: false, why: 'busy', message: 'The sheet is being written. Try again.' }), { storage });
    expect(readSend(scope, storage)).toMatchObject({ state: 'failed', opId: 'op-1', bound });
    // Send again: a new attempt over the same keys keeps what the first said beside its lines
    updateMemory(scope, (m) => startSend(m, m.sending!.lines, 2000, 'w-2', { drafts: m.drafts, over: 'w-1' }), { storage });
    expect(readSend(scope, storage)).toMatchObject({ attempt: 'w-2', state: 'sending', bound });
  });

  it('goes when the hold is released, never by an outcome alone', () => {
    const storage = new MemoryStorage();
    updateMemory(scope, (m) => editDraft(m, question('q1'), draft()), { storage });
    press(storage, [answer('desk-key1')], 'w-1');
    markSend(scope, [answer('desk-key1')], { opId: 'op-1', opCreated: '2026-11-30T10:00:00.000Z', bound }, { storage });
    storeVerdicts(scope, [{ key: 'desk-key1', state: 'queued' }], 'cut-a', { storage });
    expect(readSend(scope, storage)).not.toBeNull();
    updateMemory(scope, (m) => settle(m, 'w-1', { ok: true, results: [{ key: 'desk-key1', state: 'queued' }] }), { storage });
    expect(readSend(scope, storage)).toBeNull();
  });

  it('is never written for a press the store has no room for, and that press makes no call', () => {
    const storage = new MemoryStorage();
    updateMemory(scope, (m) => editDraft(m, question('q1'), draft()), { storage });
    storage.full = true;
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    press(storage, [answer('desk-key1')], 'w-1');
    expect(said).toHaveBeenCalledWith('desk: keeping the sheet’s memory', expect.any(DOMException));
    said.mockRestore();
    storage.full = false;
    expect(readSend(scope, storage)).toBeNull();
    expect(readMemory(scope, storage).sending).toBeNull();
  });
});

describe('what the door said', () => {
  it('is the model’s `sent` (the phone has no lookup), and goes when reconcile retires its act', () => {
    const storage = new MemoryStorage();
    updateMemory(scope, (m) => editDraft(m, question('q1'), draft()), { storage });
    press(storage, [answer('desk-key1')], 'w-1');
    storeVerdicts(scope, [{ key: 'desk-key1', state: 'retracted', verdict: 'retracted', kind: 'answer', at: '2026-11-30T10:00:00.000Z', id: 'q1' }], 'cut-a', { storage });
    updateMemory(scope, (m) => settle(m, 'w-1', { ok: true, results: [] }), { storage });
    const known = knownSent(scope, storage);
    expect(known).toEqual([{ key: 'desk-key1', state: 'retracted', verdict: 'retracted', kind: 'answer', at: '2026-11-30T10:00:00.000Z', id: 'q1' }]);
    updateMemory(scope, (m) => reconcile(m, modelOf({ open: [question('q1')], sent: known })), { storage });
    expect(readMemory(scope, storage).acts).toEqual([]);
    expect(knownSent(scope, storage)).toEqual([]);
    expect(storage.keys().some((key) => key.includes('.verdict.'))).toBe(false);
  });

  it('an answer judged stale at once, never seen queued, comes back to its card marked stale from the stored verdict alone', () => {
    const storage = new MemoryStorage();
    updateMemory(scope, (m) => editDraft(m, question('q1'), draft()), { storage });
    press(storage, [answer('desk-key1')], 'w-1');
    storeVerdicts(scope, [{ key: 'desk-key1', state: 'stale', verdict: 'stale', kind: 'answer', at: '2026-11-30T10:00:00.000Z', id: 'q1', current: 2 }], 'cut-a', { storage });
    updateMemory(scope, (m) => settle(m, 'w-1', { ok: true, results: [] }), { storage });
    const model = modelOf({ open: [question('q1', 2)], sent: knownSent(scope, storage) });
    updateMemory(scope, (m) => reconcile(m, model), { storage });
    const memory = readMemory(scope, storage);
    expect(memory.drafts.get('q1')).toEqual(draft(1));
    expect(memory.marked.has('q1')).toBe(true);
    expect(memory.acts.map((act) => act.state)).toEqual(['stale']);
  });
});

describe('what a whole view no longer holds queued (§Q6’s second table)', () => {
  /** A Send of `lines` pressed and answered `queued` by the door, under `cut-a`. */
  function queuedSend(storage: MemoryStorage, lines: SheetLine[], targets?: Map<string, string>) {
    press(storage, lines, 'w-1', targets);
    storeVerdicts(scope, lines.map((line) => ({ key: line.key, state: 'queued' as const })), 'cut-a', { storage });
    updateMemory(scope, (m) => settle(m, 'w-1', { ok: true, results: lines.map((line) => ({ key: line.key, state: 'queued' as const })) }), { storage });
  }
  const noteOf = (storage: MemoryStorage) => readMemory(scope, storage).acts.map((act) => act.note);

  for (const shown of [false, true]) {
    const label = shown ? 'after a view that showed it queued' : 'with no view that showed it queued';
    it(`an answer whose question is still open was not applied: its draft is back and one note stands (${label})`, () => {
      const storage = new MemoryStorage();
      updateMemory(scope, (m) => editDraft(m, question('q1'), draft()), { storage });
      queuedSend(storage, [answer('desk-key1')]);
      if (shown) {
        const queued = modelOf({ open: [{ ...question('q1'), queued: { key: 'desk-key1', kind: 'answer', picks: ['Yes'], text: '', images: [], revision: 1, by: 'desk' } }], sent: [{ key: 'desk-key1', state: 'queued', kind: 'answer', id: 'q1' }] });
        updateMemory(scope, (m) => reconcile(m, queued), { storage }); // the components' reconcile retires the draft it carried
        noteView(scope, queued, new Set(['desk-key1']), 'cut-b', { storage });
        expect(readMemory(scope, storage).drafts.has('q1')).toBe(false);
      }
      // the same cut the door's word was kept under says nothing new
      if (!shown) noteView(scope, modelOf({ open: [question('q1')] }), new Set(), 'cut-a', { storage });
      expect(noteOf(storage)).toEqual([null]);
      noteView(scope, modelOf({ open: [question('q1')] }), new Set(), 'cut-c', { storage });
      const memory = readMemory(scope, storage);
      expect(memory.drafts.get('q1')).toEqual(draft());
      expect(memory.acts.map((act) => act.note)).toEqual(['Your answer to q1 was not applied.']);
      expect(memory.acts[0]!.draft).toBeNull();
    });

    it(`an answer taken back elsewhere and its question then rewritten: the draft comes back as carried, with nothing calling it stale (${label})`, () => {
      const storage = new MemoryStorage();
      updateMemory(scope, (m) => editDraft(m, question('q1'), draft()), { storage });
      queuedSend(storage, [answer('desk-key1')]);
      if (shown) noteView(scope, modelOf({ open: [question('q1')] }), new Set(['desk-key1']), 'cut-b', { storage });
      const rewritten = modelOf({ open: [question('q1', 2)] });
      noteView(scope, rewritten, new Set(), 'cut-c', { storage });
      const memory = reconcile(readMemory(scope, storage), rewritten);
      expect(memory.drafts.get('q1')).toEqual(draft(1)); // at the revision it was written against: the card shows it carried
      expect(memory.acts.some((act) => act.state === 'stale')).toBe(false);
      expect(memory.acts.map((act) => act.note)).toEqual(['Your answer to q1 was not applied.']);
    });

    it(`a dismissal whose question is open again was not dismissed (${label})`, () => {
      const storage = new MemoryStorage();
      queuedSend(storage, [dismiss('desk-key2')]);
      if (shown) noteView(scope, modelOf({ hidden: [{ id: 'q1', key: 'desk-key2' }] }), new Set(['desk-key2']), 'cut-b', { storage });
      noteView(scope, modelOf({ open: [question('q1')] }), new Set(), 'cut-c', { storage });
      expect(noteOf(storage)).toEqual(['q1 was not dismissed.']);
    });

    it(`an answer or a dismissal whose question is neither open nor hidden leaves with no note (${label})`, () => {
      const storage = new MemoryStorage();
      updateMemory(scope, (m) => editDraft(m, question('q1'), draft()), { storage });
      queuedSend(storage, [answer('desk-key1'), dismiss('desk-key2', 'q2')]);
      if (shown) noteView(scope, modelOf({ open: [question('q1')], hidden: [{ id: 'q2', key: 'desk-key2' }] }), new Set(['desk-key1', 'desk-key2']), 'cut-b', { storage });
      noteView(scope, modelOf({}), new Set(), 'cut-c', { storage });
      expect(readMemory(scope, storage).acts).toEqual([]);
      expect(storage.keys().some((key) => key.includes('.queued.'))).toBe(false);
    });

    it(`a retraction leaves with no note (${label})`, () => {
      const storage = new MemoryStorage();
      queuedSend(storage, [retract('desk-key3', 'cli-00000001')], new Map([['cli-00000001', 'q1']]));
      if (shown) noteView(scope, modelOf({ open: [question('q1')] }), new Set(['desk-key3']), 'cut-b', { storage });
      noteView(scope, modelOf({ open: [question('q1')] }), new Set(), 'cut-c', { storage });
      expect(readMemory(scope, storage).acts).toEqual([]);
    });
  }

  it('leaves an act the Send holds, and one still held queued', () => {
    const storage = new MemoryStorage();
    updateMemory(scope, (m) => editDraft(m, question('q1'), draft()), { storage });
    press(storage, [answer('desk-key1')], 'w-1');
    storeVerdicts(scope, [{ key: 'desk-key1', state: 'queued' }], 'cut-a', { storage });
    noteView(scope, modelOf({ open: [question('q1')] }), new Set(), 'cut-b', { storage }); // its Send is still held
    expect(noteOf(storage)).toEqual([null]);
    updateMemory(scope, (m) => settle(m, 'w-1', { ok: true, results: [{ key: 'desk-key1', state: 'queued' }] }), { storage });
    noteView(scope, modelOf({ open: [question('q1')] }), new Set(['desk-key1']), 'cut-c', { storage }); // still queued
    expect(noteOf(storage)).toEqual([null]);
  });
});
