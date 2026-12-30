// A Terminal tab of a chat set to a folder on another machine before it starts (RW9 F5), over the page's real registry: its
// shell starts in the folder there and nowhere else, is found again by the chat's word, ends with the chat, and goes to the
// session as it runs. Nothing of it is asked of this Mac.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { FOLDER_TERMINALS_CAPABILITY, FOLDERS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import { addressOf, bareOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { REMOTE_INPUT_MAX } from '@shared/machine/keys-away';
import { record } from '../../../../../test/support/builders';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { ensureShownInstances, instanceOf, panelHost, registerPanelTool, togglePinned } from '../../panel/host';
import { forgetBecame } from '../../sessions/became';
import { dropTarget, resetSpawnTargets, useRemoteSpawn, type SpawnTarget } from '../../sessions/spawn-target';
import { useLayout } from '../../stores/layout';
import { useMachines } from '../../stores/machines';
import { useSessions } from '../../stores/sessions';
import type { RendererOptions } from '../../terminal/renderer';
import { FakeRenderer } from '../../terminal/renderer.fake';
import { connectOwedEnds } from '../../terminal/owed-ends';
import { terminals } from '../../terminal/registry';
import { BEFORE_TERMINAL, endAll, handOver, hasTerminalsThere, runningIn, tabsThere, tellPlaceWork } from '../../terminal/before-chat';
import { holdsWork, runningThere, workTabs } from '../../sessions/place-work';
import { deferred, fail, installFakeMain, ok } from '../../test-support/code';
import { leaveRl2, STUDIO } from '../../test-support/code-disk';
import { A, resetPanelStores, TestHost } from '../../test-support/panel';
import { TERMINAL } from './copy';
import { reachesFoot } from './KeysAway';
import { terminalTool, type TerminalTabState } from './index';

vi.mock('../../terminal/renderer', async (original) => ({ ...(await original<object>()), createRenderer: async (_kind: string, opts: RendererOptions) => new FakeRenderer(opts) }));
vi.mock('../../terminal/theme', () => ({ readDocumentTheme: () => ({ ansi: [] }), readDocumentFont: () => ({ family: 'mono', size: 12 }) }));

const TARGET: SpawnTarget = { machine: OTHER_MACHINE, name: 'studio', checkout: '/r', key: null, label: 'r', folder: { path: '/r', id: 'id-one', binding: 'f1.one' } };
const CHAT = bareOf(A) as string;
const S = addressOf(OTHER_MACHINE, 'session-new' as AppSessionId);

