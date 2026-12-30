import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { REL } from '../test-support/relative-time';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, ProjectId, RequestId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { LaneARaised } from '@shared/ipc/schema/lane-a';
import { askedOf } from '@shared/lane-a/asked';
import { laneAEntryOf } from '@shared/lane-a/attention-entry';
import { digest, item, record, remoteRow, status, humanTurn, T0 } from '../../../../test/support/builders';
import { addressOf } from '@shared/machine/address';
import { machineKey } from '@shared/machine/org-key';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { ipc } from '../ipc/client'; // RW6
import { followIntents } from '../stores/intents'; // RW6
import { useAttention } from '../stores/attention';
import { useMachines } from '../stores/machines';
import { summaryOf } from '@shared/sessions/summary'; // RW10 G3
import { applyRemoteSession, useRemoteLaneB } from '../lane-b/remote-session'; // RW10 G3
import { remoteSessionState } from '../lane-b/test-support/remote-session'; // RW10 G3
import { useSessions } from '../stores/sessions';
import { fillStores, openInSidebar, pageScenario, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import type { PersonFacts } from '@shared/triage/facts';
import { projectList } from './derive';
import { useSidebarView } from './view';
import { useLayout } from '../stores/layout';
import { Sidebar } from './Sidebar';
import { registerRemoteOpener } from '../sessions/remote-openers';
import { SidebarHoverCard } from './HoverCard';
import { accessibleDescription, accessibleText } from '../test-support/accessible-text';
import { hover, unhover } from '../test-support/pointing'; // board 939
import { formatAgo } from '@shared/app/date-format';
import { registerSlot, resetSlots } from '../app/slots';
import { RequestCard } from '../request-card/RequestCard';
import { askItemFor, askOpened } from '../request-card/test-requests';
import { applyAskEvents, resetAskSheets } from '../tools/maws/ask/store';
import { registerTranscriptActions } from '../transcript/view/registry'; // the Task Board's B3 M3

// P5 O6 M2: the scenario file is main's (bare ids), which the fake `window.maws` is asked with and answers; the page holds
// it lifted (`page`), so a test finds a store's or the DOM's id through `idOf` and main's through `bareIdOf`
const nine = scenarioFile('nine-sessions');
const page = pageScenario(nine);
const idOf = (title: string) => page.sessions.find((r) => r.title.text === title)!.appId;
const bareIdOf = (title: string) => nine.sessions.find((r) => r.title.text === title)!.appId;
// The scenario's 3 s entry: the synthetic read-only request for Charter + research, as the page holds it.
const readOp = nine.timeline.find((op) => op.op === 'attention')! as Extract<(typeof nine.timeline)[number], { op: 'attention' }>;
const readAttention = pageScenario({ ...nine, attention: [{ appSessionId: readOp.appSessionId, items: readOp.items, requests: readOp.requests }] }).attention[0]!;
// An attention item as the page holds it: its ids addresses.
const pageItem = (...args: Parameters<typeof item>) => { const bare = item(...args); return { ...bare, id: at(bare.id), appSessionId: at(bare.appSessionId) }; };
const requests: Record<string, SessionEvent> = Object.assign({}, ...nine.attention.map((a) => a.requests), readOp.requests);

let fake: FakeClient;
function withMain() {
  fake = fakeClient({
    'attention.request': ({ requestId }: { requestId: string }) => ({ event: requests[requestId] ?? null }),
  });
  window.maws = fake.client as unknown as PreloadBridge;
}

// W5: the card sits on every session row; both requests' sessions are on MAWS's page.
const needsRow = (title: string) => screen.getByRole('treeitem', { name: title });

beforeEach(() => {
  resetShellStores();
  fillStores(nine);
  openInSidebar(at('proj-maws' as ProjectId));
  act(() => useAttention.getState().applyChanged({ appSessionId: readAttention.appSessionId, items: readAttention.items }, TEST_MACHINE));
});
afterEach(() => {
  cleanup();
  delete (window as { maws?: PreloadBridge }).maws;
  useMachines.setState({ roster: 'unread', machines: new Map() });
});

// W5 (D2): what the one-line row leaves out, in the card: status, age and context, branch and worktree, the holder or
// the activity, the last answer.
const offs: (() => void)[] = [];
afterEach(() => offs.splice(0).forEach((off) => off()));

describe('a session row’s hover card', () => {
  const open = async (title: string) => {
    await hover(userEvent.setup(), needsRow(title));
    return screen.findByRole('dialog', { name: title });
  };

  // the word cut (W69): the second line is the age alone, the context share from 80 % up; the state word is the glyph's
  // name and tooltip (the pointer's: nothing in a hover card takes focus)
  it('a working session: its age, its context from 80 %, its state on the glyph, its activity and its last answer', async () => {
    withMain();
    openInSidebar(at('proj-claude-usage-menubar' as ProjectId));
    const digest = useSessions.getState().digests.get(idOf('Usage reset countdown'))!;
    act(() => useSessions.getState().applyDigest({ ...digest, context: { percent: 41.4, totalTokens: 414_000, maxTokens: 1_000_000, autoCompactThreshold: null }, revision: digest.revision + 1 }, TEST_MACHINE));
    render(<Sidebar />);
    const card = await open('Usage reset countdown');
    expect(within(card).getByRole('heading', { name: 'Usage reset countdown' })).toBeTruthy();
    expect(within(card).getByTestId('hover-meta').textContent).toBe(REL.now);
    const glyph = within(card).getByRole('img', { name: 'Working' });
    await hover(userEvent.setup(), glyph);
    expect(await screen.findByRole('tooltip', {}, { timeout: 2000 })).toHaveProperty('textContent', 'Working');
    act(() => useSessions.getState().applyDigest({ ...digest, context: { percent: 85.4, totalTokens: 854_000, maxTokens: 1_000_000, autoCompactThreshold: null }, revision: digest.revision + 2 }, TEST_MACHINE));
    expect(within(card).getByTestId('hover-meta').textContent).toBe(`${REL.now} · ctx 85%`);
    expect(within(card).getByTestId('hover-activity').textContent).toBe('Running curl -sI https://example.com | head -1');
    expect(within(card).getByTestId('hover-answer').textContent).toMatch(/^The request succeeded/);
    expect(within(card).queryByRole('button', { name: 'Approve' })).toBeNull(); // nothing waits
  });

  // The Task Board's B3 M3 (§19; Q12): a session whose shown item is a task shows its mark, "Task for you" and its title,
  // and a button that opens the board at it; the tree row's glyph is the task's mark. Another machine's task offers none.
  it('a session whose shown item is a task: the mark, Task for you, the title, and Open showing the board at it', async () => {
    withMain();
    const opened: string[] = [];
    const off = registerTranscriptActions({ openTaskBoard: (task) => void opened.push(task) });
    const session = idOf('Fix sidebar drag');
    const task = pageItem(session, 'async_input', '2026-09-01T00:00:00.000Z', { id: 'board:t7' as never, request: { requestId: 't7' as RequestId, toolUseId: null, taskId: null, agentId: null }, summary: 'Log in to the cloud console' });
    try {
      act(() => useAttention.getState().applyChanged({ appSessionId: session, items: [task] }, TEST_MACHINE));
      render(<Sidebar />);
      expect(within(needsRow('Fix sidebar drag')).getAllByRole('img', { name: 'Task for you' }).length).toBeGreaterThan(0);
      const card = await open('Fix sidebar drag');
      const shown = within(card).getByRole('group', { name: 'Task for you: Log in to the cloud console' });
      expect(within(shown).getByRole('heading', { name: 'Log in to the cloud console' })).toBeTruthy();
      expect(within(card).queryByRole('button', { name: 'Open session' }), 'no request preview').toBeNull();
      fireEvent.click(within(shown).getByRole('button', { name: 'Open' }));
      expect(opened).toEqual(['t7']);
      expect(fake.invoked('attention.request'), 'a task has no request to read').toEqual([]);

      act(() => useAttention.getState().applyChanged({ appSessionId: session, items: [{ ...task, id: addressOf(OTHER_MACHINE, 'board:t7') as never }] }, TEST_MACHINE));
      expect(within(within(card).getByRole('group', { name: 'Task for you: Log in to the cloud console' })).queryByRole('button'), 'another machine’s task: no board here').toBeNull();
    } finally {
      off();
    }
  });

  // P5 O7 M10 (a busy remote session's state): another machine's lane B record, which has no digest, by its listing
  it('another machine’s lane B record with no digest: its listing’s state, and "now" while that says busy', async () => {
    withMain();
    const b1 = addressOf(OTHER_MACHINE, 'b1' as AppSessionId);
    useMachines.getState().applyRoster([
      { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-10-28T10:00:00Z', generation: 0 },
      { ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: '2026-10-28T10:00:00Z', generation: 0 },
    ]);
    const listing = (state: string) => new Map([[b1, { ...remoteRow(OTHER_MACHINE, 'b1', { state }), appId: b1 }]]);
    useSessions.setState({ records: new Map([...useSessions.getState().records, [b1, record(b1, { title: { text: 'Studio build', source: 'user' } })]]), listed: listing('busy') });
    openInSidebar(machineKey(OTHER_MACHINE));
    render(<Sidebar />);
    const card = await open('Studio build');
    expect(within(card).getByTestId('hover-meta').textContent).toBe(REL.now);
    expect(within(card).getByTestId('hover-machine').textContent).toBe('Studio'); // named alone, whatever carries the link (W70)
    expect(within(card).getByRole('img', { name: 'Working' })).toBeTruthy();
    act(() => useSessions.setState({ listed: listing('failed') }));
    expect(within(card).getByRole('img', { name: 'Failed' })).toBeTruthy();
    expect(within(card).getByTestId('hover-meta').textContent).not.toContain('Failed');
    // N155: a stopped listing draws Done's ✓, so its word stays on the line at rest
    act(() => useSessions.setState({ listed: listing('stopped') }));
    expect(within(card).getByRole('img', { name: 'Stopped' })).toBeTruthy();
    expect(within(card).getByTestId('hover-meta').textContent).toMatch(/^Stopped · /);
  });

  // The word cut's fix wave for M4: a card the pointer opened, which the keyboard then reaches on its row, is held by the
  // keyboard from then on (Radix opens nothing it holds open already)
  it('a card the pointer opened draws its facts at rest once the keyboard reaches its row', async () => {
    withMain();
    const charter = bareIdOf('Charter + research');
    act(() => fillStores({ ...nine, sessions: nine.sessions.map((r) => (r.appId === charter ? { ...r, worktree: { path: '/work/MAWS-sibling', branch: 'feature/sibling' } } : r)) }));
    render(<Sidebar />);
    const card = await open('Charter + research');
    expect(within(card).queryByTestId('hover-place-path')).toBeNull();
    act(() => needsRow('Charter + research').focus());
    const word = card.querySelector('h3')!.parentElement!.querySelector('[role="img"]')!.getAttribute('aria-label')!;
    expect(within(card).getByTestId('hover-meta').textContent!.startsWith(word)).toBe(true);
    expect(within(card).getByTestId('hover-place-path').textContent).toBe('/work/MAWS-sibling');
  });

  // The word cut's fix wave for M4: one card shows at a time. A card its row's keyboard focus holds open (which the pointer
  // leaving never closes) gives way to the card the pointer opens on another row
  it('closes a card the keyboard holds open when the pointer opens another row’s', async () => {
    withMain();
    render(<Sidebar />);
    act(() => needsRow('Charter + research').focus());
    await screen.findByRole('dialog', { name: 'Charter + research' });
    await hover(userEvent.setup(), needsRow('Fix sidebar drag'));
    await screen.findByRole('dialog', { name: 'Fix sidebar drag' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Charter + research' })).toBeNull());
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  // A card the row's keyboard holds is never closed by the pointer, so one left standing after Enter opened its session
  // stood over the main area and took the next click there: Enter closes it, and an open its focus had scheduled never
  // comes; a focus of the row opens it again
  it('closes the card its row’s keyboard holds when Enter opens the session, and opens none its focus scheduled', async () => {
    withMain();
    render(<Sidebar />);
    const row = needsRow('Charter + research');
    act(() => row.focus());
    await screen.findByRole('dialog', { name: 'Charter + research' });
    const before = useLayout.getState().main;
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(useLayout.getState().main, 'Enter opened the session').not.toBe(before);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Charter + research' })).toBeNull());
    const next = needsRow('Fix sidebar drag');
    act(() => next.focus());
    fireEvent.keyDown(next, { key: 'Enter' }); // before the card's delay
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(screen.queryByRole('dialog'), 'no card after the delay').toBeNull();
    act(() => row.focus());
    await screen.findByRole('dialog', { name: 'Charter + research' });
  });

  // Another machine's session with no record here draws the listed card; its Enter or Space opens the session as a record's
  // row does, so its card closes the same way
  it('closes a listed row’s card on Enter and on Space, under what needs attention', async () => {
    withMain();
    const b1 = addressOf(OTHER_MACHINE, 'b1' as AppSessionId);
    useSessions.setState({ listed: new Map([[b1, { ...remoteRow(OTHER_MACHINE, 'b1', { state: 'idle', title: 'Studio build' }), appId: b1 }]]) });
    act(() => useAttention.getState().applyChanged({ appSessionId: b1, items: [item(b1, 'permission', '2026-09-01T00:00:00.000Z', { id: addressOf(OTHER_MACHINE, 'att-b1') as never })] }, OTHER_MACHINE));
    render(<Sidebar />);
    offs.push(registerRemoteOpener('B', vi.fn()));
    act(() => useSidebarView.setState((s) => ({ state: { ...s.state, view: 'attention' } })));
    const button = screen.getByRole('treeitem', { name: /^Studio build/ });
    for (const key of ['Enter', ' ']) {
      act(() => button.blur());
      act(() => button.focus());
      await screen.findByRole('dialog', { name: 'Studio build' });
      fireEvent.keyDown(button, { key });
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Studio build' }), `closed on ${JSON.stringify(key)}`).toBeNull());
    }
  });

  // RW10 G1: the request itself, not only that there is one, for a terminal session of another machine's that no window has open
  it('shows what another machine’s unopened terminal session asks, and answers it there', async () => {
    registerSlot('requestCard', RequestCard);
    offs.push(resetSlots);
    const s1 = addressOf(OTHER_MACHINE, 'eng-1' as AppSessionId);
    const of = { session: 'eng-1', mac: 'm', request: 'rq-1', tool: 'Bash', input: { command: 'ls docs' }, appearance: 'raise-1' } as LaneARaised;
    const { item: bare, request } = laneAEntryOf(s1, of, T0);
    fake = fakeClient({ 'attention.request': { event: request, asked: await askedOf(of, 'L1') }, 'laneA.answer': { outcome: 'delivered' } } as never);
    window.maws = fake.client as unknown as PreloadBridge;
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: '2026-10-28T10:00:00Z', generation: 0 }]);
    useSessions.setState({ listed: new Map([[s1, { ...remoteRow(OTHER_MACHINE, 'eng-1', { lane: 'A', availability: 'foreign_held', title: 'Studio build' }), appId: s1 }]]) });
    act(() => useAttention.getState().applyChanged({ appSessionId: s1, items: [{ ...bare, id: addressOf(OTHER_MACHINE, bare.id) as never }] }, OTHER_MACHINE));
    act(() => useSidebarView.setState((s) => ({ state: { ...s.state, view: 'attention' } })));
    render(<Sidebar />);
    const user = userEvent.setup();
    await hover(user, screen.getByRole('treeitem', { name: /^Studio build/ }));
    const card = await screen.findByRole('dialog', { name: 'Studio build' });
    expect(await within(card).findByText('ls docs')).toBeTruthy();
    await user.click(within(card).getByRole('button', { name: 'Allow once' }));
    await waitFor(() => expect(fake.invoked('laneA.answer')).toMatchObject([{ appSessionId: 'eng-1', request: 'rq-1', answer: { kind: 'permission', decision: 'allow' }, presented: { launch: 'L1' } }]));
    expect(fake.invoked('laneA.watch'), 'nothing is opened for it').toEqual([]);
  });

  // RW10 G3: a session of another machine's that no tab here holds says what its machine told of it, and takes a reply
  describe('of a session on another machine that is not open here', () => {
    const b1 = addressOf(OTHER_MACHINE, 'b1' as AppSessionId);
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    const stand = (answers: Record<string, unknown> = {}) => {
      fake = fakeClient({ 'remote.replying': undefined, 'session.send': { queueId: 'q1', messageUuid: null, disposition: 'sent' }, ...answers } as never);
      window.maws = fake.client as unknown as PreloadBridge;
      useRemoteLaneB.setState(useRemoteLaneB.getInitialState(), true);
      useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: T0, generation: 0 }, { ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: T0, generation: 1 }]);
      useSessions.setState({ listedMachines: new Set([OTHER_MACHINE]), listed: new Map([[b1, { ...remoteRow(OTHER_MACHINE, 'b1', { state: 'busy', title: 'Studio build', issued: ago(1) }), appId: b1 }]]) });
      openInSidebar(machineKey(OTHER_MACHINE));
    };
    const tell = (over: Parameters<typeof digest>[1], of: Parameters<typeof record>[1] = {}, parts: object = {}) =>
      act(() => useSessions.getState().applyTold({ machine: OTHER_MACHINE, current: true, at: ago(0), whole: true, sessions: [{ appSessionId: b1, ...summaryOf(record(b1, of), digest(b1, over)), ...parts }], gone: [] }));

    it('says its last words, its branch, its context and what goes on in it, and when it last did something', async () => {
      stand();
      tell({ lastTurnEndedAt: ago(12), lastAssistantLine: 'The build is green.', childAgents: { active: 2, done: 0 } }, { branch: 'feature/oak' }, { context: 91 });
      render(<Sidebar />);
      const card = await open('Studio build');
      expect(within(card).getByTestId('hover-answer').textContent).toBe('The build is green.');
      expect(within(card).getByTestId('hover-place').textContent).toBe('⎇ feature/oak');
      expect(within(card).getByTestId('hover-behind').textContent).toBe('2 subagents running');
      expect(within(card).getByTestId('hover-meta').textContent).toBe('12m · ctx 91%');
      tell({ phase: 'working', turnStartedAt: ago(2), activity: 'Running the tests' });
      expect(within(card).getByTestId('hover-activity').textContent).toBe('Running the tests');
      expect(within(card).getByRole('img', { name: 'Working' })).toBeTruthy();
      expect(within(card).queryByTestId('hover-behind')).toBeNull();
    });

    it('says only what its listing does where its machine tells nothing of it', async () => {
      stand();
      render(<Sidebar />);
      const card = await open('Studio build');
      for (const part of ['hover-answer', 'hover-place', 'hover-behind', 'hover-activity']) expect(within(card).queryByTestId(part), part).toBeNull();
    });

    it('says why nothing is known of it where its machine’s MAWS is from before it told', async () => {
      stand();
      const says = (state: string, capabilities: string[]) =>
        act(() => {
          useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: T0, generation: 1, capabilities }]);
          useSessions.setState({ listed: new Map([[b1, { ...remoteRow(OTHER_MACHINE, 'b1', { state, title: 'Studio build', issued: ago(1) }), appId: b1 }]]) });
        });
      says('unknown', []);
      render(<Sidebar />);
      const card = await open('Studio build');
      expect(within(card).getByTestId('hover-too-old').textContent).toBe('State not known. The MAWS on Studio is too old to say.');
      says('busy', []);
      expect(within(card).queryByTestId('hover-too-old'), 'its listing says that it runs').toBeNull();
      says('unknown', ['rl2.summaries']);
      expect(within(card).queryByTestId('hover-too-old')).toBeNull();
    });

    it('is followed from the cursor in its reply until the message has gone, and the card stays while its record comes', async () => {
      stand();
      tell({ lastTurnEndedAt: ago(12), lastAssistantLine: 'Shall I go on?' });
      render(<Sidebar />);
      const card = await open('Studio build');
      const user = userEvent.setup();
      const field = within(card).getByRole('textbox', { name: 'Reply to Studio build' });
      expect(fake.invoked('remote.replying'), 'looked at, and followed for nothing').toEqual([]);
      await user.click(field);
      expect(fake.invoked('remote.replying')).toEqual([{ to: [b1] }]);
      await user.type(field, 'Yes, go on{Enter}');
      expect(fake.invoked('session.send'), 'waits to know how the session stands').toEqual([]);
      act(() => applyRemoteSession(remoteSessionState(b1, { stream: 'live' })));
      expect(document.activeElement, 'the field, while half of it is known').toBe(field);
      act(() => useSessions.getState().holdUnlisted([record(b1, { title: { text: 'Studio build', source: 'user' } })], OTHER_MACHINE));
      await waitFor(() => expect(fake.invoked('session.send')).toMatchObject([{ content: 'Yes, go on' }]));
      expect(document.activeElement, 'the same field, though the row has a record now').toBe(field);
      await waitFor(() => expect(within(card).getByRole('textbox').closest('form')!.textContent).toMatch(/Sent|Queued/));
      act(() => field.blur());
      await waitFor(() => expect(fake.invoked('remote.replying').at(-1)).toEqual({ to: [] }));
      expect(fake.invoked('session.acquire'), 'following starts nothing').toEqual([]);
      await waitFor(() => expect(needsRow('Studio build').getAttribute('data-kind')).toBe('session'));
    });

    it('sends by its button as by Enter: the card stays from the field to Send', async () => {
      stand();
      tell({ lastTurnEndedAt: ago(12), lastAssistantLine: 'Shall I go on?' });
      render(<Sidebar />);
      const card = await open('Studio build');
      const user = userEvent.setup();
      await user.type(within(card).getByRole('textbox'), 'Yes');
      act(() => {
        applyRemoteSession(remoteSessionState(b1, { stream: 'live' }));
        useSessions.getState().holdUnlisted([record(b1, { title: { text: 'Studio build', source: 'user' } })], OTHER_MACHINE);
      });
      const button = within(card).getByRole('button', { name: 'Send reply' });
      await user.pointer({ keys: '[MouseLeft>]', target: button });
      expect(fake.invoked('remote.replying'), 'let go for no moment').toEqual([{ to: [b1] }]);
      await user.pointer({ keys: '[/MouseLeft]', target: button });
      await waitFor(() => expect(fake.invoked('session.send')).toMatchObject([{ content: 'Yes' }]));
    });

    it('keeps the words but claims no live activity or reply while the machine is offline', async () => {
      stand();
      tell({ phase: 'working', turnStartedAt: ago(2), lastAssistantLine: 'Checking.' }, { holder: { kind: 'terminal', pid: 7 } });
      act(() => useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'down', since: T0, generation: 1 }]));
      render(<Sidebar />);
      await hover(userEvent.setup(), screen.getByRole('treeitem', { name: /^Studio build/ }));
      const card = await screen.findByRole('dialog', { name: 'Studio build' });
      expect(within(card).queryByRole('textbox')).toBeNull();
      expect(within(card).getByTestId('hover-answer').textContent).toBe('Checking.');
      expect(within(card).getByTestId('hover-activity').textContent).toBe('Last reported: Running in Terminal');
    });
  });

  // P5 O7 M2 (A2): a machine that removed this device greys its rows with that in place of "offline".
  it('says that the machine removed this device', async () => {
    withMain();
    const since = new Date(Date.now() - 5 * 60_000).toISOString();
    const roster = (over: { state?: 'up' | 'down'; refusal?: string }) =>
      useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'Studio', local: false, state: 'up', since, generation: 0, ...over }]);
    act(() => roster({ state: 'down', refusal: 'removed' }));
    render(<Sidebar />);
    await hover(userEvent.setup(), needsRow('Fix sidebar drag, This Mac is no longer allowed on Studio'));
    const card = await screen.findByRole('dialog', { name: 'Fix sidebar drag' });
    expect(within(card).getByTestId('hover-machine').textContent).toBe('This Mac is no longer allowed on Studio');
  });
});

