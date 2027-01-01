import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { addressOf, bareOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { nameMachines } from './busy';
import { createClient, guardLaunches, onCommandRefused } from './client';
import { collectCounts } from '@shared/perf/counters';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { record } from '../../../../test/support/builders';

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

  // P5 O6 M2 (OX2): the page holds only addresses; the client lowers what goes out, routes it, and lifts what comes back.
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
    expect(await ask('library.list: machine studio did not answer within 10 s', OTHER)).toMatchObject({ message: 'studio was too busy to answer' }); // the link's own
    expect(await ask('machine studio did not answer library.list within 10 s', OTHER)).toMatchObject({ message: 'studio was too busy to answer' });
    expect(await ask('GitHub did not answer in time')).toMatchObject({ message: 'GitHub did not answer in time' });
    expect(await ask('machine did not answer library.list within 10 s', LOCAL, 'internal')).toMatchObject({ message: 'machine did not answer library.list within 10 s' });
  });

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

    // RW6: main's record of the message is between the window and the command, and nothing else of the command changes:
    // main lowers the session itself, the guard may hold it back, a refusal is heard as the command's own
    it('sends a message by its record as the command it names: guarded, its refusal heard, its answer checked and lifted as that command’s', async () => {
      const ID = '00000000-0000-4000-8000-000000000001';
      const asked = { id: ID, press: 1, name: 'session.send' as const, input: { appSessionId: B, content: 'hi' } };
      const sent = { messageUuid: null, disposition: 'sent', queueId: 'q-1' };
      const { bridge } = fakeBridge({ ok: true, value: { ok: true, value: sent } });
      expect(await createClient(() => bridge).invoke('intent.send', asked)).toEqual({ ok: true, value: { ok: true, value: sent } });
      expect(bridge.invoke).toHaveBeenCalledExactlyOnceWith('intent.send', asked, LOCAL);
      const heard = vi.fn();
      const offHeard = onCommandRefused(heard);
      const error = { code: 'internal', message: 'Not sent: Studio doesn’t answer' };
      const { bridge: refusing } = fakeBridge({ ok: true, value: { ok: false, error } });
      expect(await createClient(() => refusing).invoke('intent.send', asked)).toEqual({ ok: true, value: { ok: false, error } });
      offHeard();
      expect(heard).toHaveBeenCalledExactlyOnceWith('session.send', error, OTHER, asked.input);
      const { bridge: malformed } = fakeBridge({ ok: true, value: { ok: true, value: { messageUuid: 7 } } });
      expect(await createClient(() => malformed).invoke('intent.send', asked)).toMatchObject({ ok: true, value: { ok: false, error: { code: 'invalid_output' } } });
      const held = { code: 'internal' as const, message: 'Its terminal runs it' };
      const offGuard = guardLaunches((name) => (name === 'session.send' ? Promise.resolve(held) : null));
      const { bridge: guarded } = fakeBridge({ ok: true, value: { ok: true, value: sent } });
      expect(await createClient(() => guarded).invoke('intent.send', asked)).toEqual({ ok: false, error: held });
      offGuard();
      expect(guarded.invoke).not.toHaveBeenCalled();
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

    it('sends when the person pressed with a later step of that press, to another machine only', async () => {
      const { bridge } = fakeBridge({ ok: true, value: { outcome: 'delivering' } });
      const client = createClient(() => bridge);
      const messageUuid = '55555555-5555-4555-8555-555555555555';
      await client.invoke('session.steer.sendNow', { appSessionId: B, messageUuid }, { pressedAt: 1000 });
      expect(bridge.invoke).toHaveBeenLastCalledWith('session.steer.sendNow', { appSessionId: 'app-2', messageUuid }, { machine: OTHER, pressedAt: 1000 });
      await client.invoke('session.steer.sendNow', { appSessionId: A, messageUuid }, { pressedAt: 1000 });
      expect(bridge.invoke).toHaveBeenLastCalledWith('session.steer.sendNow', { appSessionId: bareOf(A), messageUuid }, LOCAL);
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

    it('sends a machine-wide command to the local machine unless its options name another', async () => {
      const { bridge } = fakeBridge({ ok: true, value: LIGHT });
      const client = createClient(() => bridge);
      await client.invoke('settings.get', undefined);
      await client.invoke('settings.get', undefined, { machine: OTHER });
      expect(bridge.invoke.mock.calls.map((call) => call[2])).toEqual([LOCAL, OTHER]);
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
