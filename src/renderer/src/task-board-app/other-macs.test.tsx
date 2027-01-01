// The Tasks page and its row over the tasks of the person's other Macs (docs/doperpowers/plans/2026-12-22-hosted-store-
// h8-app.md, sections 3 to 5; Acceptance 6 to 8), as main tells a window of them: the window's store connected to a client
// the test answers, the page over it and this Mac's own board, and the row beside it. Every press's fate here is of the
// shapes the hub's contract admits (`isPressFate`); a press waiting, handed and
// applied from a real hub and door is test/endpoint/store-app.local.test.ts's.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isPressFate, type PressFate, type StoreRead } from 'org-protocol';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineState } from '@shared/ipc/schema/machines';
import { OrgStatusSchema, type OrgStatus } from '@shared/ipc/schema/org';
import type { BoardState } from '@shared/ipc/schema/task-board';
import type { MachineRef } from '@shared/machine/ref';
import type { CopiedPress } from '@shared/store-client/copy';
import type { StoreChange, StoreConnection, StoreHeld, StoreUntold, WindowMachine } from '@shared/store-client/window';
import type { BoardRead, BoardTask } from '@shared/task-board/model';
import { readStoreTask, taskRecord } from '@shared/task-store/records';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { addressOf } from '@shared/machine/address';
import type { AttentionId } from '@shared/graph/ids';
import { item } from '../../../../test/support/builders';
import { useAttention } from '../stores/attention';
import { WaitingCard } from '../request-card/WaitingCard';
import { registerTranscriptActions } from '../transcript/view/registry';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { FleetRow } from '../fleet-page/FleetRow';
import { connectInboxWaiting } from '../inbox/waiting';
import { openTaskBoard } from '../main/task-board';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useNotices } from '../stores/notices';
import { connectTaskBoard, resetTaskBoardStore, useTaskBoard } from '../stores/task-board';
import { BOARD_WORDS as W, type TaskBoardHost } from '../task-board';
import { pinTask } from '../task-board/test-support/pin';
import { daemonLink } from '../test-support/daemon-link';
import { resetShellStores } from '../test-support/shell-stores';
import { TASKS } from './copy';
import { appTaskBoardHost } from './host';
import { connectOtherMacs, otherMacs, useOtherMacs } from './other-macs';
import { otherMacHost } from './other-macs-host';
import { TaskBoardPage } from './TaskBoardPage';

const hosted = vi.hoisted(() => ({ host: null as TaskBoardHost | null }));
vi.mock('./host', async (importOriginal) => ({ ...(await importOriginal<typeof import('./host')>()), windowTaskBoardHost: () => hosted.host! }));

const MINI = 'mini-0000000000000b2';
const LOFT = 'loft-0000000000000c3';
const MIN = 60_000;
const NOW = Date.now();
const ago = (ms: number) => new Date(NOW - ms).toISOString();

const OWN = pinTask({ id: 't7', class: 'blocking', title: 'Try the new markers', updated: false, deferred: null });
const APPROVE = pinTask({ id: 't7', class: 'blocking', title: 'Approve version 2.4', revision: 2, updated: false, deferred: null, outcomes: [] });
const RENEW = pinTask({ id: 't5', class: 'needed', title: 'Renew the storage plan', updated: false, deferred: null });
const LATER = pinTask({ id: 't9', class: 'needed', title: 'Order a paper proof', updated: false, deferred: { seq: 7, at: ago(MIN), until: null, text: '', outcome: 't9.1' } });

let digests = 0;
const readOf = (task: BoardTask, set = 11): StoreRead => ({ ...taskRecord(task, readStoreTask(task, set)!, false, set), digest: String((digests += 1)).padStart(64, '0') });
const stubOf = (id: string, title: string, blocking: boolean): StoreRead =>
  ({ envelope: { v: 1, kind: 'task', id, whose: { of: 'machine' }, lapses: null, bytes: [], ...(blocking && { notice: { id: 'a'.repeat(32), line: title } }) }, body: { stub: 'too-large', title, state: 'open' }, digest: 'c'.repeat(64) }) as StoreRead;

type Kind = { unread?: { since: string | null }; on?: boolean; readOnly?: boolean; set?: number; loading?: boolean; presses?: CopiedPress[] };
const machineOf = (ref: string, name: string, kind: Kind | null, more: Partial<WindowMachine> = {}): WindowMachine =>
  ({
    ref, name, store: true, heard: ago(MIN), silent: false, indexed: true,
    kinds: kind === null ? [] : [{ kind: 'task', status: { on: kind.on ?? true, readOnly: kind.readOnly ?? false, set: kind.set ?? 11 }, listed: ago(5 * 60 * MIN), loading: kind.loading ?? false, presses: kind.presses ?? [], ...(kind.unread && { unread: kind.unread }) }],
    ...more,
  }) as WindowMachine;
const mini = (kind: Kind | null = {}, more: Partial<WindowMachine> = {}) => machineOf(MINI, 'mini', kind, more);
const heldOf = (machines: WindowMachine[], records: Record<string, StoreRead[]>, more: Partial<StoreHeld> = {}): StoreHeld => ({ n: 1, connection: { state: 'up' }, machines, records: Object.entries(records).map(([machine, held]) => ({ machine, kind: 'task', records: held })), untold: [], ...more });

const roster = (state: Partial<MachineState> = {}): MachineState[] => [
  { ref: TEST_MACHINE, name: 'macbook', local: true, state: 'up', since: ago(60 * MIN), generation: 0 },
  { ref: MINI as MachineRef, name: 'mini', local: false, state: 'up', since: ago(60 * MIN), generation: 1, ...state },
];

let fake: FakeClient;
let offs: Array<() => void>;
let hidden: boolean;
let first: boolean; // whether main hears this window's word of an act before any other's
let visibility: Array<() => void>;
const DOWN = (since: string | null, kinds?: string[], cause: 'unreachable' | 'clock' | 'refused' = 'unreachable'): StoreConnection => ({ state: 'down', cause, since, ...(kinds && { kinds }) });

beforeEach(() => {
  resetShellStores();
  resetTaskBoardStore();
  useNotices.setState({ notices: [] });
  first = true;
  fake = fakeClient({ 'org.store.told': () => first, 'org.store.cancel': undefined, 'org.store.again': undefined });
  hidden = false;
  visibility = [];
  hosted.host = appTaskBoardHost(fake.client);
  offs = [
    connectInboxWaiting(TEST_MACHINE),
    connectTaskBoard(fake.client, { visible: () => true, watchVisibility: () => () => {} }),
    connectOtherMacs(fake.client, { visible: () => !hidden, watchVisibility: (listener) => (visibility.push(listener), () => {}) }),
  ];
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1280, height: 800, top: 0, left: 0, right: 1280, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
});
afterEach(() => {
  cleanup();
  for (const off of offs) off();
  vi.restoreAllMocks();
});

