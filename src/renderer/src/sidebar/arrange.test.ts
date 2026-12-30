import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { Placed } from '@shared/triage/place';
import { record } from '../../../../test/support/builders';
import type { PlacementKey } from '../triage/groups';
import type { GroupKey, Listing } from '../triage/places';
import type { TriageState } from '../triage/store';
import { attentionLists, foundRows, keepSame, LIST_FIRST, nestRows, projectLists, type RowAt } from './arrange';
import { heldPlaces, holdOrder, type Settled } from './hold';

const id = (name: string) => name as AppSessionId;
const listing = (name: string, place: Placed['place'] | 'quiet', over: Partial<Omit<Listing, 'placed'>> & Partial<Placed> = {}): Listing => {
  const { why = place === 'attention' ? 'addressed' : null, since = null, wakesAt = null, ...rest } = over;
  return {
    id: id(name), running: false, activeAt: 0, askedAt: 0, group: 'orchard' as GroupKey, home: 'orchard' as GroupKey, lead: null, inAttention: true, inProject: true, mine: true, unknown: false,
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

  it('folds a team under its lead, one that needs the person beside it too, and a member whose lead is in no list for itself', () => {
    const team = [listing('lead', 'attention', { since: 1 }), listing('works', 'working', { lead: id('lead') }), listing('asks', 'attention', { why: 'blocked', since: 2, lead: id('lead') }), listing('lost', 'working', { lead: id('away') })];
    const closed = attentionLists(team, { ...plain, open: all });
    expect([closed.attention.groups, closed.working.groups].map((groups) => groups.flatMap(({ rows }) => drawn(rows)))).toEqual([['asks', 'lead'], ['lost']]);
    expect(closed.attention.groups[0].rows[1].team).toEqual({ size: 2, open: false });
    const open = attentionLists(team, { ...plain, open: all, teams: new Set(['lead']) });
    expect(drawn(open.attention.groups[0].rows)).toEqual(['asks', 'lead', '  asks', '  works']);
    expect(drawn(projectLists(team, { ...plain, sort: 'priority', open: new Set() }).top)).toEqual(['asks', 'lead', 'lost']);
  });

  it('has no rows for a closed list', () => {
    const lists = attentionLists([listing('one', 'completed'), listing('two', 'quiet')], { ...plain, open: new Set(['attention']) });
    expect([lists.completed, lists.quiet]).toEqual([{ groups: [], more: 0, any: true }, { groups: [], more: 0, any: true }]);
    expect(lists.snoozed.any, 'which holds none').toBe(false);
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

  it('orders the work by what the person last asked for, so that no project moves as its sessions work, stop and start', () => {
    const at = (runs: boolean, activeAt: number) => attentionLists([
      listing('first', 'working', { running: runs, activeAt, askedAt: 9 }), listing('second', 'working', { running: true, activeAt: 15, askedAt: 5, group: 'relay' as GroupKey }),
    ], { ...plain, open: all }).working.groups.map(({ key }) => key);
    expect([at(true, 10), at(true, 20), at(false, 10)]).toEqual([['orchard', 'relay'], ['orchard', 'relay'], ['orchard', 'relay']]);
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

  it('keeps the order of what runs while it is active, unless the person sorts by recency', () => {
    const busy = (first: number, second: number) => [listing('asked-now', 'working', { running: true, askedAt: 9, activeAt: first }), listing('asked-before', 'working', { running: true, askedAt: 5, activeAt: second })];
    for (const given of [busy(10, 20), busy(20, 10)]) expect(drawn(projectLists(given, arranging).top)).toEqual(['asked-now', 'asked-before']);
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

describe('a list held still', () => {
  it('keeps every row it drew, whatever comes in before them, and cuts them again once it is not held', () => {
    const work = (count: number) => Array.from({ length: count }, (_, at) => listing(`work-${at}`, 'working', { activeAt: -at }));
    const arranging = { ...plain, sort: 'priority' as const, open: new Set(['completed'] as const) };
    const first = projectLists(work(25), arranging);
    expect(first).toMatchObject({ top: { length: 20 }, more: 5 });
    const waits = [...work(24), listing('work-24', 'attention')];
    const held = projectLists(waits, { ...arranging, drawn: first });
    expect(held).toMatchObject({ top: { length: 21 }, more: 4 });
    expect(held.top.map((row) => row.id)).toEqual(expect.arrayContaining(first.top.map((row) => row.id)));
    expect(projectLists(waits, arranging)).toMatchObject({ top: { length: 20 }, more: 5 });

    const many = (count: number) => Array.from({ length: count }, (_, at) => listing(`done-${at}`, 'completed', { activeAt: -at }));
    const open = { ...plain, open: all };
    const long = attentionLists(many(LIST_FIRST + 5), open);
    const longer = attentionLists([listing('just-now', 'completed', { activeAt: 1 }), ...many(LIST_FIRST + 5)], { ...open, drawn: long });
    expect(longer.completed).toMatchObject({ more: 5, groups: [{ rows: { length: LIST_FIRST + 1 } }] });
  });
});

describe('holding still', () => {
  const none: Pick<TriageState, 'entries' | 'acting'> = { entries: new Map(), acting: new Map() };
  const of = (...rows: Listing[]) => new Map(rows.map((row) => [row.id, row]));
  const was: Settled = { of: of(listing('one', 'working', { activeAt: 1 }), listing('two', 'working', { activeAt: 2 })), gone: new Map(), acts: none };
  const pointer = { pointer: true, focused: null, own: new Set<AppSessionId>() };
  const keyboard = { ...pointer, pointer: false };
  const now = (...rows: Listing[]) => ({ of: of(...rows), acts: none });
  const places = ({ settled }: { settled: Settled }) => Object.fromEntries([...settled.of.values()].map((row) => [row.id, row.placed.place]));

  it('keeps each session’s place and rank, drops one that is gone, and leaves a new one out under the pointer', () => {
    const held = heldPlaces(was, now(listing('one', 'completed', { activeAt: 9 }), listing('three', 'working')), pointer);
    expect([...held.settled.of.values()]).toEqual([was.of.get(id('one'))]);
    expect(held.unlisted).toBe(0);
  });

  it('counts a session that comes to need the person under the pointer, and lists it at once under the keyboard', () => {
    const asks = now(listing('one', 'attention'), listing('two', 'working'));
    expect(heldPlaces(was, asks, pointer).unlisted).toBe(1);
    expect(places(heldPlaces(was, asks, pointer))).toEqual({ one: 'working', two: 'working' });
    expect(heldPlaces(was, asks, keyboard).unlisted).toBe(0);
    expect(places(heldPlaces(was, asks, keyboard))).toEqual({ one: 'attention', two: 'working' });
  });

  it('never moves the row the keyboard is on', () => {
    const held = heldPlaces(was, now(listing('one', 'attention'), listing('two', 'working')), { ...keyboard, focused: id('one') });
    expect(places(held)).toEqual({ one: 'working', two: 'working' });
    expect(held.unlisted).toBe(1);
  });

  it('holds what it showed last: what came in under the keyboard stays for the pointer, and for the keyboard that goes to it', () => {
    const { settled } = heldPlaces(was, now(listing('one', 'attention'), listing('two', 'working'), listing('new', 'working', { activeAt: 3 })), keyboard);
    const later = now(listing('one', 'working', { activeAt: 7 }), listing('two', 'working'), listing('new', 'working', { activeAt: 9 }));
    for (const by of [pointer, { ...keyboard, focused: id('one') }]) {
      const held = heldPlaces(settled, later, by);
      expect(held.settled, 'nothing moved').toBe(settled);
      expect(held.unlisted).toBe(0);
    }
  });

  it('puts a session that went and came back, an archive undone, where it was', () => {
    const { settled } = heldPlaces(was, now(listing('two', 'working')), pointer);
    expect(places({ settled })).toEqual({ two: 'working' });
    expect(heldPlaces(settled, now(listing('one', 'working', { activeAt: 9 }), listing('two', 'working')), pointer).settled.of.get(id('one'))).toBe(was.of.get(id('one')));
  });

  it('knows a program’s session that comes to wait from the error it stood under, which the Attention view left out', () => {
    const failed: Settled = { ...was, of: of(listing('job', 'attention', { why: 'error', inAttention: false })) };
    const asks = now(listing('job', 'attention', { why: 'blocked' }));
    expect(heldPlaces(failed, asks, pointer).unlisted).toBe(1);
    expect(heldPlaces(failed, asks, pointer).settled).toBe(failed);
    expect(heldPlaces(failed, asks, keyboard).settled.of.get(id('job'))!.inAttention).toBe(true);
  });

  it('moves what the person acted on, and lists what they started, at once', () => {
    const acts = { entries: new Map(), acting: new Map([[id('one'), { state: 'completed' } as never]]) };
    const held = heldPlaces(was, { of: of(listing('one', 'completed'), listing('two', 'working'), listing('mine', 'working')), acts }, { ...pointer, own: new Set([id('mine')]) });
    expect(places(held)).toEqual({ one: 'completed', two: 'working', mine: 'working' });
  });

  it('keeps an order over new values, what is new after it', () => {
    expect(holdOrder(['c', 'b', 'a'], ['a', 'b'], (one) => one)).toEqual(['a', 'b', 'c']);
  });
});
