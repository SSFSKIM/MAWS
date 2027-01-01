// P5 O2 M3: the host supervisor's core in a plain Node process (no Electron, which this file never mocks), and what a
// relay (`mawsd`, M5) needs of it: an external ready line, the recycle, on-demand hosts, the relayed transport,
// the build policies, the start strategies, a pty host's death, and private paths. Each host is a stand-in served by the
// real socket layer and runtime on a real Unix socket (test/support/fake-supervisor.ts), with fake pids.
import { EventEmitter } from 'node:events';
import { mkdtempSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import type { SpawnOptions } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeProfile, FakeProcesses, FakeSupervisor, type FakeProfile, type FakeSupervisorOptions } from '../../../test/support/fake-supervisor';
import type { CommandName, CommandResult, HostState } from '../ipc/schema';
import { createHostRuntime, type HostEmit } from './runtime';
import { SOCKET_PROTOCOL } from './socket-protocol';
import { createHostSupervisor, REQUEST_TIMEOUT_MS, type HostOwner, type HostSpec, type HostSupervisor, type HostSupervisorOptions } from './host-supervisor';
import type { DetachedTransportOptions, HostFiles } from './detached-transport';

const TIMING = { connectTimeoutMs: 200, helloTimeoutMs: 150, startTimeoutMs: 1_200, pidPollMs: 20, waitRetryMs: 80, killGraceMs: 60 };
const BACKOFF = [30, 60, 90] as const;
const ITEMS = { appSessionId: 'app-1', items: [] } as never;

const until = (check: () => boolean, timeout = 3_000) => vi.waitFor(() => expect(check()).toBe(true), { timeout, interval: 5 });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeCandidate extends EventEmitter {
  unref = vi.fn();
  constructor(
    readonly pid: number,
    readonly command: string,
    readonly args: string[],
    readonly options: SpawnOptions,
  ) {
    super();
  }
}

let profile: FakeProfile;
let processes: FakeProcesses;
let fakes: FakeSupervisor[];
let candidates: FakeCandidate[];
let onSpawn: (candidate: FakeCandidate) => void;
let spawn: ReturnType<typeof vi.fn<(command: string, args: string[], options: SpawnOptions) => FakeCandidate>>;
let emitted: [string, unknown][];
let logs: string[];
let made: HostSupervisor[];