function Page() {
  const destination = useLayout((s) => s.destination);
  return (
    <>
      <FleetRow />
      {destination?.kind === 'taskBoard' ? <TaskBoardPage task={destination.task} machine={destination.machine} /> : null}
    </>
  );
}
const answer = (name: Parameters<FakeClient['reply']>[0], value: unknown) => act(() => fake.reply(name, value));
const ON: BoardState = { on: true, seq: 3, counts: { open: 1, blocking: 1 }, why: null, wakesMaws: false };
const ownRead: BoardRead = { ok: true, board: { v: 1, seq: 3, tasks: [OWN], set: 11 }, defers: true };

/** The page open over this Mac's board and what main holds of the others. */
async function opened(held: StoreHeld, { machines = roster(), state = ON, at = null as { task: string; machine?: string } | null } = {}): Promise<void> {
  await answer('machines.list', daemonLink(true));
  await answer('taskBoard.state', state);
  act(() => useMachines.getState().applyRoster(machines));
  act(() => openTaskBoard(at?.task ?? null, at?.machine ?? null));
  render(<Page />);
  if (state.on) await answer('taskBoard.board', ownRead);
  await answer('org.store.read', held);
}
let n = 1;
const changed = (change: Omit<StoreChange, 'n'>) => act(async () => fake.event('org.store.changed', { n: (n += 1), ...change }));
beforeEach(() => void (n = 1));

const rows = () => [...document.querySelectorAll('[data-task-row]')].map((row) => `${row.getAttribute('data-task-machine') === MINI ? 'mini' : row.getAttribute('data-task-machine') === TEST_MACHINE ? 'macbook' : '-'}/${row.getAttribute('data-task-row')}`);
const row = (id: string, machine = MINI) => document.querySelector(`[data-task-row="${id}"][data-task-machine="${machine}"]`) as HTMLElement;
/** The Mac named beside the session a row stands under. */
const macOf = (of: HTMLElement) => of.closest('ul')!.parentElement!.querySelector('[data-task-mac]')?.textContent;
const standing = (of: HTMLElement) => of.querySelector('[data-task-status]')?.textContent;
const shownCount = () => [...document.querySelectorAll('[data-task-project] h2 > :last-child')].reduce((n, count) => n + Number(count.textContent), 0);
/** The menu of filters, opened. */
const views = () => {
  fireEvent.keyDown(document.querySelector('[data-task-views]')!, { key: 'Enter' });
  return screen.getByRole('menu');
};
const press = (name: string) => within(card()!).getByRole('button', { name }) as HTMLButtonElement;
const has = (name: string) => within(card()!).queryByRole('button', { name }) !== null;
const card = () => document.querySelector('[data-task-card]') as HTMLElement | null;
const field = () => within(card()!).getByRole('textbox') as HTMLTextAreaElement;
const counted = (n: string, why?: string) => waitFor(() => expect(document.querySelector('[data-fleet-waiting]')?.textContent, why).toBe(n));
const headLines = () => [...document.querySelectorAll('[data-task-hub], [data-task-part]')].map((line) => line.textContent);
const told = () => fake.invoked('org.store.told');
const toasts = () => useNotices.getState().notices.map((notice) => notice.text);
const chooseMini = (id = 't7') => act(() => openTaskBoard(id, MINI));

const KEY = '00000000-0000-4000-8000-0000000000aa';
const doneLine = { v: 1, key: KEY, act: 'done', task: 't7', revision: 2, text: 'Reads well.', wake: null } as const;
const PRESS = 'press-0000000000000001';
/** A registered device's status, as main sends one. */
const registered = (more: Partial<Extract<OrgStatus, { state: 'registered' }>> = {}): OrgStatus =>
  OrgStatusSchema.parse({ state: 'registered', org: 'org-1', hub: 'https://hub.example.test', member: { id: 'owner', email: 'owner@example.test' }, device: 'mac-1', session: 'signed-in', hubAccess: 'connected', head: null, problem: null, signer: null, pairing: null, enrolling: null, hubRowsLeft: [], delegations: { creating: false, rev: 0 }, ...more });
const pressAt = (standing: CopiedPress['standing'], lines: CopiedPress['lines'] = [doneLine]): CopiedPress => ({ key: PRESS, record: 't7', recorded: ago(MIN), lines, standing });
const receipt = (verdict: Record<string, unknown>): Extract<PressFate, { state: 'answered' }> => {
  const fate = { key: PRESS, state: 'answered' as const, at: ago(1_000), receipt: { v: 1, key: KEY, act: 'done', task: 't7', ...verdict }, verdicts: {} };
  expect(isPressFate(fate), 'a fate the hub’s contract admits').toBe(true);
  return fate;
};
const STALE = receipt({ verdict: 'stale', revision: 3, state: 'open' });
const UNREAD = receipt({ verdict: 'halfway' });
const CANCELLED = { state: 'answered' as const, key: PRESS, at: ago(1_000), end: 'cancelled' as const };
const APPLIED = receipt({ verdict: 'applied', revision: 2, state: 'done', outcome: 't7.1', told: 'now' });
const untoldOf = (more: Partial<StoreUntold> = {}): StoreUntold => ({ press: PRESS, machine: MINI, name: 'mini', kind: 'task', record: 't7', title: 'Approve version 2.4', lines: [doneLine], at: new Date().toISOString(), fate: STALE, ...more });
const both = (kind: Kind = {}, more: Partial<StoreHeld> = {}) => heldOf([mini(kind)], { [MINI]: [readOf(APPROVE), readOf(RENEW)] }, more);