// W11 (I6): a project row's card, in the same shell: the name, the path home-abbreviated, the counts, the last activity
// and the worktrees git lists, read when the card opens and never before.
describe('a project’s hover card', () => {
  const projectLine = (name: string) => screen.getByRole('treeitem', { name }).querySelector<HTMLElement>('[data-project-line]')!;
  const info = (path: string, branch: string | null, isMain = false) => ({ repoRoot: '/Users/new/Developer/GitHub/MAWS', path, branch, head: 'abc', isMain, locked: false, prunable: false, managed: path.includes('/.claude/') });

  it('names the project, its path, its counts and last activity, and lists its worktrees read on open', async () => {
    fake = fakeClient({
      'git.worktree.list': {
        repoRoot: '/Users/new/Developer/GitHub/MAWS',
        commonDir: '/Users/new/Developer/GitHub/MAWS/.git',
        worktrees: [info('/Users/new/Developer/GitHub/MAWS', 'master', true), info('/Users/new/Developer/GitHub/MAWS/.claude/worktrees/accept-one', 'worktree-accept-one')],
      },
    });
    window.maws = fake.client as unknown as PreloadBridge;
    openInSidebar(null);
    render(<Sidebar />);
    expect(fake.invoked('git.worktree.list')).toEqual([]); // nothing read while closed
    await hover(userEvent.setup(), projectLine('MAWS'));
    const card = await screen.findByRole('dialog', { name: 'MAWS' });
    const maws = nine.projects.find((p) => p.id === 'proj-maws')!;
    expect(within(card).getByRole('heading', { name: 'MAWS' })).toBeTruthy();
    expect(within(card).getByTestId('project-path').textContent).toBe(maws.directory.replace(/^\/Users\/[^/]+/, '~'));
    expect(within(card).getByTestId('project-path').getAttribute('title')).toBe(maws.directory);
    expect(within(card).getByTestId('project-counts').textContent).toBe('4 sessions · 3 waiting'); // the 3 s request included, whose session runs and counts as waiting
    const s = useSessions.getState();
    const last = projectList({ records: s.records, digests: s.digests, projects: s.projects, local: TEST_MACHINE, machineName: () => 'This Mac' }).find((e) => e.key === at('proj-maws'))!.lastActivity!;
    const elapsed = Date.now() - last;
    expect(within(card).getByTestId('project-activity').textContent).toBe(elapsed < 60_000 ? 'Active now' : formatAgo(elapsed, { narrow: true })); // the word cut (W79)
    const worktrees = await within(card).findByRole('list', { name: 'Worktrees' });
    expect(within(worktrees).getAllByRole('listitem').map((li) => accessibleText(li))).toEqual(['⎇ mastermain checkout', '⎇ worktree-accept-oneaccept-one']);
    // board ticket 815: under the pointer a checkout's folder is its line's tip, in the line's description
    expect(within(worktrees).getAllByRole('listitem').map((li) => accessibleDescription(li.firstElementChild!))).toEqual(['/Users/new/Developer/GitHub/MAWS', '/Users/new/Developer/GitHub/MAWS/.claude/worktrees/accept-one']);
    expect(fake.invoked('git.worktree.list')).toEqual([{ repoRoot: maws.directory }]);
  });

  // board ticket 815: nothing in a hover card takes focus, so a card the row's keyboard focus opened draws each
  // checkout's folder at rest under its line (the word cut's M4 ruling on the sidebar hover card)
  it('draws each checkout’s folder at rest on a card the keyboard opened', async () => {
    fake = fakeClient({
      'git.worktree.list': {
        repoRoot: '/Users/new/Developer/GitHub/MAWS',
        commonDir: '/Users/new/Developer/GitHub/MAWS/.git',
        worktrees: [info('/Users/new/Developer/GitHub/MAWS', 'master', true)],
      },
    });
    window.maws = fake.client as unknown as PreloadBridge;
    render(<Sidebar />);
    act(() => screen.getByRole('treeitem', { name: 'MAWS' }).focus());
    const card = await screen.findByRole('dialog', { name: 'MAWS' });
    const worktrees = await within(card).findByRole('list', { name: 'Worktrees' });
    expect(within(worktrees).getAllByRole('listitem').map((li) => accessibleText(li))).toEqual(['⎇ mastermain checkout/Users/new/Developer/GitHub/MAWS']);
  });

  it('opens on the project row’s keyboard focus, and says nothing of worktrees outside a repository', async () => {
    fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    render(<Sidebar />);
    act(() => screen.getByRole('treeitem', { name: 'codex_somersault' }).focus());
    const card = await screen.findByRole('dialog', { name: 'codex_somersault' });
    expect(within(card).getByTestId('project-counts').textContent).toBe('3 sessions · 1 waiting'); // the word cut (W78): no part at zero
    expect(await within(card).findByRole('progressbar', { name: 'Reading worktrees' }, { timeout: 2000 })).toBeTruthy(); // N174
    await act(() => fake.fail('git.worktree.list', 'not a repository'));
    expect(within(card).queryByRole('progressbar')).toBeNull();
    expect(within(card).queryByRole('list', { name: 'Worktrees' })).toBeNull();
  });
});

