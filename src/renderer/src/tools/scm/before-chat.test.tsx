// Git of a chat set to a folder of another machine before it starts (RW9 F4): Source control, Review and the Files tree
// read the checkout that folder is bound to, by its machine, and ask this Mac nothing. A checkout put in its place is said
// and never shown as the one that was opened.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FOLDER_GIT_CAPABILITY, FOLDERS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { AppSessionId } from '@shared/graph/ids';
import type { GitStatus } from '@shared/ipc/schema/git';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { SetupIntent } from '@shared/sessions/intent';
import { record } from '../../../../../test/support/builders';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { connectCodeEvents, connectPanelEvents } from '../../ipc/events';
import { panelHost, registerPanelTool } from '../../panel/host';
import { SESSION_STANDING } from '../../panel/session-standing';
import { BEFORE_CHAT, folderNotice } from '../../sessions/folder-words';
import { moveToSession } from '../../sessions/move-to-session';
import { PlaceLine } from '../../sessions/PlaceLine';
import { resetSpawnTargets, useRemoteSpawn, type SpawnTarget } from '../../sessions/spawn-target';
import { useSetup } from '../../sessions/store';
import { useGit } from '../../stores/git';
import { useMachines } from '../../stores/machines';
import { useSessions } from '../../stores/sessions';
import { deferred, fail, installFakeMain, ok } from '../../test-support/code';
import { leaveRl2, STUDIO } from '../../test-support/code-disk';
import { A, resetPanelStores, TestHost } from '../../test-support/panel';
import { branchCommitsOf, statusOf } from '../../test-support/scm';
import { filesTool } from '../code/files/FilesTool';
import { useFiles } from '../code/files/store';
import { resetTreeState } from '../code/files/tree-state';
import { useBranchReads } from '../code/review/branch-read';
import { reviewTool } from '../code/review/ReviewTool';
import { useReview } from '../code/review/review-store';
import { REVIEW_COPY } from '../code/copy';
import { SCM_COPY } from './copy';
import { registerScmTool, SCM_TOOL_ID } from './index';

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
const canvas = HTMLCanvasElement.prototype.getContext;
beforeAll(() => {
  // As in Review’s own tests, let the diff measure its text in happy-dom.
  HTMLCanvasElement.prototype.getContext = (() => ({ font: '', measureText: (text: string) => ({ width: text.length * 7 }) })) as never;
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) { return this.hasAttribute('data-files-scroller') ? 600 : 0; } });
});
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = canvas;
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight);
});

const TARGET: SpawnTarget = { machine: OTHER_MACHINE, name: 'studio', checkout: '/r/app', key: null, label: 'app' };
const CHANGED = { path: 'app/a.txt', oldPath: null, index: '.', worktree: 'M', untracked: false } as const;
const DIFF = { path: 'app/a.txt', oldPath: null, insertions: 1, deletions: 1, binary: false };
const patchOf = (line: string) => `diff --git a/app/a.txt b/app/a.txt\nindex 1..2 100644\n--- a/app/a.txt\n+++ b/app/a.txt\n@@ -1 +1 @@\n-one\n+${line}\n`;

