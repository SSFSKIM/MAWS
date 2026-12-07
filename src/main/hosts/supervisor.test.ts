import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createHostRuntime, type HostEmit, type HostPort } from '@shared/host/runtime';
import { captureConsole } from '../../../test/support/console-capture';

// Electron is faked. A fork returns a child that spawns when the test says so; a MessageChannelMain is a pair of
// ports delivering to each other on a microtask, like the real ones. The real host runtime serves the port a child
// receives with its hello, so both ends of the host protocol are exercised together.
const electron = vi.hoisted(() => {
  type Listener = (event: { data: unknown }) => void;
  // Like a real MessagePort, a message posted before anyone listens on the other end waits for its first listener.
  class FakePort {
    peer: FakePort | null = null;
    listeners: Listener[] = [];
    backlog: unknown[] = [];
    closed = false;
    on(_event: 'message', listener: Listener) {
      this.listeners.push(listener);
      const waiting = this.backlog.splice(0);
      if (waiting.length > 0) queueMicrotask(() => waiting.forEach((data) => this.deliver(data)));
      return this;
    }
    deliver(data: unknown) {
      if (this.closed) return;
      if (this.listeners.length === 0) this.backlog.push(data);
      else this.listeners.forEach((l) => l({ data }));
    }
    postMessage(data: unknown) {
      const peer = this.peer;
      if (this.closed || !peer) return;
      const copy = structuredClone(data);
      queueMicrotask(() => peer.deliver(copy));
    }
    start() {}
    close() {
      this.closed = true;
    }
  }
  class FakeChild {
    pid: number | undefined = undefined;
    hello: { message: unknown; port: FakePort } | null = null;
    killed = false;
    private handlers = new Map<string, ((...args: unknown[]) => void)[]>();
    stdout = null;
    stderr = null;
    constructor(
      public modulePath: string,
      public args: string[],
      public options: Record<string, unknown>,
    ) {}
    on(event: string, handler: (...args: unknown[]) => void) {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
      return this;
    }
    fire(event: string, ...args: unknown[]) {
      this.handlers.get(event)?.forEach((h) => h(...args));
    }
    postMessage(message: unknown, transfer: FakePort[] = []) {
      this.hello = { message, port: transfer[0] };
    }
    spawn(pid: number) {
      this.pid = pid;
      this.fire('spawn');
    }
    exit(code = 1) {
      this.pid = undefined;
      this.fire('exit', code);
    }
    kill() {
      this.killed = true;
      queueMicrotask(() => this.exit(0));
      return true;
    }
  }
  const forks: FakeChild[] = [];
  const app = { isPackaged: false };
  return { FakePort, FakeChild, forks, app };
});

vi.mock('electron', () => ({
  app: electron.app,
  utilityProcess: {
    fork: (modulePath: string, args: string[], options: Record<string, unknown>) => {
      const child = new electron.FakeChild(modulePath, args, options);
      electron.forks.push(child);
      return child;
    },
  },
  MessageChannelMain: class {
    port1 = new electron.FakePort();
    port2 = new electron.FakePort();
    constructor() {
      this.port1.peer = this.port2;
      this.port2.peer = this.port1;
    }
  },
}));

import { engineHostSettled } from '../../services/sessions/service-register';
import { createHostSupervisor, RESYNC_BOUND_MS, type HostSupervisor } from './supervisor';
import { hostEventToWindows } from './window-events'; // P5 O17 M9b

const HOSTS = {
  'engine-host': { modulePath: '/out/main/engine-host.js', serviceName: 'maws-engine-host' },
  'pty-host': { modulePath: '/out/main/pty-host.js', serviceName: 'maws-pty-host' },
} as const;

const forksOf = (serviceName: string) => electron.forks.filter((c) => c.options.serviceName === serviceName);
const latest = (serviceName: string) => forksOf(serviceName).at(-1)!;
const flush = () => vi.advanceTimersByTimeAsync(0);

