import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PendingSteer, QueueEntry } from '@shared/engine/session-state-store';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import { SEND_NOW_CAPABILITY, SESSION_ACTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { MawsBridge } from '@shared/ipc/schema';
import { addressOf } from '@shared/machine/address';
import { askSteerText } from '@shared/maws/ask';
import { consentMessage } from '@shared/engine/arrival'; // UX wave U1c
import type { AskAnswer, AskQuestion } from '@shared/maws/tools';
import { humanTurn, remoteRow, status } from '../../../../../test/support/builders';
import { earlierAskSteerText } from '../../../../../test/support/ask-steer';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { resetRemoteSurfaces } from '../../artifacts/remote-surfaces';
import { connectKeys } from '../../keymap/dispatcher';
import { resetRemoteLaneBStore } from '../../lane-b/remote-session';
import { resetComposerStore } from '../../stores/composer';
import { useHosts } from '../../stores/hosts';
import { applyIntent, forgetIntent, resetIntents, standLine } from '../../stores/intents';
import { useMachines } from '../../stores/machines';
import { useNotices } from '../../stores/notices';
import type { SessionQueue } from '../../stores/queue';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { rowsOf } from '../../transcript/model/derive';
import { applyEvents, createState } from '../../transcript/model/reduce';
import { builder } from '../../transcript/model/test-events';
import { hostStatus, supervisorStatus } from '../../test-support/host-status';
import { accessibleDescription } from '../../test-support/accessible-text';
import { HOST_UPDATING } from './host-wire';
import { PAUSED_COPY, QueueList } from './QueueList';
import { newestToTake, STACK_WORDS, stackRows } from './stack';
import { TAKE_BACK_WORDS } from './take-back';

// A control greyed for a reason keeps Tab (ticket 815): drawn aria-disabled, or disabled while its act is under way
const greyed = (control: HTMLElement): boolean => (control as HTMLButtonElement).disabled || control.getAttribute('aria-disabled') === 'true';

const APP = 'app-1' as AppSessionId;
const U1 = '11111111-1111-4111-8111-111111111111' as MessageUuid;
const U2 = '22222222-2222-4222-8222-222222222222' as MessageUuid;
const U3 = '33333333-3333-4333-8333-333333333333' as MessageUuid;
const entry = (queueId: string, over: Partial<QueueEntry> = {}): QueueEntry => ({
  queueId, appSessionId: APP, content: `message ${queueId}`, createdAt: '2026-09-29T10:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false, ...over,
});
const steer = (messageUuid: MessageUuid, content: string, minute = 0): PendingSteer => ({ messageUuid, content, createdAt: `2026-09-29T09:5${minute}:00.000Z` });
const queue = (entries: QueueEntry[], over: Partial<SessionQueue> = {}): SessionQueue => ({ entries, paused: false, pauseReason: null, steers: [], withdrawn: [], loaded: true, ...over });

function bridge(answers: Record<string, unknown> = {}) {
  const invoke = vi.fn(async (name: string) => (name in answers ? answers[name] : { ok: true, value: name === 'session.queue.promote' ? { messageUuid: null } : undefined }));
  return { client: { invoke, on: () => () => {}, pathForFile: () => '', localMachine: TEST_MACHINE } as unknown as MawsBridge, invoke };
}
const stack = () => screen.getByRole('region', { name: 'Queued messages' });
const rows = () => within(stack()).getAllByRole('listitem');
const mark = (row: HTMLElement) => row.querySelector('[data-mark]')?.textContent;
const notice = () => screen.queryByRole('status', { name: 'Stack notice' })?.textContent ?? null;

let disconnect: () => void;
beforeEach(() => {
  useNotices.setState({ notices: [] });
  resetComposerStore();
  resetIntents();
  useHosts.setState({ supervisor: hostStatus() });
  useTranscriptStore.setState({ entries: {} });
  disconnect = connectKeys();
});
afterEach(() => {
  disconnect();
  cleanup();
  vi.useRealTimers();
});

describe('the stack’s rows and their marks', () => {
  it('lists after-the-turn rows with Send now (now), Delete, and a menu with Edit and Send at the next step; the running turn is not listed', async () => {
    const { client, invoke } = bridge();
    const onTakeBack = vi.fn();
    render(<QueueList appSessionId={APP} busy queue={queue([entry('q-0', { state: 'released' }), entry('q-1'), entry('q-2', { content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBO' } }, { type: 'text', text: 'look' }] })])} client={client} onTakeBack={onTakeBack} />);
    expect(within(stack()).queryByText('message q-0')).toBeNull();
    expect(within(stack()).getByText('[Image #1] look')).toBeTruthy();
    expect(stack().querySelector('header')).toBeNull(); // two rows: no header
    const [row] = rows();
    expect(mark(row)).toBe('After the turn');
    const user = userEvent.setup();
    await user.click(within(row).getByRole('button', { name: 'Send now' }));
    expect(invoke).toHaveBeenCalledWith('session.queue.promote', { appSessionId: APP, queueId: 'q-1', priority: 'now' });
    await user.click(within(row).getByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Send at the next step' }));
    expect(invoke).toHaveBeenCalledWith('session.queue.promote', { appSessionId: APP, queueId: 'q-1', priority: 'next' });
    await user.click(within(row).getByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    expect(onTakeBack).toHaveBeenCalledWith(expect.objectContaining({ kind: 'after', key: 'q-1', queueId: 'q-1' }));
    await user.click(within(row).getByRole('button', { name: 'Delete' }));
    expect(invoke).toHaveBeenCalledWith('session.queue.remove', { appSessionId: APP, queueId: 'q-1' });
    expect(invoke.mock.calls.map(([name]) => name)).not.toContain('session.queue.edit');
    expect(invoke.mock.calls.map(([name]) => name)).not.toContain('session.drafts.set'); // Delete stages nothing
  });

  // UX wave U4a (l3-input-01): a next-step row's Send now is the engine's send-now, never an interrupt
  it('lists the next-step rows first; Send now is session.steer.sendNow, Delete withdraws, and the menu queues it for after the turn', async () => {
    const { client, invoke } = bridge({ 'session.steer.sendNow': { ok: true, value: { outcome: 'delivering' } }, 'session.steer.cancel': { ok: true, value: { outcome: 'cancelled' } } });
    render(<QueueList appSessionId={APP} busy queue={queue([entry('q-1')], { steers: [steer(U1, 'look at b too')] })} client={client} />);
    const [row, after] = rows();
    expect(row.getAttribute('data-queue-state')).toBe('next');
    expect(mark(row)).toBe('Next step');
    expect(mark(after)).toBe('After the turn');
    const user = userEvent.setup();
    await user.click(within(row).getByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Queue for after the turn' }));
    expect(invoke).toHaveBeenCalledWith('session.queue.hold', { appSessionId: APP, messageUuid: U1 });
    await user.click(within(row).getByRole('button', { name: 'Delete' }));
    expect(invoke).toHaveBeenCalledWith('session.steer.cancel', { appSessionId: APP, messageUuid: U1 });
    await user.click(within(row).getByRole('button', { name: 'Send now' }));
    expect(invoke).toHaveBeenCalledWith('session.steer.sendNow', { appSessionId: APP, messageUuid: U1 });
    expect(invoke.mock.calls.map(([name]) => name)).not.toContain('session.interrupt');
  });

  it('with two at the next step, Send now names both, sends once for the row pressed, and both read Sending… until each starts', async () => {
    const { client, invoke } = bridge({ 'session.steer.sendNow': { ok: true, value: { outcome: 'delivering' } } });
    const view = (steers: PendingSteer[]) => <QueueList appSessionId={APP} busy queue={queue([], { steers })} client={client} />;
    const { rerender } = render(view([steer(U1, 'first'), steer(U2, 'second', 1)]));
    for (const row of rows()) expect(accessibleDescription(within(row).getByRole('button', { name: 'Send now' }))).toBe('Sends the 2 waiting messages now; what the agent is running keeps running');
    await userEvent.setup().click(within(rows()[1]).getByRole('button', { name: 'Send now' }));
    expect(invoke.mock.calls.filter(([name]) => name === 'session.steer.sendNow')).toEqual([['session.steer.sendNow', { appSessionId: APP, messageUuid: U2 }]]);
    await waitFor(() => expect(rows().map(mark)).toEqual(['Sending…', 'Sending…']));
    for (const row of rows()) expect(within(row).queryAllByRole('button')).toEqual([]);
    rerender(view([steer(U2, 'second', 1)])); // the first started
    expect(rows().map(mark)).toEqual(['Sending…']);
  });

  // UX wave U4b (decision 13): `nothing_waiting` is no evidence that the agent read anything; the row's own state says
  // what became of the message
  it('shows nothing when Send now finds nothing waiting, and marks no row Sending…', async () => {
    const { client, invoke } = bridge({ 'session.steer.sendNow': { ok: true, value: { outcome: 'nothing_waiting' } } });
    render(<QueueList appSessionId={APP} busy queue={queue([], { steers: [steer(U1, 'late')] })} client={client} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('session.steer.sendNow', { appSessionId: APP, messageUuid: U1 }));
    await waitFor(() => expect((within(rows()[0]).getByRole('button', { name: 'Send now' }) as HTMLButtonElement).disabled).toBe(false));
    expect(notice()).toBeNull();
    expect(rows().map(mark)).toEqual(['Next step']);
    expect(useNotices.getState().notices).toEqual([]);
  });

  it('an answer’s row offers Send now only', () => {
    const { client } = bridge();
    render(<QueueList appSessionId={APP} busy queue={queue([], { steers: [steer(U1, askSteerText('ask-1', [], []))] })} client={client} />);
    expect(within(rows()[0]).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Send now']);
  });

  it('draws a message the engine holds and the queue does not list as Next step with no controls', () => {
    const { client } = bridge();
    useTranscriptStore.setState({
      entries: { [APP]: { rows: [{ id: 'u3', turnId: 't3', at: '2026-09-29T10:00:00.000Z', kind: 'user', messageUuid: U3, text: 'sent now from after the turn', attachments: [], placeholders: [], lines: 1, editable: false, steer: false, dropped: false, unread: true }], state: { index: { messages: new Map() }, turns: new Map() } } as never },
    });
    render(<QueueList appSessionId={APP} busy queue={queue([])} client={client} />);
    const [row] = rows();
    expect(row.getAttribute('data-queue-state')).toBe('handed');
    expect(mark(row)).toBe('Next step');
    expect(within(row).queryAllByRole('button')).toEqual([]);
  });
});

describe('a waiting answer (UX wave U4b, X-049)', () => {
  // an invented async ask of one question with a header, in a turn that has ended and folded
  const LAYOUT: AskQuestion = { id: 'q1', question: 'Which layout should the gallery use?', header: 'Layout', modality: 'choice', options: [{ label: 'Grid' }, { label: 'List' }] };
  const GRID: AskAnswer = { id: 'q1', question: LAYOUT.question, status: 'answered', value: ['Grid'] };
  const asked = (questions: AskQuestion[]) => {
    const b = builder();
    b.turn('u1');
    b.toolUse('toolu_a', 'mcp__maws__ask', { blocking: false, questions });
    b.result('toolu_a', [{ type: 'text', text: JSON.stringify({ status: 'asked', askId: 'toolu_a' }) }]);
    b.text('m1', 0, 'I will go on meanwhile.');
    b.end(['u1']);
    const state = applyEvents(createState(null, null), b.events);
    const rows = rowsOf(state); // the turn folded: the ask's capsule is one of the rows it leaves in view
    expect(rows.some((row) => row.kind === 'ask')).toBe(true);
    useTranscriptStore.setState({ entries: { [APP]: { state, rows } as never } });
  };
  const texts = () => rows().map((row) => row.querySelector('[data-row-text]')?.textContent);

  it('reads "Answer to <header>: <words>" where the window holds the ask under a folded turn, and the question’s own text where it holds none', () => {
    const { client } = bridge();
    // board ticket 711: the host writes the new form, which holds no text the model wrote; without the ask, the bare
    // words and the pick by its place; the question's own text is an earlier build's envelope's
    const view = (content: string) => <QueueList appSessionId={APP} busy queue={queue([], { steers: [steer(U1, content)] })} client={client} />;
    const { rerender } = render(view(askSteerText('toolu_a', [LAYOUT], [GRID])));
    expect(texts()).toEqual(['Answer: option 1']);
    rerender(view(earlierAskSteerText('toolu_a', [LAYOUT], [GRID])));
    expect(texts()).toEqual(['Answer to Which layout should the gallery use?: Grid']);
    asked([LAYOUT]);
    rerender(view(askSteerText('toolu_a', [LAYOUT], [GRID])));
    expect(texts()).toEqual(['Answer to Layout: Grid']);
    expect(mark(rows()[0])).toBe('Next step');
    rerender(view(earlierAskSteerText('toolu_a', [LAYOUT], [GRID])));
    expect(texts()).toEqual(['Answer to Layout: Grid']);
  });
});

// UX wave U1c (the U1c document, Interfaces §G; card 2): a waiting "Approve and retry" reads as the line it becomes, with
// Send now and Delete and no More (an edited grant is no grant); a message that only holds the sentence among other words
// is the person's own message and reads as any message.
describe('a waiting grant’s row', () => {
  const GRANT = consentMessage('command', 'make build');
  const labels = (row: HTMLElement) => within(row).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);

  it('at the next step: “You approved make build”, Next step, Send now and Delete, no More; Delete withdraws the steer', async () => {
    const { client, invoke } = bridge({ 'session.steer.cancel': { ok: true, value: { outcome: 'cancelled' } } });
    render(<QueueList appSessionId={APP} busy queue={queue([], { steers: [steer(U1, GRANT)] })} client={client} />);
    const [row] = rows();
    expect(within(row).getByText('You approved make build')).toBeTruthy();
    expect(mark(row)).toBe('Next step');
    expect(labels(row)).toEqual(['Send now', 'Delete']);
    await userEvent.setup().click(within(row).getByRole('button', { name: 'Delete' }));
    expect(invoke).toHaveBeenCalledWith('session.steer.cancel', { appSessionId: APP, messageUuid: U1 });
  });

  // Decision Log 44: the grant sentence is a grant row only when it is everything the message holds
  it('the exact sentence beside an image is an ordinary message: its own text, More with Edit, and the newest to take', async () => {
    const { client } = bridge();
    const onTakeBack = vi.fn();
    const content = [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBO' } }, { type: 'text', text: GRANT }];
    render(<QueueList appSessionId={APP} busy queue={queue([entry('q-1', { content })])} client={client} onTakeBack={onTakeBack} />);
    const [row] = rows();
    expect(row.querySelector('[data-row-text]')!.textContent).toBe(`[Image #1] ${GRANT}`);
    expect(labels(row)).toEqual(['Send now', 'Delete', 'More']);
    const user = userEvent.setup();
    await user.click(within(row).getByRole('button', { name: 'More' }));
    expect(await screen.findByRole('menuitem', { name: 'Edit' })).toBeTruthy();
    expect(newestToTake(stackRows(queue([entry('q-1', { content })]), new Set(), { unread: [], started: () => false, questions: () => null }))?.key).toBe('q-1');
  });
});

describe('the stack’s text, fold and pause', () => {
  // board ticket 668: a Stop's pause outlives its turn in the host's queue (a stop by an earlier turn, or by another build's
  // host before a handover, with nothing held); a message at the next step is no row the pause holds, so no header says so
  it('says a pause only over a row it holds: a next-step row under a pause that holds nothing draws no header', () => {
    const { client } = bridge();
    for (const entries of [[], [entry('q-run', { state: 'released', messageUuid: U2 })]]) {
      const { unmount } = render(<QueueList appSessionId={APP} busy queue={queue(entries, { paused: true, pauseReason: 'interrupt', steers: [steer(U1, 'look at b too')] })} client={client} />);
      expect(rows().map(mark)).toEqual(['Next step']);
      expect(stack().querySelector('header')).toBeNull();
      expect(stack().textContent).not.toMatch(/Queue paused/);
      unmount();
    }
    render(<QueueList appSessionId={APP} busy queue={queue([entry('q-1')], { paused: true, pauseReason: 'interrupt', steers: [steer(U1, 'look at b too')] })} client={client} />);
    expect(rows().map(mark)).toEqual(['Next step', 'Held']);
    expect(stack().querySelector('header')!.textContent).toBe(`${PAUSED_COPY.interrupt}Resume`);
  });

  it('keeps the uncertain head’s row with Resume, Edit and Delete, and nothing to act on for a submitting sibling', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const now = new Date('2026-09-29T10:00:00.000Z');
    vi.setSystemTime(now);
    const { client, invoke } = bridge();
    const onTakeBack = vi.fn();
    render(<QueueList appSessionId={APP} busy={false} queue={queue([entry('q-u', { uncertain: true }), entry('q-s', { state: 'submitting', submittedAt: now.toISOString() })], { paused: true, pauseReason: 'uncertain' })} client={client} onTakeBack={onTakeBack} />);
    const [uncertain] = rows();
    expect(uncertain.getAttribute('data-queue-state')).toBe('uncertain');
    expect(within(uncertain).getByRole('status').textContent).toBe('May not have been delivered'); // the word cut (C75): the buttons beside it say what to do
    expect(within(uncertain).getAllByRole('button').map((b) => b.textContent)).toEqual(['Resume', 'Edit', 'Delete']);
    expect(screen.queryByText(PAUSED_COPY.uncertain, { exact: false })).toBeNull(); // the row explains the pause, not the header
    expect(screen.queryByText('Sending…')).toBeNull();
    await act(async () => void vi.advanceTimersByTime(300));
    const sending = screen.getByText('Sending…').closest('li')!;
    expect(sending.getAttribute('data-queue-state')).toBe('submitting');
    expect(within(sending).queryAllByRole('button')).toEqual([]);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(within(uncertain).getByRole('button', { name: 'Edit' }));
    expect(onTakeBack).toHaveBeenCalledWith(expect.objectContaining({ kind: 'uncertain', queueId: 'q-u' }));
    await user.click(within(uncertain).getByRole('button', { name: 'Resume' }));
    expect(invoke).toHaveBeenCalledWith('session.queue.setPaused', { appSessionId: APP, paused: false });
  });

  it('renders nothing for a fresh submitting entry, and its row once it has lasted 300 ms', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const now = new Date('2026-09-29T10:00:00.000Z');
    vi.setSystemTime(now);
    const { client } = bridge();
    const { container } = render(<QueueList appSessionId={APP} busy={false} queue={queue([entry('q-s', { state: 'submitting', submittedAt: now.toISOString() })])} client={client} />);
    expect(container.innerHTML).toBe(''); // every Send passes through submitting: no empty box flashes
    await act(async () => void vi.advanceTimersByTime(299));
    expect(container.innerHTML).toBe('');
    await act(async () => void vi.advanceTimersByTime(1));
    expect(stack().textContent).toContain('Sending…');
  });

  // RW6: the words would stand twice, in the message's line and here
  it('leaves a fresh submission to its message’s line while one is on its way, and draws it once no line is', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const now = new Date('2026-09-29T10:00:00.000Z');
    vi.setSystemTime(now);
    const line = { id: 'i-1', kind: 'message' as const, to: APP, machine: null, pressedAt: now.getTime(), stands: 'out' as const, asking: false, hold: null, why: null, code: null, press: 1, hidden: false, after: false, less: false, doubt: false, text: 'message q-s', doc: null, draft: null, messageUuid: null, queueId: null, waitable: false, until: null, back: false, seen: false, request: null, appearance: null, lane: null };
    applyIntent(line);
    standLine(line.id);
    const submitting = (id: string, content: string) => entry(id, { content, state: 'submitting', submittedAt: now.toISOString() });
    const { container, rerender } = render(<QueueList appSessionId={APP} busy={false} queue={queue([submitting('q-s', line.text)])} client={bridge().client} />);
    await act(async () => void vi.advanceTimersByTime(400));
    expect(container.innerHTML).toBe('');
    // the defect: another device's message, out as long, is drawn nowhere while this one still uploads its files
    rerender(<QueueList appSessionId={APP} busy={false} queue={queue([submitting('q-s', line.text), submitting('q-t', 'from the phone')])} client={bridge().client} />);
    await act(async () => void vi.advanceTimersByTime(400));
    expect(within(stack()).getAllByRole('listitem').map((row) => row.textContent)).toEqual([expect.stringContaining('from the phone')]);
    act(() => forgetIntent(line.id));
    expect(stack().textContent).toContain('Sending…');
  });
});

// UC-7 and decision 30: a control that cannot act here is drawn disabled with its sentence
describe('the stack’s refused controls', () => {
  const R = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
  afterEach(() => {
    cleanup(); // before the bridge goes: a mounted row reads it
    useSessions.setState({ listed: new Map(), listedMachines: new Set() });
    delete (window as { maws?: unknown }).maws;
  });

  // UX wave U4b (Interfaces D and G): each control reads the helper with its own label, and the three builds' lists draw
  // three states. Build F's (neither capability): Send now, Edit and Delete closed on a next-step row, and Edit on any
  // other row closed from the first draw (decision 10), its Delete open. Build G's (`rl2.session-acts` alone): Send now
  // closed, the rest open. This build's: all open.
  it('on another machine closes each control with its own sentence by what the machine’s build lists', async () => {
    window.maws = { localMachine: TEST_MACHINE } as never;
    const machineLists = (capabilities: string[]) => {
      resetRemoteSurfaces();
      resetRemoteLaneBStore();
      useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay', capabilities }]);
      useSessions.setState({ listed: new Map([[R, { ...remoteRow(OTHER_MACHINE, 'app-r'), appId: R }]]), listedMachines: new Set([OTHER_MACHINE]) });
    };
    const { client, invoke } = bridge();
    const mount = () => render(<QueueList appSessionId={R} busy queue={queue([entry('q-1', { appSessionId: R })], { steers: [steer(U1, 'remote steer')] })} client={client} />);
    const button = (row: HTMLElement, name: string) => within(row).getByRole('button', { name }) as HTMLButtonElement;
    const editItem = async (row: HTMLElement) => {
      await userEvent.setup().click(within(row).getByRole('button', { name: 'More' }));
      const item = await screen.findByRole('menuitem', { name: 'Edit' });
      const state = [item.getAttribute('aria-disabled') === 'true', accessibleDescription(item) || null];
      await userEvent.setup().keyboard('{Escape}');
      return state;
    };

    machineLists(['rl2.executor.machine']); // build F's
    let view = mount();
    let [next, after] = rows();
    expect([greyed(button(next, 'Send now')), accessibleDescription(button(next, 'Send now'))]).toEqual([true, 'Can’t send now on mini yet. Update MAWS on mini and try again.']);
    expect([greyed(button(next, 'Delete')), accessibleDescription(button(next, 'Delete'))]).toEqual([true, 'Can’t delete on mini yet. Update MAWS on mini and try again.']);
    expect(await editItem(next)).toEqual([true, 'Can’t edit on mini yet. Update MAWS on mini and try again.']);
    expect(greyed(button(after, 'Send now'))).toBe(false);
    expect(greyed(button(after, 'Delete'))).toBe(false);
    expect(await editItem(after)).toEqual([true, TAKE_BACK_WORDS.needsNewer('mini')]);
    view.unmount();

    machineLists(['rl2.executor.machine', SESSION_ACTS_CAPABILITY]); // build G's
    view = mount();
    [next, after] = rows();
    expect([greyed(button(next, 'Send now')), accessibleDescription(button(next, 'Send now'))]).toEqual([true, 'Can’t send now on mini yet. Update MAWS on mini and try again.']);
    expect(greyed(button(next, 'Delete'))).toBe(false);
    expect((await editItem(next))[0]).toBe(false);
    expect((await editItem(after))[0]).toBe(false);
    view.unmount();

    machineLists(['rl2.executor.machine', SESSION_ACTS_CAPABILITY, SEND_NOW_CAPABILITY]); // this build's
    mount();
    [next] = rows();
    expect(greyed(button(next, 'Send now'))).toBe(false);
    expect(greyed(button(next, 'Delete'))).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });

  // the panel's finding 7: a next-step row can outlive its turn (the queue, the status and the lifecycles arrive apart),
  // and its Send now still goes by `session.steer.sendNow`, so its refusal holds whether or not a turn runs
  it('keeps a next-step row’s Send now refused, on another machine and under another build’s host, once no turn runs', async () => {
    window.maws = { localMachine: TEST_MACHINE } as never;
    resetRemoteSurfaces();
    resetRemoteLaneBStore();
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay', capabilities: ['rl2.executor.machine', SESSION_ACTS_CAPABILITY] }]); // build G's
    useSessions.setState({ listed: new Map([[R, { ...remoteRow(OTHER_MACHINE, 'app-r'), appId: R }]]), listedMachines: new Set([OTHER_MACHINE]) });
    const { client, invoke } = bridge();
    const { unmount } = render(<QueueList appSessionId={R} busy={false} queue={queue([], { steers: [steer(U1, 'outlived its turn')] })} client={client} />);
    const remote = within(rows()[0]).getByRole('button', { name: 'Send now' }) as HTMLButtonElement;
    expect(greyed(remote), 'greyed, keeping Tab (ticket 815)').toBe(true);
    expect(accessibleDescription(remote)).toBe('Can’t send now on mini yet. Update MAWS on mini and try again.');
    unmount();
    useHosts.setState({ supervisor: hostStatus({ supervisor: supervisorStatus({ wire: 'w-older' }), matches: 'wire' }) });
    render(<QueueList appSessionId={APP} busy={false} queue={queue([], { steers: [steer(U1, 'outlived its turn')] })} client={client} />);
    const here = within(rows()[0]).getByRole('button', { name: 'Send now' }) as HTMLButtonElement;
    expect(greyed(here), 'greyed, keeping Tab (ticket 815)').toBe(true);
    expect(accessibleDescription(here)).toBe(HOST_UPDATING);
    expect(invoke).not.toHaveBeenCalled();
  });
});

// UX wave U4b (decision 13; Interfaces E): "The agent has already read this message" is said only where the session's
// record says so. A Delete answered `already_started`, or refused because the session is not running on its machine,
// reads the record once from the row's time; any other refusal is said as a toast in main's words.
describe('what a Delete says', () => {
  const STARTED = { id: 'ev-started', sessionId: 'eng-1', at: '2026-09-29T09:50:01.000Z', seq: 1, agentId: null, parentToolUseId: null, kind: 'command.lifecycle', commandUuid: U1, state: 'started' };
  const deleteOn = async (answers: Record<string, unknown>) => {
    const { client, invoke } = bridge(answers);
    const view = render(<QueueList appSessionId={APP} busy queue={queue([], { steers: [steer(U1, 'gone already')] })} client={client} />);
    await userEvent.setup().click(within(rows()[0]).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect((within(rows()[0]).getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(false));
    return { invoke, view };
  };
  const ALREADY = { 'session.steer.cancel': { ok: true, value: { outcome: 'already_started' } } };
  const NOT_LIVE = { 'session.steer.cancel': { ok: false, error: { code: 'internal', message: 'Not taken back: the session isn’t running on mini', issues: { refusal: 'not-live' } } } };

  it.each([
    ['already_started, the record says read: the line', ALREADY, { ok: true, value: { events: [STARTED], complete: true } }, STACK_WORDS.readAlready],
    ['already_started, the record says nothing of it: nothing', ALREADY, { ok: true, value: { events: [], complete: true } }, null],
    ['not running there, the record says read: the line', NOT_LIVE, { ok: true, value: { events: [STARTED], complete: true } }, STACK_WORDS.readAlready],
  ])('%s', async (_name, cancel, history, line) => {
    const { invoke } = await deleteOn({ ...cancel, 'session.promptHistory': history });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('session.promptHistory', { appSessionId: APP, since: steer(U1, '').createdAt }));
    await waitFor(() => expect(notice()).toBe(line));
    expect(invoke.mock.calls.filter(([name]) => name === 'session.promptHistory')).toHaveLength(1);
    expect(useNotices.getState().notices).toEqual([]); // no toast
  });

  it('any other refusal is said as a toast, and the record is not read', async () => {
    const { invoke } = await deleteOn({ 'session.steer.cancel': { ok: false, error: { code: 'host_unavailable', message: 'Not taken back: mini doesn’t answer', issues: { refusal: 'offline' } } } });
    await waitFor(() => expect(useNotices.getState().notices.map((n) => n.text)).toEqual(['Not taken back: mini doesn’t answer']));
    expect(invoke.mock.calls.map(([name]) => name)).toEqual(['session.steer.cancel']);
    expect(notice()).toBeNull();
  });
});

// UX wave U4b, M3's conditional step (decision 15; the Decision Log's line on the probe's result): while a turn runs, Send
// now on an after-the-turn row is a promote at `next` and then, with the uuid the promote answered, the engine's send-now.
// The order is the rule: the request written before the frame answers `nothing_waiting` and moves nothing
// (spikes/protocol-probe/findings-uxwave-u4b-send-now-early.txt, reqfirst). Everywhere else it is today's promote at `now`.
describe('Send now on an after-the-turn row while a turn runs', () => {
  const running = (id: AppSessionId) => useSessions.setState({ engine: new Map([[id, status(id, { engineState: 'running', turn: humanTurn })]]) });
  afterEach(() => {
    cleanup();
    useSessions.setState({ engine: new Map(), listed: new Map(), listedMachines: new Set() });
    delete (window as { maws?: unknown }).maws;
  });
  const NEXT = { appSessionId: APP, queueId: 'q-1', priority: 'next' };

  it('promotes it at the next step, and only once the promote answered its uuid sends that uuid now; never a promote at `now`', async () => {
    running(APP);
    let promoted!: (value: unknown) => void;
    const { client, invoke } = bridge({ 'session.queue.promote': new Promise((resolve) => (promoted = resolve)), 'session.steer.sendNow': { ok: true, value: { outcome: 'delivering' } } });
    render(<QueueList appSessionId={APP} busy queue={queue([entry('q-1')], { steers: [steer(U1, 'waits at the next step')] })} client={client} />);
    await userEvent.setup().click(within(rows()[1]).getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    expect(invoke.mock.calls).toEqual([['session.queue.promote', NEXT]]); // held open: nothing else yet
    await act(async () => promoted({ ok: true, value: { messageUuid: U2 } }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke.mock.calls).toEqual([['session.queue.promote', NEXT], ['session.steer.sendNow', { appSessionId: APP, messageUuid: U2 }, { pressedAt: expect.any(Number) }]]);
  });

  it('a promote refused, or answering no uuid, sends nothing now: the refusal is said as today', async () => {
    running(APP);
    const refused = bridge({ 'session.queue.promote': { ok: false, error: { code: 'internal', message: 'entry is in flight' } } });
    const view = render(<QueueList appSessionId={APP} busy queue={queue([entry('q-1')])} client={refused.client} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(useNotices.getState().notices.map((n) => n.text)).toEqual(['entry is in flight']));
    expect(refused.invoke.mock.calls).toEqual([['session.queue.promote', NEXT]]);
    view.unmount();
    const unnamed = bridge(); // the promote answers `{ messageUuid: null }`
    render(<QueueList appSessionId={APP} busy queue={queue([entry('q-1')])} client={unnamed.client} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Send now' }) as HTMLButtonElement).disabled).toBe(false));
    expect(unnamed.invoke.mock.calls).toEqual([['session.queue.promote', NEXT]]);
  });

  it('a send-now that fails after the promote is said as any Send now’s failure, and nothing more is invoked: the message stays waiting at the next step', async () => {
    running(APP);
    const { client, invoke } = bridge({ 'session.queue.promote': { ok: true, value: { messageUuid: U2 } }, 'session.steer.sendNow': { ok: false, error: { code: 'internal', message: 'Not sent now: mini doesn’t answer' } } });
    render(<QueueList appSessionId={APP} busy queue={queue([entry('q-1')], { steers: [steer(U1, 'waits at the next step')] })} client={client} />);
    await userEvent.setup().click(within(rows()[1]).getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(useNotices.getState().notices.map((n) => n.text)).toEqual(['Not sent now: mini doesn’t answer']));
    await waitFor(() => expect((within(rows()[1]).getByRole('button', { name: 'Send now' }) as HTMLButtonElement).disabled).toBe(false));
    expect(invoke.mock.calls).toEqual([['session.queue.promote', NEXT], ['session.steer.sendNow', { appSessionId: APP, messageUuid: U2 }, { pressedAt: expect.any(Number) }]]); // no rollback, no interrupt, no second promote
    expect(screen.queryByText('Sending…')).toBeNull();
    expect(notice()).toBeNull();
  });

  it('is today’s promote at `now` with no turn running, in a paused queue, under an engine host of another build, and on a machine that does not list `rl2.send-now`', async () => {
    const press = async (appSessionId: AppSessionId, busy: boolean, over: Partial<SessionQueue> = {}) => {
      const { client, invoke } = bridge();
      const view = render(<QueueList appSessionId={appSessionId} busy={busy} queue={queue([entry('q-1', { appSessionId })], over)} client={client} />);
      await userEvent.setup().click(screen.getByRole('button', { name: 'Send now' }));
      await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
      view.unmount();
      return invoke.mock.calls;
    };
    const NOW = (appSessionId: AppSessionId) => [['session.queue.promote', { appSessionId, queueId: 'q-1', priority: 'now' }]];
    expect(await press(APP, false), 'no turn running').toEqual(NOW(APP));
    running(APP);
    expect(await press(APP, false, { paused: true, pauseReason: 'user' }), 'a paused queue').toEqual(NOW(APP));
    useHosts.setState({ supervisor: hostStatus({ supervisor: supervisorStatus({ wire: 'w-older' }), matches: 'wire' }) });
    expect(await press(APP, true), 'an engine host of another build').toEqual(NOW(APP));
    useHosts.setState({ supervisor: hostStatus() });
    const R = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    window.maws = { localMachine: TEST_MACHINE } as never;
    resetRemoteSurfaces();
    resetRemoteLaneBStore();
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay', capabilities: ['rl2.executor.machine', SESSION_ACTS_CAPABILITY] }]);
    useSessions.setState({ listed: new Map([[R, { ...remoteRow(OTHER_MACHINE, 'app-r'), appId: R }]]), listedMachines: new Set([OTHER_MACHINE]) });
    running(R);
    expect(await press(R, true), 'a machine of build G').toEqual(NOW(R));
  });
});
