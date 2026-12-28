// The Fleet part as a person uses it (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Fleet"): what is on it,
// that nothing that waits is off it, its keyboard, what a drop does, and that it holds still under them.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { PreloadBridge, ProjectRecord } from '@shared/ipc/schema';
import { FLEET_VIEW_DEFAULT } from '@shared/ipc/schema/layout';
import { addressOf, bareOf } from '@shared/machine/address';
import { digest, item, project, record, remoteRow } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { at, OTHER_MACHINE } from '../../../../../test/support/machine';
import { useInboxMessages } from '../../inbox/messages-store';
import { clearReplies } from '../../projects/reply';
import { clearUnread } from '../../projects/unread';
import { registerSessionActions } from '../../sessions/actions';
import { useAttention } from '../../stores/attention';
import { useLayout } from '../../stores/layout';
import { useSessions } from '../../stores/sessions';
import { resetShellStores } from '../../test-support/shell-stores';
import { selectFiling } from '../../triage/places';
import { SnoozeMenuHost } from '../../triage/SnoozeMenu';
import { useTriage } from '../../triage/store';
import { resetMoves } from '../acts/move';
import { useFleetLeft } from '../left';
import { useFleet } from '../store';
import { useFleetView } from '../view';
import { BlocksPart } from './BlocksPart';

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const pid = (name: string) => at(name as ProjectId);
const sid = (name: string) => at(name as AppSessionId);
const place = (name: string, over: Partial<ProjectRecord> = {}): ProjectRecord => project(pid(name), 0, { name, directory: `/Users/me/code/${name}`, ...over });
let fake: ReturnType<typeof fakeClient>;
let off: () => void;

interface Held { name: string; in?: string; ago?: number; over?: Partial<SessionRecord>; runs?: boolean; line?: string; lead?: string; channels?: string[] }
function hold(projects: ProjectRecord[], sessions: Held[]) {
  act(() => {
    useSessions.setState({
      loaded: true,
      projects: new Map(projects.map((p) => [p.id, p])),
      records: new Map(sessions.map(({ name, in: of = 'orchard', over }) => [sid(name), record(sid(name), { projectId: pid(of), title: { text: name, source: 'user' as const }, ...over })])),
      digests: new Map(sessions.map(({ name, ago: hours = 1, runs = true, line = null }) => [sid(name), digest(sid(name), { phase: runs ? 'working' : 'idle', lastTurnEndedAt: ago(hours), lastAssistantLine: line })])),
    });
    useFleet.setState({ known: true, sessions: new Map(sessions.map(({ name, lead, channels = [] }) => [sid(name), { session: sid(name), spawner: lead === undefined ? null : sid(lead), former: [], channels, joins: 'yes' as const, words: null }])) });
  });
}
const asks = (name: string, summary = 'Which one?') => act(() => useAttention.setState((s) => ({ bySession: new Map(s.bySession).set(sid(name), [{ ...item(sid(name), 'question', ago(1)), summary }]) })));
const put = (name: string, state: 'snoozed' | 'completed') =>
  act(() => useTriage.setState((s) => ({ entries: new Map(s.entries).set(sid(name), { state, until: null, at: ago(0), covers: { waits: [], addressedAt: null, errorAt: null }, revision: 1, undoable: true } as never) })));
const keyOf = (name: string) => selectFiling(useSessions.getState(), useTriage.getState().gone).index.keyOf(useSessions.getState().projects.get(pid(name))!);
const draw = async () => {
  const view = render(<><BlocksPart /><SnoozeMenuHost /></>);
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return view;
};
const block = (name: string) => screen.getByRole('region', { name });
const rows = (root: HTMLElement = document.body) => within(root).queryAllByRole('row').map((one) => one.getAttribute('aria-label')!.split(',')[0]);
const row = (name: string) => screen.getAllByRole('row').find((one) => one.getAttribute('aria-label')!.split(',')[0] === name)!;
const under = (list: string, of = 'orchard') => rows(screen.getByRole('grid', { name: `${list}, ${of}` }));
const status = () => screen.queryByRole('complementary', { name: 'Session status' });
const ORCHARD = [place('orchard')];

