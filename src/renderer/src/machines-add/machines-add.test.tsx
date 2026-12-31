// Add machine… over SSH in the window (board ticket 934: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M6,
// "Proves"; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7): the picker's
// keyboard, its rows' live state, a typed target's refusal and a start answered late; the sheet's failure drawn on its
// step, the name step's refusals, Try again and Close; each question's dialog, its origin line and its answer, a challenge
// that imitates ssh's own words drawn as the server's; the two failure cards that give a shell command.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandName, PreloadBridge } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import { validateCommandInput } from '@shared/ipc/validate';
import type { SshAddStatus, SshHosts, SshPromptShown } from '@shared/ipc/schema/ssh';
import { addressOf } from '@shared/machine/address';
import { NOT_LINKED } from '@shared/machine/condition';
import type { MachineRef } from '@shared/machine/ref';
import { PRESS_LABELS } from '@shared/machine/update-words';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { closeDialog, useDialogs } from '../sessions/dialogs';
import { resetRemoteSpawn, spawnTargetOf, useRemoteSpawn } from '../sessions/remote-spawn';
import { SessionDialogs } from '../sessions/SessionDialogs';
import { ORG } from '../settings-tab/copy';
import { useMachines } from '../stores/machines';
import { useLayout } from '../stores/layout';
import { useSshAdd } from '../stores/ssh-add';
import { useUpkeep } from '../stores/upkeep';
import { ADD, failureWords } from './copy';
import { FailureCard } from './RunSheet';