// The card says what a session under Needs attention wants, where neither its request nor its last words do
describe('what a session wants, on its card', () => {
  const HOUR = 3_600_000;
  const iso = (ago: number) => new Date(Date.now() - ago).toISOString();
  const person = (over: Partial<PersonFacts> = {}): PersonFacts => ({ v: 1, promptAt: iso(2 * HOUR), presentAt: null, addressed: null, error: null, unsure: null, script: false, ...over });
  const wants = async (over: Partial<SessionRecord>) => {
    fillStores({ projects: [], sessions: [record('one', { title: { text: 'One', source: 'user' }, updatedAt: iso(HOUR), ...over })], digests: [], engine: [], attention: [], timeline: [] });
    act(() => useSidebarView.setState((s) => ({ state: { ...s.state, view: 'attention' } })));
    render(<Sidebar />);
    await hover(userEvent.setup(), needsRow('One'));
    return within(await screen.findByRole('dialog', { name: 'One' })).queryByTestId('hover-wants')?.textContent ?? null;
  };
  it('has the row’s own mark where nothing runs: a tick is what the person completed', async () => {
    withMain();
    await wants({ person: person({ addressed: { uuid: 'a' as never, at: iso(HOUR) } }), unread: true });
    const card = screen.getByRole('dialog', { name: 'One' });
    expect(within(card).getByRole('img', { name: 'Wrote to you' })).toBeTruthy();
    expect(within(card).queryByRole('img', { name: /^(Done|Idle)/ })).toBeNull();
  });
  it('says that it wrote, only while its words are not known', async () => {
    withMain();
    expect(await wants({ person: person({ addressed: { uuid: 'a' as never, at: iso(HOUR) } }) })).toBe('It wrote to you');
    act(() => useSessions.getState().applyDigest(digest(at('one'), { lastAssistantLine: 'Ready to try.' }), TEST_MACHINE));
    expect(screen.queryByTestId('hover-wants')).toBeNull();
    expect(screen.getByTestId('hover-answer').textContent).toBe('Ready to try.');
  });
});