beforeEach(() => {
  resetShellStores();
  resetMoves();
  clearReplies();
  clearUnread();
  useFleet.setState(useFleet.getInitialState(), true);
  useFleetLeft.setState(useFleetLeft.getInitialState(), true);
  useInboxMessages.setState({ projects: null, sessions: new Map(), by: null, trouble: false });
  fake = fakeClient({ 'layout.get': { value: null }, 'layout.set': null });
  window.maws = fake.client as unknown as PreloadBridge;
  useFleetView.setState({ state: FLEET_VIEW_DEFAULT });
  off = registerSessionActions();
});
afterEach(() => {
  cleanup();
  off();
  delete (window as { maws?: PreloadBridge }).maws;
});

it('lists each project’s sessions by place, with what does not run, is put away or is quiet folded, and names a quiet project', async () => {
  const user = userEvent.setup();
  hold([place('orchard'), place('harbour')], [{ name: 'asks' }, { name: 'runs' }, { name: 'rests', runs: false }, { name: 'later' }, { name: 'still', ago: 24 * 5, runs: false }, { name: 'idle', in: 'harbour', runs: false }]);
  asks('asks');
  put('later', 'snoozed');
  await draw();
  expect(rows()).toEqual(['asks', 'runs']);
  await user.click(screen.getByRole('button', { name: 'Show 1 not running' }));
  await user.click(screen.getByRole('button', { name: /^Snoozed/ }));
  await user.click(screen.getByRole('button', { name: /^Quiet for 3 days/ }));
  expect(rows(block('orchard'))).toEqual(['asks', 'runs', 'rests', 'later', 'still']);
  await user.click(screen.getByRole('button', { name: 'harbour' }));
  expect(within(block('harbour')).getByRole('button', { name: 'Show 1 not running' })).toBeTruthy();
});

it('lists what waits wherever it is filed: under a removed project, and in a folder that is no project', async () => {
  hold([place('orchard'), place('old', { hidden: true })], [{ name: 'runs' }, { name: 'of-a-removed-one', in: 'old', runs: false }, { name: 'of-a-folder', runs: false, over: { projectId: null, directory: '/Users/me/north/loose' } }, { name: 'of-another', runs: false, over: { projectId: null, directory: '/Users/me/south/loose' } }]);
  asks('of-a-removed-one');
  asks('of-a-folder');
  asks('of-another');
  await draw();
  expect(rows()).toEqual(expect.arrayContaining(['of-a-removed-one', 'of-a-folder']));
  expect(rows(block('loose · north'))).toEqual(['of-a-folder']); // told from the other of its name
  (await lift(row('runs')))(block('old'));
  expect(fake.invoked('fleet.stand'), 'none is moved to a removed project').toEqual([]);
});

it('folds a team under its lead, stands a member that waits on its own besides, counts it once, and finds one inside', async () => {
  const user = userEvent.setup();
  hold(ORCHARD, [{ name: 'lead' }, { name: 'quiet-hand', lead: 'lead' }, { name: 'asking-hand', lead: 'lead' }]);
  act(() => useInboxMessages.setState({ sessions: new Map([[sid('lead'), 2], [sid('quiet-hand'), 3]]) }));
  asks('asking-hand');
  await draw();
  expect(rows()).toEqual(['asking-hand', 'lead']);
  expect(row('asking-hand').getAttribute('aria-label')).toContain('in lead');
  expect(row('lead').getAttribute('aria-label')).toContain('Team of 2, 2 unread messages, 3 from its team');
  expect(within(block('orchard')).getByText('1 needs you')).toBeTruthy();
  act(() => row('lead').focus());
  await user.keyboard('{ArrowRight}');
  expect(rows().sort()).toEqual(['asking-hand', 'asking-hand', 'lead', 'quiet-hand']);
  await user.keyboard('{ArrowLeft}');
  act(() => useFleetLeft.setState({ find: 'quiet' }));
  expect(rows()).toEqual(['quiet-hand']);
});

