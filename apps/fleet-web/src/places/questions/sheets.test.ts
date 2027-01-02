// Questions' sheets (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b): the record an address opens;
// while the copy has not read what the index lists, the address waits rather than naming nothing or opening the record
// the id only keeps. S18's order itself is src/shared/sheet/store-copy.test.ts's and e2e/places.spec.ts's. And the list:
// what the person answered or dismissed leaves it, its counts and the tab together, and comes back as its press does.
import { describe, expect, it } from 'vitest';
import type { StoreIndexKind, StoreRead } from 'org-protocol';
import { questionBody } from '@shared/sheet/store';
import { pinModel } from '../../../../../src/renderer/src/sheet/test-support/pin';
import type { CopiedPress, MachineCopy } from '@shared/store-client/copy';
import { waitingIn } from '../counts';
import { addressed, closedRows, dismissalOf, sheetHeadAt, sheetParts } from './sheets';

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
  const at = (held: StoreRead[], machine: MachineCopy, id: string) => {
    const opened = addressed(copyOf(held), machine, id);
    return opened.is === 'sheet' ? opened.sheet.session : opened.is;
  };
  const all = [own, both, uuid(5)];

  it('waits while the copy has not read what the index lists, and names nothing once it has', () => {
    expect(at(records, listing([...all, uuid(9)]), uuid(77))).toBe('reading');
    expect(at(records, listing([], { indexed: false, kinds: [] }), uuid(77))).toBe('reading');
    expect(at(records, listing(all), uuid(77))).toBe('none');
  });

  it('waits for the record stored under the id while the index lists it and the copy does not hold it yet, rather than open the one the id keeps', () => {
    const kept = [sheet(uuid(5), both)];
    expect(at(kept, listing([uuid(5), both]), both)).toBe('reading');
    // as many records held as listed, one of them no longer listed: still the id's own is awaited
    expect(at([...kept, sheet(uuid(6), uuid(6))], listing([uuid(5), both]), both)).toBe('reading');
    expect(at(records, listing([uuid(5), both]), both)).toBe(both);
    // an index that lists no record of its own: the record it keeps opens at once
    expect(at(kept, listing([uuid(5), uuid(8)]), both)).toBe(uuid(5));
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

describe('what the person answered or dismissed', () => {
  const SESSION = uuid(1);
  const AT = '2026-12-07T09:00:00.000Z';
  const ID = MODEL.open.find((question) => question.queued === undefined)!.id;
  const line = { v: 1, key: 'line-0001', kind: 'dismiss', id: ID };
  const press = (standing: CopiedPress['standing']): CopiedPress[] => [{ key: 'press-0001', record: SESSION, recorded: AT, lines: [line] as unknown as CopiedPress['lines'], standing }];
  const answered = (rest: object) => ({ key: 'press-0001', state: 'answered', at: AT, ...rest }) as CopiedPress['standing'];
  const receipt = { sheet: 'appended', lines: 1, running: false, startSet: 8 };
  const verdict = (fields: object) => answered({ receipt, verdicts: { 'line-0001': { at: AT, kind: 'dismiss', id: ID, ...fields } } });

  /** The sheet of one question `ID`, everywhere it is counted or listed, under these presses. */
  function seen(presses: CopiedPress[], holds: Partial<typeof MODEL> = {}) {
    const model = { ...MODEL, session: SESSION, open: MODEL.open.filter(({ id }) => id === ID), sent: [], pending: [], hidden: [], ...holds };
    const read = sheet(SESSION, SESSION);
    const copy = { records: (_: string, kind: string) => (kind === 'question' ? [{ ...read, body: questionBody(model, SESSION, { [ID]: 'a'.repeat(64) }) }] : []), presses: () => presses };
    const machines = [listing([SESSION])];
    const [part] = sheetParts(copy, machines);
    const row = part!.sessions[0]!;
    return { part: part!, row, counts: [row.open, waitingIn(copy, machines).questions, sheetHeadAt(copy, machines[0]!, SESSION)!.open, closedRows(copy, machines).length], folded: closedRows(copy, machines)[0]?.waits };
  }
  const LISTED = [1, 1, 1, 0];
  const FOLDED = [0, 0, 0, 1];

  it('stands folded from its press on, in every count alike, until the press is refused, goes stale or is given up', () => {
    expect(seen([]).counts).toEqual(LISTED);
    for (const standing of [{ state: 'waiting' }, { state: 'handed' }, answered({ receipt, verdicts: {} }), verdict({ verdict: 'applied' })] as CopiedPress['standing'][]) {
      expect(seen(press(standing)), JSON.stringify(standing)).toMatchObject({ counts: FOLDED, folded: '1 dismissed · not picked up yet' });
    }
    for (const standing of [answered({ refusal: 'read-only' }), answered({ end: 'cancelled' }), verdict({ verdict: 'stale', current: 2 })]) {
      expect(seen(press(standing)).counts, JSON.stringify(standing)).toEqual(LISTED);
    }
  });

  it('waits on while its press may not have arrived, and is then dismissed by its card alone, which sends that press again', () => {
    const host = { by: 'desk' as const, newKey: () => 'key-00001', press: async () => ({ sent: 'recorded' as const, press: 'press-0002' }) };
    const [known, unknown] = [seen([]), seen(press({ state: 'unknown' }))];
    expect(unknown.counts).toEqual(LISTED);
    expect([dismissalOf(known.part, known.row, host)?.ids, dismissalOf(unknown.part, unknown.row, host)]).toEqual([[ID], null]);
  });

  it('is listed again while it is not known whether its Take back arrived, which its sheet asks to send again', () => {
    const hidden = (presses: CopiedPress[]) => seen(presses, { open: [], hidden: [{ id: ID, key: 'line-0001' }] }).counts;
    const retract = press({ state: 'unknown' }).map((each) => ({ ...each, lines: [{ v: 1, key: 'line-0002', kind: 'retract', target: 'line-0001' }] as unknown as CopiedPress['lines'] }));
    expect([hidden([]), hidden(retract)]).toEqual([FOLDED, LISTED]);
  });

  it('is dismissed from its row as from its card: a line a question, bounded by what was drawn', async () => {
    const { part, row } = seen([]);
    const sent: unknown[][] = [];
    const host = { by: 'desk' as const, newKey: () => 'key-00001', press: async (...given: unknown[]) => (sent.push(given), { sent: 'unknown' as const, press: 'press-0002' }) };
    const said = await dismissalOf(part, row, host)!.send();
    const drawn = part.sheets.get(SESSION)!;
    expect(sent).toEqual([[SESSION, [{ v: 1, key: 'key-00001', kind: 'dismiss', id: ID, by: 'desk' }], drawn.is === 'sheet' && drawn.shown]]);
    expect(said).toContain('not known');
  });
});