describe('answering a waiting question from the hover card', () => {
  const title = 'Charter + research';
  const id = idOf(title);
  const event = askOpened();
  const attention = askItemFor(event, id);

  beforeEach(() => {
    resetAskSheets();
    registerSlot('requestCard', RequestCard);
    useAttention.getState().applyChanged({ appSessionId: id, items: [attention] }, TEST_MACHINE);
    useSessions.getState().applyStatus({ appSessionId: id, status: status(id, { turn: humanTurn }) }, TEST_MACHINE);
    fake = fakeClient({
      'attention.request': { event },
      'maws.asks.list': { asks: [{ askId: event.askId, toolUseId: event.toolUseId, requestId: event.requestId, title: event.title, context: event.context, blocking: event.blocking, questions: event.questions, openedAt: event.at }] },
    });
    window.maws = fake.client as unknown as PreloadBridge;
  });
  afterEach(() => {
    resetSlots();
    resetAskSheets();
  });

  const open = async () => {
    render(<Sidebar />);
    await hover(userEvent.setup(), needsRow(title));
    return screen.findByRole('dialog', { name: title });
  };

  it('offers no reply field, which would queue a message and leave the question waiting; keeps the draft when the card closes, sharing it with the question sheet', async () => {
    applyAskEvents(id, [event]);
    let card = await open();
    await userEvent.click(await within(card).findByRole('radio', { name: 'Blue' }));
    expect(within(card).queryByRole('button', { name: 'Send reply' })).toBeNull();
    await userEvent.type(within(card).getByRole('textbox', { name: 'What title?' }), 'Keep this answer');
    await userEvent.click(screen.getByRole('searchbox'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: title })).toBeNull());
    await hover(userEvent.setup(), needsRow(title));
    card = await screen.findByRole('dialog', { name: title });
    expect(within(card).getByRole('radio', { name: 'Blue' }).getAttribute('aria-checked')).toBe('true');
    expect((within(card).getByRole('textbox', { name: 'What title?' }) as HTMLTextAreaElement).value).toBe('Keep this answer');
    expect(fake.invoked('maws.ask.answer')).toEqual([]);
  });
});

