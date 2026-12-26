// Where every session is listed, over the renderer's stores (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md).
// The rule itself has its own suite (src/shared/triage/place.test.ts); this one is what the stores make of it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { PersonFacts } from '@shared/triage/facts';
import { addressOf } from '@shared/machine/address';
import { digest, item, project, record, remoteRow } from '../../../../test/support/builders';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { useAttention } from '../stores/attention';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { byProject, countsOf, groupName, placements } from './groups';
import { CHATS, coveredNow, inputOf, placesStore, resetPlaces, runs, type Listing } from './places';
import { show } from './shown';
import { useTriage, type Kept } from './store';

const NOW = Date.parse('2026-12-22T12:00:00.000Z');
const MIN = 60_000;
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const id = (name: string) => at(name as AppSessionId);
const facts = (over: Partial<PersonFacts> = {}): PersonFacts => ({ v: 1, promptAt: iso(NOW - 60 * MIN), presentAt: null, addressed: null, error: null, unsure: null, script: false, ...over });
const said = (ms: number): PersonFacts['addressed'] => ({ uuid: 'u' as never, at: iso(ms) });
const kept = (over: Partial<Kept>): Kept => ({ state: 'open', until: null, at: iso(NOW - 10 * MIN), covers: { waits: [], addressedAt: null, errorAt: null }, revision: 1, undoable: true, ...over });

const ORCHARD = at('p-orchard' as ProjectId);
function hold(records: (Partial<SessionRecord> & { name: string })[], over: Partial<ReturnType<typeof useSessions.getState>> = {}) {
  useSessions.setState({
    projects: new Map([[ORCHARD, project(ORCHARD, 0, { name: 'orchard', directory: '/code/orchard' })]]),
    records: new Map(records.map(({ name, ...rest }) => [id(name), record(id(name), { projectId: ORCHARD, person: facts(), ...rest })])),
    digests: new Map(records.map(({ name }) => [id(name), digest(id(name), { lastTurnEndedAt: iso(NOW - 30 * MIN) })])),
    ...over,
  });
}
const listing = (name: string): Listing => placesStore.getState().of.get(id(name))!;
const placeOf = (name: string) => listing(name).placed.place;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  resetShellStores();
});
afterEach(() => vi.useRealTimers());

