// @vitest-environment happy-dom
// Forget across the browser's tabs (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// §Q6, V23; its branch review): one storage, the sheet's modules loaded twice as two tabs load them (each its own window
// state). A Forget in one tab refuses every write of that pairing's sheet in the other, a Send's late receipt there
// included, and the other tab is told by the `storage` event; another member's sign-in refuses it the same way until the
// member's own start takes it again; a forgotten pairing stays refused, and a new pairing writes as before.
import { describe, expect, it, vi } from 'vitest';
import { editDraft, startSend } from '../../../../src/renderer/src/sheet/memory';
import type { SheetLine, SheetQuestion } from '@shared/sheet/model';
import { MemoryStorage } from '../../test/storage';
import type { SheetScope } from './sheet-keys';

type Tab = typeof import('./sheet-memory');

/** A tab of the browser: the sheet's modules as a new window loads them, over the browser's one storage. */
async function tab(): Promise<Tab> {
  vi.resetModules();
  return import('./sheet-memory');
}

const SESSION = '5eed0000-0000-4000-8000-0000000000c7';
const scope: SheetScope = { member: 'm1', device: 'dev-1', machine: 'ref-1', session: SESSION };
const question = (id: string): SheetQuestion => ({ id, revision: 1, asker: 'main', question: `Question ${id}?`, options: [{ label: 'Yes' }, { label: 'No' }], multiSelect: false, askedAt: '2026-11-30T09:00:00.000Z', callId: `toolu_${id}`, references: [], handle: id });
const answer = (key: string): SheetLine => ({ v: 1, key, kind: 'answer', id: 'q1', revision: 1, picks: ['Yes'], by: 'desk' });
const sheetKeys = (storage: MemoryStorage) => storage.keys().filter((key) => key.startsWith('desk.sheet.'));

describe('Forget in one tab, the same sheet open in another', () => {
  it('refuses every write of that pairing in the other tab from then on: a draft, a Send, the act given to it, and a late receipt', async () => {
    const storage = new MemoryStorage();
    const a = await tab();
    const b = await tab();
    // B holds a draft and a Send in the air, its act given before it left
    b.updateMemory(scope, (m) => editDraft(m, question('q1'), { revision: 1, picks: ['Yes'], text: '', images: [] }), { storage });
    b.updateMemory(scope, (m) => startSend(m, [answer('desk-key1')], 1000, 'w-1', { drafts: m.drafts }), { storage });
    expect(b.markSend(scope, [answer('desk-key1')], { opId: 'op-1', opCreated: '2026-11-30T10:00:00.000Z', bound: [] }, { storage })).toBe(true);
    expect(sheetKeys(storage).length).toBeGreaterThan(0);

    // Forget in A: the pairing refused, its keys removed
    a.revokeSheets(scope.member, scope.device, 'forget', storage);
    a.forgetSheets(storage);
    expect(sheetKeys(storage)).toEqual([]);

    // B, which did nothing itself, writes nothing more of it: an edit, a press, an act, the door's late word, a view
    expect(b.scopeLive(scope, storage)).toBe(false);
    b.updateMemory(scope, (m) => editDraft(m, question('q2'), { revision: 1, picks: ['No'], text: '', images: [] }), { storage });
    b.updateMemory(scope, (m) => startSend(m, [answer('desk-key2')], 2000, 'w-2', { drafts: m.drafts }), { storage });
    expect(b.markSend(scope, [answer('desk-key2')], { opId: 'op-2', opCreated: '2026-11-30T10:01:00.000Z', bound: [] }, { storage })).toBe(false);
    b.storeVerdicts(scope, [{ key: 'desk-key1', state: 'queued' }], { storage });
    expect(sheetKeys(storage)).toEqual([]);

    // A new pairing in the same browser writes as before
    const next = { ...scope, device: 'dev-2' };
    b.updateMemory(next, (m) => editDraft(m, question('q1'), { revision: 1, picks: ['Yes'], text: '', images: [] }), { storage });
    expect(sheetKeys(storage).every((key) => key.startsWith('desk.sheet.m1.dev-2.'))).toBe(true);
    expect(sheetKeys(storage)).not.toEqual([]);
  });

  it('tells the other tab by the storage event, so it stops drawing the sheet; another member’s sign-in is lifted by the member’s own start, a Forget never', async () => {
    const storage = new MemoryStorage();
    const a = await tab();
    const b = await tab();
    const heard = vi.fn();
    const off = b.onSheetsRevoked(heard);
    a.revokeSheets(scope.member, scope.device, 'foreign', storage);
    heard.mockClear(); // this tab's own word, which a browser does not carry to another window
    window.dispatchEvent(Object.assign(new Event('storage'), { key: 'desk.depth' }));
    expect(heard).not.toHaveBeenCalled();
    window.dispatchEvent(Object.assign(new Event('storage'), { key: b.SHEET_REVOKED_KEY }));
    expect(heard).toHaveBeenCalledTimes(1);
    off();
    expect(b.scopeLive(scope, storage)).toBe(false);

    // the member's own start, in any tab, takes the pairing again everywhere
    a.restoreSheets(scope.member, scope.device, storage);
    expect(b.scopeLive(scope, storage)).toBe(true);

    // a Forget is not lifted, nor turned into another member's sign-in
    a.revokeSheets(scope.member, scope.device, 'forget', storage);
    b.revokeSheets(scope.member, scope.device, 'foreign', storage);
    b.restoreSheets(scope.member, scope.device, storage);
    expect(a.scopeLive(scope, storage)).toBe(false);
    expect(b.scopeLive(scope, storage)).toBe(false);
  });
});