it('keeps a refused hover reply for correction and retry, including across closing the card', async () => {
  const id = idOf('Charter + research');
  fake = fakeClient({ 'attention.request': { event: null }, 'session.queue.list': { entries: [], paused: false } });
  window.maws = fake.client as unknown as PreloadBridge;
  useSessions.getState().applyStatus({ appSessionId: id, status: status(id) }, TEST_MACHINE);
  render(<Sidebar />);
  await hover(userEvent.setup(), needsRow('Charter + research'));
  let card = await screen.findByRole('dialog', { name: 'Charter + research' });
  await userEvent.type(within(card).getByRole('textbox'), 'Keep this reply');
  await userEvent.click(within(card).getByRole('button', { name: 'Send reply' }));
  await waitFor(() => expect(fake.pending('session.send')).toBe(1));
  await act(() => fake.fail('session.send', 'Connection lost'));
  expect((await within(card).findByRole('alert')).textContent).toBe('Connection lost');
  await userEvent.click(screen.getByRole('searchbox'));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Charter + research' })).toBeNull());
  await hover(userEvent.setup(), needsRow('Charter + research'));
  card = await screen.findByRole('dialog', { name: 'Charter + research' });
  expect((within(card).getByRole('textbox') as HTMLInputElement).value).toBe('Keep this reply');
});

