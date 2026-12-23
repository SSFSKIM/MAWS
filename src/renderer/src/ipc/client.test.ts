import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PtyId } from '@shared/ipc/schema/pty';
import type { PreloadBridge } from '@shared/ipc/schema';
import { addressOf, bareOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { nameMachines } from './busy';
import { createClient, freezesDelivered, onCommandRefused } from './client';
import { collectCounts } from '@shared/perf/counters';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { item, record } from '../../../../test/support/builders';

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const OTHER = 'OtherMachineRef0000000' as MachineRef;

// A bridge that answers every invoke with `answer` and lets the test deliver raw event payloads, with the machine main
// stamped on them (none: an event from a main that names no machine).
function fakeBridge(answer: unknown) {
  const listeners = new Map<string, (payload: unknown, machine?: MachineRef) => void>();
  const bridge = {
    localMachine: LOCAL,
    invoke: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => answer),
    on: vi.fn((name: string, listener: (payload: unknown, machine?: MachineRef) => void) => {
      listeners.set(name, listener);
      return () => listeners.delete(name);
    }),
  };
  return { bridge: bridge as unknown as PreloadBridge & typeof bridge, deliver: (name: string, payload: unknown, machine?: MachineRef) => listeners.get(name)?.(payload, machine) };
}

const LIGHT = { settings: { ...SETTINGS_DEFAULTS_V21, theme: 'light' }, resolvedTheme: 'light' } as const;