/** studio, which runs what it is asked to in the folder that stands at /r (`now`). */
function studio() {
  type Pty = { ptyId: string; label: string; chat: string; appSessionId: string | null; pid: number; cwd: string; alive: boolean; process: string; idle: boolean };
  const said = {
    write: (): ReturnType<typeof ok> | Promise<ReturnType<typeof ok>> => ok(),
    now: 'one', away: false, held: null as Promise<void> | null /* a start’s answer waits on it */, unheard: 0 /* answers of it that are lost, done as they were */, attaches: true, ptys: [] as Pty[], asked: [] as string[],
    answer(name: string, input: Record<string, unknown>) {
      said.asked.push(name);
      if (name === 'pty.write') return said.write();
      if (name === 'pty.hostState') return ok({ state: said.away ? 'starting' : 'ready', pid: null, restarts: 0, revision: said.asked.length });
      if (said.away) return { ok: false as const, error: { code: 'timeout', message: 'studio didn’t say in time' } };
      if (name === 'folder.open') return ok({ status: 'open', binding: input.path === '~' ? 'f1.home' : `f1.${said.now}`, id: 'id', path: input.path === '~' ? '/Users/alice' : '/r', name: 'r', repository: null, tools: input.path !== '~' });
      if (name === 'pty.spawnIn') {
        if (input.binding !== 'f1.home' && input.binding !== `f1.${said.now}`) return ok({ status: 'refused', reason: 'replaced' });
        if (said.ptys.some((pty) => pty.alive && pty.label === input.label)) return fail('already has a live pty');
        const pty = { ptyId: `pty-${said.ptys.length + 1}`, label: String(input.label), chat: String(input.chat), appSessionId: null, pid: 900 + said.ptys.length, cwd: input.binding === 'f1.home' ? '/Users/alice' : '/r', alive: true, process: 'zsh', idle: true };
        said.ptys.push(pty);
        if (said.held !== null) return said.held.then(() => ok({ status: 'started', ptyId: pty.ptyId, pid: pty.pid, cwd: pty.cwd }));
        if (said.unheard > 0) {
          said.unheard--;
          return { ok: false as const, error: { code: 'timeout', message: 'studio didn’t say in time' } };
        }
        return ok({ status: 'started', ptyId: pty.ptyId, pid: pty.pid, cwd: pty.cwd });
      }
      const whole = ({ ptyId, label, appSessionId, chat, pid, cwd, alive, process, idle }: Pty) => ({ ptyId, label, appSessionId, chat, pid, cwd, alive, process, idle, shell: '/bin/zsh', cols: 80, rows: 24, spawnedAt: '', paused: false, exit: null, offset: 2 });
      if (name === 'pty.listBefore') return ok({ ptys: said.ptys.filter((pty) => pty.chat === input.chat).map(whole) });
      if (name === 'pty.listFor') return ok({ ptys: said.ptys.filter((pty) => pty.appSessionId === input.appSessionId).map(whole).map(({ chat: _chat, process: _process, idle: _idle, ...info }) => (void [_chat, _process, _idle], info)) });
      if (name === 'pty.attach' && !said.attaches) return fail('the link went');
      if (name === 'pty.endBefore') {
        for (const pty of said.ptys) if (pty.chat === input.chat && pty.appSessionId === null && !(input.keep as string[]).includes(pty.label)) pty.alive = false;
        return ok();
      }
      if (name === 'pty.attach') { // as main's adapter gives it: the chat's word where a session's id goes
        const { chat, process: _process, idle: _idle, ...info } = said.ptys.map(whole).find((pty) => pty.ptyId === input.ptyId)!;
        void [_process, _idle];
        return ok({ info: { ...info, appSessionId: info.appSessionId ?? chat }, checkpoint: null, replay: new TextEncoder().encode('$ '), replayFrom: 0, nextOffset: 2 });
      }
      if (name === 'pty.handOver') {
        const mine = said.ptys.filter((pty) => pty.chat === input.chat);
        for (const pty of mine) pty.appSessionId = String(input.appSessionId);
        return ok({ ptys: mine.map((pty) => pty.ptyId) });
      }
      if (name === 'pty.kill') {
        for (const pty of said.ptys) if (pty.ptyId === input.ptyId) pty.alive = false;
        return ok();
      }
      return ok(); // the input, the size, the acks and the checkpoints of a terminal there
    },
  };
  return said;
}

const THIRD = 'ThirdMachineRef0000000' as MachineRef;
const NEXT = addressOf(THIRD, 'next' as AppSessionId);
const spawns: unknown[] = [];
let there: ReturnType<typeof studio>;
let off: () => void;
let main: ReturnType<typeof installFakeMain> | undefined; // the first: the page's one registry listens to it from then on
const roster = (state: 'up' | 'down' = 'up', capabilities: string[] = [FOLDERS_CAPABILITY, FOLDER_TERMINALS_CAPABILITY]) => act(() => useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { capabilities, state: state === 'up' ? 'up' : 'connecting' } as never)]));
const choose = (target: SpawnTarget | null) => act(() => useRemoteSpawn.getState().choose(A, target));