describe('one list of every Mac’s tasks (section 3)', () => {
  it('draws the other Mac’s tasks beside this Mac’s, under their Mac’s name, counts both in the row, and keeps equal ids apart', async () => {
    await opened(both());
    expect(rows()).toEqual(expect.arrayContaining(['macbook/t7', 'mini/t7', 'mini/t5']));
    expect(macOf(row('t7'))).toBe('mini');
    expect(macOf(row('t7', TEST_MACHINE)), 'this Mac’s needs no name').toBeUndefined();
    await counted('3', 'this Mac’s one and the mini’s two');
    expect(shownCount(), 'what the columns say they hold').toBe(3);
    act(() => fireEvent.click(row('t7').querySelector('button')!));
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't7', machine: MINI });
    expect(card()!.textContent).toContain('Approve version 2.4');
    act(() => fireEvent.click(row('t7', TEST_MACHINE).querySelector('button')!));
    expect(useLayout.getState().destination, 'this Mac’s is addressed as ever, with no machine').toEqual({ kind: 'taskBoard', task: 't7' });
    expect(card()!.textContent).toContain('Try the new markers');
  });

  it('with one Mac chosen drops its name, and says a waiting press in full', async () => {
    await opened(both({ presses: [pressAt({ state: 'waiting' })] }));
    expect(standing(row('t7'))).toBe('Sent · waiting');
    fireEvent.keyDown(views().querySelector('[data-task-view="machine"]')!, { key: 'Enter' });
    act(() => fireEvent.click(screen.getByRole('menuitemradio', { name: 'mini' })));
    expect(rows()).toEqual(expect.arrayContaining(['mini/t7', 'mini/t5']));
    expect(rows()).not.toContain('macbook/t7');
    expect(document.querySelector('[data-task-columns] [data-task-mac]')).toBeNull();
    expect(standing(row('t7'))).toBe('Sent · waiting for mini');
  });

  it('7: says a Mac’s tasks are loading while its records are not all read, and leaves them out of the row’s count', async () => {
    await opened(both({ loading: true }));
    expect(headLines()).toEqual([W.loadingPart('mini')]);
    expect(rows()).toEqual(['macbook/t7']);
    await counted('1');
    await changed({ machines: [mini()] });
    expect(headLines()).toEqual([]);
    expect(rows()).toContain('mini/t7');
    await counted('3');
  });

  it('counts a stub with a notice where this Mac’s own board is off', async () => {
    await opened(heldOf([mini()], { [MINI]: [readOf(RENEW), stubOf('t8', 'A long one', true)] }), { state: { on: false } });
    await counted('2');
    expect(rows(), 'the one part’s rows, with no Mac to tell apart').toEqual(['mini/t8', 'mini/t5']);
    expect(document.querySelector('[data-task-columns] [data-task-mac]')).toBeNull();
    expect(screen.queryByText(TASKS.off)).toBeNull();
  });

  it('keeps a note typed on this Mac’s card, and the card itself, when another Mac’s part comes and goes', async () => {
    await opened(heldOf([], {}), { at: { task: 't7' } });
    act(() => void fireEvent.change(field(), { target: { value: 'half a thought' } }));
    const drawn = card();
    await changed({ machines: [mini()], records: [{ machine: MINI, kind: 'task', put: [readOf(APPROVE)], drop: [] }] });
    expect(rows()).toContain('mini/t7');
    expect(card()).toBe(drawn);
    expect(field().value).toBe('half a thought');
    await changed({ machines: [] });
    expect(field().value).toBe('half a thought');
    expect(useTaskBoard.getState().memory.tasks.t7!.note).toBe('half a thought');
  });

  it('opens the list at an address whose Mac has no part', async () => {
    await opened(heldOf([], {}), { at: { task: 't7', machine: MINI } });
    expect(card()).toBeNull();
    expect(rows()).toEqual(['-/t7']);
    expect(fake.invoked('taskBoard.task'), 'this Mac’s board is not asked for another’s task').toEqual([]);
  });
});

describe('8: with nothing of another Mac’s, the page and the row are as before', () => {
  it.each([
    ['signed out', heldOf([], {}, { connection: { state: 'off' } })],
    ['no other Mac', heldOf([], {})],
    ['another Mac that never sent tasks', heldOf([mini(null)], {})],
    ['the hub down, and no Mac that sends tasks', heldOf([], {}, { connection: DOWN(null) })],
  ])('%s', async (_what, held) => {
    await opened(held);
    expect(headLines()).toEqual([]);
    expect(rows()).toEqual(['-/t7']);
    expect(views().querySelector('[data-task-view="machine"]')).toBeNull();
    expect(document.querySelector('[data-task-columns] [data-task-mac]')).toBeNull();
    await counted('1');
  });
});