// Plays the host: serves the port the child was handed with its hello, with the real runtime.
function serve(child: InstanceType<typeof electron.FakeChild>, register: Parameters<typeof createHostRuntime>[0]) {
  expect(child.hello?.message).toEqual({ t: 'hello' });
  createHostRuntime(register).serve(child.hello!.port as unknown as HostPort);
}

// Posts a raw message from the host's end of a child's port.
const fromHost = (child: InstanceType<typeof electron.FakeChild>, message: unknown) => child.hello!.port.postMessage(message);

const PING = (pid: number) => ({ pid, uptimeMs: 1, hostVersion: 'test' });

let emit: Mock<(name: string, payload: unknown) => boolean>;
let supervisor: HostSupervisor;

beforeEach(() => {
  vi.useFakeTimers();
  vi.restoreAllMocks();
  electron.forks.length = 0;
  emit = vi.fn<(name: string, payload: unknown) => boolean>(() => true);
  supervisor = createHostSupervisor({ hosts: HOSTS, emit });
});

afterEach(() => {
  supervisor.stop();
  vi.useRealTimers();
});

// Starts both hosts and brings them to ready with the given pids, each serving a ping.
async function startReady(enginePid = 101, ptyPid = 202) {
  void supervisor.start();
  const engine = latest('maws-engine-host');
  const pty = latest('maws-pty-host');
  serve(engine, (on) => on('engine.ping', async () => PING(enginePid)));
  serve(pty, (on) => on('pty.ping', async () => PING(ptyPid)));
  engine.spawn(enginePid);
  pty.spawn(ptyPid);
  await flush();
  return { engine, pty };
}

