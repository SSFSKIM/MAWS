// A session whose checkout is gone, as the window says it (2026-12-23; the working folder's plan, Decision Log 26): the
// checkout stays the session's with its branch and its pull requests, and the main checkout is shown only once it is asked
// for, never as the session's own.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { workingFolder } from '@shared/sessions/working-folder';
import { project, record } from '../../../../test/support/builders';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { connectPanelEvents } from '../ipc/events';
import { queryClient } from '../ipc/query';
import { Summary } from '../panel/summary/Summary';
import { panelHost } from '../panel/host';
import { useGit } from '../stores/git';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { ok } from '../test-support/code';
import { resetPanelStores, TestHost } from '../test-support/panel';
import { A, DIR, prOf, prStateOf, scmMain, scmStatusOf, statusOf } from '../test-support/scm';
import { useBranchReads } from '../tools/code/review/branch-read';
import { registerScmTool, SCM_TOOL_ID } from '../tools/scm';
import { goneNow, isFolderMissing, offerOf, placeWords, useGoneFolders } from './gone-folder';

const ID = at(A);
const P = at('project-a' as ProjectId);
const W = `${DIR}/.claude/worktrees/w1`;
const MISSING = `git rev-parse failed: cannot change to '${W}': No such file or directory`;
const byIndex = (over: Partial<SessionRecord> = {}) => record(ID, { projectId: P, directory: DIR, worktree: null, branch: 'main', agentFolder: { checkout: W, cwd: '', branch: 'feat/x', linked: true }, ...over });
const alive = (over: Partial<SessionRecord> = {}) => byIndex({ agentFolder: { checkout: W, cwd: W, branch: 'feat/x', linked: true }, ...over });

let main: ReturnType<typeof scmMain>;
const watched = () => main.callsOf('git.watch').map((input) => input.directory);
const show = (value: SessionRecord) => act(() => useSessions.setState({ projects: new Map([[P, project(P, 0, { directory: DIR })]]), records: new Map([[ID, value]]) }));
const offs: (() => void)[] = [];

beforeEach(() => {
  queryClient.clear();
  resetPanelStores();
  useGit.setState({ entries: new Map() });
  useGoneFolders.setState({ found: new Set(), taken: new Set() });
  useBranchReads.getState().reset();
  main = scmMain({ status: statusOf({ branch: 'main' }), scm: scmStatusOf({ gh: { state: 'ready', path: '/usr/local/bin/gh', version: '2.97.0' } }) });
  main.state.answers['git.watch'] = (input) => (input.directory === W ? { ok: false, error: { code: 'internal', message: MISSING } } : ok(main.state.status));
  main.state.answers['scm.pr.state'] = () => ok(prStateOf({ branch: 'feat/x', pr: prOf() }));
  useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-12-23T10:00:00.000Z', generation: 0, capabilities: ['rl2.git-reads'] }]);
  offs.push(connectPanelEvents(), registerScmTool());
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
  useBranchReads.getState().reset();
});

describe('what may be offered', () => {
  const projects = new Map([[P, project(P, 0, { directory: DIR })]]);
  const gone = { path: W, branch: 'feat/x', worktree: true };
  it('is where the session runs now, a project’s main checkout for a new chat, or nothing', () => {
    expect(offerOf({ ...gone, runsIn: DIR }, record(ID, { projectId: P }), projects)).toEqual({ path: DIR, main: true, here: true, projectId: P });
    expect(offerOf({ ...gone, runsIn: '/repo-other' }, record(ID, { projectId: P }), projects)).toMatchObject({ path: '/repo-other', main: false, here: true });
    expect(offerOf({ ...gone, runsIn: null }, record(ID, { projectId: null }), projects)).toEqual({ path: DIR, main: true, here: false, projectId: P }); // the project the worktree was made in
    expect(offerOf({ ...gone, runsIn: null }, record(ID, { projectId: null }), new Map())).toBeNull(); // not known to be there
    expect(offerOf({ path: DIR, branch: null, worktree: false, runsIn: null }, record(ID, { projectId: P }), projects)).toBeNull(); // the project's own folder is what is gone
  });

  it('reads git’s own words for a folder that is not there, and no other failure', () => {
    expect(isFolderMissing(MISSING)).toBe(true);
    for (const other of [null, 'not a git repository', 'git unavailable: git: ENOENT', `git rev-parse failed: cannot change to '${W}': Permission denied`]) expect(isFolderMissing(other), `${other}`).toBe(false);
  });

  it('marks the branch where one line is all there is', () => {
    expect([placeWords(byIndex()), placeWords(alive()), placeWords(byIndex({ agentFolder: { checkout: '/gone', cwd: '', branch: null, linked: false } }))]).toEqual(['feat/x · worktree removed', 'feat/x', 'folder gone']);
  });
});

