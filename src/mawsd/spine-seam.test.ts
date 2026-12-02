// The spine seam (P5 O3-D M2; docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §A; D5, D6, D8, D9, D26,
// D27): how `mawsd` loads, holds, releases, re-executes and yields the spine, over a stand-in of the services chunk (the
// real `spine.lock`, a recording root) and a stand-in of the engine-host link. The real spine composed by the seam inside
// `mawsd` is daemon-spine.test.ts's.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { EngineHandoverState, HostDispatch } from '@shared/host/host-supervisor';
import type { CommandResult, HostState } from '@shared/ipc/schema';
import type { SpineView, SpineViewEvents } from '@shared/spine/view';
import { status as statusOf } from '../../test/support/builders';
import { ev } from '../../test/support/events';
import { takeSpineLock, type SpineLock } from '../services/settings/spine-lock';
import type { SpineDeps, SpineHosts, SpineRoot } from '../services/spine-root';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { AcquireOutcome } from '@shared/sessions/setup';
import { fakeClock, fakeSessions, fakeWatch, held, refusedAll, scriptedBoard, waitingRow, type WaitingRow } from '../../test/support/board-waker';
import { stopParts } from '../services/stop-parts';
import { startBoardWaker, type BoardWaker } from '../services/task-board/waker';
import { Work } from '../services/work';
import type { EngineLink } from './spine-hosts';
import { sheetReachSink } from './sheet-reach';
import { createLazySpine, workingSession, type LazySpine, type LazySpineOptions, type SpineEntry } from './spine-seam';

const BUILD = '0.0.0+spine-seam-test';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The engine host's link as the supervisor offers it to the seam: events validated and delivered by name, the link's state
// and its streaming, and a dispatch whose answers a test scripts (a gate holds one).
class FakeLink {
  readonly calls: { name: string; input: unknown }[] = [];
  readonly answers = new Map<string, (input: unknown) => unknown>();
  readonly gates = new Map<string, Promise<void>>();
  private readonly events = new Map<string, Set<(payload: unknown) => void>>();
  private readonly states = new Set<(state: HostState) => void>();
  private readonly streams = new Set<() => void>();
  private live = false;
  state: HostState = { state: 'ready', pid: 4242, restarts: 0, revision: 1 };
  handover: EngineHandoverState | null = null; // the supervisor's handover under way (O16)

  onEvent = ((name: string, listener: (payload: unknown) => void) => {
    if (!this.events.has(name)) this.events.set(name, new Set());
    this.events.get(name)!.add(listener);
    return () => void this.events.get(name)!.delete(listener);
  }) as EngineLink['onEvent'];
  onState = (_owner: string, listener: (state: HostState) => void) => (this.states.add(listener), () => void this.states.delete(listener));
  onStreaming = (_owner: string, listener: () => void) => (this.streams.add(listener), () => void this.streams.delete(listener));
  streaming = () => this.live;
  snapshot = () => this.state;
  handoverState = () => this.handover;
  dispatch: HostDispatch = async (_owner, name, input) => {
    this.calls.push({ name, input });
    await this.gates.get(name);
    const answer = this.answers.get(name);
    return (answer ? { ok: true, value: answer(input) } : { ok: false, error: { code: 'host_unavailable', message: `no ${name}` } }) as CommandResult<never>;
  };

  emit(name: string, payload: unknown): void {
    for (const listener of [...(this.events.get(name) ?? [])]) listener(payload);
  }
  batch(appSessionId: string, ...seqs: number[]): void {
    this.emit('session.eventBatch', { appSessionId, events: seqs.map((seq) => ev('turn.started', { id: `${appSessionId}:L1:${seq}:0`, seq })) });
  }
  stream(): void {
    this.live = true;
    for (const listener of [...this.streams]) listener();
  }
  leave(): void {
    this.live = false;
    this.state = { ...this.state, state: 'restarting', revision: this.state.revision + 1 };
    for (const listener of [...this.states]) listener(this.state);
  }
  arrive(): void {
    this.state = { ...this.state, state: 'ready', revision: this.state.revision + 1 };
    for (const listener of [...this.states]) listener(this.state);
  }
  listeners(): number {
    let count = this.states.size + this.streams.size;
    for (const set of this.events.values()) count += set.size;
    return count;
  }
  gate(name: string): () => void {
    let open!: () => void;
    this.gates.set(name, new Promise<void>((resolve) => (open = resolve)));
    return () => {
      this.gates.delete(name);
      open();
    };
  }
}

// A root as the services chunk's `startSpine` would compose one, recording what reached it: each event, in order, with
// whether it came at the barrier (`coalesced`, `held`) or live, and the resync it registered; its view's engine statuses
// follow `session.status`. Its work is a test's to hold (`busy`).
class FakeRoot implements SpineRoot {
  readonly seen: string[] = [];
  readonly later: number[] = []; // at each held batch: how many held events follow it (HeldReplay.later)
  readonly stop = vi.fn();
  private readonly statuses = new Map<string, EngineSessionStatus>();
  private readonly engine = new Set<SpineViewEvents['engine']>();
  private work: Promise<void> | null = null;
  resyncs = 0;
  readonly view: SpineView;

  constructor(readonly hosts: SpineHosts, readonly deps: SpineDeps) {
    const phase = () => (hosts.replay?.replaying() ? 'held' : hosts.replay?.barrier() ? 'coalesced' : 'live');
    hosts.onEvent('session.eventBatch', ({ appSessionId, events }) => {
      if (phase() === 'held') this.later.push(hosts.replay!.later().length);
      const kinds = events.some((e) => e.kind !== 'turn.started') ? ` (${events.map((e) => e.kind).join(',')})` : '';
      this.seen.push(`${phase()} batch ${appSessionId} ${events.map((e) => e.seq).join(',')}${kinds}`);
    });
    hosts.onEvent('session.brokerItems', ({ appSessionId, items }) => void this.seen.push(`${phase()} brokerItems ${appSessionId} ${items.map((i) => i.summary).join(',') || 'none'}`));
    hosts.onEvent('maws.artifact.datasetRefresh', ({ requestId }) => void this.seen.push(`${phase()} datasetRefresh ${requestId}`)); // P5 O4 M2
    hosts.onEvent('session.status', ({ status }) => {
      this.seen.push(`${phase()} status ${status.appSessionId} ${status.process}`);
      this.statuses.set(status.appSessionId, status);
      for (const listener of this.engine) listener(status.appSessionId, status);
    });
    hosts.setResync('engine-host', async (dispatch: HostDispatch, signal: AbortSignal) => {
      this.resyncs += 1;
      this.seen.push('resync');
      const answered = await dispatch('engine-host', 'engine.sessions', undefined);
      this.seen.push(signal.aborted ? `resync aborted (${String(signal.reason)})` : `resync paged (${answered.ok ? 'ok' : answered.error.code})`);
    });
    this.view = {
      engineStatuses: () => [...this.statuses.values()],
      on: (event: string, listener: never) => {
        if (event !== 'engine') return () => {};
        this.engine.add(listener);
        return () => void this.engine.delete(listener);
      },
    } as unknown as SpineView;
  }

  hold(): () => void {
    let done!: () => void;
    this.work = new Promise<void>((resolve) => (done = resolve));
    return () => {
      this.work = null;
      done();
    };
  }
  busy(): boolean {
    return this.work !== null;
  }
  async settled(): Promise<void> {
    while (this.work !== null) await this.work;
  }
}