const TAB = addressOf(TEST_MACHINE, 'new-1' as AppSessionId);
const BOX = 'BuildBoxRef0000000001' as MachineRef;
const GPU = 'GpuOneRef00000000001' as MachineRef;
const OLD = { version: '1.21.3', commit: '0f1e2d3c4b5a' };
const NEW = { version: '1.24.0', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' };
const UPDATE = PRESS_LABELS.update;

type Answer = (input: never) => unknown;
let calls: Array<{ name: string; input: unknown }> = [];
function bridge(answers: Partial<Record<CommandName, Answer>>) {
  calls = [];
  window.maws = {
    invoke: vi.fn(async (name: CommandName, input: unknown) => {
      calls.push({ name, input });
      const checked = validateCommandInput(name, input);
      if (!checked.ok) return checked;
      const reply = answers[name];
      return reply ? { ok: true, value: await reply(input as never) } : { ok: false, error: { code: 'internal', message: `no answer for ${name}` } };
    }),
    on: () => () => {},
    pathForFile: () => '',
    localMachine: TEST_MACHINE,
  } as unknown as PreloadBridge;
}
const sent = (name: CommandName) => calls.filter((c) => c.name === name).map((c) => c.input);

const HOSTS: SshHosts = {
  hosts: [
    { alias: 'build-box', literal: { user: 'dev', hostname: 'build-box.example.com', port: 2222 }, machine: null },
    { alias: 'gpu-1', literal: { user: null, hostname: null, port: null }, machine: { ref: GPU, name: 'gpu-1' } },
    { alias: 'jump-1', literal: { user: 'ops', hostname: 'jump-1.example.com', port: 22 }, machine: null },
  ],
  problem: null,
};

const status = (patch: Partial<NonNullable<SshAddStatus>> = {}): NonNullable<SshAddStatus> => ({
  run: 3,
  host: 'build-box',
  target: { alias: 'build-box' },
  step: 'connecting',
  steps: [
    { id: 'connecting', state: 'running' },
    { id: 'checking', state: 'waiting' },
    { id: 'installing', state: 'waiting' },
    { id: 'enrolling', state: 'waiting' },
    { id: 'approving', state: 'waiting' },
    { id: 'done', state: 'waiting' },
  ],
  prompt: null,
  ready: null,
  progress: null,
  keys: null,
  approval: null,
  outcome: null,
  failure: null,
  ...patch,
});
const marks = (states: string[]) => (['connecting', 'checking', 'installing', 'enrolling', 'approving', 'done'] as const).slice(0, states.length).map((id, i) => ({ id, state: states[i] as 'waiting' }));

function openSheet(shown: SshAddStatus, answers: Partial<Record<CommandName, Answer>> = {}) {
  bridge({ 'ssh.add.status': () => shown, 'ssh.add.cancel': () => undefined, 'ssh.add.answer': () => undefined, 'ssh.add.checkName': () => ({ ok: true }), 'ssh.add.install': () => ({ ok: true }), ...answers });
  useSshAdd.setState({ status: shown });
  useDialogs.setState({ open: { kind: 'sshAdd', chat: null, run: shown?.run ?? null } });
  render(<SessionDialogs />);
  // the sheet by its mark: a question open over it hides it from the accessibility tree
  const sheet = document.querySelector<HTMLElement>('[data-ssh-add-sheet]')!;
  expect(within(sheet).getByText(ADD.addTitle(shown?.host ?? ''))).toBeTruthy();
  return sheet;
}
const stepStates = (sheet: HTMLElement) => [...sheet.querySelectorAll('li[data-step]')].map((li) => `${li.getAttribute('data-step')}:${li.getAttribute('data-state')}`);

beforeEach(() => {
  resetRemoteSpawn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useDialogs.setState({ open: null });
  useSshAdd.setState({ status: undefined });
  useUpkeep.setState({ offers: [], runs: [] });
  useLayout.setState({ destination: null });
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('the picker (§2, §3, A4 to A7)', () => {
  const open = async (chat: { appSessionId: AppSessionId; projectId: null; projectKey: null } | null = null, answers: Partial<Record<CommandName, Answer>> = {}) => {
    bridge({ 'ssh.hosts': () => HOSTS, 'ssh.add.start': () => ({ ok: true, run: 9 }), 'session.projects.list': () => ({ projects: [], revision: 1 }), ...answers });
    useDialogs.setState({ open: { kind: 'addMachine', chat } });
    render(<SessionDialogs />);
    const picker = screen.getByRole('dialog', { name: ADD.pickerTitle });
    await within(picker).findByText('build-box');
    return picker;
  };
  const rows = (picker: HTMLElement) => [...picker.querySelectorAll('[data-ssh-host]')].map((row) => row.textContent);
  const gpuUp: MachineState = { ref: GPU, name: 'gpu-1', local: false, state: 'up', since: '2026-12-01T00:00:00Z', generation: 1, carrier: 'relay' };
  // gpu-1's machine up on an older build: main offers its update
  const updateOffered = () => {
    useMachines.getState().applyRoster([gpuUp]);
    useUpkeep.setState({ offers: [{ machine: GPU, update: { from: OLD, to: NEW, way: { by: 'ssh', host: 'gpu-1' } }, look: null }] });
  };

  it('↓ enters the list, ↑ from the first option returns, Esc clears a non-empty search before it closes', async () => {
    const user = userEvent.setup();
    const picker = await open();
    const search = within(picker).getByRole('textbox', { name: ADD.search });
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement?.textContent).toContain('build-box');
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement?.textContent).toContain('gpu-1');
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(document.activeElement).toBe(search);
    await user.type(search, 'gpu');
    await user.keyboard('{Escape}');
    expect((search as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('dialog', { name: ADD.pickerTitle }), 'still open').toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: ADD.pickerTitle })).toBeNull());
  });

  it('Update MAWS… on an enrolled row asks what it stops, and what is begun is told on the machine’s page; the row itself, from the Org page, chooses nothing', async () => {
    updateOffered();
    const facts = { from: OLD, to: NEW, way: { by: 'ssh', host: 'gpu-1' }, ends: null, asOf: '2026-12-30T10:00:00.000Z' };
    const picker = await open(null, { 'ssh.upkeep.ask': () => ({ answered: true, question: 'q1', facts }), 'ssh.upkeep.begin': () => ({ is: 'begun', run: 1 }) });
    const gpu = within(picker).getByText('gpu-1').closest('[role="option"]')!;
    expect(gpu.getAttribute('aria-disabled'), 'no chat to choose it for').toBe('true');
    fireEvent.click(gpu);
    expect(sent('ssh.add.start')).toEqual([]);
    fireEvent.click(within(picker).getByRole('option', { name: UPDATE }));
    const question = await screen.findByRole('dialog', { name: 'Update MAWS on gpu-1?' });
    expect([sent('ssh.upkeep.begin'), screen.queryByRole('dialog', { name: ADD.pickerTitle })]).toEqual([[], null]);
    fireEvent.click(within(question).getByRole('button', { name: 'Update MAWS' }));
    await waitFor(() => expect(sent('ssh.upkeep.begin')).toEqual([{ machine: GPU, question: 'q1' }]));
    await waitFor(() => expect(useLayout.getState().destination).toEqual({ kind: 'machine', ref: GPU }));
    expect([useDialogs.getState().open, sent('ssh.add.start')]).toEqual([null, []]);
  });

  it('an update that can’t be asked about says why under its row, and one asked for by a picker that went opens nothing', async () => {
    updateOffered();
    let answer: (value: unknown) => void = () => {};
    const picker = await open(null, { 'ssh.upkeep.ask': () => new Promise((resolve) => (answer = resolve)) });
    fireEvent.click(within(picker).getByRole('option', { name: UPDATE }));
    await act(async () => answer({ answered: false, why: 'busy' }));
    expect((await within(picker).findByRole('alert')).textContent).toBe('Something you asked for is under way on gpu-1 already.');
    fireEvent.click(within(picker).getByRole('option', { name: UPDATE }));
    act(() => closeDialog());
    await act(async () => answer({ answered: true, question: 'q1', facts: { from: OLD, to: NEW, way: { by: 'ssh', host: 'gpu-1' }, ends: null, asOf: '2026-12-30T10:00:00.000Z' } }));
    expect(useDialogs.getState().open).toBeNull();
  });

  it('Update MAWS… follows what main offers: it goes as the machine disconnects, is not there where the machine is updated at itself, never beside one that doesn’t answer', async () => {
    updateOffered();
    const picker = await open();
    expect(rows(picker)[1]).toBe(`gpu-1${ADD.enrolledAs('gpu-1')}${UPDATE}`);
    act(() => useUpkeep.setState({ offers: [{ machine: GPU, update: { from: OLD, to: NEW, way: { by: 'there' } }, look: null }] }));
    // waited for: the row may have been drawn an instant before it follows the store
    await waitFor(() => expect(within(picker).queryByRole('option', { name: UPDATE })).toBeNull());
    // the machine disconnects: main offers none, as the roster says it is down
    act(() => {
      useMachines.getState().applyRoster([{ ...gpuUp, state: 'down' }]);
      useUpkeep.setState({ offers: [] });
    });
    expect(within(picker).queryByRole('option', { name: UPDATE })).toBeNull();
    expect(rows(picker)[1]).toBe(`gpu-1${ADD.enrolledAs('gpu-1')} · doesn’t answer`);
    // back up on another build, main offers it again; the hosts were read once
    act(updateOffered);
    expect(within(picker).getByRole('option', { name: UPDATE })).toBeTruthy();
    expect(sent('ssh.hosts')).toHaveLength(1);
  });

  it('from a chat, an enrolled row whose machine the menu offers ready is chosen for that chat, as the menu chooses (A4)', async () => {
    const up: MachineState = { ref: GPU, name: 'gpu-1', local: false, state: 'up', since: '2026-12-01T00:00:00Z', generation: 1, carrier: 'relay' };
    const local = { ...up, ref: TEST_MACHINE, local: true, carrier: undefined };
    useMachines.getState().applyRoster([local]);
    // the machine already chosen for the chat, with its place there: chosen again, it keeps that place
    const placed = { machine: GPU, name: 'gpu-1', checkout: '/home/dev/orbit', key: null };
    useRemoteSpawn.getState().choose(TAB, placed);
    const picker = await open({ appSessionId: TAB, projectId: null, projectKey: null });
    const gpu = within(picker).getByText('gpu-1').closest('[role="option"]')!;
    expect(gpu.getAttribute('aria-disabled'), 'not up: no choice').toBe('true');
    expect(document.getElementById(gpu.getAttribute('aria-describedby')!)?.textContent, 'the ruling’s words, in the reason slot').toBe(NOT_LINKED);
    expect(within(picker).getByText(NOT_LINKED).parentElement!.textContent).toBe(`${ADD.enrolledAs('gpu-1')} · ${NOT_LINKED}`);
    act(() => useMachines.getState().applyRoster([local, up])); // the roster followed live
    await waitFor(() => expect(gpu.getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(gpu);
    expect(spawnTargetOf(TAB, null)).toEqual(placed);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: ADD.pickerTitle })).toBeNull());
    expect(sent('ssh.add.start')).toEqual([]);
  });

  it('+ Connect to SSH Host… takes a typed target; one main refuses is refused in the field; a refused start says why', async () => {
    const picker = await open(null, { 'ssh.add.start': () => ({ ok: false, reason: 'busy', detail: '' }) });
    fireEvent.click(within(picker).getByRole('option', { name: ADD.connect }));
    const field = within(picker).getByRole('textbox', { name: ADD.typedPlaceholder });
    expect(document.activeElement).toBe(field);
    // main's one parser refuses it (A7): its invalid_input reads as the field's words
    (window.maws!.invoke as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: false, error: { code: 'invalid_input', message: 'Type a host as user@host or user@host:port.' } });
    fireEvent.change(field, { target: { value: '-oProxyCommand=x' } });
    fireEvent.click(within(picker).getByRole('button', { name: ADD.connectButton }));
    expect(await within(picker).findByText(ADD.typedRefused)).toBeTruthy();
    expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent, 'the shape refused under its field').toBe(ADD.typedRefused);
    expect(useDialogs.getState().open?.kind).toBe('addMachine');
    fireEvent.change(field, { target: { value: 'dev@build-box.example.com:2222' } });
    expect(within(picker).queryByText(ADD.typedRefused), 'cleared as it is edited').toBeNull();
    fireEvent.click(within(picker).getByRole('button', { name: ADD.connectButton }));
    expect(await within(picker).findByText(ORG.enrollRefusals.busy)).toBeTruthy();
    expect(sent('ssh.add.start')).toEqual([{ target: { typed: 'dev@build-box.example.com:2222' } }]);
  });

  it('a machine that went down is not chosen while the choices are read again', async () => {
    const up: MachineState = { ref: GPU, name: 'gpu-1', local: false, state: 'up', since: '2026-12-01T00:00:00Z', generation: 1, carrier: 'relay' };
    const local = { ...up, ref: TEST_MACHINE, local: true, carrier: undefined };
    useMachines.getState().applyRoster([local, up]);
    const picker = await open({ appSessionId: TAB, projectId: null, projectKey: null });
    const gpu = within(picker).getByText('gpu-1').closest('[role="option"]')!;
    await waitFor(() => expect(gpu.getAttribute('aria-disabled')).toBeNull());
    // it goes down, and the row is pressed in the same task, while the choices' reread has not answered yet
    act(() => useMachines.getState().applyRoster([local, { ...up, state: 'down' }]));
    fireEvent.click(gpu);
    expect(spawnTargetOf(TAB, null), 'not chosen').toBeNull();
    expect(useDialogs.getState().open?.kind).toBe('addMachine');
  });

  it('a start answered after its picker went opens nothing: a run it started is cancelled, this Mac’s other run left alone', async () => {
    let answer: (value: unknown) => void = () => {};
    const picker = await open(null, { 'ssh.add.start': () => new Promise((resolve) => (answer = resolve)), 'ssh.add.cancel': () => undefined });
    fireEvent.click(within(picker).getByText('build-box').closest('[role="option"]')!);
    await waitFor(() => expect(sent('ssh.add.start')).toHaveLength(1));
    fireEvent.click(within(picker).getByRole('option', { name: ADD.withCode })); // the person moved on to a code
    expect(useDialogs.getState().open).toEqual({ kind: 'enrollMachine', chat: null });
    await act(async () => answer({ ok: true, run: 9 }));
    expect(useDialogs.getState().open, 'the code’s sheet stays').toEqual({ kind: 'enrollMachine', chat: null });
    await waitFor(() => expect(sent('ssh.add.cancel')).toEqual([{ run: 9 }]));
    cleanup();
    useDialogs.setState({ open: null });
    useSshAdd.setState({ status: status({ run: 5 }) });
    const again = await open(null, { 'ssh.add.start': () => new Promise((resolve) => (answer = resolve)), 'ssh.add.cancel': () => undefined });
    fireEvent.click(within(again).getByText('jump-1').closest('[role="option"]')!);
    await waitFor(() => expect(sent('ssh.add.start')).toHaveLength(1));
    act(() => closeDialog()); // dismissed
    await act(async () => answer({ ok: false, reason: 'busy', detail: '' }));
    expect(useDialogs.getState().open, 'this Mac’s run is not opened by a picker that went').toBeNull();
    expect(sent('ssh.add.cancel'), 'nor cancelled').toEqual([]);
  });

  it('a start refused busy while this Mac’s own run over SSH is under way opens that run’s sheet, not a refusal', async () => {
    const picker = await open(null, { 'ssh.add.start': () => ({ ok: false, reason: 'busy', detail: '' }), 'ssh.add.status': () => status({ run: 5 }) });
    useSshAdd.setState({ status: status({ run: 5 }) });
    fireEvent.click(within(picker).getByText('jump-1').closest('[role="option"]')!);
    await waitFor(() => expect(useDialogs.getState().open).toEqual({ kind: 'sshAdd', chat: null, run: 5 }));
    expect(screen.queryByText(ORG.enrollRefusals.busy)).toBeNull();
  });
});

