// The Terminal tool against a mocked registry (C9 M4 unit pins): the state factory, the close veto, and the
// view's mount, worktree warning, lifecycle bars and context menu.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { HostState, PtyInfo } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { useMachines } from '../../stores/machines';
import { ensureShownInstances, instanceOf, registerPanelTool } from '../../panel/host';
import type { PanelToolContext } from '../../panel/tool';
import { useLayout } from '../../stores/layout';
import { useSessions } from '../../stores/sessions';
import { A as SHELL_A, ref, resetPanelStores } from '../../test-support/panel';
import { Shell } from '../../app/Shell';
import { registerSlot, resetSlots } from '../../app/slots';
import { queryClient } from '../../ipc/query';
import { PanelHost } from '../../panel/PanelHost';
import type { TerminalInfo } from '../../terminal/registry';
import { TERMINAL } from './copy';
import type { TerminalTabState } from './index';

const registry = vi.hoisted(() => {
  type Listener = (infos: TerminalInfo[], host: HostState | null) => void;
  const listeners = new Set<Listener>();
  let infos: TerminalInfo[] = [];
  let host: HostState | null = { state: 'ready', pid: 1, restarts: 0, revision: 1 };
  let others = new Map<string, HostState>(); // P5 O7 M3: other machines' pty host states, by machine
  const renderer = { getSelection: vi.fn(() => 'picked'), hasSelection: vi.fn(() => true), selectAll: vi.fn(), paste: vi.fn() };
  const publish = () => listeners.forEach((cb) => cb(infos, host));
  let next = 0;
  return {
    renderer,
    reset() {
      infos = [];
      host = { state: 'ready', pid: 1, restarts: 0, revision: 1 };
      others = new Map();
      next = 0;
    },
    remove(id: string) {
      infos = infos.filter((info) => info.id !== id);
      publish();
    },
    patch(id: string, patch: Partial<TerminalInfo>) {
      infos = infos.map((info) => (info.id === id ? { ...info, ...patch } : info));
      publish();
    },
    setHost(state: HostState) {
      host = state;
      publish();
    },
    setMachineHost(machine: string, state: HostState) {
      others = new Map(others).set(machine, state);
      publish();
    },
    terminals: {
      list: () => infos,
      host: () => host,
      // the local machine is the page's (`window.maws` carries TEST_MACHINE in every happy-dom suite)
      hosts: () => new Map([...(host ? [['TestMachineRef00000000', host] as const] : []), ...others]),
      subscribe(cb: Listener) {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
      open: vi.fn((init: { appSessionId: string; label: string; cwd: string; command?: string; holder?: { machine: string; chat: string | null } }) => {
        const id = `t${++next}`;
        infos = [
          ...infos,
          {
            id,
            appSessionId: init.appSessionId,
            machine: init.holder?.machine ?? (init.appSessionId.includes('/') ? init.appSessionId.split('/')[0] : 'TestMachineRef00000000'),
            chat: init.holder?.chat ?? null,
            label: init.label,
            cwd: init.cwd,
            ptyId: null,
            pid: null,
            status: 'running',
            exit: null,
            title: null,
            acceleration: 'webgl',
            keysAway: null,
            inputRefusal: null,
            visible: false,
            reconnect: null,
            error: null,
          } as unknown as TerminalInfo,
        ];
        publish();
        return id;
      }),
      get: vi.fn((id: string) => {
        const info = infos.find((i) => i.id === id);
        return info ? { info, renderer, container: document.createElement('div') } : undefined;
      }),
      mount: vi.fn(),
      unmount: vi.fn(),
      clear: vi.fn(),
      focus: vi.fn(),
      foreground: vi.fn(async () => ({ process: 'zsh', busy: false })),
      idle: vi.fn(async () => true),
      close: vi.fn(async (id: string): Promise<void> => void id),
      respawn: vi.fn(async () => {}),
      keepWith: vi.fn(),
      mayRun: vi.fn(async () => false),
      release: vi.fn((id: string) => {
        infos = infos.filter((info) => info.id !== id);
        publish();
      }),
      adopt: vi.fn(async (accept?: (info: PtyInfo) => boolean, onListed?: (adopting: { label: string; id: string; attached: Promise<string | null> }[], listed: boolean) => void, holder?: { appSessionId: string; machine: string; chat: string | null }): Promise<string[]> => {
        void accept;
        void holder;
        onListed?.([], true);
        return [];
      }),
    },
  };
});

vi.mock('../../terminal/registry', () => ({ terminals: registry.terminals }));
// UX wave U6b-5a (M2): the menu's fifth item hands the terminal to the attach (./attach.test.ts holds what it does)
vi.mock('./attach', () => ({ attachText: vi.fn(async () => {}) }));

const { ADOPTION_TIMEOUT_MS, adoptTerminals, lookAgain, REMOTE_ATTACH_TIMEOUT_MS, REMOTE_LIST_TIMEOUT_MS, resetTerminalAdoption, terminalTool, TERMINAL_TOOL_ID } = await import('./index');
const { REMOTE_ACT_PENDING_MS } = await import('@shared/machine/remote-pending');
const { attachText } = await import('./attach');

const A = 'A' as AppSessionId;
const B = 'B' as AppSessionId;

function session(appId: AppSessionId, directory: string, worktree: string | null = null): SessionRecord {
  return { appId, directory, worktree: worktree ? { path: worktree, branch: 'harness' } : null } as SessionRecord;
}
const SESSION_A = session(A, '/tmp/maws-harness/a');
const SESSION_B = session(B, '/repo', '/tmp/maws-harness/b');

function context(overrides: Partial<PanelToolContext> = {}): PanelToolContext {
  return {
    appSessionId: A,
    session: SESSION_A,
    status: null,
    pinned: false,
    visible: true,
    focusRequest: 0,
    setTitle: vi.fn(),
    close: vi.fn(),
    openTool: vi.fn(() => 'terminal:new'),
    editorHost: { surface: 'panel', tabId: 'terminal:1' },
    ...overrides,
  };
}

function newState(init: { session?: SessionRecord | null; params?: { cwd?: string; command?: string }; instanceId?: string } = {}) {
  return terminalTool.createState({ appSessionId: A, session: init.session === undefined ? SESSION_A : init.session, instanceId: init.instanceId ?? 'terminal:1', params: init.params ?? {} });
}

// A tab restored from layout.json: X5 gives it what was stored for it and marks it restored.
function restoredState(instanceId: string, stored?: unknown) {
  return terminalTool.createState({ appSessionId: A, session: SESSION_A, instanceId, params: stored as never, restored: true });
}

const View = terminalTool.render;
const pending = () => document.querySelector('[data-terminal-pending]'); // what fills a tab that has no terminal

beforeEach(() => {
  registry.reset();
  vi.clearAllMocks();
  // clearAllMocks keeps implementations a test replaced; every test starts from an idle shell and a close that works
  registry.terminals.foreground.mockImplementation(async () => ({ process: 'zsh', busy: false }));
  registry.terminals.idle.mockImplementation(async () => true);
  // a close that works disposes the handle, as the registry's does
  registry.terminals.close.mockImplementation(async (id: string) => registry.remove(id));
});
afterEach(() => cleanup());

describe('terminal tool state', () => {
  it('opens a terminal labelled with the tab id in params.cwd, else the session worktree, else its directory', () => {
    newState({ params: { cwd: '/elsewhere', command: 'claude --bg attach 1' } });
    newState({ session: SESSION_B, instanceId: 'terminal:2' });
    newState({ instanceId: 'terminal:3' });
    expect(registry.terminals.open.mock.calls.map(([init]) => init)).toEqual([
      { appSessionId: A, label: 'terminal:1', cwd: '/elsewhere', command: 'claude --bg attach 1' },
      { appSessionId: A, label: 'terminal:2', cwd: '/tmp/maws-harness/b' },
      { appSessionId: A, label: 'terminal:3', cwd: '/tmp/maws-harness/a' },
    ]);
  });
});

describe('the folder a terminal starts again in', () => {
  const stored = (id: string) => useLayout.getState().panelParams[id];

  it('is the one its shell was started in, asked for or the session’s, and its command is not run again', () => {
    newState({ session: SESSION_B, instanceId: 'terminal:2' });
    expect(stored('terminal:2')).toEqual({ cwd: '/tmp/maws-harness/b' });
    newState({ params: { cwd: '/elsewhere', command: 'claude --bg attach 1' } });
    expect(stored('terminal:1')).toEqual({ cwd: '/elsewhere' });
    registry.reset(); // both shells are gone, as after an archive or a restart
    registry.terminals.open.mockClear();
    restoredState('terminal:1', stored('terminal:1'));
    expect(registry.terminals.open.mock.calls).toEqual([[{ appSessionId: A, label: 'terminal:1', cwd: '/elsewhere' }]]);
  });
});

describe('terminal tool close', () => {
  it('vetoes and asks when the registry reports a command running, killing nothing', async () => {
    const state = newState();
    registry.terminals.foreground.mockResolvedValueOnce({ process: 'sleep', busy: true });
    await expect(terminalTool.beforeClose(state)).resolves.toBe(false);
    expect(state.ui.getState()).toMatchObject({ confirmClose: true, process: 'sleep' });
    expect(registry.terminals.close).not.toHaveBeenCalled();
  });

  it('fails closed and asks when the host cannot say what runs', async () => {
    const state = newState();
    registry.terminals.foreground.mockRejectedValueOnce(new Error('pty.foreground failed: host_unavailable'));
    await expect(terminalTool.beforeClose(state)).resolves.toBe(false);
    expect(state.ui.getState()).toMatchObject({ confirmClose: true, process: null });
  });

  it('does not ask for a terminal that no longer runs, nor after the owner confirmed, and closes both', async () => {
    const exited = newState();
    registry.patch(exited.terminalId!, { status: 'exited' });
    await expect(terminalTool.beforeClose(exited)).resolves.toBe(true);
    const confirmed = newState({ instanceId: 'terminal:2' });
    confirmed.ui.setState({ confirmed: true });
    await expect(terminalTool.beforeClose(confirmed)).resolves.toBe(true);
    expect(registry.terminals.foreground).not.toHaveBeenCalled();
    expect(registry.terminals.close.mock.calls).toEqual([[exited.terminalId], [confirmed.terminalId]]);
  });

  it('keeps the tab with the reason when the kill fails, and lets it go when a retry succeeds', async () => {
    const state = newState();
    registry.terminals.close.mockRejectedValueOnce(new Error('pty.kill failed: EPERM'));
    await expect(terminalTool.beforeClose(state)).resolves.toBe(false);
    expect(state.ui.getState().closeError).toBe('pty.kill failed: EPERM');
    await expect(terminalTool.beforeClose(state)).resolves.toBe(true);
    expect(state.ui.getState().closeError).toBeNull();
    expect(registry.terminals.close).toHaveBeenCalledTimes(2);
  });

  it('ends a still-running terminal on dispose (a host removing a session’s tabs asks nobody), once', () => {
    const state = newState();
    terminalTool.dispose(state);
    terminalTool.dispose(state);
    expect(registry.terminals.close.mock.calls).toEqual([[state.terminalId]]);
  });
});

// Session tabs, 2026-12-22: the space of an archived session keeps its tabs, not its idle shells.
describe('a terminal of an archived session', () => {
  const wanted = () => true;

  it('ends its idle shell, and says so when its tab starts another', async () => {
    const state = newState();
    await expect(terminalTool.rest!(state, wanted)).resolves.toBe(true);
    expect(registry.terminals.close).toHaveBeenCalledWith(state.terminalId);
    terminalTool.dispose(state);
    const back = restoredState('terminal:1');
    expect(back.terminalId).toBe('t2');
    render(<View state={back} ctx={context()} />);
    expect(screen.getByText('Previous shell closed while the session was archived')).toBeTruthy();
  });

  it('is left running while anything runs there, a job behind an idle prompt too, while the host cannot say, and once the archive was taken back', async () => {
    const state = newState();
    registry.terminals.idle.mockResolvedValueOnce(false); // the foreground is the shell's, as the mock answers
    await expect(terminalTool.rest!(state, wanted)).resolves.toBe(false);
    registry.terminals.idle.mockRejectedValueOnce(new Error('pty.idle failed: unknown command'));
    await expect(terminalTool.rest!(state, wanted)).resolves.toBe(false);
    await expect(terminalTool.rest!(state, () => false)).resolves.toBe(false);
    expect(registry.terminals.close).not.toHaveBeenCalled();
    expect(state.ui.getState().confirmClose).toBe(false);
  });
});

// C8a's ruling (2026-09-29): a restored tab waits for the page's re-adoption, so it reattaches to its running pty; the
// wait is per tab (only a label the host listed waits for its attach) and bounded by ADOPTION_TIMEOUT_MS.
describe('re-adoption before a tab opens a shell', () => {
  beforeEach(() => resetTerminalAdoption());
  afterEach(() => {
    resetTerminalAdoption();
    vi.useRealTimers();
  });

  // What the registry's adopt does: once `list` answers, an entry under each accepted pty's label whose attach is under
  // way; `attach(label)` answers the oldest unanswered attach under that label (a failed attach answers no terminal).
  function hostAdoption() {
    const attaches = new Map<string, ((ok: boolean) => void)[]>();
    let list!: (labels: string[]) => void;
    registry.terminals.adopt.mockImplementationOnce(
      (accept = () => true, onListed) =>
        new Promise<string[]>((resolveAll) => {
          list = (labels) => {
            const adopting = labels
              .filter((label) => accept({ label, appSessionId: A } as PtyInfo))
              .map((label) => {
                const id = registry.terminals.open({ appSessionId: A, label, cwd: '/tmp/maws-harness/a' });
                const attached = new Promise<string | null>((resolve) => attaches.set(label, [...(attaches.get(label) ?? []), (ok) => resolve(ok ? id : null)]));
                return { label, id, attached };
              });
            registry.terminals.open.mockClear();
            onListed?.(adopting, true);
            void Promise.all(adopting.map(({ attached }) => attached)).then((ids) => resolveAll(ids.filter((id): id is string => id !== null)));
          };
        }),
    );
    return { list: (labels: string[]) => list(labels), attach: (label: string, ok = true) => attaches.get(label)!.shift()!(ok) };
  }

  it('opens nothing while the adoption is in flight, then takes the pty re-adopted under the tab’s label', async () => {
    const host = hostAdoption();
    const adoption = adoptTerminals();
    const state = newState({ instanceId: 'terminal:restored' });
    expect(state.terminalId).toBeNull();
    host.list(['terminal:restored']);
    await Promise.resolve();
    expect(state.terminalId).toBeNull(); // listed: it waits for the attach
    host.attach('terminal:restored');
    await expect(adoption).resolves.toEqual(['t1']);
    await vi.waitFor(() => expect(state.terminalId).toBe('t1'));
    expect(registry.terminals.open).not.toHaveBeenCalled();
  });

  it('a tab disposed while the adoption is in flight opens nothing and releases the shell re-adopted under its label', async () => {
    const host = hostAdoption();
    const adoption = adoptTerminals();
    const state = newState({ instanceId: 'terminal:gone' });
    terminalTool.dispose(state); // closed (beforeClose saw no terminal), reconciled or unregistered before adoption answered
    host.list(['terminal:gone']);
    host.attach('terminal:gone');
    await adoption;
    await vi.waitFor(() => expect(registry.terminals.close).toHaveBeenCalledWith('t1'));
    expect(registry.terminals.open).not.toHaveBeenCalled();
    expect(state.terminalId).toBeNull();
  });

  it('opens its own shell once the adoption answers without a pty for it, and after a failed adoption', async () => {
    const host = hostAdoption();
    const adoption = adoptTerminals();
    const state = newState({ instanceId: 'terminal:new' });
    host.list([]);
    await adoption;
    await vi.waitFor(() => expect(state.terminalId).toBe('t1'));
    expect(registry.terminals.open).toHaveBeenCalledOnce();

    resetTerminalAdoption();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    registry.terminals.adopt.mockRejectedValueOnce(new Error('pty host gone'));
    await adoptTerminals();
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
    expect(newState({ instanceId: 'terminal:after' }).terminalId).toBe('t2');
  });

  it('holds only the tab whose label the host listed: a tab with another label opens its shell once the list answers', async () => {
    const host = hostAdoption();
    void adoptTerminals();
    const restored = newState({ instanceId: 'terminal:restored' });
    const fresh = newState({ instanceId: 'terminal:fresh' }); // a tab opened from "+" while the adoption runs
    expect(fresh.terminalId).toBeNull(); // before the list answers, any label may be the host's
    host.list(['terminal:restored']);
    await vi.waitFor(() => expect(fresh.terminalId).toBe('t2'));
    expect(registry.terminals.open).toHaveBeenCalledWith({ appSessionId: A, label: 'terminal:fresh', cwd: '/tmp/maws-harness/a' });
    expect(restored.terminalId).toBeNull(); // its attach is still under way
    host.attach('terminal:restored');
    await vi.waitFor(() => expect(restored.terminalId).toBe('t1'));
  });

  it('bounds an attach that never answers above main’s 10 s: the shell is left running, the handle never taken, and its tab opens a new shell', async () => {
    expect(ADOPTION_TIMEOUT_MS).toBe(12_000); // main's typed timeout (10 s) answers a stuck attach first
    vi.useFakeTimers();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const host = hostAdoption();
    const adoption = adoptTerminals();
    const state = newState({ instanceId: 'terminal:stuck' });
    host.list(['terminal:stuck']);
    await vi.advanceTimersByTimeAsync(ADOPTION_TIMEOUT_MS - 1);
    expect(state.terminalId).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(registry.terminals.release).toHaveBeenCalledWith('t1');
    expect(registry.terminals.close).not.toHaveBeenCalled(); // no shell is killed for being slow
    await expect(adoption).resolves.toEqual([]);
    expect(state.terminalId).toBe('t2');
    expect(registry.terminals.open).toHaveBeenCalledWith({ appSessionId: A, label: 'terminal:stuck', cwd: '/tmp/maws-harness/a' });
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it('bounds a list that never answers; a late list leaves a pty whose label has a new shell running and keeps any other adoptable', async () => {
    vi.useFakeTimers();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const host = hostAdoption();
    const adoption = adoptTerminals();
    const state = newState({ instanceId: 'terminal:restored' });
    const later = terminalTool.createState({ appSessionId: null, session: null, instanceId: 'terminal:later', params: {} }); // no session yet
    await vi.advanceTimersByTimeAsync(ADOPTION_TIMEOUT_MS);
    await expect(adoption).resolves.toEqual([]);
    expect(state.terminalId).toBe('t1');
    expect(later.terminalId).toBeNull();
    host.list(['terminal:restored', 'terminal:later']); // accepted, as a list in time would be
    expect(registry.terminals.release).toHaveBeenCalledWith('t2'); // terminal:restored already runs t1
    expect(registry.terminals.close).not.toHaveBeenCalled();
    terminalTool.open!(later, { cwd: '/tmp/maws-harness/a' }); // its session is shown now: it waits for the late attach
    expect(later.terminalId).toBeNull();
    host.attach('terminal:later');
    await vi.advanceTimersByTimeAsync(0);
    expect(later.terminalId).toBe('t3');
    expect(registry.terminals.open).not.toHaveBeenCalled();
    logged.mockRestore();
  });
});

// E10 (§Design 5 "Terminals are lost on relaunch"): the pty host dies with the app, so after a relaunch a restored tab
// finds no pty under its label and opens a new shell as before, saying once that the previous one closed at the quit;
// after a renderer reload the pty host still runs and the tab re-adopts its shell, saying nothing.
describe('a restored tab whose shell closed when MAWS quit', () => {
  beforeEach(() => resetTerminalAdoption());
  afterEach(() => resetTerminalAdoption());
  const lost = (state: ReturnType<typeof newState>) => state.ui.getState().lostAtQuit;

  it('says nothing for a new tab, nor when the host could not list its ptys, nor before any adoption ran', async () => {
    await adoptTerminals();
    expect(lost(newState({ instanceId: 'terminal:fresh' }))).toBe(false);

    resetTerminalAdoption();
    registry.terminals.adopt.mockImplementationOnce(async (_accept, onListed) => {
      onListed?.([], false);
      return [];
    });
    await adoptTerminals();
    const unlisted = restoredState('terminal:unlisted');
    expect(unlisted.terminalId).not.toBeNull();
    expect(lost(unlisted)).toBe(false);

    resetTerminalAdoption();
    expect(lost(restoredState('terminal:early'))).toBe(false);
  });
});

// P5 O7 M3 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The terminal's machine"): a restored tab of
// another machine's session re-adopts its shell through that session's `pty.listFor` (the registry's adopt given the
// session), for its own label only (the machine's own app has tabs there too), waiting on no local list; a new tab lists
// nothing. Every list is an act a non-owner confirms, so the wait outlasts main's 60 s pending bound.
const R = addressOf(OTHER_MACHINE, 'session-r' as AppSessionId);
const SESSION_R = session(R, '/srv/r', '/srv/r-wt');
const restoredRemote = (instanceId: string) => terminalTool.createState({ appSessionId: R, session: SESSION_R, instanceId, params: undefined as never, restored: true });

describe('a restored tab of another machine’s session', () => {
  beforeEach(() => resetTerminalAdoption());
  afterEach(() => {
    resetTerminalAdoption();
    vi.useRealTimers();
  });

  // The page's local adoption, whose `pty.list` never answers.
  const localListHangs = () => registry.terminals.adopt.mockImplementationOnce(() => new Promise<string[]>(() => {}));

  // What the registry's adopt does for a remote session: `list(labels)` answers its `pty.listFor` with ptys under those
  // labels (null: the list failed), an entry under each accepted one; `attach()` answers the last accepted one's attach.
  function remoteAdoption() {
    let list!: (labels: string[] | null) => void;
    let attach: () => void = () => {};
    registry.terminals.adopt.mockImplementationOnce(
      (accept = () => true, onListed, holder) =>
        new Promise<string[]>((resolveAll) => {
          list = (labels) => {
            if (labels === null) {
              onListed?.([], false);
              return resolveAll([]);
            }
            const adopting = labels
              .filter((label) => accept({ label, appSessionId: holder!.appSessionId } as PtyInfo))
              .map((label) => {
                const id = registry.terminals.open({ appSessionId: holder!.appSessionId, holder: holder!, label, cwd: '/srv/r-wt' });
                const attached = new Promise<string | null>((resolve) => (attach = () => resolve(id)));
                return { label, id, attached };
              });
            registry.terminals.open.mockClear();
            onListed?.(adopting, true);
            void Promise.all(adopting.map(({ attached }) => attached)).then((ids) => resolveAll(ids.filter((id): id is string => id !== null)));
          };
        }),
    );
    return { list: (labels: string[] | null) => list(labels), attach: () => attach() };
  }

  it('lists its session’s ptys for its own label, waiting on no local list, and takes the one re-adopted', async () => {
    localListHangs();
    void adoptTerminals();
    const remote = remoteAdoption();
    const state = restoredRemote('terminal:r');
    expect(registry.terminals.adopt).toHaveBeenLastCalledWith(expect.any(Function), expect.any(Function), { appSessionId: R, machine: OTHER_MACHINE, chat: null });
    expect(state.terminalId).toBeNull();
    expect(state.ui.getState().adopting).toBe(true);
    remote.list(['their-tab', 'terminal:r']); // the machine's own app's tab is not taken
    await Promise.resolve();
    expect(state.terminalId).toBeNull(); // listed: it waits for the attach
    remote.attach();
    await vi.waitFor(() => expect(state.terminalId).toBe('t1'));
    expect(registry.terminals.open).not.toHaveBeenCalled();
    expect(state.ui.getState()).toMatchObject({ adopting: false, lostAtQuit: false });
  });

  it('a new tab of another machine’s session lists nothing and opens its shell in the session’s worktree at once', () => {
    localListHangs();
    void adoptTerminals();
    registry.terminals.adopt.mockClear();
    const state = terminalTool.createState({ appSessionId: R, session: SESSION_R, instanceId: 'terminal:new', params: {} });
    expect(state.terminalId).toBe('t1');
    expect(registry.terminals.adopt).not.toHaveBeenCalled();
    expect(registry.terminals.open).toHaveBeenCalledWith({ appSessionId: R, label: 'terminal:new', cwd: '/srv/r-wt' });
  });

  it('opens a new shell when the machine listed none under its label and says the previous one is gone; one that can’t say starts none, and is asked again', async () => {
    const remote = remoteAdoption();
    const state = restoredRemote('terminal:r');
    remote.list(['their-tab']);
    await vi.waitFor(() => expect(state.terminalId).toBe('t1'));
    expect(state.ui.getState().lostAtQuit).toBe(true);

    const failed = remoteAdoption();
    const other = restoredRemote('terminal:r2');
    failed.list(null);
    await vi.waitFor(() => expect(other.ui.getState()).toMatchObject({ unreached: true, adopting: false }));
    expect(other.terminalId).toBeNull();
    const again = remoteAdoption();
    lookAgain(other, { appSessionId: R, session: SESSION_R });
    again.list(['terminal:r2']);
    await Promise.resolve();
    again.attach();
    await vi.waitFor(() => expect(other.terminalId).toBe('t2'));
    expect(other.ui.getState()).toMatchObject({ unreached: false, lostAtQuit: false });
  });

  it('bounds the list above main’s act bound; a late list leaves the shell it re-adopted running', async () => {
    expect(REMOTE_LIST_TIMEOUT_MS).toBeGreaterThan(REMOTE_ACT_PENDING_MS);
    vi.useFakeTimers();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const remote = remoteAdoption();
    const state = restoredRemote('terminal:slow');
    await vi.advanceTimersByTimeAsync(ADOPTION_TIMEOUT_MS);
    expect(state.terminalId).toBeNull(); // a non-owner may still be at the sheet
    await vi.advanceTimersByTimeAsync(REMOTE_LIST_TIMEOUT_MS - ADOPTION_TIMEOUT_MS);
    expect(state.terminalId).toBeNull(); // its shell may run there: none is started over it
    expect(state.ui.getState()).toMatchObject({ adopting: false, unreached: true });
    remote.list(['terminal:slow']);
    expect(registry.terminals.release).toHaveBeenCalledWith('t1');
    expect(registry.terminals.close).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledTimes(2);
    logged.mockRestore();
  });

  it('lets an attach go past main’s whole budget: the shell is left running and the tab starts none over it', async () => {
    vi.useFakeTimers();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const remote = remoteAdoption();
    const state = restoredRemote('terminal:r');
    remote.list(['terminal:r']);
    await vi.advanceTimersByTimeAsync(REMOTE_ATTACH_TIMEOUT_MS - 1);
    expect(state.terminalId).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(registry.terminals.release).toHaveBeenCalledWith('t1');
    expect(registry.terminals.close).not.toHaveBeenCalled();
    expect(state.terminalId).toBeNull();
    expect(state.ui.getState().unreached).toBe(true);
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  // M3c fix wave 1: closing the Terminal tab is the kill gesture (beforeClose kills, as locally); a dispose nobody asked for
  // (the session removed or archived, its machine settling without it) lets another machine's shell go and kills nothing
  // there, where a kill is an act a non-owner would be asked to confirm out of nowhere
  it('a dispose nobody asked for releases another machine’s shell instead of killing it; closing the tab still kills it', async () => {
    const disposedTab = terminalTool.createState({ appSessionId: R, session: SESSION_R, instanceId: 'terminal:r', params: {} });
    terminalTool.dispose(disposedTab);
    expect(registry.terminals.release).toHaveBeenCalledWith('t1');
    expect(registry.terminals.close).not.toHaveBeenCalled();

    const closedTab = terminalTool.createState({ appSessionId: R, session: SESSION_R, instanceId: 'terminal:r2', params: {} });
    await expect(terminalTool.beforeClose(closedTab)).resolves.toBe(true);
    expect(registry.terminals.close).toHaveBeenCalledWith('t2');
  });
});

// The same through C8a's real host: the + menu's `addTool` gives no params either, so only the host's restore path
// (`ensureShownInstances`, as the strip shows a restored ref) may mark a tab restored.
describe('the lost-terminal line through the panel host', () => {
  beforeEach(() => {
    resetPanelStores();
    useSessions.setState({ records: new Map([[A, SESSION_A]]) });
    resetTerminalAdoption();
    registerPanelTool(terminalTool);
  });
  afterEach(() => resetTerminalAdoption());
  const stateOf = (tabId: string) => instanceOf(tabId)!.state as TerminalTabState;

  it('says it for a tab restored from layout.json after a relaunch', async () => {
    await adoptTerminals();
    const ref = { id: 'terminal:restored', toolId: TERMINAL_TOOL_ID, pinned: false };
    useLayout.setState({ panelBySession: new Map([[A, { tabs: [ref], activeTabId: ref.id }]]) }); // as hydration restores it
    ensureShownInstances([ref], A);
    expect(stateOf(ref.id).terminalId).toBe('t1');
    expect(stateOf(ref.id).ui.getState().lostAtQuit).toBe(true);
  });
});

describe('terminal view', () => {
  it('mounts the terminal’s container only while visible without taking focus, focuses on request, and detaches on unmount', () => {
    const state = newState();
    const { rerender, unmount } = render(<View state={state} ctx={context()} />);
    expect(registry.terminals.mount).toHaveBeenCalledWith(state.terminalId, expect.any(HTMLElement), { focus: false });
    expect(registry.terminals.focus).not.toHaveBeenCalled();
    rerender(<View state={state} ctx={context({ focusRequest: 1 })} />);
    expect(registry.terminals.focus).toHaveBeenCalledWith(state.terminalId);
    // UX wave U7b (§N): a page covering the side column makes its tools not visible, which lets the renderer go until Back
    rerender(<View state={state} ctx={context({ visible: false, focusRequest: 1 })} />);
    expect(registry.terminals.unmount).toHaveBeenCalledWith(state.terminalId);
    rerender(<View state={state} ctx={context({ focusRequest: 1 })} />);
    expect(registry.terminals.mount).toHaveBeenCalledTimes(2);
    unmount();
    expect(registry.terminals.unmount).toHaveBeenCalledTimes(2);
  });

  it('does not replay a focus request made before the terminal started, nor one a remount carries over', () => {
    const state = terminalTool.createState({ appSessionId: null, session: null, instanceId: 'terminal:8', params: {} });
    const { rerender, unmount } = render(<View state={state} ctx={context({ appSessionId: null, session: null, focusRequest: 1 })} />);
    rerender(<View state={state} ctx={context({ appSessionId: B, session: SESSION_B, focusRequest: 1 })} />);
    expect(state.terminalId).toBe('t1');
    expect(registry.terminals.focus).not.toHaveBeenCalled();
    rerender(<View state={state} ctx={context({ appSessionId: B, session: SESSION_B, focusRequest: 2 })} />);
    expect(registry.terminals.focus).toHaveBeenCalledOnce();
    unmount();
    render(<View state={state} ctx={context({ appSessionId: B, session: SESSION_B, focusRequest: 2 })} />);
    expect(registry.terminals.focus).toHaveBeenCalledOnce();
  });

  it('asks for a session while it has none, and opens its terminal in the first session shown', () => {
    const state = terminalTool.createState({ appSessionId: null, session: null, instanceId: 'terminal:5', params: {} });
    const { rerender } = render(<View state={state} ctx={context({ appSessionId: null, session: null })} />);
    expect(pending()!.textContent).toBe('Open a session to start a terminal');
    expect(screen.queryByTestId('terminal-surface'), 'no empty surface under it').toBeNull();
    expect(registry.terminals.mount).not.toHaveBeenCalled();
    rerender(<View state={state} ctx={context({ appSessionId: B, session: SESSION_B })} />);
    expect(registry.terminals.open).toHaveBeenCalledWith({ appSessionId: B, label: 'terminal:5', cwd: '/tmp/maws-harness/b' });
    expect(state.terminalId).toBe('t1');
    expect(pending()).toBeNull();
    expect(registry.terminals.mount).toHaveBeenCalledWith('t1', expect.any(HTMLElement), { focus: false });
    rerender(<View state={state} ctx={context({ appSessionId: A, session: SESSION_A })} />);
    expect(registry.terminals.open).toHaveBeenCalledTimes(1);
  });

  it('warns exactly when the shown session runs somewhere other than the terminal’s cwd, and offers a new terminal there', () => {
    const state = newState();
    const ctx = context({ appSessionId: B, session: SESSION_B, pinned: true });
    const { rerender } = render(<View state={state} ctx={ctx} />);
    const warning = screen.getByRole('status', { name: 'worktree warning' });
    expect(warning.textContent).toBe('This terminal is in /tmp/maws-harness/a; the session now runs in /tmp/maws-harness/b.New terminal here');
    fireEvent.click(screen.getByRole('button', { name: 'New terminal here' }));
    expect(ctx.openTool).toHaveBeenCalledWith('terminal', { appSessionId: B, params: { cwd: '/tmp/maws-harness/b' } });
    rerender(<View state={state} ctx={context()} />);
    expect(screen.queryByRole('status', { name: 'worktree warning' })).toBeNull();
    rerender(<View state={state} ctx={context({ appSessionId: null, session: null })} />);
    expect(screen.queryByRole('status', { name: 'worktree warning' })).toBeNull();
  });

  it('shows an exited terminal’s code with New terminal and Close', () => {
    const state = newState();
    const ctx = context();
    render(<View state={state} ctx={ctx} />);
    act(() => registry.patch(state.terminalId!, { status: 'exited', exit: { exitCode: 1, signal: null } }));
    expect(screen.getByRole('status', { name: 'terminal status' }).textContent).toContain('Process exited (code 1)');
    fireEvent.click(screen.getByRole('button', { name: 'New terminal' }));
    expect(registry.terminals.respawn).toHaveBeenCalledWith(state.terminalId);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(ctx.close).toHaveBeenCalled();
  });

  it('says why a terminal could not be opened, and Try again starts it in the same tab', () => {
    const state = newState();
    render(<View state={state} ctx={context()} />);
    act(() => registry.patch(state.terminalId!, { status: 'exited', exit: null, error: 'the shell could not start: posix_spawnp failed' }));
    const failed = screen.getByRole('alert');
    expect(failed.textContent).toContain(TERMINAL.failed);
    expect(failed.textContent).toContain('The shell could not start: posix_spawnp failed');
    expect(screen.queryByRole('status', { name: 'terminal status' }), 'one place says it').toBeNull();
    fireEvent.click(within(failed).getByRole('button', { name: 'Try again' }));
    expect(registry.terminals.respawn).toHaveBeenCalledWith(state.terminalId);
  });

  // P5 O7 M3: a terminal's readiness is its own machine's pty host (closes the tracker row "`hostReady` reads the local
  // pty host even for another machine's terminal"); a remote terminal lost to this app says so in its machine's name.
  it('reads New terminal’s readiness from a lost remote terminal’s own machine, and names that machine', () => {
    useMachines.setState({ machines: new Map([[OTHER_MACHINE, { name: 'mini' } as MachineState]]) });
    const state = terminalTool.createState({ appSessionId: R, session: SESSION_R, instanceId: 'terminal:r', params: {} });
    render(<View state={state} ctx={context({ appSessionId: R, session: SESSION_R })} />);
    act(() => {
      registry.setMachineHost(OTHER_MACHINE, { state: 'starting', pid: null, restarts: 0, revision: 1 });
      registry.patch(state.terminalId!, { status: 'lost', exit: { exitCode: null, signal: null } });
    });
    expect(screen.getByRole('status', { name: 'terminal status' }).textContent).toContain('Terminal lost: it ended on mini, or this Mac can no longer reach it');
    const respawn = () => (screen.getByRole('button', { name: 'New terminal' }) as HTMLButtonElement).disabled;
    expect(respawn(), 'the local pty host is ready, the machine’s link is not').toBe(true);
    act(() => registry.setMachineHost(OTHER_MACHINE, { state: 'ready', pid: null, restarts: 0, revision: 2 }));
    expect(respawn()).toBe(false);
    act(() => registry.setHost({ state: 'restarting', pid: null, restarts: 1, revision: 2 }));
    expect(respawn(), 'the local pty host restarting is not this terminal’s').toBe(false);
    useMachines.setState({ machines: new Map() });
  });

  it('asks inline before closing a busy terminal: Keep dismisses, Close confirms and closes', async () => {
    const state = newState();
    const ctx = context();
    render(<View state={state} ctx={ctx} />);
    registry.terminals.foreground.mockResolvedValue({ process: 'sleep', busy: true });
    await act(async () => void (await terminalTool.beforeClose(state)));
    expect(screen.getByRole('alert', { name: 'close confirmation' }).textContent).toContain('A command is running: sleep. Close anyway?');
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alert', { name: 'close confirmation' })).toBeNull();
    await act(async () => void (await terminalTool.beforeClose(state)));
    fireEvent.click(within(screen.getByRole('alert', { name: 'close confirmation' })).getByRole('button', { name: 'Close' }));
    expect(state.ui.getState().confirmed).toBe(true);
    expect(ctx.close).toHaveBeenCalled();
  });

  it('offers Copy, Paste, Select all and Clear from its context menu, then Attach selection to chat', async () => {
    const clipboard = { writeText: vi.fn(async () => {}), readText: vi.fn(async () => 'from the clipboard') };
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
    const state = newState();
    render(<View state={state} ctx={context()} />);
    const open = () => fireEvent.contextMenu(screen.getByTestId('terminal-surface'), { clientX: 20, clientY: 30 });
    open();
    const menu = screen.getByRole('menu', { name: 'terminal' });
    expect([...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual(['Copy', 'Paste', 'Select all', 'Clear', 'Attach selection to chat']);
    expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(1); // the four a hand knows, then the attach after a separator
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy' }));
    expect(clipboard.writeText).toHaveBeenCalledWith('picked');
    expect(screen.queryByRole('menu', { name: 'terminal' })).toBeNull();
    open();
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: 'Paste' })));
    expect(registry.renderer.paste).toHaveBeenCalledWith('from the clipboard');
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Select all' }));
    expect(registry.renderer.selectAll).toHaveBeenCalled();
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clear' }));
    expect(registry.terminals.clear).toHaveBeenCalledWith('t1'); // the registry's, which checkpoints what no replay would redo
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Attach selection to chat' }));
    expect(screen.queryByRole('menu', { name: 'terminal' })).toBeNull();
    await vi.waitFor(() => expect(attachText).toHaveBeenCalledWith(A, 'picked')); // the attach's module is loaded at the press
  });
});

it('lets only the terminal menu consume its Escape before the sheet, in a narrow window', () => {
  const windowSize = (window as unknown as { happyDOM: { setWindowSize(size: { width: number }): void } }).happyDOM;
  const originalWidth = window.innerWidth;
  windowSize.setWindowSize({ width: 620 });
  resetPanelStores();
  const off = registerPanelTool(terminalTool);
  registerSlot('panelHost', PanelHost);
  try {
    render(<QueryClientProvider client={queryClient}><Shell /></QueryClientProvider>);
    act(() => {
      useLayout.getState().setPanelTabs(SHELL_A, { tabs: [ref('terminal:aaaaaaaa')], activeTabId: 'terminal:aaaaaaaa' });
      useLayout.getState().showSurfaceTab(SHELL_A, 'terminal:aaaaaaaa'); // UX wave U8b: a write of refs shows nothing
    });
    const surface = screen.getByTestId('terminal-surface');
    fireEvent.contextMenu(surface, { clientX: 20, clientY: 30 });
    const copy = screen.getByRole('menuitem', { name: 'Copy' });
    copy.focus();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => copy.dispatchEvent(escape));
    expect(screen.queryByRole('menu', { name: 'terminal' })).toBeNull();
    expect(escape.defaultPrevented).toBe(true);
    expect(useLayout.getState().regions.panel.collapsed).toBe(false);
    fireEvent.keyDown(surface, { key: 'Escape' });
    expect(useLayout.getState().regions.panel.collapsed).toBe(true);
  } finally {
    cleanup();
    off();
    resetSlots();
    resetPanelStores();
    windowSize.setWindowSize({ width: originalWidth });
  }
});