it('shows a pressed session’s status and marks nothing, goes on by the arrows, and opens it by Enter', async () => {
  const user = userEvent.setup();
  hold(ORCHARD, [{ name: 'first', line: 'All tests pass', over: { branch: 'faster-lists' } }, { name: 'second', ago: 2 }]);
  await draw();
  const [one, two] = rows() as [string, string];
  await user.click(row(one));
  expect(row(one).getAttribute('aria-selected')).toBe('true');
  expect(within(status()!).getByRole('heading', { name: one })).toBeTruthy();
  act(() => row(one).focus());
  await user.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(row(two));
  expect(within(status()!).getByRole('heading', { name: two })).toBeTruthy();
  expect(fake.calls.filter((call) => /session\.update|messages\.read|setVisible/.test(call))).toEqual([]);
  await user.keyboard('{Enter}');
  expect(useLayout.getState().main.panes[0]!.activeTabId).toContain(two);
});

it('gives the keyboard back to the row when its status is closed, and keeps a reply that was being written', async () => {
  const user = userEvent.setup();
  hold(ORCHARD, [{ name: 'first' }]);
  await draw();
  await user.click(row('first'));
  await user.type(screen.getByRole('textbox', { name: 'Reply to first' }), 'Use the second one');
  await user.keyboard('{Escape}');
  expect(status()).toBeNull();
  expect(document.activeElement).toBe(row('first'));
  await user.keyboard(' ');
  expect(screen.getByRole('textbox', { name: 'Reply to first' })).toHaveProperty('value', 'Use the second one');
});

it('hands the keyboard to the next row when the row it is on goes', async () => {
  hold(ORCHARD, [{ name: 'first' }, { name: 'second' }]);
  await draw();
  const [one, two] = rows() as [string, string];
  act(() => row(one).focus());
  await act(async () => useSessions.setState((s) => ({ records: new Map([...s.records].filter(([id]) => id !== sid(one))) })));
  expect(document.activeElement).toBe(row(two));
});

it('moves no row while the pointer is among them, says that one more waits, and lists it once they leave', async () => {
  hold(ORCHARD, [{ name: 'first' }, { name: 'second' }, { name: 'third' }]);
  asks('third');
  await draw();
  const column = document.querySelector('[data-fleet-column]')!;
  const before = under('Working');
  fireEvent.pointerEnter(column);
  asks(before[0]!);
  expect([under('Needs attention'), under('Working')]).toEqual([['third'], before]);
  expect(screen.getByRole('heading', { name: /^Needs attention ?2 ?1 new$/ })).toBeTruthy();
  fireEvent.pointerLeave(column);
  expect([under('Needs attention').sort(), under('Working')]).toEqual([['third', before[0]].sort(), before.slice(1)]);
});

const lift = async (from: HTMLElement) => {
  const data = new Map<string, string>();
  const dataTransfer = { types: [] as string[], effectAllowed: '', dropEffect: '', setData: (type: string, value: string) => void (data.set(type, value), dataTransfer.types.push(type)), getData: (type: string) => data.get(type) ?? '' };
  fireEvent.dragStart(from, { dataTransfer });
  await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
  return (to: Element) => {
    fireEvent.dragOver(to, { dataTransfer });
    fireEvent.drop(to, { dataTransfer });
  };
};

