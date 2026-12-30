// A Terminal tab of a chat not started on this Mac (RW9 F8), over the page's real registry: its shell starts in the folder the
// chat is set to, is the session's once the chat starts, is asked about at the chat's discard, and stays on this Mac when
// the chat goes to another machine.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { FOLDER_TERMINALS_CAPABILITY, FOLDERS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { addressOf, bareOf } from '@shared/machine/address';
import { awaitedChatFolder } from '@shared/machine/chat-folder';
import type { Location } from '@shared/sessions/intent';
import { record } from '../../../../../test/support/builders';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { ensureShownInstances, panelHost, registerPanelTool, resetPanelHost, togglePinned } from '../../panel/host';
import { SESSION_STANDING } from '../../panel/session-standing';
import { forgetBecame } from '../../sessions/became';
import { runningThere, workTabs } from '../../sessions/place-work';
import { runningWords } from '../../sessions/folder-words';
import { dropTarget, resetSpawnTargets, useRemoteSpawn } from '../../sessions/spawn-target';
import { useSetup } from '../../sessions/store';
import { useLayout } from '../../stores/layout';
import { useMachines } from '../../stores/machines';
import { useSessions } from '../../stores/sessions';
import { endAll, handOver, tellPlaceWork } from '../../terminal/before-chat';
import type { RendererOptions } from '../../terminal/renderer';
import { FakeRenderer } from '../../terminal/renderer.fake';
import { terminals } from '../../terminal/registry';
import { installFakeMain, ok } from '../../test-support/code';
import { leaveRl2, STUDIO } from '../../test-support/code-disk';
import { A, resetPanelStores, TestHost } from '../../test-support/panel';
import { TERMINAL } from './copy';
import { adoptTerminals, resetTerminalAdoption, terminalTool } from './index';

vi.mock('../../terminal/renderer', async (original) => ({ ...(await original<object>()), createRenderer: async (_kind: string, opts: RendererOptions) => new FakeRenderer(opts) }));
vi.mock('../../terminal/theme', () => ({ readDocumentTheme: () => ({ ansi: [] }), readDocumentFont: () => ({ family: 'mono', size: 12 }) }));

const S = addressOf(OTHER_MACHINE, 'session-new' as AppSessionId);
interface Pty { ptyId: string; label: string; appSessionId: string; cwd: string; machine: string }
let ptys: Pty[];
let runs: { process: string | null; busy: boolean; idle: boolean } | null; // null: it can't say
let lists: boolean; // whether this Mac's host says what runs
let main: ReturnType<typeof installFakeMain> | undefined;
let off: () => void;

const set = (location: Location | null) => act(() => useSetup.setState({ intents: new Map([[A, { appSessionId: A, kind: 'create', location, projectId: null, progress: { worktree: null } }]]) } as never));
const directory = (path: string): Location => ({ kind: 'directory', path }) as Location;
const newTab = () => {
  render(<TestHost />);
  let id = '';
  act(() => void (id = panelHost.addTool('terminal', { appSessionId: A })));
  return id;
};
const infoOf = (tab: string) => terminals.list().find((info) => info.label === tab);
const shown = () => document.querySelector('[data-tool="terminal"]')?.textContent ?? '';
const running = async () => {
  const tab = newTab();
  await waitFor(() => expect(infoOf(tab)?.status).toBe('running'));
  return tab;
};
const started = (id: AppSessionId, path: string) => act(() => useSessions.setState({ records: new Map([[id, record(id, { directory: path })]]) }));
const toStudio = () => act(() => useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'studio', checkout: '/there', key: null, label: 'there', folder: { path: '/there', id: 'id', binding: 'f1.there' } }));

