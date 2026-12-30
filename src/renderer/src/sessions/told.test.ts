// Another machine's session as this window's lists read it from its summary (RW10 G3; docs/protocol/session-summaries.md):
// by the rules one here is read by, and unknown where nobody said.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import type { SessionRecord } from '@shared/graph/session';
import type { SessionDigest } from '@shared/ipc/schema';
import { addressOf } from '@shared/machine/address';
import { summaryOf, type SummaryParts } from '@shared/sessions/summary';
import type { PersonFacts } from '@shared/triage/facts';
import { digest, project, record, remoteRow } from '../../../../test/support/builders';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { placesStore, type Listing } from '../triage/places';
import { agentsIn, digestOf, lastLineOf } from './told';

const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const MIN = 60_000;
const ago = (minutes: number) => new Date(NOW - minutes * MIN).toISOString();
const FAR = addressOf(OTHER_MACHINE, 'far' as AppSessionId);
const HERE = at('here' as AppSessionId);
const ORCHARD = at('p-orchard' as ProjectId);
const THIRD = 'ThirdMachineRef0000000' as MachineRef;
const facts = (over: Partial<PersonFacts> = {}): PersonFacts => ({ v: 10, promptAt: ago(60), presentAt: null, addressed: null, answered: null, error: null, unsure: null, script: false, ...over });
const word = (minutes: number) => ({ uuid: 'u' as never, at: ago(minutes) });

const list = (over: Parameters<typeof remoteRow>[2] = {}) => useSessions.setState({ listed: new Map([[FAR, { ...remoteRow(OTHER_MACHINE, 'far', { issued: ago(1), ...over }), appId: FAR }]]) });
const tell = (parts: Partial<SummaryParts>, over: { current?: boolean; at?: string; whole?: true } = { whole: true }) =>
  useSessions.getState().applyTold({ machine: OTHER_MACHINE, current: true, at: ago(0), sessions: [{ appSessionId: FAR, ...parts }], gone: [], ...over });
const placed = (id: AppSessionId): Listing => placesStore.getState().of.get(id)!;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  resetShellStores();
});
afterEach(() => vi.useRealTimers());

