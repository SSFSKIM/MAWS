// The summary's push-state row as E6 grew it (E6 execution document, Design §6, T4.2): the push text opens Source
// control, and a second row says the PR's state from `scm.status` and `scm.pr.state` (shared with the tool's header by
// query key), with Install, Sign in and a manual refresh; the PR state is polled only while there is something to ask.
import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandName } from '@shared/ipc/schema';
import type { GitStatus } from '@shared/ipc/schema/git';
import type { ScmGhState, ScmPrState, ScmPrStateInput, ScmStatus } from '@shared/ipc/schema/scm';
import { bareOf } from '@shared/machine/address';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { ipc } from '../../ipc/client';
import { connectPanelEvents } from '../../ipc/events';
import { checkoutKey } from '../../ipc/machine';
import { queryClient } from '../../ipc/query';
import { PULL_TOOL } from '../../pulls/open';
import { pullTool } from '../../pulls/PullTool';
import { A, panelOf, probeTool, resetPanelStores } from '../../test-support/panel';
import { useGit } from '../../stores/git';
import { resetScmQueries } from '../../tools/scm/queries';
import { panelHost, registerPanelTool } from '../host';
import { PushState } from './PushState';
import { TEST_MACHINE } from '../../../../../test/support/machine';
import { preloadOf } from '../../test-support/preload-of';
import { accessibleDescription } from '../../test-support/accessible-text';

const DIR = `/work/${A}`; // A's directory in the builders' record (P5 O6 M2: built from A's address)
const MAIN_A = bareOf(A); // P5 O6 M2: A as main (the fake bridge) is asked and speaks of it
const GIT: GitStatus = {
  repoRoot: DIR, gitDir: `${DIR}/.git`, commonDir: `${DIR}/.git`, isWorktree: false, branch: 'feature', head: 'abcdef1234567', upstream: 'origin/feature',
  remoteUrl: 'git@github.com:o/r.git', ahead: 0, behind: 0, dirty: false, stashCount: 0, checkedAt: '2026-10-06T10:00:00.000Z', files: [],
};
const READY: ScmGhState = { state: 'ready', path: '/bin/gh', version: 'gh version 2.97.0' };
const SCM: ScmStatus = {
  directory: DIR, repository: true, trusted: true, trustKey: DIR, remotes: [{ name: 'origin', url: 'https://github.com/o/r.git' }],
  defaultRemote: 'origin', defaultBase: 'main', gh: READY, checkedAt: '2026-10-06T10:00:00.000Z',
};
const check = (bucket: 'pass' | 'pending', name: string) => ({ name, bucket, state: bucket.toUpperCase(), link: null, workflow: null });
const PR: ScmPrState = {
  checkedAt: '2026-10-06T10:00:01.000Z', branch: 'feature', gh: READY, error: null,
  pr: {
    number: 12, url: 'https://github.com/o/r/pull/12', title: 'Panel PR', state: 'OPEN', isDraft: false, reviewDecision: null, baseRefName: 'main', headRefName: 'feature',
    mergeStateStatus: 'CLEAN', checks: { summary: 'pending', items: [check('pass', 'lint'), check('pass', 'unit'), check('pending', 'e2e')] },
  },
};
// Another PR, for the answers that must differ from the first one's (the word cut, P43: a branch with no PR draws no row)
const OTHER_PR = (branch: string, over: Partial<ScmPrState> = {}): ScmPrState => ({ ...PR, branch, ...over, pr: { ...PR.pr!, number: 14, url: 'https://github.com/o/r/pull/14', headRefName: branch } });
const PASSED: ScmPrState = { ...PR, checkedAt: '2026-10-06T10:01:00.000Z', pr: { ...PR.pr!, checks: { summary: 'pass', items: [check('pass', 'lint'), check('pass', 'unit'), check('pass', 'e2e')] } } };

let fake: FakeClient;
let offPanel: () => void = () => {};

