import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { Placed } from '@shared/triage/place';
import { record } from '../../../../test/support/builders';
import type { PlacementKey } from '../triage/groups';
import type { GroupKey, Listing } from '../triage/places';
import type { TriageState } from '../triage/store';
import { attentionLists, foundRows, keepSame, LIST_FIRST, nestRows, projectLists, type RowAt } from './arrange';
import { heldPlaces, holdOrder } from './hold';

const id = (name: string) => name as AppSessionId;
const listing = (name: string, place: Placed['place'] | 'quiet', over: Partial<Omit<Listing, 'placed'>> & Partial<Placed> = {}): Listing => {
  const { why = place === 'attention' ? 'addressed' : null, since = null, wakesAt = null, ...rest } = over;
  return {
    id: id(name), running: false, activeAt: 0, group: 'orchard' as GroupKey, inAttention: true, inProject: true, mine: true,
    placed: { place: place === 'quiet' ? 'snoozed' : place, quiet: place === 'quiet', why, since, wakesAt, changesAt: null }, ...rest,
  };
};
const records = (...given: SessionRecord[]) => new Map(given.map((one) => [one.appId, one]));
const threadOf = (parent: string, name: string, over: Partial<SessionRecord> = {}) => record(name, { lineage: { kind: 'side-thread', parentAppSessionId: id(parent), anchor: null } as never, ...over });
const drawn = (rows: readonly RowAt[]) => rows.map((row) => `${'  '.repeat(row.depth)}${row.id}`);
const all = new Set<PlacementKey>(['attention', 'working', 'snoozed', 'quiet', 'completed']);
const plain = { records: new Map(), leading: new Set<AppSessionId>(), limits: new Map<string, number>() };

describe('the Attention view’s lists', () => {
  it('groups each place by project, the longest wait first, and lists only the sessions of the view', () => {
    const lists = attentionLists([
      listing('wrote', 'attention', { since: 5, group: 'harbour' as GroupKey }),
      listing('asks', 'attention', { why: 'blocked', since: 20 }),
      listing('asks-longer', 'attention', { why: 'blocked', since: 10, group: 'relay' as GroupKey }),
      listing('script', 'working', { inAttention: false }),
    ], { ...plain, open: all });
    expect(lists.attention.groups.map(({ key, rows }) => [key, drawn(rows)])).toEqual([['relay', ['asks-longer']], ['orchard', ['asks']], ['harbour', ['wrote']]]);
    expect(lists.working.groups).toEqual([]);
  });

  it('has no rows for a closed list', () => {
    const lists = attentionLists([listing('one', 'completed'), listing('two', 'quiet')], { ...plain, open: new Set(['attention']) });
    expect([lists.completed, lists.quiet]).toEqual([{ groups: [], more: 0 }, { groups: [], more: 0 }]);
  });

  it('draws a long list’s first rows and says how many are left, and never cuts what needs attention', () => {
    const many = (place: 'attention' | 'quiet') => Array.from({ length: LIST_FIRST + 30 }, (_, at) => listing(`${place}-${at}`, place, { activeAt: -at, since: at, group: (at % 2 === 0 ? 'orchard' : 'relay') as GroupKey }));
    const rows = [...many('attention'), ...many('quiet')];
    const lists = attentionLists(rows, { ...plain, open: all });
    expect(lists.attention).toMatchObject({ more: 0 });
    expect(lists.attention.groups.flatMap((group) => group.rows)).toHaveLength(LIST_FIRST + 30);
    expect(lists.quiet.more).toBe(30);
    expect(attentionLists(rows, { ...plain, open: all, limits: new Map([['quiet', 1_000]]) }).quiet.more).toBe(0);
  });

  it('leads a project’s work with its pins and then with what was just started here, and leaves the waits by their age', () => {
    const known = records(record('pinned', { pinned: true }), record('pinned-wait', { pinned: true }));
    const lists = attentionLists([
      listing('runs', 'working', { running: true, activeAt: 9 }), listing('pinned', 'working', { activeAt: 1 }), listing('new', 'working', { activeAt: 2 }),
      listing('waits', 'attention', { since: 1 }), listing('pinned-wait', 'attention', { since: 2 }),
    ], { ...plain, records: known, leading: new Set([id('new')]), open: all });
    expect(drawn(lists.working.groups[0].rows)).toEqual(['pinned', 'new', 'runs']);
    expect(drawn(lists.attention.groups[0].rows)).toEqual(['waits', 'pinned-wait']);
  });
});