let profile: string;
let link: FakeLink;
let roots: FakeRoot[];
let logs: string[];
let states: string[];
let restarts: string[];
let yieldExits: number;
let collected: number;
let ended: number;
let loads: number;
let spines: LazySpine[];
let other: SpineLock | null;

function seam(extra: Partial<LazySpineOptions> = {}): LazySpine {
  const entry: SpineEntry = {
    takeSpineLock,
    openSpineData: async (_profile, { lock }) => ({ lock: lock!, refused: lock!.refused, machineSettings: null as never, paths: { client: '', machine: '' } }),
    startSpine: (deps) => {
      const root = new FakeRoot(deps.hosts, deps);
      roots.push(root);
      return root;
    },
  };
  const spine = createLazySpine({
    profileDir: profile,
    build: BUILD,
    hosts: link,
    intercept: () => null,
    load: async () => (loads++, entry),
    deps: () => ({}) as Omit<SpineDeps, 'data' | 'hosts'>,
    quietMs: () => 40,
    reexecute: false,
    wakeOnEvents: true,
    endLink: async () => void ended++,
    restart: (reason) => void restarts.push(reason),
    exitForYield: () => void yieldExits++,
    collected: () => void collected++,
    onState: (state, detail) => void states.push(detail === null ? state : `${state}: ${detail}`),
    log: (line) => void logs.push(line),
    lockWaitMs: 50,
    timing: { yieldCheckMs: 20, yieldSettleMs: 200, settleLogMs: 50, refusalRetryMs: 60_000, stopSettleMs: 100, provisionalYieldMs: 100 },
    ...extra,
  });
  spines.push(spine);
  return spine;
}

const working = (appSessionId: string, over: Parameters<typeof statusOf>[1] = {}) => ({ appSessionId, status: statusOf(appSessionId, over) });

beforeEach(() => {
  profile = mkdtempSync(join(tmpdir(), 'maws-seam-'));
  link = new FakeLink();
  link.answers.set('engine.sessions', () => []);
  roots = [];
  logs = [];
  states = [];
  restarts = [];
  yieldExits = 0;
  collected = 0;
  ended = 0;
  loads = 0;
  spines = [];
  other = null;
});