it('takes a row dropped on a place’s heading there, on a team into it, and elsewhere in a block out of it', async () => {
  hold([place('orchard'), place('harbour')], [{ name: 'lead' }, { name: 'hand', lead: 'lead' }, { name: 'open' }, { name: 'boat', in: 'harbour' }]);
  await draw();
  (await lift(row('open')))(screen.getAllByRole('button', { name: /^Completed/ }).find((button) => block('orchard').contains(button))!);
  await waitFor(() => expect(fake.invoked('triage.act')).toMatchObject([{ session: bareOf(sid('open')), state: 'completed' }]));
  const stands = () => fake.invoked('fleet.stand');
  (await lift(row('boat')))(row('lead'));
  expect(stands()).toEqual([{ session: bareOf(sid('boat')), stand: { lead: bareOf(sid('lead')), block: keyOf('orchard') } }]);
  fireEvent.click(within(row('lead')).getByRole('button', { name: 'Team of 1' }));
  (await lift(row('hand')))(within(block('orchard')).getByRole('heading', { name: /^Working/ }));
  expect(stands(), 'its own list’s heading is not the block').toHaveLength(1);
  (await lift(row('hand')))(block('orchard'));
  expect(stands()[1]).toEqual({ session: bareOf(sid('hand')), stand: { lead: null, block: keyOf('orchard') } });
  (await lift(row('hand')))(row('hand'));
  expect(stands(), 'let go where it was').toHaveLength(2);
});

it('puts a block dragged by its head where it is dropped, and folds it by a press', async () => {
  hold([place('orchard'), place('harbour')], [{ name: 'a' }, { name: 'b', in: 'harbour' }]);
  await draw();
  const order = () => screen.getAllByRole('region').map((each) => each.getAttribute('aria-label')).filter((name) => name === 'orchard' || name === 'harbour');
  const [first, second] = order() as [string, string];
  const head = (name: string) => block(name).querySelector<HTMLElement>('[data-block-head]')!;
  (await lift(head(first)))(document.querySelector('[data-fleet-column]')!); // no block's middle is under the pointer: at the end
  expect(order()).toEqual([second, first]);
  expect(fake.invoked('fleet.stand')).toEqual([]);
  fireEvent.click(head(first));
  expect(rows(block(first))).toEqual([]);
});

it('opens the snooze menu from a row’s context menu and gives the row the keyboard back', async () => {
  const user = userEvent.setup();
  hold(ORCHARD, [{ name: 'first' }]);
  await draw();
  fireEvent.contextMenu(row('first'));
  await user.click(await screen.findByRole('menuitem', { name: /^Snooze…/ }));
  expect(await screen.findByRole('dialog', { name: 'Snooze first' })).toBeTruthy();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(row('first')));
});

it('goes back to every project when the one it shows alone is taken out of MAWS', async () => {
  hold(ORCHARD, [{ name: 'first', runs: false }]);
  act(() => useFleetLeft.setState({ block: keyOf('orchard') }));
  await draw();
  expect(block('orchard')).toBeTruthy();
  act(() => useSessions.setState((s) => ({ projects: new Map([...s.projects].map(([id, p]) => [id, { ...p, hidden: true }])) })));
  await waitFor(() => expect(useFleetLeft.getState().block).toBeNull());
});

it('watches another Mac’s terminal session while its status is open, so it can be replied to there, and lets it go', async () => {
  const far = addressOf(OTHER_MACHINE, 'far' as AppSessionId);
  hold(ORCHARD, [{ name: 'runs' }]);
  act(() => useSessions.setState({ listed: new Map([[far, { ...remoteRow(OTHER_MACHINE, 'far', { state: 'busy', lane: 'A' }), appId: far, issued: ago(0), mine: true } as never]]) }));
  await draw();
  fireEvent.click(document.querySelector(`[data-fleet-session="${far}"]`)!);
  await waitFor(() => expect(fake.invoked('laneA.watch')).toHaveLength(1));
  await act(() => fake.reply('laneA.watch', { watch: 'w' }));
  fireEvent.click(within(status()!).getByRole('button', { name: /^Close/ }));
  await waitFor(() => expect(fake.invoked('laneA.unwatch')).toHaveLength(1));
});