function bridge(over: Partial<Record<CommandName, unknown>> = {}) {
  fake = fakeClient({
    'git.watch': GIT, 'git.diff': { patch: '', files: [] }, 'git.unwatch': undefined, 'layout.get': { value: null }, 'layout.set': undefined,
    'layout.openExternal': undefined, 'fs.workflows': { runs: [] }, 'scm.status': SCM,
    'scm.pr.state': (input: ScmPrStateInput) => (input.refresh ? PASSED : PR),
    ...over,
  });
  window.maws = preloadOf(fake);
  queryClient.clear(); // a case that mounts again starts from main's new answers
  offPanel();
  offPanel = connectPanelEvents(ipc); // as App.tsx connects it: C4's changes into the git store, and the scm queries' re-reads
}

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const push = () => screen.getByRole('region', { name: 'Push state' });
const prLine = () => within(push()).queryByTestId('pr-line');
// The line answers after main's two reads, however many turns that takes under load.
const lineReads = (text: string) => waitFor(() => expect(prLine()?.textContent).toBe(text));

function PushFixture() {
  useEffect(() => useGit.getState().watch(TEST_MACHINE, DIR), []);
  return <QueryClientProvider client={queryClient}><PushState directory={DIR} appSessionId={A} /></QueryClientProvider>;
}

async function mount() {
  const view = render(<PushFixture />);
  for (let i = 0; i < 4; i++) await settle();
  return view;
}