beforeEach(() => {
  resetPanelStores();
  resetSpawnTargets();
  forgetBecame();
  localStorage.clear();
  useSessions.setState({ records: new Map() }); // the chat has not started
  there = studio();
  spawns.length = 0;
  onThisMac.length = 0;
  const fake = installFakeMain((name, input, target) => {
    const machine = (typeof target === 'string' ? target : (target as { machine?: MachineRef } | undefined)?.machine) ?? TEST_MACHINE;
    if (machine === THIRD && name === 'pty.spawn') {
      spawns.push(input);
      return ok({ ptyId: 'next-pty', pid: 1111 });
    }
    if (name.startsWith('pty.') && machine === TEST_MACHINE) onThisMac.push(name);
    if (name.startsWith('pty.') || name.startsWith('folder.')) return machine === OTHER_MACHINE ? there.answer(name, input ?? {}) : name === 'pty.hostState' ? ok({ state: 'ready', pid: 1, restarts: 0, revision: 1 }) : fail(`${name} asked of this Mac`);
    return ok();
  });
  main ??= fake;
  roster();
  off = registerPanelTool(terminalTool);
});
afterEach(() => {
  (terminals as unknown as { listings: Map<string, unknown> }).listings.clear(); // the page's one registry: what it was told of that machine is another test's
  cleanup();
  for (const { id } of terminals.list()) terminals.release(id);
  off();
  resetSpawnTargets();
  leaveRl2();
});

const newTab = () => {
  render(<TestHost />);
  let id = '';
  act(() => void (id = panelHost.addTool('terminal', { appSessionId: A })));
  return id;
};
const infoOf = (tab: string) => terminals.list().find((info) => info.label === tab);
const shown = () => document.querySelector('[data-tool="terminal"]')?.textContent ?? '';
const asked = (name: string) => there.asked.filter((n) => n === name).length;
const onThisMac: string[] = [];
const here = () => onThisMac.filter((name) => name !== 'pty.hostState');

describe('a Terminal tab of a chat set to another machine before it starts', () => {
  it('starts its shell in the folder there, and keeps where it runs for the next run of the app', async () => {
    choose(TARGET);
    const tab = newTab();
    await waitFor(() => expect(infoOf(tab)).toMatchObject({ status: 'running', machine: OTHER_MACHINE, chat: CHAT, cwd: '/r' }));
    expect(there.ptys).toMatchObject([{ label: tab, chat: CHAT }]);
    expect(useLayout.getState().panelParams[tab]).toEqual({ cwd: '/r', there: { machine: OTHER_MACHINE, chat: CHAT } });
    expect(here()).toEqual([]);
  });

  it('starts in the home of that machine where the chat is to start there', async () => {
    choose({ machine: OTHER_MACHINE, name: 'studio', checkout: HOME_CHECKOUT, key: null });
    const tab = newTab();
    await waitFor(() => expect(infoOf(tab)).toMatchObject({ status: 'running', cwd: '/Users/alice' }));
    expect(useLayout.getState().panelParams[tab]).toMatchObject({ cwd: '/Users/alice', there: { machine: OTHER_MACHINE } });
  });

  it('says what is missing, and starts by itself once it is there', async () => {
    choose({ machine: OTHER_MACHINE, name: 'studio', checkout: null, key: null });
    const tab = newTab();
    expect(shown()).toContain(BEFORE_TERMINAL.choose('studio'));
    expect(asked('pty.spawnIn')).toBe(0);
    choose(TARGET);
    await waitFor(() => expect(infoOf(tab)?.status).toBe('running'));
  });

  it('asks an older machine for none, and says so', async () => {
    roster('up', [FOLDERS_CAPABILITY]);
    choose(TARGET);
    newTab();
    expect(shown()).toContain(BEFORE_TERMINAL.older('studio'));
    expect(there.asked).toEqual([]);
    expect(here()).toEqual([]);
  });

  it('starts nothing in another folder that took its place; the person’s word for that one starts it', async () => {
    there.now = 'two';
    choose(TARGET);
    const tab = newTab();
    await screen.findByText('Another folder is here now');
    expect(there.ptys).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Open this one' }));
    await waitFor(() => expect(infoOf(tab)?.status).toBe('running'));
    expect(there.ptys).toHaveLength(1);
  });

  it('keeps a shell where it runs when the chat is set elsewhere, and says so', async () => {
    choose(TARGET);
    const tab = newTab();
    await waitFor(() => expect(infoOf(tab)?.status).toBe('running'));
    choose({ ...TARGET, checkout: '/other', folder: { path: '/other', id: 'id-other', binding: 'f1.other' } });
    await screen.findByRole('status', { name: 'folder notice' });
    expect(screen.getByRole('status', { name: 'folder notice' }).textContent).toBe(`This terminal is in /r; the chat is now set to /other.${TERMINAL.newHere}`);
    choose(null); // and this Mac: it is no terminal of this Mac's by that
    expect(infoOf(tab)).toMatchObject({ status: 'running', machine: OTHER_MACHINE });
  });
});