// l1-sessions-13 review: the send belongs with the draft, which outlives the card. RW6: past 300 ms the message's line in
// its session has the words, so the field is free for the next reply and the card says what is known of the last.
it('a reply still on its way when the card closes leaves the field free when it reopens, and says when it was sent', async () => {
  const id = idOf('Charter + research');
  fake = fakeClient({ 'attention.request': { event: null }, 'session.queue.list': { entries: [], paused: false } });
  window.maws = fake.client as unknown as PreloadBridge;
  onTestFinished(followIntents(ipc));
  useSessions.getState().applyStatus({ appSessionId: id, status: status(id) }, TEST_MACHINE);
  render(<Sidebar />);
  await hover(userEvent.setup(), needsRow('Charter + research'));
  let card = await screen.findByRole('dialog', { name: 'Charter + research' });
  await userEvent.type(within(card).getByRole('textbox'), 'Only once');
  await userEvent.click(within(card).getByRole('button', { name: 'Send reply' }));
  await waitFor(() => expect(fake.pending('session.send')).toBe(1));
  await userEvent.click(screen.getByRole('searchbox'));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Charter + research' })).toBeNull());
  await hover(userEvent.setup(), needsRow('Charter + research'));
  card = await screen.findByRole('dialog', { name: 'Charter + research' });
  const input = within(card).getByRole('textbox') as HTMLInputElement;
  await waitFor(() => expect(input.value).toBe(''));
  await waitFor(() => expect(within(card).getByRole('status').textContent).toBe('Sending…'));
  await userEvent.type(input, 'The next one');
  await act(() => fake.reply('session.send', { disposition: 'sent', queueId: 'q1', messageUuid: '11111111-1111-4111-8111-111111111111' }));
  await waitFor(() => expect(within(card).getByRole('status').textContent).toBe('Sent'));
  expect(input.value).toBe('The next one');
  expect(fake.invoked('session.send')).toHaveLength(1);
});

