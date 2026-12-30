// The Questions part over the window's own stores and a client the test answers: the session's own sheet, one session after
// another, and a question on no sheet, whose words are never lost and whose fate is said as it is known.
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, AttentionId, ProjectId, RequestId, ToolUseId } from '@shared/graph/ids';
import type { AttentionItem } from '@shared/graph/attention';
import { sheetItemsOf } from '@shared/attention/sheet-item';
import { addressOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { SheetModel } from '@shared/sheet/model';
import { fakeClient } from '../../../../../test/support/fake-client';
import { digest, item, project, record, remoteRow } from '../../../../../test/support/builders';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { registerSlot, resetSlots } from '../../app/slots';
import { connectInboxWaiting } from '../../inbox/waiting';
import { LANE_A_WORDS } from '../../session/controls/lane-a';
import { SessionSheet } from '../../sheet';
import { CLASH, NOTICES, sheetOf } from '../../sheet/test-support/questions';
import { connectAnswers, useAttention } from '../../stores/attention';
import { useMachines } from '../../stores/machines';
import { useSessions } from '../../stores/sessions';
import { connectSheets, resetSheetStore } from '../../stores/sheet';
import { preloadOf } from '../../test-support/preload-of';
import { resetShellStores } from '../../test-support/shell-stores';
import { useSessionSheet } from '../../tools/sheet/use-session-sheet';
import { FleetPage } from '../FleetPage';
import { useFleetLeft, type Part } from '../left';

vi.mock('../../transcript/view/markdown/Markdown', () => ({ Markdown: ({ markdown }: { markdown: string }) => <div>{markdown}</div> }));

const [ASKS, NEXT] = [at('asks' as AppSessionId), at('next' as AppSessionId)];
const ORCHARD = at('p-orchard' as ProjectId);
const T = new Date(Date.now() - 3_600_000).toISOString();
const LATER = new Date(Date.now() - 1_800_000).toISOString();
const OF_ASKS = sheetOf([CLASH]);
const OF_NEXT: SheetModel = { ...sheetOf([{ ...NOTICES, askedAt: LATER }]), session: '5eed0000-0000-4000-8000-0000000000bb' };
const option = (label: string) => ({ label, description: null, preview: null });
const REQUEST = { kind: 'question.requested', id: 'e1', sessionId: 's1', at: T, seq: null, agentId: null, parentToolUseId: null, requestId: 'r1', toolUseId: 'toolu_1', questions: [{ question: 'Which crates?', header: 'Crates', options: [option('Wood'), option('Card')], multiSelect: true }, { question: 'What goes on them?', header: 'Label', options: [], multiSelect: false }] };

const LOCAL: MachineState = { ref: TEST_MACHINE, name: 'MacBook', local: true, state: 'up', since: T, generation: 0 };

let offs: (() => void)[];
let puts: { session: string; lines: { id: string }[] }[];
const onSheet = (id: AppSessionId, model: SheetModel) => sheetItemsOf(id, model).map((one) => ({ ...one, id: addressOf(TEST_MACHINE, one.id) }));
const BOTH = () => [...onSheet(ASKS, OF_ASKS), ...onSheet(NEXT, OF_NEXT)];
const attention = (...items: AttentionItem[]) => act(() => useAttention.getState().applySnapshot(items, TEST_MACHINE));
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 100))));
const show = (part: Part) => act(() => useFleetLeft.setState({ part }));
const lines = () => [...document.querySelectorAll('[data-asking]')].map((line) => line.textContent);
const asked = () => document.querySelector<HTMLElement>('[data-asked]')!;
const key = (name: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.activeElement!, { key: name, ...init });