describe('the places', () => {
  it('puts a question and a message to the person under Needs attention, and a silent peer turn under Working', () => {
    hold([{ name: 'asks' }, { name: 'wrote', person: facts({ addressed: said(NOW - 5 * MIN) }) }, { name: 'peer' }]);
    useAttention.setState({ bySession: new Map([[id('asks'), [item(id('asks'), 'question', iso(NOW - 4 * MIN))]]]) });
    expect(listing('asks').placed).toMatchObject({ place: 'attention', why: 'blocked' });
    expect(listing('wrote').placed).toMatchObject({ place: 'attention', why: 'addressed' });
    expect(placeOf('peer')).toBe('working');
  });

  it('keeps a session whose turn is over, with an agent that waits on its own work, under Working and running', () => {
    const idle = { lastTurnEndedAt: iso(NOW - 30 * MIN) };
    hold([{ name: 'agents' }, { name: 'rests' }, { name: 'wrote', person: facts({ addressed: said(NOW - 5 * MIN) }) }], {
      digests: new Map([[id('agents'), digest(id('agents'), { ...idle, background: { waiting: 1 } })], [id('rests'), digest(id('rests'), idle)], [id('wrote'), digest(id('wrote'), { ...idle, background: { waiting: 1 } })]]),
    });
    expect(listing('agents')).toMatchObject({ running: true, placed: { place: 'working' } });
    expect(listing('rests').running).toBe(false);
    expect(listing('wrote')).toMatchObject({ running: true, placed: { place: 'attention', why: 'addressed' } });
  });

  // The terminal's own status says `busy` for a turn and for the agents it left alike; its bridge knows which
  it('lets the last answer of a terminal’s session need the person while the agents it left run', () => {
    const holder = { kind: 'terminal', pid: 7 } as const;
    const answered = facts({ answer: { uuid: 'u' as never, at: iso(NOW - 5 * MIN) } });
    hold([{ name: 'bridged', holder, held: { state: 'busy', since: null, what: null }, person: answered }], {
      digests: new Map([[id('bridged'), digest(id('bridged'), { phase: 'idle', background: { waiting: 0 } })]]),
    });
    expect(listing('bridged')).toMatchObject({ running: true, placed: { place: 'attention', why: 'addressed' } });
    useSessions.setState({ digests: new Map([[id('bridged'), digest(id('bridged'), { phase: 'working', revision: 2 })]]) });
    expect(listing('bridged')).toMatchObject({ running: true, placed: { place: 'working' } }); // its turn may still go on
  });

  it('keeps a place that comes out the same as the same object, and another session’s with it', () => {
    hold([{ name: 'one' }, { name: 'two' }]);
    const before = placesStore.getState();
    useSessions.setState((s) => ({ digests: new Map(s.digests).set(id('two'), digest(id('two'), { lastTurnEndedAt: iso(NOW - 30 * MIN), activity: 'Thinking', revision: 2 })) }));
    expect(placesStore.getState()).toBe(before);
    useSessions.setState((s) => ({ digests: new Map(s.digests).set(id('two'), digest(id('two'), { phase: 'working', turnStartedAt: iso(NOW), revision: 3 })) }));
    expect(placesStore.getState().of.get(id('one'))).toBe(before.of.get(id('one')));
    expect(listing('two').running).toBe(true);
  });

  it('drops a session that goes and one that is archived, and takes one back as it is then', () => {
    hold([{ name: 'one' }, { name: 'two' }, { name: 'three' }]);
    expect(placesStore.getState().of.size).toBe(3);
    const { records } = useSessions.getState();
    useSessions.setState({ records: new Map([[id('one'), records.get(id('one'))!], [id('three'), { ...records.get(id('three'))!, archived: true }]]) });
    expect([...placesStore.getState().of.keys()]).toEqual([id('one')]);
    useSessions.setState({ records: new Map(records).set(id('two'), { ...records.get(id('two'))!, person: facts({ addressed: said(NOW - 5 * MIN) }) }) });
    expect(placesStore.getState().of.size).toBe(3);
    expect(placeOf('two')).toBe('attention');
  });

  it('brings a snoozed session back at its time, with one timer', () => {
    hold([{ name: 'later' }]);
    useTriage.setState({ entries: new Map([[id('later'), kept({ state: 'snoozed', until: iso(NOW + 5 * MIN) })]]) });
    const heard = vi.fn();
    const off = placesStore.subscribe(heard);
    expect(placeOf('later')).toBe('snoozed');
    vi.advanceTimersByTime(5 * MIN + 10);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(listing('later').placed).toMatchObject({ place: 'attention', why: 'reminder' });
    off();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('files a session quiet for three days under Snoozed, unless it is pinned', () => {
    const old = { person: facts({ promptAt: iso(NOW - 4 * DAY) }), updatedAt: iso(NOW - 4 * DAY) };
    hold([{ name: 'quiet', ...old }, { name: 'pinned', ...old, pinned: true }], { digests: new Map() });
    expect(listing('quiet').placed).toMatchObject({ place: 'snoozed', quiet: true });
    expect(placeOf('pinned')).toBe('working');
    expect(countsOf(placements(placesStore.getState().of.values()))).toMatchObject({ snoozed: 0, working: 1 });
  });
});

describe('what the person looks at', () => {
  const look = (...names: string[]) => show(new Set(names.map(id)), (one) => inputOf(one)!, Date.now());

  it('stays where it is until another session is shown', () => {
    hold([{ name: 'wrote', person: facts({ addressed: said(NOW - 5 * MIN) }) }, { name: 'other' }]);
    look('wrote');
    useSessions.setState((s) => ({ records: new Map(s.records).set(id('wrote'), { ...s.records.get(id('wrote'))!, lastSeen: { messageUuid: null, at: iso(NOW) } }) }));
    expect(placeOf('wrote')).toBe('attention');
    look(); // a page over it
    expect(placeOf('wrote')).toBe('attention');
    look('wrote');
    vi.advanceTimersByTime(MIN);
    look('other');
    expect(placeOf('wrote')).toBe('working');
  });

  it('counts what a session says while the window is away as news', () => {
    hold([{ name: 'open' }]);
    look('open');
    look();
    vi.advanceTimersByTime(2 * MIN);
    useSessions.setState((s) => ({ records: new Map(s.records).set(id('open'), { ...s.records.get(id('open'))!, person: facts({ addressed: said(NOW + MIN) }) }) }));
    expect(placeOf('open')).toBe('attention');
    look('open');
    expect(placeOf('open')).toBe('attention'); // read now, and moved once another is shown
  });
});

describe('where a session is grouped, and who shows it', () => {
  const GONE = at('p-gone' as ProjectId);
  const REMOVED = at('p-removed' as ProjectId);
  const projects = new Map([
    [ORCHARD, project(ORCHARD, 0, { name: 'orchard', directory: '/code/orchard' })],
    [GONE, project(GONE, 1, { name: 'gone', directory: '/code/gone', discovered: true })],
    [REMOVED, project(REMOVED, 2, { name: 'removed', directory: '/code/removed', hidden: true })],
  ]);

  it('leaves a removed project out of the Attention view, except what waits, and shows a scratch or gone folder’s sessions as any', () => {
    hold([{ name: 'scratch', projectId: GONE }, { name: 'removed', projectId: REMOVED }, { name: 'adrift', projectId: null, directory: '/code/adrift' }], { projects });
    useTriage.setState({ gone: new Set([GONE]) });
    expect(['scratch', 'removed', 'adrift'].map((name) => listing(name).inAttention)).toEqual([true, false, true]);
    expect(['scratch', 'removed', 'adrift'].map((name) => listing(name).inProject)).toEqual([true, false, false]);
    useAttention.setState({ bySession: new Map(['scratch', 'removed', 'adrift'].map((name) => [id(name), [item(id(name), 'permission', iso(NOW))]])) });
    expect(['scratch', 'removed', 'adrift'].map((name) => listing(name).inAttention)).toEqual([true, true, true]);
    const names = { projectName: () => 'a project', machineName: () => 'Studio' };
    expect(groupName(listing('adrift').group, names)).toBe('adrift');
  });

  it('shows what the person put away wherever it is from', () => {
    hold([{ name: 'removed', projectId: REMOVED }], { projects });
    useTriage.setState({ entries: new Map([[id('removed'), kept({ state: 'snoozed' })]]) });
    expect(listing('removed')).toMatchObject({ inAttention: true, placed: { place: 'snoozed' } });
  });

  it('gives the chats with no project a group of their own', () => {
    hold([{ name: 'chat', projectId: null, directory: '/Users/alice/MAWS/2026-12-22-ab2c' }]);
    expect(listing('chat')).toMatchObject({ group: CHATS, inAttention: true, inProject: true });
  });

  it('leaves a program’s session out of the Attention view while only an error stands, and shows it once it asks', () => {
    hold([{ name: 'script', person: facts({ script: true, error: { uuid: 'e' as never, at: iso(NOW) } }) }]);
    expect(listing('script')).toMatchObject({ inAttention: false, inProject: true, placed: { why: 'error' } });
    useAttention.setState({ bySession: new Map([[id('script'), [item(id('script'), 'permission', iso(NOW))]]]) });
    expect(listing('script').inAttention).toBe(true);
    useAttention.setState({ bySession: new Map() });
    hold([{ name: 'script', person: facts({ script: true }) }]);
    useTriage.setState({ entries: new Map([[id('script'), kept({ state: 'snoozed', until: iso(NOW - MIN) })]]) });
    expect(listing('script'), 'the reminder they asked for').toMatchObject({ inAttention: true, placed: { place: 'attention', why: 'reminder' } });
  });

  it('counts another machine’s listed session by its listing, one wait until it says otherwise', () => {
    const far = addressOf(OTHER_MACHINE, 'far' as AppSessionId);
    const row = (over: object) => new Map([[far, { ...remoteRow(OTHER_MACHINE, 'far', { issued: iso(NOW), ...over }), appId: far }]]);
    useSessions.setState({ listed: row({ state: 'waiting' }) });
    expect(placesStore.getState().of.get(far)!.placed).toMatchObject({ place: 'attention', why: 'blocked' });
    const covers = coveredNow(far);
    useSessions.setState({ listed: row({ state: 'waiting', issued: iso(NOW + MIN), title: 'renamed' }) });
    expect(coveredNow(far)).toEqual(covers);
    useSessions.setState({ listed: row({ state: 'busy' }) });
    expect(placesStore.getState().of.get(far)).toMatchObject({ running: true, placed: { place: 'working' } });
    useSessions.setState({ listed: row({ state: 'waiting', issued: iso(NOW + 2 * MIN) }) });
    expect(coveredNow(far)).not.toEqual(covers);
  });

  it('counts it so too once a tab here holds its record, which no digest tells of', () => {
    const far = addressOf(OTHER_MACHINE, 'far' as AppSessionId);
    const row = (state: string) => new Map([[far, { ...remoteRow(OTHER_MACHINE, 'far', { issued: iso(NOW), state }), appId: far }]]);
    useSessions.setState({ records: new Map([[far, record(far, { updatedAt: iso(NOW) })]]), listed: row('waiting') });
    expect(placesStore.getState().of.get(far)!.placed).toMatchObject({ place: 'attention', why: 'blocked' });
    useSessions.setState({ listed: row('idle') });
    expect(placesStore.getState().of.get(far)!.placed.place).toBe('working');
  });
});

describe('whether a session runs', () => {
  const state = (over = {}) => ({ digests: new Map(), listed: new Map(), engine: new Map(), ...over }) as never;
  const held = (holding: object | undefined) => record(id('held'), { holder: { kind: 'terminal', pid: 1 } as never, ...(holding && { held: { since: null, what: null, ...holding } as never }) });
  it('is not known of a terminal that says nothing, and known of one that does', () => {
    expect(runs(state(), held(undefined))).toBeNull();
    expect(runs(state(), held({ state: 'unknown' }))).toBeNull();
    expect(runs(state(), held({ state: 'idle' }))).toBe(false);
    expect(runs(state(), held({ state: 'shell' }))).toBe(true);
  });
  it('counts background work after the turn', () => {
    expect(runs(state({ digests: new Map([[id('held'), digest(id('held'), { childAgents: { active: 1, done: 0 } })]]) }), record(id('held')))).toBe(true);
  });
});

describe('the order', () => {
  it('puts the projects with a blocked session first, then the longest wait', () => {
    const PEAR = at('p-pear' as ProjectId);
    hold([
      { name: 'old-message', projectId: PEAR, person: facts({ addressed: said(NOW - 50 * MIN) }) },
      { name: 'message', person: facts({ addressed: said(NOW - 5 * MIN) }) },
      { name: 'question' },
    ], { projects: new Map([[ORCHARD, project(ORCHARD, 0)], [PEAR, project(PEAR, 1)]]) });
    useAttention.setState({ bySession: new Map([[id('question'), [item(id('question'), 'question', iso(NOW - MIN))]]]) });
    resetPlaces();
    const groups = byProject(placements(placesStore.getState().of.values()).attention);
    expect(groups.map(({ key, rows }) => [key, rows.map((row) => row.id)])).toEqual([[ORCHARD, [id('question'), id('message')]], [PEAR, [id('old-message')]]]);
  });
});

it('names this machine’s projects by the row keys the rest of the app uses', () => {
  hold([{ name: 'one' }]);
  expect(TEST_MACHINE).toBeTruthy();
  expect(listing('one').group).toBe(ORCHARD);
});