beforeEach(() => {
  resetPanelStores();
  resetSpawnTargets();
  forgetBecame();
  localStorage.clear();
  useSessions.setState({ records: new Map(), unstarted: new Map([[A, { projectId: null }]]) } as never);
  ptys = [];
  lists = true;
  runs = { process: 'zsh', busy: false, idle: true };
  const fake = installFakeMain((name, input, target) => {
    const machine = (typeof target === 'string' ? target : (target as { machine?: string } | undefined)?.machine) ?? TEST_MACHINE;
    const { label, appSessionId, cwd } = (input ?? {}) as Record<string, string>;
    if (name === 'pty.hostState') return ok({ state: 'ready', pid: 1, restarts: 0, revision: 1 });
    if (name === 'pty.spawn' || name === 'pty.spawnIn') {
      ptys.push({ ptyId: `pty-${ptys.length + 1}`, label: label!, appSessionId: appSessionId ?? '', cwd: cwd ?? '/there', machine });
      return ok({ ptyId: `pty-${ptys.length}`, pid: 900, ...(name === 'pty.spawnIn' && { status: 'started', cwd: '/there' }) });
    }
    const whole = ({ machine: _machine, ...pty }: Pty) => (void _machine, { ...pty, pid: 1, alive: true, shell: '/bin/zsh', cols: 80, rows: 24, spawnedAt: '', paused: false, exit: null, offset: 0 });
    if (name === 'pty.list' && !lists) return { ok: false as const, error: { code: 'timeout', message: 'it didn’t say' } };
    if (name === 'pty.list') return ok({ ptys: ptys.filter((pty) => pty.machine === TEST_MACHINE).map(whole) });
    if (name === 'pty.listBefore' || name === 'pty.listFor') return ok({ ptys: [] });
    if (name === 'pty.attach') return ok({ info: whole(ptys[0]!), checkpoint: null, replay: new Uint8Array(), replayFrom: 0, nextOffset: 0 });
    if (name === 'pty.kill') ptys = ptys.filter((pty) => pty.ptyId !== (input as { ptyId: string }).ptyId);
    if (name === 'pty.idle') return runs === null ? { ok: false as const, error: { code: 'timeout', message: 'no' } } : ok({ idle: runs.idle });
    if (name === 'pty.foreground') return ok({ process: runs!.process, busy: runs!.busy });
    return ok();
  });
  main ??= fake;
  act(() => useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { capabilities: [FOLDERS_CAPABILITY, FOLDER_TERMINALS_CAPABILITY] } as never)]));
  off = registerPanelTool(terminalTool);
});
afterEach(() => {
  cleanup();
  for (const { id } of terminals.list()) terminals.release(id);
  resetTerminalAdoption();
  off();
  resetSpawnTargets();
  leaveRl2();
});

