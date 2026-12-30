import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TabRef } from '@shared/ipc/schema/layout';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { WorktreeStatus } from '@shared/sessions/worktree';
import { project, record, remoteRow, status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { DELETE_CONVERSATION_CAPABILITY, SESSION_ACTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { REMOTE_ACT_PENDING_MS } from '@shared/machine/remote-pending';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { OrgKey } from '@shared/machine/org-key';
import { useLayout } from '../stores/layout';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import type { OrgProjects } from '../stores/registry';
import { REPO, resetSetupStore } from '../test-support/setup-intents';
import { resetShellStores } from '../test-support/shell-stores';
import { letGo, registerRemovalAsk, type RemovalAnswer } from '../shell/removal';
import { CLEANUP_WORDS } from './copy';
import { closeDialog, openDialog } from './dialogs';
import { cleanupTargetOf } from './CleanupDialog';
import { SessionDialogs, DeletionNotice } from './SessionDialogs';
import { useSetup } from './store';
import { useMachines } from '../stores/machines';
import { currentSet } from '../stores/layout-model';

const { askFilesUnder } = vi.hoisted(() => ({ askFilesUnder: vi.fn(async (): Promise<'stay' | 'go' | 'saved'> => 'go') }));
vi.mock('../tools/code/editor/register', async (original) => ({ ...(await original<object>()), askFilesUnder }));

const WT = `${REPO}/.claude/worktrees/accept-one`;
const HEAD = 'a'.repeat(40);
const ids = ['a1111111-1111-4111-8111-111111111111', 'a2222222-2222-4222-8222-222222222222', 'a3333333-3333-4333-8333-333333333333', 'a4444444-4444-4444-8444-444444444444'] as AppSessionId[];
// P5 O6 M2: the page holds addresses; the fake `window.maws` (main) is asked and answers with the bare ids
const [BARE_IDLE1, BARE_IDLE2, BARE_LIVE, BARE_TERM] = ids as [AppSessionId, AppSessionId, AppSessionId, AppSessionId];
const [IDLE1, IDLE2, LIVE, TERM] = [BARE_IDLE1, BARE_IDLE2, BARE_LIVE, BARE_TERM].map(at) as [AppSessionId, AppSessionId, AppSessionId, AppSessionId];

let fake: FakeClient;
function withMain(auto: NonNullable<Parameters<typeof fakeClient>[0]>) {
  fake = fakeClient(Object.fromEntries(Object.entries(auto).filter(([, answer]) => answer !== undefined)));
  window.maws = fake.client as unknown as PreloadBridge;
}

function worktreeStatus(over: Partial<WorktreeStatus> = {}): WorktreeStatus {
  return {
    repoRoot: REPO,
    path: WT,
    branch: 'worktree-accept-one',
    head: HEAD,
    isMain: false,
    locked: false,
    prunable: false,
    managed: true,
    dirty: { tracked: 0, untracked: 0 },
    occupancy: { self: 0, foreign: 0, unbound: 0, idle: 0, archived: 0, idleAppSessionIds: [], liveAppSessionIds: [] },
    state: 'clean',
    ...over,
  };
}

const listed = { repoRoot: REPO, commonDir: `${REPO}/.git`, worktrees: [{ repoRoot: REPO, path: WT, branch: 'worktree-accept-one', head: HEAD, isMain: false, locked: false, prunable: false, managed: true }] };
const branchStatus = (over = {}) => ({ repoRoot: REPO, branch: 'worktree-accept-one', head: HEAD, checkedOutAt: WT, base: 'main', ahead: 0, merged: true, ...over });

beforeEach(() => {
  askFilesUnder.mockClear();
  resetShellStores();
  resetSetupStore();
  useSessions.setState({
    records: new Map(
      [
        record(IDLE1, { title: { text: 'Idle one', source: 'user' }, worktree: { path: WT, branch: 'worktree-accept-one' } }),
        record(IDLE2, { title: { text: 'Idle two', source: 'user' }, worktree: { path: WT, branch: 'worktree-accept-one' } }),
        record(LIVE, { title: { text: 'Working here', source: 'user' }, holder: { kind: 'self' }, worktree: { path: WT, branch: 'worktree-accept-one' } }),
        record(TERM, { title: { text: 'In a terminal', source: 'user' }, holder: { kind: 'terminal', pid: 4242 }, worktree: { path: WT, branch: 'worktree-accept-one' } }),
      ].map((r) => [r.appId, r]),
    ),
    engine: new Map([[LIVE, status(LIVE)]]),
  });
});
afterEach(() => {
  act(() => closeDialog());
  cleanup();
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('cleanup dialog archives idle only', () => {
  it('counts the idle sessions, names every live one as skipped, archives only the idle ones, and names a skipped_live answer', async () => {
    const busy = worktreeStatus({ state: 'busy', occupancy: { self: 1, foreign: 1, unbound: 0, idle: 2, archived: 0, idleAppSessionIds: [BARE_IDLE1, BARE_IDLE2], liveAppSessionIds: [BARE_LIVE, BARE_TERM] } });
    withMain({
      'git.worktree.list': () => listed,
      'git.worktree.status': () => busy,
      'git.worktree.branch': () => branchStatus(),
      'session.archive': ({ appSessionId }: { appSessionId: AppSessionId }) => (appSessionId === BARE_IDLE2 ? { status: 'skipped_live', holder: { kind: 'terminal', pid: 5151 } } : { archived: true }),
    });
    render(<SessionDialogs />);
    act(() => openDialog({ kind: 'cleanup', target: { machine: TEST_MACHINE, repoRoot: REPO, path: WT, branch: 'worktree-accept-one' } }));
    const dialog = await screen.findByRole('dialog', { name: 'Clean up worktree accept-one' });
    await within(dialog).findByText('2 idle sessions to archive');
    expect(within(dialog).getByText(/busy · 2 sessions live here/)).toBeTruthy();
    expect(within(dialog).getByText('Not archived: 2 live sessions; archive them from their rows')).toBeTruthy();
    expect(within(within(dialog).getByRole('list', { name: 'Not archived' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Working here · Working in MAWS',
      'In a terminal · terminal · 4242',
    ]);
    for (const step of ['Remove checkout', 'Delete branch']) expect(within(dialog).getByRole('checkbox', { name: step }).hasAttribute('disabled'), step).toBe(true);

    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Archive sessions' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Archive 2' }));
    await waitFor(() => expect(fake.invoked('session.archive')).toEqual([
      { appSessionId: BARE_IDLE1, onlyIfIdle: true },
      { appSessionId: BARE_IDLE2, onlyIfIdle: true },
    ]));
    await waitFor(() =>
      expect(within(within(dialog).getByRole('list', { name: 'Not archived' })).getAllByRole('listitem').map((li) => li.textContent)).toContain('Idle two · terminal · 5151'),
    );
    expect(fake.invoked('git.worktree.remove')).toEqual([]);
  });

  it.each(['stay', 'saved'] as const)('asks about files open in the checkout before it removes it: %s', async (answer) => {
    askFilesUnder.mockResolvedValueOnce(answer);
    withMain({ 'git.worktree.list': () => listed, 'git.worktree.status': () => worktreeStatus(), 'git.worktree.branch': () => branchStatus(), 'git.worktree.remove': () => ({ removed: true, prunedOnly: false }) });
    render(<SessionDialogs />);
    act(() => openDialog({ kind: 'cleanup', target: { machine: TEST_MACHINE, repoRoot: REPO, path: WT, branch: 'worktree-accept-one' } }));
    const dialog = await screen.findByRole('dialog', { name: 'Clean up worktree accept-one' });
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Remove checkout' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(askFilesUnder).toHaveBeenCalledWith(TEST_MACHINE, [WT, WT]));
    if (answer === 'stay') await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    else expect(await within(dialog).findByText(CLEANUP_WORDS.savedFirst)).toBeTruthy();
    expect(fake.invoked('git.worktree.remove')).toEqual([]);
  });

  it('removes a clean checkout and deletes its merged branch in order, each expecting the identity read at open', async () => {
    let removed = false;
    withMain({
      'git.worktree.list': () => listed,
      'git.worktree.status': () => (removed ? null : worktreeStatus()),
      'git.worktree.branch': () => branchStatus(removed ? { checkedOutAt: null } : {}),
      'git.worktree.remove': () => ((removed = true), { removed: true, prunedOnly: false }),
      'git.worktree.deleteBranch': () => ({ deleted: true, wasMerged: true }),
    });
    render(<SessionDialogs />);
    act(() => openDialog({ kind: 'cleanup', target: { machine: TEST_MACHINE, repoRoot: REPO, path: WT, branch: 'worktree-accept-one' } }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(/· clean/);
    expect(within(dialog).getByText('After removal only')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Remove checkout' }));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Delete branch' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove and delete branch' }));
    await waitFor(() => expect(fake.invoked('git.worktree.deleteBranch')).toHaveLength(1));
    expect(fake.invoked('git.worktree.remove')).toEqual([{ repoRoot: REPO, path: WT, expect: { branch: 'worktree-accept-one', head: HEAD }, discard: false }]);
    expect(fake.invoked('git.worktree.deleteBranch')).toEqual([{ repoRoot: REPO, branch: 'worktree-accept-one', expect: { head: HEAD }, acknowledgeUnmerged: false }]);
    await within(dialog).findByText(/· detached/);
  });

  it('discard and an unmerged branch each need their acknowledgement, and a refusal stops at its step in words', async () => {
    withMain({
      'git.worktree.list': () => listed,
      'git.worktree.status': () => worktreeStatus({ state: 'dirty', dirty: { tracked: 0, untracked: 1 } }),
      'git.worktree.branch': () => branchStatus({ ahead: 1, merged: false }),
      'git.worktree.remove': () => ({ refused: 'changed', detail: `head moved to ${'b'.repeat(40)}` }),
    });
    render(<SessionDialogs />);
    act(() => openDialog({ kind: 'cleanup', target: { machine: TEST_MACHINE, repoRoot: REPO, path: WT, branch: 'worktree-accept-one' } }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(/dirty · 1 change/);
    expect(within(dialog).getByText('dirty: 1 change')).toBeTruthy(); // the remove step's guard
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Discard changes and remove' }));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Delete branch' }));
    const confirmButton = within(dialog).getByRole('button', { name: 'Discard and remove and delete branch' });
    expect(confirmButton.hasAttribute('disabled')).toBe(true);
    expect(within(dialog).getByText('1 commit not on main is lost.')).toBeTruthy();
    const discardAck = within(dialog).getByRole('checkbox', { name: 'Discard 1 uncommitted change; this cannot be undone' });
    const unmergedAck = within(dialog).getByRole('checkbox', { name: 'Delete 1 commit not on main; this cannot be undone' });
    await userEvent.click(discardAck);
    expect(confirmButton.hasAttribute('disabled')).toBe(true);
    await userEvent.click(unmergedAck);
    await userEvent.click(confirmButton);
    expect(await within(dialog).findByText(`Remove refused · changed: head moved to ${'b'.repeat(40)}`)).toBeTruthy();
    expect(fake.invoked('git.worktree.remove')).toEqual([{ repoRoot: REPO, path: WT, expect: { branch: 'worktree-accept-one', head: HEAD }, discard: true }]);
    expect(fake.invoked('git.worktree.deleteBranch')).toEqual([]);
  });

  it('reopened after the checkout was removed, it still reaches the leftover branch (detached) from the record’s branch', async () => {
    withMain({
      'git.worktree.list': () => ({ ...listed, worktrees: [] }),
      'git.worktree.status': () => null,
      'git.worktree.branch': () => branchStatus({ checkedOutAt: null }),
      'git.worktree.deleteBranch': () => ({ deleted: true, wasMerged: true }),
    });
    render(<SessionDialogs />);
    act(() => openDialog({ kind: 'cleanup', target: { machine: TEST_MACHINE, repoRoot: REPO, path: WT, branch: 'worktree-accept-one' } }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(/· detached/);
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Delete branch' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete branch' }));
    await waitFor(() => expect(fake.invoked('git.worktree.deleteBranch')).toEqual([{ repoRoot: REPO, branch: 'worktree-accept-one', expect: { head: HEAD }, acknowledgeUnmerged: false }]));
  });

  it('finds the worktree under another spelling of its path (/tmp for /private/tmp), as main canonicalises it', async () => {
    const canonical = '/private/tmp/maws-e2e/repo/.claude/worktrees/accept-one';
    withMain({
      'git.worktree.list': () => ({ ...listed, worktrees: [{ ...listed.worktrees[0]!, path: canonical }] }),
      'git.worktree.status': () => worktreeStatus({ path: canonical }),
      'git.worktree.branch': () => branchStatus({ checkedOutAt: canonical }),
      'git.worktree.remove': () => ({ removed: true, prunedOnly: false }),
    });
    render(<SessionDialogs />);
    act(() => openDialog({ kind: 'cleanup', target: { machine: TEST_MACHINE, repoRoot: REPO, path: '/tmp/maws-e2e/repo/.claude/worktrees/accept-one', branch: 'worktree-accept-one' } }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(/· clean/);
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Remove checkout' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(fake.invoked('git.worktree.remove')).toEqual([{ repoRoot: REPO, path: canonical, expect: { branch: 'worktree-accept-one', head: HEAD }, discard: false }]));
  });

  it('targets a managed worktree at its repository root, which survives the checkout', () => {
    expect(cleanupTargetOf(record(IDLE1, { directory: WT, worktree: { path: WT, branch: 'worktree-accept-one' } }))).toEqual({ machine: TEST_MACHINE, repoRoot: REPO, path: WT, branch: 'worktree-accept-one' });
    expect(cleanupTargetOf(record(IDLE1, { directory: '/elsewhere/hand', worktree: { path: '/elsewhere/hand', branch: 'hand/made' } }))).toEqual({ machine: TEST_MACHINE, repoRoot: '/elsewhere/hand', path: '/elsewhere/hand', branch: 'hand/made' });
    expect(cleanupTargetOf(record(IDLE1, { worktree: null }))).toBeNull();
  });
});

describe('dialogs', () => {
  it('the fork sheet validates the name as the intent does, and a refusal keeps the sheet with the reason', async () => {
    withMain({
      'git.branches': () => ({ current: 'main', branches: [{ name: 'main', upstream: null, isCurrent: true }] }),
      'session.fork': () => ({ status: 'invalid', appSessionId: BARE_IDLE1, field: 'location', message: 'worktree path exists' }),
    });
    render(<SessionDialogs />);
    act(() => openDialog({ kind: 'fork', appSessionId: IDLE1 }));
    const dialog = await screen.findByRole('dialog', { name: 'Fork to a new worktree' });
    const name = within(dialog).getByRole('textbox', { name: 'Worktree name' });
    expect((name as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-\d{2}-[a-z2-7]{4}$/);
    await userEvent.clear(name);
    await userEvent.type(name, '-bad');
    expect(within(dialog).getByText("Worktree name cannot start with '-'")).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Fork' }).hasAttribute('disabled')).toBe(true);
    await userEvent.clear(name);
    await userEvent.type(name, 'accept-fork{Enter}');
    await waitFor(() => expect(fake.invoked('session.fork')).toEqual([
      { appSessionId: BARE_IDLE1, target: { kind: 'newWorktree', name: 'accept-fork', branch: { kind: 'new', name: 'worktree-accept-fork', base: 'HEAD' } }, message: null, rewindTo: null },
    ]));
    expect(await within(dialog).findByText('worktree path exists')).toBeTruthy();
    await userEvent.type(name, '-edited');
    expect(within(dialog).queryByText('worktree path exists')).toBeNull();
  });

  it('a late fork refusal is said apart from a different sheet', async () => {
    withMain({ 'git.branches': () => ({ current: 'main', branches: [] }) });
    render(<SessionDialogs />);
    act(() => openDialog({ kind: 'fork', appSessionId: IDLE1 }));
    await userEvent.click(await screen.findByRole('button', { name: 'Fork' }));
    await waitFor(() => expect(fake.pending('session.fork')).toBe(1));
    act(() => openDialog({ kind: 'rename', appSessionId: IDLE2 }));
    await act(() => fake.fail('session.fork', 'The worktree already exists.'));
    expect(screen.getByRole('dialog', { name: 'Rename' })).toBeTruthy();
    expect(useNotices.getState().notices.at(-1)?.text).toBe('The worktree already exists.');
  });

  it('delete names what moves and needs its acknowledgement before Enter acts; a partial delete is said with its next step', async () => {
    withMain({
      'session.deletions.preview': () => ({ transcript: `${REPO}/x.jsonl`, subagents: 2, recordings: 1, paths: 5, store: '/private/tmp/scratch/config' }),
      'session.delete': () => ({ status: 'partial', trashed: ['/a.cast'], failed: { path: '/b.json', error: 'EPERM' } }),
      'session.deletions.list': () => ({ manifests: [{ appSessionId: BARE_IDLE1, engineSessionId: null, paths: ['/a.cast', '/b.json'], trashed: ['/a.cast'], createdAt: '2026-09-29T10:00:00.000Z' }] }),
    });
    render(<SessionDialogs />);
    act(() => openDialog({ kind: 'delete', appSessionId: IDLE1 }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete “Idle one”?' });
    expect(await within(dialog).findByText(/Removes the transcript, its 2 subagent transcripts and 1 recording from \/private\/tmp\/scratch\/config to the Trash/)).toBeTruthy();
    expect(within(dialog).getByRole('checkbox', { name: 'Move the transcript to the Trash' }).getAttribute('aria-label')).toBe('Move the transcript to the Trash');
    const button = within(dialog).getByRole('button', { name: 'Delete' });
    expect(button.hasAttribute('disabled')).toBe(true);
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Move the transcript to the Trash' }));
    await userEvent.click(button);
    expect(await within(dialog).findByText(/Moved 1 to the Trash; \/b.json could not be moved \(EPERM\)/)).toBeTruthy();
    expect(fake.invoked('session.delete')).toEqual([{ appSessionId: BARE_IDLE1, stopIfLive: false }]);
    await waitFor(() => expect(useSetup.getState().deletions.has(IDLE1)).toBe(true));
  });

  // session tabs, 2026-12-22, Binding 2: what is unsaved in its space is asked about while its files can still be written
  describe('with unsaved work in the session’s space', () => {
    const openDelete = async (id: AppSessionId, name: string) => {
      render(<SessionDialogs />);
      act(() => openDialog({ kind: 'delete', appSessionId: id }));
      const dialog = await screen.findByRole('dialog', { name });
      await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Move the transcript to the Trash' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    };
    const asking = (answer: RemovalAnswer, before = () => {}) => {
      const ask = vi.fn((tab: TabRef) => (tab.kind === 'session' ? Promise.resolve().then(() => (before(), answer)) : null));
      offs.push(registerRemovalAsk(ask));
      return ask;
    };
    const offs: (() => void)[] = [];
    beforeEach(() => useLayout.getState().openTab({ kind: 'session', appSessionId: IDLE1 }));
    afterEach(() => offs.splice(0).forEach((off) => off()));

    it('kept, nothing is deleted and the sheet goes', async () => {
      withMain({ 'session.deletions.preview': () => ({ transcript: null, subagents: 0, recordings: 0, paths: 0, store: '~/.claude' }) });
      const ask = asking('stay');
      await openDelete(IDLE1, 'Delete “Idle one”?');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(ask).toHaveBeenCalled();
      expect(fake.invoked('session.delete')).toEqual([]);
    });

    it('let go, it stays let go until main has answered, and no longer', async () => {
      withMain({ 'session.deletions.preview': () => ({ transcript: null, subagents: 0, recordings: 0, paths: 0, store: '~/.claude' }) });
      asking('drop');
      await openDelete(IDLE1, 'Delete “Idle one”?');
      await waitFor(() => expect(fake.invoked('session.delete')).toHaveLength(1));
      expect(letGo(IDLE1, `session:${IDLE1}`)).toBe(true);
      await act(() => fake.reply('session.delete', { status: 'held', holder: { kind: 'terminal', pid: 1 } }));
      expect(letGo(IDLE1, `session:${IDLE1}`)).toBe(false);
      expect(await screen.findByText(/cannot be deleted while it runs there/)).toBeTruthy();
    });

    it('a question that took the sheet’s place: what the delete came to is said in a notice', async () => {
      withMain({ 'session.deletions.preview': () => ({ transcript: null, subagents: 0, recordings: 0, paths: 0, store: '~/.claude' }), 'session.delete': () => ({ status: 'stop_unconfirmed', detail: 'still exiting' }) });
      useNotices.setState({ notices: [] });
      asking('go', () => {
        openDialog({ kind: 'confirm', title: 'Close?', body: '', confirmLabel: 'Close', destructive: true, answer: () => {} });
        closeDialog();
      });
      await openDelete(IDLE1, 'Delete “Idle one”?');
      await waitFor(() => expect(useNotices.getState().notices.map((notice) => notice.text)).toEqual(['The session has not exited yet; try again in a moment']));
    });
  });

  it('a live session is stopped and deleted', async () => {
    withMain({ 'session.deletions.preview': () => ({ transcript: null, subagents: 0, recordings: 0, paths: 0, store: '~/.claude' }), 'session.delete': () => ({ status: 'deleted', trashed: [] }) });
    useLayout.getState().openTab({ kind: 'session', appSessionId: LIVE });
    render(<SessionDialogs />);
    act(() => openDialog({ kind: 'delete', appSessionId: LIVE }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Move the transcript to the Trash' }));
    expect(await within(dialog).findByText(/^Removes what is left of the conversation from ~\/.claude to the Trash/)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stop and delete' }));
    await waitFor(() => expect(fake.invoked('session.delete')).toEqual([{ appSessionId: BARE_LIVE, stopIfLive: true }]));
    await waitFor(() => expect(currentSet(useLayout.getState().main).panes[0].tabs.some((t) => t.kind === 'session' && t.appSessionId === LIVE)).toBe(false));
  });

  it('archive names the background work it would stop, and offers the cleanup when the session was the last of its worktree', async () => {
    withMain({ 'session.archive': () => ({ archived: true }), 'git.worktree.list': () => listed, 'git.worktree.status': () => worktreeStatus(), 'git.worktree.branch': () => branchStatus() });
    useSessions.setState({
      records: new Map([[LIVE, record(LIVE, { title: { text: 'Working here', source: 'user' }, holder: { kind: 'self' }, worktree: { path: WT, branch: 'worktree-accept-one' } })]]),
      engine: new Map([[LIVE, { ...status(LIVE), backgroundTasks: [{ taskId: 't1' as never, taskType: 'shell', description: 'bun test --watch', ambient: false }] }]]),
    });
    render(<SessionDialogs />);
    act(() => openDialog({ kind: 'archive', appSessionId: LIVE }));
    const dialog = await screen.findByRole('dialog', { name: 'Archive “Working here”?' });
    expect(within(dialog).getByText('1 background task is still running and will be stopped:')).toBeTruthy();
    expect(within(dialog).getByText('bun test --watch')).toBeTruthy();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(fake.invoked('session.archive')).toEqual([{ appSessionId: BARE_LIVE }]));
    expect(await screen.findByRole('dialog', { name: 'Clean up worktree accept-one' })).toBeTruthy();
  });

  it('keeps the keyboard on its default button when a menu that closes behind it hands it to a row', async () => {
    withMain({ 'session.archive': () => ({ archived: true }) });
    useSessions.setState({ records: new Map([[LIVE, record(LIVE, { title: { text: 'Working here', source: 'user' }, holder: { kind: 'self' } })]]) });
    render(<><button>Its row</button><SessionDialogs /></>);
    act(() => openDialog({ kind: 'archive', appSessionId: LIVE }));
    const button = within(await screen.findByRole('dialog', { name: 'Archive “Working here”?' })).getByRole('button', { name: 'Archive' });
    await waitFor(() => expect(document.activeElement).toBe(button));
    act(() => screen.getByRole('button', { name: 'Its row', hidden: true }).focus());
    expect(document.activeElement).toBe(button);
  });

  // P5 O6 M5: a row's archived sessions are the row's, read from each machine its projects are on
  it('an org project’s archived sessions come from every checkout it groups, each read on its machine', async () => {
    const org = { key: 'repo:maws' as OrgKey, name: 'MAWS', source: 'remote' as const, smnsId: null };
    const here = project(at('p1'), 0, { name: 'maws', org });
    const there = project(addressOf(OTHER_MACHINE, 'p2'), 1, { name: 'maws-b', org: { ...org, name: 'maws-b' } });
    const lists: Record<string, unknown[]> = {
      [TEST_MACHINE]: [
        record(BARE_IDLE1, { projectId: 'p1' as ProjectId, archived: true, title: { text: 'Here', source: 'user' }, updatedAt: '2026-10-01T10:00:00.000Z' }),
        record(BARE_IDLE2, { projectId: null, archived: true, title: { text: 'Loose', source: 'user' } }),
      ],
      [OTHER_MACHINE]: [record(BARE_TERM, { projectId: 'p2' as ProjectId, archived: true, title: { text: 'There', source: 'user' }, updatedAt: '2026-10-02T10:00:00.000Z' })],
    };
    withMain({ 'session.list': (_: unknown, machine: string | undefined) => ({ sessions: lists[machine ?? TEST_MACHINE], revision: 1 }) });
    useSessions.setState({ projects: new Map([here, there].map((p) => [p.id, p])) });
    render(<SessionDialogs />);
    act(() => openDialog({ kind: 'archived', projectId: here.id }));
    const dialog = await screen.findByRole('dialog', { name: 'Archived sessions · MAWS' });
    await waitFor(() => expect(within(dialog).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))).toEqual(['There', 'Here']));
    expect([...fake.machines('session.list')].sort()).toEqual([OTHER_MACHINE, TEST_MACHINE].sort());
  });

  describe('of a machine reached over RL2', () => {
    const tmp = project(addressOf(OTHER_MACHINE, 'tmp'), 0, { discovered: true, org: { key: `folder:${OTHER_MACHINE}:tmp` as OrgKey, name: 'tmp', source: 'folder', smnsId: null } });
    const THERE = addressOf(OTHER_MACHINE, BARE_IDLE1);
    const studio = (over: Partial<MachineState>) =>
      useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: new Date().toISOString(), generation: 1, carrier: 'relay', ...over }]);
    beforeEach(() => useSessions.setState({ projects: new Map([[tmp.id, tmp]]), listedMachines: new Set([OTHER_MACHINE]) }));
    afterEach(() => {
      useSessions.setState({ listedMachines: new Set(), listed: new Map() });
      useMachines.setState({ roster: 'unread', machines: new Map() });
    });
    const current = record(BARE_IDLE1);
    const shown = { conversation: current.engineSessionId!, launch: 'launch-on-studio' };
    it.each([
      [1, 0, 'Archive the running session in this worktree first.'],
      [0, 1, 'Close the terminal in this worktree first.'],
      [2, 2, 'Archive the running sessions and close the terminals in this worktree first.'],
    ] as const)('names only the actions needed for %i sessions and %i terminals', async (running, terminals, words) => {
      studio({ capabilities: ['rl2.remove-worktree'], owner: true });
      withMain({
        'session.worktree.preview': () => ({ conversation: 'c', path: WT, head: HEAD, branch: 'topic', dirty: 0, ignored: 0, unpushed: 0, other: 0, running, terminals, locked: false, stamp: 'a'.repeat(64) }),
      });
      render(<SessionDialogs />);
      act(() => openDialog({ kind: 'removeThere', appSessionId: THERE }));
      const checkbox = await screen.findByRole('checkbox');
      expect(checkbox).toHaveProperty('disabled', true);
      expect(screen.getByRole('dialog').textContent).toContain(words);
    });

    const openDelete = (outcome: unknown) => {
      studio({ capabilities: [DELETE_CONVERSATION_CAPABILITY], owner: true });
      withMain({
        'session.get': () => current,
        'session.deletions.preview': () => ({ shown, transcript: '/studio/session.jsonl', subagents: 0, recordings: 0, paths: 1, store: '~/.claude' }),
        'session.delete': () => outcome,
      });
      render(<SessionDialogs />);
      act(() => openDialog({ kind: 'delete', appSessionId: THERE }));
      return screen.findByRole('button', { name: 'Stop and delete' });
    };

    it('refuses a preview of another conversation and requires a fresh check when the record catches up', async () => {
      const show = (session: typeof current) => act(() => useSessions.setState({ records: new Map([[THERE, { ...session, appId: THERE }]]) }));
      const stale = record(BARE_IDLE2, { title: { text: 'Old conversation', source: 'user' } });
      show(stale);
      const button = await openDelete({ status: 'deleted', trashed: [] });
      const check = screen.getByRole('checkbox');
      expect(check).toHaveProperty('disabled', true);
      expect(screen.getByText(/conversation changed/i)).toBeTruthy();
      show(current);
      await userEvent.click(check);
      expect(button).toHaveProperty('disabled', false);
      show(stale);
      await userEvent.click(button);
      expect(fake.invoked('session.delete')).toEqual([]);
      show(current);
      expect(check).toHaveProperty('checked', false);
      expect(button).toHaveProperty('disabled', true);
    });

    it.each([
      { trashed: [], path: '/recording.cast', progress: /nothing (was )?moved/i },
      { trashed: ['/recording.cast'], path: '/session.jsonl', progress: /moved 1/i },
      { trashed: ['/session.jsonl'], path: '', progress: /conversation (was |is )?(moved to|in) .*Trash/i },
    ])('says what moved and why deletion stopped at "$path"', async ({ trashed, path, progress }) => {
      const button = await openDelete({ status: 'partial', trashed, failed: { path, error: 'EPERM' } });
      await userEvent.click(screen.getByRole('checkbox'));
      await userEvent.click(button);
      const words = (await screen.findByText(/Finish deleting .*Studio/)).textContent;
      expect(words).toMatch(progress);
      expect(words).toContain('EPERM');
      if (path) expect(words).toContain(path);
    });

    it('uses the remote preview even if no tab here holds a process, and sends the launch it actually shows', async () => {
      const button = await openDelete({ status: 'deleted', trashed: ['/studio/session.jsonl'] });
      expect(button).toHaveProperty('disabled', true);
      expect(screen.getByText(/Studio’s Trash/)).toBeTruthy();
      await userEvent.click(screen.getByRole('checkbox'));
      await userEvent.click(button);
      await waitFor(() => expect(fake.invoked('session.delete')).toEqual([{ appSessionId: BARE_IDLE1, stopIfLive: true, shown }]));
      expect(fake.machines('session.delete')).toEqual([OTHER_MACHINE]);
    });

    const archivedOn = async () => {
      render(<SessionDialogs />);
      act(() => openDialog({ kind: 'archived', projectId: null, machine: OTHER_MACHINE }));
      return screen.findByRole('dialog', { name: 'Archived sessions · Studio' });
    };

    it('lists its archived sessions, Unarchive enabled and Delete… greyed with the declared words; Unarchive returns the session at once', async () => {
      studio({ capabilities: [SESSION_ACTS_CAPABILITY], owner: true });
      const archived = record(BARE_IDLE1, { projectId: 'tmp' as ProjectId, archived: true, title: { text: 'In tmp', source: 'user' } });
      withMain({ 'session.list': () => ({ sessions: [archived], revision: 1 }), 'session.update': () => ({ ...archived, archived: false }) });
      act(() => useSessions.getState().applyChanged({ record: { ...archived, appId: THERE }, cause: 'live', revision: 2 }, OTHER_MACHINE));
      const row = await within(await archivedOn()).findByRole('listitem', { name: 'In tmp' });
      const unarchive = within(row).getByRole('button', { name: 'Unarchive' });
      expect(unarchive).toHaveProperty('disabled', false);
      // the word cut (W151): Delete… is in the row's "…" menu, greyed there with the declared words
      expect(within(row).queryByRole('button', { name: 'Delete…' })).toBeNull();
      await userEvent.click(within(row).getByRole('button', { name: 'Actions for In tmp' }));
      const menu = await screen.findByRole('menu');
      const del = within(menu).getByRole('menuitem', { name: 'Delete…', description: /Update MAWS on Studio/ });
      expect(del.getAttribute('aria-disabled')).toBe('true');
      expect(within(menu).queryByRole('menuitem', { name: 'Remove worktree…' })).toBeNull();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      await userEvent.click(unarchive);
      await waitFor(() => expect(fake.invoked('session.update')).toEqual([{ appSessionId: BARE_IDLE1, patch: { archived: false } }]));
      expect(fake.machines('session.update')).toEqual([OTHER_MACHINE]);
      await waitFor(() => expect(useSessions.getState().records.get(THERE)?.archived).toBe(false));
    });

    it('the footer’s sheet holds no machine for another: each section its rows, its line or its loading, none for a machine with nothing archived', async () => {
      const LOFT = 'LoftMachineRef00000000' as MachineRef;
      useMachines.getState().applyRoster([
        { ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: new Date().toISOString(), generation: 1, carrier: 'relay', capabilities: [SESSION_ACTS_CAPABILITY], owner: true },
        { ref: LOFT, name: 'Loft', local: false, state: 'up', since: new Date().toISOString(), generation: 1, carrier: 'relay', capabilities: ['rl2.project-acts'], owner: true },
      ]);
      useSessions.setState({ listedMachines: new Set([OTHER_MACHINE, LOFT]) });
      withMain({});
      render(<SessionDialogs />);
      act(() => openDialog({ kind: 'archived', projectId: null }));
      const dialog = await screen.findByRole('dialog', { name: 'Archived sessions' });
      await waitFor(() => expect(fake.pending('session.list')).toBe(2)); // this Mac and Studio; Loft is not asked
      const order = fake.machines('session.list');
      await act(() => fake.reply('session.list', { sessions: [], revision: 1 }, order.findIndex((machine) => machine !== OTHER_MACHINE))); // this Mac's
      const here = within(dialog).getByRole('region', { name: 'This Mac' });
      expect(await within(here).findByText('No archived sessions.')).toBeTruthy();
      expect(await within(within(dialog).getByRole('region', { name: 'Studio' })).findByRole('progressbar', { name: 'Loading archived sessions' }, { timeout: 2000 })).toBeTruthy(); // the word cut (N172)
      expect(within(within(dialog).getByRole('region', { name: 'Loft' })).getByText('Can’t list archived sessions on Loft yet. Update MAWS on Loft and try again.')).toBeTruthy();
      await act(() => fake.reply('session.list', { sessions: [], revision: 1 }));
      await waitFor(() => expect(within(dialog).queryByRole('region', { name: 'Studio' })).toBeNull());
    });
  });

  // The UX wave, U9 (S-02, A9, A10): Rename… and Archive work from a listing alone. The sheets take the title and the
  // machine from the listing and skip what needs a record; what this window did shows in the sidebar at once.
  describe('of a session on another machine with only its listing here', () => {
    const THERE = addressOf(OTHER_MACHINE, BARE_IDLE1);
    beforeEach(() => {
      useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: new Date().toISOString(), generation: 1, carrier: 'relay', capabilities: [SESSION_ACTS_CAPABILITY], owner: true }]);
      useSessions.setState({ listed: new Map([[THERE, { ...remoteRow(OTHER_MACHINE, BARE_IDLE1, { title: 'Listed over there', revision: 3 }), appId: THERE }]]), listedMachines: new Set([OTHER_MACHINE]) });
      useSessions.getState().applyRows({ machines: [OTHER_MACHINE], rows: [remoteRow(OTHER_MACHINE, BARE_IDLE1, { title: 'Listed over there', revision: 3 })], complete: true, pending: [], members: [], member: 'member-1' });
    });
    afterEach(() => {
      useSessions.getState().applyRows({ machines: [], rows: [], complete: true, pending: [], members: [], member: null });
      useMachines.setState({ roster: 'unread', machines: new Map() });
    });

    it('renames it from the listing’s title, on its machine, and the listing says the new title at once', async () => {
      withMain({ 'session.rename': () => ({ record: record(BARE_IDLE1, { title: { text: 'Renamed from here', source: 'user' } }), via: 'override' }) });
      render(<SessionDialogs />);
      act(() => openDialog({ kind: 'rename', appSessionId: THERE }));
      const dialog = await screen.findByRole('dialog', { name: 'Rename' });
      const field = within(dialog).getByRole('textbox', { name: 'Title' }) as HTMLInputElement;
      expect(field.value).toBe('Listed over there');
      expect(within(dialog).queryByRole('button', { name: 'Regenerate' })).toBeNull();
      await userEvent.clear(field);
      await userEvent.type(field, 'Renamed from here{Enter}');
      await waitFor(() => expect(fake.invoked('session.rename')).toEqual([{ appSessionId: BARE_IDLE1, title: 'Renamed from here' }]));
      expect(fake.machines('session.rename')).toEqual([OTHER_MACHINE]);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(useSessions.getState().listed.get(THERE)?.title).toBe('Renamed from here');
    });

    it('archives it from the listing, its sheet naming the machine, closes its tab, and the listing leaves at once', async () => {
      withMain({ 'session.archive': () => ({ archived: true }) });
      useLayout.getState().openTab({ kind: 'session', appSessionId: THERE });
      render(<SessionDialogs />);
      act(() => openDialog({ kind: 'archive', appSessionId: THERE }));
      const dialog = await screen.findByRole('dialog', { name: 'Archive “Listed over there”?' });
      expect(within(dialog).getByText('Stops it on Studio and hides it. Find it again under Archived sessions.')).toBeTruthy(); // which machine stays (rule 2)
      await userEvent.keyboard('{Enter}');
      await waitFor(() => expect(fake.invoked('session.archive')).toEqual([{ appSessionId: BARE_IDLE1 }]));
      expect(fake.machines('session.archive')).toEqual([OTHER_MACHINE]);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(useSessions.getState().listed.has(THERE)).toBe(false);
      expect(currentSet(useLayout.getState().main).panes[0].tabs.some((t) => t.kind === 'session' && t.appSessionId === THERE)).toBe(false);
    });

    it('words a typed refusal the machine answered as the act not done', async () => {
      withMain({ 'session.archive': () => ({ status: 'held', holder: { kind: 'terminal', pid: 4 } }) });
      render(<SessionDialogs />);
      act(() => openDialog({ kind: 'archive', appSessionId: THERE }));
      const dialog = await screen.findByRole('dialog', { name: 'Archive “Listed over there”?' });
      await userEvent.keyboard('{Enter}');
      expect(await within(dialog).findByText('Not archived: held by terminal · 4; archive it where it runs')).toBeTruthy();
      expect(useSessions.getState().listed.has(THERE)).toBe(true);
    });

    // Review (M4): a sheet opened while the machine is up reads the helper, so a link that goes reconnecting or offline
    // while it is open greys its submit with the helper's sentence, and Enter sends nothing
    const studioDown = (since: number) =>
      useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'down', since: new Date(since).toISOString(), generation: 1, carrier: 'relay', capabilities: [SESSION_ACTS_CAPABILITY], owner: true }]);

    it('greys Archive once the link goes offline after the sheet opened, and sends nothing', async () => {
      withMain({ 'session.archive': () => ({ archived: true }) });
      render(<SessionDialogs />);
      act(() => openDialog({ kind: 'archive', appSessionId: THERE }));
      const dialog = await screen.findByRole('dialog', { name: 'Archive “Listed over there”?' });
      const submit = within(dialog).getByRole('button', { name: 'Archive' });
      expect(submit).toHaveProperty('disabled', false);
      act(() => studioDown(Date.now() - REMOTE_ACT_PENDING_MS - 1_000));
      expect(await within(dialog).findByText('Archive is unavailable while Studio doesn’t answer.')).toBeTruthy();
      expect(submit).toHaveProperty('disabled', true);
      await userEvent.keyboard('{Enter}');
      expect(fake.invoked('session.archive')).toEqual([]);
      act(() => studioDown(Date.now()));
      expect(await within(dialog).findByText('Reconnecting to Studio…')).toBeTruthy();
      expect(submit).toHaveProperty('disabled', true);
    });
  });

  // ticket 644: a row's archived sessions are the ones the sidebar files under it: another machine's record by its listing,
  // though the registry places its project on that machine
  describe('another machine’s archived session at a listed address, its project a registry location there', () => {
    const ID = '11111111-2222-4333-8444-555555555555';
    const KEY = 'remote:example.org/app' as OrgKey;
    const registry: OrgProjects = {
      projects: [{ id: ID, name: 'app', hub: true, renamable: true, locations: [{ machine: OTHER_MACHINE, pid: 'app', path: '/srv/app', key: KEY, name: 'app', source: 'remote', acts: true }] }],
      keys: { [ID]: KEY }, moved: {}, removals: [], seen: {},
    };
    const b = addressOf(OTHER_MACHINE, BARE_IDLE1);
    const stage = (orgKey: OrgKey | null) => {
      withMain({
        'session.list': (_: unknown, machine: string | undefined) => ({ sessions: machine === OTHER_MACHINE ? [record(BARE_IDLE1, { projectId: 'app' as ProjectId, archived: true, title: { text: 'Archived on B', source: 'user' } })] : [], revision: 1 }),
        'session.update': () => record(BARE_IDLE1, { projectId: 'app' as ProjectId, archived: false }),
      });
      useSessions.getState().applyRegistry(registry, TEST_MACHINE);
      useSessions.setState({ listed: new Map([[b, { ...remoteRow(OTHER_MACHINE, BARE_IDLE1, { orgKey, project: orgKey === null ? null : ID }), appId: b }]]) });
      render(<SessionDialogs />);
    };
    const shown = (dialog: HTMLElement) => within(dialog).queryAllByRole('listitem').map((li) => li.getAttribute('aria-label'));
    // archived from this window: its listing leaves at the act (`noteArchived`) and at the hub's withdrawal (main's rows)
    const archivedHereAndWithdrawn = () => {
      act(() => useSessions.getState().noteArchived(b));
      act(() => useSessions.getState().applyRows({ machines: [], rows: [], complete: true, pending: [], members: [], member: null }));
      expect(useSessions.getState().listed.has(b), 'no listing names it').toBe(false);
    };
    afterEach(() => useMachines.setState({ roster: 'unread', machines: new Map() }));

    // the UX wave, U9: a session this window archived stays under the row it sat under before the archive, whatever the
    // order of the hub's withdrawal and the registry's arrival, in the row's sheet and in the footer's
    it('lists it under its machine’s row once this window archived it and its listing left, and Unarchive acts there', async () => {
      stage(null);
      archivedHereAndWithdrawn();
      act(() => openDialog({ kind: 'archived', projectId: null, machine: OTHER_MACHINE }));
      const dialog = await screen.findByRole('dialog', { name: `Archived sessions · ${OTHER_MACHINE}` });
      await waitFor(() => expect(within(dialog).queryByText('Loading…')).toBeNull());
      expect(shown(dialog)).toEqual(['Archived on B']);
      await userEvent.click(within(within(dialog).getByRole('listitem', { name: 'Archived on B' })).getByRole('button', { name: 'Unarchive' }));
      await waitFor(() => expect(fake.machines('session.update')).toEqual([OTHER_MACHINE]));
    });

    // archived right after an unarchive, or as its turn ends: the listing of that comes after the archive, before its own
    it('keeps it in its machine’s section while a listing already on its way arrives and is then withdrawn', async () => {
      useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: new Date().toISOString(), generation: 1, carrier: 'relay', capabilities: [SESSION_ACTS_CAPABILITY], owner: true }]);
      stage(null);
      const arrives = (...listed: ReturnType<typeof remoteRow>[]) => act(() => useSessions.getState().applyRows({ machines: [], rows: listed, complete: true, pending: [], members: [], member: null }));
      act(() => useSessions.getState().noteArchived(b));
      act(() => openDialog({ kind: 'archived', projectId: null }));
      const dialog = await screen.findByRole('dialog', { name: 'Archived sessions' });
      await waitFor(() => expect(shown(dialog)).toEqual(['Archived on B']));
      arrives(remoteRow(OTHER_MACHINE, BARE_IDLE1, { orgKey: null, project: null, revision: 99 }));
      expect(shown(dialog)).toEqual(['Archived on B']);
      arrives();
      expect(shown(dialog)).toEqual(['Archived on B']);
    });
  });

  // W11 (I5): the projects removed from the sidebar, each shown again by adding its directory
  it('the hidden projects list shows a project again through session.projects.add', async () => {
    const hidden = project(at('p2'), 1, { name: 'old-repo', directory: '/Users/someone/work/old-repo', hidden: true });
    withMain({ 'session.projects.add': () => ({ ...hidden, id: 'p2', hidden: undefined }) }); // main answers the bare id
    useSessions.setState({ projects: new Map([[hidden.id, hidden], [at('p1' as ProjectId), project(at('p1'), 0, { name: 'maws' })]]), projectsVersion: useSessions.getState().projectsVersion + 1 });
    render(<SessionDialogs />);
    act(() => openDialog({ kind: 'hiddenProjects' }));
    const dialog = await screen.findByRole('dialog', { name: 'Hidden projects' });
    expect(within(dialog).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))).toEqual(['old-repo']);
    expect(within(dialog).getByText('~/work/old-repo')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Show again' }));
    expect(fake.invoked('session.projects.add')).toEqual([{ directory: '/Users/someone/work/old-repo' }]);
  });

  it("an interrupted delete offers 'Finish deleting' and 'Keep' in the session's tab", async () => {
    withMain({ 'session.deletions.keep': () => undefined });
    useSetup.getState().applyDeletions([{ appSessionId: IDLE1, engineSessionId: null, paths: ['/a', '/b', '/c'], trashed: ['/a'], createdAt: '2026-09-29T10:00:00.000Z' }]);
    render(<DeletionNotice appSessionId={IDLE1} />);
    expect(screen.getByText('Deleting this conversation stopped part-way: 1 of 3 files moved to the Trash.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Finish deleting' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(fake.invoked('session.deletions.keep')).toEqual([{ appSessionId: BARE_IDLE1 }]);
    await waitFor(() => expect(screen.queryByRole('note')).toBeNull());
  });
});
