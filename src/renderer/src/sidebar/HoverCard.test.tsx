import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REL } from '../test-support/relative-time';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, ProjectId, RequestId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { PreloadBridge } from '@shared/ipc/schema';
import { digest, item, record, remoteRow, status, humanTurn } from '../../../../test/support/builders';
import { addressOf } from '@shared/machine/address';
import { machineKey } from '@shared/machine/org-key';
import { ev } from '../../../../test/support/events';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { ANSWER_CONFIRM_MS, useAttention } from '../stores/attention';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { noteCompacting, useCompacting } from '../stores/compacting'; // UX wave U3b (M4)
import { fillStores, openInSidebar, pageScenario, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import type { PersonFacts } from '@shared/triage/facts';
import { useTriage } from '../triage/store';
import { projectList } from './derive';
import { useSidebarView } from './view';
import { RequestPreview } from './RequestPreview';
import { useLayout } from '../stores/layout';
import { Sidebar } from './Sidebar';
import { registerRemoteOpener } from '../sessions/remote-openers';
import { ListedHoverCard, SidebarHoverCard } from './HoverCard';
import { useState } from 'react';
import { accessibleDescription, accessibleText } from '../test-support/accessible-text';
import { hover, unhover } from '../test-support/pointing'; // board 939
import { formatAgo } from '@shared/app/date-format';
import { registerSlot, resetSlots } from '../app/slots';
import { RequestCard } from '../request-card/RequestCard';
import { applyRemoteSession, resetRemoteLaneBStore } from '../lane-b/remote-session'; // RW1
import { remoteSessionState } from '../lane-b/test-support/remote-session'; // RW1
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
function withMain(outcome: 'delivered' | 'not_pending' = 'delivered') {
  fake = fakeClient({
    'attention.request': ({ requestId }: { requestId: string }) => ({ event: requests[requestId] ?? null }),
    'session.answer': () => ({ outcome }),
  });
  window.maws = fake.client as unknown as PreloadBridge;
}

// W5: the card sits on every session row; both requests' sessions are on MAWS's page.
const needsRow = (title: string) => screen.getByRole('treeitem', { name: title });

beforeEach(() => {
  resetShellStores();
  useCompacting.setState({ held: new Map() }); // UX wave U3b (M4)
  fillStores(nine);
  openInSidebar(at('proj-maws' as ProjectId));
  act(() => useAttention.getState().applyChanged({ appSessionId: readAttention.appSessionId, items: readAttention.items }, TEST_MACHINE));
});
afterEach(() => {
  cleanup();
  delete (window as { maws?: PreloadBridge }).maws;
  useMachines.setState({ roster: 'unread', machines: new Map() });
});

describe.each(['Projects', 'Attention'] as const)('a row’s hover card in the %s view approves read-only only', (view) => {
  beforeEach(() => act(() => useSidebarView.setState((s) => ({ state: { ...s.state, view: view === 'Projects' ? 'projects' : 'attention' } }))));
  it('previews the Bash request with its command and cwd, offers Open session and no Approve', async () => {
    withMain();
    const user = userEvent.setup();
    render(<Sidebar />);
    await hover(user, needsRow('Fix sidebar drag'));
    const card = await screen.findByRole('dialog', { name: 'Fix sidebar drag' });
    expect(await within(card).findByText('git log --oneline')).toBeTruthy();
    expect(within(card).getByText('Bash')).toBeTruthy();
    expect(within(card).getByText('/private/tmp/maws-probe-qqboLh')).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'Open session' })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Deny' })).toBeNull();
    expect(fake.invoked('attention.request')).toHaveLength(1);
  });

  it('offers Approve and Deny for the read-only request, and Approve answers allow once', async () => {
    withMain();
    const user = userEvent.setup();
    render(<Sidebar />);
    await hover(user, needsRow('Charter + research'));
    const card = await screen.findByRole('dialog', { name: 'Charter + research' });
    const approve = await within(card).findByRole('button', { name: 'Approve' });
    expect(within(card).getByRole('button', { name: 'Deny' })).toBeTruthy();
    // the answers take a pointer's click alone, and their tips say so (board ticket 815)
    expect([accessibleDescription(approve), accessibleDescription(within(card).getByRole('button', { name: 'Deny' }))]).toEqual(['Click to approve', 'Click to deny']);
    await user.click(approve);
    expect(fake.invoked('session.answer')).toEqual([
      { appSessionId: bareIdOf('Charter + research'), requestId: 'req-synthetic-read-9a1d4262', answer: { kind: 'permission', decision: 'allow', scope: 'once' } },
    ]);
  });

  it('Enter or Space on a focused Approve or Deny answers nothing; only a pointer click does', async () => {
    withMain();
    const user = userEvent.setup();
    render(<Sidebar />);
    await hover(user, needsRow('Charter + research'));
    const card = await screen.findByRole('dialog', { name: 'Charter + research' });
    const approve = await within(card).findByRole('button', { name: 'Approve' });
    const deny = within(card).getByRole('button', { name: 'Deny' });
    for (const button of [approve, deny]) {
      button.focus();
      expect(document.activeElement).toBe(button); // still focusable and labelled
      await user.keyboard('{Enter}');
      await user.keyboard(' ');
    }
    expect(fake.invoked('session.answer')).toEqual([]);
    expect(useAttention.getState().bySession.get(readAttention.appSessionId)).toEqual(readAttention.items); // still pending
    await user.click(approve);
    expect(fake.invoked('session.answer')).toHaveLength(1);
  });

  it('a synthetic click with no pointer press before it answers nothing', async () => {
    withMain();
    render(<RequestPreview item={readAttention.items[0]} request={requests['req-synthetic-read-9a1d4262']} placement="hover" paneIndex={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }), { detail: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }), { detail: 0 });
    expect(fake.invoked('session.answer')).toEqual([]);
  });

  it('Enter on the focused row answers nothing', async () => {
    withMain();
    const user = userEvent.setup();
    render(<Sidebar />);
    needsRow('Charter + research').focus();
    await screen.findByRole('dialog', { name: 'Charter + research' });
    await user.keyboard('{Enter}');
    expect(fake.invoked('session.answer')).toEqual([]);
  });

  it('shows "Not delivered" when the answer comes back other than delivered', async () => {
    withMain('not_pending');
    const user = userEvent.setup();
    render(<Sidebar />);
    await hover(user, needsRow('Charter + research'));
    const card = await screen.findByRole('dialog', { name: 'Charter + research' });
    await user.click(await within(card).findByRole('button', { name: 'Approve' }));
    expect(await within(card).findByText('Not delivered')).toBeTruthy();
  });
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

  // UX wave U3b (M4; acceptance 10): while the session compacts its activity line says so, and then goes back to what
  // it said
  it('a compacting session: its activity line reads “Compacting…” (the word cut, N117) for as long as it compacts', async () => {
    withMain();
    openInSidebar(at('proj-claude-usage-menubar' as ProjectId));
    const id = idOf('Usage reset countdown');
    act(() => noteCompacting(id, { kind: 'engine' }, true));
    render(<Sidebar />);
    const card = await open('Usage reset countdown');
    expect(within(card).getByTestId('hover-activity').textContent).toBe('Compacting…');
    act(() => noteCompacting(id, { kind: 'engine' }, false));
    expect(within(card).getByTestId('hover-activity').textContent).toBe('Running curl -sI https://example.com | head -1');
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

  it('a foreign-live session names its holder', async () => {
    withMain();
    openInSidebar(at('proj-codex-somersault' as ProjectId));
    render(<Sidebar />);
    const card = await open('Somersault terminal run');
    expect(within(card).getByTestId('hover-activity').textContent).toBe('Running in Terminal'); // the word cut (W75): no pid
    expect(within(card).getByRole('img', { name: 'Live in terminal' })).toBeTruthy();
    expect(within(card).getByTestId('hover-meta').textContent).not.toContain('Live in terminal');
  });

  // E3: whose side thread or fork it is
  it('a side thread or fork names its parent', async () => {
    withMain();
    const charter = bareIdOf('Charter + research'); // fillStores takes the scenario as main's
    const drag = bareIdOf('Fix sidebar drag');
    act(() =>
      fillStores({
        ...nine,
        sessions: nine.sessions.map((r) =>
          r.appId === drag ? { ...r, lineage: { kind: 'fork' as const, parentAppSessionId: charter, parentEngineSessionId: null, openedBy: 'fork' as const } } : r,
        ),
      }),
    );
    render(<Sidebar />);
    const card = await open('Fix sidebar drag');
    expect(within(card).getByTestId('hover-lineage').textContent).toBe('Fork of Charter + research');
    await unhover(userEvent.setup(), needsRow('Fix sidebar drag'));
    const plain = await open('Charter + research');
    expect(within(plain).queryByTestId('hover-lineage')).toBeNull();
  });

  // the word cut (W73): the branch, the worktree's folder its tooltip and description, on its line
  it('a worktree session names its branch, the worktree’s folder its tooltip; a main session its branch', async () => {
    withMain();
    const charter = bareIdOf('Charter + research'); // fillStores takes the scenario as main's
    const drag = bareIdOf('Fix sidebar drag');
    act(() =>
      fillStores({
        ...nine,
        sessions: nine.sessions.map((r) =>
          r.appId === charter
            ? { ...r, worktree: { path: '/work/MAWS-sibling', branch: 'feature/sibling' } }
            : r.appId === drag
              ? { ...r, branch: 'master' }
              : r,
        ),
      }),
    );
    render(<Sidebar />);
    const sibling = await open('Charter + research');
    const place = within(sibling).getByTestId('hover-place');
    expect(place.textContent).toBe('⎇ feature/sibling');
    expect(place.hasAttribute('title')).toBe(false);
    expect(accessibleDescription(place)).toBe('/work/MAWS-sibling');
    expect(within(sibling).queryByTestId('hover-place-path')).toBeNull(); // under the pointer, the folder is the tooltip's
    await unhover(userEvent.setup(), needsRow('Charter + research'));
    const main = await open('Fix sidebar drag');
    expect(within(main).getByTestId('hover-place').textContent).toBe('⎇ master');
  });

  // Fix round 1 of the word cut's M4 task 1: nothing in a hover card takes focus, so a card its row's keyboard focus
  // opened draws at rest what the pointer's card leaves to tooltips: the state word first on the second line, the
  // worktree's folder on a line of its own
  it('a card opened by keyboard focus draws the state word and the worktree’s folder at rest', async () => {
    withMain();
    const charter = bareIdOf('Charter + research');
    act(() => fillStores({ ...nine, sessions: nine.sessions.map((r) => (r.appId === charter ? { ...r, worktree: { path: '/work/MAWS-sibling', branch: 'feature/sibling' } } : r)) }));
    render(<Sidebar />);
    act(() => needsRow('Charter + research').focus());
    const card = await screen.findByRole('dialog', { name: 'Charter + research' });
    const word = card.querySelector('h3')!.parentElement!.querySelector('[role="img"]')!.getAttribute('aria-label')!;
    expect(within(card).getByTestId('hover-meta').textContent!.startsWith(word)).toBe(true);
    expect(within(card).getByTestId('hover-place').textContent).toBe('⎇ feature/sibling');
    expect(within(card).getByTestId('hover-place-path').textContent).toBe('/work/MAWS-sibling');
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

  // A listed row's Enter opens its card itself (`open`), with the keyboard on the row
  it('a listed card its row’s Enter opens draws the state word at rest', async () => {
    const b1 = addressOf(OTHER_MACHINE, 'b1' as AppSessionId);
    useSessions.setState({ listed: new Map([[b1, { ...remoteRow(OTHER_MACHINE, 'b1', { state: 'failed', title: 'Studio build' }), appId: b1 }]]) });
    function Row() {
      const [shown, setShown] = useState(false);
      return (
        <ListedHoverCard appId={b1} title="Studio build" open={shown} onOpenChange={setShown}>
          <div role="treeitem" aria-selected={false} tabIndex={0} onKeyDown={(event) => event.key === 'Enter' && setShown(true)}>
            Studio build
          </div>
        </ListedHoverCard>
      );
    }
    render(<Row />);
    act(() => screen.getByRole('treeitem').focus());
    fireEvent.keyDown(screen.getByRole('treeitem'), { key: 'Enter' });
    const card = await screen.findByRole('dialog', { name: 'Studio build' });
    expect(within(card).getByTestId('hover-meta').textContent).toMatch(/^Failed · /);
    cleanup();
    // a row the pointer focused (a click, which is not `:focus-visible` in a browser and which happy-dom does not model),
    // then Enter: the keyboard is in use on it from the key on
    render(<Row />);
    const matches = HTMLElement.prototype.matches;
    const pointer = vi.spyOn(HTMLElement.prototype, 'matches').mockImplementation(function (this: HTMLElement, selector: string) {
      return selector === ':focus-visible' ? false : matches.call(this, selector);
    });
    await userEvent.setup().click(screen.getByRole('treeitem'));
    pointer.mockRestore();
    fireEvent.keyDown(screen.getByRole('treeitem'), { key: 'Enter' });
    const clicked = await screen.findByRole('dialog', { name: 'Studio build' });
    expect(within(clicked).getByTestId('hover-meta').textContent).toMatch(/^Failed · /);
  });

  // The Task Board's B3 (§19; Q12): another machine's session known by its listing alone, whose row draws the task's mark,
  // shows the task on its card too: the mark, "Task for you" and the title, with no Open, there being no board of its
  // machine here
  it('a listed card whose session’s shown item is a task: its mark, Task for you and the title, and no Open', async () => {
    const b1 = addressOf(OTHER_MACHINE, 'b1' as AppSessionId);
    useSessions.setState({ listed: new Map([[b1, { ...remoteRow(OTHER_MACHINE, 'b1', { state: 'idle', title: 'Studio build' }), appId: b1 }]]) });
    const task = item(b1, 'async_input', '2026-09-01T00:00:00.000Z', { id: addressOf(OTHER_MACHINE, 'board:t7') as never, request: { requestId: 't7' as RequestId, toolUseId: null, taskId: null, agentId: null }, summary: 'Log in to the cloud console' });
    useAttention.setState({ bySession: new Map([[b1, [task]]]) });
    const off = registerTranscriptActions({ openTaskBoard: () => {} });
    try {
      render(
        <ListedHoverCard appId={b1} title="Studio build" open onOpenChange={() => {}}>
          <div role="treeitem" aria-selected={false} tabIndex={0}>
            Studio build
          </div>
        </ListedHoverCard>,
      );
      const card = await screen.findByRole('dialog', { name: 'Studio build' });
      expect(within(card).getAllByRole('img', { name: 'Task for you' }).length, 'the row’s glyph').toBeGreaterThan(0);
      const shown = within(card).getByRole('group', { name: 'Task for you: Log in to the cloud console' });
      expect(within(shown).getByRole('heading', { name: 'Log in to the cloud console' })).toBeTruthy();
      expect(within(shown).queryByRole('button'), 'another machine’s task: no board here').toBeNull();
    } finally {
      off();
    }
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

  it('a card opened by the pointer leaves the state word to the glyph', async () => {
    withMain();
    render(<Sidebar />);
    const card = await open('Charter + research');
    const word = card.querySelector('h3')!.parentElement!.querySelector('[role="img"]')!.getAttribute('aria-label')!;
    expect(within(card).getByTestId('hover-meta').textContent).not.toContain(word);
  });

  // UX wave U8c-2 (M4 decision 11): the row's worktree mark and the card's "worktree <name>" follow the agent: a session
  // whose agent reached a linked worktree by `cd` or by the tool shows both, and neither once the agent is back in its
  // launch checkout, where the card keeps its branch line.
  it('marks the row and names the worktree the agent reached by cd or by the tool, and neither once it is back', async () => {
    withMain();
    const charter = bareIdOf('Charter + research');
    const W1 = '/work/repo/.claude/worktrees/w1';
    const put = (over: Partial<SessionRecord>) =>
      act(() => fillStores({ ...nine, sessions: nine.sessions.map((r) => (r.appId === charter ? { ...r, directory: '/work/repo', worktree: null, branch: 'master', ...over } : r)) }));
    const mark = () => within(needsRow('Charter + research')).queryByTestId('row-branch');
    const cases: [Partial<SessionRecord>, string | null, string][] = [
      [{ agentFolder: { checkout: W1, cwd: `${W1}/src`, branch: 'w1', linked: true } }, W1, '⎇ w1'], // a cd
      [{ directory: W1, worktree: { path: W1, branch: 'w1' }, launchFolder: '/work/repo', branch: 'w1' }, W1, '⎇ w1'], // the tool
      [{ agentFolder: { checkout: '/work/repo', cwd: '/work/repo', branch: 'master', linked: false } }, null, '⎇ master'], // back by cd
      [{ directory: W1, worktree: { path: W1, branch: 'w1' }, launchFolder: '/work/repo', branch: 'w1', agentFolder: { checkout: '/work/repo', cwd: '/work/repo', branch: 'master', linked: false } }, null, '⎇ master'], // filed in the worktree, back by cd
    ];
    for (const [over, worktree, place] of cases) {
      put(over);
      const view = render(<Sidebar />);
      expect(mark() !== null).toBe(worktree !== null);
      const card = await open('Charter + research');
      expect(within(card).getByTestId('hover-place').textContent).toBe(place);
      expect(accessibleDescription(within(card).getByTestId('hover-place')) || null).toBe(worktree);
      view.unmount();
    }
  });

  // P5 O6 M5; this Mac is named only where it cannot be reached (the attention sidebar's one line of project and age)
  it('names the session’s project, and an offline machine with its last sighting', async () => {
    withMain();
    const since = new Date(Date.now() - 5 * 60_000).toISOString();
    const roster = (state: 'up' | 'down') =>
      useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'Studio', local: true, state, since, generation: 0 }]);
    act(() => roster('up'));
    render(<Sidebar />);
    const up = await open('Fix sidebar drag');
    expect(within(up).getByTestId('hover-project').textContent).toBe('MAWS');
    expect(within(up).queryByTestId('hover-machine')).toBeNull();
    cleanup();
    act(() => roster('down'));
    render(<Sidebar />);
    await hover(userEvent.setup(), needsRow('Fix sidebar drag, machine offline'));
    const card = await screen.findByRole('dialog', { name: 'Fix sidebar drag' });
    expect(within(card).getByTestId('hover-machine').textContent).toBe(`Studio · offline · last seen ${formatAgo(5 * 60_000, { narrow: true })}`);
  });

  // The UX wave, U9 (O-39, A2): a machine reconnecting within the minute an act is held is not said to be offline
  it('says nothing of a machine that is only reconnecting, its row not greyed', async () => {
    withMain();
    act(() => useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'Studio', local: false, state: 'down', since: new Date().toISOString(), generation: 1 }]));
    render(<Sidebar />);
    expect(within(await open('Fix sidebar drag')).queryByTestId('hover-machine')).toBeNull();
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

  it('opens on the project row’s keyboard focus, says nothing of worktrees outside a repository, and a machine’s own row has none', async () => {
    fillStores({ ...nine, sessions: nine.sessions.map((r) => (r.projectId === null ? { ...r, directory: '/Users/me/MAWS/2026-09-28-ab2c' } : r)) });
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
    act(() => screen.getByRole('treeitem', { name: 'codex_somersault' }).blur());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'codex_somersault' })).toBeNull());
    act(() => screen.getByRole('treeitem', { name: 'No project' }).focus());
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(screen.queryByRole('dialog', { name: 'No project' })).toBeNull();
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

  it('says that it waits where it runs, with what for', async () => {
    withMain();
    expect(await wants({ held: { state: 'waiting', since: iso(HOUR), what: 'permission prompt' }, holder: { kind: 'terminal', pid: 1 } })).toBe('Asks for your permission, where it runs');
  });
  it('says what a background job needs in the job’s own words', async () => {
    withMain();
    expect(await wants({ held: { state: 'blocked', since: iso(HOUR), what: 'the release date' }, holder: { kind: 'background_job', pid: 1 } as never })).toBe('Waits for you where it runs: the release date');
  });
  it('has the row’s own mark where nothing runs: a tick is what the person completed', async () => {
    withMain();
    await wants({ person: person({ addressed: { uuid: 'a' as never, at: iso(HOUR) } }), unread: true });
    const card = screen.getByRole('dialog', { name: 'One' });
    expect(within(card).getByRole('img', { name: 'Wrote to you' })).toBeTruthy();
    expect(within(card).queryByRole('img', { name: /^(Done|Idle)/ })).toBeNull();
  });
  it('says that its last turn stopped on an error', async () => {
    withMain();
    expect(await wants({ person: person({ error: { uuid: 'e' as never, at: iso(HOUR) } }) })).toBe('Its last turn stopped on an error');
  });
  it('says that it wrote, only while its words are not known', async () => {
    withMain();
    expect(await wants({ person: person({ addressed: { uuid: 'a' as never, at: iso(HOUR) } }) })).toBe('It wrote to you');
    act(() => useSessions.getState().applyDigest(digest(at('one'), { lastAssistantLine: 'Ready to try.' }), TEST_MACHINE));
    expect(screen.queryByTestId('hover-wants')).toBeNull();
    expect(screen.getByTestId('hover-answer').textContent).toBe('Ready to try.');
  });
  it('says that a snooze has run out', async () => {
    withMain();
    act(() => useTriage.setState({ entries: new Map([[at('one' as AppSessionId), { state: 'snoozed', until: iso(HOUR), at: iso(HOUR + 60_000), covers: { waits: [], addressedAt: null, errorAt: null }, revision: 1, undoable: true }]]) }));
    expect(await wants({ person: person() })).toBe('Your snooze has run out');
  });
});