// l1-sessions-13 review: a focused reply holds the card open against the pointer leaving, not against the owner's own
// dismissal.
describe('a hover card with its reply focused', () => {
  const openWithReplyFocused = async () => {
    fake = fakeClient({ 'attention.request': { event: null }, 'session.queue.list': { entries: [], paused: false } });
    window.maws = fake.client as unknown as PreloadBridge;
    const id = idOf('Charter + research');
    useSessions.getState().applyStatus({ appSessionId: id, status: status(id) }, TEST_MACHINE);
    render(<Sidebar />);
    const user = userEvent.setup();
    await hover(user, needsRow('Charter + research'));
    const card = await screen.findByRole('dialog', { name: 'Charter + research' });
    await user.click(within(card).getByRole('textbox'));
    await user.keyboard('draft');
    return { user, card };
  };
  const closed = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'Charter + research' })).toBeNull());

  it('stays open when the pointer leaves', async () => {
    const { user, card } = await openWithReplyFocused();
    await unhover(user, card);
    await unhover(user, needsRow('Charter + research'));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.getByRole('dialog', { name: 'Charter + research' })).toBeTruthy();
    expect(document.activeElement).toBe(within(card).getByRole('textbox'));
  });

  it('closes on Escape, handing focus back to its row without reopening', async () => {
    const { user } = await openWithReplyFocused();
    await user.keyboard('{Escape}');
    await closed();
    expect(document.activeElement).toBe(needsRow('Charter + research'));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.queryByRole('dialog', { name: 'Charter + research' })).toBeNull();
  });
});