// session tabs, 2026-12-22: a chat not started yet that holds something is among the working sessions, so it is always reachable
describe('drafts', () => {
  const drafts = [{ id: id('newer'), group: 'orchard' as GroupKey }, { id: id('older'), group: 'orchard' as GroupKey }, { id: id('alone'), group: 'harbour' as GroupKey }];

  it('come before what works in their project, and a project with nothing else in work is listed for them', () => {
    const lists = attentionLists([listing('runs', 'working', { running: true }), listing('asks', 'attention', { why: 'blocked', since: 1 })], { ...plain, drafts, open: all });
    expect(lists.working.groups.map(({ key, rows }) => [key, drawn(rows)])).toEqual([['harbour', ['alone']], ['orchard', ['newer', 'older', 'runs']]]);
    expect(lists.working.groups[1]!.rows.map((row) => row.kind)).toEqual(['draft', 'draft', 'listed']);
    expect(lists.attention.groups.flatMap(({ rows }) => drawn(rows)), 'and never among what waits').toEqual(['asks']);
  });

  it('in an open project come after what needs attention, and are never cut', () => {
    const working = Array.from({ length: 30 }, (_, n) => listing(`w-${n}`, 'working', { activeAt: -n }));
    const lists = projectLists([...working, listing('asks', 'attention', { why: 'blocked', since: 1 })], { ...plain, drafts: drafts.slice(0, 2), sort: 'recency', open: new Set() });
    expect(drawn(lists.top).slice(0, 4)).toEqual(['asks', 'newer', 'older', 'w-0']);
    expect(lists.more).toBe(11);
  });
});

describe('side threads', () => {
  it('follow their parent where both are listed, the oldest first, and stand alone where it is not', () => {
    const known = records(record('parent'), threadOf('parent', 'late', { createdAt: '2026-12-02' }), threadOf('parent', 'early', { createdAt: '2026-12-01' }), threadOf('early', 'deep'), threadOf('elsewhere', 'orphan'));
    const rows = nestRows(['late', 'orphan', 'deep', 'parent', 'early', 'remote'].map((name) => ({ id: id(name) })), known);
    expect(drawn(rows)).toEqual(['orphan', 'parent', '  early', '    deep', '  late', 'remote']);
    expect(rows.at(-1)).toMatchObject({ kind: 'listed' });
    expect(rows[2]).toMatchObject({ kind: 'session', nestedUnder: 'parent' });
  });

  it('loses no session to a cycle', () => {
    expect(drawn(nestRows([{ id: id('a') }, { id: id('b') }], records(threadOf('b', 'a'), threadOf('a', 'b'))))).toEqual(['a', '  b']);
  });
});

describe('the open project', () => {
  const rows = [listing('waits', 'attention', { activeAt: 1 }), listing('idle', 'working', { activeAt: 3 }), listing('runs', 'working', { running: true, activeAt: 2 }), listing('later', 'snoozed'), listing('old', 'quiet'), listing('done', 'completed')];
  const arranging = { ...plain, sort: 'priority' as const, open: new Set<never>() };

  it('draws what needs attention and then what works, the rest folded with their counts', () => {
    const lists = projectLists(rows, arranging);
    expect(drawn(lists.top)).toEqual(['waits', 'runs', 'idle']);
    expect(lists.folds).toEqual({ snoozed: { count: 1, rows: [], more: 0 }, quiet: { count: 1, rows: [], more: 0 }, completed: { count: 1, rows: [], more: 0 } });
    expect(drawn(projectLists(rows, { ...arranging, open: new Set(['completed'] as const) }).folds.completed.rows)).toEqual(['done']);
  });

  it('sorts by recency inside each place, never a working session above a waiting one', () => {
    expect(drawn(projectLists(rows, { ...arranging, sort: 'recency' }).top)).toEqual(['waits', 'idle', 'runs']);
  });

  it('cuts the work and never the waits', () => {
    const many = [...Array.from({ length: 25 }, (_, at) => listing(`wait-${at}`, 'attention', { since: at })), ...Array.from({ length: 5 }, (_, at) => listing(`work-${at}`, 'working'))];
    expect(projectLists(many, arranging)).toMatchObject({ top: { length: 25 }, more: 5 });
    expect(projectLists(many, { ...arranging, limits: new Map([['top', 1_000]]) })).toMatchObject({ top: { length: 30 }, more: 0 });
  });
});