describe('request preview', () => {
  const WHEN = '2026-09-28T10:00:00.000Z';
  const itemFor = (id: string, kind: AttentionItem['kind'], requestId: string) =>
    pageItem(id, kind, WHEN, { request: { requestId: requestId as RequestId, toolUseId: null, taskId: null, agentId: null } });

  it('Deny sends a plain deny with no scope', async () => {
    withMain();
    const request = requests['req-synthetic-read-9a1d4262'];
    render(<RequestPreview item={readAttention.items[0]} request={request} placement="hover" paneIndex={null} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Deny' }));
    expect(fake.invoked('session.answer')).toEqual([
      { appSessionId: bareIdOf('Charter + research'), requestId: 'req-synthetic-read-9a1d4262', answer: { kind: 'permission', decision: 'deny' } },
    ]);
  });

  // RW1 delayed approval: on a lane B session another machine runs, the preview's answer names the exact event it shows
  it('on another machine, Approve names the event the preview shows', async () => {
    withMain();
    const REMOTE = addressOf(OTHER_MACHINE, 'app-remote' as AppSessionId);
    applyRemoteSession(remoteSessionState(REMOTE));
    try {
      const request = { ...requests['req-synthetic-read-9a1d4262']!, id: 'app-remote:L1:7:0' } as SessionEvent;
      render(<RequestPreview item={{ ...readAttention.items[0]!, appSessionId: REMOTE }} request={request} placement="hover" paneIndex={null} />);
      await userEvent.setup().click(screen.getByRole('button', { name: 'Approve' }));
      await waitFor(() => expect(fake.invoked('session.answer')).toHaveLength(1));
      expect(fake.invoked('session.answer')[0]).toMatchObject({ requestId: 'req-synthetic-read-9a1d4262', presentedEventId: 'app-remote:L1:7:0' });
    } finally {
      resetRemoteLaneBStore();
    }
  });

  // RW1: main could not tell whether the preview's answer was applied: said so, its answers disabled, and held by the
  // request's item so no other placement offers it again
  it('on another machine, an answer main could not confirm leaves no second answer here', async () => {
    fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    const REMOTE = addressOf(OTHER_MACHINE, 'app-remote' as AppSessionId);
    applyRemoteSession(remoteSessionState(REMOTE));
    try {
      const request = { ...requests['req-synthetic-read-9a1d4262']!, id: 'app-remote:L1:7:0' } as SessionEvent;
      const asked = { ...readAttention.items[0]!, appSessionId: REMOTE };
      render(<RequestPreview item={asked} request={request} placement="hover" paneIndex={null} />);
      await userEvent.setup().click(screen.getByRole('button', { name: 'Approve' }));
      await act(() => fake.fail('session.answer', 'Not confirmed on the other machine', 'host_unavailable', { refusal: 'answer-unconfirmed' }));
      expect(screen.getByRole('alert').textContent).toContain('Couldn’t confirm the answer');
      expect(screen.queryByText('Not delivered')).toBeNull();
      expect((screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole('button', { name: 'Deny' }) as HTMLButtonElement).disabled).toBe(true);
      expect(useAttention.getState().deliveries.get(asked.id)).toEqual({ phase: 'unconfirmed', detail: 'Not confirmed on the other machine' });
      expect(fake.invoked('session.answer')).toHaveLength(1);
    } finally {
      resetRemoteLaneBStore();
    }
  });

  it('on another machine, an answer unconfirmed at the bound is offered again once it is proven never applied', async () => {
    fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    const REMOTE = addressOf(OTHER_MACHINE, 'app-remote' as AppSessionId);
    applyRemoteSession(remoteSessionState(REMOTE));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const request = { ...requests['req-synthetic-read-9a1d4262']!, id: 'app-remote:L1:7:0' } as SessionEvent;
      render(<RequestPreview item={{ ...readAttention.items[0]!, appSessionId: REMOTE }} request={request} placement="hover" paneIndex={null} />);
      const approve = screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement;
      fireEvent.pointerDown(approve);
      fireEvent.click(approve, { detail: 1 });
      await act(() => vi.advanceTimersByTimeAsync(ANSWER_CONFIRM_MS));
      expect(screen.getByRole('alert').textContent).toContain('Couldn’t confirm the answer');
      expect(approve.disabled).toBe(true);
      await act(() => fake.fail('session.answer', 'Not sent: mini never received it', 'host_unavailable', { refusal: 'not-sent' }));
      expect(screen.getByText('Not delivered')).toBeTruthy();
      expect(approve.disabled).toBe(false);
    } finally {
      vi.useRealTimers();
      resetRemoteLaneBStore();
    }
  });

  // The branch panel's finding 4 (ruled, fail closed): the hover card offers no Approve for a fetch by a user's HTTP
  // server named `web`, nor for one whose server says plugin: no recording tells the web plugin's server apart by name.
  it('offers no Approve for a fetch named mcp__web__fetch, whatever server it came from', () => {
    for (const source of ['user', 'plugin']) {
      const fetch = ev('permission.requested', { requestId: 'req-synthetic-read-9a1d4262', toolName: 'mcp__web__fetch', input: { url: 'https://example.com' }, mcpServer: { name: 'web', source } });
      const { unmount } = render(<RequestPreview item={readAttention.items[0]} request={fetch} placement="hover" paneIndex={null} />);
      expect(screen.queryByRole('button', { name: 'Approve' }), source).toBeNull();
      expect(screen.getByRole('button', { name: 'Open session' }), source).toBeTruthy();
      unmount();
    }
    render(<RequestPreview item={readAttention.items[0]} request={requests['req-synthetic-read-9a1d4262']} placement="hover" paneIndex={null} />);
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy(); // the same item with its read is still offered
  });

  it('never offers Approve outside the hover placement', () => {
    render(<RequestPreview item={readAttention.items[0]} request={requests['req-synthetic-read-9a1d4262']} placement="card" paneIndex={null} />);
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open session' })).toBeTruthy();
  });

  it('shows a question’s headers and options', () => {
    const q = page.attention.find((a) => a.appSessionId === idOf('Sidebar interaction pass'))!;
    render(<RequestPreview item={q.items[0]} request={Object.values(q.requests)[0]} placement="hover" paneIndex={null} />);
    expect(screen.getByText('Color')).toBeTruthy();
    expect(screen.getByText('Which color do you prefer?')).toBeTruthy();
    expect(screen.getByText('Red')).toBeTruthy();
    expect(screen.getByText('Pear')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('shows the first six lines of a plan', () => {
    const plan = ev('plan.requested', {
      requestId: 'r1', toolUseId: 'toolu_1', plan: ['# Plan', '1. one', '2. two', '3. three', '4. four', '5. five', '6. six'].join('\n'), input: {},
    });
    render(<RequestPreview item={itemFor('a1', 'plan', 'r1')} request={plan} placement="hover" paneIndex={null} />);
    const preview = screen.getByTestId('request-input');
    expect(preview.textContent).toContain('5. five');
    expect(preview.textContent).not.toContain('6. six');
  });

  it('shows the path of a file tool, pretty JSON for others, and the requesting agent', () => {
    const edit = ev('permission.requested', { toolName: 'Edit', input: { file_path: '/r/src/app.ts', old_string: 'a', new_string: 'b' }, agentId: 'agent-7' });
    const { unmount } = render(<RequestPreview item={itemFor('a1', 'permission', 'req_1')} request={edit} placement="hover" paneIndex={null} />);
    expect(screen.getByTestId('request-input').textContent).toBe('/r/src/app.ts');
    expect(screen.getByText('from agent agent-7')).toBeTruthy();
    unmount();
    const mcp = ev('permission.requested', { toolName: 'mcp__x__y', input: { a: 1 } });
    render(<RequestPreview item={itemFor('a1', 'permission', 'req_1')} request={mcp} placement="hover" paneIndex={null} />);
    expect(screen.getByTestId('request-input').textContent).toBe('{\n  "a": 1\n}');
  });

  // UX wave U8c-2 (M4 decision 3): the fallback preview's folder line says where the call will run, the agent's folder.
  it('names the agent’s folder in its folder line after a move', () => {
    const id = readAttention.items[0].appSessionId;
    const W1 = '/work/repo/.claude/worktrees/w1';
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(id, { ...s.records.get(id)!, directory: '/work/repo', worktree: null, agentFolder: { checkout: W1, cwd: `${W1}/src`, branch: 'w1', linked: true } }), recordsVersion: s.recordsVersion + 1 })));
    render(<RequestPreview item={readAttention.items[0]} request={requests['req-synthetic-read-9a1d4262']} placement="card" paneIndex={null} />);
    expect(screen.getByText(`${W1}/src`).getAttribute('title')).toBe(`${W1}/src`);
  });

  // UX wave U1b (M3): the slot's two placements, card and hover, each offer Open session
  it.each(['card', 'hover'] as const)('offers Open session in the %s placement', (placement) => {
    render(<RequestPreview item={readAttention.items[0]} request={requests['req-synthetic-read-9a1d4262']} placement={placement} paneIndex={null} />);
    expect(screen.getByRole('button', { name: 'Open session' })).toBeTruthy();
  });

  it('shows the item’s summary while the request is not known', () => {
    render(<RequestPreview item={pageItem('a1', 'interrupted', WHEN, { summary: 'Session interrupted, 1 approval lost' })} request={null} placement="hover" paneIndex={null} />);
    expect(screen.getByText('Session interrupted, 1 approval lost')).toBeTruthy();
  });

  it('never offers Approve for a foreign-live session', () => {
    const foreign = bareIdOf('Somersault terminal run');
    const read = ev('permission.requested', { toolName: 'Read', input: { file_path: '/r/a.md' } });
    render(<RequestPreview item={itemFor(foreign as AppSessionId, 'permission', 'req_1')} request={read} placement="hover" paneIndex={null} />);
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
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

  it.each(['delivered', 'write_failed', 'not_pending'] as const)('shows the actual choices and text, answers the ask once, and handles %s without queueing a follow-up', async (outcome) => {
    const card = await open();
    const blue = await within(card).findByRole('radio', { name: 'Blue' });
    expect(within(card).getByText('Which colour?')).toBeTruthy();
    expect(within(card).queryByRole('textbox', { name: `Reply to ${title}` })).toBeNull();
    await userEvent.click(blue);
    const text = within(card).getByRole('textbox', { name: 'What title?' });
    await userEvent.type(text, 'Release notes');
    const submit = within(card).getByRole('button', { name: 'Submit' });
    await userEvent.click(submit);
    await waitFor(() => expect(fake.invoked('maws.ask.answer')).toEqual([{
      appSessionId: bareIdOf(title), askId: event.askId, answers: [
        { id: 'q1', question: 'Which colour?', status: 'answered', value: ['Blue'] },
        { id: 'q2', question: 'What title?', status: 'answered', value: 'Release notes' },
      ],
    }]));
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(submit);
    expect(fake.invoked('maws.ask.answer')).toHaveLength(1);
    await act(() => fake.reply('maws.ask.answer', { outcome }));
    if (outcome === 'write_failed') {
      expect((within(card).getByRole('textbox', { name: 'What title?' }) as HTMLTextAreaElement).value).toBe('Release notes');
      expect(within(card).getByRole('alert')).toBeTruthy();
      expect(within(card).getByRole('button', { name: 'Retry' })).toBeTruthy();
    } else {
      await waitFor(() => expect(within(card).queryByRole('button', { name: 'Submit' })).toBeNull());
    }
    expect(fake.invoked('session.send')).toEqual([]);
    expect(fake.invoked('session.steer')).toEqual([]);
    expect(fake.invoked('session.answer')).toEqual([]);
  });

  it('keeps the question draft when the card closes, sharing it with the question sheet', async () => {
    applyAskEvents(id, [event]);
    let card = await open();
    await userEvent.click(await within(card).findByRole('radio', { name: 'Blue' }));
    await userEvent.type(within(card).getByRole('textbox', { name: 'What title?' }), 'Keep this answer');
    await userEvent.click(screen.getByRole('searchbox'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: title })).toBeNull());
    await hover(userEvent.setup(), needsRow(title));
    card = await screen.findByRole('dialog', { name: title });
    expect(within(card).getByRole('radio', { name: 'Blue' }).getAttribute('aria-checked')).toBe('true');
    expect((within(card).getByRole('textbox', { name: 'What title?' }) as HTMLTextAreaElement).value).toBe('Keep this answer');
    expect(fake.invoked('maws.ask.answer')).toEqual([]);
  });

  it('does not offer a follow-up reply while a native question is waiting either', async () => {
    const native = ev('question.requested', { questions: [{ header: 'Colour', question: 'Which colour?', multiSelect: false, options: [{ label: 'Blue', description: 'Calm', preview: null }] }] });
    fake = fakeClient({ 'attention.request': { event: native } });
    window.maws = fake.client as unknown as PreloadBridge;
    const card = await open();
    expect(await within(card).findByText('Which colour?')).toBeTruthy();
    expect(within(card).queryByRole('textbox', { name: `Reply to ${title}` })).toBeNull();
    expect(within(card).getByRole('button', { name: 'Open session' })).toBeTruthy();
  });
});