describe('the same tab in an app started anew', () => {
  const restored = (tab: string, params: unknown) => {
    const ref = { id: tab, toolId: 'terminal', pinned: false };
    useLayout.setState({ panelBySession: new Map([[A, { tabs: [ref], activeTabId: tab }]]), panelParams: { [tab]: params } } as never);
    render(<TestHost />);
    act(() => ensureShownInstances([ref], A));
    return instanceOf(tab)!.state as TerminalTabState;
  };
  const PARAMS = { cwd: '/r', there: { machine: OTHER_MACHINE, chat: CHAT } };
  const runs = (tab: string) => there.answer('pty.spawnIn', { binding: 'f1.one', chat: CHAT, label: tab });

  it('finds its shell, wherever the chat is set to by now', async () => {
    runs('terminal:kept');
    choose({ ...TARGET, checkout: '/other', folder: { path: '/other', id: 'id-other', binding: 'f1.other' } });
    restored('terminal:kept', PARAMS);
    await waitFor(() => expect(infoOf('terminal:kept')).toMatchObject({ status: 'running', ptyId: addressOf(OTHER_MACHINE, there.ptys[0]!.ptyId) }));
    expect(there.ptys).toHaveLength(1);
  });

  it('starts no second one while its machine can’t be asked, says so, and finds it when the machine is back', async () => {
    runs('terminal:kept');
    there.away = true;
    roster('down');
    choose(TARGET);
    const state = restored('terminal:kept', PARAMS);
    await screen.findByText(TERMINAL.unreached('studio'));
    expect(state.terminalId).toBeNull();
    there.away = false;
    roster('up');
    await waitFor(() => expect(infoOf('terminal:kept')).toMatchObject({ status: 'running', ptyId: addressOf(OTHER_MACHINE, there.ptys[0]!.ptyId) }));
    expect(there.ptys).toHaveLength(1);
  });

  it('closed while its machine can’t say whether it runs, it asks first, and ends it once the machine is back', async () => {
    runs('terminal:kept');
    there.away = true;
    roster('down');
    choose(TARGET);
    const off = connectOwedEnds();
    const state = restored('terminal:kept', PARAMS);
    await screen.findByText(TERMINAL.unreached('studio'));
    expect(await terminalTool.beforeClose!(state)).toBe(false);
    expect(state.ui.getState().confirmClose).toBe(true);
    state.ui.setState({ confirmed: true });
    expect(await terminalTool.beforeClose!(state)).toBe(true);
    act(() => terminalTool.dispose!(state));
    there.away = false;
    roster('up');
    await waitFor(() => expect(there.ptys[0]!.alive).toBe(false));
    off();
  });

  it('closed, and opened again before its machine could end the shell: the old one ends, and only that one', async () => {
    runs('terminal:kept');
    choose(TARGET);
    const off = connectOwedEnds();
    const state = restored('terminal:kept', PARAMS);
    await waitFor(() => expect(infoOf('terminal:kept')?.status).toBe('running'));
    there.away = true;
    roster('down');
    state.ui.setState({ confirmed: true });
    expect(await terminalTool.beforeClose!(state)).toBe(true);
    act(() => terminalTool.dispose!(state));
    there.away = false; // its machine answers again, and the roster hasn't said so yet
    const again = terminalTool.createState({ appSessionId: A, session: null, instanceId: 'terminal:kept', params: PARAMS, restored: true } as never);
    await waitFor(() => expect(again.terminalId).not.toBeNull());
    expect(there.ptys.map(({ alive }) => alive)).toEqual([false]); // before another is asked for
    runs('terminal:kept');
    roster('up');
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    expect(there.ptys.map(({ alive }) => alive)).toEqual([false, true]);
    off();
  });

  it('closed while its shell is starting: the end is owed from then on, and done by the answer or in the next run', async () => {
    let answer!: () => void;
    there.held = new Promise((resolve) => (answer = resolve));
    choose(TARGET);
    const tab = newTab();
    await waitFor(() => expect(asked('pty.spawnIn')).toBe(1));
    const state = instanceOf(tab)!.state as TerminalTabState;
    expect(await terminalTool.beforeClose!(state)).toBe(true);
    expect(localStorage.getItem('maws.terminals.owed-ends')).toContain(tab);
    expect(there.ptys[0]!.alive).toBe(true);
    answer();
    await waitFor(() => expect(there.ptys[0]!.alive).toBe(false));
    await waitFor(() => expect(localStorage.getItem('maws.terminals.owed-ends')).toBeNull());
  });

  it('a list that arrives after Send gives the adopted shell its new session, including on disk', async () => {
    const tab = 'terminal:late';
    runs(tab);
    choose(TARGET);
    const listed = deferred<void>();
    const answer = there.answer;
    there.answer = (name, input) => name === 'pty.listBefore' ? listed.promise.then(() => answer(name, input)) : answer(name, input);
    restored(tab, PARAMS);
    await act(async () => {
      useSessions.setState({ records: new Map([[NEXT, record(NEXT, { directory: '/new' })]]) });
      useLayout.getState().handOver(A, NEXT);
      await handOver(A, NEXT);
      dropTarget(A);
    });
    listed.resolve();
    await waitFor(() => expect(infoOf(tab)?.status).toBe('running'));
    expect(infoOf(tab)).toMatchObject({ appSessionId: NEXT, machine: OTHER_MACHINE });
    expect(useLayout.getState().panelParams[tab]).toMatchObject({ there: { session: NEXT, machine: OTHER_MACHINE } });
  });

  it('a missing shell is replaced in the session’s working folder on its machine, naming the old one in the notice', async () => {
    useSessions.setState({ records: new Map([[NEXT, record(NEXT, { directory: '/main', worktree: { path: '/new', branch: 'topic' } })]]) });
    const tab = 'terminal:lost';
    restored(tab, { ...PARAMS, there: { ...PARAMS.there, session: NEXT } });
    await waitFor(() => expect(infoOf(tab)?.status).toBe('running'));
    expect(spawns).toMatchObject([{ appSessionId: 'next', cwd: '/new' }]);
    expect(shown()).toContain(TERMINAL.lostOnMachine('studio'));
  });

  it('says that the shell ended while the app was away, and starts another in the folder', async () => {
    choose(TARGET);
    restored('terminal:kept', PARAMS);
    await screen.findByText(TERMINAL.lostOnMachine('studio'));
    await waitFor(() => expect(infoOf('terminal:kept')?.status).toBe('running'));
  });
});