beforeEach(() => {
  resetShellStores();
  resetSheetStore();
  useFleetLeft.setState(useFleetLeft.getInitialState(), true);
  useFleetLeft.setState({ part: 'questions' });
  useMachines.setState({ machines: new Map(), named: new Map() });
  useMachines.getState().applyRoster([LOCAL]);
  useSessions.setState({
    loaded: true,
    projects: new Map([[ORCHARD, project(ORCHARD, 0, { name: 'orchard', directory: '/code/orchard', org: { key: 'remote:example.org/orchard' as OrgKey, name: 'orchard', source: 'remote', smnsId: 'sm-orchard' } })]]),
    records: new Map([[ASKS, record(ASKS, { projectId: ORCHARD, title: { text: 'Plan the harvest', source: 'user' } })], [NEXT, record(NEXT, { projectId: ORCHARD, title: { text: 'Fix the pump', source: 'user' } })]]),
    digests: new Map([[ASKS, digest(ASKS)], [NEXT, digest(NEXT)]]),
  });
  puts = [];
  const summary = (model: SheetModel, appSessionId: AppSessionId) => ({ session: model.session, appSessionId, title: null, live: true, seq: 1, open: 1, queued: 0, pending: 0, hidden: 0, oldestAskedAt: T, unreadable: false });
  const fake = fakeClient({
    'sheet.list': { sessions: [summary(OF_ASKS, ASKS), summary(OF_NEXT, NEXT)], door: { known: false } },
    'sheet.read': ({ session }: { session: string }) => ({ model: session === OF_NEXT.session ? OF_NEXT : OF_ASKS, door: { known: false } }),
    'sheet.put': (put: (typeof puts)[number]) => (puts.push(put), { ok: true, results: [] }),
    'attention.request': { event: REQUEST },
    'messages.overview': { projects: [], sessions: [] },
    'messages.list': { messages: [], more: false },
  });
  window.maws = preloadOf(fake);
  offs = [connectSheets(fake.client), connectInboxWaiting(TEST_MACHINE)];
});
afterEach(() => {
  cleanup();
  for (const off of offs) off();
  resetSheetStore();
});

async function opened() {
  render(<FleetPage task={null} />);
  await settle();
}

describe('the sessions’ sheets', () => {
  it('says of questions on a machine that is away why it is: that it doesn’t answer, or what is done to it from here', async () => {
    const mini = { ref: OTHER_MACHINE, name: 'mini', local: false, state: 'down', since: T, generation: 1 } as const;
    const said = () => [...document.querySelectorAll('p')].map((line) => line.textContent).filter((line) => line.includes('more waits'));
    attention();
    act(() => useMachines.getState().applyRoster([LOCAL, mini]));
    const there = addressOf(OTHER_MACHINE, 'far' as AppSessionId);
    act(() => {
      useSessions.setState({ listed: new Map([[there, { ...remoteRow(OTHER_MACHINE, 'far'), appId: there } as never]]) });
      useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [{ ...item(there, 'permission', T), id: addressOf(OTHER_MACHINE, 'one' as AttentionId) }], greyed: true } as never);
    });
    await opened();
    await waitFor(() => expect(new Set(said())).toEqual(new Set(['1 more waits on mini, which doesn’t answer.'])));
    const upkeep = { act: 'update', at: new Date().toISOString(), to: null, stands: 'going', build: null, quiet: null, until: null } as const;
    act(() => useMachines.getState().applyRoster([LOCAL, { ...mini, upkeep }]));
    await waitFor(() => expect(new Set(said())).toEqual(new Set(['1 more waits on mini, which is being updated.'])));
  });

  it('goes from one session’s to the next’s by keys, and after a Send', async () => {
    attention(...BOTH());
    await opened();
    expect(lines()).toEqual([expect.stringMatching(/^Plan the harvest1/), expect.stringMatching(/^Fix the pump1/)]);
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Keep the earlier sailing'));
    key('ArrowRight');
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Tidal restrictions'));
    key('ArrowLeft');
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Keep the earlier sailing'));
    key('Enter');
    key('Enter', { metaKey: true });
    await waitFor(() => expect(asked().getAttribute('aria-label')).toBe('Fix the pump'));
    await waitFor(() => expect(puts.map(({ lines: sent }) => sent.map(({ id }) => id)), 'the Send is made though its sheet has gone').toEqual([['q4']]));
  });

  it('leaves the sheet under the person’s hands when it is answered elsewhere, and its draft is the session’s own', async () => {
    function Side() {
      const sheet = useSessionSheet(ASKS);
      return <aside>{sheet.shown === 'sheet' && <SessionSheet {...sheet.mount} density="full" />}</aside>;
    }
    attention(...BOTH());
    await opened();
    render(<Side />);
    const field = (root: Element) => within(root as HTMLElement).getByRole<HTMLTextAreaElement>('textbox');
    await waitFor(() => expect(field(document.querySelector('aside')!)).not.toBeNull());
    fireEvent.change(field(asked()), { target: { value: 'the earlier' } });
    expect(field(document.querySelector('aside')!).value).toBe('the earlier');
    attention(...onSheet(NEXT, OF_NEXT));
    await settle();
    expect(asked().getAttribute('aria-label')).toBe('Plan the harvest');
    expect(field(asked()).value).toBe('the earlier');
    expect(lines()).toHaveLength(2);
  });
});

