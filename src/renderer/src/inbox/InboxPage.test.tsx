// The Inbox as the window draws it, over the window's own stores and a client the test answers: an old address of the
// board, a question answered where it stands, a task closed there, the kinds and the projects, and a service that is away.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId, RequestId, ToolUseId } from '@shared/graph/ids';
import type { AttentionItem } from '@shared/graph/attention';
import type { FiledMessage, InboxPlace } from '@shared/messages/model';
import { sheetItemsOf } from '@shared/attention/sheet-item';
import { addressOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { digest, item, project, record } from '../../../../test/support/builders';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { DestinationPage } from '../destination/DestinationPage';
import { LANE_A_WORDS } from '../session/controls/lane-a';
import { SessionSheet } from '../sheet';
import { CLASH, sheetOf } from '../sheet/test-support/questions';
import { connectAnswers, useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { connectSheets, resetSheetStore } from '../stores/sheet';
import { resetTaskBoardStore, useTaskBoard } from '../stores/task-board';
import { useSessionSheet } from '../tools/sheet/use-session-sheet';
import { PIN_LIST, pinTask } from '../task-board/test-support/pin';
import { preloadOf } from '../test-support/preload-of';
import { resetShellStores } from '../test-support/shell-stores';
import { InboxRow } from './InboxRow';
import { useInboxLeft } from './left';
import { connectInboxMessages } from './messages-store';
import { connectInboxWaiting } from './waiting';

vi.mock('../transcript/view/markdown/Markdown', () => ({ Markdown: ({ markdown }: { markdown: string }) => <div>{markdown}</div> }));

const ASKS = at('asks' as AppSessionId);
const STOPPED = at('stopped' as AppSessionId);
const ORCHARD = at('p-orchard' as ProjectId);
const T = new Date(Date.now() - 3_600_000).toISOString();
const MODEL = sheetOf([CLASH]);
const told: FiledMessage = { id: '7', project: 'sm-orchard', kind: 'message', session: { id: 'eng', app: ASKS, title: 'asks' }, at: T, text: 'The crop is in.', choices: [], unread: true, answer: null, open: null };
const KEPT: InboxPlace = { id: 'sm-orchard', name: 'orchard', folder: null, unread: 1, lastAt: T, stamp: '1' };

const option = (label: string) => ({ label, description: null, preview: null });
const REQUEST = { kind: 'question.requested', id: 'e1', sessionId: 's1', at: T, seq: null, agentId: null, parentToolUseId: null, requestId: 'r1', toolUseId: 'toolu_1', questions: [{ question: 'Which crates?', header: 'Crates', options: [option('Wood'), option('Card')], multiSelect: true }, { question: 'What goes on them?', header: 'Label', options: [], multiSelect: false }] };

let fake: FakeClient;
let offs: (() => void)[];
const questions = () => sheetItemsOf(ASKS, MODEL).map((one) => ({ ...one, id: addressOf(TEST_MACHINE, one.id) }));
const attention = (...items: AttentionItem[]) => act(() => useAttention.getState().applySnapshot(items, TEST_MACHINE));
const tasks = [pinTask({ id: 't1', title: 'Pay the invoice', class: 'blocking', deferred: null, updated: false }), pinTask({ id: 't2', title: 'Water the trees', class: 'needed', deferred: null, updated: false })];
const board = (open = tasks) => act(() => useTaskBoard.setState({ state: { on: true, seq: 1, counts: null, why: null, wakesMaws: false }, open, live: 1, board: { ok: true, board: { ...PIN_LIST, tasks: open } }, marks: { board: { at: 1, fresh: 1 }, closed: null, tasks: {} } }));
const taskLine = (id: string) => document.querySelector<HTMLElement>(`[data-inbox-item="task:${id}"]`);
const page = () => document.querySelector<HTMLElement>('[data-inbox]')!;
const press = (name: string | RegExp, root = page()) => fireEvent.click(within(root).getByRole('button', { name }));

beforeEach(() => {
  resetShellStores();
  resetTaskBoardStore();
  resetSheetStore();
  useInboxLeft.setState({ project: null, kind: 'all', projects: false });
  useSessions.setState({
    loaded: true,
    projects: new Map([[ORCHARD, project(ORCHARD, 0, { name: 'orchard', directory: '/code/orchard', org: { key: 'remote:example.org/orchard' as OrgKey, name: 'orchard', source: 'remote', smnsId: 'sm-orchard' } })]]),
    records: new Map([[ASKS, record(ASKS, { projectId: ORCHARD, title: { text: 'Plan the harvest', source: 'user' } })], [STOPPED, record(STOPPED, { title: { text: 'Fix the pump', source: 'user' } })]]),
    digests: new Map([[ASKS, digest(ASKS)], [STOPPED, digest(STOPPED)]]),
  });
  fake = fakeClient({
    'sheet.list': { sessions: [{ session: MODEL.session, appSessionId: ASKS, title: null, live: true, seq: 1, open: 1, queued: 0, pending: 0, hidden: 0, oldestAskedAt: T, unreadable: false }], door: { known: false } },
    'sheet.read': { model: MODEL, door: { known: false } },
    'attention.request': { event: REQUEST },
    'messages.overview': { projects: [KEPT] },
    'messages.list': ({ of }: { of: string }) => ({ messages: of === 'unread' ? [told] : [], more: false }),
  });
  window.maws = preloadOf(fake);
  offs = [connectSheets(fake.client), connectInboxWaiting(TEST_MACHINE), connectInboxMessages(fake.client, () => true)];
});
afterEach(() => {
  cleanup();
  for (const off of offs) off();
  resetSheetStore();
});

async function opened(task: string | null = null) {
  act(() => useLayout.getState().openDestination({ kind: 'taskBoard', task }));
  render(<><InboxRow /><DestinationPage /></>);
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 100))));
}