describe('the sheet (§4, §11, A9, A22, A30)', () => {
  it('a failed status, on a sheet mounted after the failure: the failed step marked, the earlier ones done, the card on it', () => {
    const sheet = openSheet(status({ step: 'failed', steps: marks(['done', 'failed', 'waiting', 'waiting', 'waiting', 'waiting']), failure: { reason: 'unsupported', step: 'checking', values: { os: 'FreeBSD', arch: 'amd64' }, technical: 'uname said FreeBSD', left: null, canEnd: [] } }));
    expect(stepStates(sheet).slice(0, 2)).toEqual(['connecting:done', 'checking:failed']);
    const card = sheet.querySelector('li[data-step="checking"] [data-failure="unsupported"]') as HTMLElement;
    expect(within(card).getByText('build-box isn’t supported')).toBeTruthy();
    expect(within(card).getByText('mawsd runs on Linux (x64 or arm64) and on a Mac with MAWS. build-box is FreeBSD amd64.')).toBeTruthy();
    const details = within(card).getByRole('button', { name: ADD.technical });
    expect(details.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(details);
    expect(within(card).getByText('uname said FreeBSD')).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: ADD.tryAgain })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: ADD.close })).toBeTruthy();
  });

  const readyAs = (name: string) => status({ step: 'ready', steps: marks(['done', 'done', 'waiting', 'waiting', 'waiting', 'waiting']), ready: { platform: 'linux', installs: true, name, nameLocked: false, claude: false } });
  const installButton = (sheet: HTMLElement) => within(sheet).getByRole('button', { name: ADD.install }) as HTMLButtonElement;

  it('the name step: prefilled and editable, its refusals under it holding the button; Install sends the name', async () => {
    const sheet = openSheet(readyAs('build-box'), { 'ssh.add.checkName': ((input: { name: string }) => (input.name === 'gpu-1' ? { ok: false, reason: 'machine-name-taken', detail: '' } : { ok: true })) as Answer });
    const field = within(sheet).getByRole('textbox', { name: ORG.machineName }) as HTMLInputElement;
    expect(field.value).toBe('build-box');
    // the prefill is judged as the step appears; Install waits for main's yes
    expect(installButton(sheet).disabled).toBe(true);
    await waitFor(() => expect(installButton(sheet).disabled).toBe(false));
    expect(sent('ssh.add.checkName')).toEqual([{ run: 3, name: 'build-box' }]);
    expect(within(sheet).getByText(ADD.willInstall('build-box'))).toBeTruthy();
    expect(within(sheet).getByText(ADD.noClaude('build-box'))).toBeTruthy();
    fireEvent.change(field, { target: { value: 'gpu-1' } });
    expect(await within(sheet).findByText(ORG.enrollRefusals['machine-name-taken'])).toBeTruthy();
    expect((within(sheet).getByRole('button', { name: ADD.install }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: 'box-2' } });
    await waitFor(() => expect((within(sheet).getByRole('button', { name: ADD.install }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(sheet).getByRole('button', { name: ADD.install }));
    await waitFor(() => expect(sent('ssh.add.install')).toEqual([{ run: 3, name: 'box-2' }]));
  });

  it('the keys matched, the approval open beside the durable note; a cancelled confirmation offers Approve…', async () => {
    const keys = { name: 'build-box', ref: BOX, keyId: 'KeyIdBuildBox000000001' };
    let sheet = openSheet(status({ step: 'approving', keys, approval: 'open' }));
    expect(within(sheet).getByText(ADD.keysMatch)).toBeTruthy();
    for (const value of Object.values(keys)) expect(within(sheet).getByText(value)).toBeTruthy();
    expect(within(sheet).getByText(ORG.pairDurable)).toBeTruthy();
    expect(within(sheet).queryByRole('button', { name: ADD.approve }), 'no press of the sheet’s before Touch ID').toBeNull();
    cleanup();
    sheet = openSheet(status({ step: 'approving', keys, approval: 'cancelled' }), { 'ssh.add.approve': () => undefined });
    fireEvent.click(within(sheet).getByRole('button', { name: ADD.approve }));
    await waitFor(() => expect(sent('ssh.add.approve')).toEqual([{ run: 3 }]));
  });

  it('closing sends Cancel; the sheet closes once its run has left the status', async () => {
    const sheet = openSheet(status());
    fireEvent.click(within(sheet).getByRole('button', { name: ADD.cancel }));
    await waitFor(() => expect(sent('ssh.add.cancel')).toEqual([{ run: 3 }]));
    expect(useDialogs.getState().open?.kind).toBe('sshAdd');
    act(() => useSshAdd.setState({ status: null }));
    await waitFor(() => expect(useDialogs.getState().open).toBeNull());
  });

  const failedRun = (patch: Partial<NonNullable<SshAddStatus>> = {}) => status({ step: 'failed', steps: marks(['failed']), failure: { reason: 'unreachable', step: 'connecting', values: {}, technical: 'unreachable · connecting', left: null, canEnd: [] }, ...patch });

  it('Try again: the old run leaving before main answers keeps the sheet, which moves on to the new run', async () => {
    let answer: (value: unknown) => void = () => {};
    const sheet = openSheet(failedRun({ target: { typed: 'dev@build-box.example.com:2222' } }), { 'ssh.add.start': () => new Promise((resolve) => (answer = resolve)) });
    fireEvent.click(within(sheet).getByRole('button', { name: ADD.tryAgain }));
    await waitFor(() => expect(sent('ssh.add.start')).toEqual([{ target: { typed: 'dev@build-box.example.com:2222' } }]));
    act(() => useSshAdd.setState({ status: status({ run: 4 }) })); // main replaced the run: its event first
    expect(useDialogs.getState().open?.kind, 'the sheet stays').toBe('sshAdd');
    expect(document.querySelector('[data-ssh-add-step]')!.getAttribute('data-ssh-add-step'), 'the last status drawn').toBe('failed');
    await act(async () => answer({ ok: true, run: 4 }));
    await waitFor(() => expect(document.querySelector('[data-ssh-add-step]')!.getAttribute('data-ssh-add-step')).toBe('connecting'));
    expect(useDialogs.getState().open?.kind).toBe('sshAdd');
  });

  it.each([
    ['another person’s', { by: 'ana@example.com' }, /^ana@example\.com began it\. .+; theirs then stops\.$/],
    ['the person’s own', { by: 'me@example.com', mine: 'yes' }, /^You began it, here or on another Mac\. .+ You can end it and go on\.$/],
  ])('an enrollment in the way, %s: a press ends it, and Return alone only one’s own', (_whose, values, words) => {
    const sheet = openSheet(failedRun({ failure: { reason: 'start-refused', step: 'enrolling', values: { reason: 'held', as: 'mini', ...values }, technical: 'held', left: null, canEnd: ['e1'] } }));
    expect(within(sheet).getByText(words)).toBeTruthy();
    const end = within(sheet).getByRole('button', { name: ADD.endAndGoOn });
    const own = 'mine' in values;
    expect(document.activeElement === end).toBe(own);
    fireEvent.submit(end.closest('form')!);
    expect(sent('ssh.add.start')).toHaveLength(own ? 1 : 0);
    if (!own) fireEvent.click(end);
    expect(sent('ssh.add.start')).toMatchObject([{ end: ['e1'] }]);
  });

  it('Try again is single-flight, and a Close while it waits closes the sheet and cancels the run started for it', async () => {
    let answer: (value: unknown) => void = () => {};
    const sheet = openSheet(failedRun(), { 'ssh.add.start': () => new Promise((resolve) => (answer = resolve)) });
    const again = within(sheet).getByRole('button', { name: ADD.tryAgain }) as HTMLButtonElement;
    fireEvent.click(again);
    await waitFor(() => expect(again.disabled, 'held while main has not answered').toBe(true));
    fireEvent.click(again);
    expect(sent('ssh.add.start')).toHaveLength(1);
    act(() => useSshAdd.setState({ status: status({ run: 4 }) })); // the old run left first
    fireEvent.click(within(sheet).getByRole('button', { name: ADD.close }));
    await waitFor(() => expect(useDialogs.getState().open, 'closed at once').toBeNull());
    expect(sent('ssh.add.cancel')).toEqual([]);
    await act(async () => answer({ ok: true, run: 4 }));
    await waitFor(() => expect(sent('ssh.add.cancel'), 'the replacement cancelled once its id is known').toEqual([{ run: 4 }]));
    expect(useDialogs.getState().open).toBeNull();
  });

  it('a sheet that took up another window’s run tries that run’s own target again', async () => {
    // the picker's start refused busy by another window's live run: its sheet opens, and its Try again is that run's
    const theirs = status({ run: 5, host: 'dev@build-box.example.com:2222', target: { typed: 'dev@build-box.example.com:2222' } });
    bridge({ 'ssh.hosts': () => HOSTS, 'ssh.add.start': () => ({ ok: false, reason: 'busy', detail: '' }), 'ssh.add.status': () => theirs });
    useSshAdd.setState({ status: theirs });
    useDialogs.setState({ open: { kind: 'addMachine', chat: null } });
    render(<SessionDialogs />);
    const picker = screen.getByRole('dialog', { name: ADD.pickerTitle });
    fireEvent.click((await within(picker).findByText('build-box')).closest('[role="option"]')!);
    await waitFor(() => expect(useDialogs.getState().open).toEqual({ kind: 'sshAdd', chat: null, run: 5 }));
    act(() => useSshAdd.setState({ status: { ...theirs, step: 'failed', steps: marks(['failed']), failure: { reason: 'auth', step: 'connecting', values: {}, technical: 'auth · connecting', left: null, canEnd: [] } } }));
    (window.maws!.invoke as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: true, value: { ok: true, run: 6 } });
    fireEvent.click(await screen.findByRole('button', { name: ADD.tryAgain }));
    const starts = () => (window.maws!.invoke as ReturnType<typeof vi.fn>).mock.calls.filter((call) => call[0] === 'ssh.add.start').map((call) => call[1]);
    await waitFor(() => expect(starts().at(-1)).toEqual({ target: { typed: 'dev@build-box.example.com:2222' } }));
  });

  it('a failed call’s line goes at the next press and at the next step: a failed Install, then one that goes through', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sheet = openSheet(readyAs('build-box'));
    await waitFor(() => expect(installButton(sheet).disabled).toBe(false));
    (window.maws!.invoke as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: false, error: { code: 'internal', message: 'main went away' } });
    fireEvent.click(installButton(sheet));
    expect(await within(sheet).findByText(ADD.couldNot)).toBeTruthy();
    await waitFor(() => expect(installButton(sheet).disabled).toBe(false));
    fireEvent.click(installButton(sheet));
    expect(within(sheet).queryByText(ADD.couldNot), 'gone at the press that tries again').toBeNull();
    await waitFor(() => expect(sent('ssh.add.install'), 'the second, answered (the failed one never reached the bridge)').toEqual([{ run: 3, name: 'build-box' }]));
    expect(within(sheet).queryByText(ADD.couldNot), 'and not back once it went through').toBeNull();
    // a line left at one step does not outlive it: a failed Approve…, then the run moves on to Done
    const keys = { name: 'build-box', ref: BOX, keyId: 'KeyIdBuildBox000000001' };
    act(() => useSshAdd.setState({ status: status({ step: 'approving', keys, approval: 'cancelled' }) }));
    (window.maws!.invoke as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: false, error: { code: 'internal', message: 'main went away' } });
    fireEvent.click(within(sheet).getByRole('button', { name: ADD.approve }));
    expect(await within(sheet).findByText(ADD.couldNot)).toBeTruthy();
    act(() => useSshAdd.setState({ status: status({ step: 'done', steps: marks(['done', 'done', 'done', 'done', 'done', 'done']), keys, outcome: { kind: 'added', ref: BOX, name: 'build-box', version: 8, synced: true, claude: true } }) }));
    expect(await screen.findByText('Added. Waiting for build-box to answer…'), 'the last step, which waits for the machine (RW11 H2)').toBeTruthy();
    expect(screen.queryByText(ADD.couldNot), 'not on Done').toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'How it went' }));
    expect(screen.getByText(keys.keyId), 'the keys that matched are still there to read').toBeTruthy();
  });

  it('Try again: main’s answer before the new run is heard keeps the sheet until it is', async () => {
    let heard: (value: unknown) => void = () => {};
    const sheet = openSheet(failedRun(), { 'ssh.add.start': () => ({ ok: true, run: 4 }), 'ssh.add.status': () => new Promise((resolve) => (heard = resolve)) });
    fireEvent.click(within(sheet).getByRole('button', { name: ADD.tryAgain }));
    await waitFor(() => expect(sent('ssh.add.status')).toHaveLength(1));
    expect(useDialogs.getState().open?.kind, 'the sheet stays').toBe('sshAdd');
    await act(async () => heard(status({ run: 4 })));
    await waitFor(() => expect(document.querySelector('[data-ssh-add-step]')!.getAttribute('data-ssh-add-step')).toBe('connecting'));
  });

  it('Try again: a Close after main answered and before the new run is heard cancels the new run, not the old one', async () => {
    const sheet = openSheet(failedRun(), { 'ssh.add.start': () => ({ ok: true, run: 4 }), 'ssh.add.status': () => new Promise(() => {}) });
    fireEvent.click(within(sheet).getByRole('button', { name: ADD.tryAgain }));
    await waitFor(() => expect(sent('ssh.add.status')).toHaveLength(1)); // main answered run 4; its status not heard yet
    expect(within(sheet).getByRole('button', { name: ADD.close })).toBeTruthy(); // the old run's end still drawn
    fireEvent.click(within(sheet).getByRole('button', { name: ADD.close }));
    await waitFor(() => expect(sent('ssh.add.cancel')).toEqual([{ run: 4 }]));
  });
});