describe('renderer ipc client', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('returns a valid command output', async () => {
    const { bridge } = fakeBridge({ ok: true, value: LIGHT });
    await expect(createClient(() => bridge).invoke('settings.get', undefined)).resolves.toEqual({ ok: true, value: LIGHT });
    expect(bridge.invoke).toHaveBeenCalledWith('settings.get', undefined, LOCAL);
  });

  it('turns an output that fails the command’s schema into invalid_output', async () => {
    const { bridge } = fakeBridge({ ok: true, value: { ...LIGHT, resolvedTheme: 'sepia' } });
    const result = await createClient(() => bridge).invoke('settings.get', undefined);
    expect(result).toMatchObject({ ok: false, error: { code: 'invalid_output', issues: [{ path: ['resolvedTheme'] }] } });
  });

  it('turns a malformed result envelope into invalid_output', async () => {
    for (const answer of [undefined, 'LIGHT', { ok: 'yes' }, { ok: false, error: { code: 'wat', message: 'x' } }]) {
      const { bridge } = fakeBridge(answer);
      const result = await createClient(() => bridge).invoke('settings.get', undefined);
      expect(result).toMatchObject({ ok: false, error: { code: 'invalid_output' } });
    }
  });

  it('says a command nobody answered in time as a person reads it, by the machine it went to, and keeps the code', async () => {
    const ask = async (message: string, machine?: MachineRef, code = 'timeout') => {
      const { bridge } = fakeBridge({ ok: false, error: { code, message } });
      const result = await createClient(() => bridge).invoke('library.list', { filter: {} }, { machine: machine ?? LOCAL });
      return result.ok ? null : result.error;
    };
    nameMachines((machine) => (machine === OTHER ? 'studio' : null));
    expect(await ask('machine did not answer library.list within 10 s')).toEqual({ code: 'timeout', message: 'This Mac was too busy to answer' });
    expect(await ask('machine did not answer library.list within 10 s', OTHER)).toEqual({ code: 'timeout', message: 'studio was too busy to answer' });
    expect(await ask(`library.list: machine ${OTHER} did not answer in time`, OTHER)).toMatchObject({ message: 'studio was too busy to answer' });
    expect(await ask('GitHub did not answer in time')).toMatchObject({ message: 'GitHub did not answer in time' });
    expect(await ask('machine did not answer library.list within 10 s', LOCAL, 'internal')).toMatchObject({ message: 'machine did not answer library.list within 10 s' });
  });

  it('returns a void command’s outcome as ok with an undefined value', async () => {
    const { bridge } = fakeBridge({ ok: true, value: undefined });
    await expect(createClient(() => bridge).invoke('pty.write', { ptyId: addressOf(LOCAL, 'p1' as PtyId), data: 'x' })).resolves.toEqual({
      ok: true,
      value: undefined,
    });
    const { bridge: wrong } = fakeBridge({ ok: true, value: 'surprise' });
    await expect(createClient(() => wrong).invoke('pty.kill', { ptyId: addressOf(LOCAL, 'p1' as PtyId) })).resolves.toMatchObject({
      ok: false,
      error: { code: 'invalid_output' },
    });
  });

  it('passes main’s own errors through', async () => {
    const error = { code: 'invalid_input', message: 'invalid input for settings.set', issues: [{ path: ['theme'] }] };
    const { bridge } = fakeBridge({ ok: false, error });
    await expect(createClient(() => bridge).invoke('settings.set', { theme: 'dark' }, { machine: LOCAL })).resolves.toEqual({ ok: false, error });
  });

  // E10: what reacts to a refusal app-wide (a launch refused while an incompatible supervisor is waited for).
  it('tells refusal listeners about main’s own errors, until they unsubscribe', async () => {
    const error = { code: 'host_unavailable', message: 'the engine host is not running' };
    const { bridge } = fakeBridge({ ok: false, error });
    const heard = vi.fn();
    const off = onCommandRefused(heard);
    const input = { appSessionId: addressOf(LOCAL, 'a' as AppSessionId), message: null, options: {} as never };
    await createClient(() => bridge).invoke('session.start', input);
    expect(heard).toHaveBeenCalledExactlyOnceWith('session.start', error, LOCAL, input); // board 951: with the input as asked
    off();
    await createClient(() => bridge).invoke('session.start', { appSessionId: addressOf(LOCAL, 'a' as AppSessionId), message: null, options: {} as never });
    expect(heard).toHaveBeenCalledOnce();
    const { bridge: fine } = fakeBridge({ ok: true, value: LIGHT });
    const offAgain = onCommandRefused(heard);
    await createClient(() => fine).invoke('settings.get', undefined);
    offAgain();
    expect(heard).toHaveBeenCalledOnce(); // an answer is not a refusal
  });

  it('answers a refused command as refused even when a refusal listener throws, and still tells the others', async () => {
    const error = { code: 'host_unavailable', message: 'the engine host is not running' };
    const { bridge } = fakeBridge({ ok: false, error });
    const failure = new Error('listener broke');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const heard = vi.fn();
    const offBroken = onCommandRefused(() => {
      throw failure;
    });
    const off = onCommandRefused(heard);
    try {
      await expect(createClient(() => bridge).invoke('session.start', { appSessionId: addressOf(LOCAL, 'a' as AppSessionId), message: null, options: {} as never })).resolves.toEqual({ ok: false, error });
      expect(heard).toHaveBeenCalledExactlyOnceWith('session.start', error, LOCAL, expect.anything());
      expect(logged).toHaveBeenCalledWith(expect.stringContaining('session.start'), failure);
    } finally {
      offBroken();
      off();
    }
  });

  it('delivers a valid event to the listener', () => {
    const { bridge, deliver } = fakeBridge(null);
    const listener = vi.fn();
    createClient(() => bridge).on('settings.changed', listener);
    deliver('settings.changed', LIGHT, LOCAL);
    expect(listener).toHaveBeenCalledExactlyOnceWith(LIGHT, { machine: LOCAL });
  });

  // P5 O6 M2 (OX2): the page holds only addresses; the client lowers what goes out, routes it, and lifts what comes back.
  describe('addresses', () => {
    const A = addressOf(LOCAL, 'app-1' as AppSessionId);
    const B = addressOf(OTHER, 'app-2' as AppSessionId);
    const bare = record('app-1');

    it('lowers an addressed command’s ids, sends it to the machine they name, and lifts its output with that machine', async () => {
      const { bridge } = fakeBridge({ ok: true, value: bare });
      const result = await createClient(() => bridge).invoke('session.get', { appSessionId: addressOf(OTHER, 'app-1' as AppSessionId) });
      expect(bridge.invoke).toHaveBeenCalledExactlyOnceWith('session.get', { appSessionId: 'app-1' }, OTHER);
      expect(result).toEqual({ ok: true, value: { ...bare, appId: addressOf(OTHER, 'app-1') } });
    });

    it('lifts the local machine’s ids like any other’s', async () => {
      const { bridge } = fakeBridge({ ok: true, value: bare });
      await expect(createClient(() => bridge).invoke('session.get', { appSessionId: A })).resolves.toEqual({ ok: true, value: { ...bare, appId: A } });
      expect(bridge.invoke).toHaveBeenCalledWith('session.get', { appSessionId: 'app-1' }, LOCAL);
    });

    it('sends a path command to the machine its options name', async () => {
      const status = { ok: true, value: { repoRoot: null } };
      const { bridge } = fakeBridge(status);
      const client = createClient(() => bridge);
      await client.invoke('git.watch', { directory: '/work/a' }, { machine: OTHER });
      await client.invoke('git.watch', { directory: '/work/a' }, { machine: LOCAL });
      expect(bridge.invoke.mock.calls).toEqual([
        ['git.watch', { directory: '/work/a' }, OTHER],
        ['git.watch', { directory: '/work/a' }, LOCAL],
      ]);
    });

    // P5 O7 M4: the session a path command is made from goes with it, bare, so a machine that bounds a path read by its
    // session (another machine's checkout) can place it.
    it('sends the session a path command is made from with its machine, as the session’s bare id', async () => {
      const { bridge } = fakeBridge({ ok: true, value: { repoRoot: null } });
      await createClient(() => bridge).invoke('git.watch', { directory: '/work/a' }, { machine: OTHER, session: B });
      expect(bridge.invoke).toHaveBeenCalledExactlyOnceWith('git.watch', { directory: '/work/a' }, { machine: OTHER, session: 'app-2' });
    });

    it('refuses a session of another machine than the command’s, or a bare one, and sends nothing', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { bridge } = fakeBridge({ ok: true, value: { repoRoot: null } });
      const client = createClient(() => bridge);
      await expect(client.invoke('git.watch', { directory: '/work/a' }, { machine: OTHER, session: A })).resolves.toMatchObject({ ok: false, error: { code: 'invalid_input' } });
      await expect(client.invoke('git.watch', { directory: '/work/a' }, { machine: OTHER, session: 'app-2' as AppSessionId })).resolves.toMatchObject({ ok: false, error: { code: 'invalid_input' } });
      expect(bridge.invoke).not.toHaveBeenCalled();
      expect(logged).toHaveBeenCalledTimes(2);
    });

    // M4c fix wave 2: a spawn names the New chat tab it is made from (one of this Mac's), bare, as main keeps its attempt
    it('sends the tab of this Mac a machine-wide act is made from, bare, and refuses another machine’s', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { bridge } = fakeBridge({ ok: true, value: { status: 'ok', appSessionId: 'app-9' } });
      const client = createClient(() => bridge);
      const spawn = { checkout: '/srv/app', permission_mode: 'default' };
      await client.invoke('session.spawn', spawn, { machine: OTHER, from: A });
      expect(bridge.invoke).toHaveBeenCalledExactlyOnceWith('session.spawn', spawn, { machine: OTHER, session: bareOf(A) });
      await expect(client.invoke('session.spawn', spawn, { machine: OTHER, from: B })).resolves.toMatchObject({ ok: false, error: { code: 'invalid_input' } });
      expect(bridge.invoke).toHaveBeenCalledOnce();
      expect(logged).toHaveBeenCalledOnce();
    });

    // M4: a path is no machine's by itself.
    it('refuses a path command that names no machine, and sends nothing', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { bridge } = fakeBridge({ ok: true, value: { repoRoot: null } });
      const invoke = createClient(() => bridge).invoke as (name: string, input: unknown) => Promise<unknown>; // the type refuses this call
      await expect(invoke('git.watch', { directory: '/work/a' })).resolves.toMatchObject({ ok: false, error: { code: 'invalid_input', message: expect.stringContaining('names no machine') } });
      expect(bridge.invoke).not.toHaveBeenCalled();
      expect(logged).toHaveBeenCalledOnce();
    });

    it('sends a machine-wide command to the local machine unless its options name another', async () => {
      const { bridge } = fakeBridge({ ok: true, value: LIGHT });
      const client = createClient(() => bridge);
      await client.invoke('settings.get', undefined);
      await client.invoke('settings.get', undefined, { machine: OTHER });
      expect(bridge.invoke.mock.calls.map((call) => call[2])).toEqual([LOCAL, OTHER]);
    });

    it('sends a client command with the machine its ids name, which main hands its handler as ctx.target', async () => {
      const { bridge } = fakeBridge({ ok: true, value: undefined });
      await createClient(() => bridge).invoke('attention.viewing', { appSessionId: B });
      expect(bridge.invoke).toHaveBeenCalledExactlyOnceWith('attention.viewing', { appSessionId: 'app-2' }, OTHER);
    });

    it('refuses an input whose addresses name two machines, naming both, and sends nothing', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { bridge } = fakeBridge({ ok: true, value: { started: true } });
      const result = await createClient(() => bridge).invoke('session.launch', { spec: { appSessionId: A, inheritGrantsFrom: B } as never });
      expect(result).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
      expect(bridge.invoke).not.toHaveBeenCalled();
      expect(logged).toHaveBeenCalledOnce();
      expect(String(logged.mock.calls[0]![0])).toMatch(new RegExp(`session\\.launch.*(${LOCAL}.*${OTHER}|${OTHER}.*${LOCAL})`));
    });

    it('refuses an explicit machine that disagrees with the input’s addresses the same way', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { bridge } = fakeBridge({ ok: true, value: bare });
      const result = await createClient(() => bridge).invoke('session.get', { appSessionId: A }, { machine: OTHER });
      expect(result).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
      expect(bridge.invoke).not.toHaveBeenCalled();
      expect(String(logged.mock.calls[0]![0])).toContain(LOCAL);
      expect(String(logged.mock.calls[0]![0])).toContain(OTHER);
    });

    it('refuses a bare id where an address belongs, loudly, and sends nothing', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { bridge } = fakeBridge({ ok: true, value: bare });
      const result = await createClient(() => bridge).invoke('session.get', { appSessionId: 'app-1' as AppSessionId });
      expect(result).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
      expect(bridge.invoke).not.toHaveBeenCalled();
      expect(logged).toHaveBeenCalledOnce();
    });

    it('validates an output on its bare form, so an error names the id as main sent it', async () => {
      const { bridge } = fakeBridge({ ok: true, value: { ...bare, pinned: 'yes' } });
      const result = await createClient(() => bridge).invoke('session.get', { appSessionId: A });
      expect(result).toMatchObject({ ok: false, error: { code: 'invalid_output', issues: [{ path: ['pinned'] }] } });
    });

    it('lifts an event with the machine it came from, and reads an event that names none as the local machine’s', () => {
      const { bridge, deliver } = fakeBridge(null);
      const listener = vi.fn();
      createClient(() => bridge).on('pty.exit', listener);
      deliver('pty.exit', { ptyId: 'p1', exitCode: 0, signal: null }, OTHER);
      deliver('pty.exit', { ptyId: 'p2', exitCode: 0, signal: null });
      expect(listener.mock.calls).toEqual([
        [{ ptyId: addressOf(OTHER, 'p1'), exitCode: 0, signal: null }, { machine: OTHER }],
        [{ ptyId: addressOf(LOCAL, 'p2'), exitCode: 0, signal: null }, { machine: LOCAL }],
      ]);
    });

    it('exposes the local machine the preload was given', () => {
      const { bridge } = fakeBridge(null);
      expect(createClient(() => bridge).localMachine).toBe(LOCAL);
    });
  });

  it('drops a pty.data event whose data is a number and logs the event name and the issues', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { bridge, deliver } = fakeBridge(null);
    const listener = vi.fn();
    createClient(() => bridge).on('pty.data', listener);
    deliver('pty.data', { ptyId: 'p1', offset: 0, data: 42 });
    expect(listener).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('pty.data'),
      [expect.objectContaining({ path: ['data'] })],
    );
  });

  it('unsubscribes through the bridge', () => {
    const { bridge, deliver } = fakeBridge(null);
    const listener = vi.fn();
    const off = createClient(() => bridge).on('settings.changed', listener);
    off();
    deliver('settings.changed', LIGHT);
    expect(listener).not.toHaveBeenCalled();
  });
});