describe('6: how a press reads, and what it counts (section 4)', () => {
  it('Done in the chat presses only the other machine’s open task, once, on the revision shown', async () => {
    offs.push(registerTranscriptActions({ openTaskBoard: () => {} }));
    await opened(both());
    const app = addressOf(MINI as MachineRef, 'app-a' as AppSessionId);
    const waiting = { ...item(app, 'async_input', ago(MIN)), summary: APPROVE.title, sessionId: APPROVE.target.session as import('@shared/graph/ids').SessionId, id: addressOf(MINI as MachineRef, 'board:t7' as AttentionId) };
    act(() => useAttention.getState().applySnapshot([waiting], MINI as MachineRef));
    const shown = render(<WaitingCard appSessionId={app} />);
    fireEvent.click(shown.getByRole('button', { name: 'Done' }));
    expect(fake.invoked('org.store.press')).toMatchObject([{ machine: MINI, record: 't7', lines: [{ act: 'done', task: 't7', revision: 2 }] }]);
    expect(fake.invoked('taskBoard.act')).toEqual([]);
    await answer('org.store.press', { sent: 'recorded', press: PRESS });
    await changed({ machines: [mini({ presses: [pressAt({ state: 'waiting' })] })] });
    expect(shown.queryByRole('button', { name: 'Done' })).toBeNull();
  });

  it('only a copy from a machine that takes presses with files offers Attach; a picture joins the press by hash', async () => {
    const newer = readOf(APPROVE, 12);
    const older = { ...newer, body: { v: 1, task: APPROVE, wakesMaws: false } };
    await opened(heldOf([mini({ set: 12 })], { [MINI]: [older] }), { at: { task: 't7', machine: MINI } });
    expect(has('Attach')).toBe(false);
    await changed({ records: [{ machine: MINI, kind: 'task', put: [newer], drop: [] }] });
    expect(has('Attach')).toBe(true);
    const image = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    fireEvent.change(card()!.querySelector('input[type="file"]')!, { target: { files: [new File([image], 'proof.png', { type: 'image/png' })] } });
    await waitFor(() => expect(fake.invoked('org.store.upload')).toMatchObject([{ machine: MINI, content: image }]));
    fireEvent.click(press('Done'));
    expect(fake.invoked('org.store.press')).toEqual([]);
    const id = '4c4b6a3be1314ab86138bef4314dde022e600960d8689a2c8f8631802d20dab6';
    await answer('org.store.upload', { ok: true, sha256: id });
    await waitFor(() => expect(fake.invoked('org.store.press')).toMatchObject([{ machine: MINI, bytes: [id], lines: [{ task: 't7', revision: 2, act: 'done', files: [{ id, name: 'proof.png' }] }] }]));
  });

  it('Done is pressed through main, named by the task and its revision, and its card is put away; opened again, its note has left the field and it waits with Take back, out of the counts', async () => {
    await opened(both(), { at: { task: 't7', machine: MINI } });
    act(() => void fireEvent.change(field(), { target: { value: 'Reads well.' } }));
    act(() => fireEvent.click(press('Done')));
    const [sent] = fake.invoked('org.store.press') as { lines: Record<string, unknown>[] }[];
    expect(sent).toMatchObject({ machine: MINI, kind: 'task', record: 't7', bound: null, bytes: [], lines: [{ act: 'done', task: 't7', revision: 2, text: 'Reads well.' }] });
    await answer('org.store.press', { sent: 'recorded', press: PRESS });
    expect(card()).toBeNull();
    chooseMini();
    await changed({ machines: [mini({ presses: [pressAt({ state: 'waiting' })] })] });
    expect(field().value).toBe('');
    expect(card()!.querySelector('[data-task-press-standing]')!.textContent).toBe('Sent · waiting for mini');
    const acts = card()!.querySelector('[data-task-acts]')!;
    expect([...acts.querySelectorAll('[data-task-press], textarea')].map((part) => part.tagName), 'what was sent stands above the field').toEqual(['DIV', 'TEXTAREA']);
    expect(standing(row('t7'))).toBe('Sent · waiting');
    await counted('2');
    expect(shownCount()).toBe(2);
    act(() => fireEvent.click(press('Take back')));
    expect(fake.invoked('org.store.cancel')).toEqual([{ machine: MINI, press: PRESS }]);
  });

  it.each([
    ['handed to its Mac', { state: 'handed' } as const, 'Sent · mini has it'],
    ['applied, the copy not updated', APPLIED, 'Applied on mini · updating'],
  ])('%s: its words on the row and the card, and out of the counts', async (_what, standing, words) => {
    await opened(both({ presses: [pressAt(standing)] }), { at: { task: 't7', machine: MINI } });
    expect(card()!.querySelector('[data-task-press-standing]')!.textContent).toBe(words);
    expect(has('Take back')).toBe(false);
    expect(row('t7').getAttribute('data-task-waiting')).toBe('');
    await counted('2');
  });

  it('arrival not known: the sentence and Send again, in the counts', async () => {
    await opened(both({ presses: [pressAt({ state: 'unknown' })] }), { at: { task: 't7', machine: MINI } });
    expect(card()!.textContent).toContain('The connection dropped, so it is not known whether this was sent. Sending again is safe.');
    await counted('3');
    act(() => fireEvent.click(press(W.sendAgain)));
    expect(fake.invoked('org.store.again')).toEqual([{ press: PRESS }]);
  });

  it('refused on the card on screen: the reason, the note back in the field, in the counts, main told, and no notice', async () => {
    await opened(both({ presses: [pressAt({ state: 'waiting' })] }), { at: { task: 't7', machine: MINI } });
    await changed({ machines: [mini({ presses: [pressAt(STALE)] })], untold: [untoldOf()] });
    expect(card()!.querySelector('[data-task-press-note]')!.textContent).toContain('Not applied: the task changed before your Done arrived.');
    expect(field().value).toBe('Reads well.');
    expect(row('t7').querySelector('[data-task-status="flag"]')!.textContent).toBe('Not applied');
    await counted('3');
    expect(told()).toEqual([{ press: PRESS }]);
    expect(toasts()).toEqual([]);
  });

  it('offers Defer and Move to Open by the set the other Mac says: at 12 each names the deferral its card showed, at 11 neither is there', async () => {
    const at = (set: number) => heldOf([mini({ set })], { [MINI]: [readOf(APPROVE, set), readOf(LATER, set)] });
    await opened(at(12), { at: { task: 't7', machine: MINI } });
    fireEvent.keyDown(press('Defer'), { key: 'Enter' });
    act(() => fireEvent.click(screen.getByRole('menuitem', { name: /Tomorrow/ })));
    await answer('org.store.press', { sent: 'recorded', press: PRESS });
    chooseMini('t9');
    act(() => fireEvent.click(press('Move to Open')));
    const sent = (fake.invoked('org.store.press') as { record: string; lines: Record<string, unknown>[] }[]).map(({ record, lines }) => [record, lines[0]]);
    expect(sent).toMatchObject([['t7', { act: 'defer', revision: 2, deferral: null }], ['t9', { act: 'undefer', deferral: 't9.1' }]]);

    await answer('org.store.press', { sent: 'no', message: 'too many waiting' });
    await changed({ machines: [mini({ set: 11 })] });
    expect(has('Move to Open')).toBe(false);
    chooseMini();
    expect(has('Done') && has('Decline') && has('Comment')).toBe(true);
    expect(has('Defer')).toBe(false);
  });

  it.each([
    ['Defer', { v: 1, key: KEY, act: 'defer', task: 't7', revision: 2, text: '', until: '2099-12-07', wake: null, deferral: null }, 'the task or its deferral changed before your Defer arrived.'],
    ['Move to Open', { v: 1, key: KEY, act: 'undefer', task: 't7', deferral: 't7.1' }, 'the task’s deferral changed before your Move to Open arrived.'],
  ])('a %s over a deferral that changed: the notice says the deferral did, not the task', async (_act, line, why) => {
    await opened(both());
    await changed({ untold: [untoldOf({ lines: [line], fate: receipt({ act: line.act, verdict: 'stale', revision: 2, state: 'open' }) })] });
    expect(toasts()).toEqual([`Not applied on mini: “Approve version 2.4” · ${why}`]);
  });

  it('a Defer that never reached the hub gives its note and its day back', async () => {
    const line = { v: 1, key: KEY, act: 'defer', task: 't7', revision: 2, text: 'after the release', until: '2099-12-07', wake: null, deferral: null };
    await opened(both({ set: 12 }, { untold: [untoldOf({ lines: [line], fate: null })] }), { at: { task: 't7', machine: MINI } });
    expect(field().value).toBe('after the release');
    fireEvent.keyDown(press('Defer'), { key: 'Enter' });
    act(() => fireEvent.click(screen.getByRole('menuitem', { name: 'Pick a date…' })));
    expect((screen.getByLabelText('The day it comes back') as HTMLInputElement).value).toBe('2099-12-07');
  });

  it.each([['on its card', true], ['its card left meanwhile', false]])('a Defer main refuses at once, %s, keeps its note and gives its day back', async (_where, stays) => {
    await opened(heldOf([mini({ set: 12 })], { [MINI]: [readOf(APPROVE, 12), readOf(RENEW, 12)] }), { at: { task: 't7', machine: MINI } });
    act(() => void fireEvent.change(field(), { target: { value: 'after the release' } }));
    fireEvent.keyDown(press('Defer'), { key: 'Enter' });
    act(() => fireEvent.click(screen.getByRole('menuitem', { name: 'Pick a date…' })));
    const date = screen.getByLabelText('The day it comes back');
    act(() => void fireEvent.change(date, { target: { value: '2099-12-07' } }));
    act(() => fireEvent.click(within(date.closest<HTMLElement>('[role="menu"]')!).getByRole('button', { name: 'Defer' })));
    expect(fake.invoked('org.store.press')).toMatchObject([{ lines: [{ act: 'defer', until: '2099-12-07' }] }]);
    if (!stays) chooseMini('t5');
    await answer('org.store.press', { sent: 'no', message: 'too many waiting', press: PRESS });
    if (!stays) chooseMini();
    expect(field().value).toBe('after the release');
    fireEvent.keyDown(press('Defer'), { key: 'Enter' });
    act(() => fireEvent.click(screen.getByRole('menuitem', { name: 'Pick a date…' })));
    expect((screen.getByLabelText('The day it comes back') as HTMLInputElement).value).toBe('2099-12-07');
  });

  it('an act main refuses at once keeps the note, says main’s words, and is told where it names a press', async () => {
    await opened(both(), { at: { task: 't7', machine: MINI } });
    act(() => void fireEvent.change(field(), { target: { value: 'Reads well.' } }));
    act(() => fireEvent.click(press('Done')));
    await answer('org.store.press', { sent: 'no', message: 'Not connected to the hub: nothing was sent.' });
    expect(card()!.textContent).toContain('Not connected to the hub: nothing was sent.');
    expect(card()!.textContent).not.toContain('Not sent: Not connected');
    expect(field().value).toBe('Reads well.');
    expect(told(), 'nothing was kept of it').toEqual([]);
    act(() => fireEvent.click(press('Done')));
    await answer('org.store.press', { sent: 'no', message: 'too many waiting', press: PRESS });
    expect(card()!.textContent).toContain('Not sent: too many waiting');
    expect(told()).toEqual([{ press: PRESS }]);
    await counted('3');
  });

  it('one refused at once after its card was left is not told by the window, and the notice main’s word brings gives no second note', async () => {
    await opened(both(), { at: { task: 't7', machine: MINI } });
    act(() => void fireEvent.change(field(), { target: { value: 'Reads well.' } }));
    act(() => fireEvent.click(press('Done')));
    act(() => openTaskBoard('t5', MINI));
    await answer('org.store.press', { sent: 'no', message: 'too many waiting', press: PRESS });
    expect(told()).toEqual([]);
    await changed({ untold: [untoldOf({ fate: null })] });
    expect(toasts()).toEqual(['Not applied on mini: “Approve version 2.4” · it never reached mini.']);
    expect(told()).toEqual([{ press: PRESS }]);
    chooseMini();
    expect(card()!.textContent).toContain('Not sent: too many waiting');
    expect(card()!.querySelector('[data-task-press-note]')).toBeNull();
    expect(field().value).toBe('Reads well.');
  });
});

