// A session moved by hand and the channels that go with it, against a door that ends each line as the case says
// (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Acts"): what is sent, what is said of it, and what an Undo
// takes back.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { bareOf } from '@shared/machine/address';
import type { ChannelOutcome, FleetSession, Stand, StandEntry } from '@shared/teams/model';
import { digest, project, record } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { at } from '../../../../../test/support/machine';
import { useNotices } from '../../stores/notices';
import { useSessions } from '../../stores/sessions';
import { resetShellStores } from '../../test-support/shell-stores';
import { sayUndoable, undoLast } from '../../triage/acts';
import { TOLD } from '../../triage/copy';
import { placesStore } from '../../triage/places';
import { useFleet } from '../store';
import { moveTo, resetMoves, setChannel } from './move';

const id = (name: string) => at(name as AppSessionId);
const [LEAD, OLD, WORKER] = [id('lead'), id('old-lead'), id('river-audit')];
const ATLAS = at('atlas' as ProjectId);
interface Line { op: string; channel: string; key: string }
let ends: (line: Line) => ChannelOutcome;
let fates: (line: Line) => ChannelOutcome;
let revision: number;
let kept: StandEntry | null;
let fake: ReturnType<typeof fakeClient>;

const lines = () => fake.invoked('fleet.channel').map((input) => (input as { line: Line }).line);
const sent = () => lines().map(({ op, channel }) => `${op} ${channel}`);
const said = () => useNotices.getState().notices.find((notice) => notice.id === 'fleet-move')?.text ?? '';
const press = (label: string) => useNotices.getState().notices.find((notice) => notice.id === 'fleet-move')!.actions.find((action) => action.label === label)!.run();
const leadOf = () => placesStore.getState().of.get(WORKER)!.lead;
const settled = () => vi.waitFor(() => expect(said()).not.toContain('…'));

const session = (name: AppSessionId, channels: string[], more: Partial<FleetSession> = {}): [AppSessionId, FleetSession] => [name, { session: name, spawner: null, former: [], channels, joins: 'yes', words: null, ...more }];
const listed = (...of: [AppSessionId, FleetSession][]) => useFleet.setState({ known: true, sessions: new Map(of), channels: new Map([['c-atlas', 'atlas'], ['c-old', 'old'], ['c-own', 'own'], ['c-both', 'both']]) });

beforeEach(() => {
  resetShellStores();
  resetMoves();
  useFleet.setState(useFleet.getInitialState(), true);
  useNotices.setState({ notices: [] });
  [revision, kept] = [0, null];
  ends = () => ({ is: 'done', words: '' });
  fates = () => ({ is: 'passed', words: '' });
  fake = fakeClient({
    'fleet.channel': (input: unknown) => ends((input as { line: Line }).line),
    'fleet.fate': (input: unknown) => fates((input as { line: Line }).line),
    'fleet.stand': (input: unknown) => {
      const { session, stand, from } = input as { session: string; stand: Stand | null; from?: number };
      if (from !== undefined && from !== kept?.revision) return { entry: kept, changed: false };
      kept = { session, stand, revision: ++revision };
      return { entry: kept, changed: true };
    },
  });
  window.maws = fake.client as unknown as PreloadBridge;
  const now = new Date().toISOString();
  useSessions.setState({
    loaded: true,
    projects: new Map([[ATLAS, project(ATLAS, 0, { name: 'atlas', directory: '/Users/me/code/atlas' })]]),
    records: new Map([LEAD, OLD, WORKER].map((name) => [name, record(name, { projectId: ATLAS, title: { text: bareOf(name), source: 'user' }, engineSessionId: `engine-${bareOf(name)}` as never })])),
    digests: new Map([LEAD, OLD, WORKER].map((name) => [name, digest(name, { lastTurnEndedAt: now })])),
  });
});
afterEach(() => {
  vi.useRealTimers();
  delete (window as { maws?: PreloadBridge }).maws;
});
const block = () => placesStore.getState().of.get(WORKER)!.group;
const intoTeam = () => moveTo(WORKER, { lead: LEAD, block: block(), name: 'atlas' });

it('joins the team’s channels, leaves the old team’s, and an Undo takes back only what the move did', async () => {
  listed(session(LEAD, ['c-atlas', 'c-both']), session(OLD, ['c-old', 'c-both']), session(WORKER, ['c-old', 'c-both', 'c-own'], { spawner: OLD }));
  expect(leadOf()).toBe(OLD);
  await intoTeam();
  expect(leadOf()).toBe(LEAD);
  expect(sent()).toEqual(['join c-atlas', 'leave c-old']);
  expect(fake.invoked('fleet.channel')[0]).toMatchObject({ session: 'engine-river-audit' });
  press(TOLD.undo);
  await vi.waitFor(() => expect(sent()).toEqual(['join c-atlas', 'leave c-old', 'leave c-atlas', 'join c-old']));
  expect(new Set(lines().map(({ key }) => key)).size, 'a key of its own for each').toBe(4);
  expect(leadOf()).toBe(OLD);
});