describe('host supervisor', () => {
  it('forks nothing when start() follows stop(), and settles at once (will-quit racing activate)', async () => {
    supervisor.stop();
    await expect(supervisor.start()).resolves.toBeUndefined();
    expect(electron.forks).toHaveLength(0);
    await expect(supervisor.dispatch('engine-host', 'engine.ping', undefined)).resolves.toMatchObject({
      ok: false,
      error: { code: 'host_unavailable' },
    });
  });

  it('reports starting, then ready with the pid, on every transition with a rising revision', async () => {
    const seen: unknown[] = [];
    supervisor.onState('engine-host', (state) => seen.push(state));
    expect(supervisor.snapshot('engine-host')).toEqual({ state: 'starting', pid: null, restarts: 0, revision: 0 });
    await startReady(101);
    expect(supervisor.snapshot('engine-host')).toEqual({ state: 'ready', pid: 101, restarts: 0, revision: 1 });
    expect(seen).toEqual([{ state: 'ready', pid: 101, restarts: 0, revision: 1 }]);
  });

  it('dispatches a command to its owner and answers the host’s reply', async () => {
    await startReady(101, 202);
    await expect(supervisor.dispatch('engine-host', 'engine.ping', undefined)).resolves.toEqual({ ok: true, value: PING(101) });
    await expect(supervisor.dispatch('pty-host', 'pty.ping', undefined)).resolves.toEqual({ ok: true, value: PING(202) });
  });

  it('answers unknown_command when the host does not know the name', async () => {
    await startReady();
    await expect(supervisor.dispatch('engine-host', 'nope.thing' as never, undefined)).resolves.toMatchObject({
      ok: false,
      error: { code: 'unknown_command' },
    });
  });

  it('logs and drops a response for an unknown id, and a malformed message', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { engine } = await startReady();
    fromHost(engine, { t: 'res', id: 'never-asked', ok: true, value: 1 });
    fromHost(engine, { t: 'wibble' });
    await flush();
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls[0].join(' ')).toContain('never-asked');
    await expect(supervisor.dispatch('engine-host', 'engine.ping', undefined)).resolves.toMatchObject({ ok: true });
  });

  it('answers internal when the host replies with an output the command’s schema refuses', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    void supervisor.start();
    const engine = latest('maws-engine-host');
    engine.hello!.port.on('message', ({ data }) => {
      const req = data as { id: string };
      fromHost(engine, { t: 'res', id: req.id, ok: true, value: { pid: 'not a number' } });
    });
    engine.spawn(5);
    await expect(supervisor.dispatch('engine-host', 'engine.ping', undefined)).resolves.toMatchObject({
      ok: false,
      error: { code: 'internal' },
    });
  });

  it('fails a request the host never answers with timeout after 10 s', async () => {
    void supervisor.start();
    latest('maws-engine-host').spawn(5); // spawned, but nobody serves the port
    const reply = supervisor.dispatch('engine-host', 'engine.ping', undefined);
    await vi.advanceTimersByTimeAsync(9_999);
    let settled = false;
    void reply.then(() => (settled = true));
    await flush();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(reply).resolves.toMatchObject({ ok: false, error: { code: 'timeout' } });
  });

  // P5 O1 M6: an event outside the registry is a newer build's, dropped with one line per name
  it('relays host events to the renderer and drops events outside the registry, logged once per name', async () => {
    const error = vi.spyOn(console, 'error');
    const warn = captureConsole('warn', /^\[hosts\] dropped pty-host's event/);
    const { pty } = await startReady();
    const data = new Uint8Array([104, 105]);
    fromHost(pty, { t: 'evt', name: 'pty.data', payload: { ptyId: 'p1', offset: 0, data } });
    fromHost(pty, { t: 'evt', name: 'nope.thing', payload: {} });
    fromHost(pty, { t: 'evt', name: 'nope.thing', payload: {} });
    await flush();
    expect(emit).toHaveBeenCalledExactlyOnceWith('pty.data', { ptyId: 'p1', offset: 0, data });
    expect(warn.lines()).toEqual(["[hosts] dropped pty-host's event nope.thing: not in this build's event registry (logged once per name)"]);
    expect(error).not.toHaveBeenCalled();
  });

  // P5 O1 M6: what a host sends is read tolerantly, so a newer build's fields are dropped before the renderer sees them
  it('drops the fields this build does not know from an event, an output and the envelope, each logged once', async () => {
    const warn = captureConsole('warn', /^\[hosts\] dropped /);
    void supervisor.start();
    const pty = latest('maws-pty-host'); // played by hand: a newer build's runtime would answer what this one refuses
    const requests: { t: string; id: string }[] = [];
    pty.hello!.port.on('message', ({ data }) => void requests.push(data as { t: string; id: string }));
    pty.spawn(202);
    await flush();
    const data = new Uint8Array([104, 105]);
    fromHost(pty, { t: 'evt', name: 'pty.data', payload: { ptyId: 'p1', offset: 0, data, newer: 1 }, newerEnvelope: true });
    fromHost(pty, { t: 'evt', name: 'pty.data', payload: { ptyId: 'p1', offset: 2, data, newer: 2 } });
    await flush();
    expect(emit.mock.calls).toEqual([
      ['pty.data', { ptyId: 'p1', offset: 0, data }],
      ['pty.data', { ptyId: 'p1', offset: 2, data }],
    ]);
    const reply = supervisor.dispatch('pty-host', 'pty.ping', undefined);
    await flush();
    const request = requests.find((message) => message.t === 'req')!;
    fromHost(pty, { t: 'res', id: request.id, ok: true, value: { ...PING(202), newerOutput: 'x' } });
    await expect(reply).resolves.toEqual({ ok: true, value: PING(202) });
    expect(warn.lines()).toEqual([
      '[hosts] dropped newerEnvelope from envelope evt, a field this build does not know (logged once per message and path)',
      '[hosts] dropped newer from event pty.data, a field this build does not know (logged once per message and path)',
      '[hosts] dropped newerOutput from the output of pty.ping, a field this build does not know (logged once per message and path)',
    ]);
  });

  // E10: a host with a resync (the engine host) is told ready once main has pulled what it needs (X13)
  describe('the resync and the ready line', () => {
    const BROKER = { appSessionId: 'app-1', items: [] } as never;

    function serveEngine(pid: number) {
      const engine = latest('maws-engine-host');
      let hostEmit!: HostEmit;
      serve(engine, (on, e) => {
        on('engine.ping', async () => PING(pid));
        hostEmit = e;
      });
      engine.spawn(pid);
      return { engine, emit: (...args: Parameters<HostEmit>) => hostEmit(...args) };
    }

    it('says ready without the resync past RESYNC_BOUND_MS, and after a resync that failed', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      supervisor.setResync('engine-host', () => new Promise<void>(() => {}));
      void supervisor.start();
      latest('maws-pty-host').spawn(202);
      const engine = serveEngine(101);
      await vi.advanceTimersByTimeAsync(RESYNC_BOUND_MS - 1);
      expect(engine.emit('session.brokerItems', BROKER)).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(engine.emit('session.brokerItems', BROKER)).toBe(true);
      expect(log.mock.calls.flat().join(' ')).toContain('resync took longer');

      supervisor.setResync('engine-host', async () => {
        throw new Error('the resync broke');
      });
      engine.engine.exit(1);
      await vi.advanceTimersByTimeAsync(500);
      const next = serveEngine(303);
      await flush();
      expect(next.emit('session.brokerItems', BROKER)).toBe(true);
      expect(log.mock.calls.flat().join(' ')).toContain('resync failed');
    });

    // E10: the session service's boot forgets stale bootstrap ids, whose `session.forgotten` retires their attention: it
    // waits for the host to stream, so that event reaches main
    it('streaming() holds from the ready line until the host leaves ready; engineHostSettled waits for it, or for crashed', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      let release!: () => void;
      supervisor.setResync('engine-host', () => new Promise<void>((resolve) => (release = resolve)));
      void supervisor.start();
      latest('maws-pty-host').spawn(202);
      const engine = serveEngine(101);
      await flush();
      expect(supervisor.snapshot('engine-host').state).toBe('ready');
      expect(supervisor.streaming('engine-host')).toBe(false);
      let settled = false;
      void engineHostSettled(supervisor).then(() => (settled = true));
      await flush();
      expect(settled).toBe(false); // ready, but still pulled from
      release();
      await flush();
      expect(supervisor.streaming('engine-host')).toBe(true);
      expect(settled).toBe(true);
      await expect(engineHostSettled(supervisor)).resolves.toBeUndefined(); // already streaming: at once

      engine.engine.exit(137);
      expect(supervisor.streaming('engine-host')).toBe(false);
      let again = false;
      void engineHostSettled(supervisor).then(() => (again = true));
      await flush();
      expect(again).toBe(true); // crashed settles it (the session service answers host_unavailable rather than hang)
    });

    it('at RESYNC_BOUND_MS aborts the resync (reason bound) before the ready line, then fires onStreaming', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      let signal!: AbortSignal;
      supervisor.setResync('engine-host', (_dispatch, s) => ((signal = s), new Promise<void>(() => {})));
      const streaming = vi.fn();
      supervisor.onStreaming('engine-host', streaming);
      void supervisor.start();
      latest('maws-pty-host').spawn(202);
      serveEngine(101);
      await vi.advanceTimersByTimeAsync(RESYNC_BOUND_MS);
      expect(signal.aborted).toBe(true);
      expect(signal.reason).toBe('bound');
      expect(streaming).toHaveBeenCalledOnce();
    });
  });

  it('fails a request made before start() at once, as before (requests are held only once the hosts are starting)', async () => {
    await expect(supervisor.dispatch('engine-host', 'engine.ping', undefined)).resolves.toMatchObject({
      ok: false,
      error: { code: 'host_unavailable' },
    });
  });

  // C3 start: main-side subscription to validated host events (wave-2 ledger (b); C3's attention service, C4's index)
  it('onEvent hands each validated host event to its listeners by name, after relaying it, until unsubscribed', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { pty } = await startReady();
    const seen: unknown[] = [];
    const exits: unknown[] = [];
    const off = supervisor.onEvent('pty.data', (payload) => seen.push(payload));
    supervisor.onEvent('pty.exit', (payload) => exits.push(payload));
    supervisor.onEvent('pty.data', () => {
      throw new Error('a faulty listener');
    });
    const hi = { ptyId: 'p1', offset: 0, data: new Uint8Array([104, 105]) };
    emit.mockImplementation((_name, payload) => (payload as { offset: number }).offset !== 1); // main's emit refusing one
    fromHost(pty, { t: 'evt', name: 'pty.data', payload: hi });
    fromHost(pty, { t: 'evt', name: 'pty.data', payload: { ...hi, offset: 1 } });
    fromHost(pty, { t: 'evt', name: 'pty.data', payload: { ptyId: 'p1', data: 'invalid' } }); // P5 O1 M6: refused by the supervisor's own read
    await flush();
    expect(seen).toEqual([hi]);
    expect(exits).toEqual([]);
    expect(emit).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('pty.data'), expect.any(Error));
    expect(log).toHaveBeenCalledWith("[hosts] dropped pty-host's invalid pty.data", expect.any(Array));
    off();
    fromHost(pty, { t: 'evt', name: 'pty.data', payload: { ...hi, offset: 2 } });
    await flush();
    expect(seen).toHaveLength(1);
  });
  // C3 end

  // P5 O17 M9b fix wave: main's relay keeps mawsd's request to the app's tab engine off the windows (it carries a remote
  // person's keys and text), while main's listeners still hear it; any other event goes to the windows as before
  it('relays through hostEventToWindows: browserEngine.request to main alone, another event to the windows and main', async () => {
    supervisor.stop();
    supervisor = createHostSupervisor({ hosts: HOSTS, emit: hostEventToWindows(emit as never) });
    const { engine } = await startReady();
    const requests: unknown[] = [];
    supervisor.onEvent('browserEngine.request', (payload) => requests.push(payload));
    const request = { id: 'q1', appSessionId: 'app-1', operation: { op: 'inventory' } };
    fromHost(engine, { t: 'evt', name: 'browserEngine.request', payload: request });
    await flush();
    expect(requests).toEqual([request]);
    expect(emit.mock.calls.map(([name]) => name)).not.toContain('browserEngine.request');
    // any other event: to the windows, their answer the relay's
    const exit = { ptyId: 'p1', exitCode: 0, signal: null };
    emit.mockReturnValueOnce(false);
    expect(hostEventToWindows(emit as never)('pty.exit', exit as never)).toBe(false);
    expect(emit).toHaveBeenLastCalledWith('pty.exit', exit);
  });

  it('counts only the exits of the last sixty seconds', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { engine } = await startReady(10);
    engine.exit();
    await vi.advanceTimersByTimeAsync(500);
    latest('maws-engine-host').spawn(11);
    await vi.advanceTimersByTimeAsync(30_000);
    latest('maws-engine-host').exit();
    await vi.advanceTimersByTimeAsync(2_000);
    latest('maws-engine-host').spawn(12);
    await vi.advanceTimersByTimeAsync(40_000); // the first exit is now more than sixty seconds old
    latest('maws-engine-host').exit(); // two exits in the window: restarted, after the third step (5 s)
    await vi.advanceTimersByTimeAsync(4_999);
    expect(forksOf('maws-engine-host')).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(forksOf('maws-engine-host')).toHaveLength(4);
    expect(supervisor.snapshot('engine-host')).toMatchObject({ state: 'restarting', restarts: 3 });
  });
});