describe('the list', () => {
  it('has what waits over the messages, and the row the two counts of them', async () => {
    attention(...questions(), item(STOPPED, 'permission', T, { summary: 'Run the pump test' }));
    board();
    await opened();
    expect(document.querySelectorAll('[data-inbox-item]')).toHaveLength(4);
    expect(document.querySelector('[data-inbox-row] [data-inbox-waiting]')!.textContent).toBe('4');
    expect(document.querySelector('[data-inbox-row] [data-inbox-unread]')!.textContent).toBe('1');
    expect(page().textContent).toContain('The crop is in.');
    press(/^Questions/);
    expect([...document.querySelectorAll('[data-inbox-kind]')].map((card) => card.getAttribute('data-inbox-kind')).sort()).toEqual(['questions', 'stopped']);
    press(/^orchard/);
    expect([...document.querySelectorAll('[data-inbox-kind]')].map((card) => card.getAttribute('data-inbox-kind')), 'the project’s alone, under the kind chosen').toEqual(['questions']);
  });

  it('shares a question’s draft with the session’s own sheet, both ways', async () => {
    attention(...questions());
    function Side() {
      const sheet = useSessionSheet(ASKS);
      return <aside>{sheet.shown === 'sheet' && <SessionSheet {...sheet.mount} density="full" />}</aside>;
    }
    await opened();
    render(<Side />);
    const field = (root: Element | null) => within(root as HTMLElement).getByRole<HTMLTextAreaElement>('textbox');
    await waitFor(() => expect(field(document.querySelector('aside'))).not.toBeNull());
    fireEvent.change(field(page()), { target: { value: 'the earlier' } });
    expect(field(document.querySelector('aside')).value).toBe('the earlier');
    fireEvent.change(field(document.querySelector('aside')), { target: { value: 'the earlier one' } });
    expect(field(page()).value).toBe('the earlier one');
  });

  it('closes a task where it stands, and counts it no more', async () => {
    board();
    await opened();
    press('Done', taskLine('t2')!);
    expect((fake.invoked('taskBoard.act') as { lines: string[] }[])[0]!.lines[0]).toContain('t2');
    board([tasks[0]!]);
    await waitFor(() => expect(document.querySelector('[data-inbox-row] [data-inbox-waiting]')!.textContent).toBe('1'));
  });

  it('draws three of the tasks that hold nothing up, and the rest for as long as the list stands', async () => {
    board(['1', '2', '3', '4', '5'].map((n) => pinTask({ id: `t${n}`, title: `Task ${n}`, class: 'needed', createdAt: `2026-12-0${n}T10:00:00.000Z`, deferred: null, updated: false })));
    await opened();
    const lines = () => [...document.querySelectorAll('[data-inbox-item]')].map((card) => card.getAttribute('data-inbox-item'));
    expect(lines()).toEqual(['task:t5', 'task:t4', 'task:t3']);
    press('Show 2 more tasks');
    expect(lines()).toEqual(['task:t5', 'task:t4', 'task:t3', 'task:t2', 'task:t1']);
    expect(document.activeElement?.closest('[data-inbox-item]')?.getAttribute('data-inbox-item')).toBe('task:t2');
    press(/^Questions/);
    press(/^All$/);
    expect(lines()).toHaveLength(3);
  });

  describe('a question on no sheet', () => {
    const ASKED = item(ASKS, 'async_input', T, { id: at('lane-a:1' as never), summary: 'Which crates?', request: { requestId: 'r1' as RequestId, toolUseId: 'toolu_1' as ToolUseId, taskId: null, agentId: null } });
    const card = () => document.querySelector<HTMLElement>('[data-ask]')!;
    const words = () => within(card()).getByRole<HTMLTextAreaElement>('textbox', { name: 'Your answer to Label' });
    const settle = async () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 100))));
    let sent: unknown[];
    let answered: Awaited<ReturnType<Parameters<typeof connectAnswers>[0]['send']>>;
    beforeEach(async () => {
      sent = [];
      answered = { ok: true, value: { outcome: 'delivered' } };
      // what is drawn is in sight
      vi.stubGlobal('IntersectionObserver', class {
        constructor(private readonly told: IntersectionObserverCallback) {}
        observe(target: Element) { this.told([{ target, isIntersecting: true } as IntersectionObserverEntry], this as never); }
        unobserve() {}
        disconnect() {}
      });
      offs.push(() => vi.unstubAllGlobals());
      offs.push(connectAnswers({ send: (_item, answer) => (sent.push(answer), Promise.resolve(answered)), terminalOnly: () => false, reload: () => {}, unconfirmedWords: () => null }));
      act(() => useAttention.setState({ receipts: new Map() }));
      attention(ASKED);
      await opened();
      await waitFor(() => expect(card()).not.toBeNull());
      fireEvent.change(words(), { target: { value: 'The year' } });
    });

    it('counts its questions, keeps what was written while the page is away, and is answered in one', async () => {
      expect(document.querySelector('[data-inbox-row] [data-inbox-waiting]')!.textContent).toBe('2');
      press(/^Messages/);
      press(/^Questions/);
      expect(words().value).toBe('The year');
      for (const name of ['Card', 'Wood']) fireEvent.click(within(card()).getByRole('checkbox', { name }));
      press('Send answer');
      attention(); // the request leaves its list with the answer, before the list here is made anew
      expect(card().getAttribute('data-ask-standing')).toMatch(/^sen/);
      await settle();
      expect(document.querySelector('[data-settled]')).not.toBeNull();
      expect(card()).toBeNull();
      expect(sent).toEqual([{ kind: 'question', answers: { 'Which crates?': 'Wood, Card', 'What goes on them?': 'The year' } }]);
    });

    it('says of an answer that was not confirmed, asked again, that it was not, with its words', async () => {
      press('Send answer');
      attention();
      await settle();
      attention(ASKED);
      await waitFor(() => expect(card()?.getAttribute('data-ask-standing')).toBe('unsure'));
      expect(words().value).toBe('The year');
    });

    it('recognises the chat’s answer even where the Inbox would trim its words and sort its choices', async () => {
      for (const name of ['Card', 'Wood']) fireEvent.click(within(card()).getByRole('checkbox', { name }));
      fireEvent.change(words(), { target: { value: 'The year\n' } });
      await act(async () => {
        await useAttention.getState().deliver(ASKED, { kind: 'question', answers: { 'Which crates?': 'Card, Wood', 'What goes on them?': 'The year\n' } });
      });
      expect(card().getAttribute('data-ask-standing')).toBe('sent');
      expect(card().textContent).toContain('Card, Wood');
    });

    it('the chat’s Retry sends the saved answer, not the edit that stays here unsent', async () => {
      answered = { ok: true, value: { outcome: 'write_failed' } };
      press('Send answer');
      await settle();
      const entry = useAttention.getState().deliveries.get(ASKED.id);
      if (entry?.phase !== 'failed' || !entry.answer) throw new Error('No retry');
      fireEvent.change(words(), { target: { value: 'The month' } });
      answered = { ok: true, value: { outcome: 'delivered' } };
      await act(async () => { await useAttention.getState().deliver(ASKED, entry.answer!, entry.presented); });
      attention();
      await settle();
      expect(card()?.getAttribute('data-ask-standing')).toBe('gone');
      expect(card().textContent).toContain('The month');
    });

    it('a dismissal too late for an empty card proves neither an answer nor a dismissal', async () => {
      fireEvent.change(words(), { target: { value: '' } });
      answered = { ok: true, value: { outcome: 'not_pending' } };
      press('Dismiss');
      attention();
      await settle();
      expect(card()?.getAttribute('data-ask-standing')).toBe('gone');
    });

    it('does not leave a question disabled by a refusal after it comes back', async () => {
      answered = { ok: true, value: { outcome: 'not_pending' } };
      press('Send answer');
      attention();
      await settle();
      attention(ASKED);
      await waitFor(() => expect(card()?.getAttribute('data-ask-standing')).toBe('open'));
      expect(words().value).toBe('The year');
    });

    it('does not say that an answer was not sent which the session may have taken, on a card drawn anew', async () => {
      answered = { ok: false, error: { code: 'internal', message: LANE_A_WORDS.unknownAnswer, issues: { unknown: 'timeout' } } };
      press('Send answer');
      await settle();
      press(/^Messages/);
      press(/^Questions/);
      attention();
      await settle();
      expect(card().getAttribute('data-ask-standing')).toBe('closed-unsure');
    });

    it('keeps what was written after an answer the session then took', async () => {
      press('Send answer');
      attention();
      await settle();
      attention(ASKED);
      await waitFor(() => expect(card()?.getAttribute('data-ask-standing')).toBe('unsure'));
      fireEvent.change(words(), { target: { value: 'The month' } });
      attention();
      await settle();
      expect(card().getAttribute('data-ask-standing')).toBe('gone');
      expect(card().textContent).toContain('The month');
    });

    it('is answered in the dialog its terminal opened for it, which stands for both', async () => {
      const dialog = { ...ASKED, kind: 'question' as const, id: at('lane-a:2' as never), createdAt: new Date(Date.parse(T) + 60_000).toISOString() };
      attention(ASKED, dialog);
      const inDialog = () => document.querySelector<HTMLElement>(`[data-ask="${dialog.id}"]`)!;
      await waitFor(() => expect(inDialog()).not.toBeNull());
      expect(document.querySelector('[data-settled]')?.textContent).toContain('The year');
      const field = within(inDialog()).getByRole<HTMLTextAreaElement>('textbox', { name: 'Your answer to Label' });
      expect(field.value).toBe('');
      fireEvent.change(field, { target: { value: 'The month' } });
      press('Send answer', inDialog());
      await settle();
      expect(sent).toHaveLength(1);
    });

    it('says that what was written was not sent, where it was answered in its terminal', async () => {
      attention();
      await settle();
      expect(card().getAttribute('data-ask-standing')).toBe('gone');
      expect(card().textContent).toContain('The year');
    });
  });

  it('opens a stopped session at what it stopped at', async () => {
    attention(item(STOPPED, 'permission', T, { summary: 'Run the pump test' }));
    await opened();
    const card = document.querySelector<HTMLElement>('[data-inbox-kind="stopped"]')!;
    expect(card.textContent).toContain('Run the pump test');
    fireEvent.click(within(card).getAllByRole('button', { name: 'Open Fix the pump' })[0]!);
    expect(useLayout.getState().destination).toBeNull();
  });
});