describe('a refusal is told once (section 4)', () => {
  it('as a notice with Open where its card is not on screen, which stays; Open shows the reason and the note', async () => {
    await opened(both({ presses: [pressAt(STALE)] }));
    await changed({ untold: [untoldOf()] });
    expect(toasts()).toEqual(['Not applied on mini: “Approve version 2.4” changed before your Done arrived.']);
    const [notice] = useNotices.getState().notices;
    expect(notice).toMatchObject({ dismissible: true, durationMs: Infinity });
    expect(told()).toEqual([{ press: PRESS }]);
    await changed({ untold: [] });
    await changed({ untold: [untoldOf()] }); // said again before main heard: not told twice
    expect(toasts()).toHaveLength(1);
    act(() => notice!.actions[0]!.run());
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't7', machine: MINI });
    expect(card()!.querySelector('[data-task-press-note]')).not.toBeNull();
    expect(field().value).toBe('Reads well.');
  });

  it('of an act that came second, by the notice alone, which goes once its card is on screen: the card says it, and the list’s head never does', async () => {
    const closed = receipt({ act: 'done', verdict: 'closed', revision: 2, state: 'done' });
    const seconds = () => [...document.querySelectorAll('[data-task-second]')].map((note) => note.textContent);
    await opened(both({ presses: [pressAt(closed)] }));
    await changed({ untold: [untoldOf({ fate: closed })] });
    expect(toasts()).toEqual(['Not applied on mini: “Approve version 2.4” was already answered there.']);
    expect(seconds()).toEqual([]);
    chooseMini();
    expect(toasts()).toEqual([]);
    expect(card()!.querySelector('[data-task-press-note]')!.textContent).toContain('Not applied: already answered at mini');
    expect(seconds()).toEqual([]);
  });

  it('told by a notice over Settings, which goes as that closes over the card', async () => {
    await opened(both({ presses: [pressAt({ state: 'waiting' })] }), { at: { task: 't7', machine: MINI } });
    act(() => useLayout.getState().openSettings());
    await changed({ machines: [mini({ presses: [pressAt(STALE)] })], untold: [untoldOf()] });
    expect(toasts()).toHaveLength(1);
    act(() => useLayout.getState().closeSettings());
    expect(toasts()).toEqual([]);
    expect(card()!.querySelector('[data-task-press-note]')!.textContent).toContain('Not applied:');
  });

  it('this Mac’s own act that came second is still said at the list’s head, naming this Mac beside others', async () => {
    await opened(both());
    act(() => useTaskBoard.setState(({ memory }) => ({ memory: { ...memory, second: [{ task: 't7', state: 'done' }] } })));
    expect([...document.querySelectorAll('[data-task-second]')].map((note) => note.textContent)).toEqual(['t7 was already completed on macbook']);
  });

  it.each<[string, () => void]>([
    ['a session’s space', () => useLayout.getState().goTo('s-elsewhere' as AppSessionId)],
    ['the home space', () => useLayout.getState().goTo(null)],
    ['another page', () => useLayout.getState().openDestination({ kind: 'library' })],
    ['the Tasks page at a task of this Mac', () => openTaskBoard('t7')],
    ['the card itself under Settings', () => useLayout.getState().openSettings()],
  ])('from %s: a notice, whose Open shows the card; the sidebar’s row goes to the list from there too', async (_from, go) => {
    await opened(both({ presses: [pressAt({ state: 'waiting' })] }), { at: { task: 't7', machine: MINI } });
    act(go);
    await changed({ machines: [mini({ presses: [pressAt(STALE)] })], untold: [untoldOf()] });
    expect(toasts()).toHaveLength(1);
    expect(told()).toEqual([{ press: PRESS }]);
    act(() => useNotices.getState().notices[0]!.actions[0]!.run());
    expect(useLayout.getState()).toMatchObject({ destination: { kind: 'taskBoard', task: 't7', machine: MINI }, settings: null });
    expect(card()!.querySelector('[data-task-press-note]')!.textContent).toContain('Not applied:');
    act(go);
    act(() => fireEvent.click(document.querySelector('[data-fleet-row]')!));
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: null });
    expect(rows()).toContain('mini/t7');
  });

  it('after a restart: says which act of when, and gives the note back though the hub let go of its lines', async () => {
    await opened(both({ presses: [pressAt(STALE, null)] }, { untold: [untoldOf({ at: ago(26 * 60 * MIN) })] }));
    const [text] = toasts();
    expect(text).toMatch(/^Your Done from (yesterday|\w{3} \d+(?:, \d{4})?) was not applied on mini: “Approve version 2\.4” changed before it arrived\.$/);
    chooseMini();
    expect(card()!.querySelector('[data-task-press-note]')!.textContent).toContain('Not applied:');
    expect(field().value).toBe('Reads well.');
  });

  it('one the hub never had is told as not applied, its note on the card', async () => {
    await opened(both({}, { untold: [untoldOf({ fate: null })] }));
    expect(toasts()).toEqual(['Not applied on mini: “Approve version 2.4” · it never reached mini.']);
    chooseMini();
    expect(card()!.querySelector('[data-task-press-note]')!.textContent).toContain('Not applied: it never reached mini.');
    expect(field().value).toBe('Reads well.');
    expect(row('t7').querySelector('[data-task-status="flag"]')!.textContent).toBe('Not applied');
  });

  it('one told in an earlier run is not drawn again', async () => {
    await opened(both({ presses: [pressAt(STALE, null)] }), { at: { task: 't7', machine: MINI } });
    expect(card()!.querySelector('[data-task-press-note]')).toBeNull();
    expect(row('t7').querySelector('[data-task-status="flag"]')).toBeNull();
    expect(toasts()).toEqual([]);
  });

  it('a hidden window tells nothing until it is seen; a refused `seen` is never told', async () => {
    hidden = true;
    await opened(both({ presses: [pressAt(STALE)] }, { untold: [untoldOf(), untoldOf({ press: 'press-0000000000000002', lines: [{ v: 1, key: KEY, act: 'seen', task: 't7', seq: 3 }], fate: null })] }));
    expect(toasts()).toEqual([]);
    expect(told()).toEqual([]);
    hidden = false;
    await act(async () => visibility.forEach((listener) => listener()));
    expect(toasts()).toHaveLength(1);
    expect(told()).toHaveLength(2);
  });

  it('while notices are held tells only what its own card shows, and the rest once the hold ends', async () => {
    await opened(both({ presses: [pressAt(STALE)] }));
    let release = () => {};
    act(() => void (release = useNotices.getState().holdToasts()));
    await changed({ untold: [untoldOf(), untoldOf({ press: 'press-0000000000000002', record: 't5', title: 'Renew the storage plan', lines: [{ ...doneLine, task: 't5' }], fate: receipt({ task: 't5', verdict: 'stale', revision: 3, state: 'open' }) })] });
    expect(toasts()).toEqual([]);
    expect(told(), 'nobody has been shown either').toEqual([]);
    chooseMini();
    expect(card()!.querySelector('[data-task-press-note]')!.textContent).toContain('Not applied:');
    expect(told()).toEqual([{ press: PRESS }]);
    act(() => release());
    expect(toasts()).toEqual(['Not applied on mini: “Renew the storage plan” changed before your Done arrived.']);
    expect(told()).toHaveLength(2);
  });

  it.each([
    ['refused', STALE, 'Not applied:'],
    ['answered in words not read', UNREAD, 'mini answered, and this version cannot read the answer.'],
  ])('one %s stays on the card that shows it, its note not given back twice, when main then gives it to no window', async (_what, standing, words) => {
    await opened(both({ presses: [pressAt({ state: 'waiting' })] }), { at: { task: 't7', machine: MINI } });
    await changed({ machines: [mini({ presses: [pressAt(standing)] })], untold: [untoldOf({ fate: standing })] });
    expect(field().value).toBe('Reads well.');
    expect(told()).toEqual([{ press: PRESS }]);
    act(() => void fireEvent.change(field(), { target: { value: '' } }));
    await changed({ machines: [mini()], untold: [] });
    expect(card()!.querySelector('[data-task-press-note]')!.textContent).toContain(words);
    expect(field().value).toBe('');
  });

  it('one answered in words not read is told after a reload too: its words, the note back, and still in the counts', async () => {
    await opened(both({ presses: [pressAt(UNREAD)] }, { untold: [untoldOf({ fate: UNREAD, at: ago(26 * 60 * MIN) })] }));
    expect(toasts()[0]).toMatch(/^mini answered your Done from (yesterday|\w{3} \d+(?:, \d{4})?) on “Approve version 2\.4”, and this version cannot read the answer\.$/);
    expect(told()).toEqual([{ press: PRESS }]);
    chooseMini();
    expect(card()!.querySelector('[data-task-press-note]')!.textContent).toContain('mini answered, and this version cannot read the answer.');
    expect(field().value).toBe('Reads well.');
    await counted('3');
  });

  it('an act told by another window before this one opened leaves nothing here, whatever its receipt reads as', async () => {
    await opened(both({ presses: [pressAt(CANCELLED, null), { ...pressAt(STALE, null), key: 'press-0000000000000002' }] }), { at: { task: 't7', machine: MINI } });
    expect(card()!.querySelector('[data-task-press-note]')).toBeNull();
    expect(row('t7').querySelector('[data-task-status="flag"]')).toBeNull();
    expect(field().value).toBe('');
    expect(toasts()).toEqual([]);
  });

  it('only the hub’s sign-in ended: what is told and typed stays', async () => {
    await opened(both({ presses: [pressAt(STALE)] }, { untold: [untoldOf()] }));
    chooseMini('t5');
    act(() => void fireEvent.change(field(), { target: { value: 'soon' } }));
    await act(async () => fake.event('org.changed', registered({ hubAccess: 'expired' })));
    expect(toasts()).toHaveLength(1);
    expect(field().value).toBe('soon');
    chooseMini();
    expect(field().value).toBe('Reads well.');
  });

  it.each<[string, OrgStatus]>([
    ['a sign-out', registered({ session: 'signed-out' })],
    ['a removal', registered({ session: 'removed' })],
    ['a device the hub no longer admits', registered({ hubAccess: 'denied' })],
    ['a session given up while it was made', { state: 'none' } as OrgStatus],
  ])('%s leaves nothing of another Mac’s: no part, no notice, no note, nor at the next sign-in', async (_what, status) => {
    await opened(both({ presses: [pressAt(STALE)] }, { untold: [untoldOf()] }));
    chooseMini();
    expect(useTaskBoard.getState().memory.tasks[`${MINI}/t7`]).toBeDefined();
    await act(async () => fake.event('org.changed', status));
    await changed({ connection: { state: 'off' }, machines: [], untold: [] });
    expect(toasts()).toEqual([]);
    expect(card()).toBeNull();
    expect(useOtherMacs.getState()).toMatchObject({ macs: [], counts: null });
    expect(Object.keys(useTaskBoard.getState().memory.tasks).filter((key) => key.includes('/'))).toEqual([]);
    await act(async () => fake.event('org.changed', registered({ member: { id: 'another', email: 'another@example.test' } })));
    await changed({ connection: { state: 'up' }, machines: [mini({ presses: [pressAt(STALE, null)] })], records: [{ machine: MINI, kind: 'task', put: [readOf(APPROVE)], drop: [] }] });
    chooseMini();
    expect(card()!.querySelector('[data-task-press-note]')).toBeNull();
    expect(field().value).toBe('');
  });
});