describe('hover quick reply', () => {
  it.each([false, true])('sends to the hovered session, preserving the composer queue policy (busy=%s)', async (busy) => {
    const id = idOf('Charter + research');
    fake = fakeClient({
      'attention.request': { event: null },
      'session.queue.list': { entries: [], paused: false },
      'session.send': { disposition: 'sent', queueId: 'q1', messageUuid: '11111111-1111-4111-8111-111111111111' },
      'session.steer': { messageUuid: '11111111-1111-4111-8111-111111111111' },
    });
    window.maws = fake.client as unknown as PreloadBridge;
    useSessions.getState().applyStatus({ appSessionId: id, status: status(id, { turn: busy ? humanTurn : null }) }, TEST_MACHINE);
    render(<Sidebar />);
    await hover(userEvent.setup(), needsRow('Charter + research'));
    const card = await screen.findByRole('dialog', { name: 'Charter + research' });
    const reply = within(card).getByRole('textbox', { name: 'Reply to Charter + research' });
    await userEvent.type(reply, 'Please use the smaller layout');
    await userEvent.click(within(card).getByRole('button', { name: 'Send reply' }));
    await waitFor(() => expect(fake.invoked(busy ? 'session.steer' : 'session.send')).toEqual([
      { appSessionId: bareIdOf('Charter + research'), content: 'Please use the smaller layout', ...(busy ? { priority: 'next' } : {}) },
    ]));
    expect(fake.invoked(busy ? 'session.send' : 'session.steer')).toEqual([]);
    await waitFor(() => expect((reply as HTMLInputElement).value).toBe(''));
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

// l1-sessions-13 review: the send belongs with the draft, which outlives the card.
it('a reply still sending when the card closes is still sending when it reopens: no second send, and its answer clears only that draft', async () => {
  const id = idOf('Charter + research');
  fake = fakeClient({ 'attention.request': { event: null }, 'session.queue.list': { entries: [], paused: false } });
  window.maws = fake.client as unknown as PreloadBridge;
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
  expect(input.value).toBe('Only once');
  expect(input.readOnly).toBe(true);
  expect((within(card).getByRole('button', { name: 'Send reply' }) as HTMLButtonElement).disabled).toBe(true);
  await userEvent.type(input, ' more{Enter}');
  expect(fake.invoked('session.send')).toHaveLength(1);
  await act(() => fake.reply('session.send', { disposition: 'sent', queueId: 'q1', messageUuid: '11111111-1111-4111-8111-111111111111' }));
  await waitFor(() => expect(input.value).toBe(''));
  expect(within(card).getByRole('status').textContent).toBe('Sent');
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

  it('closes on a press outside it', async () => {
    await openWithReplyFocused();
    fireEvent.pointerDown(document.body);
    await closed();
  });
});

// The hosted Macs, 2026-10-26: the pointer left a row in the frame after its card's open delay ran out, before the open
// had rendered. Radix's controlled HoverCard checks a change against the `open` it last rendered, so the close that leave
// scheduled read the card as closed already and the card stayed open; a pointer back as a close lands is the same race
// the other way. Each change renders at once.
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

  // Board 939's rule, on the cards: a row that comes under a pointer at rest (a session that comes to need the person, listed above it, moves the
  // tree down) is entered with no movement and opens nothing, where its card would stand over the main area unasked; the
  // pointer's first movement on it arms the delay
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

  // Radix opens nothing for touch; nor does a touch's move
  it('opens nothing for a touch moving on its row', async () => {
    vi.useFakeTimers();
    render(
      <SidebarHoverCard label="Row card" content={<p>card body</p>}>
        <a href="#row">row</a>
      </SidebarHoverCard>,
    );
    const row = screen.getByText('row');
    fireEvent.pointerEnter(row, { pointerType: 'touch' });
    fireEvent.pointerMove(row, { pointerType: 'touch', clientX: 70, clientY: 1 });
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.queryByRole('dialog', { name: 'Row card' })).toBeNull();
  });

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

  it('opens again for a pointer back on its row as it closes', async () => {
    vi.useFakeTimers();
    render(
      <SidebarHoverCard label="Row card" content={<p>card body</p>}>
        <a href="#row">row</a>
      </SidebarHoverCard>,
    );
    const row = screen.getByText('row');
    fireEvent.pointerEnter(row, { pointerType: 'mouse' });
    fireEvent.pointerMove(row, { pointerType: 'mouse', clientX: 2, clientY: 1 }); // a movement on the row arms the delay (board 939)
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByRole('dialog', { name: 'Row card' })).toBeTruthy();
    fireEvent.pointerLeave(row, { pointerType: 'mouse' });
    vi.advanceTimersByTime(150); // the close delay runs out, its render not done yet
    fireEvent.pointerEnter(row, { pointerType: 'mouse' }); // and the pointer is back
    fireEvent.pointerMove(row, { pointerType: 'mouse', clientX: 3, clientY: 1 }); // a movement on the row arms the delay (board 939)
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByRole('dialog', { name: 'Row card' })).toBeTruthy();
  });
});