describe('a session that is not open here', () => {
  const same: [string, Partial<SessionRecord>, Partial<SessionDigest>, string][] = [
    ['at work', {}, { phase: 'working', activity: 'Running the tests', turnStartedAt: ago(4) }, 'busy'],
    ['finished, and unread', { person: facts({ addressed: word(5), answered: word(5) }), unread: true }, { lastTurnEndedAt: ago(5), lastAssistantLine: 'Done.' }, 'idle'],
    ['finished, and read', { person: facts({ addressed: word(5), answered: word(5) }), lastSeen: { messageUuid: null, at: ago(2) } }, { lastTurnEndedAt: ago(5) }, 'idle'],
    ['read on the Messages page', { person: facts({ addressed: word(5), words: [{ id: 'm1', at: ago(5) }] }), readAhead: ['m1'] }, { lastTurnEndedAt: ago(5) }, 'idle'],
    ['stopped on an error', { person: facts({ error: word(3) }) }, { phase: 'failed', lastTurnEndedAt: ago(3) }, 'failed'],
    ['at rest, an agent of its own still at work', {}, { lastTurnEndedAt: ago(9), childAgents: { active: 2, done: 1 } }, 'idle'],
    ['at rest, with a command in the background', {}, { lastTurnEndedAt: ago(9), background: { waiting: 1 } }, 'idle'],
    ['a program’s', { person: facts({ script: true, addressed: word(5) }) }, { lastTurnEndedAt: ago(5) }, 'idle'],
    ['a terminal’s, whose dialog waits', { holder: { kind: 'terminal', pid: 1 }, held: { state: 'waiting', since: ago(2), what: 'permission prompt' } }, { phase: 'foreign', lastTurnEndedAt: ago(8) }, 'waiting'],
    ['a terminal’s, at work', { holder: { kind: 'terminal', pid: 1 }, held: { state: 'busy', since: ago(2), what: null } }, { phase: 'foreign', lastTurnEndedAt: ago(8) }, 'busy'],
  ];
  it.each(same)('is placed, marked and aged as one here is: %s', (_name, of, by, state) => {
    const mine = record(HERE, { projectId: ORCHARD, updatedAt: ago(1), person: facts(), ...of });
    const its = digest(HERE, by);
    useSessions.setState({ projects: new Map([[ORCHARD, project(ORCHARD, 0)]]), records: new Map([[HERE, mine]]), digests: new Map([[HERE, its]]) });
    list({ lane: mine.holder.kind === 'terminal' ? 'A' : 'B', state, issued: ago(0.5) });
    tell(summaryOf(mine, its));
    const [a, b] = [placed(HERE), placed(FAR)];
    expect(b).toEqual({ ...a, id: FAR, group: b.group, home: b.home });
    expect(agentsIn(useSessions.getState(), FAR)).toBe(agentsIn(useSessions.getState(), HERE));
    expect(lastLineOf(useSessions.getState(), FAR)).toBe(by.lastAssistantLine ?? null);
  });

  it('is by its listing alone where its machine tells no summary, its agents and its words not known', () => {
    list({ state: 'busy', issued: ago(3) });
    expect(placed(FAR)).toMatchObject({ running: true, unknown: false, activeAt: NOW - 3 * MIN });
    expect(agentsIn(useSessions.getState(), FAR)).toBeNull();
    expect(lastLineOf(useSessions.getState(), FAR)).toBeNull();
    list({ state: 'hibernating' }); // a newer sminos's word
    expect(placed(FAR)).toMatchObject({ running: false, unknown: true });
  });

  it('says a part its machine doesn’t know as not known', () => {
    list({ state: 'idle' });
    tell({ turn: null, agents: null, person: null, says: null });
    expect(digestOf(useSessions.getState(), FAR)).toBeUndefined();
    expect(agentsIn(useSessions.getState(), FAR)).toBeNull();
    tell({ turn: { phase: 'idle', startedAt: null, endedAt: ago(4) }, agents: { active: null, background: null } });
    expect(agentsIn(useSessions.getState(), FAR)).toBeNull();
    expect(placed(FAR).activeAt).toBe(NOW - 4 * MIN);
  });

  it('changes by the parts that are told, and keeps the others', () => {
    list({ state: 'busy' });
    tell(summaryOf(record(FAR, { person: facts() }), digest(FAR, { phase: 'working', turnStartedAt: ago(2), childAgents: { active: 1, done: 0 } })));
    tell({ says: { activity: 'Editing a file', line: 'I will start with the parser.' } }, {});
    const state = useSessions.getState();
    expect(digestOf(state, FAR)).toMatchObject({ phase: 'working', activity: 'Editing a file', lastAssistantLine: 'I will start with the parser.' });
    expect(agentsIn(state, FAR)).toBe(1);
  });
});

describe('a machine out of hearing', () => {
  const working = summaryOf(record(FAR, { person: facts() }), digest(FAR, { phase: 'working', turnStartedAt: ago(20), lastAssistantLine: 'Half way.' }));
  const lost = (at: string) => useSessions.getState().applyTold({ machine: OTHER_MACHINE, current: false, at, sessions: [], gone: [] });
  it('stands as it was told, until the org has a newer word of the session', () => {
    list({ state: 'busy', issued: ago(20) });
    tell(working);
    lost(ago(10));
    expect(placed(FAR).running).toBe(true);
    list({ state: 'idle', issued: ago(5) });
    expect(placed(FAR)).toMatchObject({ running: false, activeAt: NOW - 5 * MIN });
    expect(lastLineOf(useSessions.getState(), FAR), 'its last words are still the last that are known').toBe('Half way.');
    tell(working);
    expect(placed(FAR).running, 'heard again').toBe(true);
  });
  it('loses only its own', () => {
    const third = addressOf(THIRD, 'far' as AppSessionId);
    useSessions.getState().applyTold({ machine: THIRD, current: true, at: ago(0), whole: true, sessions: [{ appSessionId: third, ...working }], gone: [] });
    tell(working);
    lost(ago(1));
    expect(useSessions.getState().told.get(third)!.current).toBe(true);
    expect(useSessions.getState().told.get(FAR)!.current).toBe(false);
    useSessions.getState().applyTold({ machine: OTHER_MACHINE, current: false, at: null, whole: true, sessions: [], gone: [] });
    expect([...useSessions.getState().told.keys()]).toEqual([third]);
  });
});