describe('an act taken back (section 4)', () => {
  const back = (more: Partial<StoreUntold> = {}) => untoldOf({ fate: CANCELLED, ...more });

  it('gives its note back into its field, raises no notice, and only then tells main', async () => {
    await opened(both({ presses: [pressAt({ state: 'waiting' })] }), { at: { task: 't7', machine: MINI } });
    act(() => fireEvent.click(press('Take back')));
    expect(field().value).toBe('');
    await changed({ machines: [mini({ presses: [pressAt(CANCELLED)] })], untold: [back()] });
    expect(field().value).toBe('Reads well.');
    expect(told()).toEqual([{ press: PRESS }]);
    expect(card()!.querySelector('[data-task-press-note]')).toBeNull();
    await counted('3');
    act(() => void fireEvent.change(field(), { target: { value: '' } }));
    await changed({ machines: [mini()], untold: [] });
    expect(field().value, 'once').toBe('');
    expect(toasts()).toEqual([]);
  });

  it('and answered after a reload: the note is there though the window never pressed Take back, nor had the page open', async () => {
    await opened(both({ presses: [pressAt({ state: 'waiting' })] }));
    act(() => useLayout.getState().goTo(null));
    await changed({ machines: [mini({ presses: [pressAt(CANCELLED)] })], untold: [back()] });
    expect(told()).toEqual([{ press: PRESS }]);
    await changed({ machines: [mini()], untold: [] });
    chooseMini();
    expect(field().value).toBe('Reads well.');
    expect(card()!.querySelector('[data-task-press-note]')).toBeNull();
    expect(toasts()).toEqual([]);
  });

  it('with two windows open is given back in one: this one, heard second, lets it go again, but nothing typed since', async () => {
    first = false;
    await opened(both({ presses: [pressAt({ state: 'waiting' })] }), { at: { task: 't7', machine: MINI } });
    await changed({ machines: [mini({ presses: [pressAt(CANCELLED)] })], untold: [back()] });
    expect(told()).toEqual([{ press: PRESS }]);
    expect(field().value).toBe('');
    await changed({ machines: [mini()], untold: [] });
    expect(field().value).toBe('');
    expect(card()!.querySelector('[data-task-press-note]')).toBeNull();
    act(() => void fireEvent.change(field(), { target: { value: 'typed since' } }));
    await changed({ untold: [back({ press: 'press-0000000000000002' })] });
    expect(field().value).toBe('typed since');
  });

  it('into a field that holds something else is not put: its card says what was sent, and until that card is open main keeps it', async () => {
    await opened(both({ presses: [pressAt({ state: 'waiting' })] }), { at: { task: 't7', machine: MINI } });
    act(() => void fireEvent.change(field(), { target: { value: 'typed since' } }));
    act(() => openTaskBoard(null));
    await changed({ machines: [mini({ presses: [pressAt(CANCELLED)] })], untold: [back()] });
    expect(told()).toEqual([]);
    chooseMini();
    expect(told()).toEqual([{ press: PRESS }]);
    expect(field().value).toBe('typed since');
    expect(card()!.querySelector('[data-task-press-note]')!.textContent).toContain('Reads well.');
    expect(toasts()).toEqual([]);
  });

  it('before the call that pressed it has ended goes back once that call has taken the note out of the field', async () => {
    await opened(both(), { at: { task: 't7', machine: MINI } });
    act(() => void fireEvent.change(field(), { target: { value: 'Reads well.' } }));
    act(() => fireEvent.click(press('Done')));
    const [{ lines }] = fake.invoked('org.store.press') as [{ lines: [Record<string, unknown> & { key: string }] }];
    await changed({ machines: [mini({ presses: [pressAt(CANCELLED, lines)] })], untold: [back({ lines })] });
    expect(told()).toEqual([]);
    await answer('org.store.press', { sent: 'recorded', press: PRESS });
    expect(told()).toEqual([{ press: PRESS }]);
    chooseMini();
    expect(field().value).toBe('Reads well.');
  });
});