it('says of a move what was refused beside what was done, and Undo sends nothing for what was not', async () => {
  listed(session(LEAD, ['c-atlas', 'c-both']), session(WORKER, []));
  ends = ({ channel }) => (channel === 'c-both' ? { is: 'refused', words: 'Only its lead may add members' } : { is: 'done', words: '' });
  await intoTeam();
  expect(said()).toContain('joined #atlas');
  expect(said()).toContain('did not join #both: Only its lead may add members.');
  press(TOLD.undo);
  await vi.waitFor(() => expect(sent()).toEqual(['join c-atlas', 'join c-both', 'leave c-atlas']));
});

it('sends the same line again after a lost answer, under the same key', async () => {
  listed(session(LEAD, ['c-atlas']), session(WORKER, []));
  ends = () => ({ is: 'unknown', words: 'No answer came.' });
  await intoTeam();
  expect(said()).toContain('is not known');
  ends = () => ({ is: 'done', words: '' });
  press('Try again');
  await vi.waitFor(() => expect(said()).toContain('joined #atlas'));
  const [first, again] = lines();
  expect(again).toEqual(first);
});

it('tells of one that was passed on and then refused, and changes no member for it', async () => {
  vi.useFakeTimers();
  listed(session(LEAD, ['c-atlas']), session(WORKER, []));
  ends = () => ({ is: 'passed', words: 'It asked the channel’s lead' });
  fates = () => ({ is: 'refused', words: 'The lead said no' });
  await intoTeam();
  expect(said()).toContain('has not joined #atlas yet');
  await vi.advanceTimersByTimeAsync(5_100);
  expect(useNotices.getState().notices.map(({ text }) => text)).toContainEqual(expect.stringContaining('did not join #atlas: The lead said no.'));
  expect(useFleet.getState().sessions.get(WORKER)!.channels).toEqual([]);
  expect(fake.invoked('fleet.fate')).toHaveLength(1);
});

it('has one request and one Undo for a change asked twice while sminos has it', async () => {
  vi.useFakeTimers();
  const before = vi.fn(async () => true);
  sayUndoable('An act before', { title: 'before', back: before });
  listed(session(WORKER, []));
  ends = () => ({ is: 'passed', words: 'It asked the channel’s lead' });
  await setChannel(WORKER, 'c-own', 'join');
  await setChannel(WORKER, 'c-own', 'join');
  expect(sent()).toEqual(['join c-own']);
  fates = ends = () => ({ is: 'done', words: '' });
  await vi.advanceTimersByTimeAsync(5_100);
  undoLast();
  await vi.waitFor(() => expect(sent()).toEqual(['join c-own', 'leave c-own']));
  undoLast();
  expect(before).toHaveBeenCalled();
});

it('goes back to what was done before once a line passed on is refused, and tells an Undo what was already so', async () => {
  vi.useFakeTimers();
  listed(session(WORKER, ['c-own']));
  await setChannel(WORKER, 'c-own', 'leave');
  const undoLeave = useNotices.getState().notices.find((notice) => notice.id === 'fleet-move')!.actions[0]!;
  ends = () => ({ is: 'passed', words: 'It asked the channel’s lead' });
  fates = () => ({ is: 'refused', words: 'The lead said no' });
  await setChannel(WORKER, 'c-own', 'join');
  await vi.advanceTimersByTimeAsync(5_100);
  ends = () => ({ is: 'done', words: '', already: true }); // sminos put it back meanwhile
  undoLeave.run();
  await vi.waitFor(() => expect(sent()).toEqual(['leave c-own', 'join c-own', 'join c-own']));
  await vi.waitFor(() => expect(said()).toContain('was already in #own'));
  expect(useNotices.getState().notices.find((notice) => notice.id === 'fleet-move')!.actions, 'nothing of it is this window’s to take back').toEqual([]);
});

it('moves another Mac’s session alone, and says why its channels stay', async () => {
  listed(session(LEAD, ['c-atlas']), session(WORKER, [], { joins: 'another-mac' }));
  await intoTeam();
  expect([leadOf(), sent()]).toEqual([LEAD, []]);
  expect(said()).toContain('another Mac');
});

it('refuses a team that works for the session', async () => {
  listed(session(WORKER, []), session(LEAD, [], { spawner: WORKER }));
  expect(await intoTeam()).toBe(false);
  expect(fake.invoked('fleet.stand')).toEqual([]);
});

it('changes nothing by an Undo after the session was moved again', async () => {
  listed(session(LEAD, ['c-atlas']), session(WORKER, []));
  await intoTeam();
  kept = { session: bareOf(WORKER), stand: { lead: null, block: 'elsewhere' }, revision: ++revision }; // another window's
  undoLast();
  await vi.waitFor(() => expect(fake.invoked('fleet.stand')).toHaveLength(2));
  await settled();
  expect(sent()).toEqual(['join c-atlas']);
});

it('leaves a channel from the menu, and takes that back', async () => {
  listed(session(WORKER, ['c-own']));
  await setChannel(WORKER, 'c-own', 'leave');
  expect(useFleet.getState().sessions.get(WORKER)!.channels).toEqual([]);
  press(TOLD.undo);
  await vi.waitFor(() => expect(sent()).toEqual(['leave c-own', 'join c-own']));
});
