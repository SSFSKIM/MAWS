// E10 Task 2.3b: main pushes the supervisor's idle time (`host.configure`) at every ready, as engine.configure is.
import { describe, expect, it, vi } from 'vitest';
import type { CommandResult, HostState, Settings } from '@shared/ipc/schema';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { startHostConfigure, type HostConfigureDeps } from './host-configure';

const host = (state: HostState['state']): HostState => ({ state, pid: state === 'ready' ? 1 : null, restarts: 0, revision: 0 });

// Settings version 10's `supervisor.idleExitMinutes` (Task 3.2)
const withIdle = (idleExitMinutes: number | null): Settings => ({ ...SETTINGS_DEFAULTS_V21, supervisor: { idleExitMinutes, keepRunningDefault: true, shape: 'daemon' } });

function harness(initial: HostState['state'], settings: Settings) {
  let current = host(initial);
  let now = settings;
  const settingsListeners = new Set<(s: Settings) => void>();
  const stateListeners = new Set<(s: HostState) => void>();
  const dispatch = vi.fn(async (): Promise<CommandResult<'host.configure'>> => ({ ok: true, value: undefined }));
  const deps: HostConfigureDeps = {
    settings: () => now,
    onSettingsChanged: (l) => (settingsListeners.add(l), () => void settingsListeners.delete(l)),
    hostState: () => current,
    onHostState: (l) => (stateListeners.add(l), () => void stateListeners.delete(l)),
    dispatch,
    env: {},
  };
  startHostConfigure(deps);
  return {
    dispatch,
    moveHost(state: HostState['state']) {
      current = host(state);
      stateListeners.forEach((l) => l(current));
    },
    change(next: Settings) {
      now = next;
      settingsListeners.forEach((l) => l(next));
    },
  };
}

describe('host.configure is pushed at every ready and on a change of the idle time', () => {
  it('pushes once the engine host is ready, and again at each ready after a restart or reconnect', () => {
    const h = harness('starting', withIdle(5));
    expect(h.dispatch).not.toHaveBeenCalled();
    h.moveHost('ready');
    expect(h.dispatch).toHaveBeenCalledExactlyOnceWith({ idleExitMs: 300_000 });
    h.moveHost('restarting');
    h.moveHost('ready');
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('pushes on a change of the idle time while ready, not on any other change, and not while the host is away', () => {
    const h = harness('ready', withIdle(5));
    h.change({ ...withIdle(5), theme: 'dark' });
    expect(h.dispatch).toHaveBeenCalledOnce();
    h.change(withIdle(null));
    expect(h.dispatch).toHaveBeenLastCalledWith({ idleExitMs: null });
    h.moveHost('restarting');
    h.change(withIdle(7));
    expect(h.dispatch).toHaveBeenCalledTimes(2);
    h.moveHost('ready'); // the change reaches the next host at its ready
    expect(h.dispatch).toHaveBeenLastCalledWith({ idleExitMs: 420_000 });
  });
});