it('comes to the card of a session stopped at a permission without its keys, and puts no other request under the person’s hands', async () => {
  registerSlot('requestCard', ({ item: { id } }) => <button type="button" data-request={id}>Allow once</button>);
  const permission = (id: string) => item(NEXT, 'permission', LATER, { id: at(id as never), summary: 'Run the pump test' });
  attention(...onSheet(ASKS, OF_ASKS), permission('first'));
  await opened();
  await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('radio'));
  key('ArrowRight');
  await waitFor(() => expect(asked().getAttribute('aria-label')).toBe('Fix the pump'));
  expect(document.querySelector('[data-request]')).not.toBeNull();
  expect(document.activeElement?.hasAttribute('data-sheet-step'), 'beside the card, whose own keys ↩ and ⌘↩ allow').toBe(true);
  attention(...onSheet(ASKS, OF_ASKS), permission('second'));
  await settle();
  expect(document.querySelector('[data-request]')).toBeNull();
  fireEvent.click(within(asked()).getByRole('button', { name: 'Show it' }));
  expect(document.querySelector('[data-request]')?.getAttribute('data-request')).toBe(at('second' as never));
  resetSlots();
});

it('does not say that nothing asks before it was read what does', async () => {
  await opened();
  expect(document.body.textContent).toContain('Still reading');
  attention();
  await settle();
  expect(document.body.textContent).toContain('No question waits');
});

it('does not say it either while a machine hasn’t reported: it names the machine, then what it asks', async () => {
  const mini = { ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up' as const, since: T, generation: 1, owner: true };
  const REMOTE = addressOf(OTHER_MACHINE, 'far') as AppSessionId;
  const text = () => document.body.textContent;
  const says = (...items: AttentionItem[]) => act(() => useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items, greyed: false, reported: true }));
  act(() => useMachines.getState().applyRoster([LOCAL, mini]));
  attention();
  await opened();
  await settle();
  expect(text()).not.toContain('No question waits');
  expect(text()).not.toContain('reported');
  await waitFor(() => expect(text()).toContain('No questions here yet. mini hasn’t reported, so one may be waiting there.'), { timeout: 2_500 });
  says();
  expect(text()).not.toContain('reported');
  await settle();
  expect(text()).toContain('No question waits');
  act(() => useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [], greyed: false }));
  expect(text()).not.toContain('No question waits');
  act(() => useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'far'), appId: REMOTE }]]) }));
  says(...sheetItemsOf(REMOTE, OF_ASKS).map((one) => ({ ...one, id: addressOf(OTHER_MACHINE, one.id) })));
  expect(text(), 'before the page has read what came with its word').not.toContain('No question waits');
  await settle();
  expect(lines()).toHaveLength(1);
  expect(asked().querySelector('header h2 + span')?.textContent).toBe('mini');
});