describe('Source control', () => {
  const open = () => {
    act(() => void panelHost.addTool(SCM_TOOL_ID, { appSessionId: ID }));
    render(<QueryClientProvider client={queryClient}><TestHost /></QueryClientProvider>);
  };

  it('names the removed worktree, its branch and its pull request, reads nothing of the main checkout, and shows it once asked, as another’s', async () => {
    show(byIndex());
    open();
    const notice = await waitFor(() => document.querySelector(`[data-gone-folder="${W}"]`)!);
    expect(notice.textContent).toContain('This worktree was removed');
    expect(notice.textContent).toContain('⎇ feat/x');
    await waitFor(() => expect(screen.getByTestId('gone-pull').textContent).toMatch(/^PR #/));
    expect(document.querySelector('[data-scm-page]')).toBeNull();
    expect(watched()).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Show the main checkout' }));
    await waitFor(() => expect(document.querySelector('[data-scm-part="uncommitted"]')).not.toBeNull());
    expect(document.querySelector('[data-offered-folder]')!.textContent).toContain('It is not this session’s own');
    expect(document.querySelector('[data-scm-part="pr"]')).toBeNull(); // the session's pull request is not the main checkout's
    expect(watched()).toEqual([DIR]);

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(document.querySelector('[data-scm-page]')).toBeNull());
  });

  it('lists the pull requests its engine reported, whatever branch is known', async () => {
    show(byIndex({ pullRequests: [{ repository: 'o/r', number: 949, at: '2026-12-20T00:00:00.000Z' }], agentFolder: { checkout: W, cwd: '', branch: null, linked: true } }));
    open();
    await waitFor(() => expect(screen.getByTestId('gone-pull').textContent).toMatch(/^PR #949/));
    expect(main.callsOf('scm.pr.state')).toEqual([]);
  });

  it('finds a worktree removed since the session’s last row by git’s own failure there, and stays so', async () => {
    show(alive());
    expect(goneNow(alive())).toBeNull();
    open();
    await waitFor(() => expect(document.querySelector(`[data-gone-folder="${W}"]`)).not.toBeNull());
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
    expect(document.querySelector(`[data-gone-folder="${W}"]`)).not.toBeNull();
    expect(watched()).toEqual([W]); // asked once, by the page that was there
    expect(goneNow(alive())).toMatchObject({ path: W, runsIn: DIR });
  });
});

describe('the Environment card', () => {
  const card = () => document.querySelector('section[aria-label="Environment"]')!;
  const mount = async () => {
    render(<QueryClientProvider client={queryClient}><Summary appSessionId={ID} /></QueryClientProvider>);
    const toggle = card().querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
    await waitFor(() => expect(screen.getByTestId('card-gone')).toBeTruthy());
  };

  it('says the worktree was removed, where a message runs, and nothing of the main checkout’s git', async () => {
    show(byIndex());
    await mount();
    const text = card().textContent!;
    for (const words of [W, 'This worktree was removed', '⎇ feat/x', `A message you send now runs in the main checkout, ${DIR}.`]) expect(text).toContain(words);
    expect(text).not.toContain('⎇ main');
    expect(text).not.toContain('moved from');
    expect(watched()).not.toContain(DIR);
  });

  it('is the session’s own again once git answers there, later than the record; an answer kept from before is not one', async () => {
    main.state.answers['git.watch'] = () => ok({ ...main.state.status, repoRoot: W, branch: 'feat/x', checkedAt: '2026-12-23T09:00:00.000Z' });
    show(byIndex({ updatedAt: '2026-12-23T10:00:00.000Z' }));
    await mount();
    await waitFor(() => expect(watched()).toEqual([W]));
    expect(screen.queryByTestId('card-gone')).not.toBeNull();
    show(byIndex({ updatedAt: '2026-12-23T08:00:00.000Z' }));
    await waitFor(() => expect(screen.queryByTestId('card-gone')).toBeNull());
    expect(card().textContent).toContain('⎇ feat/x');
  });

  it('says of a folder with nothing left to offer that it is gone, by its path', async () => {
    const path = '/elsewhere/gone';
    show(record(ID, { projectId: null, directory: path, worktree: null, branch: null, agentFolder: { checkout: path, cwd: '', branch: null, linked: false } }));
    expect(workingFolder(useSessions.getState().records.get(ID)!).path).toBe(path);
    await mount();
    expect(card().textContent).toContain('This folder is no longer there');
    expect(card().textContent).toContain(path);
    expect(card().textContent).toContain('a message can’t start it again');
    expect(screen.queryByRole('button', { name: /main checkout/ })).toBeNull();
  });
});