afterEach(async () => {
  for (const spine of spines) await spine.stop();
  other?.release();
  rmSync(profile, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('the load', () => {
  it('is cold at start, loads the chunk at the first spine command, holds spine.lock and answers with the root', async () => {
    const spine = seam();
    expect(spine.state()).toBe('cold');
    expect(loads).toBe(0);
    const root = await spine.ensure('command');
    expect(root).toBe(roots[0]);
    expect(spine.state()).toBe('loaded');
    expect(loads).toBe(1);
    expect(states).toEqual(['loading: command', expect.stringMatching(/^loaded: in \d+ ms$/)]);
    expect(spine.status()).toMatchObject({ state: 'loaded', refused: null, heldDropped: 0, loadedAt: expect.any(String) });
    // the lock is this process's: another candidate is refused
    const candidate = await takeSpineLock(profile, { build: 'other', waitMs: 10, log: () => {} });
    expect(candidate.refused).toMatch(/^spine\.lock is held by pid \d+ \(build 0\.0\.0\+spine-seam-test\)/);
  });

  it('a second trigger while it loads waits for the same load', async () => {
    const spine = seam();
    const [a, b] = await Promise.all([spine.ensure('command'), spine.ensure('command')]);
    expect(a).toBe(b);
    expect(roots).toHaveLength(1);
  });

  it('refused by a live holder of spine.lock: every ensure rejects naming the holder, and a trigger tries again only after a minute', async () => {
    other = await takeSpineLock(profile, { build: 'the app', log: () => {} });
    let now = 1_000_000;
    const spine = seam({ now: () => now });
    await expect(spine.ensure('command')).rejects.toThrow(/spine\.lock is held by pid \d+ \(build the app\)/);
    expect(spine.state()).toBe('refused');
    expect(spine.status().refused).toMatch(/held by pid \d+ \(build the app\)/);
    other.release();
    other = null;
    now += 59_000;
    await expect(spine.ensure('command')).rejects.toThrow(/held by pid/); // within the minute: the refusal stands
    expect(loads).toBe(1);
    now += 2_000;
    expect(await spine.ensure('command')).toBe(roots[0]); // the next trigger after it tries again
  });

  it('a load that ends refused discards what it held, counted', async () => {
    other = await takeSpineLock(profile, { build: 'the app', log: () => {} });
    const spine = seam();
    link.batch('s1', 1); // a batch while cold: the trigger, held
    link.batch('s1', 2);
    await vi.waitFor(() => expect(spine.state()).toBe('refused'));
    expect(spine.status().heldDropped).toBe(2);
    expect(roots).toHaveLength(0);
  });
});

describe('the hold and the barrier', () => {
  it('a periodic status while cold wakes nothing; the coalesced parts, the latest per session, replay into the spine at load', async () => {
    const spine = seam();
    link.emit('session.status', working('s1', { process: 'starting' }));
    link.emit('session.status', working('s1', { process: 'ready' }));
    link.emit('session.queue', { appSessionId: 's1', queue: [] });
    await sleep(10);
    expect(spine.state()).toBe('cold');
    const root = (await spine.ensure('command')) as FakeRoot;
    expect(root.seen).toEqual(['coalesced status s1 ready']);
  });

  it('a batch while cold is a trigger; what arrives until the barrier is held and drained in order after the resync, then live', async () => {
    link.stream();
    const release = link.gate('engine.sessions'); // the resync's listing waits
    const spine = seam();
    link.emit('session.status', working('s1')); // coalesced
    link.batch('s1', 1); // the trigger
    await vi.waitFor(() => expect(roots).toHaveLength(1));
    link.batch('s1', 2); // during the resync: held
    link.emit('session.status', working('s1', { process: 'exiting' }));
    release();
    const root = (await spine.ensure('command')) as FakeRoot;
    link.batch('s1', 3);
    expect(root.seen).toEqual([
      'coalesced status s1 ready',
      'resync',
      'resync paged (ok)',
      'held batch s1 1',
      'held batch s1 2',
      'held status s1 exiting',
      'live batch s1 3',
    ]);
    expect(root.later).toEqual([2, 1]); // the hold's own order, offered to the fold at each held event
    expect(logs).toContainEqual(expect.stringMatching(/^\[spine\] the hold drained: 3 events \(\d+ bytes\)$/));
  });

  // P5 O4 M2 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §D, D12): the connectors' broker is a part
  // of the spine, so an agent's refresh announced to a cold daemon must wake it and reach it, never be dropped
  it('an agent’s dataset refresh while cold is a trigger: held through the barrier and delivered to the loaded spine', async () => {
    const REQUEST = '00000000-0000-4000-8000-000000000001';
    const spine = seam();
    link.emit('maws.artifact.datasetRefresh', { requestId: REQUEST });
    await vi.waitFor(() => expect(roots).toHaveLength(1));
    const root = (await spine.ensure('command')) as FakeRoot;
    link.emit('maws.artifact.datasetRefresh', { requestId: REQUEST.replace(/1$/, '2') });
    expect(root.seen).toEqual([`held datasetRefresh ${REQUEST}`, `live datasetRefresh ${REQUEST.replace(/1$/, '2')}`]);
    expect(loads).toBe(1);
  });

  it('another event while cold is still dropped, waking nothing', async () => {
    const spine = seam();
    link.emit('plugins.changed', {});
    await sleep(10);
    expect(spine.state()).toBe('cold');
    expect(loads).toBe(0);
  });

  it('a batch while cold wakes nothing when events do not wake the spine (M2 in production)', async () => {
    const spine = seam({ wakeOnEvents: false });
    link.batch('s1', 1);
    await sleep(10);
    expect(spine.state()).toBe('cold');
    expect(loads).toBe(0);
  });

  it('a resync that stalls ends at its bound: the drain still runs in order, and a late page folds nothing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      link.stream();
      const release = link.gate('engine.sessions');
      const spine = seam();
      link.batch('s1', 1);
      await vi.waitFor(() => expect(roots).toHaveLength(1));
      link.batch('s1', 2);
      const loaded = spine.ensure('command');
      await vi.advanceTimersByTimeAsync(30_000); // RESYNC_BOUND_MS
      const root = (await loaded) as FakeRoot;
      expect(root.seen).toEqual(['resync', 'held batch s1 1', 'held batch s1 2']);
      release(); // the stalled page answers late
      await vi.advanceTimersByTimeAsync(0);
      expect(root.seen.at(-1)).toBe('resync aborted (bound)');
      expect(logs).toContainEqual(expect.stringContaining('resync took longer than 30 s'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('a link that streams once the spine is loaded runs the resync then, holding the live batches meanwhile', async () => {
    const spine = seam();
    const root = (await spine.ensure('command')) as FakeRoot;
    expect(root.resyncs).toBe(0); // the link was not streaming at the load
    const release = link.gate('engine.sessions');
    link.stream();
    link.batch('s1', 7); // the connect burst, during the resync
    release();
    await vi.waitFor(() => expect(root.seen).toEqual(['resync', 'resync paged (ok)', 'held batch s1 7']));
    link.batch('s1', 8);
    expect(root.seen.at(-1)).toBe('live batch s1 8');
  });

  it('the spine’s own engine-host requests go through the daemon’s intercept first', async () => {
    const intercepted: string[] = [];
    const spine = seam({ intercept: ({ name }) => (name === 'host.stopAll' ? (intercepted.push(name), Promise.resolve({ t: 'res', id: 'x', ok: true, value: undefined })) : null) });
    const root = (await spine.ensure('command')) as FakeRoot;
    expect(await root.hosts.dispatch('engine-host', 'host.stopAll', { graceMs: 1 })).toEqual({ ok: true, value: undefined });
    expect(intercepted).toEqual(['host.stopAll']);
    expect(link.calls.map((call) => call.name)).not.toContain('host.stopAll');
  });

  // O16 panel 1 (scalpel-2#1): the loaded root reads the daemon's handover through its hosts, which its attention service
  // takes as `handingOver` (spine-root.test.ts)
  it('the loaded root reads the daemon’s handover under way through its hosts', async () => {
    const spine = seam();
    const root = (await spine.ensure('command')) as FakeRoot;
    expect(root.hosts.handoverState?.('engine-host')).toBeNull();
    link.handover = { state: 'draining', inFlight: 1 };
    expect(root.hosts.handoverState?.('engine-host')).toEqual({ state: 'draining', inFlight: 1 });
  });

  // The supervisor holds a request for an engine host that is not ready and launches a parked one for it (the race over
  // the supervisor core and the real parts is spine-event-wake.test.ts's)
  it('an event’s load sends an engine host that is not ready nothing until a need reaches it; a command’s load sends it all', async () => {
    const spine = seam();
    link.leave(); // parked: the supervisor reports it restarting
    link.batch('s1', 1); // its last release's events
    await vi.waitFor(() => expect(spine.state()).toBe('loaded'));
    const ping = () => roots.at(-1)!.hosts.dispatch('engine-host', 'engine.ping', undefined);
    expect(await ping()).toMatchObject({ ok: false, error: { code: 'host_unavailable', message: expect.stringContaining('engine.ping not sent') } });
    expect(link.calls).toEqual([]);
    link.arrive(); // a host that is ready is sent what the parts send it
    await ping();
    link.leave();
    await spine.ensure('command'); // a need: a client's command reaches the loaded spine
    await ping();
    expect(link.calls.map((call) => call.name)).toEqual(['engine.ping', 'engine.ping']);
    spine.quiet(true);
    await vi.waitFor(() => expect(spine.state()).toBe('cold'));
    spine.quiet(false);
    await spine.ensure('command');
    await ping();
    expect(link.calls.map((call) => call.name)).toEqual(['engine.ping', 'engine.ping', 'engine.ping']);
  });

  // P5 O4 D43 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md): an agent's dataset refresh is a need, not an event.
  // The agent asked for it and it runs through the asking session's engine, so the load it wakes or reaches is wanted:
  // its requests to an engine host that is not ready are sent (the supervisor holds them), never refused.
  describe('an agent’s dataset refresh is a need', () => {
    const REQUEST = '00000000-0000-4000-8000-000000000001';
    const pinged = () => link.calls.filter((call) => call.name === 'engine.ping').length;

    it('a cold seam woken by the announcement loads wanted: an engine host that is not ready is sent its requests', async () => {
      const spine = seam();
      link.leave();
      link.emit('maws.artifact.datasetRefresh', { requestId: REQUEST });
      await vi.waitFor(() => expect(spine.state()).toBe('loaded'));
      const answer = await roots.at(-1)!.hosts.dispatch('engine-host', 'engine.ping', undefined);
      expect(answer).not.toMatchObject({ error: { message: expect.stringContaining('not sent') } });
      expect(pinged()).toBe(1);
      expect(logs).toContain('[spine] loading (event)');
    });

    it('a batch’s load stays unwanted until the announcement reaches it, then is wanted', async () => {
      const spine = seam();
      link.leave();
      link.batch('s1', 1);
      await vi.waitFor(() => expect(spine.state()).toBe('loaded'));
      const ping = () => roots.at(-1)!.hosts.dispatch('engine-host', 'engine.ping', undefined);
      expect(await ping()).toMatchObject({ ok: false, error: { code: 'host_unavailable', message: expect.stringContaining('engine.ping not sent') } });
      expect(pinged()).toBe(0); // a batch alone wakes no engine host
      link.emit('maws.artifact.datasetRefresh', { requestId: REQUEST });
      await ping();
      expect(pinged()).toBe(1);
    });

    it('an announcement reaching a batch’s load while it loads marks it wanted', async () => {
      link.stream();
      const release = link.gate('engine.sessions'); // the load's resync waits: the seam is loading
      const spine = seam();
      link.batch('s1', 1);
      await vi.waitFor(() => expect(roots).toHaveLength(1));
      expect(spine.state()).toBe('loading');
      link.emit('maws.artifact.datasetRefresh', { requestId: REQUEST }); // held
      release();
      await vi.waitFor(() => expect(spine.state()).toBe('loaded'));
      const root = roots[0]!;
      expect(root.seen).toContain(`held datasetRefresh ${REQUEST}`);
      link.leave();
      await root.hosts.dispatch('engine-host', 'engine.ping', undefined);
      expect(pinged()).toBe(1);
    });
  });
});

describe('the release', () => {
  it('after the quiet period: waits for the root, stops every part, drops the root and its listeners, collects, and loads again at the next trigger', async () => {
    const spine = seam();
    const before = link.listeners();
    const first = (await spine.ensure('command')) as FakeRoot;
    spine.quiet(true);
    await vi.waitFor(() => expect(spine.state()).toBe('cold'));
    expect(first.stop).toHaveBeenCalledOnce();
    expect(spine.root()).toBeNull();
    expect(link.listeners()).toBe(before); // what the released root held on the link went with it
    expect(collected).toBe(1);
    expect(restarts).toEqual([]); // a private daemon is not re-executed
    expect(states.slice(-2)).toEqual(['releasing', 'cold: released']);
    const second = await spine.ensure('command'); // load, release, load: the lock this process holds
    expect(second).not.toBe(first);
    expect(spine.state()).toBe('loaded');
  });

  it('a release without re-execution leaves the link open and starts the hold: a batch after it loads the spine again and folds there', async () => {
    const spine = seam();
    await spine.ensure('command');
    spine.quiet(true);
    await vi.waitFor(() => expect(spine.state()).toBe('cold'));
    expect(ended).toBe(0); // the link was not ended
    spine.quiet(false); // a client again: the next load stays
    link.batch('s1', 9); // held: the trigger
    await vi.waitFor(() => expect(spine.state()).toBe('loaded'));
    expect((roots[1] as FakeRoot).seen).toEqual(['held batch s1 9']);
  });

  it('a working session holds it; a kept session ready and idle with no work does not, and is not ended by it', async () => {
    const spine = seam();
    await spine.ensure('command');
    link.emit('session.status', working('s1', { engineState: 'running' })); // an engine-started turn: no turn, no keepAlive
    spine.quiet(true);
    await sleep(100);
    expect(spine.state()).toBe('loaded');
    link.emit('session.status', working('s1', { engineState: 'idle' }));
    await vi.waitFor(() => expect(spine.state()).toBe('cold'));
    expect(link.calls.map((call) => call.name)).not.toContain('session.stop');
  });

  it('a session is working while it launches, holds a turn, host work or background tasks, or runs an engine-started turn; a request, a queue or a stateful MCP server keeps only its process', () => {
    const of = (over: Parameters<typeof statusOf>[1], keepAlive: EngineSessionStatus['keepAlive'] = []) => workingSession({ ...statusOf('s1', over), keepAlive });
    expect(of({ process: 'starting' })).toBe(true);
    expect(of({ process: 'initializing' })).toBe(true);
    for (const reason of ['turn', 'busy', 'background_tasks'] as const) expect(of({}, [reason]), reason).toBe(true);
    expect(of({ engineState: 'requires_action' })).toBe(true);
    for (const reason of ['pending_request', 'queued_messages', 'held_peer_message', 'stateful_mcp'] as const) expect(of({}, [reason]), reason).toBe(false);
    expect(of({})).toBe(false); // ready, idle, nothing kept
    expect(of({ process: 'exited' }, ['turn'])).toBe(false);
  });

  it('a client or a hold (the daemon’s quiet) holds it', async () => {
    const spine = seam();
    await spine.ensure('command');
    spine.quiet(true);
    spine.quiet(false);
    await sleep(100);
    expect(spine.state()).toBe('loaded');
  });

  it('admits no new work while it waits for a setup that resolves after the quiet began; the request waits, then loads again', async () => {
    const spine = seam();
    const first = (await spine.ensure('command')) as FakeRoot;
    spine.quiet(true);
    await vi.waitFor(() => expect(spine.state()).toBe('loaded')); // the period runs
    const done = first.hold(); // a setup still running when the period ends
    await vi.waitFor(() => expect(spine.state()).toBe('releasing'), { timeout: 1_000 });
    let answered: SpineRoot | null = null;
    const request = spine.ensure('command').then((root) => void (answered = root));
    await sleep(80);
    expect(answered).toBeNull();
    expect(first.stop).not.toHaveBeenCalled();
    expect(logs).toContainEqual('[spine] the release waits for the spine’s work in flight');
    done();
    await request;
    expect(first.stop).toHaveBeenCalledOnce();
    expect(answered).not.toBe(first);
  });

  it('re-executes a unit daemon after a release: the link’s terminal close first, its drained batches folded, then the parts stop and the daemon restarts', async () => {
    const spine = seam({
      reexecute: true,
      endLink: async () => {
        ended += 1;
        link.batch('s1', 41); // what the link's drain delivers
        await sleep(5);
        link.batch('s1', 42);
      },
    });
    const root = (await spine.ensure('command')) as FakeRoot;
    root.stop.mockImplementation(() => void root.seen.push('stopped'));
    spine.quiet(true);
    await sleep(10);
    const done = root.hold(); // work that began once the period ran: the release waits for it
    await vi.waitFor(() => expect(spine.state()).toBe('releasing'));
    link.batch('s1', 40); // while the release settles
    done();
    await vi.waitFor(() => expect(restarts).toEqual(['spine released']));
    expect(ended).toBe(1);
    expect(root.seen).toEqual(['live batch s1 40', 'live batch s1 41', 'live batch s1 42', 'stopped']);
  });

  // Ticket 851 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, R4-7): a prestart is owned by the spine root that
  // asked for it, so the seam names each root's owner at its load and releases that owner's prestarts as it disposes of it
  it('gives each root a fresh prestart owner and releases its prestarts on the link once its parts stop', async () => {
    const spine = seam();
    link.answers.set('session.prestart.release', () => undefined);
    const first = (await spine.ensure('command')) as FakeRoot;
    const owner = first.deps.prestartOwner;
    expect(owner).toEqual(expect.any(String));
    first.stop.mockImplementation(() => void first.seen.push('stopped'));
    spine.quiet(true);
    await vi.waitFor(() => expect(spine.state()).toBe('cold'));
    const released = link.calls.filter((call) => call.name === 'session.prestart.release');
    expect(released).toEqual([{ name: 'session.prestart.release', input: { owner } }]);
    expect(first.seen.at(-1)).toBe('stopped');
    const second = (await spine.ensure('command')) as FakeRoot;
    expect(second.deps.prestartOwner).toEqual(expect.any(String));
    expect(second.deps.prestartOwner).not.toBe(owner);
  });

  it('sends no release to an engine host that is not ready (its prestarts ended with the connection)', async () => {
    const spine = seam();
    await spine.ensure('command');
    link.leave();
    await spine.stop();
    expect(link.calls.map((call) => call.name)).not.toContain('session.prestart.release');
  });

  it('stop at the daemon’s exit releases without re-executing', async () => {
    const spine = seam({ reexecute: true });
    const root = (await spine.ensure('command')) as FakeRoot;
    await spine.stop();
    expect(root.stop).toHaveBeenCalledOnce();
    expect(restarts).toEqual([]);
  });

  // P5 O3-D fix wave (sweep#1): the engine host advances its delivered cursor as it writes a batch, so a batch still on
  // the link when the parts stop is in no successor's connect burst; the exit drains the link into them first
  it('stop at the daemon’s exit drains the link into the loaded spine after its work settled, then stops the parts', async () => {
    const spine = seam({
      endLink: async () => {
        ended += 1;
        link.batch('s1', 51); // what the engine host wrote before it saw the end
        await sleep(5);
        link.batch('s1', 52);
      },
    });
    const root = (await spine.ensure('command')) as FakeRoot;
    root.stop.mockImplementation(() => void root.seen.push('stopped'));
    const done = root.hold(); // work that needs the link: it settles before the link ends
    const stopping = spine.stop();
    await sleep(10);
    expect(ended).toBe(0);
    done();
    await stopping;
    expect(ended).toBe(1);
    expect(root.seen).toEqual(['live batch s1 51', 'live batch s1 52', 'stopped']);
  });
});

describe('the daemon’s exit during a load', () => {
  it('stop is bounded while a load-time resync stalls: nothing stopped, closed or handed over under it', async () => {
    link.stream();
    const release = link.gate('engine.sessions'); // the load's resync stalls (its own bound is 30 s)
    const spine = seam();
    void spine.ensure('command').catch(() => {});
    await vi.waitFor(() => expect(roots).toHaveLength(1));
    const started = Date.now();
    await spine.stop();
    expect(Date.now() - started).toBeLessThan(1_000); // the exit's deadline (100 ms here, 5 s in the daemon)
    expect(roots[0]!.stop).not.toHaveBeenCalled(); // the root's barrier is still running: nothing closed under it
    const candidate = await takeSpineLock(profile, { build: 'the next writer', waitMs: 10, log: () => {} });
    expect(candidate.refused).not.toBeNull(); // the lock is left to the process's exit
    expect(logs).toContainEqual(expect.stringContaining('the exit leaves the load in flight'));
    release();
    await sleep(20);
    expect(roots[0]!.stop).not.toHaveBeenCalled();
  });

  it('a load that has not composed yet when the exit begins composes nothing afterwards', async () => {
    let open!: () => void;
    const opening = new Promise<void>((resolve) => (open = resolve));
    const spine = seam({
      load: async () => ({
        takeSpineLock,
        openSpineData: async (_profile, { lock }) => (await opening, { lock: lock!, refused: lock!.refused, machineSettings: null as never, paths: { client: '', machine: '' } }),
        startSpine: (deps) => {
          const root = new FakeRoot(deps.hosts, deps);
          roots.push(root);
          return root;
        },
      }),
    });
    const loaded = spine.ensure('command');
    await vi.waitFor(() => expect(logs).toContain('[spine] loading (command)'));
    await sleep(20); // the lock is taken; the data's open waits
    await spine.stop(); // bounded: the open is still in flight
    open();
    await expect(loaded).rejects.toThrow(/exiting/);
    expect(roots).toHaveLength(0); // no composition after the exit began
  });
});

describe('the yield', () => {
  const live = new Map<number, string>();
  const processes = { isAlive: (pid: number) => live.has(pid), procStartOf: (pid: number) => live.get(pid) ?? null };
  beforeEach(() => {
    live.clear();
    live.set(777, 'start-777');
  });

  it('releases a loaded spine once it settled, gives the lock up, refuses every load while the app lives, and loads again once it is gone', async () => {
    const spine = seam({ processes });
    const first = (await spine.ensure('command')) as FakeRoot;
    const done = first.hold();
    spine.yield(777);
    await sleep(30);
    expect(first.stop).not.toHaveBeenCalled(); // its writers first
    done();
    await vi.waitFor(() => expect(spine.state()).toBe('yielded'));
    expect(first.stop).toHaveBeenCalledOnce();
    // a second candidate takes the lock and gives it back meanwhile
    const candidate = await takeSpineLock(profile, { build: 'the old app', waitMs: 10, log: () => {} });
    expect(candidate.refused).toBeNull();
    candidate.release();
    await expect(spine.ensure('command')).rejects.toThrow(/yielded to pid 777/);
    live.delete(777);
    await vi.waitFor(() => expect(spine.state()).toBe('cold'));
    await expect(spine.ensure('command')).resolves.toBeDefined(); // the lock taken again
  });

  it('a yield whose writer never settles ends the process after its deadline, with the lock left for the exit path', async () => {
    const spine = seam({ processes });
    const first = (await spine.ensure('command')) as FakeRoot;
    first.hold(); // never resolves
    spine.yield(777);
    await vi.waitFor(() => expect(yieldExits).toBe(1), { timeout: 1_000 });
    expect(first.stop).not.toHaveBeenCalled(); // the exit ends the writer; nothing is handed over in process
    const candidate = await takeSpineLock(profile, { build: 'the old app', waitMs: 10, log: () => {} });
    expect(candidate.refused).not.toBeNull();
  });

  it('a yield lifted while its writer is still pending cancels the deadline: no exit with no app left to yield to', async () => {
    const spine = seam({ processes });
    const first = (await spine.ensure('command')) as FakeRoot;
    const done = first.hold();
    spine.yield(777);
    await sleep(30);
    live.delete(777); // the older app departs while the writer is pending
    await vi.waitFor(() => expect(spine.yieldedTo()).toBeNull());
    await sleep(300); // past yieldSettleMs (200)
    expect(yieldExits).toBe(0);
    done();
    await vi.waitFor(() => expect(spine.state()).toBe('cold'));
    expect(first.stop).toHaveBeenCalledOnce();
  });

  // The question sheet's C6.4 (R6): the spine refuses every command from the yield's first moment, so the cards
  // registration goes then, not once the writers settle and the state reads `yielded`; and it comes back at the lift.
  it('tells a yield as it begins and as it lifts, whatever the release’s state: the cards registration goes before `yielded` and returns at the lift', async () => {
    const home = join(profile, 'sminos');
    mkdirSync(home);
    const file = join(home, 'sheet', 'surfaces', 'mawsd-cards.json');
    const told: boolean[] = [];
    const cards = sheetReachSink({ home: async () => home, name: 'mawsd-cards', pid: process.pid, now: () => Date.now(), log: () => {} });
    const spine = seam({
      processes,
      onState: (state, detail) => {
        states.push(detail === null ? state : `${state}: ${detail}`);
        cards.spineState(state);
      },
      onYield: (yielding) => {
        told.push(yielding);
        cards.yielding(yielding);
      },
    });
    cards.set({ url: 'https://desk.example/cards/mref-0000000000000001', projects: ['p1'] });
    await vi.waitFor(() => expect(existsSync(file)).toBe(true));
    const first = (await spine.ensure('command')) as FakeRoot;
    const done = first.hold(); // a writer still settling
    spine.yield(777);
    expect(told).toEqual([true]);
    expect(spine.state()).toBe('releasing');
    expect(existsSync(file), 'gone at the yield, the writer still settling').toBe(false);
    await expect(spine.ensure('command')).rejects.toThrow(/yielded to pid 777/);
    cards.set({ url: 'https://desk.example/cards/mref-0000000000000001', projects: ['p1'] }); // the endpoint's beat meanwhile
    expect(existsSync(file)).toBe(false);
    live.delete(777); // the older app departs while the writer is pending: the yield lifts
    await vi.waitFor(() => expect(spine.yieldedTo()).toBeNull());
    expect(told).toEqual([true, false]);
    expect(spine.state()).toBe('releasing');
    expect(JSON.parse(readFileSync(file, 'utf8')), 'written again at the lift').toMatchObject({ v: 2, projects: ['p1'] });
    done();
    await vi.waitFor(() => expect(spine.state()).toBe('cold'));
    expect(existsSync(file)).toBe(true);
    // a yield that runs its course: told once at its start, the file gone throughout, back once it lifts
    live.set(777, 'start-777');
    spine.yield(777);
    await vi.waitFor(() => expect(spine.state()).toBe('yielded'));
    expect(told).toEqual([true, false, true]);
    expect(existsSync(file)).toBe(false);
    live.delete(777);
    await vi.waitFor(() => expect(spine.state()).toBe('cold'));
    expect(told).toEqual([true, false, true, false]);
    expect(existsSync(file)).toBe(true);
  });

  it('a yield lifted while the load goes on: the load completes and what arrives from then on folds', async () => {
    link.stream();
    const release = link.gate('engine.sessions');
    const spine = seam({ processes });
    const loaded = spine.ensure('command');
    await vi.waitFor(() => expect(roots).toHaveLength(1));
    spine.yield(777);
    live.delete(777);
    await vi.waitFor(() => expect(logs).toContain('[spine] the yield to pid 777 lifted'));
    link.batch('s1', 5); // held again: the load's barrier drains it
    release();
    const root = (await loaded) as FakeRoot;
    link.batch('s1', 6);
    expect(root.seen).toEqual(['resync', 'resync paged (ok)', 'held batch s1 5', 'live batch s1 6']);
    expect(spine.state()).toBe('loaded');
  });

  // P5 O3-D M5 (Interfaces §L, D21): the second signal, read at each load attempt
  it('a yield candidate named at a load attempt yields instead of loading, takes no lock, and the load goes on once lifted', async () => {
    let candidate: number | null = 777;
    const spine = seam({ processes, yieldCandidate: () => candidate });
    await expect(spine.ensure('command')).rejects.toThrow(/yielded to pid 777/);
    expect(spine.yieldedTo()).toBe(777);
    expect(spine.state()).toBe('yielded');
    expect(loads).toBe(0);
    const another = await takeSpineLock(profile, { build: 'the old app', waitMs: 10, log: () => {} }); // no lock was taken
    expect(another.refused).toBeNull();
    another.release();
    candidate = null;
    spine.yield(null); // a post-D hello announced the pid (daemon.ts)
    expect(spine.yieldedTo()).toBeNull();
    await expect(spine.ensure('command')).resolves.toBeDefined();
  });

  // The cross-build check's `(update, daemon)` scene (run 41156614454) and the architect's ruling (B): a fresh mawsd's
  // connect burst from a kept engine host arrives before the launching app's hello; its batch wakes a load and D21's
  // second signal names that app (no hello yet, no spine.lock), so the seam yields provisionally and holds; the hello
  // lists machine.spine and lifts it, which resumes the load: the coalesced parts (a permission raised while no app ran is
  // only its `session.brokerItems`), the resync, then the hold in order, an error raised between the yield and the lift
  // among it.
  const failed = (seq: number) => ({ appSessionId: 's1', events: [ev('turn.ended', { id: `s1:L1:${seq}:0`, seq, isError: true })] }); // an error item's turn
  const asked = (summary: string) => ({ appSessionId: 's1', items: [{ summary }] });
  const provisionally = async (candidate: () => number | null) => {
    link.stream(); // a permanent link streams from its welcome
    const spine = seam({ processes, yieldCandidate: candidate });
    link.emit('session.status', working('s1')); // the burst: coalesced while cold
    link.emit('session.brokerItems', asked('Bash: git log'));
    link.batch('s1', 1); // the trigger, met by the candidate
    await vi.waitFor(() => expect(spine.state()).toBe('yielded'));
    expect(logs).toContain('[spine] yielding to pid 777, provisionally: what arrives is held until its hello');
    return spine;
  };

  it('a provisional yield holds what arrives; the lift resumes the load, which folds the hold after the coalesced parts', async () => {
    let candidate: number | null = 777;
    const spine = await provisionally(() => candidate);
    link.emit('session.eventBatch', failed(2)); // between the yield and the lift
    link.emit('session.brokerItems', asked('Bash: git status'));
    expect(roots).toHaveLength(0); // nothing delivered while provisional
    candidate = null;
    spine.yield(null); // the app's hello lists machine.spine
    await vi.waitFor(() => expect(spine.state()).toBe('loaded')); // the lift itself resumed the load
    const root = roots[0]!;
    expect(root.seen).toEqual([
      'coalesced status s1 ready',
      'coalesced brokerItems s1 Bash: git log',
      'resync',
      'resync paged (ok)',
      'held batch s1 1',
      'held batch s1 2 (turn.ended)',
      'held brokerItems s1 Bash: git status',
    ]);
    expect(spine.status().heldDropped).toBe(0);
  });

  // P5 O4 D43, the task review: an agent's dataset refresh held across a provisional yield is a need the lift's load keeps
  // (wanted: an engine host that is not ready is sent its requests); a batch held across the same lift wakes none.
  it.each([
    ['an agent’s dataset refresh is a need', () => link.emit('maws.artifact.datasetRefresh', { requestId: '00000000-0000-4000-8000-000000000001' }), 1],
    ['a batch alone is none', () => link.emit('session.eventBatch', failed(2)), 0],
  ])('held across a provisional yield, %s of the load its lift resumes', async (_what, announce, sent) => {
    let candidate: number | null = 777;
    const spine = await provisionally(() => candidate);
    announce(); // held
    candidate = null;
    spine.yield(null); // the app's hello lists machine.spine
    await vi.waitFor(() => expect(spine.state()).toBe('loaded'));
    link.leave();
    const answer = await roots[0]!.hosts.dispatch('engine-host', 'engine.ping', undefined);
    expect(link.calls.filter((call) => call.name === 'engine.ping')).toHaveLength(sent);
    if (sent === 0) expect(answer).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
  });

  // (the re-review) the announcement itself the first trigger: its own load attempt meets the candidate, and the yield it
  // makes holds its need for the lift
  it('a dataset refresh that wakes a cold seam into a provisional yield is a need of the load its lift resumes', async () => {
    let candidate: number | null = 777;
    link.stream();
    const spine = seam({ processes, yieldCandidate: () => candidate });
    link.emit('maws.artifact.datasetRefresh', { requestId: '00000000-0000-4000-8000-000000000001' }); // the trigger, met by the candidate
    await vi.waitFor(() => expect(spine.state()).toBe('yielded'));
    candidate = null;
    spine.yield(null); // the app's hello lists machine.spine
    await vi.waitFor(() => expect(spine.state()).toBe('loaded'));
    link.leave();
    await roots[0]!.hosts.dispatch('engine-host', 'engine.ping', undefined);
    expect(link.calls.filter((call) => call.name === 'engine.ping')).toHaveLength(1);
  });

  // ...and a hold discarded takes its need with it: once confirmed, the next event's load is no longer wanted
  it('a provisional yield confirmed forgets the dataset refresh it held: a batch’s load after it stays unwanted', async () => {
    const spine = await provisionally(() => (live.has(777) ? 777 : null));
    link.emit('maws.artifact.datasetRefresh', { requestId: '00000000-0000-4000-8000-000000000001' }); // held
    spine.yield(777); // its hello lists no machine.spine
    live.delete(777);
    await vi.waitFor(() => expect(spine.state()).toBe('cold'));
    link.batch('s1', 3);
    await vi.waitFor(() => expect(spine.state()).toBe('loaded'));
    link.leave();
    expect(await roots[0]!.hosts.dispatch('engine-host', 'engine.ping', undefined)).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
  });

  // Confirmed, the yield is a yield as before: its hold discarded, counted; the coalesced parts kept for the load after it
  // lifts (the latest while yielded included).
  it.each([
    ['its hello lists no machine.spine', (spine: LazySpine) => spine.yield(777)],
    ['no hello came in time', async () => void (await sleep(150))],
  ])('a provisional yield confirmed (%s) discards its hold and keeps the coalesced parts', async (_why, confirm) => {
    const spine = await provisionally(() => (live.has(777) ? 777 : null));
    link.emit('session.eventBatch', failed(2));
    await confirm(spine);
    await vi.waitFor(() => expect(logs).toContainEqual(expect.stringMatching(/^\[spine\] the yield to pid 777 confirmed: /)));
    expect(spine.status().heldDropped).toBe(2);
    link.emit('session.brokerItems', asked('Bash: git status')); // while yielded: kept as the latest
    link.batch('s1', 3); // dropped
    live.delete(777); // the app departs: the yield lifts
    await vi.waitFor(() => expect(spine.state()).toBe('cold'));
    expect(roots).toHaveLength(0); // a confirmed yield's lift resumes nothing
    const root = (await spine.ensure('command')) as FakeRoot;
    expect(root.seen).toEqual(['coalesced status s1 ready', 'coalesced brokerItems s1 Bash: git status', 'resync', 'resync paged (ok)']); // nothing held
  });

  // Review of (B): a burst's later sessions' whole-state parts reach only the hold; confirmed, they stay the latest kept.
  it('a confirmed provisional yield keeps the whole-state parts that reached only its hold', async () => {
    const spine = await provisionally(() => (live.has(777) ? 777 : null));
    link.emit('session.status', working('s2')); // the burst goes on after its trigger: held
    link.emit('session.brokerItems', { appSessionId: 's2', items: [{ summary: 'Bash: ls' }] });
    spine.yield(777); // its hello lists no machine.spine
    live.delete(777);
    await vi.waitFor(() => expect(spine.state()).toBe('cold'));
    const root = (await spine.ensure('command')) as FakeRoot;
    expect(root.seen.filter((line) => line.startsWith('coalesced'))).toEqual(['coalesced status s1 ready', 'coalesced brokerItems s1 Bash: git log', 'coalesced status s2 ready', 'coalesced brokerItems s2 Bash: ls']);
  });

  it('a provisional yield whose app is gone before its hello is confirmed: its hold discarded, the spine cold', async () => {
    const spine = await provisionally(() => (live.has(777) ? 777 : null));
    live.delete(777);
    await vi.waitFor(() => expect(spine.state()).toBe('cold'));
    expect(logs).toContain('[spine] the yield to pid 777 confirmed: pid 777 is gone');
    expect(spine.status().heldDropped).toBe(1);
  });

  // Review round 1 of #386 and its round-2 finding: the parts are one link's state. A link that leaves `ready` voids
  // them, kept or held, and what it still delivers before the next link is ready (a recycled connection's drain) is no
  // part of the next one's.
  it('a link that leaves ready voids the whole-state parts, kept or held, and those it delivers until the next is ready', async () => {
    let candidate: number | null = 777;
    const spine = await provisionally(() => candidate);
    link.emit('session.brokerItems', asked('Bash: git status')); // held
    link.leave(); // the engine host is gone, and with it s1's launch
    link.emit('session.brokerItems', asked('Bash: git diff')); // the old link's drain
    link.emit('session.status', working('s1'));
    link.arrive();
    link.stream();
    link.emit('session.status', working('s2')); // its successor's burst
    candidate = null;
    spine.yield(null);
    await vi.waitFor(() => expect(spine.state()).toBe('loaded'));
    expect(roots[0]!.seen).toEqual(['resync', 'resync paged (ok)', 'held batch s1 1', 'held status s2 ready']);
  });

  it('a yield during a load discards its hold, counted, and a cold seam just refuses until the pid is gone', async () => {
    link.stream();
    const release = link.gate('engine.sessions');
    const spine = seam({ processes });
    link.batch('s1', 1);
    await vi.waitFor(() => expect(roots).toHaveLength(1));
    spine.yield(777);
    release();
    await vi.waitFor(() => expect(spine.state()).toBe('yielded'));
    expect(spine.status().heldDropped).toBe(1);
    link.batch('s1', 2); // nothing wakes a yielded seam
    await sleep(10);
    expect(roots).toHaveLength(1);
  });
});

// The Task Board's B3 M4 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md, "Release", Q23; the sheet holder's
// HR4): the seam tells the root a release has begun before it waits for the root's work, on a release and on the load
// that must yield. The root here holds a real board waker (src/services/task-board/waker.ts) over a scripted door and
// fake sessions whose `want` and `acquire` the test holds; its passes are the root's work, and its `releasing` is fanned
// out as the real root's is (each part in its own try), beside a part that throws.
describe('the release’s notice to the root (HR4), with the board’s waker in it', () => {
  const live = new Map<number, string>();
  const processes = { isAlive: (pid: number) => live.has(pid), procStartOf: (pid: number) => live.get(pid) ?? null };
  const S1 = '5eed0000-0000-4000-8000-0000000000b1';
  const S2 = '5eed0000-0000-4000-8000-0000000000b2';
  const A = 'app-board-a' as AppSessionId;
  const B = 'app-board-b' as AppSessionId;
  beforeEach(() => {
    live.clear();
    live.set(777, 'start-777');
  });

  // One door, one set of sessions and one clock for every root the seam composes: a new root is a new load over the
  // same store and index
  function wakerRoots(rows: WaitingRow[]) {
    const clock = fakeClock();
    const door = scriptedBoard(rows);
    door.board.now = clock.now;
    const { fake, sessions, host, lastWriter } = fakeSessions(door.board.calls);
    const order: string[] = [];
    const wakers: BoardWaker[] = [];
    const wakerLogs: string[] = [];
    const startWaker = (work: Work) => startBoardWaker({ board: door.deps, watch: fakeWatch().deps, sessions, host, lastWriter, work, clock, log: (line) => void wakerLogs.push(line) });
    const entry: SpineEntry = {
      takeSpineLock,
      openSpineData: async (_profile, { lock }) => ({ lock: lock!, refused: lock!.refused, machineSettings: null as never, paths: { client: '', machine: '' } }),
      startSpine: (deps) => {
        const root = new FakeRoot(deps.hosts, deps);
        roots.push(root);
        const work = new Work();
        const waker = startWaker(work);
        wakers.push(waker);
        const busy = root.busy.bind(root);
        const settled = root.settled.bind(root);
        Object.assign(root, {
          busy: () => busy() || work.busy(),
          settled: async () => {
            order.push('settled');
            await settled();
            await work.settled();
          },
          releasing: () => {
            order.push('releasing');
            stopParts('the test root (releasing)', [['a part that throws', () => { throw new Error('a part that fails at the notice'); }], ['board waker', () => waker.quiesce()]], (line) => void logs.push(line));
          },
        });
        root.stop.mockImplementation(() => {
          order.push('stop');
          waker.stop();
        });
        return root;
      },
    };
    const count = (call: string) => door.board.calls.filter((name) => name === call).length;
    return { clock, door: door.board, fake, order, wakers, wakerLogs, entry, count, startWaker };
  }

  it('a release begun while a start awaits `want`: told before the first settle, the pass ends with `want` unresolved, nothing is acquired, the settle does not wait, no timer fires, and a part that throws is logged and passed over', async () => {
    const w = wakerRoots([waitingRow({ session: S2, seq: 3 }), waitingRow({ session: S1, key: 't2.1', seq: 4 })]);
    w.fake.add(A, S1);
    w.fake.add(B, S2);
    w.fake.outcomes.push({ status: 'failed', appSessionId: B, message: 'the session is still stopping', resources: {} as never }); // B's retry armed
    const want = held();
    w.fake.want = () => (w.fake.wants === 1 ? Promise.resolve() : want.promise);
    const spine = seam({ load: async () => (loads++, w.entry) });
    await spine.ensure('command');
    await vi.waitFor(() => expect(w.fake.wants).toBe(2));
    expect(w.clock.armed()).toEqual([5_000]);
    const started = Date.now();
    await spine.stop();
    expect(Date.now() - started).toBeLessThan(100); // the stop's budget: the settle did not wait for `want`
    expect(w.order[0]).toBe('releasing');
    expect(w.order.at(-1)).toBe('stop');
    expect(logs).toContain('[shutdown] the test root (releasing): a part that throws failed; going on');
    expect(logs.filter((line) => line.includes('in flight to the exit'))).toEqual([]);
    expect(w.clock.armed()).toEqual([]);
    w.clock.advance(5_000);
    want.resolve();
    await sleep(20);
    expect(w.fake.acquired.map((call) => call.appSessionId)).toEqual([B]); // the first, before the release; none since
    expect(w.wakers[0]!.running()).toBe(false);
  });

  it('a release begun while `acquire` is unanswered: the settle waits; at `ready` one `tell` is sent and its answer waited for, then the root is idle, and a `not-running` arms nothing', async () => {
    const w = wakerRoots([waitingRow({ session: S1 })]);
    w.fake.add(A, S1);
    const acquisition = held<AcquireOutcome>();
    w.fake.outcomes.push(acquisition.promise);
    w.door.answers.push(refusedAll('not-running'));
    const spine = seam({ processes, load: async () => (loads++, w.entry) });
    const root = (await spine.ensure('command')) as FakeRoot;
    await vi.waitFor(() => expect(w.count('acquire')).toBe(1));
    spine.yield(777);
    await sleep(30);
    expect(w.order).toEqual(['releasing', 'settled']); // waiting for the acquisition
    expect(root.stop).not.toHaveBeenCalled();
    acquisition.resolve({ status: 'ready', appSessionId: A, launched: true, joined: false });
    await vi.waitFor(() => expect(spine.state()).toBe('yielded'));
    expect(w.count('tell')).toBe(1);
    expect(root.stop).toHaveBeenCalledOnce();
    expect(w.clock.armed()).toEqual([]);
    expect(yieldExits).toBe(0);
  });

  it('on the load that must yield, with a start in `want`: told before that path’s settle, nothing acquired', async () => {
    link.stream();
    const open = link.gate('engine.sessions');
    const w = wakerRoots([waitingRow({ session: S1 })]);
    w.fake.add(A, S1);
    const want = held();
    w.fake.want = () => want.promise;
    const spine = seam({ processes, load: async () => (loads++, w.entry) });
    const loading = spine.ensure('command');
    await vi.waitFor(() => expect(w.fake.wants).toBe(1));
    spine.yield(777);
    open();
    await expect(loading).rejects.toThrow(/yielded/);
    await vi.waitFor(() => expect(spine.state()).toBe('yielded'));
    expect(w.order.slice(0, 2)).toEqual(['releasing', 'settled']);
    expect(w.order.at(-1)).toBe('stop');
    want.resolve();
    await sleep(20);
    expect(w.count('acquire')).toBe(0);
  });

  it('on the load that must yield, with `acquire` unanswered: the settle waits for it and for the telling’s first call', async () => {
    link.stream();
    const open = link.gate('engine.sessions');
    const w = wakerRoots([waitingRow({ session: S1 })]);
    w.fake.add(A, S1);
    const acquisition = held<AcquireOutcome>();
    w.fake.outcomes.push(acquisition.promise);
    const spine = seam({ processes, load: async () => (loads++, w.entry) });
    const loading = spine.ensure('command');
    await vi.waitFor(() => expect(w.count('acquire')).toBe(1));
    spine.yield(777);
    open();
    await sleep(30);
    expect(w.order).toEqual(['releasing', 'settled']);
    expect(roots[0]!.stop).not.toHaveBeenCalled();
    acquisition.resolve({ status: 'ready', appSessionId: A, launched: true, joined: false });
    await expect(loading).rejects.toThrow(/yielded/);
    await vi.waitFor(() => expect(spine.state()).toBe('yielded'));
    expect([w.count('tell'), w.door.rows[0]!.retold !== null]).toEqual([1, true]);
    expect(roots[0]!.stop).toHaveBeenCalledOnce();
  });

  it('the stop’s deadline cuts a start at `acquire` as an interrupted delivery: nothing stopped under it; the next load tells the session it finds running, with no acquire', async () => {
    const w = wakerRoots([waitingRow({ session: S1 })]);
    w.fake.add(A, S1);
    w.fake.outcomes.push(new Promise<AcquireOutcome>(() => {})); // the process dies before it is answered
    const spine = seam({ load: async () => (loads++, w.entry) });
    const root = (await spine.ensure('command')) as FakeRoot;
    await vi.waitFor(() => expect(w.count('acquire')).toBe(1));
    await spine.stop();
    expect(logs).toContain('[spine] the exit leaves the spine’s work in flight to the exit; nothing stopped under it');
    expect(root.stop).not.toHaveBeenCalled();
    expect(w.count('tell')).toBe(0);
    // the next load: the session came up, untold, and its row is still owed
    w.fake.set(S1, { holder: { kind: 'self' } as SessionRecord['holder'] });
    w.door.rows[0]!.target.state = 'running';
    const next = w.startWaker(new Work());
    await vi.waitFor(() => expect(w.count('tell')).toBe(1));
    expect(w.count('acquire')).toBe(1);
    next.stop();
  });

  it('is one-way: a release once begun never brings that root back to loaded; a request meanwhile loads a new root, and the quiesced waker stays quiet', async () => {
    const w = wakerRoots([waitingRow({ session: S1 })]);
    w.fake.add(A, S1);
    const acquisition = held<AcquireOutcome>();
    w.fake.outcomes.push(acquisition.promise);
    const spine = seam({ processes, load: async () => (loads++, w.entry) });
    const first = (await spine.ensure('command')) as FakeRoot;
    await vi.waitFor(() => expect(w.count('acquire')).toBe(1));
    spine.yield(777);
    live.delete(777); // the yield lifted while the release waits
    await vi.waitFor(() => expect(spine.yieldedTo()).toBeNull());
    const again = spine.ensure('command'); // a request during the release
    await sleep(30);
    expect(spine.state()).toBe('releasing');
    acquisition.resolve({ status: 'ready', appSessionId: A, launched: true, joined: false });
    const second = await again;
    expect(second).not.toBe(first);
    expect(first.stop).toHaveBeenCalledOnce();
    const after = states.slice(states.indexOf('releasing') + 1);
    expect(after.findIndex((state) => state.startsWith('loaded'))).toBeGreaterThan(after.findIndex((state) => state.startsWith('cold')));
    expect(after.findIndex((state) => state.startsWith('cold'))).toBeGreaterThanOrEqual(0);
    expect(w.wakers[0]!.running()).toBe(false);
    await vi.waitFor(() => expect(w.wakers[1]!.running()).toBe(true));
  });
});