describe('a terminal before a chat, on this Mac', () => {
  it('starts in the folder the chat is set to, and is the session’s once the chat starts', async () => {
    set(directory('/r'));
    const tab = await running();
    expect(ptys).toMatchObject([{ appSessionId: bareOf(A), cwd: '/r', machine: TEST_MACHINE }]);
    started(A, '/r');
    expect(infoOf(tab)).toMatchObject({ appSessionId: A, status: 'running', cwd: '/r' });
    expect(ptys).toHaveLength(1);
    expect(screen.queryByRole('status', { name: 'worktree warning' })).toBeNull();
  });

  it('starts in the repository while the chat’s worktree isn’t made, and says so once the session works there', async () => {
    set({ kind: 'newWorktree', repoRoot: '/r' } as Location);
    await running();
    expect(ptys).toMatchObject([{ cwd: '/r' }]);
    expect(screen.queryByRole('status', { name: 'folder notice' })).toBeNull();
    started(A, '/r/.claude/worktrees/one');
    expect(shown()).toContain('This terminal is in /r; the session now runs in /r/.claude/worktrees/one.');
  });

  it('waits where the chat has no folder until its first message, and starts by itself once one is chosen', async () => {
    set(directory(awaitedChatFolder('/Users/alice/MAWS')));
    const tab = newTab();
    expect(shown()).toContain(SESSION_STANDING.notStartedDetail);
    set(null);
    expect(shown()).toContain(SESSION_STANDING.notStartedDetail);
    expect(ptys).toEqual([]);
    set(directory('/r'));
    await waitFor(() => expect(infoOf(tab)?.status).toBe('running'));
    expect(ptys).toMatchObject([{ cwd: '/r' }]);
  });

  it('stays where it runs when the chat is set to another folder, and offers one there', async () => {
    set(directory('/r'));
    const tab = await running();
    set(directory('/other'));
    expect(shown()).toContain('This terminal is in /r; the chat is now set to /other.');
    act(() => screen.getByRole('button', { name: TERMINAL.newHere }).click());
    await waitFor(() => expect(ptys).toMatchObject([{ cwd: '/r' }, { cwd: '/other' }]));
    expect(infoOf(tab)).toMatchObject({ cwd: '/r', status: 'running' });
  });

  it('has what runs in it said at the chat’s discard, not in its own tab; a pinned one is no chat’s', async () => {
    const untold = tellPlaceWork();
    set(directory('/r'));
    const tab = await running();
    expect([...workTabs(A)]).toEqual([tab]);
    expect(await runningThere(A)).toEqual({ running: [], unreached: [] });
    runs = { process: 'node', busy: true, idle: false };
    expect(runningWords(await runningThere(A))).toEqual(['node is still running in a terminal on this Mac, and stops.']);
    runs = null;
    expect(runningWords(await runningThere(A))).toEqual(['A program is still running in a terminal on this Mac, and stops.']);
    act(() => togglePinned(tab));
    expect([...workTabs(A)]).toEqual([]);
    expect((await runningThere(A)).running).toEqual([]);
    untold();
  });

  it('runs on here when the chat is set to another machine and starts there; its next shell is the session’s', async () => {
    set(directory('/r'));
    const tab = await running();
    toStudio();
    expect(shown()).toContain('This terminal is in /r on this Mac; the chat is now set to /there on studio.');
    act(() => {
      useSessions.setState({ records: new Map([[S, record(S, { directory: '/there' })]]) });
      useLayout.getState().handOver(A, S);
      void handOver(A, S);
      dropTarget(A);
    });
    expect(infoOf(tab)).toMatchObject({ appSessionId: S, machine: TEST_MACHINE, cwd: '/r', status: 'running' });
    expect(useLayout.getState().panelParams[tab]).toMatchObject({ cwd: '/r', there: { machine: TEST_MACHINE, session: S } });
    act(() => main!.emit('pty.exit', { ptyId: ptys[0]!.ptyId as never, exitCode: 0, signal: null }));
    await act(async () => terminals.respawn(infoOf(tab)!.id));
    expect(infoOf(tab)).toMatchObject({ machine: OTHER_MACHINE, cwd: '/there' });
    expect(useLayout.getState().panelParams[tab]).toEqual({ cwd: '/there' });
  });

  /** The page is loaded again: `tab` as the layout kept it, shown or not. */
  const again = async (tab: string, { pinned = false, shown = true, beside = A as AppSessionId }: { pinned?: boolean; shown?: boolean; beside?: AppSessionId } = {}) => {
    const params = useLayout.getState().panelParams[tab];
    for (const { id } of terminals.list()) terminals.release(id);
    cleanup();
    resetPanelHost();
    registerPanelTool(terminalTool);
    await act(async () => void (await adoptTerminals()));
    const ref = { id: tab, toolId: 'terminal', pinned };
    act(() => useLayout.setState({ panelPinned: pinned ? [ref] : [], panelSurfaces: { version: 2, stacks: {}, pinnedTools: [], contexts: {} }, panelBySession: new Map([[beside, { tabs: pinned ? [] : [ref], activeTabId: tab }]]), panelParams: { [tab]: params } } as never));
    if (!shown) return;
    render(<TestHost />);
    act(() => ensureShownInstances([ref], beside));
  };

  it.each([['its shell runs still', true], ['its shell went with the app', false]] as const)('found again after the chat was set to another machine: %s', async (_when, lives) => {
    set(directory('/r'));
    const tab = await running();
    toStudio();
    if (!lives) ptys = [];
    await again(tab);
    await waitFor(() => expect(infoOf(tab)?.status).toBe('running'));
    expect(infoOf(tab)).toMatchObject(lives ? { machine: TEST_MACHINE, cwd: '/r' } : { machine: OTHER_MACHINE, cwd: '/there' });
    expect(useLayout.getState().panelParams[tab]).toMatchObject({ there: { machine: lives ? TEST_MACHINE : OTHER_MACHINE } });
    expect(shown().includes(TERMINAL.lostAtQuit)).toBe(!lives);
  });

  it('starts none on the other machine while this Mac can’t say whether the last still runs, and looks again when asked to', async () => {
    set(directory('/r'));
    const tab = await running();
    toStudio();
    lists = false;
    await again(tab);
    await waitFor(() => expect(shown()).toContain(TERMINAL.unreachedWhy));
    expect(ptys).toHaveLength(1);
    lists = true;
    act(() => screen.getByRole('button', { name: 'Try again' }).click());
    await waitFor(() => expect(infoOf(tab)).toMatchObject({ status: 'running', machine: TEST_MACHINE, cwd: '/r' }));
    expect(ptys).toHaveLength(1);
  });

  it('a pinned one is found on this Mac, whatever it is shown beside', async () => {
    set(directory('/r'));
    const tab = await running();
    act(() => togglePinned(tab));
    act(() => useSessions.setState({ records: new Map([[S, record(S, { directory: '/there' })]]) }));
    await again(tab, { pinned: true, beside: S });
    await waitFor(() => expect(infoOf(tab)).toMatchObject({ status: 'running', machine: TEST_MACHINE, cwd: '/r' }));
    expect(ptys).toHaveLength(1);
  });

  it('is the session’s on another machine though the chat was sent while its shell was looked for', async () => {
    set(directory('/r'));
    const tab = await running();
    toStudio();
    lists = false;
    await again(tab);
    await waitFor(() => expect(shown()).toContain(TERMINAL.unreachedWhy));
    act(() => {
      useSessions.setState({ records: new Map([[S, record(S, { directory: '/there' })]]) });
      useLayout.getState().handOver(A, S);
      void handOver(A, S);
      dropTarget(A);
    });
    lists = true;
    act(() => screen.getByRole('button', { name: 'Try again' }).click());
    await waitFor(() => expect(infoOf(tab)).toMatchObject({ status: 'running', machine: TEST_MACHINE, appSessionId: S }));
    expect(useLayout.getState().panelParams[tab]).toMatchObject({ there: { machine: TEST_MACHINE, session: S } });
    expect(ptys).toHaveLength(1);
  });

  it('is no longer the chat’s to end once its tab is another’s, and isn’t vouched for before it is found', async () => {
    const untold = tellPlaceWork();
    set(directory('/r'));
    const tab = await running();
    const ref = { id: tab, toolId: 'terminal', pinned: false };
    act(() => useLayout.setState({ panelBySession: new Map([[S, { tabs: [ref], activeTabId: tab }]]) } as never)); // pinned, and unpinned beside S
    expect([...workTabs(A)]).toEqual([]);
    await endAll(A);
    expect(infoOf(tab)?.status).toBe('running');
    lists = false;
    await again(tab, { shown: false });
    expect([...workTabs(A)]).toEqual([]); // so the discard asks the tab itself
    untold();
  });

  it('ends with its chat though its tab wasn’t shown since the page was loaded', async () => {
    set(directory('/r'));
    const tab = await running();
    await again(tab, { shown: false });
    expect(infoOf(tab)?.status).toBe('running');
    await endAll(A);
    await waitFor(() => expect(ptys).toEqual([]));
  });
});
