// The teams as every list has them (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Words" and "One rule still
// decides the place"), over the renderer's stores.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { PersonFacts } from '@shared/triage/facts';
import { digest, item, project, record } from '../../../../test/support/builders';
import { at } from '../../../../test/support/machine';
import { useFleet } from '../fleet-page/store';
import { useAttention } from '../stores/attention';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { countsOf, placements } from './groups';
import { placesStore, type GroupKey } from './places';
import { useTriage, type Kept } from './store';

const NOW = Date.parse('2026-12-27T12:00:00.000Z');
const iso = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
const id = (name: string) => at(name as AppSessionId);
const [ORCHARD, MILL] = [at('p-orchard' as ProjectId), at('p-mill' as ProjectId)];
const facts = (over: Partial<PersonFacts> = {}): PersonFacts => ({ v: 1, promptAt: iso(-60), presentAt: null, addressed: null, answered: null, error: null, unsure: null, script: false, ...over });
const wrote = facts({ addressed: { uuid: 'm' as never, at: iso(-5) } });

/** Sessions by name, each with who started it. */
function fleet(sessions: Record<string, { by?: string; former?: string[] } & Partial<SessionRecord>>): void {
  const names = Object.entries(sessions);
  useSessions.setState({
    projects: new Map([ORCHARD, MILL].map((key, n) => [key, project(key, n, { name: key, directory: `/code/${n}` })])),
    records: new Map(names.map(([name, { person = facts(), projectId = ORCHARD }]) => [id(name), record(id(name), { projectId, person, lastSeen: { at: iso(-60) } as never })])),
    digests: new Map(names.map(([name]) => [id(name), digest(id(name), { lastTurnEndedAt: iso(-30) })])),
  });
  useFleet.setState({
    known: true,
    sessions: new Map(names.map(([name, { by, former }]) => [id(name), { session: id(name), spawner: by === undefined ? null : id(by), former: (former ?? []).map(id), channels: [], joins: 'yes', words: null }])),
    heirs: new Map(names.flatMap(([name, { former }]) => (former ?? []).map((old) => [id(old), id(name)] as const))),
  });
}
const put = (name: string, state: Kept['state']) =>
  useTriage.setState((s) => ({ entries: new Map(s.entries).set(id(name), { state, until: null, at: iso(-1), covers: { waits: [], addressedAt: iso(-1), errorAt: null }, revision: 1, undoable: true }) }));
const of = (name: string) => placesStore.getState().of.get(id(name))!;
const leadOf = (name: string) => of(name).lead;
const place = (name: string) => of(name).placed.place;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  resetShellStores();
});
afterEach(() => vi.useRealTimers());

describe('teams', () => {
  it('keeps what a member says in Working under the top of its team, and lists on its own one that waits or answers the person', () => {
    fleet({ lead: {}, says: { by: 'lead', person: wrote }, asks: { by: 'says' }, answers: { by: 'lead', person: { ...wrote, answered: { uuid: 'a' as never, at: iso(-6) } } }, alone: { person: wrote }, other: { by: 'lead', projectId: MILL, person: wrote } });
    useAttention.setState({ bySession: new Map([[id('asks'), [item(id('asks'), 'question', iso(-4))]]]) });
    expect([leadOf('says'), leadOf('asks'), leadOf('answers'), leadOf('other')]).toEqual([id('lead'), id('lead'), id('lead'), null]);
    expect(['says', 'asks', 'answers', 'alone', 'other'].map(place)).toEqual(['working', 'attention', 'attention', 'attention', 'attention']);
    expect(countsOf(placements(placesStore.getState().of.values()))).toMatchObject({ attention: 4, working: 2 });
  });

  it('gives what a member said back to the person once its lead is put away, and lets the one under it lead its own', () => {
    fleet({ lead: {}, middle: { by: 'lead', person: wrote }, low: { by: 'middle', person: wrote } });
    expect([place('middle'), place('low')]).toEqual(['working', 'working']);
    put('lead', 'snoozed');
    expect([leadOf('middle'), place('middle'), leadOf('low'), place('low')]).toEqual([null, 'attention', id('middle'), 'working']);
    put('middle', 'completed');
    expect([leadOf('low'), place('low')]).toEqual([null, 'attention']);
  });

  it('makes no team of sessions that started each other, nor of any while lineage is not known', () => {
    fleet({ one: { by: 'two', person: wrote }, two: { by: 'one' }, under: { by: 'one', person: wrote } });
    expect([leadOf('one'), leadOf('two'), leadOf('under')]).toEqual([null, null, null]);
    expect([place('one'), place('under')]).toEqual(['attention', 'attention']);
  });

  it('has no team, by hand or by lineage, before a listing was read', () => {
    fleet({ lead: {}, moved: { person: wrote } });
    useFleet.setState({ known: false, sessions: new Map(), stands: new Map([[id('moved'), { lead: id('lead'), block: of('lead').group, revision: 1 }]]) });
    expect([leadOf('moved'), place('moved')]).toEqual([null, 'attention']);
    useFleet.setState({ known: true });
    expect([leadOf('moved'), place('moved')]).toEqual([id('lead'), 'working']);
  });

  it('holds what the person did by hand over who started it, through hand-offs of either', () => {
    const block = 'p-mill' as GroupKey;
    fleet({ lead: {}, other: { former: ['was'] }, moved: { by: 'lead', former: ['moved-before'], person: wrote }, out: { by: 'lead', person: wrote } });
    const [ORCHARD_BLOCK] = [of('lead').group];
    useFleet.setState({ stands: new Map([[id('moved-before'), { lead: id('was'), block, revision: 1 }], [id('out'), { lead: null, block: ORCHARD_BLOCK, revision: 1 }]]) });
    expect([leadOf('moved'), of('moved').group]).toEqual([id('other'), ORCHARD_BLOCK]);
    expect([leadOf('out'), place('out')]).toEqual([null, 'attention']);
  });

  it('puts a session on its own in another project’s block, where it leads those that stand there', () => {
    fleet({ lead: {}, moved: { by: 'lead' }, under: { by: 'moved' }, there: { projectId: MILL } });
    const mill = of('there').group;
    useFleet.setState({ stands: new Map([[id('moved'), { lead: null, block: mill, revision: 1 }], [id('there'), { lead: id('moved'), block: mill, revision: 1 }]]) });
    expect([of('moved').group, of('moved').home]).toEqual([mill, of('lead').group]);
    expect([leadOf('there'), leadOf('under')]).toEqual([id('moved'), null]);
  });
});