beforeEach(() => {
  resetPanelStores();
  bridge();
});
afterEach(() => {
  offPanel();
  offPanel = () => {};
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('push state row shows PR state, install and sign-in states and opens the tool', () => {
  it('reads the PR, its state and its checks, polling the shared query with refresh off; the number opens the PR', async () => {
    const user = userEvent.setup();
    await mount();
    await lineReads('PR #12 · 1 pending');
    expect(fake.invoked('scm.status')).toEqual([{ appSessionId: MAIN_A }]);
    expect(fake.invoked('scm.pr.state')).toEqual([{ appSessionId: MAIN_A, refresh: false }]);
    await user.click(within(push()).getByRole('button', { name: 'PR #12' }));
    expect(fake.invoked('layout.openExternal')).toEqual([{ url: 'https://github.com/o/r/pull/12' }]);
  });

  it('opens the PR as a tab of the session where the app has one, and on GitHub with ⌘', async () => {
    const off = registerPanelTool(pullTool);
    await mount();
    await lineReads('PR #12 · 1 pending');
    const number = within(push()).getByRole('button', { name: 'PR #12' });
    fireEvent.click(number, { metaKey: true });
    expect(fake.invoked('layout.openExternal')).toEqual([{ url: 'https://github.com/o/r/pull/12' }]);
    fireEvent.click(number);
    expect(panelOf(A)?.tabs.map(({ toolId }) => toolId)).toEqual([PULL_TOOL]);
    expect(fake.invoked('layout.openExternal')).toHaveLength(1);
    act(off);
  });

  it('Refresh asks gh again, shows its answer and re-reads scm.status', async () => {
    const user = userEvent.setup();
    await mount();
    await lineReads('PR #12 · 1 pending');
    const refresh = within(push()).getByRole('button', { name: 'Refresh PR state' });
    expect(accessibleDescription(refresh), 'when it last asked, its description and its tooltip').toMatch(/^Checked /);
    expect(refresh.hasAttribute('title')).toBe(false);
    await user.click(refresh);
    await lineReads('PR #12'); // the word cut (P44): an open PR whose checks passed says its number alone
    expect(fake.invoked('scm.pr.state')).toEqual([{ appSessionId: MAIN_A, refresh: false }, { appSessionId: MAIN_A, refresh: true }]);
    await waitFor(() => expect(fake.invoked('scm.status')).toEqual([{ appSessionId: MAIN_A }, { appSessionId: MAIN_A }]));
  });

  // UX wave U8c-2 (M6; M4's re-review): a Refresh still out when the agent moves was asked of the checkout it left. The
  // move resets the PR state (ipc/events.ts, `resetScmQueries`); the held answer, landing after it, is not written over
  // the new checkout's.
  it('writes no Refresh answer that lands after a move reset the PR state', async () => {
    const user = userEvent.setup();
    let moved = false;
    bridge({ 'scm.pr.state': () => (moved ? OTHER_PR('feature') : PR) });
    let held!: (answer: ScmPrState) => void;
    const invoke = fake.client.invoke;
    fake.client.invoke = ((command: CommandName, input: never, opts: never) =>
      command === 'scm.pr.state' && (input as ScmPrStateInput).refresh
        ? (void invoke(command, input, opts), new Promise((resolve) => (held = (value) => resolve({ ok: true, value })))) // recorded, then held
        : invoke(command, input, opts)) as never;
    await mount();
    await lineReads('PR #12 · 1 pending');
    await user.click(within(push()).getByRole('button', { name: 'Refresh PR state' }));
    await waitFor(() => expect(fake.invoked('scm.pr.state')).toContainEqual({ appSessionId: MAIN_A, refresh: true }));
    moved = true;
    act(() => resetScmQueries((appSessionId) => appSessionId === A));
    await lineReads('PR #14 · 1 pending'); // the new checkout's answer
    held(PASSED); // the old checkout's Refresh lands
    for (let i = 0; i < 4; i++) await settle();
    expect(prLine()?.textContent).toBe('PR #14 · 1 pending');
  });

  // The branch review (finding 7): the PR state is the checkout's as well as the session's. Two checkouts on branches of
  // one name (a worktree made with --force) have each its own answer: the row shown for the other one says nothing of the
  // first one's PR while its own answer is out, and then says its own.
  it('shows no PR of another checkout on a branch of the same name', async () => {
    const OTHER_DIR = `${DIR}/.claude/worktrees/again`;
    let held!: (answer: ScmPrState) => void;
    const invoke = fake.client.invoke;
    let asks = 0;
    fake.client.invoke = ((command: CommandName, input: never, opts: never) => {
      if (command !== 'scm.pr.state') return invoke(command, input, opts);
      asks += 1;
      if (asks === 1) return invoke(command, input, opts);
      void invoke(command, input, opts); // recorded, then held
      return new Promise((resolve) => (held = (value) => resolve({ ok: true, value })));
    }) as never;
    function At({ directory }: { directory: string }) {
      useEffect(() => useGit.getState().watch(TEST_MACHINE, directory), [directory]);
      return <QueryClientProvider client={queryClient}><PushState directory={directory} appSessionId={A} /></QueryClientProvider>;
    }
    const view = render(<At directory={DIR} />);
    await lineReads('PR #12 · 1 pending');
    view.rerender(<At directory={OTHER_DIR} />);
    for (let i = 0; i < 4; i++) await settle();
    expect(prLine()?.textContent ?? '').not.toContain('#12');
    await waitFor(() => expect(asks).toBe(2));
    act(() => held(OTHER_PR('feature')));
    await lineReads('PR #14 · 1 pending');
  });

  it('draws no PR row for a branch with no PR, and says why the PR state is unavailable', async () => {
    bridge({ 'scm.pr.state': { ...PR, pr: null } });
    let view = await mount();
    await waitFor(() => expect(fake.invoked('scm.pr.state')).toHaveLength(1));
    for (let i = 0; i < 4; i++) await settle();
    expect(prLine()).toBeNull(); // the word cut (P43)
    expect(within(push()).queryByRole('button', { name: 'Refresh PR state' })).toBeNull();
    expect(within(push()).queryByText(/No PR/)).toBeNull();
    view.unmount();
    bridge({ 'scm.pr.state': { ...PR, pr: null, error: 'gh pr view: HTTP 502' } });
    view = await mount();
    await lineReads('PR state unavailable · gh pr view: HTTP 502');
    view.unmount();
    bridge();
    const invoke = fake.client.invoke;
    fake.client.invoke = (async (command: CommandName, input: never) =>
      command === 'scm.status' ? { ok: false, error: { code: 'internal', message: 'unknown app session: app-a' } } : invoke(command, input)) as never;
    await mount();
    await lineReads('PR state unavailable · unknown app session: app-a');
  });

  it('asks for trust, and polls nothing, in an untrusted checkout or one without a remote', async () => {
    const user = userEvent.setup();
    bridge({ 'scm.status': { ...SCM, trusted: false } });
    const view = await mount();
    await lineReads('Trust this folder to see PR state');
    expect(fake.invoked('scm.pr.state')).toEqual([]);
    // Refresh re-reads trust and asks gh nothing
    await user.click(within(push()).getByRole('button', { name: 'Refresh PR state' }));
    await waitFor(() => expect(fake.invoked('scm.status')).toHaveLength(2));
    expect(fake.invoked('scm.pr.state')).toEqual([]);
    view.unmount();
    bridge({ 'scm.status': { ...SCM, remotes: [] } });
    await mount();
    expect(prLine()).toBeNull();
    expect(fake.invoked('scm.pr.state')).toEqual([]);
  });

  it('Install opens cli.github.com when gh is missing; Sign in types gh auth login into a Terminal tab', async () => {
    const user = userEvent.setup();
    const addTool = vi.spyOn(panelHost, 'addTool');
    registerPanelTool(probeTool('terminal').tool); // the tab Sign in opens (the panel refuses a tool it does not know)
    bridge({ 'scm.status': { ...SCM, gh: { state: 'missing' } }, 'scm.pr.state': { ...PR, gh: { state: 'missing' }, pr: null, error: 'gh_missing', checkedAt: SCM.checkedAt } });
    const view = await mount();
    await lineReads('GitHub CLI not installed · Install');
    await user.click(within(push()).getByRole('button', { name: 'Install' }));
    expect(fake.invoked('layout.openExternal')).toEqual([{ url: 'https://cli.github.com' }]);
    view.unmount();
    const signedOut: ScmGhState = { state: 'unauthenticated', path: '/bin/gh', version: null, detail: 'You are not logged into any GitHub hosts' };
    bridge({ 'scm.status': { ...SCM, gh: signedOut }, 'scm.pr.state': { ...PR, gh: signedOut, pr: null, error: 'gh_unauthenticated', checkedAt: SCM.checkedAt } });
    await mount();
    await lineReads('GitHub CLI not signed in · Sign in');
    expect(accessibleDescription(prLine()!), 'gh’s own words, the line’s description').toBe('You are not logged into any GitHub hosts');
    expect(prLine()!.tabIndex, 'the line takes the keyboard for them').toBe(0);
    await user.click(within(push()).getByRole('button', { name: 'Sign in' }));
    expect(addTool).toHaveBeenCalledWith('terminal', { appSessionId: A, params: { cwd: DIR, command: 'gh auth login' } });
  });

  it('asks the PR state again when the branch head or refs move in the repository, not for a worktree edit or another root', async () => {
    await mount();
    expect(fake.invoked('scm.pr.state')).toHaveLength(1);
    act(() => fake.event('git.changed', { repoRoot: DIR, status: GIT, reason: 'worktree' }));
    act(() => fake.event('git.changed', { repoRoot: '/elsewhere', status: { ...GIT, repoRoot: '/elsewhere' }, reason: 'refs' }));
    await settle();
    expect(fake.invoked('scm.pr.state')).toHaveLength(1);
    act(() => fake.event('git.changed', { repoRoot: DIR, status: GIT, reason: 'refs' }));
    await settle();
    expect(fake.invoked('scm.pr.state')).toHaveLength(2);
  });

  it('reads scm.status again when the branch head or refs move in the repository (a new remote, a new upstream), not for a worktree edit or another root', async () => {
    await mount();
    expect(fake.invoked('scm.status')).toHaveLength(1);
    act(() => fake.event('git.changed', { repoRoot: DIR, status: GIT, reason: 'worktree' }));
    act(() => fake.event('git.changed', { repoRoot: '/elsewhere', status: { ...GIT, repoRoot: '/elsewhere' }, reason: 'head' }));
    await settle();
    expect(fake.invoked('scm.status')).toHaveLength(1);
    act(() => fake.event('git.changed', { repoRoot: DIR, status: GIT, reason: 'refs' }));
    await settle();
    expect(fake.invoked('scm.status')).toHaveLength(2);
    act(() => fake.event('git.changed', { repoRoot: DIR, status: GIT, reason: 'head' }));
    await settle();
    expect(fake.invoked('scm.status')).toHaveLength(3);
  });

  // Main answers per branch; the query is the session's (E6 final review, finding 3).
  describe('an answer for another branch is no answer', () => {
    const setStatus = (status: GitStatus) =>
      act(() => useGit.setState((s) => ({ entries: new Map(s.entries).set(checkoutKey(TEST_MACHINE, DIR), { ...s.entries.get(checkoutKey(TEST_MACHINE, DIR))!, status }) })));
    const OTHER: GitStatus = { ...GIT, branch: 'other', upstream: 'origin/other', head: '1234567abcdef' };

    it('after a switch, says nothing of the old branch’s PR until the new branch’s answer', async () => {
      await mount();
      await lineReads('PR #12 · 1 pending');
      let answer: (value: ScmPrState) => void = () => {};
      const invoke = fake.client.invoke;
      fake.client.invoke = (async (command: CommandName, input: never) =>
        command === 'scm.pr.state' ? new Promise((resolve) => (answer = (value) => resolve({ ok: true, value }))) : invoke(command, input)) as never;
      setStatus(OTHER);
      act(() => fake.event('git.changed', { repoRoot: DIR, status: OTHER, reason: 'head' }));
      await settle();
      expect(within(push()).getByText('Up to date with origin/other')).toBeTruthy();
      expect(prLine()).toBeNull();
      act(() => answer(OTHER_PR('other', { checkedAt: '2026-10-06T10:02:00.000Z' })));
      await lineReads('PR #14 · 1 pending');
    });

    // E11 (tracker row E6 "PR-state answer naming another branch not re-asked"): a fresh answer for the old branch is
    // asked again at once rather than waiting out the poll
    it('remounted after a switch made while nothing showed it, asks again once and shows the new branch’s answer', async () => {
      let branch = 'feature';
      bridge({ 'git.watch': () => (branch === 'feature' ? GIT : OTHER), 'scm.pr.state': () => (branch === 'feature' ? PR : OTHER_PR('other', { checkedAt: '2026-10-06T10:02:00.000Z' })) });
      const view = await mount();
      await lineReads('PR #12 · 1 pending');
      view.unmount();
      branch = 'other';
      setStatus(OTHER); // no surface mounted: the shared query keeps feature's answer, still fresh
      await mount();
      await lineReads('PR #14 · 1 pending');
      expect(fake.invoked('scm.pr.state')).toEqual([{ appSessionId: MAIN_A, refresh: false }, { appSessionId: MAIN_A, refresh: false }]);
    });

    it('hides on a detached head, and back on another branch shows no PR of the branch it left', async () => {
      await mount();
      await lineReads('PR #12 · 1 pending');
      setStatus({ ...GIT, branch: null, upstream: null });
      await settle();
      expect(screen.queryByRole('region', { name: 'Push state' })).toBeNull();
      setStatus(OTHER); // no head event: the shared query still holds feature's answer
      await settle();
      expect(within(push()).getByText('Up to date with origin/other')).toBeTruthy();
      expect(prLine()).toBeNull();
    });
  });

  // A-28 (WCAG 2.5.3, label in name): the button is named by the text it shows; what it does is its description
  it('the push text opens Source control in the shown session once the tool is registered, and is plain text before', async () => {
    const user = userEvent.setup();
    const view = await mount();
    expect(within(push()).queryByRole('button', { name: 'Up to date with origin/feature' })).toBeNull();
    expect(within(push()).getByText('Up to date with origin/feature').tagName).toBe('SPAN');
    view.unmount();
    const addTool = vi.spyOn(panelHost, 'addTool');
    registerPanelTool(probeTool('source-control', { multiInstance: false }).tool);
    await mount();
    const open = within(push()).getByRole('button', { name: 'Up to date with origin/feature', description: 'Open Source control' });
    expect(open.textContent).toBe('Up to date with origin/feature');
    await user.click(open);
    expect(addTool).toHaveBeenCalledWith('source-control', { appSessionId: A });
  });

  // the word cut (P39): commits ahead and behind are marks, the sentence with the remote's name their name and tooltip
  it('draws ahead and behind as marks named by the sentence, plain words when level or not pushed', async () => {
    const setStatus = (status: GitStatus) =>
      act(() => useGit.setState((s) => ({ entries: new Map(s.entries).set(checkoutKey(TEST_MACHINE, DIR), { ...s.entries.get(checkoutKey(TEST_MACHINE, DIR))!, status }) })));
    registerPanelTool(probeTool('source-control', { multiInstance: false }).tool);
    await mount();
    setStatus({ ...GIT, ahead: 2, behind: 1 });
    const marks = within(push()).getByRole('button', { name: '2 ahead of origin/feature · 1 behind', description: 'Open Source control' });
    expect(marks.textContent).toBe('↑2 ↓1');
    setStatus({ ...GIT, ahead: 0, behind: 3 });
    expect(within(push()).getByRole('button', { name: '3 behind origin/feature', description: 'Open Source control' }).textContent).toBe('↓3'); // not "Up to date": that is a level branch's
    setStatus({ ...GIT, ahead: 0, behind: 0 });
    expect(within(push()).getByRole('button', { name: 'Up to date with origin/feature' }).textContent).toBe('Up to date with origin/feature');
    setStatus({ ...GIT, upstream: null });
    expect(within(push()).getByRole('button', { name: 'Not pushed' }).textContent).toBe('Not pushed');
  });

  it('leaves the trust sentence once the folder is trusted in a session’s setup, without another click', async () => {
    const user = userEvent.setup();
    let scm: ScmStatus = { ...SCM, trusted: false };
    bridge({ 'scm.status': () => scm });
    await mount();
    await lineReads('Trust this folder to see PR state');
    await user.click(within(push()).getByRole('button', { name: 'Refresh PR state' }));
    await settle();
    await lineReads('Trust this folder to see PR state');
    scm = { ...SCM, checkedAt: '2026-10-06T10:02:00.000Z' }; // main records the trust in the `trusting` phase
    act(() => fake.event('session.setup', { appSessionId: MAIN_A, phase: 'trusting', detail: null, outcome: null }));
    for (let i = 0; i < 4; i++) await settle();
    await lineReads('PR #12 · 1 pending');
    expect(fake.invoked('scm.pr.state')).toEqual([{ appSessionId: MAIN_A, refresh: false }]);
  });

  it('asks the PR state again when scm.status found gh ready after the PR state found it signed out', async () => {
    const signedOut: ScmGhState = { state: 'unauthenticated', path: '/bin/gh', version: null, detail: 'You are not logged into any GitHub hosts' };
    const answers: ScmPrState[] = [{ ...PR, checkedAt: '2026-10-06T09:59:00.000Z', gh: signedOut, pr: null, error: 'gh_unauthenticated' }, PR];
    bridge({ 'scm.pr.state': () => answers.shift() ?? PR });
    await mount();
    await lineReads('PR #12 · 1 pending');
    expect(fake.invoked('scm.pr.state')).toEqual([{ appSessionId: MAIN_A, refresh: false }, { appSessionId: MAIN_A, refresh: false }]);
  });

  it('polls the PR state every 2 minutes while the row is shown, and not at all once it is gone', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const view = await mount();
    await lineReads('PR #12 · 1 pending'); // the line's own render wakes the wait (its interval is faked)
    expect(fake.invoked('scm.pr.state')).toHaveLength(1);
    act(() => vi.advanceTimersByTime(119_999));
    await settle();
    expect(fake.invoked('scm.pr.state')).toHaveLength(1);
    act(() => vi.advanceTimersByTime(1));
    await vi.waitFor(() => expect(fake.invoked('scm.pr.state')).toHaveLength(2)); // vitest's wait runs on real timers
    view.unmount();
    act(() => vi.advanceTimersByTime(600_000));
    await settle();
    expect(fake.invoked('scm.pr.state')).toHaveLength(2);
  });

  // E11 W-D (tracker row E6 "PushState derives its session from the active tab"): the card names its session, so the
  // row needs no tab to be active, and neither the row nor its queries subscribe to an event of their own
  it('reads the session the card names with no tab active, and subscribes to no event itself', async () => {
    const user = userEvent.setup();
    const addTool = vi.spyOn(panelHost, 'addTool');
    registerPanelTool(probeTool('source-control', { multiInstance: false }).tool);
    useGit.setState({ entries: new Map([[checkoutKey(TEST_MACHINE, DIR), { root: DIR, status: GIT, uncommitted: null, error: null }]]) });
    const before = fake.calls.length;
    render(
      <QueryClientProvider client={queryClient}>
        <PushState directory={DIR} appSessionId={A} />
      </QueryClientProvider>,
    );
    await lineReads('PR #12 · 1 pending');
    expect(fake.calls.slice(before).filter((call) => call.startsWith('on '))).toEqual([]);
    await user.click(within(push()).getByRole('button', { name: 'Up to date with origin/feature' }));
    expect(addTool).toHaveBeenCalledWith('source-control', { appSessionId: A });
  });
});