describe('the chat’s end and its start', () => {
  const running = async () => {
    choose(TARGET);
    const tab = newTab();
    await waitFor(() => expect(infoOf(tab)?.status).toBe('running'));
    return tab;
  };

  const sentElsewhere = async (directory: string) => {
    const tab = await running();
    act(() => {
      useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE), STUDIO(THIRD, { name: 'laptop' })]);
      useSessions.setState({ records: new Map([[NEXT, record(NEXT, { directory })]]) });
      useLayout.getState().handOver(A, NEXT);
      void handOver(A, NEXT);
      dropTarget(A);
    });
    expect(infoOf(tab)).toMatchObject({ appSessionId: NEXT, machine: OTHER_MACHINE, status: 'running' });
    return tab;
  };

  it('names the running machine after Send even when both machines have the same path', async () => {
    await sentElsewhere('/r');
    expect(shown()).toContain('on studio');
    expect(shown()).toContain('on laptop');
    expect(screen.getByRole('button', { name: TERMINAL.newHere })).toBeTruthy();
  });

  it('starts the next shell in the session’s folder, not the previous machine’s', async () => {
    const tab = await sentElsewhere('/new');
    act(() => main!.emit('pty.exit', { ptyId: there.ptys[0]!.ptyId as never, exitCode: 0, signal: null }, OTHER_MACHINE));
    expect(infoOf(tab)?.status).toBe('exited');
    await act(async () => terminals.respawn(infoOf(tab)!.id));
    expect(spawns).toMatchObject([{ appSessionId: 'next', cwd: '/new' }]);
    expect(infoOf(tab)).toMatchObject({ machine: THIRD, cwd: '/new' });
    expect(useLayout.getState().panelParams[tab]).toEqual({ cwd: '/new' });
  });

  it('tells what still runs, or that the machine can’t say, and ends it', async () => {
    expect(await runningIn(A)).toEqual({ running: [], unreached: [] });
    const untold = tellPlaceWork();
    expect([holdsWork(A), [...workTabs(A)]]).toEqual([false, []]);
    const tab = await running();
    expect([holdsWork(A), [...workTabs(A)]]).toEqual([true, [tab]]);
    expect(await runningIn(A)).toEqual({ running: [], unreached: [] }); // a shell with nothing in it is nothing to lose
    Object.assign(there.ptys[0]!, { process: 'node', idle: false });
    expect(await runningThere(A)).toEqual({ running: [{ program: 'node', machine: 'studio' }], unreached: [] });
    untold();
    there.away = true;
    expect(await runningIn(A)).toEqual({ running: [], unreached: ['studio'] });
    roster('down');
    const off = connectOwedEnds();
    expect(await endAll(A)).toEqual({ unreached: ['studio'] });
    there.away = false;
    roster('up'); // and then it ends them, with no tab left to ask it
    await waitFor(() => expect(there.ptys[0]!.alive).toBe(false));
    off();
    roster('down');
    const again = connectOwedEnds();
    roster('up');
    expect(asked('pty.endBefore')).toBe(2); // owed once
    again();
  });

  it('leaves a pinned one running when the chat goes, asks nothing about it, and gives it to no session it is shown beside', async () => {
    const tab = await running();
    act(() => togglePinned(tab));
    Object.assign(there.ptys[0]!, { process: 'node', idle: false });
    expect([hasTerminalsThere(A), tabsThere(A)]).toEqual([false, []]);
    await endAll(A, [OTHER_MACHINE]);
    expect(there.ptys[0]!.alive).toBe(true);
    const params = useLayout.getState().panelParams[tab];
    terminals.release(infoOf(tab)!.id);
    cleanup(); // the next run of the app, which shows it beside a session there first
    const next = 'terminal:pinned';
    there.ptys[0]!.label = next;
    const ref = { id: next, toolId: 'terminal', pinned: true };
    useLayout.setState({ panelPinned: [ref], panelBySession: new Map([[A, { tabs: [], activeTabId: next }]]), panelParams: { [next]: params } } as never);
    render(<TestHost />);
    act(() => ensureShownInstances([ref], addressOf(OTHER_MACHINE, 'another-session' as AppSessionId)));
    await waitFor(() => expect(infoOf(next)).toMatchObject({ status: 'running', chat: CHAT, appSessionId: A }));
    expect(asked('pty.handOver')).toBe(0);
    expect(there.ptys[0]).toMatchObject({ appSessionId: null, alive: true });
  });

  it('a pinned one is its session’s in the next run too, whatever it is shown beside', async () => {
    const tab = await running();
    act(() => togglePinned(tab));
    expect(await handOver(A, S)).toBe(true);
    expect(useLayout.getState().panelParams[tab]).toMatchObject({ there: { machine: OTHER_MACHINE, chat: CHAT, session: S } });
    const params = useLayout.getState().panelParams[tab];
    terminals.release(infoOf(tab)!.id);
    cleanup();
    forgetBecame();
    const ref = { id: 'terminal:pinned-session', toolId: 'terminal', pinned: true };
    there.ptys[0]!.label = ref.id;
    useLayout.setState({ panelPinned: [ref], panelBySession: new Map([[A, { tabs: [], activeTabId: ref.id }]]), panelParams: { [ref.id]: params } } as never);
    render(<TestHost />);
    act(() => ensureShownInstances([ref], addressOf(TEST_MACHINE, 'another-session' as AppSessionId)));
    await waitFor(() => expect(infoOf(ref.id)).toMatchObject({ status: 'running', appSessionId: S, machine: OTHER_MACHINE }));
    expect(there.ptys).toHaveLength(1);
    expect(useLayout.getState().panelParams[ref.id]).toMatchObject({ there: { session: S } });
  });

  it('starts by itself once the folder that was replaced is back at its place and opened', async () => {
    choose(TARGET);
    await waitFor(() => expect(useRemoteSpawn.getState().chosen.get(A)?.folder?.binding).toBe('f1.one'));
    there.now = 'two';
    const tab = newTab();
    const press = await screen.findByRole('button', { name: 'Open this one' });
    expect(asked('pty.spawnIn')).toBe(1);
    there.now = 'one';
    fireEvent.click(press);
    await waitFor(() => expect(infoOf(tab)).toMatchObject({ status: 'running', cwd: '/r' }));
    expect(asked('pty.spawnIn')).toBe(2);
  });

  it('asks before it closes one that may run where the start wasn’t answered', async () => {
    there.unheard = 1;
    choose(TARGET);
    const tab = newTab();
    await waitFor(() => expect(infoOf(tab)).toMatchObject({ status: 'exited' }));
    const state = instanceOf(tab)!.state as TerminalTabState;
    expect(await terminalTool.beforeClose!(state)).toBe(false);
    expect(state.ui.getState().confirmClose).toBe(true);
    there.ptys[0]!.alive = false; // it ended by itself: nothing to ask about
    state.ui.setState({ confirmClose: false });
    expect(await terminalTool.beforeClose!(state)).toBe(true);
  });

  it('a start whose answer was lost can be tried again, however often its shell can’t be reached', async () => {
    there.unheard = 1;
    choose(TARGET);
    const tab = newTab();
    await waitFor(() => expect(infoOf(tab)).toMatchObject({ status: 'exited' }));
    there.attaches = false;
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(asked('pty.attach')).toBe(1));
    there.attaches = true;
    await waitFor(() => expect(infoOf(tab)).toMatchObject({ status: 'exited', ptyId: null }));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(infoOf(tab)).toMatchObject({ status: 'running' }));
    expect(there.ptys).toHaveLength(1);
  });

  it('gives its terminals to the session as they run, and an answer that was lost is asked for again when the tab is next opened', async () => {
    const tab = await running();
    const { id, ptyId } = infoOf(tab)!;
    there.away = true;
    useLayout.getState().handOver(A, S);
    expect(await handOver(A, S)).toBe(false);
    dropTarget(A);
    expect(infoOf(tab)).toMatchObject({ id, ptyId, appSessionId: S, machine: OTHER_MACHINE, status: 'running' });
    expect(useLayout.getState().panelParams[tab]).toMatchObject({ there: { machine: OTHER_MACHINE, chat: CHAT } });
    there.away = false;
    expect(await handOver(A, S)).toBe(true);
    expect(there.ptys[0]).toMatchObject({ appSessionId: bareOf(S), alive: true });
    expect(infoOf(tab)).toMatchObject({ id, ptyId, appSessionId: S, chat: null });
    expect(useLayout.getState().panelParams[tab]).toEqual({ cwd: '/r' });
    expect(await runningIn(A)).toEqual({ running: [], unreached: [] }); // no longer the chat's to end
    expect(asked('pty.spawnIn')).toBe(1);
    expect(here()).toEqual([]);
  });
});