/** Studio, with a folder /r/app in the repository /r. `now`: which repository stands there. */
function studio() {
  const said = {
    now: 'one',
    refuse: null as string | null,
    status: statusOf({ repoRoot: '/r', gitDir: '/r/.git', commonDir: '/r/.git', branch: 'studio-branch', files: [CHANGED] }) as GitStatus,
    line: 'two',
    delay: null as Promise<ReturnType<typeof fail>> | null,
    branch: branchCommitsOf({ all: 3, notPushed: 1 }),
  };
  return Object.assign(said, {
    answer(name: string, input: Record<string, unknown>) {
      if (name === 'folder.open') return ok({ status: 'open', binding: `f1.${said.now}`, id: 'id-app', path: '/r/app', name: 'app', repository: null, tools: true });
      if (name === 'folder.unwatch' || name === 'folder.git.unwatch') return ok();
      if (name === 'folder.watch') return ok({ status: 'watching', id: 'id-app' });
      if (name === 'folder.list') return ok({ status: 'listed', root: '/r/app', path: '/r/app', entries: ['a.txt', 'built.js'].map((n) => ({ name: n, path: `/r/app/${n}`, kind: 'file', size: 4, mtimeMs: 0, target: null, ...(n === 'built.js' && { ignored: true }) })), truncated: false });
      const reason = said.refuse ?? (input.binding === `f1.${said.now}` ? null : 'repository-replaced');
      if (reason !== null) return ok({ status: 'refused', reason });
      if (name === 'folder.git.watch') return ok({ status: 'watching', id: 'id-app', value: { ...said.status, checkedAt: new Date().toISOString() } });
      if (name === 'folder.git.branchCommits') return ok({ status: 'read', value: said.branch });
      const diff = { patch: patchOf(said.line), files: [DIFF] };
      if (name === 'folder.git.diff') return said.delay ?? ok({ status: 'read', value: diff });
      if (name === 'folder.git.changesSince') return said.delay ?? ok({ status: 'read', value: { ...diff, untracked: [] } });
      if (name === 'folder.git.commitDiff') return ok({ status: 'read', value: { ...diff, commit: { sha: String(input.commit), shortSha: String(input.commit).slice(0, 7), author: 'Ada', authoredAt: '2026-10-06T10:00:00.000Z', subject: 'A commit there', parents: [] }, onHead: true } });
      return fail(`unexpected ${name}`);
    },
  });
}

const offs: (() => void)[] = [];
let there: ReturnType<typeof studio>;
let ofHere: (name: string) => ReturnType<typeof fail> | ReturnType<typeof ok>; // this Mac's own Git
let main: ReturnType<typeof installFakeMain>;
const roster = (capabilities: string[]) => useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { capabilities })]);

beforeEach(() => {
  resetPanelStores();
  resetTreeState();
  useFiles.getState().reset();
  useGit.getState().reset();
  useReview.getState().reset();
  useBranchReads.getState().reset();
  resetSpawnTargets();
  useSessions.setState({ records: new Map() }); // the chat has not started
  there = studio();
  ofHere = (name) => fail(`unexpected ${name}`);
  main = installFakeMain((name, input, target) => {
    const machine = (typeof target === 'string' ? target : (target as { machine?: MachineRef } | undefined)?.machine) ?? TEST_MACHINE;
    if (name.startsWith('folder.')) return machine === OTHER_MACHINE ? there.answer(name, input) : fail('a folder asked of this Mac');
    if (name.startsWith('session.intent')) return ok();
    return ofHere(name);
  });
  roster([FOLDERS_CAPABILITY, FOLDER_GIT_CAPABILITY, 'rl2.git-reads']);
  offs.push(connectCodeEvents(), connectPanelEvents(), registerScmTool(), registerPanelTool(reviewTool), registerPanelTool(filesTool));
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  resetSpawnTargets();
  leaveRl2();
  useSetup.setState({ intents: new Map() });
});

const open = (tool: string) => {
  act(() => useRemoteSpawn.getState().choose(A, TARGET));
  render(<TestHost />);
  act(() => void panelHost.addTool(tool, { appSessionId: A }));
};
const commits = () => document.querySelectorAll('[data-scm-commit]').length;
const standing = () => document.querySelector('[data-standing]')?.textContent ?? null;
const ofThisMac = () => main.calls.filter((c) => c.name.startsWith('git.') || c.name.startsWith('scm.'));
const told = (status: GitStatus | null, reason: 'head' | 'worktree' | 'initial') => act(() => main.emit('folder.git.changed', { id: 'id-app', status, reason }, OTHER_MACHINE));