// The hosted Macs, 2026-10-26: the pointer left a row in the frame after its card's open delay ran out, before the open
// had rendered. Radix's controlled HoverCard checks a change against the `open` it last rendered, so the close that leave
// scheduled read the card as closed already and the card stayed open.
// Each change renders at once.
describe('a card the pointer crosses as it opens or closes', () => {
  afterEach(() => vi.useRealTimers());

  it('closes after its delay', async () => {
    vi.useFakeTimers();
    render(
      <SidebarHoverCard label="Row card" content={<p>card body</p>}>
        <a href="#row">row</a>
      </SidebarHoverCard>,
    );
    const row = screen.getByText('row');
    fireEvent.pointerEnter(row, { pointerType: 'mouse' });
    fireEvent.pointerMove(row, { pointerType: 'mouse', clientX: 1, clientY: 1 }); // a movement on the row arms the delay (board 939)
    vi.advanceTimersByTime(300); // the open delay runs out, outside React's act: nothing renders the open yet
    fireEvent.pointerLeave(row, { pointerType: 'mouse' }); // the pointer leaves in that frame
    await act(async () => {
      vi.advanceTimersByTime(200); // past the close delay
    });
    expect(screen.queryByRole('dialog', { name: 'Row card' })).toBeNull();
  });

  it('opens nothing for a row the pointer swept across, leaving before the delay ran out', async () => {
    vi.useFakeTimers();
    render(
      <SidebarHoverCard label="Row card" content={<p>card body</p>}>
        <a href="#row">row</a>
      </SidebarHoverCard>,
    );
    const row = screen.getByText('row');
    fireEvent.pointerEnter(row, { pointerType: 'mouse' });
    fireEvent.pointerMove(row, { pointerType: 'mouse', clientX: 80, clientY: 1 });
    fireEvent.pointerLeave(row, { pointerType: 'mouse' });
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.queryByRole('dialog', { name: 'Row card' })).toBeNull();
  });

  // Radix's blur dropped its own pending open; the movement's delay is dropped the same way. A row the pointer moved onto
  // and clicked, then Tab out before the delay with the pointer still on it: no card over what took the focus
  it('drops the delay a movement armed when its row loses focus', async () => {
    vi.useFakeTimers();
    render(
      <>
        <SidebarHoverCard label="Row card" content={<p>card body</p>}>
          <a href="#row">row</a>
        </SidebarHoverCard>
        <button type="button">next</button>
      </>,
    );
    const row = screen.getByText('row');
    fireEvent.pointerEnter(row, { pointerType: 'mouse' });
    fireEvent.pointerMove(row, { pointerType: 'mouse', clientX: 60, clientY: 1 });
    const matches = HTMLElement.prototype.matches; // the click's focus is the pointer's, not :focus-visible
    const pointer = vi.spyOn(HTMLElement.prototype, 'matches').mockImplementation(function (this: HTMLElement, selector: string) {
      return selector === ':focus-visible' ? false : matches.call(this, selector);
    });
    try {
      fireEvent.pointerDown(row, { pointerType: 'mouse', clientX: 60, clientY: 1 });
      act(() => row.focus());
      act(() => screen.getByRole('button', { name: 'next' }).focus()); // Tab, the pointer still on the row
    } finally {
      pointer.mockRestore();
    }
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.queryByRole('dialog', { name: 'Row card' })).toBeNull();
  });

  // Board 939's rule, on the cards: a row that comes under a pointer at rest (a session that comes to need the person, listed above it, moves the
  // tree down) is entered with no movement and opens nothing, where its card would stand over the main area unasked; the
  // pointer's first movement on it arms the delay
  it('opens nothing for a row that comes under a pointer at rest, and opens on the pointer’s first movement on it', async () => {
    vi.useFakeTimers();
    render(
      <SidebarHoverCard label="Row card" content={<p>card body</p>}>
        <a href="#row">row</a>
      </SidebarHoverCard>,
    );
    const row = screen.getByText('row');
    fireEvent.pointerMove(document.body, { pointerType: 'mouse', clientX: 40, clientY: 40 }); // the pointer at rest here
    fireEvent.pointerEnter(row, { pointerType: 'mouse', clientX: 40, clientY: 40 }); // the row comes under it
    fireEvent.pointerMove(row, { pointerType: 'mouse', clientX: 40, clientY: 40 }); // a move to where it was is none
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.queryByRole('dialog', { name: 'Row card' })).toBeNull();
    fireEvent.pointerMove(row, { pointerType: 'mouse', clientX: 41, clientY: 40 });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByRole('dialog', { name: 'Row card' })).toBeTruthy();
  });
});