describe('a sign-out while a press is on its way', () => {
  it('a picture picked before sign-out cannot be uploaded for a new member of the same machine', async () => {
    const record = readOf(APPROVE, 12);
    await opened(heldOf([mini({ set: 12 })], { [MINI]: [record] }));
    const admitted = otherMacHost(MINI, fake.client).admit!();
    expect(admitted()).toBe(true);
    await act(async () => fake.event('org.changed', registered({ session: 'signed-out' })));
    await changed({ connection: { state: 'off' }, machines: [], untold: [] });
    await act(async () => fake.event('org.changed', registered({ member: { id: 'another', email: 'another@example.test' } })));
    await changed({ connection: { state: 'up' }, machines: [mini({ set: 12 })], records: [{ machine: MINI, kind: 'task', put: [record], drop: [] }] });
    expect(otherMacHost(MINI, fake.client).takesFiles).toBe(true);
    expect(admitted()).toBe(false);
  });

  it.each([
    ['taken', { sent: 'recorded', press: PRESS }],
    ['refused', { sent: 'no', message: 'too many waiting', press: PRESS }],
  ])('%s: its answer writes nothing into the emptied window', async (_what, sent) => {
    await opened(both(), { at: { task: 't7', machine: MINI } });
    act(() => void fireEvent.change(field(), { target: { value: 'Reads well.' } }));
    act(() => fireEvent.click(press('Done')));
    await act(async () => fake.event('org.changed', registered({ session: 'signed-out' })));
    await answer('org.store.press', sent);
    expect(Object.keys(useTaskBoard.getState().memory.tasks).filter((key) => key.includes('/'))).toEqual([]);
  });
});