describe('Source control of a folder before its chat', () => {
  it('shows that checkout’s branch, changes and commits, says Git speaks for the whole repository, and asks this Mac nothing', async () => {
    open(SCM_TOOL_ID);
    await waitFor(() => expect(commits()).toBe(3));
    expect(document.querySelector('[data-scm-where-branch]')?.textContent).toContain('studio-branch');
    expect(main.callsOf('folder.git.diff')).toEqual([{ binding: 'f1.one', scope: 'all' }]);
    expect(document.querySelector('[data-whole-repository]')?.textContent).toBe(BEFORE_CHAT.wholeRepository('r'));
    expect(screen.queryByText(SCM_COPY.pullRequest)).toBeNull(); // it is a session's to ask for
    expect(ofThisMac()).toEqual([]);
    for (const { name, input } of main.calls.filter((c) => c.name.startsWith('folder.git.'))) expect([name, input.binding, 'directory' in input]).toEqual([name, 'f1.one', false]);
  });

  it('shows a commit made there once its machine says so, and gives the watch back', async () => {
    open(SCM_TOOL_ID);
    await waitFor(() => expect(commits()).toBe(3));
    there.branch = branchCommitsOf({ all: 4, notPushed: 2 });
    act(() => main.emit('git.changed', { repoRoot: '/r', status: { ...there.status, branch: 'a-session-s' }, reason: 'head' }, OTHER_MACHINE)); // a session's there: not this folder's
    expect(document.querySelector('[data-scm-where-branch]')?.textContent).toContain('studio-branch');
    told({ ...there.status, head: 'f'.repeat(40), dirty: false, files: [] }, 'head');
    await waitFor(() => expect(commits()).toBe(4));
    expect(document.querySelector('[data-scm-uncommitted]')?.textContent).toMatch(/0$/);
    cleanup();
    await waitFor(() => expect(main.callsOf('folder.git.unwatch')).toEqual([{ binding: 'f1.one' }]));
  });

  it('says that another repository is there, shows nothing of it, and takes it with one press', async () => {
    open(SCM_TOOL_ID);
    await waitFor(() => expect(commits()).toBe(3));
    Object.assign(there, { now: 'two', status: { ...there.status, branch: 'planted' } });
    told(null, 'initial');
    await waitFor(() => expect(standing()).toContain(folderNotice('repository-replaced', 'studio').title));
    expect(document.body.textContent).not.toContain('planted');
    fireEvent.click(screen.getByRole('button', { name: folderNotice('repository-replaced', 'studio').again!.label }));
    await waitFor(() => expect(document.querySelector('[data-scm-where-branch]')?.textContent).toContain('planted'));
    expect(main.callsOf('folder.open').at(-1)).toEqual({ path: '/r/app' });
    // and the one that was opened first, put back: the same binding as before, asked again
    Object.assign(there, { now: 'one', status: { ...there.status, branch: 'studio-branch' } });
    told(null, 'initial');
    await waitFor(() => expect(standing()).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: folderNotice('repository-replaced', 'studio').again!.label }));
    await waitFor(() => expect(document.querySelector('[data-scm-where-branch]')?.textContent).toContain('studio-branch'));
  });

  it('watches again after its machine let the watch go, and reads what changed meanwhile though the status is the same', async () => {
    open(SCM_TOOL_ID);
    await waitFor(() => expect(main.callsOf('folder.git.diff')).toHaveLength(1));
    told(null, 'initial');
    await waitFor(() => expect(main.callsOf('folder.git.watch')).toHaveLength(2));
    await waitFor(() => expect(main.callsOf('folder.git.diff')).toHaveLength(2));
    expect(standing()).toBeNull();
    const last = (name: string) => main.calls.map((c): string => c.name).lastIndexOf(name);
    await waitFor(() => expect(last('folder.git.branchCommits')).toBeGreaterThan(last('folder.git.watch'))); // not before: a commit between the two would show nowhere
  });

  it('shows no more what it was, where its machine let the watch go and can’t give another', async () => {
    open(SCM_TOOL_ID);
    await waitFor(() => expect(commits()).toBe(3));
    const answer = there.answer;
    there.answer = (name, input) => (name === 'folder.git.watch' ? fail('its status is too large') : answer(name, input));
    told(null, 'initial');
    await waitFor(() => expect(screen.getByText(SCM_COPY.gitUnavailable('its status is too large'))).toBeTruthy());
    expect(document.querySelector('[data-scm-where-branch]')).toBeNull();
  });

  it('says a plain folder is no repository, and that one became one', async () => {
    there.refuse = 'no-repository';
    open(SCM_TOOL_ID);
    await waitFor(() => expect(screen.getByText(SCM_COPY.notRepository)).toBeTruthy());
    cleanup();
    there.refuse = 'repository-new';
    render(<TestHost />);
    await waitFor(() => expect(standing()).toContain(folderNotice('repository-new', 'studio').title));
  });

  it('says a refusal of the folder itself for every tool', async () => {
    open(SCM_TOOL_ID);
    await waitFor(() => expect(commits()).toBe(3));
    there.refuse = 'replaced';
    told(null, 'initial');
    await waitFor(() => expect(standing()).toContain(folderNotice('replaced', 'studio').title));
    act(() => void panelHost.addTool('files', { appSessionId: A }));
    await waitFor(() => expect(document.querySelector('[data-files-tree] [data-standing]')?.textContent).toContain(folderNotice('replaced', 'studio').title));
  });

  it('offers the press that helps in one place, and leaves the words to both', async () => {
    open(SCM_TOOL_ID);
    render(<PlaceLine appSessionId={A} />);
    await waitFor(() => expect(commits()).toBe(3));
    there.refuse = 'gone';
    told(null, 'initial');
    const { title, choose } = folderNotice('gone', 'studio');
    await waitFor(() => expect(standing()).toContain(title));
    expect(document.querySelector('[data-place-line]')?.textContent).toBe(title);
    expect(screen.getAllByRole('button', { name: choose!.label })).toHaveLength(1);
  });

  it('keeps what it read while its machine is away, and claims nothing where it had read nothing', async () => {
    const away = () => act(() => useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { state: 'down', since: '2026-01-01T00:00:00.000Z', capabilities: [FOLDERS_CAPABILITY, FOLDER_GIT_CAPABILITY] })]));
    open(SCM_TOOL_ID);
    await waitFor(() => expect(commits()).toBe(3));
    away();
    expect([commits(), standing()]).toEqual([3, null]);
    act(() => useGit.getState().reset());
    await waitFor(() => expect(standing()).toContain(SESSION_STANDING.returns(SCM_COPY.standing.subject)));
    expect(document.querySelector('[data-standing]')?.getAttribute('data-standing')).toBe('away');
  });

  it('asks an older machine nothing, and says to update it', async () => {
    roster([FOLDERS_CAPABILITY]);
    open(SCM_TOOL_ID);
    await waitFor(() => expect(standing()).toContain(SESSION_STANDING.tooOld('Source control', 'studio')));
    expect(main.calls.filter((c) => c.name.startsWith('folder.git.'))).toEqual([]);
  });
});

