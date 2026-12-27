// Questions' sheets (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b): the record an address opens;
// while the copy has not read what the index lists, the address waits rather than naming nothing or opening the record
// the id only keeps. S18's order itself is src/shared/sheet/store-copy.test.ts's and e2e/places.spec.ts's.
import { describe, expect, it } from 'vitest';
import type { StoreIndexKind, StoreRead } from 'org-protocol';
import { questionBody } from '@shared/sheet/store';
import { pinModel } from '../../../../../src/renderer/src/sheet/test-support/pin';
import type { MachineCopy } from '@shared/store-client/copy';
import { copiedSheets, sheetAt, sheetParts } from './sheets';

const M = 'm-0123456789abcdef';
const MODEL = pinModel('answer-applied', 'before')!;
const uuid = (n: number) => `5eed0000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A sheet stored under `session`, kept by `keeper`, which formerly was `former`. */
function sheet(session: string, keeper: string, former: string[] = []): StoreRead {
  const model = { ...MODEL, session, formerKeepers: former };
  const body = questionBody(model, keeper, Object.fromEntries(model.open.map((q) => [q.id, 'a'.repeat(64)])));
  return { envelope: { v: 1, kind: 'question', id: session, whose: keeper === session ? { of: 'machine' } : { of: 'session', session: keeper }, lapses: null, bytes: [] }, body, digest: session.padEnd(64, '0').slice(0, 64) } as StoreRead;
}

function copyOf(records: StoreRead[]) {
  return { records: (machine: string, kind: string) => (machine === M && kind === 'question' ? records : []), presses: () => [] };
}

/** The machine whose index lists these question records. */
const listing = (ids: string[], changes: Partial<MachineCopy> = {}): MachineCopy => ({
  ref: M,
  name: 'studio',
  store: true,
  indexed: true,
  heard: '2026-12-07T09:00:00.000Z',
  silent: false,
  kinds: [{ kind: 'question', form: 'whole', listed: '2026-12-07T09:00:00.000Z', status: { on: true, readOnly: false, set: 4 }, private: 0, records: ids.map((id) => ({ id, digest: 'a'.repeat(64) })) } as StoreIndexKind],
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

it('names a session as the machine’s Messages last did, a sheet that outlived its conversation too', () => {
  const [asked, now, unnamed] = [uuid(1), uuid(2), uuid(3)];
  const head = (day: string, title: string): StoreRead =>
    ({
      envelope: { v: 1, kind: 'inbox', id: `head/${day}/a`, whose: { of: 'machine' }, lapses: null, bytes: [] },
      body: { v: 1, is: 'head', day, project: { id: 'p', name: 'ferry' }, sessions: [{ id: now, title }], messages: [{ name: `m${'a'.repeat(21)}`, session: 0, kind: 'question', at: `${day}T09:00:00.000Z`, unread: true, answered: false, open: { in: 'sheet', sheet: asked }, words: ['text/1'] }] },
      digest: 'b'.repeat(64),
    }) as unknown as StoreRead;
  const heads = [head('2026-12-07', 'Print the timetable'), head('2026-12-06', 'Get the timetable ready')];
  const copy = { records: (_: string, kind: string) => (kind === 'inbox' ? heads : [sheet(asked, asked), sheet(unnamed, unnamed)]), presses: () => [] };
  const [part] = sheetParts(copy, [listing([asked, unnamed])]);
  expect(part!.sessions.map(({ title }) => title)).toEqual(['Print the timetable', null]);
});