describe('asleep, hub down, old (section 5)', () => {
  it('a Mac whose link dropped: offline since then, on the list and the card; acts work', async () => {
    await opened(both(), { machines: roster({ state: 'down', since: ago(2 * 60 * MIN) }), at: { task: 't7', machine: MINI } });
    expect(headLines()).toEqual(['mini doesn’t answer · its tasks as of 2h ago']);
    expect(card()!.querySelector('[data-task-behind]')!.textContent).toBe('mini doesn’t answer · as of 2h ago');
    expect(press('Done').disabled).toBe(false);
    await counted('3', 'its tasks count while it is asleep');
  });

  it('a link lost for less than a minute is not offline; nor is a Mac awake with nothing to say for hours', async () => {
    await opened(heldOf([mini({}, { heard: ago(9 * 60 * MIN) })], { [MINI]: [readOf(APPROVE)] }), { machines: roster({ state: 'down', since: new Date(Date.now() - 20_000).toISOString() }) });
    expect(headLines()).toEqual([]);
    act(() => useMachines.getState().applyRoster(roster()));
    expect(headLines()).toEqual([]);
  });

  it('a Mac awake whose tasks can’t be read there: said with the copy’s age on the list and the card, no word of a running session, an act waits with Take back; gone once they can', async () => {
    const unread = { unread: { since: ago(5 * MIN) } };
    await opened(both(unread), { at: { task: 't7', machine: MINI } });
    const words = 'mini’s tasks can’t be read just now · as of 5m ago';
    expect(headLines()).toEqual([words]);
    expect(card()!.querySelector('[data-task-behind]')!.textContent).toBe(words);
    expect(card()!.textContent).not.toContain('is running');
    expect(press('Done').disabled).toBe(false);
    await changed({ machines: [mini({ ...unread, presses: [pressAt({ state: 'waiting' })] })] });
    expect(card()!.textContent).toContain('waiting for mini');
    expect(press('Take back').disabled).toBe(false);
    await changed({ machines: [mini()] });
    expect(headLines()).toEqual([]);
    expect(card()!.querySelector('[data-task-behind]')).toBeNull();
  });

  it('a Mac that went offline while its tasks could not be read: offline, its tasks as of before that', async () => {
    await opened(both({ unread: { since: ago(3 * 60 * MIN) } }), { machines: roster({ state: 'down', since: ago(2 * 60 * MIN) }) });
    expect(headLines()).toEqual(['mini doesn’t answer · its tasks as of 3h ago']);
  });

  it('a Mac no link of this run has reached is offline since it last called the hub', async () => {
    await opened(heldOf([mini({}, { heard: ago(3 * 24 * 60 * MIN) })], { [MINI]: [readOf(APPROVE)] }), { machines: roster({ state: 'down', since: ago(1_000), generation: 0 }) });
    expect(headLines()).toEqual(['mini doesn’t answer · its tasks as of 3d ago']);
  });

  it('the hub down: one line, other Macs’ acts drawn and disabled with why, the note kept, this Mac’s as ever', async () => {
    await opened(both({ presses: [pressAt({ state: 'waiting' })] }), { machines: roster({ state: 'down', since: ago(2 * 60 * MIN) }), at: { task: 't5', machine: MINI } });
    act(() => void fireEvent.change(field(), { target: { value: 'soon' } }));
    await changed({ connection: DOWN(ago(MIN)) });
    expect(headLines()).toHaveLength(1);
    expect(headLines()[0]).toMatch(/^The hub can’t be reached · other Macs’ tasks as of /);
    expect(card()!.querySelector('[data-task-behind]')!.textContent).toMatch(/^The hub can’t be reached · as of /);
    for (const name of ['Done', 'Decline', 'Comment']) expect(press(name).disabled, name).toBe(true);
    expect(card()!.querySelector('[data-task-paused]')!.textContent).toBe('Nothing can be sent until the hub is back.');
    expect(field().value).toBe('soon');
    expect(field().disabled).toBe(false);
    await counted('2', 'the copy still counts, less what waits');
    chooseMini();
    expect(press('Take back').disabled).toBe(true);
    act(() => openTaskBoard('t7'));
    expect(press('Done').disabled).toBe(false);
    expect(card()!.querySelector('[data-task-paused]')).toBeNull();
    expect(fake.invoked('org.store.press')).toEqual([]);
    chooseMini('t5');
    await changed({ connection: { state: 'up' } });
    expect(press('Done').disabled).toBe(false);
  });

  it.each([
    ['clock', 'This Mac’s clock is off, so the hub takes nothing from it'],
    ['refused', 'The hub doesn’t accept this Mac’s sign-in'],
  ] as const)('says why the hub cannot be used: %s', async (cause, words) => {
    await opened(both({}, { connection: DOWN(ago(MIN), ['task'], cause) }));
    expect(headLines()[0]!.startsWith(`${words} · other Macs’ tasks as of `)).toBe(true);
  });

  it('the hub down at the app’s start, where another Mac sends its tasks: this Mac’s, and that the others are not shown', async () => {
    await opened(heldOf([], {}, { connection: DOWN(null, ['task']) }), { at: { task: 't7' } });
    expect(headLines()).toEqual(['The hub can’t be reached, so tasks on your other Macs aren’t shown.']);
    expect(rows()).toEqual([`macbook/t7`]);
    expect(views().querySelector('[data-task-view="machine"]')).toBeNull();
    expect(press('Done').disabled).toBe(false);
  });

  it('a Mac not heard from for thirty days, and one whose tasks were switched off, say so and count nothing', async () => {
    await opened(heldOf([mini({}, { silent: true }), machineOf(LOFT, 'loft', { on: false })], {}), { machines: roster({ state: 'down', since: ago(60 * MIN) }) });
    expect(headLines()).toEqual([W.partGone('mini'), W.partOff('loft')]);
    await counted('1');
  });
});

describe('the host of another Mac’s tasks', () => {
  const FILE = 'f'.repeat(64);
  it('reads a file’s pages through main into an object URL, and answers one of another type as gone', async () => {
    const withFile = { ...readOf(APPROVE), envelope: { ...readOf(APPROVE).envelope, bytes: [{ sha256: FILE, size: 6, type: 'image/png' }] } } as StoreRead;
    await opened(heldOf([mini()], { [MINI]: [withFile] }));
    const url = vi.fn(() => 'blob:one');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: url, revokeObjectURL: vi.fn() }));
    const host = otherMacHost(MINI, fake.client);
    const read = host.file!(FILE, 'image/png', new AbortController().signal) as Promise<unknown>;
    await answer('org.store.file', { ok: true, type: 'image/png', bytes: 6, content: new Uint8Array([1, 2, 3, 4]) });
    expect(fake.invoked('org.store.file')).toEqual([0, 4].map((offset) => ({ machine: MINI, kind: 'task', record: 't7', sha256: FILE, offset })));
    await answer('org.store.file', { ok: true, type: 'image/png', bytes: 6, content: new Uint8Array([5, 6]) });
    expect(await read).toMatchObject({ ok: true, url: 'blob:one' });
    const other = host.file!(FILE, 'image/png', new AbortController().signal) as Promise<unknown>;
    await answer('org.store.file', { ok: true, type: 'text/html', bytes: 6, content: new Uint8Array([1]) });
    expect(await other).toEqual({ ok: false, why: 'gone' });
  });

  it('answers a press as not sent once the window is let go', async () => {
    await opened(both());
    offs.pop()!();
    expect(await otherMacs.press({ machine: MINI, kind: 'task', record: 't7', bound: null, lines: [doneLine], bytes: [] })).toEqual({ sent: 'no', message: 'Signed out: nothing was sent.' });
  });
});