it.each([SCM_TOOL_ID, 'review'])('keeps the last diff in %s when its refresh loses the link', async (tool) => {
  open(tool);
  const row = () => document.querySelector(tool === SCM_TOOL_ID ? '[data-scm-uncommitted]' : '[data-review-file="app/a.txt"] [data-review-file-header]');
  await waitFor(() => expect(row()?.textContent).toContain(tool === SCM_TOOL_ID ? '+1' : 'a.txt'));
  const shown = row()!.textContent;
  const next = deferred<ReturnType<typeof fail>>();
  there.delay = next.promise;
  const command = tool === SCM_TOOL_ID ? 'folder.git.diff' : 'folder.git.changesSince';
  const before = main.callsOf(command).length;
  told({ ...there.status, checkedAt: new Date().toISOString() }, 'worktree');
  await waitFor(() => expect(main.callsOf(command).length).toBeGreaterThan(before));
  act(() => useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { state: 'down', capabilities: undefined })]));
  await act(async () => next.resolve(fail('studio is not reachable', 'host_unavailable')));
  expect(row()?.textContent).toBe(shown);
  there.delay = null;
  const asked = main.callsOf(command).length;
  act(() => roster([FOLDERS_CAPABILITY, FOLDER_GIT_CAPABILITY, 'rl2.git-reads']));
  told(null, 'initial');
  await waitFor(() => expect(main.callsOf(command).length).toBeGreaterThan(asked));
});