it('finds a session wherever it is listed, the ones that wait first', () => {
  const of = new Map([listing('done', 'completed'), listing('old', 'quiet'), listing('waits', 'attention'), listing('runs', 'working')].map((one) => [one.id, one]));
  expect(drawn(foundRows(['done', 'old', 'waits', 'runs', 'unplaced'].map(id), of, new Map()))).toEqual(['waits', 'runs', 'done', 'old', 'unplaced']);
});

it('answers the same value while it says the same', () => {
  const keep = keepSame<{ a: number }>();
  const first = keep({ a: 1 });
  expect(keep({ a: 1 })).toBe(first);
  expect(keep({ a: 2 })).not.toBe(first);
});

describe('holding still', () => {
  const none: Pick<TriageState, 'entries' | 'acting'> = { entries: new Map(), acting: new Map() };
  const of = (...rows: Listing[]) => new Map(rows.map((row) => [row.id, row]));
  const was = { of: of(listing('one', 'working', { activeAt: 1 }), listing('two', 'working', { activeAt: 2 })), acts: none };
  const pointer = { pointer: true, focused: null, own: new Set<AppSessionId>() };
  const keyboard = { ...pointer, pointer: false };

  it('keeps each session’s place and rank, drops one that is gone, and leaves a new one out under the pointer', () => {
    const held = heldPlaces(was, { of: of(listing('one', 'completed', { activeAt: 9 }), listing('three', 'working')), acts: none }, pointer);
    expect([...held.arranged.values()]).toEqual([was.of.get(id('one'))]);
    expect(held.unlisted).toBe(0);
  });

  it('counts a session that comes to need the person under the pointer, and lists it at once under the keyboard', () => {
    const now = { of: of(listing('one', 'attention'), listing('two', 'working')), acts: none };
    expect(heldPlaces(was, now, pointer)).toMatchObject({ unlisted: 1 });
    expect(heldPlaces(was, now, pointer).arranged.get(id('one'))!.placed.place).toBe('working');
    expect(heldPlaces(was, now, keyboard)).toMatchObject({ unlisted: 0 });
    expect(heldPlaces(was, now, keyboard).arranged.get(id('one'))!.placed.place).toBe('attention');
  });

  it('never moves the row the keyboard is on', () => {
    const held = heldPlaces(was, { of: of(listing('one', 'attention'), listing('two', 'working')), acts: none }, { ...keyboard, focused: id('one') });
    expect(held.arranged.get(id('one'))!.placed.place).toBe('working');
    expect(held.unlisted).toBe(1);
  });

  it('moves what the person acted on, and lists what they started, at once', () => {
    const acts = { entries: new Map(), acting: new Map([[id('one'), { state: 'completed' } as never]]) };
    const held = heldPlaces(was, { of: of(listing('one', 'completed'), listing('two', 'working'), listing('mine', 'working')), acts }, { ...pointer, own: new Set([id('mine')]) });
    expect([...held.arranged.values()].map((row) => [row.id, row.placed.place])).toEqual([['one', 'completed'], ['two', 'working'], ['mine', 'working']]);
  });

  it('keeps an order over new values, what is new after it', () => {
    expect(holdOrder(['c', 'b', 'a'], ['a', 'b'], (one) => one)).toEqual(['a', 'b', 'c']);
  });
});