describe('the board in it', () => {
  it('opens at the task of an address an earlier version stored, under Tasks, and goes back to the list it left', async () => {
    board();
    await opened('t2');
    expect(within(page()).getByRole('button', { name: /^Tasks/ }).getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-task-card="t2"]')).not.toBeNull();
    press('Back');
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: null });
    expect(taskLine('t1')).not.toBeNull();
  });

  it('lists a task that names no project under its session’s, as the count has it', async () => {
    const own = pinTask({ id: 't1', title: 'Pay the invoice', class: 'blocking', deferred: null, updated: false, project: null });
    board([{ ...own, target: { ...own.target, session: useSessions.getState().records.get(ASKS)!.engineSessionId! } }]);
    await opened();
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 100))));
    press(/^orchard/);
    press(/^Tasks/);
    expect(document.querySelector('[data-task-row="t1"]')).not.toBeNull();
  });

  it('offers no Tasks where the board is off and no other Mac has any', async () => {
    act(() => useTaskBoard.setState({ state: { on: false } }));
    act(() => useInboxLeft.setState({ kind: 'tasks' }));
    await opened();
    expect(screen.queryByRole('button', { name: /^Tasks/ })).toBeNull();
    expect(page().textContent).toContain('The crop is in.');
  });
});

it('does not say that nothing waits before it was read what does', async () => {
  for (const off of offs.splice(2)) off();
  fake = fakeClient({ 'messages.overview': { projects: [] }, 'messages.list': { messages: [], more: false } });
  offs.push(connectInboxMessages(fake.client, () => true));
  act(() => useTaskBoard.setState({ state: { on: false } }));
  await opened();
  expect(page().textContent).toContain('Still reading');
  attention();
  expect(page().textContent).toContain('Nothing waits');
});

it('says that the messages could not be read, and still has what waits', async () => {
  for (const off of offs.splice(2)) off();
  offs.push(connectInboxMessages({ ...fake.client, invoke: () => Promise.reject(new Error('no such command')) }, () => true));
  attention(...questions());
  await opened();
  expect(page().textContent).toContain('Messages could not be read');
  expect(document.querySelectorAll('[data-inbox-item]')).toHaveLength(1);
});
