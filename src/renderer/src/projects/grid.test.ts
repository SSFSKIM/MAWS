// What the Projects page lists (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The Projects page and one
// project's list"), over the stores as the page reads them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { ProjectRecord } from '@shared/ipc/schema';
import type { OrgKey } from '@shared/machine/org-key';
import { digest, item, project, record } from '../../../../test/support/builders';
import { at } from '../../../../test/support/machine';
import { useAttention } from '../stores/attention';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { countsOf, groupName, placements } from '../triage/groups';
import { CHATS, placesStore, selectFiling, type GroupKey, type Listing } from '../triage/places';
import { useTriage } from '../triage/store';
import { gridOf, heldGrid, isProject, leftOutOf, leftOutWords, listedIn, removedOf, steadyGrid, type Grid } from './grid';

const NOW = Date.parse('2026-12-22T12:00:00.000Z');
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const pid = (name: string) => at(name as ProjectId);
const sid = (name: string) => at(name as AppSessionId);
const NOBODY: ReadonlySet<string> = new Set();
const place = (name: string, over: Partial<ProjectRecord> = {}): ProjectRecord => project(pid(name), 0, { name, directory: `/code/${name}`, ...over });

function hold(projects: ProjectRecord[], sessions: { name: string; in: string | null; ago: number; over?: Partial<SessionRecord>; phase?: 'working' | 'idle' }[]) {
  useSessions.setState({
    projects: new Map(projects.map((p) => [p.id, p])),
    records: new Map(sessions.map(({ name, in: of, over }) => [sid(name), record(sid(name), { projectId: of === null ? null : pid(of), ...over })])),
    digests: new Map(sessions.map(({ name, ago, phase = 'idle' }) => [sid(name), digest(sid(name), { phase, lastTurnEndedAt: iso(NOW - ago * HOUR) })])),
  });
}
const filing = () => selectFiling(useSessions.getState(), useTriage.getState().gone);
const grid = (): Grid => gridOf(filing(), placesStore.getState().of, NOBODY);
const keyOf = (name: string): GroupKey => filing().index.keyOf(useSessions.getState().projects.get(pid(name))!);
const waits = (name: string) => useAttention.setState((s) => ({ bySession: new Map(s.bySession).set(sid(name), [item(sid(name), 'question', iso(NOW - HOUR))]) }));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  resetShellStores();
});
afterEach(() => vi.useRealTimers());