beforeEach(() => {
  profile = fakeProfile('maws-hs-');
  processes = new FakeProcesses();
  fakes = [];
  candidates = [];
  emitted = [];
  logs = [];
  made = [];
  onSpawn = (candidate) => void startFake({ pid: candidate.pid });
  spawn = vi.fn((command: string, args: string[], options: SpawnOptions) => {
    const candidate = new FakeCandidate(processes.newPid(), command, args, options);
    candidates.push(candidate);
    queueMicrotask(() => onSpawn(candidate));
    return candidate;
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  for (const supervisor of made) supervisor.stop();
  for (const fake of fakes) await fake.die();
  vi.restoreAllMocks();
  profile.dispose();
});

async function startFake(options: Partial<FakeSupervisorOptions> = {}, at: FakeProfile = profile): Promise<FakeSupervisor> {
  const fake = new FakeSupervisor(at, processes, { pid: options.pid ?? processes.newPid(), ...options });
  fakes.push(fake);
  return fake.start();
}

function detachedOptions(extra: Partial<DetachedTransportOptions> = {}): Partial<Omit<DetachedTransportOptions, 'modulePath'>> {
  return { spawn: spawn as never, ...processes.deps, timing: TIMING, log: (line) => void logs.push(line), ...extra };
}

function makeSupervisor(hosts: Partial<Record<HostOwner, Partial<HostSpec>>> = { 'engine-host': {} }, options: Partial<HostSupervisorOptions> = {}): HostSupervisor {
  const specs = Object.fromEntries(
    Object.entries(hosts).map(([owner, spec]) => [owner, { modulePath: profile.modulePath, serviceName: `maws-${owner}`, transport: 'detached' as const, ...spec }]),
  );
  const supervisor = createHostSupervisor({
    hosts: specs,
    emit: ((name: string, payload: unknown) => (emitted.push([name, payload]), true)) as never,
    restartBackoffMs: BACKOFF,
    userData: () => profile.userData,
    packaged: () => false,
    detached: detachedOptions(),
    ...options,
  });
  made.push(supervisor);
  return supervisor;
}

const states = (supervisor: HostSupervisor, owner: HostOwner = 'engine-host') => {
  const seen: HostState[] = [];
  supervisor.onState(owner, (state) => void seen.push(state));
  return seen;
};
const ping = (supervisor: HostSupervisor) => supervisor.dispatch('engine-host', 'engine.ping', undefined);
const heard = (name: string) => emitted.filter(([n]) => n === name).length;

// A second host's files beside the supervisor's, as `mawsd`'s pty host has its own directory.
function siblingProfile(name: string): FakeProfile {
  const dir = join(profile.root, name);
  return { ...profile, dir, socketPath: join(dir, 'host.sock') };
}
const filesOf = (at: FakeProfile): HostFiles => ({ dir: at.dir, lock: 'host.lock', token: 'host.token', socket: at.socketPath, log: 'host.log' });

describe('a local edit of a Space’s instructions', () => {
  it.each([true, false])('sends the comparison only if the serving host supports it (engine.spaces: %s)', async (supports) => {
    const received: unknown[] = [];
    await startFake({
      capabilities: supports ? ['engine.spaces'] : [],
      register: on => on('spaces.setInstructions', async input => { received.push(input); }),
    });
    const supervisor = makeSupervisor();
    await supervisor.start();
    const plain = { spaceId: '8abb3237-50cf-463b-9b96-63392af41256', text: 'Use metres.' };
    const checked = { ...plain, expectedDigest: 'a'.repeat(64) };
    expect(await supervisor.dispatch('engine-host', 'spaces.setInstructions', checked)).toMatchObject({ ok: true });
    expect(received).toEqual([supports ? checked : plain]);
  });
});

describe('an external ready line (readyBy: external)', () => {
  it('runs no resync and sends no ready until sayReady: no burst before it, the stream after it', async () => {
    const fake = await startFake();
    const supervisor = makeSupervisor({ 'engine-host': { readyBy: 'external' } });
    const resync = vi.fn(async () => {});
    supervisor.setResync('engine-host', resync);
    const streamed = vi.fn();
    supervisor.onStreaming('engine-host', streamed);
    await supervisor.start();
    expect(supervisor.snapshot('engine-host').state).toBe('ready');
    await expect(ping(supervisor)).resolves.toMatchObject({ ok: true }); // requests are served before the ready line
    await sleep(40);
    expect(fake.emit('session.brokerItems', ITEMS)).toBe(false); // the host holds its events: no client said ready
    expect(resync).not.toHaveBeenCalled();
    expect(streamed).not.toHaveBeenCalled();
    supervisor.sayReady('engine-host');
    await until(() => fake.emit('session.brokerItems', ITEMS));
    await until(() => heard('session.brokerItems') === 1);
    expect(streamed).toHaveBeenCalledOnce();
    expect(supervisor.streaming('engine-host')).toBe(true);
  });

  it('a sayReady with no connection served is said on the next one, after the held requests', async () => {
    const supervisor = makeSupervisor({ 'engine-host': { readyBy: 'external' } });
    onSpawn = () => {}; // nothing answers yet
    void supervisor.start();
    const answered = ping(supervisor);
    supervisor.sayReady('engine-host');
    expect(supervisor.streaming('engine-host')).toBe(false);
    const fake = await startFake({ pid: candidates[0]!.pid });
    await expect(answered).resolves.toMatchObject({ ok: true, value: { pid: fake.pid } });
    await until(() => fake.emit('session.brokerItems', ITEMS));
    expect(supervisor.streaming('engine-host')).toBe(true);
  });
});

describe('recycle', () => {
  it('drains the old connection (a line the host wrote before it saw the end still arrives), then reconnects at once with no crash count, sending the held requests', async () => {
    const fake = await startFake();
    const supervisor = makeSupervisor();
    const seen = states(supervisor);
    const raw: { name: string; payload: unknown }[] = [];
    supervisor.onRaw('engine-host', (message) => void raw.push(message));
    await supervisor.start();
    await until(() => fake.emit('session.brokerItems', ITEMS)); // ready: the host streams
    await until(() => raw.length > 0);
    await sleep(20);
    raw.length = 0;
    const order: string[] = [];
    const recycled = supervisor.recycle('engine-host', { drained: () => void order.push('drained') }).then(() => void order.push('welcomed'));
    expect(fake.emit('session.brokerItems', { appSessionId: 'app-late', items: [] } as never)).toBe(true); // written before the host read the end
    const held = ping(supervisor); // held for the fresh connection
    expect(supervisor.snapshot('engine-host').state).toBe('restarting');
    await recycled;
    expect(order).toEqual(['drained', 'welcomed']);
    expect(raw).toEqual([{ name: 'session.brokerItems', payload: { appSessionId: 'app-late', items: [] } }]);
    expect(emitted.at(-1)).toEqual(['session.brokerItems', { appSessionId: 'app-late', items: [] }]);
    await expect(held).resolves.toMatchObject({ ok: true, value: { pid: fake.pid } });
    expect(fake.connections).toHaveLength(2);
    expect(spawn).not.toHaveBeenCalled();
    expect(supervisor.snapshot('engine-host')).toMatchObject({ state: 'ready', pid: fake.pid, restarts: 0 });
    expect(supervisor.facts('engine-host').lastExit).toBeNull();
    expect(seen.map((s) => s.state)).toEqual(['ready', 'restarting', 'ready']);
  });

  // M5 review: a quit's departure recycles a host a stop-all (or exit now) is ending; it must park, not reconnect
  for (const asked of ['stop-all', 'exit now'] as const) {
    it(`of an on-demand host asked to exit (${asked}): drains in order, reconnects nothing, parks and resolves`, async () => {
      onSpawn = (candidate) => void startFake({ pid: candidate.pid, onExitNow: () => {} }); // the exit comes 100 ms later
      const supervisor = makeSupervisor({ 'engine-host': { onDemand: true } });
      await supervisor.start();
      supervisor.wake('engine-host');
      await until(() => supervisor.snapshot('engine-host').state === 'ready');
      const fake = fakes.at(-1)!;
      if (asked === 'stop-all') supervisor.expectExit('engine-host');
      else supervisor.exitSupervisor('now', 'engine-host');
      setTimeout(() => void fake.die(), 100);
      const order: string[] = [];
      await supervisor.recycle('engine-host', { drained: () => void order.push('drained') }).then(() => void order.push('settled'));
      expect(order).toEqual(['drained', 'settled']);
      await until(() => supervisor.parked('engine-host'));
      await sleep(200);
      expect(spawn).toHaveBeenCalledOnce();
      expect(supervisor.parked('engine-host')).toBe(true);
      expect(supervisor.facts('engine-host').lastExit).toBeNull(); // no crash
    });
  }

  it('of an idle-armed host still running: reconnects to it, armed still', async () => {
    const fake = await startFake();
    const supervisor = makeSupervisor({ 'engine-host': { onDemand: true } });
    await supervisor.start();
    await expect(supervisor.adopt('engine-host')).resolves.toBe(true);
    expect(supervisor.expectIdleExit('engine-host')).toBe(true);
    await supervisor.recycle('engine-host');
    expect(supervisor.snapshot('engine-host')).toMatchObject({ state: 'ready', pid: fake.pid });
    expect(supervisor.parked('engine-host')).toBe(false);
    await fake.die(); // its idle exit, on the fresh link
    await until(() => supervisor.parked('engine-host'));
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe('an on-demand host', () => {
  it('is parked from start (nothing spawned), launches at the first request, parks at a deliberate exit, and launches again at wake', async () => {
    const supervisor = makeSupervisor({ 'engine-host': { onDemand: true } });
    await supervisor.start();
    expect(supervisor.parked('engine-host')).toBe(true);
    expect(spawn).not.toHaveBeenCalled();
    await expect(ping(supervisor)).resolves.toMatchObject({ ok: true }); // the request woke it
    expect(spawn).toHaveBeenCalledOnce();
    expect(supervisor.parked('engine-host')).toBe(false);
    const first = fakes[0]!;
    expect(supervisor.exitSupervisor('now')).toBe(true); // the fake exits at once
    await until(() => supervisor.parked('engine-host'));
    await sleep(60);
    expect(spawn).toHaveBeenCalledOnce(); // parked: nothing relaunched it
    expect(supervisor.snapshot('engine-host').state).toBe('restarting'); // what it reports while parked
    expect(processes.alive.has(first.pid)).toBe(false);
    supervisor.wake('engine-host');
    await until(() => supervisor.snapshot('engine-host').state === 'ready');
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(supervisor.snapshot('engine-host').pid).toBe(fakes[1]!.pid);
  });

  it('adopt connects to a live lock holder with no spawn; with none answering it spawns nothing and stays parked', async () => {
    const supervisor = makeSupervisor({ 'engine-host': { onDemand: true } });
    await supervisor.start();
    await expect(supervisor.adopt('engine-host')).resolves.toBe(false); // no lock at all
    expect(supervisor.parked('engine-host')).toBe(true);
    const silent = await startFake({ answer: 'silent' }); // a live lock holder that never answers
    await expect(supervisor.adopt('engine-host')).resolves.toBe(false);
    expect(supervisor.parked('engine-host')).toBe(true);
    await silent.die();
    const fake = await startFake();
    await expect(supervisor.adopt('engine-host')).resolves.toBe(true);
    expect(supervisor.parked('engine-host')).toBe(false);
    expect(supervisor.snapshot('engine-host')).toMatchObject({ state: 'ready', pid: fake.pid });
    expect(spawn).not.toHaveBeenCalled();
  });

  // P5 O16 M3c fix wave 3c: an adoption's connect lasts until the host's welcome status is answered (the transport asks
  // it before reporting the link), so the host still reads parked meanwhile. A wake, a request or another adoption then
  // joins that connect: a second connection would be another client to the host, which refuses the first `replaced`
  // and, read as a takeover, ends a relay (`mawsd`'s onReplaced)
  it('a wake, a request or an adoption while an adoption’s welcome status is still asked joins it: one connection, no takeover', async () => {
    const status = { asks: 0, release: () => {} };
    const fake = await startFake({
      register: (on) =>
        on('host.supervisorStatus', async () => {
          if (++status.asks === 1) await new Promise<void>((resolve) => (status.release = resolve));
          return fake.status() as never; // not draining (a whole status: the panel fix serves only an answer)
        }),
    });
    const replaced: HostOwner[] = [];
    const supervisor = makeSupervisor({ 'engine-host': { onDemand: true } }, { onReplaced: (owner) => void replaced.push(owner) });
    await supervisor.start();
    const adopted = supervisor.adopt('engine-host');
    await until(() => status.asks === 1);
    const again = supervisor.adopt('engine-host'); // still parked: the transport's adoption joins
    supervisor.wake('engine-host');
    const pinged = ping(supervisor);
    await sleep(100);
    expect(fake.connections, 'no second connection while the first is admitted').toHaveLength(1);
    status.release();
    await expect(adopted).resolves.toBe(true);
    await expect(again).resolves.toBe(true);
    await expect(pinged).resolves.toMatchObject({ ok: true });
    await sleep(100);
    expect(fake.connections).toHaveLength(1);
    expect(replaced).toEqual([]);
    expect(supervisor.snapshot('engine-host')).toMatchObject({ state: 'ready', pid: fake.pid });
    expect(spawn).not.toHaveBeenCalled();
  });

  // RW11 H5: an adoption starts nothing by itself. What is asked while its host is still being asked about (an app's hello,
  // a request) wants a host all the same: it ends at one that works, or is told why there is none, whatever the adoption
  // comes to.
  describe('wanted while its adoption is still asking', () => {
    const COUNTS = 'test.countsAll';
    const adopting = async (fake: Partial<FakeSupervisorOptions> = {}, more: Partial<DetachedTransportOptions> = {}) => {
      const asked: ((live: number | null) => void)[] = [];
      const counted = { capability: COUNTS, live: () => new Promise<number | null>((resolve) => void asked.push(resolve)) };
      const old = await startFake({ buildId: 'older-build', capabilities: [], ...fake });
      const supervisor = makeSupervisor({ 'engine-host': { onDemand: true, detached: detachedOptions({ counted, ...more }) } });
      await supervisor.start();
      const adopted = supervisor.adopt('engine-host');
      return { old, supervisor, adopted, asked };
    };

    it.each([
      ['a hello, then two requests', true],
      ['two requests', false],
    ])('an older one found empty is replaced by one successor, which serves %s', async (_, hello) => {
      const { old, supervisor, asked } = await adopting();
      await until(() => asked.length === 1);
      if (hello) supervisor.wake('engine-host');
      const both = [ping(supervisor), ping(supervisor)];
      await sleep(30);
      asked[0]!(0);
      for (const answer of await Promise.all(both)) expect(answer).toMatchObject({ ok: true, value: { pid: candidates[0]?.pid } });
      expect(old.exits).toEqual(['now']);
      expect(spawn).toHaveBeenCalledOnce();
      expect(supervisor.snapshot('engine-host')).toMatchObject({ state: 'ready', restarts: 0 });
    });

    it('a hello that comes while the empty one is already on its way out gets the successor too', async () => {
      const { old, supervisor, asked } = await adopting({ onExitNow: () => {} }); // told to exit; its end comes later
      await until(() => asked.length === 1);
      asked[0]!(0);
      await until(() => old.exits.length === 1);
      supervisor.wake('engine-host');
      await sleep(60);
      expect(spawn).not.toHaveBeenCalled(); // never two at once
      await old.die();
      await until(() => supervisor.snapshot('engine-host').state === 'ready');
      expect(supervisor.snapshot('engine-host').pid).toBe(candidates[0]!.pid);
    });

    it('an older one found empty with nothing wanted starts no successor', async () => {
      const { old, supervisor, adopted, asked } = await adopting();
      await until(() => asked.length === 1);
      asked[0]!(0);
      await expect(adopted).resolves.toBe(false);
      await sleep(100);
      expect(old.exits).toEqual(['now']);
      expect(spawn).not.toHaveBeenCalled();
      expect(supervisor.parked('engine-host')).toBe(true);
      expect(await ping(supervisor)).toMatchObject({ ok: true, value: { pid: candidates[0]?.pid } });
    });

    it.each([
      ['in which a terminal lives', 1],
      ['which doesn’t say', null],
    ])('an older one %s serves it, and is never asked to exit', async (_, live) => {
      const { old, supervisor, asked } = await adopting();
      await until(() => asked.length === 1);
      supervisor.wake('engine-host');
      const pinged = ping(supervisor);
      asked[0]!(live);
      await expect(pinged).resolves.toMatchObject({ ok: true, value: { pid: old.pid } });
      await sleep(50);
      expect(old.exits).not.toContain('now');
      expect(spawn).not.toHaveBeenCalled();
    });

    it('one that dies meanwhile is followed by a successor', async () => {
      const { old, supervisor, asked } = await adopting();
      await until(() => asked.length === 1);
      const pinged = ping(supervisor);
      await old.die({ keepLock: true });
      expect(await pinged).toMatchObject({ ok: true, value: { pid: candidates[0]?.pid } });
      expect(spawn).toHaveBeenCalledOnce();
    });

    it('one that dies meanwhile with nothing wanted is followed by none, until something is', async () => {
      const { old, supervisor, adopted, asked } = await adopting();
      await until(() => asked.length === 1);
      await old.die({ keepLock: true });
      await expect(adopted).resolves.toBe(false);
      await sleep(100);
      expect(spawn).not.toHaveBeenCalled();
      expect(supervisor.parked('engine-host')).toBe(true);
      expect(await ping(supervisor)).toMatchObject({ ok: true, value: { pid: candidates[0]?.pid } });
    });

    it('one that never says how it stands is told as unreachable, and asked again', async () => {
      let answers = false;
      const old: FakeSupervisor = await startFake({ register: (on) => on('host.supervisorStatus', () => (answers ? Promise.resolve(old.status() as never) : new Promise(() => {}))) });
      const supervisor = makeSupervisor({ 'engine-host': { onDemand: true, detached: detachedOptions({ timing: { ...TIMING, startTimeoutMs: 400 } }) } });
      await supervisor.start();
      const adopted = supervisor.adopt('engine-host');
      await until(() => old.connections.length === 1);
      await sleep(30);
      await expect(ping(supervisor)).resolves.toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
      await expect(adopted).resolves.toBe(false);
      expect(supervisor.facts('engine-host').reason).toBe('held_lock');
      answers = true;
      await until(() => supervisor.snapshot('engine-host').state === 'ready');
      expect(supervisor.snapshot('engine-host').pid).toBe(old.pid);
      expect(old.exits).toEqual([]);
    });

    it.each([0, 1])('a service that ends while it asks leaves the host be; the next one settles it (%i live)', async (live) => {
      const first = await adopting();
      await until(() => first.asked.length === 1);
      first.supervisor.wake('engine-host');
      first.supervisor.stop();
      first.asked[0]!(0);
      await sleep(50);
      expect(first.old.exits).toEqual([]);
      const counted = { capability: COUNTS, live: async () => live };
      const next = makeSupervisor({ 'engine-host': { onDemand: true, detached: detachedOptions({ counted }) } });
      await next.start();
      void next.adopt('engine-host');
      const answer = await ping(next);
      expect(answer).toMatchObject({ ok: true, value: { pid: live ? first.old.pid : candidates[0]!.pid } });
      expect(first.old.exits.includes('now')).toBe(live === 0);
    });
  });

  // the host is not parked yet, its exit still looked at: the wake was nobody's to hear
  it('wanted while the exit it was asked for is still looked at starts again, and doesn’t rest', async () => {
    const fake = await startFake({
      onExitIdle: (self) => {
        for (const socket of self.connections) socket.destroy();
        setTimeout(() => void self.die(), 5 * TIMING.pidPollMs);
      },
    });
    const supervisor = makeSupervisor({ 'engine-host': { onDemand: true } });
    await supervisor.start();
    await expect(supervisor.adopt('engine-host')).resolves.toBe(true);
    supervisor.exitSupervisor('idle', 'engine-host');
    await until(() => supervisor.snapshot('engine-host').state === 'restarting');
    expect(supervisor.parked('engine-host')).toBe(false);
    supervisor.wake('engine-host');
    await until(() => supervisor.snapshot('engine-host').state === 'ready');
    expect(supervisor.snapshot('engine-host').pid).not.toBe(fake.pid);
    // heard once: the next exit rests
    supervisor.exitSupervisor('now', 'engine-host');
    await until(() => supervisor.parked('engine-host'));
    await sleep(60);
    expect(spawn).toHaveBeenCalledOnce();
  });
});

// The panel's sweep#3: a command the daemon runs for main keeps its own completion budget across the host binding.
describe('a request’s deadline', () => {
  it('is its name’s own budget where the host spec gives one, REQUEST_TIMEOUT_MS for every other name', async () => {
    let answer: (value: { stopped: number; forced: number }) => void = () => {};
    await startFake({
      register: (on) => {
        on('host.stopAll', () => new Promise((resolve) => (answer = resolve)));
        on('engine.binaryInfo', () => new Promise(() => {})); // never answered
      },
    });
    const supervisor = makeSupervisor({ 'engine-host': { requestBudgetsMs: { 'host.stopAll': REQUEST_TIMEOUT_MS + 5_000 } } });
    await supervisor.start();
    await until(() => supervisor.snapshot('engine-host').state === 'ready');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); // the host is up: only the requests' timers run from here
    try {
      let budgeted: CommandResult<CommandName> | null = null;
      void supervisor.dispatch('engine-host', 'host.stopAll', { graceMs: 1 }).then((result) => (budgeted = result));
      const other = supervisor.dispatch('engine-host', 'engine.binaryInfo', undefined);
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1_000); // an 11 s stop
      await expect(other).resolves.toMatchObject({ ok: false, error: { code: 'timeout' } });
      expect(budgeted, 'still within its own budget').toBeNull();
      answer({ stopped: 1, forced: 0 });
      vi.useRealTimers();
      await until(() => budgeted !== null);
      expect(budgeted).toEqual({ ok: true, value: { stopped: 1, forced: 0 } });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the relayed transport and the build policies', () => {
  // A relay holds the lock and reflects an incompatible host's refusal; `exit now` makes it replace that host, and the
  // relay itself stays up.
  async function startRelay() {
    const relay = await startFake({ protocol: 99, onExitNow: (self) => void (self.options.protocol = SOCKET_PROTOCOL) });
    return relay;
  }

  it('relayed: after exit now on a refused connection with nothing live, reconnects while the lock holder lives and is welcomed', async () => {
    const relay = await startRelay();
    const supervisor = makeSupervisor({ 'engine-host': { detached: detachedOptions({ relayed: true, buildPolicy: 'serve' }) } });
    await supervisor.start();
    expect(relay.exits).toEqual(['now']);
    expect(supervisor.snapshot('engine-host')).toMatchObject({ state: 'ready', pid: relay.pid });
    expect(processes.alive.has(relay.pid)).toBe(true);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('serve: another build is served, with nothing live or with sessions live, and never asked to exit', async () => {
    const idle = await startFake({ buildId: 'another-build' });
    const supervisor = makeSupervisor({ 'engine-host': { detached: detachedOptions({ buildPolicy: 'serve' }) } });
    await supervisor.start();
    expect(supervisor.snapshot('engine-host')).toMatchObject({ state: 'ready', pid: idle.pid });
    supervisor.stop();
    await idle.die();
    const busy = await startFake({ buildId: 'another-build', counts: { liveSessions: 2, rows: 2 } });
    const again = makeSupervisor({ 'engine-host': { detached: detachedOptions({ buildPolicy: 'serve' }) } });
    await again.start();
    expect(again.snapshot('engine-host')).toMatchObject({ state: 'ready', pid: busy.pid });
    await sleep(40);
    expect([...idle.exits, ...busy.exits]).toEqual([]);
  });
});

describe('the start strategies', () => {
  it('unit: asks the unit once and polls its socket until it answers, spawning nothing', async () => {
    let asked = 0;
    const start = { kind: 'unit' as const, start: async () => void (asked++, setTimeout(() => void startFake(), 100)) };
    const supervisor = makeSupervisor({ 'engine-host': { detached: detachedOptions({ start }) } });
    await supervisor.start();
    expect(supervisor.snapshot('engine-host').state).toBe('ready');
    expect(asked).toBe(1);
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe('a detached pty host’s death', () => {
  const spawnInput = { appSessionId: 'app-1', label: 't1', cwd: '/', cols: 80, rows: 24 };
  async function ptyHost() {
    const at = siblingProfile('pty-host');
    const runtime = createHostRuntime((on) => on('pty.spawn', async () => ({ ptyId: 'pty-1' as never, pid: 4242 }))); // a pty host's
    const fake = await startFake({ runtime }, at);
    const supervisor = makeSupervisor({ 'pty-host': { detached: detachedOptions({ files: filesOf(at), start: { kind: 'none' } }) } });
    await supervisor.start();
    await expect(supervisor.dispatch('pty-host', 'pty.spawn', spawnInput)).resolves.toMatchObject({ ok: true });
    return { fake, supervisor };
  }

  it('a crash (the welcomed pid gone) says pty.exit for every pty it was told of', async () => {
    const { fake } = await ptyHost();
    await fake.die({ keepLock: true });
    await until(() => heard('pty.exit') === 1);
    expect(emitted.find(([name]) => name === 'pty.exit')).toEqual(['pty.exit', { ptyId: 'pty-1', exitCode: null, signal: null }]);
  });

  it('a quiet loss (the pid lives, the link closed) says nothing: the shells live on', async () => {
    const { fake, supervisor } = await ptyHost();
    fake.dropClient();
    await until(() => supervisor.snapshot('pty-host').state === 'ready' && fake.connections.length === 2);
    await sleep(40);
    expect(heard('pty.exit')).toBe(0);
  });
});

describe('private paths (acceptance 9)', () => {
  it('a symlinked host directory is unreachable, with a line naming the path; nothing is spawned into it', async () => {
    const target = mkdtempSync(join(tmpdir(), 'maws-hs-target-'));
    symlinkSync(target, profile.dir);
    try {
      const supervisor = makeSupervisor();
      await supervisor.start();
      expect(supervisor.snapshot('engine-host').state).toBe('crashed');
      expect(logs).toContain(`${profile.dir} is a symlink`);
      expect(spawn).not.toHaveBeenCalled();
    } finally {
      rmSync(target, { recursive: true, force: true });
    }
  });

  it('a socket path that is a symlink is unreachable', async () => {
    const real = await startFake();
    const moved = join(profile.dir, 'real.sock');
    renameSync(profile.socketPath, moved);
    symlinkSync(moved, profile.socketPath);
    const supervisor = makeSupervisor();
    await supervisor.start();
    expect(supervisor.snapshot('engine-host').state).toBe('crashed');
    expect(logs).toContain(`${profile.socketPath} is a symlink`);
    expect(real.connections).toHaveLength(0);
  });
});

// P5 O2 M5: what `mawsd`'s relay needs beyond M3's list: the welcome's facts to reflect, an exit-when-idle it can take
// back, and the replaced loss told apart.
describe('what mawsd reflects and takes back (P5 O2 M5)', () => {
  // P5 O5 M5: the app's cua sockets admit the daemon connected on the machine link, read from this descriptor's peer
  it('servedFd(owner) is the served link\'s socket descriptor until the link goes', async () => {
    const fake = await startFake();
    const supervisor = makeSupervisor();
    expect(supervisor.servedFd('engine-host')).toBeNull();
    await supervisor.start();
    expect(supervisor.servedFd('engine-host')).toEqual(expect.any(Number));
    expect(supervisor.servedFd('engine-host')).toBeGreaterThan(2);
    fake.dropClient();
    await until(() => supervisor.servedFd('engine-host') === null);
  });

  // M5 review: host.exitWhenIdle {armed: true} writes no exit line, so the relay tells the transport it was answered
  it('expectIdleExit: an exit when idle armed by command parks the host when it goes; disarmExit takes it back', async () => {
    const fake = await startFake();
    const supervisor = makeSupervisor({ 'engine-host': { onDemand: true } });
    await supervisor.start();
    await expect(supervisor.adopt('engine-host')).resolves.toBe(true);
    expect(supervisor.expectIdleExit('engine-host')).toBe(true);
    expect(fake.exits).toEqual([]); // nothing written: the command armed it
    await fake.die();
    await until(() => supervisor.parked('engine-host'));
    await sleep(60);
    expect(spawn).not.toHaveBeenCalled();
    await expect(ping(supervisor)).resolves.toMatchObject({ ok: true }); // woken: the spawned one
    expect(spawn).toHaveBeenCalledOnce();
    const next = fakes.at(-1)!;
    expect(supervisor.expectIdleExit('engine-host')).toBe(true);
    expect(supervisor.disarmExit('engine-host')).toBe(true);
    await next.die({ keepLock: true }); // a crash now
    await until(() => spawn.mock.calls.length === 2); // the crash ladder, not a park
    expect(supervisor.parked('engine-host')).toBe(false);
  });

  it('onReplaced tells a relay its host was taken by another client', async () => {
    await startFake();
    const replaced: HostOwner[] = [];
    const supervisor = makeSupervisor({ 'engine-host': {} }, { onReplaced: (owner) => void replaced.push(owner) });
    await supervisor.start();
    const other = makeSupervisor({ 'engine-host': {} }); // a second client takes the supervisor
    await other.start();
    await until(() => replaced.length === 1);
    expect(replaced).toEqual(['engine-host']);
    expect(supervisor.snapshot('engine-host').state).toBe('crashed');
  });
});

// P5 O16 M3b fix wave 2 (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M3): a completion (DRAIN_REPLIES) goes to the
// host that raised its request and never waits for, wakes or launches another; on main's daemon shape, with its
// engine-host link down, it goes by the machine link to `mawsd`'s front, for an app that reads the requests there.
describe('a completion of an engine host’s request', () => {
  const ANSWER = { appSessionId: 'app-1', requestId: 'req-1', result: { ok: false, error: 'closed' } };
  const answers = (seen: unknown[]) => createHostRuntime((on) => on('maws.pane.answer', async (input) => (seen.push(input), { outcome: 'delivered' as const })));

  it('to a parked engine host: host_unavailable at once, nothing spawned, the host still parked', async () => {
    const supervisor = makeSupervisor({ 'engine-host': { onDemand: true } });
    await supervisor.start();
    await expect(supervisor.dispatch('engine-host', 'maws.pane.answer', ANSWER)).resolves.toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    expect(supervisor.completionGone('engine-host', 'maws.pane.answer', ANSWER)).toBe(true);
    expect(supervisor.completionGone('engine-host', 'engine.ping', undefined)).toBe(false); // any other name is a need as before
    await sleep(60);
    expect(spawn).not.toHaveBeenCalled();
    expect(supervisor.parked('engine-host')).toBe(true);
  });

  it('during a recycle: held, and sent on the same host’s fresh link', async () => {
    const seen: unknown[] = [];
    await startFake({ runtime: answers(seen) });
    const supervisor = makeSupervisor();
    await supervisor.start();
    const recycled = supervisor.recycle('engine-host');
    const answered = supervisor.dispatch('engine-host', 'maws.pane.answer', ANSWER);
    await recycled;
    await expect(answered).resolves.toEqual({ ok: true, value: { outcome: 'delivered' } });
    expect(seen).toEqual([ANSWER]);
  });

  it('main’s daemon shape, its engine-host link down: by the machine link, keeping its deadline; any other name waits for the engine host as before', async () => {
    const machineSeen: unknown[] = [];
    const at = siblingProfile('machine');
    await startFake({ runtime: answers(machineSeen) }, at);
    const supervisor = makeSupervisor({ 'engine-host': { onDemand: true }, machine: { detached: detachedOptions({ files: filesOf(at), start: { kind: 'none' } }) } });
    await supervisor.start();
    await until(() => supervisor.snapshot('machine').state === 'ready');
    await expect(supervisor.dispatch('engine-host', 'maws.pane.answer', ANSWER)).resolves.toEqual({ ok: true, value: { outcome: 'delivered' } });
    expect(machineSeen).toEqual([ANSWER]);
    expect(supervisor.completionGone('engine-host', 'maws.pane.answer', ANSWER)).toBe(false); // it has a route
    expect(spawn).not.toHaveBeenCalled();
    await expect(ping(supervisor)).resolves.toMatchObject({ ok: true }); // a need: it woke the engine host
    expect(spawn).toHaveBeenCalledOnce();
  });
});

// P5 O16 M3b fix wave 3: a held completion is its raiser's alone. Held while that process reconnects (a recycle, a
// quiet loss), sent on its fresh link; failed host_unavailable the moment the process is known gone, never flushed to
// whatever process is welcomed next, and never counted as work that needs another host.
describe('a held completion and its raiser', () => {
  const ANSWER = { appSessionId: 'app-1', requestId: 'req-1', result: { ok: false, error: 'closed' } };
  const PANE = { appSessionId: 'app-1', requestId: 'req-1', pane: 'terminal', target: null, line: null };

  // A host that announces pane requests (`show`) and records the answers it gets
  function paneHost(seen: unknown[]) {
    let emit!: HostEmit;
    const runtime = createHostRuntime((on, hostEmit) => {
      emit = hostEmit;
      on('maws.pane.answer', async (input) => (seen.push(input), { outcome: 'delivered' as const }));
    });
    return { runtime, show: () => emit('maws.pane.show', PANE as never) };
  }

  async function raised(host: ReturnType<typeof paneHost>) {
    await until(() => host.show());
    await until(() => heard('maws.pane.show') === 1);
  }

  it('its raiser killed during a recycle, a successor welcomed: refused, never sent to the successor', async () => {
    const oldSeen: unknown[] = [];
    const old = paneHost(oldSeen);
    const fake = await startFake({ runtime: old.runtime });
    const successorSeen: unknown[] = [];
    onSpawn = (candidate) => void startFake({ pid: candidate.pid, runtime: paneHost(successorSeen).runtime });
    const supervisor = makeSupervisor();
    await supervisor.start();
    await raised(old);
    fake.connections.at(-1)!.allowHalfOpen = true; // its side stays open while the drain runs
    setTimeout(() => void fake.die(), 100); // it dies before the recycle reconnects
    const recycled = supervisor.recycle('engine-host');
    const answered = supervisor.dispatch('engine-host', 'maws.pane.answer', ANSWER); // held for its raiser
    await expect(answered).resolves.toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    await recycled;
    await until(() => supervisor.snapshot('engine-host').state === 'ready' && supervisor.snapshot('engine-host').pid !== fake.pid);
    await sleep(50);
    expect(successorSeen).toEqual([]);
    expect(oldSeen).toEqual([]);
  });

  it('its raiser, armed to exit when idle, exits during a recycle with only that completion held: a park, not a launch', async () => {
    const old = paneHost([]);
    const fake = await startFake({ runtime: old.runtime });
    const supervisor = makeSupervisor({ 'engine-host': { onDemand: true } });
    await supervisor.start();
    await expect(supervisor.adopt('engine-host')).resolves.toBe(true);
    await raised(old);
    expect(supervisor.expectIdleExit('engine-host')).toBe(true);
    fake.connections.at(-1)!.allowHalfOpen = true;
    setTimeout(() => void fake.die(), 100); // it exits once idle, 100 ms into the drain
    const recycled = supervisor.recycle('engine-host');
    const answered = supervisor.dispatch('engine-host', 'maws.pane.answer', ANSWER);
    await recycled;
    await expect(answered).resolves.toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    await until(() => supervisor.parked('engine-host'));
    await sleep(200);
    expect(spawn).not.toHaveBeenCalled();
    expect(supervisor.parked('engine-host')).toBe(true);
  });
});

// P5 O16 M3b fix wave 3: a stop-all main sends by its machine link (its engine-host link down) marks nothing on that link:
// a later quiet close of machine.sock, `mawsd` alive, reconnects as any quiet loss does
describe('a stop-all by the machine link', () => {
  it('leaves the machine link’s close a quiet loss: it reconnects', async () => {
    const at = siblingProfile('machine');
    const stops: unknown[] = [];
    const machine = await startFake({ runtime: createHostRuntime((on) => on('host.stopAll', async (input) => (stops.push(input), { stopped: 0, forced: 0 }))) }, at);
    const supervisor = makeSupervisor({ 'engine-host': { onDemand: true }, machine: { detached: detachedOptions({ files: filesOf(at), start: { kind: 'none' } }) } });
    await supervisor.start();
    await until(() => supervisor.snapshot('machine').state === 'ready');
    await expect(supervisor.restartSupervisor({ stopSessions: true })).resolves.toEqual({ ok: true, value: undefined });
    expect(stops).toHaveLength(1);
    machine.dropClient(); // a quiet close: mawsd lives on
    await until(() => machine.connections.length === 2 && supervisor.snapshot('machine').state === 'ready', 5_000);
    expect(supervisor.facts('machine').reason).toBeNull();
    expect(spawn).not.toHaveBeenCalled();
  });
});

// P5 O16 wave 1 verification (group D's handover mark, scoped by owner): the engine host's word that it handed its
// sessions over (`holder.detached`) is kept until its own close is classified; a welcome of another owner's host (the pty
// host's reconnect, in `mawsd`) is no news about it and must not erase it, or the clean handover reads as a crash
describe('a handover mark across two owners', () => {
  it('a pty host welcomed between the engine host’s handover and its close leaves the mark: the close is planned', async () => {
    const at = siblingProfile('pty-host');
    const pty = await startFake({}, at);
    const engine = await startFake();
    const supervisor = makeSupervisor({ 'engine-host': {}, 'pty-host': { detached: detachedOptions({ files: filesOf(at), start: { kind: 'none' } }) } });
    await supervisor.start();
    await until(() => supervisor.snapshot('engine-host').state === 'ready' && supervisor.snapshot('pty-host').state === 'ready');
    const said = vi.spyOn(console, 'log').mockImplementation(() => {});
    // its word, heard alone (`handover` none: no take-back on this link, which a draining status would start), as another
    // client's handover leaves it (`mawsd restart --engine-host` on the daemon shape)
    const detached = { ...engine.status(), holder: { hosts: 1, adopted: 0, failed: 0, gate: null, handover: 'none', inFlight: 0, detached: true } };
    await until(() => engine.emit('host.supervisorStatus', detached as never));
    await until(() => emitted.some(([name, payload]) => name === 'host.supervisorStatus' && (payload as { holder?: { detached?: boolean } }).holder?.detached === true));
    pty.dropClient(); // the pty host's link lost quietly: it lives, and is welcomed again
    await until(() => pty.connections.length === 2 && supervisor.snapshot('pty-host').state === 'ready');
    await engine.die({ keepLock: true }); // the engine host leaves after its handover, its successor spawned
    await until(() => supervisor.snapshot('engine-host').state === 'ready' && fakes.length === 3);
    expect(said.mock.calls.flat().join('\n')).toContain('left after handing its sessions over');
    expect([supervisor.snapshot('engine-host').restarts, supervisor.facts('engine-host').lastExit]).toEqual([0, null]);
  });
});

// #473: main's verdict on the daemon shape. `mawsd`'s drain dropped main's relayed link before the old host said it handed
// over, so main's own look finds the process gone with no handover mark heard; while `mawsd` reported a drain, the
// relay's end report on that incarnation decides (relayedVerdict), and without one the exit is a crash, as before
describe('a relayed engine host gone while its relay drained it', () => {
  async function relayedScene() {
    const engine = await startFake();
    const asked: string[] = [];
    let answer: (handedOver: boolean | null) => void = () => {};
    const supervisor = makeSupervisor(
      { 'engine-host': { detached: detachedOptions({ relayed: true }) } },
      { relayedVerdict: (owner, incarnation) => (asked.push(`${owner} ${incarnation}`), new Promise((resolve) => (answer = resolve))) },
    );
    await supervisor.start();
    await until(() => supervisor.snapshot('engine-host').state === 'ready');
    const said = vi.spyOn(console, 'log').mockImplementation(() => {});
    await engine.die({ keepLock: true }); // the old host leaves; main heard nothing of its handover
    await until(() => asked.length === 1);
    expect(asked).toEqual([`engine-host ${engine.pid}@${engine.startedAt}`]);
    await sleep(BACKOFF[2] * 2);
    expect(supervisor.snapshot('engine-host').state, 'not judged while the relay’s verdict is out').toBe('restarting');
    expect(supervisor.facts('engine-host').lastExit).toBeNull();
    expect(spawn).not.toHaveBeenCalled();
    return { supervisor, said, answer: (handedOver: boolean | null) => answer(handedOver) };
  }

  it('the relay says it handed over: its successor at once, no crash count', async () => {
    const { supervisor, said, answer } = await relayedScene();
    answer(true);
    await until(() => supervisor.snapshot('engine-host').state === 'ready' && fakes.length === 2);
    expect(said.mock.calls.flat().join('\n')).toContain('left after handing its sessions over');
    expect([supervisor.snapshot('engine-host').restarts, supervisor.facts('engine-host').lastExit]).toEqual([0, null]);
  });

  it('the relay says it crashed mid-drain, or tells nothing in time: a crash, counted', async () => {
    for (const verdict of [false, null]) {
      const { supervisor, answer } = await relayedScene();
      answer(verdict);
      await until(() => supervisor.facts('engine-host').lastExit !== null);
      await until(() => supervisor.snapshot('engine-host').state === 'ready');
      expect(supervisor.snapshot('engine-host').restarts).toBe(1);
      supervisor.stop();
      for (const fake of fakes.splice(0)) await fake.die();
      spawn.mockClear();
    }
  });
});

// RW11 H5: a press on another machine's page. The supervisor's one operation for it: a part that stopped is started, chats
// are handed over at a quiet moment, terminals' part is asked to exit, and nothing on the way ends a process by a signal.
describe('renew', () => {
  const state = (supervisor: HostSupervisor, owner: HostOwner = 'engine-host') => supervisor.snapshot(owner).state;
  const calls = (fake: FakeSupervisor, inFlight: number) => ({ ...fake.status(), holder: { hosts: 1, adopted: 0, failed: 0, gate: null, handover: 'none', inFlight } });

  // An engine host that hands over: how often it was asked to, and what it says of the calls it has in flight.
  async function engine(options: Partial<FakeSupervisorOptions> = {}, inFlight = 0) {
    const held = { inFlight, asked: 0, fail: false, slow: async () => {} };
    const fake: FakeSupervisor = await startFake({
      counts: { liveSessions: 1, rows: 1 },
      register: (on) => {
        on('host.supervisorStatus', async () => calls(fake, held.inFlight) as never);
        on('host.interest', () => held.slow());
        on('customization.applyConnector', async () => {
          await held.slow();
          return { is: 'done' as const };
        });
        on('host.handover', async () => {
          held.asked++;
          if (held.fail) throw new Error('no drain here');
          setTimeout(() => {
            const said = calls(fake, 0);
            fake.emit('host.supervisorStatus', { ...said, holder: { ...said.holder, handover: 'draining', detached: true } } as never); // before its exit, as the real one says it
            setTimeout(() => void fake.die(), 20);
          }, 5);
          return { state: 'detaching' as const };
        });
      },
      ...options,
    });
    const supervisor = makeSupervisor();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    void supervisor.start();
    await until(() => state(supervisor) === 'ready');
    return { fake, supervisor, held };
  }

  it('starts an engine host that hit its crash limit, and counts its crashes from the beginning', async () => {
    const supervisor = makeSupervisor();
    await supervisor.start();
    for (let crash = 1; crash <= 3; crash++) {
      await until(() => state(supervisor) === 'ready');
      await fakes.at(-1)!.die({ keepLock: true });
      await until(() => state(supervisor) !== 'ready');
    }
    await until(() => state(supervisor) === 'crashed');
    await expect(supervisor.renew('engine-host', () => true)).resolves.toBe('taken');
    await until(() => state(supervisor) === 'ready');
    expect(fakes).toHaveLength(4);
    await fakes.at(-1)!.die({ keepLock: true });
    await until(() => state(supervisor) === 'ready' && fakes.length === 5); // a fourth crash in the minute, and not the limit
  });

  it('serves until its first quiet status, looks for room then, and hands over once; asked again meanwhile, it is busy', async () => {
    const { fake, supervisor, held } = await engine({}, 1);
    const looked = vi.fn(() => true);
    await expect(supervisor.renew('engine-host', looked)).resolves.toBe('taken');
    await expect(supervisor.renew('engine-host', looked)).resolves.toBe('busy');
    await sleep(60);
    expect([held.asked, looked.mock.calls.length, state(supervisor), supervisor.renewing('engine-host')]).toEqual([0, 0, 'ready', true]);
    expect(await ping(supervisor)).toMatchObject({ ok: true, value: { pid: fake.pid } });
    expect(supervisor.handoverState('engine-host')).toBeNull(); // no update is under way, so none is told
    held.inFlight = 0;
    fake.emit('host.supervisorStatus', calls(fake, 0) as never);
    await until(() => state(supervisor) === 'ready' && supervisor.snapshot('engine-host').pid !== fake.pid);
    expect([held.asked, looked.mock.calls.length, supervisor.renewing('engine-host'), fake.exits, processes.kills]).toEqual([1, 2, false, [], []]);
    expect(supervisor.snapshot('engine-host').restarts).toBe(0);
  });

  it('asks a host that is quiet already for its status, since one is pushed only when something changes', async () => {
    const { fake, supervisor, held } = await engine();
    await supervisor.renew('engine-host', () => true);
    await until(() => held.asked === 1 && state(supervisor) === 'ready' && supervisor.snapshot('engine-host').pid !== fake.pid);
  });

  it('without room at the quiet moment nothing is handed over: the host serves on, and a new press is taken', async () => {
    const { fake, supervisor, held } = await engine();
    await supervisor.renew('engine-host', () => false);
    await until(() => !supervisor.renewing('engine-host'));
    fake.emit('host.supervisorStatus', { ...calls(fake, 0), rows: 7 } as never);
    await sleep(40);
    expect([held.asked, state(supervisor), supervisor.snapshot('engine-host').pid]).toEqual([0, 'ready', fake.pid]);
    await expect(supervisor.renew('engine-host', () => true)).resolves.toBe('taken');
    await until(() => held.asked === 1);
  });

  it('looks for room once more after what was sent is answered: without it the host isn’t asked, and serves on with what was held', async () => {
    const order: string[] = [];
    const { fake, supervisor, held } = await engine();
    held.slow = async () => (await sleep(80), void order.push('answered'));
    const looked = vi.fn(() => (order.push('looked'), looked.mock.calls.length === 1));
    const sent = supervisor.dispatch('engine-host', 'host.interest', { sessions: [] });
    await supervisor.renew('engine-host', looked);
    await until(() => state(supervisor) !== 'ready');
    const meanwhile = ping(supervisor); // held for whoever serves next
    await expect(meanwhile).resolves.toMatchObject({ ok: true, value: { pid: fake.pid } });
    await expect(sent).resolves.toMatchObject({ ok: true });
    expect(order).toEqual(['looked', 'answered', 'looked']);
    await sleep(60);
    expect([held.asked, state(supervisor), supervisor.snapshot('engine-host').pid, supervisor.renewing('engine-host'), supervisor.handoverState('engine-host'), fake.exits]).toEqual([0, 'ready', fake.pid, false, null, []]);
    expect(supervisor.snapshot('engine-host').restarts).toBe(0);
  });

  it.each(['when quiet', 'while awaiting a reply'])('an automatic update leaves the host serving if its ledger becomes unwritable %s', async (when) => {
    const { fake, supervisor, held } = await engine({ buildId: 'an-older-build' }, 1);
    await until(() => fake.emit('host.supervisorStatus', calls(fake, 1) as never));
    await until(() => supervisor.handoverState('engine-host')?.state === 'waiting');
    const seen = states(supervisor);
    const ledger = join(profile.dir, 'ops.jsonl');
    const block = () => symlinkSync(join(profile.dir, 'elsewhere'), ledger);
    if (when === 'when quiet') block();
    else held.slow = async () => {
      await until(() => state(supervisor) === 'restarting');
      block();
    };
    const sent = supervisor.dispatch('engine-host', 'host.interest', { sessions: [] });
    held.inFlight = 0;
    fake.emit('host.supervisorStatus', calls(fake, 0) as never);
    await expect(sent).resolves.toMatchObject({ ok: true });
    await until(() => supervisor.handoverState('engine-host') === null && state(supervisor) === 'ready');
    expect([held.asked, supervisor.snapshot('engine-host').pid]).toEqual([0, fake.pid]);
    if (when === 'when quiet') expect(seen).toEqual([]);
    rmSync(ledger);
    await until(() => fake.emit('host.supervisorStatus', { ...calls(fake, 0), rows: 7 } as never));
    await until(() => held.asked === 1);
  });

  it('a setup sign-in still takes its browser callback and Stop on the draining link', async () => {
    const { supervisor } = await engine({
      register(on) {
        on('host.handover', async () => ({ state: 'deferred' as const, inFlight: 1 }));
        on('customization.applyVisit', async () => ({ visit: { url: 'https://example.test', back: 'http://localhost/' } }));
        on('customization.applyStop', async () => ({ stopped: true }));
      },
    });
    await supervisor.handover('engine-host', 0);
    expect(state(supervisor)).toBe('restarting');
    const input = { op: 'list', at: 0 };
    await expect(supervisor.forward('engine-host', { name: 'customization.applyVisit', input })).resolves.toMatchObject({ ok: true, value: { visit: { url: 'https://example.test' } } });
    await expect(supervisor.forward('engine-host', { name: 'customization.applyStop', input })).resolves.toMatchObject({ ok: true, value: { stopped: true } });
  });

  it('a quiet status from an older host cannot overtake a setup item already sent to it', async () => {
    const { fake, supervisor, held } = await engine({ buildId: 'an-older-build' }, 1);
    await until(() => fake.emit('host.supervisorStatus', calls(fake, 1) as never));
    await until(() => supervisor.handoverState('engine-host')?.state === 'waiting');
    let release!: () => void;
    held.slow = () => new Promise<void>((resolve) => { release = resolve; });
    const item = supervisor.forward('engine-host', { name: 'customization.applyConnector', input: { op: 'list', at: 0, key: 'c'.repeat(64), folder: '/home/me/.claude', item: { do: 'connector-signin', id: 'reports', was: 'w'.repeat(22) } } });
    await until(() => !!release);
    held.inFlight = 0;
    fake.emit('host.supervisorStatus', calls(fake, 0) as never);
    // The status was read before this ping's answer. The sign-in still needs the old host.
    const answer = ping(supervisor);
    await expect(answer).resolves.toMatchObject({ ok: true, value: { pid: fake.pid } });
    expect(state(supervisor)).toBe('ready');
    release();
    await expect(item).resolves.toMatchObject({ ok: true });
    await until(() => held.asked === 1);
  });

  it('an update that waits already is held to the same look: without room it goes on waiting', async () => {
    const { fake, supervisor, held } = await engine({ buildId: 'an-older-build' }, 1);
    let room = false;
    await until(() => fake.emit('host.supervisorStatus', calls(fake, 1) as never));
    await until(() => supervisor.handoverState('engine-host')?.state === 'waiting');
    await supervisor.renew('engine-host', () => room);
    held.inFlight = 0;
    fake.emit('host.supervisorStatus', calls(fake, 0) as never);
    await until(() => !supervisor.renewing('engine-host'));
    expect(held.asked).toBe(0);
    room = true;
    fake.emit('host.supervisorStatus', { ...calls(fake, 0), rows: 7 } as never); // its next word, with room again
    await until(() => held.asked === 1);
  });

  it('a press outlives the link: the same process reached again is still asked at its quiet moment, another one is not', async () => {
    const { fake, supervisor, held } = await engine({}, 1);
    await supervisor.renew('engine-host', () => true);
    fake.dropClient();
    await until(() => fake.connections.length === 2 && state(supervisor) === 'ready');
    expect(supervisor.renewing('engine-host')).toBe(true);
    held.inFlight = 0;
    fake.emit('host.supervisorStatus', calls(fake, 0) as never);
    await until(() => held.asked === 1 && state(supervisor) === 'ready' && !supervisor.renewing('engine-host'));
    supervisor.stop();
    await fakes.at(-1)!.die();

    const other = await engine({}, 1);
    await other.supervisor.renew('engine-host', () => true);
    await other.fake.die({ keepLock: true });
    await until(() => state(other.supervisor) === 'ready' && !other.supervisor.renewing('engine-host'));
    expect(other.held.asked).toBe(0);
  });

  it('a host that did not hand over is served on, and the press is over', async () => {
    const { fake, supervisor, held } = await engine();
    held.fail = true;
    await supervisor.renew('engine-host', () => true);
    await until(() => held.asked === 1 && state(supervisor) === 'ready' && !supervisor.renewing('engine-host'));
    await sleep(60);
    expect([held.asked, supervisor.snapshot('engine-host').pid]).toEqual([1, fake.pid]);
  });

  it('leaves alone an engine host that cannot hand over, one of another build, one that holds the place without an answer, and one that rests', async () => {
    const plain = await engine({ capabilities: [], register: undefined });
    await expect(plain.supervisor.renew('engine-host', () => true)).resolves.toBe('older');
    plain.supervisor.stop();
    await plain.fake.die();

    const refusing = await startFake({ protocol: SOCKET_PROTOCOL + 1, counts: { liveSessions: 2, rows: 2 } });
    const waiting = makeSupervisor();
    void waiting.start();
    await until(() => state(waiting) === 'crashed');
    await expect(waiting.renew('engine-host', () => true)).resolves.toBe('nothing');
    await sleep(TIMING.waitRetryMs * 2);
    expect(refusing.exits.filter((when) => when === 'now')).toEqual([]);
    waiting.stop();
    await refusing.die();

    await startFake({ answer: 'silent' });
    const held = makeSupervisor();
    void held.start();
    await until(() => held.facts('engine-host').reason === 'held_lock');
    await expect(held.renew('engine-host', () => true)).resolves.toBe('nothing');
    held.stop();

    const resting = makeSupervisor({ 'engine-host': { onDemand: true } });
    await resting.start();
    await expect(resting.renew('engine-host', () => true)).resolves.toBe('nothing');
    expect(resting.parked('engine-host')).toBe(true);
    expect(processes.kills).toEqual([]);
  });

  describe('the terminals’ part', () => {
    const spawnInput = { appSessionId: 'app-1', label: 't1', cwd: '/', cols: 80, rows: 24 };
    // A pty host whose terminals are named after its process, so that an answer says which one gave it
    async function ptyHost(options: Partial<FakeSupervisorOptions> = {}) {
      const at = siblingProfile('pty-host');
      const spawns: number[] = [];
      const runtime = (pid: number) => {
        let opened = 0;
        return createHostRuntime((on) => {
          on('pty.spawn', async () => (spawns.push(pid), { ptyId: `${pid}-${++opened}` as never, pid: 4242 }));
          on('pty.list', async () => ({ ptys: Array.from({ length: opened }, (_, i) => ({ ptyId: `${pid}-${i + 1}`, appSessionId: 'app-1', label: 't', pid: 4242, cwd: '/', shell: 'sh', cols: 80, rows: 24, spawnedAt: '2026-12-30T00:00:00.000Z', alive: true, paused: false, exit: null, offset: 0 })) }) as never);
        });
      };
      onSpawn = (candidate) => void startFake({ pid: candidate.pid, runtime: runtime(candidate.pid) }, at);
      const pid = processes.newPid();
      const fake = await startFake({ pid, runtime: runtime(pid), ...options }, at);
      const supervisor = makeSupervisor({ 'pty-host': { onDemand: true, detached: detachedOptions({ files: filesOf(at), buildPolicy: 'serve' }) } });
      await supervisor.start();
      supervisor.wake('pty-host');
      return { fake, supervisor, at, spawns };
    }
    const holderOf = (fake: FakeSupervisor) => ({ pid: fake.pid, procStart: processes.alive.get(fake.pid)! });
    const spawnOn = (supervisor: HostSupervisor) => supervisor.dispatch('pty-host', 'pty.spawn', spawnInput);

    it('is asked to exit once the look agrees; a terminal asked for meanwhile is the new service’s', async () => {
      const { fake, supervisor } = await ptyHost();
      await spawnOn(supervisor);
      let late: Promise<unknown> | null = null;
      const renewed = await supervisor.renew('pty-host', async (ask) => {
        late = spawnOn(supervisor); // held: what is looked at can't grow under the look
        await expect(supervisor.renew('pty-host', async () => () => true)).resolves.toBe('busy');
        const listed = await ask('pty.list', undefined);
        return () => listed.ok && (listed.value as { ptys: unknown[] }).ptys.length === 1;
      });
      expect(renewed).toBe('taken');
      const answered = await late;
      expect(answered).toMatchObject({ ok: true, value: { ptyId: `${fakes.at(-1)!.pid}-1` } });
      expect(fakes.at(-1)!.pid).not.toBe(fake.pid);
      expect([fake.exits, supervisor.renewing('pty-host'), heard('pty.exit'), supervisor.snapshot('pty-host').restarts, processes.kills]).toEqual([['now'], false, 1, 0, []]);
    });

    it('with nothing asked meanwhile it rests afterwards, as after any exit it was asked for', async () => {
      const { supervisor } = await ptyHost();
      await until(() => state(supervisor, 'pty-host') === 'ready');
      await expect(supervisor.renew('pty-host', async () => () => true)).resolves.toBe('taken');
      await until(() => supervisor.parked('pty-host'));
      expect(supervisor.renewing('pty-host')).toBe(false);
    });

    it('where the look finds another set it is left alone, and what was held goes to it', async () => {
      const { fake, supervisor } = await ptyHost();
      await spawnOn(supervisor);
      let late: Promise<unknown> | null = null;
      await expect(
        supervisor.renew('pty-host', async () => {
          late = spawnOn(supervisor);
          return () => false;
        }),
      ).resolves.toBe('changed');
      await expect(late).resolves.toMatchObject({ ok: true, value: { ptyId: `${fake.pid}-2` } });
      expect([fake.exits, supervisor.renewing('pty-host')]).toEqual([[], false]);
      await expect(supervisor.renew('pty-host', async () => Promise.reject(new Error('no list')))).resolves.toBe('changed');
      const throws = () => {
        throw new Error('no last look');
      };
      await expect(supervisor.renew('pty-host', async () => throws)).resolves.toBe('changed');
      expect(supervisor.renewing('pty-host')).toBe(false);
      expect(await spawnOn(supervisor)).toMatchObject({ ok: true });
    });

    it('one that refuses this build is asked to exit on its refused connection, and a new one starts', async () => {
      const { fake, supervisor } = await ptyHost({ protocol: SOCKET_PROTOCOL + 1, counts: { liveSessions: 2, rows: 2 } });
      await until(() => state(supervisor, 'pty-host') === 'crashed');
      const looked = vi.fn();
      await expect(supervisor.renew('pty-host', looked)).resolves.toBe('nothing'); // nobody said which
      await expect(supervisor.renew('pty-host', looked, holderOf(fake))).resolves.toBe('taken');
      await until(() => state(supervisor, 'pty-host') === 'ready');
      expect([looked.mock.calls.length, fake.exits, processes.kills]).toEqual([0, ['now'], []]);
    });

    it('one that refuses in the place of the one that was seen is not asked, whether it was there first or came after', async () => {
      const refuses = { protocol: SOCKET_PROTOCOL + 1, counts: { liveSessions: 2, rows: 2 } };
      const { fake, supervisor, at } = await ptyHost({ ...refuses, onExitNow: (own) => void own.die().then(() => (next = startFake(refuses, at))) });
      let next: Promise<FakeSupervisor> | null = null;
      await until(() => state(supervisor, 'pty-host') === 'crashed');
      await expect(supervisor.renew('pty-host', vi.fn(), { pid: fake.pid, procStart: 'another start' })).resolves.toBe('taken');
      await until(() => state(supervisor, 'pty-host') === 'crashed' && !supervisor.renewing('pty-host'));
      expect(fake.exits).toEqual([]);
      await supervisor.renew('pty-host', vi.fn(), holderOf(fake));
      await until(() => next !== null);
      const after = await next!;
      await until(() => state(supervisor, 'pty-host') === 'crashed');
      await sleep(TIMING.waitRetryMs * 2);
      expect([fake.exits, after.exits, spawn.mock.calls.length, supervisor.facts('pty-host').reason]).toEqual([['now'], [], 0, 'incompatible']);
    });

    it('one that refuses this build and doesn’t go is left alone from then on: no try of it finds it to be asked again', async () => {
      const { fake, supervisor } = await ptyHost({ protocol: SOCKET_PROTOCOL + 1, counts: { liveSessions: 2, rows: 2 }, onExitNow: () => {} });
      await until(() => state(supervisor, 'pty-host') === 'crashed');
      await expect(supervisor.renew('pty-host', vi.fn(), holderOf(fake))).resolves.toBe('taken');
      await until(() => state(supervisor, 'pty-host') === 'crashed', TIMING.startTimeoutMs * 3);
      const reasons = new Set<unknown>();
      for (const end = Date.now() + TIMING.startTimeoutMs * 2 + TIMING.waitRetryMs * 4; Date.now() < end; await sleep(20)) if (state(supervisor, 'pty-host') === 'crashed') reasons.add(supervisor.facts('pty-host').reason);
      expect([[...reasons], fake.exits, processes.kills]).toEqual([['held_lock'], ['now'], []]);
      await fake.die();
      await until(() => state(supervisor, 'pty-host') === 'ready', 5_000);
    });

    it('an exit that never comes ends the press after a while: read as a host that doesn’t answer, given nothing, not killed', async () => {
      const { fake, supervisor, spawns } = await ptyHost({ onExitNow: () => {} });
      await spawnOn(supervisor);
      await expect(supervisor.renew('pty-host', async () => () => true)).resolves.toBe('taken');
      const late = spawnOn(supervisor);
      await sleep(TIMING.startTimeoutMs / 2);
      expect([supervisor.renewing('pty-host'), state(supervisor, 'pty-host')]).toEqual([true, 'ready']);
      await expect(late).resolves.toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
      expect([state(supervisor, 'pty-host'), supervisor.facts('pty-host').reason, supervisor.renewing('pty-host')]).toEqual(['crashed', 'held_lock', false]);
      await sleep(TIMING.startTimeoutMs + TIMING.waitRetryMs * 3); // tried again: it would answer
      expect([state(supervisor, 'pty-host'), fake.connections.length, spawns, processes.kills, heard('pty.exit')]).toEqual(['crashed', 1, [fake.pid], [], 0]);
      await fake.die();
      await until(() => state(supervisor, 'pty-host') === 'ready', 5_000);
      expect([await spawnOn(supervisor), heard('pty.exit')]).toMatchObject([{ ok: true, value: { ptyId: `${fakes.at(-1)!.pid}-1` } }, 1]);
    });
  });
});