it('names an older machine that can’t tell what its terminals ask', async () => {
  const mini = { ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up' as const, since: T, generation: 1, owner: true, capabilities: ['rl2.feeds'] };
  const far = addressOf(OTHER_MACHINE, 'far') as AppSessionId;
  act(() => useMachines.getState().applyRoster([LOCAL, mini]));
  act(() => useSessions.setState({ listed: new Map([[far, { ...remoteRow(OTHER_MACHINE, 'far'), appId: far, lane: 'A', mine: true, state: 'busy' }]]) }));
  attention();
  await opened();
  act(() => useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [], greyed: false, reported: true }));
  await settle();
  expect(document.body.textContent).toContain('No questions here yet. Update MAWS on mini to see what its terminals ask.');
});

describe('a question on no sheet', () => {
  const ASKED = item(ASKS, 'async_input', T, { id: at('lane-a:1' as never), summary: 'Which crates?', request: { requestId: 'r1' as RequestId, toolUseId: 'toolu_1' as ToolUseId, taskId: null, agentId: null } });
  const card = () => document.querySelector<HTMLElement>('[data-ask]')!;
  const press = (name: string, root = asked()) => fireEvent.click(within(root).getByRole('button', { name }));
  const words = () => within(card()).getByRole<HTMLTextAreaElement>('textbox', { name: 'Your answer to Label' });
  let sent: unknown[];
  let answered: Awaited<ReturnType<Parameters<typeof connectAnswers>[0]['send']>>;
  beforeEach(async () => {
    sent = [];
    answered = { ok: true, value: { outcome: 'delivered' } };
    offs.push(connectAnswers({ send: (_item, answer) => (sent.push(answer), Promise.resolve(answered)), terminalOnly: () => false, reload: () => {}, unconfirmedWords: () => null }));
    act(() => useAttention.setState({ receipts: new Map() }));
    attention(ASKED);
    await opened();
    await waitFor(() => expect(card()).not.toBeNull());
    fireEvent.change(words(), { target: { value: 'The year' } });
  });

  it('counts its questions, keeps what was written while the part is away, and is answered in one', async () => {
    expect(lines()).toEqual([expect.stringMatching(/^Plan the harvest2/)]);
    show('messages');
    show('questions');
    expect(words().value).toBe('The year');
    for (const name of ['Card', 'Wood']) fireEvent.click(within(card()).getByRole('checkbox', { name }));
    press('Send answer');
    attention(); // the request leaves its list with the answer
    expect(card().getAttribute('data-ask-standing')).toMatch(/^sen/);
    await settle();
    expect(document.querySelector('[data-inbox-item][data-settled]')).not.toBeNull();
    expect(card()).toBeNull();
    expect(sent).toEqual([{ kind: 'question', answers: { 'Which crates?': 'Wood, Card', 'What goes on them?': 'The year' } }]);
  });

  it('gives way to the next session once it was taken, and stays to say so where it may not have been', async () => {
    attention(ASKED, ...onSheet(NEXT, OF_NEXT));
    await settle();
    answered = { ok: false, error: { code: 'internal', message: LANE_A_WORDS.unknownAnswer, issues: { unknown: 'timeout' } } };
    words().focus();
    key('Enter', { metaKey: true });
    await settle();
    expect(card().getAttribute('data-ask-standing')).toBe('unsure');
    answered = { ok: true, value: { outcome: 'delivered' } };
    key('Enter', { metaKey: true });
    await waitFor(() => expect(asked().getAttribute('aria-label')).toBe('Fix the pump'));
  });

  it('says of an answer that was not confirmed, asked again, that it was not, with its words', async () => {
    press('Send answer');
    attention();
    await settle();
    attention(ASKED);
    await waitFor(() => expect(card()?.getAttribute('data-ask-standing')).toBe('unsure'));
    expect(words().value).toBe('The year');
  });

  it('recognises the chat’s answer even where this card would trim its words and sort its choices', async () => {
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
    show('messages');
    show('questions');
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
    expect(document.querySelector('[data-inbox-item][data-settled]')?.textContent).toContain('The year');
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
