import { describe, expect, it, vi } from 'vitest';
import type { SheetLine } from '@shared/sheet/model';
import type { QuestionDraft } from '@shared/sheet/words';
import { EMPTY_MEMORY, reconcile, type SentAct, type SheetMemory } from '../../../src/renderer/src/sheet';
import { settle, startSend } from '../../../src/renderer/src/sheet/memory';
import { CLASH, NOTICES, sheetOf } from '../../../src/renderer/src/sheet/test-support/questions';
import { CREDENTIAL_KEY } from './credential';
import { madeElsewhere, onMemory, readBaseline, readMemory, sweepMemory, updateMemory, writeMemory, writeReconciled } from './memory';
import { testStorage } from './test-support/storage';

const S = '5eed0000-0000-4000-8000-0000000000aa';
const OTHER = '5eed0000-0000-4000-8000-0000000000bb';
const DAY = 24 * 60 * 60 * 1000;
const draft = (text: string): QuestionDraft => ({ revision: 1, picks: [], text, images: [] });
const withDraft = (memory: SheetMemory, id: string, value: QuestionDraft): SheetMemory => ({ ...memory, drafts: new Map(memory.drafts).set(id, value) });
const answer = (key: string, id: string, text: string): SheetLine => ({ v: 1, key, kind: 'answer', id, revision: 1, text, by: 'page' });
const act = (key: string, id: string, sent: QuestionDraft | null, state: SentAct['state'] = 'sending'): SentAct => ({ key, kind: 'answer', id, draft: sent, sentAt: 1_000, state, note: null });
// A Send pressed: its lines held under an attempt of this window, an act for each
const pressed = (memory: SheetMemory, attempt: string, lines: SheetLine[]): SheetMemory => ({
  ...memory,
  acts: [...memory.acts, ...lines.map((line) => act(line.key, line.id!, memory.drafts.get(line.id!) ?? null))],
  sending: { attempt, lines, state: 'sending', note: null },
});
const keysOf = (store: Storage) => Object.keys((store as ReturnType<typeof testStorage>).entries()).sort();