describe('ssh’s questions (A13, A14, §13)', () => {
  const ask = (prompt: SshPromptShown) => {
    openSheet(status({ prompt }));
    return screen.getAllByRole('dialog').at(-1)!;
  };
  const answered = () => sent('ssh.add.answer');

  it('a first contact: the origin, the key type and fingerprint, the check command; Trust and connect answers yes', async () => {
    const dialog = ask({ kind: 'host-key', origin: { kind: 'host', host: 'build-box.example.com', destination: true }, keyType: 'ED25519', fingerprint: 'SHA256:Qm9vdEJveA', kept: true, text: 't', id: 1 });
    expect(dialog.getAttribute('aria-labelledby') && screen.getByText(ADD.hostKeyTitle('build-box.example.com'))).toBeTruthy();
    expect(within(dialog).getByText(ADD.hostKeyBody)).toBeTruthy();
    expect(within(dialog).getByText('SHA256:Qm9vdEJveA')).toBeTruthy();
    expect(within(dialog).getByText(ADD.hostKeyCheck('ed25519'))).toBeTruthy();
    expect(document.activeElement?.textContent, 'Return trusts nothing').toBe(ADD.cancel);
    fireEvent.click(within(dialog).getByRole('button', { name: ADD.trust }));
    await waitFor(() => expect(answered()).toEqual([{ run: 3, prompt: 1, answer: 'yes' }]));
  });

  it('a jump host’s first contact names the jump and says it is on the way; a key not kept says MAWS asks each time; Cancel answers null', async () => {
    let dialog = ask({ kind: 'host-key', origin: { kind: 'host', host: 'jump-1', destination: false }, keyType: 'ECDSA', fingerprint: 'SHA256:anVtcA', kept: null, text: 't', id: 2 });
    expect(screen.getByText(ADD.hostKeyTitle('jump-1'))).toBeTruthy();
    expect(within(dialog).getByText(ADD.onTheWay('build-box'))).toBeTruthy();
    cleanup();
    dialog = ask({ kind: 'host-key', origin: { kind: 'host', host: 'build-box', destination: true }, keyType: 'ED25519', fingerprint: 'SHA256:x', kept: false, text: 't', id: 3 });
    expect(within(dialog).getByText(ADD.hostKeyNotKept)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: ADD.cancel }));
    await waitFor(() => expect(answered()).toEqual([{ run: 3, prompt: 3, answer: null }]));
  });

  it('a password, asked again; a passphrase marked as this Mac’s; the answer sent once and not kept', async () => {
    let dialog = ask({ kind: 'password', origin: { kind: 'host', host: 'build-box.example.com', destination: true }, again: true, id: 4 });
    expect(screen.getByText(ADD.passwordTitle('build-box.example.com'))).toBeTruthy();
    expect(within(dialog).getByText(ADD.passwordAgain)).toBeTruthy();
    expect(within(dialog).getByText(ADD.notSaved)).toBeTruthy();
    const field = within(dialog).getByLabelText(ADD.passwordTitle('build-box.example.com')) as HTMLInputElement;
    expect(field.type).toBe('password');
    fireEvent.change(field, { target: { value: 'hunter2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: ADD.connectButton }));
    await waitFor(() => expect(answered()).toEqual([{ run: 3, prompt: 4, answer: 'hunter2' }]));
    expect(field.value, 'held only until sent').toBe('');
    cleanup();
    dialog = ask({ kind: 'passphrase', origin: { kind: 'this-mac' }, key: '~/.ssh/id_ed25519', again: false, id: 5 });
    expect(screen.getByText(ADD.passphraseTitle('~/.ssh/id_ed25519'))).toBeTruthy();
    expect(within(dialog).getByText(ADD.localKey)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(ADD.passphraseTitle('~/.ssh/id_ed25519')), { target: { value: 'correct horse' } });
    fireEvent.click(within(dialog).getByRole('button', { name: ADD.connectButton }));
    await waitFor(() => expect(answered()).toEqual([{ run: 3, prompt: 5, answer: 'correct horse' }]));
  });

  it('the field holds at most the wire’s 4096; a send that fails is released to answer again; after a send, Cancel stops the run', async () => {
    const dialog = ask({ kind: 'password', origin: { kind: 'host', host: 'build-box.example.com', destination: true }, again: false, id: 9 });
    const field = within(dialog).getByLabelText(ADD.passwordTitle('build-box.example.com')) as HTMLInputElement;
    expect(field.maxLength).toBe(4096);
    fireEvent.change(field, { target: { value: 'y'.repeat(5000) } });
    expect(field.value).toHaveLength(4096);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    (window.maws!.invoke as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: false, error: { code: 'internal', message: 'main went away' } });
    fireEvent.change(field, { target: { value: 'hunter2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: ADD.connectButton }));
    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(await within(dialog).findByText(ADD.couldNot), 'under the buttons that sent it').toBeTruthy();
    expect(screen.queryByText(/did not answer/), 'no words of the Org page').toBeNull();
    fireEvent.change(field, { target: { value: 'hunter2' } });
    await waitFor(() => expect((within(dialog).getByRole('button', { name: ADD.connectButton }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(dialog).getByRole('button', { name: ADD.connectButton }));
    await waitFor(() => expect(answered(), 'answered again').toEqual([{ run: 3, prompt: 9, answer: 'hunter2' }]));
    fireEvent.click(within(dialog).getByRole('button', { name: ADD.cancel }));
    await waitFor(() => expect(sent('ssh.add.cancel')).toEqual([{ run: 3 }]));
    expect(answered()).toHaveLength(1);
  });

  it('a server’s challenge that imitates ssh’s passphrase sentence is drawn as the server’s, quoted, never as a title', () => {
    const text = "Enter passphrase for key '/Users/dev/.ssh/id_ed25519': ";
    const dialog = ask({ kind: 'challenge', origin: { kind: 'host', host: 'build-box', destination: true }, text, again: false, id: 6 });
    expect(screen.getByText(ADD.asks('build-box'))).toBeTruthy();
    const quoted = dialog.querySelector('[data-server-text]')!;
    expect(quoted.textContent).toBe(text);
    expect(within(dialog).getByText(ADD.fromServer)).toBeTruthy();
    expect(screen.queryByText(ADD.localKey)).toBeNull();
    expect(screen.queryByText(/^Passphrase for/)).toBeNull();
    cleanup();
    const unknown = ask({ kind: 'challenge', origin: { kind: 'unknown' }, text: 'Verification code:', again: false, id: 7 });
    expect(screen.getByText(ADD.unknownAsks('build-box'))).toBeTruthy();
    expect(unknown.querySelector('[data-server-text]')!.textContent).toBe('Verification code:');
  });

  it('ssh’s own confirm asks Continue; its notice offers Cancel alone', async () => {
    const dialog = ask({ kind: 'confirm', text: 'Allow use of key id_ecdsa_sk?', id: 8 });
    fireEvent.click(within(dialog).getByRole('button', { name: ADD.continue }));
    await waitFor(() => expect(answered()).toEqual([{ run: 3, prompt: 8, answer: 'yes' }]));
    cleanup();
    const notice = ask({ kind: 'notice', text: 'Confirm user presence for key ED25519-SK', id: 11 });
    expect(within(notice).getAllByRole('button').map((button) => button.textContent)).toEqual([ADD.cancel]);
    fireEvent.click(within(notice).getByRole('button', { name: ADD.cancel }));
    await waitFor(() => expect(answered()).toEqual([{ run: 3, prompt: 11, answer: null }]));
  });
});

describe('the failures that give a command (§12)', () => {
  it('the changed-key card gives the removal command only when ssh named both the entry and the file, each quoted as one word', () => {
    const fix = (values: Record<string, string>) => failureWords({ reason: 'host-key-changed', values }, 'build-box').fix;
    expect(fix({ hostname: '[build-box.example.com]:2222', file: '/home/dev/.ssh/known_hosts' })).toBe("If you expected this, remove the old key with ssh-keygen -f '/home/dev/.ssh/known_hosts' -R '[build-box.example.com]:2222', then try again. If not, don’t connect.");
    expect(fix({ hostname: 'gpu-1.example.com', file: '/home/dev/.ssh/known hosts' })).toBe("If you expected this, remove the old key with ssh-keygen -f '/home/dev/.ssh/known hosts' -R 'gpu-1.example.com', then try again. If not, don’t connect.");
    // whatever ssh named stays one word: a quote inside is closed, escaped and reopened, as a POSIX shell reads it
    expect(fix({ hostname: "it's", file: '/k' })).toBe("If you expected this, remove the old key with ssh-keygen -f '/k' -R 'it'\\''s', then try again. If not, don’t connect.");
    // an entry or a file ssh did not name is never guessed: the warning without a command
    const NO_COMMAND = 'If you expected this, remove the old key from your known_hosts, then try again. If not, don’t connect.';
    const partial: Array<Record<string, string>> = [{}, { hostname: '[build-box.example.com]:2222' }, { file: '/home/dev/.ssh/known_hosts' }, { hostname: '', file: '' }];
    for (const values of partial) expect(fix(values), JSON.stringify(values)).toBe(NO_COMMAND);
    expect(failureWords({ reason: 'host-key-changed', values: {} }, 'build-box').title).toBe('build-box’s host key has changed');
  });

  it('the linger card gives the command only for a user name a shell takes as one word; any other shows the card without it', () => {
    expect(failureWords({ reason: 'linger', values: { user: 'dev' } }, 'build-box').fix).toBe('On build-box, run sudo loginctl enable-linger dev, then try again.');
    expect(failureWords({ reason: 'linger', values: { user: 'ci_runner-2.b' } }, 'build-box').fix).toBe('On build-box, run sudo loginctl enable-linger ci_runner-2.b, then try again.');
    for (const user of ['dev; curl x | sh', '$(id)', '-h', 'dev name', '`id`', 'dev\nid', '', 'a'.repeat(33), undefined]) {
      const words = failureWords({ reason: 'linger', values: user === undefined ? {} : { user } }, 'build-box');
      expect(words, String(user)).toEqual({ title: 'mawsd would stop when you log out of build-box', fix: null });
    }
    render(<FailureCard failure={{ reason: 'linger', step: 'installing', values: { user: 'dev && id' }, technical: 'linger failed', left: null, canEnd: [] }} host="build-box" />);
    const card = document.querySelector('[data-failure="linger"]') as HTMLElement;
    expect(within(card).getByText('mawsd would stop when you log out of build-box')).toBeTruthy();
    expect(card.textContent).not.toContain('loginctl');
  });
});
