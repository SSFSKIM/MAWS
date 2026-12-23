// Questions' sheets (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b): the overview's parts from
// each machine's records as H7's `sheetOfRecord` reads them, and the record an address opens by S18's order (the
// composite's writer's ruling of 2026-12-06): the record stored under the id, else the one the id keeps now, else one it
// formerly kept; while the copy has not read what the index lists, the address waits rather than naming nothing.
import { describe, expect, it } from 'vitest';
import type { StoreIndexKind, StoreRead } from 'org-protocol';
import { questionBody } from '@shared/sheet/store';
import { pinModel } from '../../../../../src/renderer/src/sheet/test-support/pin';
import type { CopiedPress, MachineCopy } from '@shared/store-client/copy';
import { copiedSheets, otherSheets, sheetAt, sheetParts } from './sheets';

const M = 'm-0123456789abcdef';
const MODEL = pinModel('answer-applied', 'before')!;
const uuid = (n: number) => `5eed0000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A sheet stored under `session`, kept by `keeper`, which formerly was `former`. */
function sheet(session: string, keeper: string, former: string[] = []): StoreRead {
  const model = { ...MODEL, session, formerKeepers: former };
  const body = questionBody(model, keeper, Object.fromEntries(model.open.map((q) => [q.id, 'a'.repeat(64)])));
  return { envelope: { v: 1, kind: 'question', id: session, whose: keeper === session ? { of: 'machine' } : { of: 'session', session: keeper }, lapses: null, bytes: [] }, body, digest: session.padEnd(64, '0').slice(0, 64) } as StoreRead;
}
const stub = (session: string, title: string): StoreRead => ({ envelope: { v: 1, kind: 'question', id: session, whose: { of: 'machine' }, lapses: null, bytes: [] }, body: { stub: 'too-large', title, state: 'open' }, digest: 'f'.repeat(64) }) as StoreRead;

function copyOf(records: StoreRead[], presses: CopiedPress[] = []) {
  return { records: (machine: string, kind: string) => (machine === M && kind === 'question' ? records : []), presses: (machine: string, kind: string) => (machine === M && kind === 'question' ? presses : []) };
}
const machine = (listed: number, changes: Partial<MachineCopy> = {}): MachineCopy => ({
  ref: M,
  name: 'studio',
  store: true,
  indexed: true,
  heard: '2026-12-07T09:00:00.000Z',
  silent: false,
  kinds: [{ kind: 'question', form: 'whole', listed: '2026-12-07T09:00:00.000Z', status: { on: true, readOnly: false, set: 4 }, private: 0, records: Array.from({ length: listed }, (_, i) => ({ id: uuid(900 + i), digest: 'a'.repeat(64) })) } as StoreIndexKind],
  presses: [],
  ...changes,
});

describe('the record an address opens', () => {
  const own = uuid(1);
  const keeper = uuid(2);
  const former = uuid(3);
  const both = uuid(4);
  // `both` is a storage session of its own, and keeps another record too
  const records = [sheet(own, keeper, [former]), sheet(both, both), sheet(uuid(5), both)];
  const { sheets } = copiedSheets(copyOf(records), M);
  const all = new Set([own, both, uuid(5)]);
  /** The machine whose index lists these question records. */
  const listing = (ids: string[], changes: Partial<MachineCopy> = {}) => machine(0, { kinds: [{ ...machine(0).kinds[0]!, records: ids.map((id) => ({ id, digest: 'a'.repeat(64) })) } as StoreIndexKind], ...changes });
  const opened = (id: string) => {
    const at = sheetAt(sheets, listing([...all]), all, id);
    return at.is === 'sheet' ? at.sheet.session : at.is;
  };

  it('is the record stored under the id, else the one it keeps now, else one it formerly kept', () => {
    expect(opened(own)).toBe(own);
    expect(opened(keeper)).toBe(own);
    expect(opened(former)).toBe(own);
  });

  it('is the record stored under an id of both roles, not the one it keeps', () => {
    expect(opened(both)).toBe(both);
  });

  it('waits while the copy has not read what the index lists, and names nothing once it has', () => {
    expect(sheetAt(sheets, listing([...all, uuid(9)]), all, uuid(77)).is).toBe('reading');
    expect(sheetAt(sheets, listing([], { indexed: false, kinds: [] }), all, uuid(77)).is).toBe('reading');
    expect(sheetAt(sheets, listing([...all]), all, uuid(77)).is).toBe('none');
  });

  it('waits for the record stored under the id while the index lists it and the copy does not hold it yet, rather than open the one the id keeps', () => {
    const kept = copiedSheets(copyOf([sheet(uuid(5), both)]), M).sheets;
    expect(sheetAt(kept, listing([uuid(5), both]), new Set([uuid(5)]), both).is).toBe('reading');
    // as many records held as listed, one of them no longer listed: still the id's own is awaited
    expect(sheetAt(kept, listing([uuid(5), both]), new Set([uuid(5), uuid(6)]), both).is).toBe('reading');
    const at = sheetAt(sheets, listing([uuid(5), both]), new Set([uuid(5), both]), both);
    expect(at.is === 'sheet' && at.sheet.session).toBe(both);
    // an index that lists no record of its own: the record it keeps opens at once
    const keeps = sheetAt(kept, listing([uuid(5), uuid(8)]), new Set([uuid(5)]), both);
    expect(keeps.is === 'sheet' && keeps.sheet.session).toBe(uuid(5));
  });
});

describe('the conversation’s other sheets', () => {
  it('are the id’s other records, stored, kept and formerly kept, without the one shown', () => {
    const id = uuid(10);
    const records = [sheet(id, id), sheet(uuid(11), id), sheet(uuid(12), uuid(13), [id]), sheet(uuid(14), uuid(15))];
    const { sheets } = copiedSheets(copyOf(records), M);
    expect(otherSheets(sheets, id, id).map((s) => s.session)).toEqual([uuid(11), uuid(12)]);
    expect(otherSheets(sheets, id, uuid(11)).map((s) => s.session)).toEqual([id, uuid(12)]);
    expect(otherSheets(sheets, uuid(14), uuid(14))).toEqual([]);
  });
});

describe('the overview’s parts', () => {
  it('are each serving Mac’s sheets as rows, untitled until Fleet View’s session record gives a title, and its records too large to send as stubs', () => {
    const parts = sheetParts(copyOf([sheet(uuid(1), uuid(1)), stub(uuid(6), 'Winter timetable import')]), [machine(2), { ...machine(0), ref: 'm-offstore0000000', store: false }]);
    expect(parts).toHaveLength(1);
    expect(parts[0]!.machine).toEqual({ ref: M, name: 'studio' });
    expect(parts[0]!.sessions.map((s) => [s.session, s.title, s.open + s.queued])).toEqual([[uuid(1), null, MODEL.open.length]]);
    expect(parts[0]!.stubs).toEqual([{ session: uuid(6), title: 'Winter timetable import' }]);
    expect(parts[0]!.copy).toMatchObject({ on: true, set: 4 });
  });
});
