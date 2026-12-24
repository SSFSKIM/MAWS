import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createHostRuntime, type HostEmit, type HostPort } from '@shared/host/runtime';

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
  });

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