describe('the grid', () => {
  it('puts the projects that need the person first, then the latest, and those with nothing open apart', () => {
    hold([place('early'), place('late'), place('waiting'), place('still'), place('empty')], [
      { name: 'a', in: 'early', ago: 5 },
      { name: 'b', in: 'late', ago: 1 },
      { name: 'c', in: 'waiting', ago: 9 },
      { name: 'd', in: 'still', ago: 24 * 9 },
    ]);
    waits('c');
    const { active, rest } = grid();
    expect(active.map((card) => card.key)).toEqual(['waiting', 'late', 'early'].map(keyOf));
    expect(rest.map((card) => card.key)).toEqual(['still', 'empty'].map(keyOf));
    expect(rest.map((card) => card.lastAt)).toEqual([NOW - 24 * 9 * HOUR, null]);
  });

  it('shows up to three sessions, what needs the person first, then what works, with the counts every surface has', () => {
    hold([place('orchard')], [
      { name: 'open', in: 'orchard', ago: 1 },
      { name: 'other', in: 'orchard', ago: 2 },
      { name: 'busy', in: 'orchard', ago: 3, phase: 'working' },
      { name: 'asks', in: 'orchard', ago: 4 },
      { name: 'put-away', in: 'orchard', ago: 1 },
    ]);
    waits('asks');
    useTriage.setState({ entries: new Map([[sid('put-away'), { state: 'completed', until: null, at: iso(NOW), covers: { waits: [], addressedAt: null, errorAt: null }, revision: 1, undoable: true }]]) });
    const [card] = grid().active;
    expect(card!.first.map((row) => row.id)).toEqual([sid('asks'), sid('busy'), sid('open')]);
    expect(card!.counts).toEqual(countsOf(placements([...placesStore.getState().of.values()] as Listing[])));
    expect(card!.counts).toMatchObject({ attention: 1, working: 3, completed: 1 });
  });

  // A plain folder's project is keyed `folder:<machine>:<id>`, which is not a folder that is no project
  it('knows a plain folder’s project for one, by its name and to be removed', () => {
    const key = `folder:${pid('notes')}`.replace('/', ':') as OrgKey;
    hold([place('notes', { org: { key, name: 'notes', source: 'folder', smnsId: null } })], []);
    expect(grid().rest.map((card) => card.key)).toEqual([key]);
    expect(isProject(key)).toBe(true);
    expect(groupName(key, { projectName: () => 'notes', machineName: () => 'here' })).toBe('notes');
    expect(isProject('folder:/code/adrift')).toBe(false);
    expect(groupName('folder:/code/adrift', { projectName: () => null, machineName: () => 'here' })).toBe('adrift');
  });

  it('counts the quiet sessions apart from the snoozed ones', () => {
    hold([place('still')], [{ name: 'a', in: 'still', ago: 24 * 5 }, { name: 'b', in: 'still', ago: 24 * 9 }]);
    expect(grid().rest).toMatchObject([{ quiet: 2, counts: { snoozed: 0 } }]);
  });

  it('keeps each card, and their order, while a session goes on, and moves one that comes to need the person', () => {
    hold([place('early'), place('late')], [{ name: 'a', in: 'early', ago: 5, phase: 'working' }, { name: 'b', in: 'late', ago: 1 }]);
    const before = grid();
    expect(steadyGrid(grid(), before)).toBe(before);
    useSessions.setState((s) => ({ digests: new Map(s.digests).set(sid('a'), digest(sid('a'), { phase: 'working', lastTurnEndedAt: iso(NOW) })) }));
    expect(grid().active.map((card) => card.key)).toEqual(['early', 'late'].map(keyOf));
    expect(steadyGrid(grid(), before)).toBe(before);
    waits('a');
    const after = steadyGrid(grid(), before);
    expect(after.active.map((card) => card.key)).toEqual(['early', 'late'].map(keyOf));
    expect(after.active[1]).toBe(before.active[0]);
  });

  it('moves no card while the person is on the grid, and puts a new one last', () => {
    hold([place('early'), place('late')], [{ name: 'a', in: 'early', ago: 5 }, { name: 'b', in: 'late', ago: 1 }]);
    const settled = grid();
    hold([place('early'), place('late'), place('new')], [{ name: 'a', in: 'early', ago: 5 }, { name: 'b', in: 'late', ago: 1 }, { name: 'c', in: 'new', ago: 0 }]);
    waits('a');
    const held = heldGrid(grid(), settled);
    expect(held.active.map((card) => card.key)).toEqual(['late', 'early', 'new'].map(keyOf));
    expect(held.active[1]!.counts.attention).toBe(1);
  });

  it('has a card for the chats with no project only while there are any', () => {
    hold([place('orchard')], []);
    expect([...grid().active, ...grid().rest].map((card) => card.key)).toEqual([keyOf('orchard')]);
    hold([place('orchard')], [{ name: 'chat', in: null, ago: 1, over: { directory: '/Users/ann/MAWS/2026-12-22-ab2c' } }]);
    expect(grid().active.map((card) => card.key)).toEqual([CHATS]);
  });

  it('lists another person’s session only where the project shows people’s', () => {
    hold([place('orchard')], [{ name: 'mine', in: 'orchard', ago: 1 }]);
    const theirs = { ...placesStore.getState().of.get(sid('mine'))!, id: sid('theirs'), mine: false };
    expect(listedIn(theirs, NOBODY)).toBe(false);
    expect(listedIn(theirs, new Set([theirs.group]))).toBe(true);
  });
});

describe('what the grid leaves out', () => {
  const projects = [
    place('orchard'),
    place('kept', { directory: '/tmp/kept' }),
    place('gone', { discovered: true }),
    place('probe', { directory: '/private/tmp/probe', discovered: true }),
    place('away', { hidden: true }),
  ];

  it('counts the scratch projects by why, and says so in one line', () => {
    hold(projects, []);
    useTriage.setState({ gone: new Set([pid('gone'), pid('orchard')]) });
    expect([...grid().active, ...grid().rest].map((card) => card.key).sort()).toEqual(['kept', 'orchard'].map(keyOf).sort());
    const left = leftOutOf(filing(), useTriage.getState().gone);
    expect(left.map(({ project: { name }, why }) => [name, why])).toEqual([['gone', 'gone'], ['probe', 'temporary']]);
    expect(leftOutWords(left)).toBe('2 scratch projects were left out: 1 folder no longer exists, 1 is temporary.');
    expect(leftOutWords([...left, ...left, ...left.slice(0, 1)])).toBe('5 scratch projects were left out: 3 folders no longer exist, 2 are temporary.');
    expect(leftOutWords([...left.slice(1), ...left.slice(1)])).toBe('2 scratch projects were left out: they are temporary.');
    expect(leftOutWords(left.slice(1))).toBe('1 scratch project was left out: it is temporary.');
    expect(leftOutWords(left.slice(0, 1))).toBe('1 scratch project was left out: its folder no longer exists.');
  });

  it('keeps the removed ones reachable, apart from the scratch ones', () => {
    hold(projects, []);
    expect(removedOf(useSessions.getState().projects.values()).map((p) => p.name)).toEqual(['away']);
  });
});