describe('while its machine takes no keys', () => {
  const line = () => screen.queryByRole('status', { name: TERMINAL.keysAwayLabel })?.textContent ?? null;
  const roster = (state: 'up' | 'down', since = Date.now()) => act(() => useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { capabilities: [FOLDERS_CAPABILITY, FOLDER_TERMINALS_CAPABILITY], state, since: new Date(since).toISOString() } as never)]));

  it('says so in the words the chat has for the machine, from when main says it until it takes them again', async () => {
    choose(TARGET);
    const tab = newTab();
    await waitFor(() => expect(infoOf(tab)?.status).toBe('running'));
    const { ptyId } = infoOf(tab)!;
    const keys = (taken: boolean, letGo = false) => act(() => main!.emit('pty.keys', { ptyId: ptyId!.split('/').at(-1)! as typeof ptyId & string, taken, letGo }, OTHER_MACHINE));
    expect(line()).toBeNull();
    keys(false, true);
    expect(line()).toBe('studio doesn’t answer. Keys typed now aren’t sent. The last ones may not have arrived.');
    keys(true);
    const renderer = terminals.get(infoOf(tab)!.id)!.renderer as FakeRenderer;
    there.write = () => ok();
    await act(async () => renderer.type('y'));
    keys(false);
    roster('down');
    expect(line()).toBe('Reconnecting to studio… Keys typed now aren’t sent.');
    roster('down', Date.now() - 61_000);
    expect(line()).toBe('studio doesn’t answer. Keys typed now aren’t sent. See studio');
    keys(true);
    expect(line()).toBeNull();
  });

  it('keeps the uncertainty visible after an immediate reopen until the next accepted user input', async () => {
    choose(TARGET);
    const tab = newTab();
    await waitFor(() => expect(infoOf(tab)?.status).toBe('running'));
    const { ptyId } = infoOf(tab)!;
    const renderer = terminals.get(infoOf(tab)!.id)!.renderer as FakeRenderer;
    const first = deferred<ReturnType<typeof ok>>();
    there.write = () => first.promise;
    renderer.type('a');
    const keys = (taken: boolean, letGo: boolean) => main!.emit('pty.keys', { ptyId: ptyId!.split('/').at(-1)! as typeof ptyId & string, taken, letGo }, OTHER_MACHINE);
    act(() => { keys(false, true); keys(true, false); });
    await act(async () => first.resolve(ok()));
    expect(line()).toBe('The last keys may not have arrived.');
    there.write = () => ok();
    await act(async () => renderer.type('x', false));
    expect(line()).toBe('The last keys may not have arrived.');
    await act(async () => renderer.type('y'));
    expect(line()).toBeNull();
  });

  it('shows the size or the backed-up machine until the next accepted input, ignoring an earlier answer', async () => {
    choose(TARGET);
    const tab = newTab();
    await waitFor(() => expect(infoOf(tab)?.status).toBe('running'));
    const renderer = terminals.get(infoOf(tab)!.id)!.renderer as FakeRenderer;
    const first = deferred<ReturnType<typeof ok>>();
    there.write = () => first.promise;
    renderer.type('a');
    there.write = () => fail('too big', 'host_unavailable', { keys: 'too-large' });
    await act(async () => renderer.paste('é'.repeat(REMOTE_INPUT_MAX / 2 + 1)));
    expect(line()).toContain(`less than ${REMOTE_INPUT_MAX / 2 ** 20} MiB`);
    await act(async () => first.resolve(ok()));
    expect(line()).toContain('Paste not sent');
    there.write = () => fail('full', 'host_unavailable', { keys: 'full' });
    await act(async () => renderer.type('b'));
    expect(line()).toMatch(/Input not sent.*studio.*catch up/);
    there.write = () => ok();
    await act(async () => renderer.type('\x1b[0n', false)); // a reply to a program's query, not the next keystroke
    expect(line()).toContain('Input not sent');
    await act(async () => renderer.paste('x'.repeat(REMOTE_INPUT_MAX + 1)));
    expect(line()).toContain('Paste not sent');
    expect(asked('pty.write')).toBe(4); // refused before IPC
    await act(async () => renderer.type('c'));
    expect(line()).toBeNull();
    expect(asked('pty.write')).toBe(5); // no replay
  });

  it('moves the screen up only where it is written down to the line', () => {
    const screenOf = (written: number, scrolled = 0) => ({ rows: 10, cols: 80, cursorX: 0, cursorY: 0, lineCount: () => 10 + scrolled, line: (row: number) => (row < written ? 'text' : '   ') }) as never;
    expect(reachesFoot(screenOf(3), 20, 200)).toBe(false);
    expect(reachesFoot(screenOf(9), 20, 200)).toBe(false);
    expect(reachesFoot(screenOf(10), 20, 200)).toBe(true);
    expect(reachesFoot(screenOf(1, 5), 20, 200)).toBe(true);
  });
});