describe('Review of a folder before its chat', () => {
  const chips = () => [...document.querySelectorAll('[data-chip]')].map((el) => el.textContent);
  it('shows its changes by every scope but a turn’s, and reads them again when they change', async () => {
    open('review');
    await waitFor(() => expect(document.querySelector('[data-review-file="app/a.txt"]')).not.toBeNull());
    expect(chips()).toEqual([REVIEW_COPY.scopes.uncommitted, REVIEW_COPY.scopes.branch]);
    expect(document.querySelector('[data-whole-repository]')).not.toBeNull();
    expect(document.querySelector('[data-open-file]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.scopes.branch }));
    await waitFor(() => expect(main.callsOf('folder.git.changesSince').at(-1)?.against).toBe(there.branch.base!.mergeBase));
    const before = main.callsOf('folder.git.changesSince').length;
    told({ ...there.status, checkedAt: '2027-01-01T00:00:00.000Z' }, 'worktree');
    await waitFor(() => expect(main.callsOf('folder.git.changesSince').length).toBeGreaterThan(before));
    expect(ofThisMac()).toEqual([]);
  });

  it('shows a commit opened from Source control, kept while the tab is', async () => {
    open(SCM_TOOL_ID);
    await waitFor(() => expect(commits()).toBe(3));
    fireEvent.click(document.querySelector('[data-scm-commit]')!);
    await waitFor(() => expect(main.callsOf('folder.git.commitDiff')).toHaveLength(1));
    await waitFor(() => expect(document.querySelector('[data-chip="commit"]')?.getAttribute('aria-pressed')).toBe('true'));
    await waitFor(() => expect(document.querySelector('[data-review-file="app/a.txt"]')).not.toBeNull());
  });

  it('offers no opening of a file outside the folder', async () => {
    const [name, path] = ['folder.git.changesSince', 'elsewhere/b.txt'];
    const answer = there.answer;
    there.answer = (asked, input) => (asked === name ? ok({ status: 'read', value: { patch: patchOf('x').replaceAll('app/a.txt', path), files: [{ ...DIFF, path }], untracked: [] } }) : answer(asked, input));
    open('review');
    await waitFor(() => expect(document.querySelector(`[data-review-file="${path}"]`)).not.toBeNull());
    expect(document.querySelector('[data-open-file]')).toBeNull();
  });
});

describe('the Files tree of a folder before its chat', () => {
  it('marks what changed and what Git ignores', async () => {
    open('files');
    await waitFor(() => expect(document.querySelector('[data-ignored]')?.textContent).toContain('built.js'));
    await waitFor(() => expect(document.querySelector('[data-files-tree]')?.textContent).toContain('Changed'));
    expect(ofThisMac()).toEqual([]);
  });
});

describe('a chat on this Mac before it starts', () => {
  const hereSet = (location: SetupIntent['location']) => act(() => useSetup.setState({ intents: new Map([[A, { appSessionId: A, projectId: null, location, additionalDirectories: [], progress: {}, message: null } as unknown as SetupIntent]]) }));
  beforeEach(() => {
    useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { capabilities: [FOLDERS_CAPABILITY, FOLDER_GIT_CAPABILITY] }), STUDIO(TEST_MACHINE, { name: 'This Mac', local: true, capabilities: ['rl2.git-reads'] })]);
    ofHere = (name) => {
      if (name === 'git.watch') return ok({ ...there.status, checkedAt: new Date().toISOString() });
      if (name === 'git.branchCommits') return ok(there.branch);
      if (name === 'git.unwatch' || name.startsWith('session.intent')) return ok();
      const diff = { patch: patchOf(there.line), files: [DIFF] };
      if (name === 'git.diff') return ok(diff);
      return name === 'git.changesSince' ? ok({ ...diff, untracked: [] }) : fail(`unexpected ${name}`);
    };
  });
  const show = (tool: string) => {
    render(<TestHost />);
    act(() => void panelHost.addTool(tool, { appSessionId: A }));
  };

  it('has its folder’s Git in Source control and Review, by the same words', async () => {
    hereSet({ kind: 'directory', path: '/r/app' });
    show(SCM_TOOL_ID);
    await waitFor(() => expect(commits()).toBe(3));
    expect(document.querySelector('[data-scm-where-branch]')?.textContent).toContain('studio-branch');
    expect(document.querySelector('[data-whole-repository]')?.textContent).toBe(BEFORE_CHAT.wholeRepository('r'));
    act(() => void panelHost.addTool('review', { appSessionId: A }));
    await waitFor(() => expect(document.querySelector('[data-review-file="app/a.txt"]')).not.toBeNull());
    expect(main.callsOf('git.watch').every((input) => input.directory === '/r/app')).toBe(true);
    expect(main.calls.filter((c) => c.name.startsWith('folder.'))).toEqual([]);
  });

  it('reads the repository a new worktree is to be made from, and follows the folder when another is chosen', async () => {
    hereSet({ kind: 'newWorktree', repoRoot: '/r', name: 'w', base: null } as unknown as SetupIntent['location']);
    show(SCM_TOOL_ID);
    await waitFor(() => expect(commits()).toBe(3));
    expect(main.callsOf('git.watch').at(-1)).toMatchObject({ directory: '/r' });
    hereSet({ kind: 'directory', path: '/other' });
    await waitFor(() => expect(main.callsOf('git.watch').at(-1)).toMatchObject({ directory: '/other' }));
    act(() => useRemoteSpawn.getState().choose(A, TARGET)); // set to another machine: this Mac's folder is not its folder
    await waitFor(() => expect(standing()).not.toBeNull());
  });

  it('says there is nothing yet with no folder chosen', async () => {
    hereSet(null);
    act(() => useSessions.getState().addUnstarted(A, { projectId: null, createdAt: '2026-12-22T08:00:00.000Z' }));
    show(SCM_TOOL_ID);
    await waitFor(() => expect(standing()).toContain(SESSION_STANDING.notStarted));
    expect(ofThisMac()).toEqual([]);
  });
});