describe('the stored memory (T19): one entry a thing', () => {
  it('writes and removes exactly the entries that differ, so two memories read from one store and changed on different cards both stand, whichever is written last', () => {
    const store = testStorage();
    const first = readMemory(S, store);
    const second = readMemory(S, store);
    writeMemory(S, second, withDraft(second, 'q5', draft('second tab')), 10, store);
    writeMemory(S, first, withDraft(first, 'q4', draft('first tab')), 20, store); // its picture of q5 is older: not a difference
    const now = readMemory(S, store);
    expect(now.drafts.get('q4')).toEqual(draft('first tab'));
    expect(now.drafts.get('q5')).toEqual(draft('second tab'));
    expect(keysOf(store)).toEqual([`maws.sheet.draft.${S}.q4`, `maws.sheet.draft.${S}.q5`]);

    const read = readMemory(S, store);
    const cleared = { ...read, drafts: new Map([...read.drafts].filter(([id]) => id !== 'q4')) };
    writeMemory(S, read, cleared, 30, store);
    expect(keysOf(store)).toEqual([`maws.sheet.draft.${S}.q5`]);
  });

  it('keeps what was seen, the mark, the header and each act as an entry of its own, and reads them back', () => {
    const store = testStorage();
    const after: SheetMemory = {
      ...EMPTY_MEMORY,
      seen: new Map([['q4', 2], ['q5', 1]]),
      marked: new Set(['q4']),
      headers: new Map([['q4', 'Clash rule']]),
      acts: [act('k-0000000001', 'q5', null, 'queued')],
    };
    writeMemory(S, EMPTY_MEMORY, after, 5, store);
    expect(keysOf(store)).toEqual([`maws.sheet.act.${S}.k-0000000001`, `maws.sheet.header.${S}.q4`, `maws.sheet.seen.${S}.q4`, `maws.sheet.seen.${S}.q5`]);
    const read = readMemory(S, store);
    expect(read.seen).toEqual(after.seen);
    expect(read.marked).toEqual(after.marked);
    expect(read.headers).toEqual(after.headers);
    expect(read.acts).toEqual(after.acts);
    expect(readMemory(OTHER, store)).toEqual(EMPTY_MEMORY); // another session's entries are its own
  });

  it('restores a sent draft’s identity on read, so a reload with an answer queued, then a model that shows it, retires the draft', () => {
    const store = testStorage();
    const typed = draft('Keep the earlier sailing');
    const before = withDraft(EMPTY_MEMORY, 'q4', typed);
    writeMemory(S, EMPTY_MEMORY, before, 1, store);
    const sent = pressed(before, 'w-1', [answer('page-000000000000000000000000001', 'q4', typed.text)]);
    writeMemory(S, before, sent, 2, store);
    writeMemory(S, sent, { ...sent, sending: null }, 3, store); // the door answered: queued

    const reloaded = readMemory(S, store); // a new window
    expect(reloaded.acts[0]!.draft).toBe(reloaded.drafts.get('q4'));
    const model = sheetOf([CLASH], { sent: [{ key: 'page-000000000000000000000000001', state: 'queued', kind: 'answer', id: 'q4' }] });
    expect(reconcile(reloaded, model).drafts.has('q4')).toBe(false);
  });

  it('a Send sent again from another window is that window’s: the first window reads it as another’s, and its own late answer settles nothing', async () => {
    const store = testStorage();
    const lines = [answer('page-000000000000000000000000001', 'q4', 'a')];
    const target = new EventTarget();
    updateMemory(S, (current) => pressed(current, 'wa-1', lines), { storage: store, now: 1_000, target });
    updateMemory(S, (current) => settle(current, 'wa-1', { ok: false, why: 'failed', message: 'MAWS did not answer.' }), { storage: store, now: 2_000, target });
    expect(readMemory(S, store).sending).toMatchObject({ attempt: 'wa-1', state: 'failed' });

    vi.resetModules();
    const windowB = await import('./memory');
    const there = testStorage(store.entries());
    const seen = windowB.readMemory(S, there).sending!;
    expect(seen.attempt.startsWith('elsewhere:')).toBe(true);
    windowB.updateMemory(S, (current) => startSend(current, seen.lines, 3_000, 'wb-1', { drafts: current.drafts, over: seen.attempt }), { storage: there, now: 3_000, target });
    expect(windowB.readMemory(S, there).sending).toMatchObject({ attempt: 'wb-1', state: 'sending', lines });

    // back in the first window, the same store: the press is B's, not its own finished one
    const back = testStorage(there.entries());
    const heldThere = readMemory(S, back).sending!;
    expect(heldThere.attempt).not.toBe('wa-1');
    expect(madeElsewhere(readMemory(S, back))).toBe(true);
    updateMemory(S, (current) => settle(current, 'wa-1', { ok: true, at: 'queued', results: [] } as never), { storage: back, now: 4_000, target }); // A's late answer
    expect(readMemory(S, back).sending).toMatchObject({ lines, state: 'sending' });
    expect(Object.keys(back.entries()).filter((key) => key.startsWith('maws.sheet.send.'))).toHaveLength(1);
  });

  it('a press again keeps the Send’s one stored entry, its value replaced with the new press; a replacement that cannot be written leaves the old value', async () => {
    const store = testStorage();
    const target = new EventTarget();
    const lines = [answer('page-000000000000000000000000001', 'q4', 'a')];
    const sendKeys = () => Object.keys(store.entries()).filter((key) => key.startsWith('maws.sheet.send.'));
    updateMemory(S, (current) => pressed(current, 'wa-1', lines), { storage: store, now: 1_000, target });
    updateMemory(S, (current) => settle(current, 'wa-1', { ok: false, why: 'failed', message: 'MAWS did not answer.' }), { storage: store, now: 2_000, target });
    const [key] = sendKeys();
    updateMemory(S, (current) => startSend(current, lines, 3_000, 'wa-2', { drafts: current.drafts, over: 'wa-1' }), { storage: store, now: 3_000, target });
    expect(sendKeys()).toEqual([key]);
    expect(JSON.parse(store.getItem(key!)!)).toMatchObject({ press: 'wa-2', at: 3_000, state: 'sending', lines });
    expect(readMemory(S, store).sending?.attempt).toBe('wa-2');

    // from another window, under the same keys: still the one entry
    vi.resetModules();
    const windowB = await import('./memory');
    updateMemory(S, (current) => settle(current, 'wa-2', { ok: false, why: 'failed', message: 'MAWS did not answer.' }), { storage: store, now: 4_000, target });
    const seen = windowB.readMemory(S, store).sending!;
    const before = store.getItem(key!);
    // a full store, and a press whose entry would not fit even with every evictable entry gone: nothing is removed, and the
    // press is refused, held nowhere
    store.quota = Object.entries(store.entries()).reduce((sum, [name, value]) => sum + name.length + value.length, 0);
    windowB.updateMemory(S, (current) => startSend(current, seen.lines, 5_000, `wb-1-${'a'.repeat(5_000)}`, { drafts: current.drafts, over: seen.attempt }), { storage: store, now: 5_000, target });
    expect(sendKeys()).toEqual([key]);
    expect(store.getItem(key!)).toBe(before); // the only stored record of the Send stands
    expect(windowB.readMemory(S, store).sending).toEqual(seen); // and is the one this window shows: the press is not its own
    expect(windowB.noRoom(S, store)).toBe(true);
    store.quota = null;
    windowB.updateMemory(S, (current) => startSend(current, seen.lines, 6_000, 'wb-1', { drafts: current.drafts, over: seen.attempt }), { storage: store, now: 6_000, target });
    expect(windowB.noRoom(S, store)).toBe(false); // a press stored: what the refused one said is over
    expect(sendKeys()).toEqual([key]);
    expect(JSON.parse(store.getItem(key!)!)).toMatchObject({ press: 'wb-1', at: 6_000 });
  });

  it('two Sends of two windows end in the other order, each settling its own entry whichever is shown', async () => {
    const store = testStorage();
    const target = new EventTarget();
    const first = [answer('page-000000000000000000000000001', 'q4', 'a')];
    const second = [answer('page-000000000000000000000000002', 'q5', 'b')];
    updateMemory(S, (current) => pressed(current, 'wa-1', first), { storage: store, now: 1_000, target });
    vi.resetModules();
    const windowB = await import('./memory');
    // B pressed its own a moment later (it had not yet heard A's): two entries, A's shown as the older
    windowB.writeMemory(S, EMPTY_MEMORY, pressed(EMPTY_MEMORY, 'wb-1', second), 2_000, store);
    expect(windowB.readMemory(S, store).sending?.lines).toEqual(first);
    // B's answer comes first: it settles B's entry though A's is the one shown
    windowB.updateMemory(S, (current) => settle(current, 'wb-1', { ok: true } as never), { storage: store, now: 3_000, target });
    expect(windowB.readMemory(S, store).sending?.lines).toEqual(first);
    expect(Object.keys(store.entries()).filter((key) => key.startsWith('maws.sheet.send.'))).toHaveLength(1);
    // then A's
    updateMemory(S, (current) => settle(current, 'wa-1', { ok: true } as never), { storage: store, now: 4_000, target });
    expect(readMemory(S, store).sending).toBeNull();
    expect(Object.keys(store.entries()).filter((key) => key.startsWith('maws.sheet.send.'))).toHaveLength(0);
  });

  it('removes an entry only for a question the tab’s model knows: a stale tab’s reconcile leaves a newer tab’s draft (T19)', () => {
    const store = testStorage();
    const target = new EventTarget();
    const told: number[] = [];
    const off = onMemory(S, () => void told.push(1), target);
    const old = sheetOf([NOTICES]); // tab B's model, read before the new question was asked
    const knows = (id: string) => old.open.some((question) => question.id === id) || Object.hasOwn(old.closed, id);
    updateMemory(S, (current) => reconcile(current, old), { storage: store, now: 1, target, known: knows }); // B's own state
    told.length = 0;
    // tab A drafts the new card; B adopts the entry and reconciles against its older model
    writeMemory(S, readMemory(S, store), withDraft(readMemory(S, store), 'q9', draft('a new card')), 1, store);
    updateMemory(S, (current) => reconcile(current, old), { storage: store, now: 2, target, known: knows });
    expect(readMemory(S, store).drafts.get('q9')).toEqual(draft('a new card'));
    expect(told).toEqual([]); // nothing written, nobody told: the view does not reconcile again for it
    // a question the model knows was closed is still let go
    const closed = { ...old, closed: { ...old.closed, q9: { how: 'withdrawn', at: '2026-11-24T10:00:00.000Z', revision: 1, asker: 'main' } } } as typeof old;
    const knowsClosed = (id: string) => knows(id) || Object.hasOwn(closed.closed, id);
    updateMemory(S, (current) => reconcile(current, closed), { storage: store, now: 3, target, known: knowsClosed });
    expect(readMemory(S, store).drafts.has('q9')).toBe(false);
    off();
  });

  it('judges reconcile’s removals against the memory stored when the model’s read started: another tab’s draft written after it, its notification still to come, stands (B1)', () => {
    const store = testStorage();
    const target = new EventTarget();
    writeMemory(S, EMPTY_MEMORY, { ...EMPTY_MEMORY, seen: new Map([['q5', 1]]) }, 1, store);
    const baseline = readBaseline(S, store); // when tab B's read of the model started
    const modelB = sheetOf([NOTICES], { hidden: [{ id: 'q4', key: 'page-000000000000000000000000009' }] } as never); // q4 hidden in that older model
    // tab A takes the dismissal back and drafts q4 while B's read is out; B's storage event comes only after the answer
    writeMemory(S, readMemory(S, store), withDraft(readMemory(S, store), 'q4', draft('reopened')), 2, store);
    const stored = readMemory(S, store); // what B's view reads when it mounts: the draft is in it
    const view = reconcile(stored, modelB);
    expect(view.drafts.has('q4')).toBe(false); // reconcile against the older model would prune it
    expect(writeReconciled(S, stored, view, true, { storage: store, now: 3, target, baseline })).toEqual({ conflict: true });
    expect(readMemory(S, store).drafts.get('q4')).toEqual(draft('reopened'));
  });

  it('judges a removal against the raw stored entry: a draft another tab removed and wrote again, the same text and revision, after the read started, stands (B1)', () => {
    const store = testStorage();
    const target = new EventTarget();
    writeMemory(S, EMPTY_MEMORY, withDraft(EMPTY_MEMORY, 'q4', draft('reopened')), 1, store);
    const baseline = readBaseline(S, store); // the draft as it stood when tab B's read started
    const modelB = sheetOf([NOTICES], { hidden: [{ id: 'q4', key: 'page-000000000000000000000000009' }] } as never);
    // tab A dismisses q4 and takes it back, writing the same draft again: its shape is what the baseline held, its write is not
    writeMemory(S, readMemory(S, store), EMPTY_MEMORY, 2, store);
    writeMemory(S, EMPTY_MEMORY, withDraft(EMPTY_MEMORY, 'q4', draft('reopened')), 3, store);
    const stored = readMemory(S, store);
    const view = reconcile(stored, modelB);
    expect(view.drafts.has('q4')).toBe(false);
    expect(writeReconciled(S, stored, view, true, { storage: store, now: 4, target, baseline })).toEqual({ conflict: true });
    expect(readMemory(S, store).drafts.get('q4')).toEqual(draft('reopened'));
  });

  it('writes reconcile’s changes from the memory the view was made from, each entry only where storage still holds it: another tab’s write not yet adopted is left, and said', () => {
    const store = testStorage();
    const target = new EventTarget();
    writeMemory(S, EMPTY_MEMORY, { ...EMPTY_MEMORY, headers: new Map([['q5', 'Notices']]), seen: new Map([['q5', 1]]) }, 1, store);
    const snapshot = readMemory(S, store); // what tab B's view is made from
    const modelB = sheetOf([{ ...NOTICES, revision: 2, header: 'Printed notices' }], { hidden: [{ id: 'q4', key: 'page-000000000000000000000000009' }] } as never); // q4 still hidden
    // tab A, meanwhile, took the dismissal back and drafted q4; B has not adopted it
    writeMemory(S, readMemory(S, store), withDraft(readMemory(S, store), 'q4', draft('reopened')), 2, store);
    const view = reconcile(snapshot, modelB);
    expect(writeReconciled(S, snapshot, view, true, { storage: store, now: 3, target })).toEqual({ conflict: false });
    expect(readMemory(S, store).drafts.get('q4')).toEqual(draft('reopened')); // not B's to prune: it was never in B's view
    expect(readMemory(S, store).headers.get('q5')).toBe('Printed notices');
    expect([...readMemory(S, store).marked]).toEqual(['q5']);

    // an entry another tab changed since the snapshot: left as it is, and the conflict said, so the tab reads again
    const again = readMemory(S, store);
    const revised = sheetOf([CLASH, { ...NOTICES, revision: 3, header: 'Notices for the season' }]); // read after B adopted q4's draft: q4 open again
    writeMemory(S, readMemory(S, store), { ...readMemory(S, store), headers: new Map([['q5', 'Harbour notices']]) }, 4, store); // A's newer header
    expect(writeReconciled(S, again, reconcile(again, revised), true, { storage: store, now: 5, target })).toEqual({ conflict: true });
    expect(readMemory(S, store).headers.get('q5')).toBe('Harbour notices');
    expect(readMemory(S, store).drafts.get('q4')).toEqual(draft('reopened'));

    // one storage already holds as the view has it is no conflict
    const same = readMemory(S, store);
    const sameView = { ...same, headers: new Map([['q5', 'Harbour notices']]) };
    expect(writeReconciled(S, { ...same, headers: new Map([['q5', 'Notices']]) }, sameView, true, { storage: store, now: 6, target })).toEqual({ conflict: false });
  });

  it('sweeps every entry of the memory untouched for 30 days, and nothing else', () => {
    const store = testStorage({ [CREDENTIAL_KEY]: JSON.stringify({ v: 1, id: '0a1b2c3d', credential: 'A'.repeat(43) }), 'maws.sheet.outline': JSON.stringify({ v: 1, open: true }) });
    writeMemory(S, EMPTY_MEMORY, withDraft(EMPTY_MEMORY, 'q4', draft('old')), 0, store);
    writeMemory(S, EMPTY_MEMORY, withDraft(EMPTY_MEMORY, 'q5', draft('new')), 20 * DAY, store);
    sweepMemory(30 * DAY + 1, store);
    expect(keysOf(store)).toEqual([CREDENTIAL_KEY, `maws.sheet.draft.${S}.q5`, 'maws.sheet.outline']);
  });

  it('makes room in a full store by dropping the entries touched longest ago, and never a Send’s or the pairing', () => {
    const store = testStorage({ [CREDENTIAL_KEY]: JSON.stringify({ v: 1, id: '0a1b2c3d', credential: 'A'.repeat(43) }) });
    const lines = [answer('page-000000000000000000000000001', 'q4', 'x'.repeat(200))];
    writeMemory(S, EMPTY_MEMORY, pressed(EMPTY_MEMORY, 'w-1', lines), 0, store); // the oldest entry of all
    writeMemory(S, EMPTY_MEMORY, withDraft(EMPTY_MEMORY, 'q5', draft('y'.repeat(200))), 1, store);
    writeMemory(S, EMPTY_MEMORY, withDraft(EMPTY_MEMORY, 'q6', draft('z'.repeat(200))), 2, store);
    store.quota = Object.entries(store.entries()).reduce((sum, [key, value]) => sum + key.length + value.length, 0) + 50;
    writeMemory(S, EMPTY_MEMORY, withDraft(EMPTY_MEMORY, 'q7', draft('w'.repeat(200))), 3, store);
    const kept = keysOf(store);
    expect(kept).toContain(CREDENTIAL_KEY);
    expect(kept.some((key) => key.startsWith(`maws.sheet.send.${S}.`))).toBe(true);
    expect(kept).toContain(`maws.sheet.draft.${S}.q7`);
    expect(kept).not.toContain(`maws.sheet.draft.${S}.q5`); // touched longest ago, a Send's aside
  });

  it('holds an edit past ENTRY_KEPT_MAX in this window without trying the store, evicting nothing, and says so (B6)', async () => {
    vi.resetModules();
    const fresh = await import('./memory');
    const store = testStorage({ [CREDENTIAL_KEY]: JSON.stringify({ v: 1, id: '0a1b2c3d', credential: 'A'.repeat(43) }) });
    fresh.writeMemory(OTHER, EMPTY_MEMORY, withDraft(EMPTY_MEMORY, 'q1', draft('another session’s unsent draft')), 0, store);
    fresh.writeMemory(S, EMPTY_MEMORY, withDraft(EMPTY_MEMORY, 'q5', draft('a draft of this session')), 1, store);
    const stored = store.entries();
    const setItem = vi.spyOn(store, 'setItem');
    const removeItem = vi.spyOn(store, 'removeItem');
    const target = new EventTarget();
    const heard = vi.fn();
    fresh.onMemory(S, heard, target);
    const long = draft('x'.repeat(fresh.ENTRY_KEPT_MAX)); // past the bound, however much room the store has
    fresh.updateMemory(S, (current) => withDraft(current, 'q4', long), { storage: store, now: 2, target });
    expect(setItem).not.toHaveBeenCalled(); // nothing tried, so nothing of another tab's can be overwritten
    expect(removeItem).not.toHaveBeenCalled();
    expect(store.entries()).toEqual(stored);
    expect(fresh.readMemory(S, store).drafts.get('q4')).toEqual(long); // this window's draft: editable and sendable
    expect(fresh.unkeptDraft(S, store)).toBe(true);
    expect(fresh.unkeptDraft(OTHER, store)).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);

    setItem.mockRestore();
    fresh.updateMemory(S, (current) => withDraft(current, 'q4', draft('short again')), { storage: store, now: 3, target });
    expect(fresh.unkeptDraft(S, store)).toBe(false);
    expect(JSON.parse(store.getItem(`maws.sheet.draft.${S}.q4`)!)).toMatchObject({ draft: draft('short again') });
  });

  it('lets a later durable write of a held draft win, from another tab, and no removal of this one reaches it (B6)', async () => {
    vi.resetModules();
    const fresh = await import('./memory');
    const store = testStorage();
    const target = new EventTarget();
    fresh.updateMemory(S, (current) => withDraft(current, 'q4', draft('x'.repeat(fresh.ENTRY_KEPT_MAX))), { storage: store, now: 10, target });
    expect(fresh.unkeptDraft(S, store)).toBe(true);
    // another tab writes the same draft, later and durably
    store.setItem(`maws.sheet.draft.${S}.q4`, JSON.stringify({ v: 1, touchedAt: 20, draft: draft('the other tab’s') }));
    expect(fresh.readMemory(S, store).drafts.get('q4')).toEqual(draft('the other tab’s'));
    expect(fresh.unkeptDraft(S, store)).toBe(false); // the held entry is dropped
    // a reconcile made from this window's older view would remove q4's draft: storage holds the other tab's, so it stays
    const older = withDraft(EMPTY_MEMORY, 'q4', draft('x'));
    expect(fresh.writeReconciled(S, older, EMPTY_MEMORY, true, { storage: store, now: 30, target })).toEqual({ conflict: true });
    expect(fresh.readMemory(S, store).drafts.get('q4')).toEqual(draft('the other tab’s'));
  });

  it('below the bound, makes room by eviction where it is sure to, and otherwise removes nothing and holds the edit here (B6)', async () => {
    vi.resetModules();
    const fresh = await import('./memory');
    const store = testStorage();
    fresh.writeMemory(OTHER, EMPTY_MEMORY, withDraft(EMPTY_MEMORY, 'q1', draft('y'.repeat(300))), 0, store);
    store.quota = Object.entries(store.entries()).reduce((sum, [key, value]) => sum + key.length + value.length, 0) + 100;
    fresh.updateMemory(S, (current) => withDraft(current, 'q4', draft('z'.repeat(300))), { storage: store, now: 1, target: new EventTarget() });
    expect(store.getItem(`maws.sheet.draft.${OTHER}.q1`)).toBeNull(); // touched longest ago: it made room
    expect(fresh.unkeptDraft(S, store)).toBe(false);
    const before = store.entries();
    const removeItem = vi.spyOn(store, 'removeItem');
    fresh.updateMemory(S, (current) => withDraft(current, 'q5', draft('w'.repeat(2_000))), { storage: store, now: 2, target: new EventTarget() });
    expect(removeItem).not.toHaveBeenCalled(); // all that could go would not make room: nothing goes
    expect(store.entries()).toEqual(before);
    expect(fresh.unkeptDraft(S, store)).toBe(true); // held here instead
    expect(fresh.readMemory(S, store).drafts.get('q5')).toEqual(draft('w'.repeat(2_000)));
  });

  it('stores a valid Send past ENTRY_KEPT_MAX durably before its put: a fresh window over the same storage reads it whole (B6)', async () => {
    vi.resetModules();
    const fresh = await import('./memory');
    const store = testStorage();
    const lines = Array.from({ length: 50 }, (_, i) => answer(`page-${String(i).padStart(26, '0')}`, `q${i + 1}`, 'a'.repeat(20_000))); // the door's bounds
    expect(JSON.stringify(lines).length).toBeGreaterThan(fresh.ENTRY_KEPT_MAX);
    fresh.updateMemory(S, (current) => pressed(current, 'wa-1', lines), { storage: store, now: 1, target: new EventTarget() });
    vi.resetModules();
    const another = await import('./memory'); // a new window: nothing held in the first one's memory
    expect(another.readMemory(S, store).sending).toMatchObject({ lines, state: 'sending' });
  });

  it('refuses a press the store will not keep after eviction, and evicts nothing of its own session for it (B6)', async () => {
    vi.resetModules();
    const fresh = await import('./memory');
    const store = testStorage();
    const target = new EventTarget();
    fresh.writeMemory(OTHER, EMPTY_MEMORY, withDraft(EMPTY_MEMORY, 'q1', draft('y'.repeat(5_000))), 0, store);
    fresh.writeMemory(S, EMPTY_MEMORY, withDraft(EMPTY_MEMORY, 'q4', draft('the answer')), 1, store);
    // a store that counts otherwise than its keys' and values' lengths: a Send never fits, whatever goes
    const setItem = store.setItem.bind(store);
    vi.spyOn(store, 'setItem').mockImplementation((key, value) => {
      if (key.startsWith('maws.sheet.send.')) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      setItem(key, value);
    });
    const lines = [answer('page-000000000000000000000000001', 'q4', 'the answer')];
    fresh.updateMemory(S, (current) => startSend(current, lines, 2, 'wa-1', { drafts: current.drafts }), { storage: store, now: 2, target });
    expect(fresh.readMemory(S, store).sending).toBeNull();
    expect(fresh.readMemory(S, store).acts).toEqual([]);
    expect(store.getItem(`maws.sheet.draft.${S}.q4`)).not.toBeNull(); // the draft the press was made of was never offered up
    expect(fresh.readMemory(OTHER, store).drafts.get('q1')).toEqual(draft('y'.repeat(5_000))); // what eviction gave up for a write that failed is put back
    expect(fresh.noRoom(S, store)).toBe(true);
  });
});