// perf-under-load M0 (board 951; Interfaces §A): H4, counted in the page: each payload received, each validation and each
// listener run; an invalid payload runs no listener. M3: one payload is received, and validated, once for all its listeners.
describe('the load probe\'s page counts', () => {
  it('counts payloads, validations and listener runs per event name, and nothing while off', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { bridge, deliver } = fakeBridge(undefined);
    const client = createClient(() => bridge);
    const heard: unknown[] = [];
    client.on('settings.changed', (payload) => heard.push(payload));
    client.on('settings.changed', () => {});
    deliver('settings.changed', LIGHT); // off: not counted
    const stop = collectCounts();
    deliver('settings.changed', LIGHT);
    deliver('settings.changed', { ...LIGHT, resolvedTheme: 'sepia' });
    expect(stop()).toEqual({
      'ipc.in.settings.changed': { n: 2, bytes: null },
      'ipc.validate.settings.changed': { n: 2, bytes: null },
      'ipc.listener.settings.changed': { n: 2, bytes: null },
    });
    expect(heard).toHaveLength(2);
  });
});

// perf-under-load M3 (board 951; Design §6, Interfaces §E): one bridge subscription per event name, one validation and lift
// per payload, the same value to every listener; `session.eventBatch` pre-scanned against what its listeners declared.
describe('one delivery per event', () => {
  const X = addressOf(LOCAL, 'app-x' as AppSessionId);
  const Y = addressOf(LOCAL, 'app-y' as AppSessionId);
  const R = addressOf(OTHER, 'app-x' as AppSessionId); // another machine's session of the same bare id
  const base = (seq: number) => ({ id: `e-${seq}`, sessionId: 's-1', at: '2026-09-28T10:00:00.000Z', seq, agentId: null, parentToolUseId: null });
  const delta = (seq: number) => ({ ...base(seq), kind: 'assistant.block.delta', apiMessageId: null, blockIndex: 0, blockType: 'text', textDelta: 'a', thinkingDelta: null, inputJsonDelta: null, userMessageUuid: null });
  const ask = (seq: number) => ({ ...base(seq), kind: 'plugin.ask', requestId: `r-${seq}`, ask: 'prompt_read', plugin: null, text: null, mode: null });
  const batch = (bare: string, ...events: object[]) => ({ appSessionId: bare, events });
  const seqs = (listener: ReturnType<typeof vi.fn>) => listener.mock.calls.map(([b]) => (b as { events: { seq: number }[] }).events.map((e) => e.seq));
  const counted = (run: () => void) => {
    const stop = collectCounts();
    run();
    return Object.fromEntries(Object.entries(stop()).map(([name, { n }]) => [name, n]));
  };

  it('subscribes the bridge once per event name, and lets go of it with the last listener', () => {
    const { bridge, deliver } = fakeBridge(null);
    const client = createClient(() => bridge);
    const offs = [client.on('settings.changed', () => {}), client.on('settings.changed', () => {}), client.onSessionEvents({}, () => {}), client.onSessionEvents({ appSessionId: X }, () => {})];
    expect(bridge.on.mock.calls.map(([name]) => name)).toEqual(['settings.changed', 'session.eventBatch']);
    for (const off of offs) off();
    const listener = vi.fn();
    deliver('settings.changed', LIGHT);
    client.on('settings.changed', listener);
    deliver('settings.changed', LIGHT);
    expect(bridge.on).toHaveBeenCalledTimes(3);
    expect(listener).toHaveBeenCalledOnce();
  });

  it('hands two listeners of one event the same validated value, validated once, and frozen in a test build', () => {
    const { bridge, deliver } = fakeBridge(null);
    const client = createClient(() => bridge);
    const heard: unknown[] = [];
    client.on('settings.changed', (payload) => heard.push(payload));
    client.on('settings.changed', (payload) => heard.push(payload));
    const counts = counted(() => deliver('settings.changed', LIGHT));
    expect(counts).toMatchObject({ 'ipc.in.settings.changed': 1, 'ipc.validate.settings.changed': 1, 'ipc.listener.settings.changed': 2 });
    expect(heard).toHaveLength(2);
    expect(heard[0]).toBe(heard[1]);
    expect(Object.isFrozen(heard[0])).toBe(true);
    expect(Object.isFrozen((heard[0] as typeof LIGHT).settings)).toBe(true);
    expect(() => {
      (heard[0] as { resolvedTheme: string }).resolvedTheme = 'dark';
    }).toThrow(TypeError);
  });

  it('runs every listener of a payload though one of them throws, and logs the one that did', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { bridge, deliver } = fakeBridge(null);
    const client = createClient(() => bridge);
    const after = vi.fn();
    client.on('settings.changed', () => {
      throw new Error('a listener fault');
    });
    client.on('settings.changed', after);
    deliver('settings.changed', LIGHT);
    expect(after).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('settings.changed'), expect.objectContaining({ message: 'a listener fault' }));
  });

  it('delivers no invalid batch to any listener, declared or not, and logs it once', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { bridge, deliver } = fakeBridge(null);
    const client = createClient(() => bridge);
    const all = vi.fn();
    const ofX = vi.fn();
    client.onSessionEvents({}, all);
    client.onSessionEvents({ appSessionId: X, kinds: ['assistant.block.delta'] }, ofX);
    deliver('session.eventBatch', batch('app-x', { ...delta(1), blockIndex: 'zero' }), LOCAL);
    deliver('session.eventBatch', { appSessionId: 'app-x' }, LOCAL); // no events: the pre-scan cannot read it
    expect(all).not.toHaveBeenCalled();
    expect(ofX).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(2);
  });

  it("delivers a session's batch to the listener that declared it and not to one that declared another, by its lifted address", () => {
    const { bridge, deliver } = fakeBridge(null);
    const client = createClient(() => bridge);
    const ofX = vi.fn();
    const ofY = vi.fn();
    const ofR = vi.fn();
    client.onSessionEvents({ appSessionId: X }, ofX);
    client.onSessionEvents({ appSessionId: Y }, ofY);
    client.onSessionEvents({ appSessionId: R }, ofR);
    deliver('session.eventBatch', batch('app-x', delta(1)), LOCAL);
    deliver('session.eventBatch', batch('app-x', delta(2)), OTHER);
    deliver('session.eventBatch', batch('app-x', delta(3))); // names no machine: the local one's
    expect(ofX.mock.calls.map(([b, from]) => [b.appSessionId, b.events[0]!.seq, from.machine])).toEqual([[X, 1, LOCAL], [X, 3, LOCAL]]);
    expect(ofR.mock.calls.map(([b, from]) => [b.appSessionId, b.events[0]!.seq, from.machine])).toEqual([[R, 2, OTHER]]);
    expect(ofY).not.toHaveBeenCalled();
  });

  it('delivers a batch holding a declared kind, from any session, exactly once to each listener that declared it', () => {
    const { bridge, deliver } = fakeBridge(null);
    const client = createClient(() => bridge);
    const asks = vi.fn();
    const asksOfY = vi.fn();
    const undeclared = vi.fn();
    client.onSessionEvents({ kinds: ['plugin.ask', 'plugin.toast'] }, asks);
    client.onSessionEvents({ appSessionId: Y, kinds: ['plugin.ask'] }, asksOfY);
    client.onSessionEvents({}, undeclared);
    const counts = counted(() => {
      deliver('session.eventBatch', batch('app-x', delta(1), ask(2), ask(3)), LOCAL);
      deliver('session.eventBatch', batch('app-y', ask(4)), LOCAL);
      deliver('session.eventBatch', batch('app-x', ask(5)), OTHER);
      deliver('session.eventBatch', batch('app-y', delta(6)), LOCAL);
    });
    expect(seqs(asks)).toEqual([[1, 2, 3], [4], [5]]);
    expect(seqs(asksOfY)).toEqual([[4]]);
    expect(undeclared).toHaveBeenCalledTimes(4);
    expect(counts).toMatchObject({ 'ipc.in.session.eventBatch': 4, 'ipc.prescan.session.eventBatch': 4, 'ipc.validate.session.eventBatch': 4, 'ipc.listener.session.eventBatch': 8 });
  });

  // the counted scene's reading (Acceptance 4): each batch carrying a prompt ask, counted whatever anyone declared, and
  // whether the listeners that declared `plugin.ask` ran on it exactly once, so a miss and a double never cancel
  it('counts each prompt-ask batch by how many declared listeners it reached: once, or not (none, or more than one)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { bridge, deliver } = fakeBridge(null);
    const client = createClient(() => bridge);
    const once = counted(() => {
      const off = client.onSessionEvents({ kinds: ['plugin.ask'] }, () => {});
      deliver('session.eventBatch', batch('app-x', delta(1), ask(2)), LOCAL);
      deliver('session.eventBatch', batch('app-y', delta(3)), LOCAL); // no ask: not counted as one
      off();
    });
    expect(once).toMatchObject({ 'ipc.ask.batches': 1, 'ipc.ask.once': 1 });
    expect(once['ipc.ask.not-once']).toBeUndefined();
    const offs = [client.onSessionEvents({ kinds: ['plugin.ask'] }, () => {}), client.onSessionEvents({ kinds: ['plugin.ask'] }, () => {})];
    const missedAndDoubled = counted(() => {
      deliver('session.eventBatch', batch('app-x', ask(4)), LOCAL); // two declared listeners: a double
      for (const off of offs) off();
      client.onSessionEvents({ appSessionId: X }, () => {}); // a listener of the session, declaring no kind
      deliver('session.eventBatch', batch('app-y', ask(5)), LOCAL); // nobody: dropped unvalidated, a miss
      deliver('session.eventBatch', batch('app-x', { ...ask(6), ask: 'nonsense' }), LOCAL); // invalid: a miss
    });
    expect(missedAndDoubled).toMatchObject({ 'ipc.ask.batches': 3, 'ipc.ask.not-once': 3 });
    expect(missedAndDoubled['ipc.ask.once']).toBeUndefined();
  });

  it('delivers attention.changed, on its own path, validated once and exactly once to each of its listeners', () => {
    const { bridge, deliver } = fakeBridge(null);
    const client = createClient(() => bridge);
    const first = vi.fn();
    const second = vi.fn();
    client.on('attention.changed', first);
    client.on('attention.changed', second);
    const payload = { appSessionId: 'app-x', items: [item('app-x', 'permission', '2026-09-28T10:00:00.000Z')] };
    const counts = counted(() => deliver('attention.changed', payload, LOCAL));
    expect(counts).toEqual({ 'ipc.in.attention.changed': 1, 'ipc.validate.attention.changed': 1, 'ipc.listener.attention.changed': 2 });
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
    expect(first.mock.calls[0]![0]).toBe(second.mock.calls[0]![0]);
    expect(first.mock.calls[0]![0].appSessionId).toBe(X);
  });

  it('runs listeners in the order they subscribed; one removed during a delivery still hears it, one added hears only the next', () => {
    const { bridge, deliver } = fakeBridge(null);
    const client = createClient(() => bridge);
    const heard: string[] = [];
    let offLast = () => {};
    let added = false;
    client.on('settings.changed', (payload) => {
      heard.push(`first ${payload.resolvedTheme}`);
      offLast(); // removes the third during this delivery
      if (!added) {
        added = true;
        client.on('settings.changed', (later) => heard.push(`added ${later.resolvedTheme}`));
      }
    });
    client.on('settings.changed', (payload) => heard.push(`second ${payload.resolvedTheme}`));
    offLast = client.on('settings.changed', (payload) => heard.push(`third ${payload.resolvedTheme}`));
    deliver('settings.changed', LIGHT);
    deliver('settings.changed', { ...LIGHT, resolvedTheme: 'dark' });
    expect(heard).toEqual(['first light', 'second light', 'third light', 'first dark', 'second dark', 'added dark']);
  });

  it('freezes what it delivers in a dev or test build and in an e2e launch the preload marks, and nowhere else', () => {
    expect(freezesDelivered(true, {})).toBe(true); // vitest, the dev server
    expect(freezesDelivered(false, { __maws_freezeEvents: true })).toBe(true); // an e2e launch of any build
    expect(freezesDelivered(false, {})).toBe(false); // a packaged app; a measured scene's launch
    expect(freezesDelivered(false, { __maws_freezeEvents: 'true' })).toBe(false);
  });

  it('pre-scans a batch of deltas alone for a session nobody declared, and validates it zero times, running no listener', () => {
    const { bridge, deliver } = fakeBridge(null);
    const client = createClient(() => bridge);
    const ofX = vi.fn();
    const asks = vi.fn();
    client.onSessionEvents({ appSessionId: X }, ofX);
    client.onSessionEvents({ kinds: ['plugin.ask'] }, asks);
    client.on('settings.changed', () => {});
    const counts = counted(() => {
      deliver('session.eventBatch', batch('app-y', delta(1), delta(2)), LOCAL);
      deliver('session.eventBatch', batch('app-x', delta(3)), LOCAL);
    });
    expect(ofX).toHaveBeenCalledOnce();
    expect(asks).not.toHaveBeenCalled();
    expect(counts).toEqual({
      'ipc.in.session.eventBatch': 2,
      'ipc.prescan.session.eventBatch': 2,
      'ipc.validate.session.eventBatch': 1,
      'ipc.listener.session.eventBatch': 1,
      // per session, for the counted scene: its batches of deltas alone, and what they cost past the pre-scan
      'ipc.deltas.prescan#app-y': 1,
      'ipc.deltas.prescan#app-x': 1,
      'ipc.deltas.validate#app-x': 1,
      'ipc.deltas.listener#app-x': 1,
    });
  });
});