describe('RW9 F6: the chat starts in the folder', () => {
  const CHAT = addressOf(OTHER_MACHINE, 'app-9' as AppSessionId);
  let answer: () => void;
  /** Until `answer`, its machine says nothing of the session's own checkout. */
  const starts = (path = '/r/app') => {
    const waiting = new Promise<void>((resolve) => (answer = resolve));
    ofHere = ((name: string) =>
      waiting.then(() => {
        if (name === 'git.watch') return ok({ ...there.status, checkedAt: new Date().toISOString() });
        if (name === 'git.branchCommits') return ok(there.branch);
        if (name === 'git.changesSince') return ok({ patch: patchOf(there.line), files: [DIFF], untracked: [] });
        return name === 'git.unwatch' ? ok() : fail(`unexpected ${name}`);
      })) as never;
    act(() => {
      useSessions.setState((s) => ({ records: new Map(s.records).set(CHAT, record(CHAT, { directory: path })) }));
      moveToSession(A, CHAT);
    });
  };

  it('keeps Source control as it was drawn until the session’s own answers', async () => {
    open(SCM_TOOL_ID);
    await waitFor(() => expect(commits()).toBe(3));
    starts();
    expect([commits(), document.querySelector('[data-scm-where-branch]')?.textContent]).toEqual([3, '⎇ studio-branch']);
    expect(main.callsOf('git.watch')).toEqual([{ directory: '/r/app' }]);
    there.status = { ...there.status, branch: 'moved-on' };
    act(answer);
    await waitFor(() => expect(document.querySelector('[data-scm-where-branch]')?.textContent).toBe('⎇ moved-on'));
    await waitFor(() => expect(main.callsOf('folder.git.unwatch')).toEqual([{ binding: 'f1.one' }]));
  });

  it('keeps Review’s changes and the scope that was chosen', async () => {
    open('review');
    await waitFor(() => expect(document.querySelector('[data-review-file="app/a.txt"]')).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.scopes.branch }));
    await waitFor(() => expect(main.callsOf('folder.git.changesSince').at(-1)?.against).toBe(there.branch.base!.mergeBase));
    await waitFor(() => expect(document.querySelector('[data-review-file="app/a.txt"]')).not.toBeNull());
    const chosen = () => document.querySelector('[data-chip="branch"]')?.getAttribute('aria-pressed');
    starts();
    expect([document.querySelector('[data-review-file="app/a.txt"]') !== null, chosen()]).toEqual([true, 'true']);
    act(answer);
    await waitFor(() => expect(main.callsOf('git.changesSince')).toEqual([{ directory: '/r/app', against: there.branch.base!.mergeBase }]));
    expect(chosen()).toBe('true');
  });

  it('shows nothing of the folder for a chat that works in another checkout', async () => {
    open(SCM_TOOL_ID);
    await waitFor(() => expect(commits()).toBe(3));
    starts('/r-worktrees/one');
    expect(commits()).toBe(0);
    act(answer);
    await waitFor(() => expect(commits()).toBe(3));
  });
});