describe('a record kept after its tab closed', () => {
  it('goes on with what its machine tells, keeping what only it has', () => {
    list({ state: 'idle' });
    const kept = record(FAR, { updatedAt: ago(50), unread: false, person: facts({ addressed: word(30), words: [{ id: 'm1', at: ago(30) }] }) });
    useSessions.setState({ records: new Map([[FAR, kept]]) });
    tell(summaryOf({ ...kept, updatedAt: ago(5) }, digest(FAR, { lastTurnEndedAt: ago(5) })));
    expect(useSessions.getState().records.get(FAR)!.person!.words, 'of the same last word').toEqual([{ id: 'm1', at: ago(30) }]);
    tell({ person: facts({ addressed: { uuid: 'v' as never, at: ago(2) } }), reading: { unread: true, seenAt: ago(40) } }, {});
    expect(useSessions.getState().records.get(FAR)).toMatchObject({ unread: true, lastSeen: { at: ago(40) }, directory: kept.directory });
    expect(useSessions.getState().records.get(FAR)!.person!.words).toBeUndefined();
    expect(placed(FAR)).toMatchObject({ activeAt: NOW - 5 * MIN, placed: { place: 'attention', why: 'addressed' } });
  });
  it('lets the words go once some of them were read, and has its last line though its turn can’t be read here', () => {
    list({ state: 'idle' });
    const words = [{ id: 'm1', at: ago(30) }, { id: 'm2', at: ago(9) }];
    useSessions.setState({ records: new Map([[FAR, record(FAR, { person: facts({ addressed: word(9), words }), readAhead: ['m0'] as never })]]) });
    tell({ person: facts({ addressed: { ...word(9), at: ago(30) } }), turn: null, says: { activity: null, line: 'The last of it.' } }, {});
    expect(useSessions.getState().records.get(FAR)!.person!.words).toBeUndefined();
    expect(lastLineOf(useSessions.getState(), FAR)).toBe('The last of it.');
  });
  it('says no more what was told of it once its machine tells of it no more, but where its tab is open', () => {
    list({ state: 'idle' });
    useSessions.setState({ records: new Map([[FAR, record(FAR, { directory: '/srv/far' })]]) });
    const wants = () => tell({ person: facts({ addressed: word(2) }), held: { state: 'waiting', what: 'a secret' } as never, reading: { unread: true, seenAt: null } });
    wants();
    expect(placed(FAR).placed.place).toBe('attention');
    useSessions.getState().applyTold({ machine: OTHER_MACHINE, current: true, at: ago(0), sessions: [], gone: [FAR] });
    const kept = useSessions.getState().records.get(FAR)!;
    expect(kept).toMatchObject({ directory: '/srv/far', unread: false });
    expect([kept.person, kept.held]).toEqual([undefined, undefined]);
    expect(placed(FAR).placed.place).not.toBe('attention');
    wants();
    useSessions.setState({ liveWords: new Map([[FAR, 'resting']]) as never });
    useSessions.getState().applyTold({ machine: OTHER_MACHINE, current: true, at: ago(0), whole: true, sessions: [], gone: [] });
    expect(useSessions.getState().records.get(FAR)!.person).toBeDefined();
  });
  it('is not taken over by a word it had already, nor by another machine’s', () => {
    useSessions.setState({ records: new Map([[FAR, record(FAR, { person: facts() })]]) });
    const before = useSessions.getState().records;
    tell({ says: { activity: null, line: 'x' } });
    expect(useSessions.getState().records).toBe(before);
  });
});

it('forgets what was told of a session closed to this person', () => {
  list();
  tell({ says: { activity: null, line: 'secret' } });
  useSessions.getState().forgetSessions(OTHER_MACHINE, (id) => id === FAR);
  expect(useSessions.getState().told.size).toBe(0);
});
