// The supervisor's own life (E10 execution document, §Design 1 "Idle exit, and idle rows", "Stop all"; Task 2.3): the
// idle exit's clock, exit-when-idle, the idle-row release's policy, the host.* commands and the status event, over a
// fake process table and plugin runner with the clock faked.
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectorWord } from '@shared/customized/act-connectors';
import { marksUnder } from '@shared/customized/marks';
import { Applying, type ApplyDeps } from './customization/apply';
import { lookAtConnectors } from './customization/look';
import { atomicWriteChunks } from '@shared/fs/atomic-write';
import { IndexStore } from './store/index-store';
import { PrefixHasher } from './fs/prefix-digest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandInput, CommandName, CommandOutput } from '@shared/ipc/schema';
import type { SupervisorStatus } from '@shared/ipc/schema/host';
import { validateCommandOutput, validateEventPayload } from '@shared/ipc/validate';
import { endableClientRef, type ClientRef } from '@shared/ipc/client'; // P5 O2 M2
import type { MachineRole } from './role'; // P5 O2 M2
import type { EngineSessionStatus } from '@shared/engine/status';
import type { AppSessionId } from '@shared/graph/ids';
import { GROWTH_BYTES, idleCollector } from '@shared/host/idle-collect';
import { scriptedSession } from './conformance/session-harness';
import { ProcessTable } from './process-table';
import { MemorySessionStateStore } from './store/memory-session-state-store';
import { DEFAULT_IDLE_EXIT_MS, SERVER_RELEASE_MS, Supervision, type SupervisionDeps, type SupervisorExit, type SupervisorIdentity } from './supervision';

const T0 = new Date('2026-10-06T10:00:00.000Z');
const IDLE = 60_000;
const IDENTITY: SupervisorIdentity = { pid: 4321, startedAt: T0.toISOString(), buildId: '0123456789abcdef', protocol: 1, wire: 'fedcba9876543210', socketPath: null, logPath: null };
const DETACHED: SupervisorIdentity = { ...IDENTITY, socketPath: '/u/supervisor/host.sock', logPath: '/u/supervisor/host.log' };

function harness(mode: 'utility' | 'detached' = 'detached', role: MachineRole = 'laptop', extra: Pick<SupervisionDeps, 'idleRelease' | 'stopIndexStore' | 'setup'> = {}) {
  const rows: { lifecycle: 'starting' | 'initializing' | 'ready' | 'exiting' | 'exited'; status: () => { holder: { pid: number; holderId: string; adopted: boolean } | null }; calls: number; tool: string | null; inFlightThroughDelivery(): number; deliveringTool(): string | null }[] = [];
  const statusListeners = new Set<() => void>();
  const deliveryListeners = new Set<() => void>(); // P5 O16 M3c fix wave 2
  const rowListeners = new Set<() => void>();
  const releases: { idleMs: number | null; active: boolean; ignoreInterest?: boolean; byAttention?: boolean }[] = [];
  const interest: { holder: ClientRef; sessions: readonly string[]; attention: unknown }[] = []; // P5 O2 M2; M14: attention
  const table = {
    list: () => rows,
    onChange: (listener: () => void) => (statusListeners.add(listener), () => statusListeners.delete(listener)),
    onRowsChanged: (listener: () => void) => (rowListeners.add(listener), () => rowListeners.delete(listener)),
    onDeliveryChanged: (listener: () => void) => (deliveryListeners.add(listener), () => deliveryListeners.delete(listener)), // P5 O16 M3c fix wave 2
    setIdleRelease: (policy: { idleMs: number | null; active: boolean; ignoreInterest?: boolean; byAttention?: boolean }) => void releases.push({ ...policy }),
    setInterest: (holder: ClientRef, sessions: readonly string[], attention: unknown) => void interest.push({ holder, sessions: [...sessions], attention }), // P5 O2 M2; M14
    // P5 O16 M3b: the rows the handover froze (the harness's `draining`), frozen once
    freezeForHandover: () => {
      freezes += 1;
      return draining;
    },
  };
  let freezes = 0;
  const draining: DrainingFake[] = [];
  const plugins = { held: false, idle: new Set<() => void>() };
  const emitted: SupervisorStatus[] = [];
  const lines: string[] = [];
  let shutdowns = 0;
  const shutdown = vi.fn(async (graceMs: number) => {
    shutdowns += 1;
    void graceMs;
    for (const row of rows) row.lifecycle = 'exited';
    for (const listener of statusListeners) listener(); // the rows' exits arrive during the shutdown
    return { stopped: rows.length, forced: 0 };
  });
  const supervision = new Supervision({
    mode, identity: IDENTITY, table: table as never, role, // P5 O2 M2
    plugins: { busy: () => plugins.held, onIdle: (listener) => (plugins.idle.add(listener), () => plugins.idle.delete(listener)), onBusy: () => () => {} },
    shutdown,
    emit: (status) => {
      const checked = validateEventPayload('host.supervisorStatus', status);
      if (!checked.ok) throw new Error(`invalid host.supervisorStatus: ${JSON.stringify(checked.issues)}`);
      emitted.push(status);
      return true;
    },
    log: (line) => void lines.push(line),
    ...extra, // P5 O16 M3c fix wave 2
  });
  const handlers = new Map<string, (input: unknown, ctx: { client: ClientRef }) => Promise<unknown>>();
  const hooks: (() => void)[] = [];
  supervision.register((name, handler) => void handlers.set(name, handler as (input: unknown, ctx: { client: ClientRef }) => Promise<unknown>), { onConnect: (hook) => void hooks.push(hook) });
  const call = async <N extends CommandName>(name: N, input: CommandInput<N>, client: ClientRef = endableClientRef('1')): Promise<CommandOutput<N>> => {
    const value = await handlers.get(name)!(input, { client });
    const checked = validateCommandOutput(name, value);
    if (!checked.ok) throw new Error(`invalid output of ${name}: ${checked.error.message}`);
    return checked.value;
  };
  const exits: SupervisorExit[] = [];
  const start = () => supervision.started(DETACHED, (reason) => void exits.push(reason));
  const launch = (hosted = false) => {
    const row: (typeof rows)[number] = {
      lifecycle: 'ready', status: () => ({ holder: hosted ? { pid: 7000 + rows.length, holderId: `L${rows.length}`, adopted: false } : null }), // P5 O16 M2: under a session host
      calls: 0, tool: null, inFlightThroughDelivery: () => row.calls, deliveringTool: () => row.tool, // P5 O16 M3c fix wave 2
    };
    rows.push(row);
    for (const listener of rowListeners) listener();
  };
  // P5 O16 M3c fix wave 2: a row's calls in flight through delivery, as its session tells them (`delivery`)
  const deliver = (i: number, calls: number, tool: string | null) => {
    rows[i]!.calls = calls;
    rows[i]!.tool = tool;
    for (const listener of deliveryListeners) listener();
  };
  const exitRow = (i = 0) => {
    rows[i]!.lifecycle = 'exited';
    for (const listener of statusListeners) listener();
  };
  const pluginsIdle = () => {
    plugins.held = false;
    for (const listener of plugins.idle) listener();
  };
  return { supervision, rows, releases, interest, plugins, emitted, lines, shutdown, shutdowns: () => shutdowns, handlers, hooks, call, exits, start, launch, deliver, exitRow, pluginsIdle, draining, freezes: () => freezes };
}

// P5 O16 M3b: a frozen row as the drain sees it: its calls in flight, settled one by one (`retire`), and its detach.
interface DrainingFake {
  inFlight: number;
  tool: string | null; // P5 O16 M3c fix wave 2
  detached: string[];
  inFlightThroughDelivery(): number;
  deliveringTool(): string | null;
  drained(): Promise<void>;
  detach(reason: 'handover' | 'exit'): Promise<void>;
  retire(): void;
}
function drainingRow(inFlight: number): DrainingFake {
  let drained: () => void = () => {};
  const done = new Promise<void>((resolve) => (drained = resolve));
  const row: DrainingFake = {
    inFlight, tool: inFlight > 0 ? 'show_pane' : null, detached: [],
    inFlightThroughDelivery: () => row.inFlight,
    deliveringTool: () => row.tool,
    drained: () => (row.inFlight === 0 ? Promise.resolve() : done),
    detach: async (reason) => void row.detached.push(reason),
    retire: () => {
      row.inFlight -= 1;
      if (row.inFlight === 0) {
        row.tool = null;
        drained();
      }
    },
  };
  return row;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'Date'] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the supervisor’s idle exit (detached)', () => {
  it('exits after the idle time with no client, no live row and an empty plugin runner; the status names when', async () => {
    const h = harness();
    h.start();
    expect(h.supervision.status()).toMatchObject({ mode: 'detached', idleExitMs: DEFAULT_IDLE_EXIT_MS, idleExitAt: new Date(T0.getTime() + DEFAULT_IDLE_EXIT_MS).toISOString(), socketPath: DETACHED.socketPath });
    await vi.advanceTimersByTimeAsync(DEFAULT_IDLE_EXIT_MS - 1);
    expect(h.exits).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.exits).toEqual(['idle']);
  });

  it('waits while a client is connected; its disconnect starts the clock afresh, a connect resets it', async () => {
    const h = harness();
    h.start();
    await h.call('host.configure', { idleExitMs: IDLE });
    h.supervision.clientChanged(true);
    expect(h.supervision.status().idleExitAt).toBeNull();
    await vi.advanceTimersByTimeAsync(5 * IDLE);
    expect(h.exits).toEqual([]);
    h.supervision.clientChanged(false);
    await vi.advanceTimersByTimeAsync(IDLE / 2);
    h.supervision.clientChanged(true);
    h.supervision.clientChanged(false);
    await vi.advanceTimersByTimeAsync(IDLE - 1);
    expect(h.exits).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.exits).toEqual(['idle']);
  });

  it('waits while a row is live: the clock starts at the last live row’s exit, and a launch resets it', async () => {
    const h = harness();
    h.start();
    await h.call('host.configure', { idleExitMs: IDLE });
    h.launch();
    await vi.advanceTimersByTimeAsync(5 * IDLE);
    expect(h.exits).toEqual([]);
    h.exitRow();
    await vi.advanceTimersByTimeAsync(IDLE - 10);
    h.launch(); // a launch inside the window
    await vi.advanceTimersByTimeAsync(5 * IDLE);
    expect(h.exits).toEqual([]);
    vi.setSystemTime(Date.now() + 1_000);
    const exitedAt = Date.now();
    h.exitRow(1);
    expect(h.supervision.status().idleExitAt).toBe(new Date(exitedAt + IDLE).toISOString());
    await vi.advanceTimersByTimeAsync(IDLE);
    expect(h.exits).toEqual(['idle']);
  });

  it('is checked when it fires: work the runner took unannounced keeps the supervisor, and its end re-arms the clock', async () => {
    const h = harness();
    h.start();
    await h.call('host.configure', { idleExitMs: IDLE });
    await vi.advanceTimersByTimeAsync(IDLE / 2);
    h.plugins.held = true; // a read started without a change the supervisor hears of
    await vi.advanceTimersByTimeAsync(IDLE);
    expect(h.exits).toEqual([]);
    expect(h.supervision.status().idleExitAt).toBeNull();
    h.pluginsIdle();
    await vi.advanceTimersByTimeAsync(IDLE);
    expect(h.exits).toEqual(['idle']);
  });

  it('host.configure moves the deadline from the same start, and null is never', async () => {
    const h = harness();
    h.start();
    await h.call('host.configure', { idleExitMs: IDLE });
    await vi.advanceTimersByTimeAsync(IDLE / 2);
    expect(await h.call('host.configure', { idleExitMs: 2 * IDLE })).toBeUndefined();
    expect(h.supervision.status().idleExitAt).toBe(new Date(T0.getTime() + 2 * IDLE).toISOString());
    await vi.advanceTimersByTimeAsync(IDLE);
    expect(h.exits).toEqual([]);
    await h.call('host.configure', { idleExitMs: null });
    await vi.advanceTimersByTimeAsync(100 * IDLE);
    expect(h.exits).toEqual([]);
    expect(h.supervision.status()).toMatchObject({ idleExitMs: null, idleExitAt: null });
  });
});

describe('exit-when-idle (detached)', () => {
  it('fires at the last live row’s exit, client connected or not', async () => {
    const h = harness();
    h.start();
    h.supervision.clientChanged(true);
    h.launch();
    h.launch();
    await h.call('host.exitWhenIdle', { armed: true });
    expect(h.supervision.status().exitWhenIdle).toBe(true);
    h.exitRow(0);
    expect(h.exits).toEqual([]);
    h.exitRow(1);
    expect(h.exits).toEqual(['exitWhenIdle']);
    h.exitRow(1);
    expect(h.exits).toEqual(['exitWhenIdle']); // once
  });

  it('armed with nothing live, it exits at once; it waits for the plugin runner; disarmed, it does not', async () => {
    const now = harness();
    now.start();
    now.supervision.armExitWhenIdle(true); // the socket layer's exit {when: 'idle'}
    expect(now.exits).toEqual(['exitWhenIdle']);
    const busy = harness();
    busy.plugins.held = true;
    busy.start();
    busy.supervision.clientChanged(true);
    busy.supervision.armExitWhenIdle(true);
    expect(busy.exits).toEqual([]);
    busy.pluginsIdle();
    expect(busy.exits).toEqual(['exitWhenIdle']);
    const disarmed = harness();
    disarmed.start();
    disarmed.supervision.clientChanged(true);
    disarmed.launch();
    disarmed.supervision.armExitWhenIdle(true);
    disarmed.supervision.armExitWhenIdle(false);
    disarmed.exitRow();
    expect(disarmed.exits).toEqual([]);
  });
});

// P5 O2 M2: the idle release keyed on interest (idle-release.ts holds the rule; Supervision its policy).
describe('the idle release’s policy', () => {
  it('is active from the start with no client connected, with the idle time; interest is ignored while exit-when-idle is armed', async () => {
    const h = harness();
    expect(h.releases.at(-1)).toEqual({ idleMs: DEFAULT_IDLE_EXIT_MS, active: true, ignoreInterest: false, byAttention: true });
    expect(DEFAULT_IDLE_EXIT_MS).toBe(15 * 60_000); // perf-under-load M14: the setting's default
    h.start();
    await h.call('host.configure', { idleExitMs: IDLE });
    expect(h.releases.at(-1)).toEqual({ idleMs: IDLE, active: true, ignoreInterest: false, byAttention: true });
    h.supervision.armExitWhenIdle(true);
    expect(h.releases.at(-1)).toEqual({ idleMs: IDLE, active: true, ignoreInterest: true, byAttention: true });
    h.supervision.armExitWhenIdle(false);
    expect(h.releases.at(-1)).toEqual({ idleMs: IDLE, active: true, ignoreInterest: false, byAttention: true });
    await h.call('host.configure', { idleExitMs: null });
    expect(h.releases.at(-1)).toMatchObject({ idleMs: null }); // a laptop set to never
    const count = h.releases.length;
    h.launch();
    h.exitRow();
    expect(h.releases).toHaveLength(count); // set on a change of policy only
  });

  // MAWS #974 (spawner.ts ENGINE_HOST_IDLE_RELEASE_ENV): a private daemon's engine host runs no idle release
  it('runs no idle release where the daemon that spawned it said not to, client or not', async () => {
    const h = harness('detached', 'laptop', { idleRelease: false });
    h.start();
    await h.call('host.configure', { idleExitMs: IDLE });
    expect(h.releases.at(-1)).toMatchObject({ idleMs: IDLE, active: false });
    h.supervision.clientChanged(true);
    expect(h.releases.at(-1)).toMatchObject({ active: false });
  });

  it('takes the machine role’s idle time: a laptop’s is the idle exit’s, a server’s 24 hours whatever the app set; the status reports both', async () => {
    const laptop = harness('detached', 'laptop');
    await laptop.call('host.configure', { idleExitMs: IDLE });
    expect(laptop.releases.at(-1)).toMatchObject({ idleMs: IDLE });
    expect((await laptop.call('host.supervisorStatus', undefined)).release).toEqual({ role: 'laptop', idleMs: IDLE });
    const server = harness('detached', 'server');
    await server.call('host.configure', { idleExitMs: IDLE });
    expect(server.releases.at(-1)).toMatchObject({ idleMs: SERVER_RELEASE_MS, byAttention: false }); // M14: a server's interest is unchanged
    expect(laptop.releases.at(-1)).toMatchObject({ byAttention: true }); // M14: a laptop's holds what a client attends
    expect(SERVER_RELEASE_MS).toBe(24 * 60 * 60_000);
    expect((await server.call('host.supervisorStatus', undefined)).release).toEqual({ role: 'server', idleMs: SERVER_RELEASE_MS });
    expect((await server.call('host.supervisorStatus', undefined)).idleExitMs).toBe(IDLE); // the supervisor's own idle exit keeps the app's
  });
});

describe('host.stopAll', () => {
  it('detached: stops every row, answers, and only then exits as stopAll; no other exit pre-empts it', async () => {
    const h = harness();
    h.start();
    h.supervision.clientChanged(true);
    h.launch();
    h.launch();
    h.supervision.armExitWhenIdle(true); // the rows' exits during the stop would otherwise exit first
    expect(await h.call('host.stopAll', { graceMs: 5000 })).toEqual({ stopped: 2, forced: 0 });
    expect(h.exits).toEqual([]); // the runtime posts the answer before the exit runs
    expect(h.shutdown).toHaveBeenCalledExactlyOnceWith(5000);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.exits).toEqual(['stopAll']);
  });

  it('detached: a stop-all whose shutdown fails still exits, after its error answer, with the failure logged', async () => {
    const h = harness();
    h.start();
    h.supervision.clientChanged(true);
    h.launch();
    h.shutdown.mockRejectedValueOnce(new Error('ladder broke'));
    await expect(h.call('host.stopAll', { graceMs: 0 })).rejects.toThrow('ladder broke');
    expect(h.exits).toEqual([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.exits).toEqual(['stopAll']);
    expect(h.lines).toContainEqual(expect.stringContaining('stop all failed: ladder broke'));
  });
});

describe('host.supervisorStatus', () => {
  // P5 O16 M2: the live rows under a session host, which `mawsd`'s daemon.status counts; none in utility mode
  it('counts the live rows under a session host in detached mode, and carries no holder in utility mode', async () => {
    const h = harness();
    h.start();
    h.launch(true);
    h.launch(false);
    h.launch(true);
    expect((await h.call('host.supervisorStatus', undefined)).holder).toEqual({ hosts: 2, adopted: 0, failed: 0, gate: null, handover: 'none', adopting: true /* P5 O16 M3b: no adoptionsEnded told */, inFlight: 0 /* M3c fix wave 2 */ });
    h.exitRow(0);
    expect((await h.call('host.supervisorStatus', undefined)).holder?.hosts).toBe(1);
    expect(harness('utility').supervision.status()).not.toHaveProperty('holder');
  });

  it('answers the status and emits it on every change, never twice the same, and always in the connect burst', async () => {
    const h = harness();
    h.start();
    h.supervision.clientChanged(true);
    const status = await h.call('host.supervisorStatus', undefined);
    expect(status).toEqual({ mode: 'detached', ...DETACHED, liveSessions: 0, rows: 0, idleExitMs: DEFAULT_IDLE_EXIT_MS, idleExitAt: null, exitWhenIdle: false, orphansKilled: 0, release: { role: 'laptop', idleMs: DEFAULT_IDLE_EXIT_MS } /* P5 O2 M2 */, holder: { hosts: 0, adopted: 0, failed: 0, gate: null, handover: 'none', adopting: true, inFlight: 0 } /* P5 O16 M2; M3b: adopting; M3c fix wave 2: inFlight */ });
    expect(h.emitted.at(-1)).toEqual(status);
    const count = h.emitted.length;
    h.supervision.clientChanged(true); // nothing changed
    expect(h.emitted).toHaveLength(count);
    h.launch();
    expect(h.emitted.at(-1)).toMatchObject({ liveSessions: 1, rows: 1 });
    h.exitRow();
    expect(h.emitted.at(-1)).toMatchObject({ liveSessions: 0, rows: 1 });
    await h.call('host.configure', { idleExitMs: IDLE });
    expect(h.emitted.at(-1)).toMatchObject({ idleExitMs: IDLE });
    const before = h.emitted.length;
    expect(h.hooks).toHaveLength(1);
    h.hooks[0]!();
    expect(h.emitted).toHaveLength(before + 1);
    expect(h.emitted.at(-1)).toEqual(await h.call('host.supervisorStatus', undefined));
  });
});

// P5 Decision Log 124's idle collection: the supervisor's quiet, told on each change from the moment it serves and its
// startup has settled, over the real plugin runner.
describe('the supervisor’s quiet', () => {
  type Lifecycle = EngineSessionStatus['process'];
  // A row at rest unless `over` says otherwise: the fields E10's isIdleRow reads.
  const resting = (over: Partial<EngineSessionStatus> = {}) => ({ process: 'ready', engineState: 'idle', turn: null, busy: false, backgroundTasks: [], pendingRequests: 0, pendingPlan: null, queue: { length: 0, paused: false }, heldPeerMessages: [], mcpServers: [], ...over }) as unknown as EngineSessionStatus;

  function quietHarness(mode: 'utility' | 'detached' = 'detached', startup?: Promise<unknown>) {
    const rows: { lifecycle: Lifecycle; now: EngineSessionStatus; status(): EngineSessionStatus }[] = [];
    const listeners = { status: new Set<() => void>(), rows: new Set<() => void>() };
    const told: (boolean | 'dropped')[] = []; // each change of the quiet told (it is told at every refresh), and each dropped holding
    let last: boolean | null = null;
    const supervision = new Supervision({
      mode, identity: IDENTITY, role: 'laptop',
      table: {
        list: () => rows,
        onChange: (listener: () => void) => (listeners.status.add(listener), () => listeners.status.delete(listener)),
        onRowsChanged: (listener: () => void) => (listeners.rows.add(listener), () => listeners.rows.delete(listener)),
        setIdleRelease: () => {},
        setInterest: () => {},
        interested: () => false,
        launching: () => false,
        onHoldChanged: () => () => {},
      } as never,
      plugins: { busy: () => false, onIdle: () => () => {}, onBusy: () => () => {} },
      shutdown: () => new Promise(() => {}),
      emit: () => true,
      log: () => {},
      collector: {
        set: (quiet) => {
          if (quiet !== last) told.push(quiet);
          last = quiet;
        },
        dropped: () => void told.push('dropped'),
      },
      startup,
    });
    supervision.register(() => {}, { onConnect: () => {} });
    const fire = (set: Set<() => void>) => set.forEach((listener) => listener());
    return {
      told,
      start: () => supervision.started(DETACHED, () => {}),
      launch: (status: EngineSessionStatus) => {
        const row = { lifecycle: status.process, now: status, status: () => row.now };
        rows.push(row);
        fire(listeners.rows);
      },
      change: (i: number, status: EngineSessionStatus) => {
        rows[i]!.now = status;
        rows[i]!.lifecycle = status.process;
        fire(listeners.status);
      },
    };
  }

  it('a detached host is quiet from its start with nothing live, and not while a row starts, runs a turn or waits', () => {
    const h = quietHarness();
    expect(h.told).toEqual([]); // not serving yet
    h.start();
    expect(h.told).toEqual([true]);
    h.launch(resting({ process: 'starting' }));
    h.change(0, resting());
    h.change(0, resting({ turn: { id: 'app:L1:1:0' } as never, engineState: 'running' }));
    h.change(0, resting({ engineState: 'requires_action', pendingRequests: 1 }));
    h.change(0, resting()); // the kept session's turn ended: the entry its collection runs at
    expect(h.told).toEqual([true, false, true, false, true]);
  });

  it('tells a dropped holding when a live row ends with the host quiet: an idle release, or an engine’s exit', () => {
    const h = quietHarness();
    h.start();
    h.launch(resting());
    h.launch(resting());
    h.change(0, resting({ process: 'exiting' })); // the idle release stops it
    h.change(0, resting({ process: 'exited' }));
    expect(h.told).toEqual([true, false, true, 'dropped']);
    h.change(1, resting({ process: 'exited' })); // its engine exited on its own
    expect(h.told).toEqual([true, false, true, 'dropped', 'dropped']);
  });

  it('waits for the startup gate to settle, resolved or rejected, in either mode', async () => {
    let resolve!: () => void;
    const utility = quietHarness('utility', new Promise<void>((done) => (resolve = done)));
    expect(utility.told).toEqual([]); // still seeding
    resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(utility.told).toEqual([true]);
    let reject!: (error: Error) => void;
    const detached = quietHarness('detached', new Promise<void>((_, fail) => (reject = fail)));
    detached.start();
    expect(detached.told).toEqual([]);
    reject(new Error('the seed failed'));
    await vi.advanceTimersByTimeAsync(0);
    expect(detached.told).toEqual([true]);
  });
});

// P5 Decision Log 124: the collection asks Supervision's quiet again as it runs, over the sources' live state, so a
// source that has begun work and not yet told it (or tells it late) holds the collection off. One row per source the
// quiet reads that can turn busy after an entry (the serving and the startup gate only ever turn it quiet, above): a
// source added to the quiet with no row here is a signal the collection cannot see.
describe('the engine host’s collection, asked again as it runs', () => {
  const MIB = GROWTH_BYTES;
  type Row = { lifecycle: EngineSessionStatus['process']; now: EngineSessionStatus; status(): EngineSessionStatus };
  const resting = (over: Partial<EngineSessionStatus> = {}) => ({ process: 'ready', engineState: 'idle', turn: null, busy: false, backgroundTasks: [], pendingRequests: 0, pendingPlan: null, queue: { length: 0, paused: false }, heldPeerMessages: [], mcpServers: [], ...over }) as unknown as EngineSessionStatus;
  const row = (status: EngineSessionStatus): Row => {
    const made: Row = { lifecycle: status.process, now: status, status: () => made.now };
    return made;
  };

  // A real collector over Supervision's quiet; each heap reading grown, so only the quiet decides
  function collecting(over: { table?: object; plugins?: ConstructorParameters<typeof Supervision>[0]['plugins'] } = {}) {
    const rows: Row[] = [];
    const listeners = new Set<() => void>();
    const add = (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener));
    const state = { interested: false, launching: false, pluginsBusy: false };
    const deferred: (() => void)[] = [];
    const collect = vi.fn();
    let grown = 0;
    const collector = idleCollector({ log: () => {}, collect, heap: () => ({ used: (grown += 2) * MIB, physical: grown * MIB }), defer: (run) => void deferred.push(run), quiet: () => supervision.quiet() });
    const supervision = new Supervision({
      mode: 'utility', identity: IDENTITY, role: 'laptop',
      table: (over.table ?? { list: () => rows, onChange: add, onRowsChanged: add, setIdleRelease: () => {}, setInterest: () => {}, interested: () => state.interested, launching: () => state.launching, onHoldChanged: add }) as never,
      plugins: over.plugins ?? { busy: () => state.pluginsBusy, onIdle: () => () => {}, onBusy: () => () => {} },
      shutdown: () => new Promise(() => {}),
      emit: () => true,
      log: () => {},
      collector,
    });
    const handlers = new Map<string, (input: unknown, ctx: { client: ClientRef }) => Promise<unknown>>();
    supervision.register((name, handler) => void handlers.set(name, handler as (input: unknown, ctx: { client: ClientRef }) => Promise<unknown>), { onConnect: () => {} });
    const told = () => listeners.forEach((listener) => listener()); // a source tells its change
    const turn = () => deferred.splice(0).forEach((run) => run());
    return { rows, state, supervision, collect, told, turn, handlers };
  }

  const pending: [string, (h: ReturnType<typeof collecting>) => void][] = [
    ['a row’s turn', (h) => void (h.rows[0]!.now = resting({ turn: { id: 'app:L1:1:0' } as never }))],
    ['a row’s work in flight (a send whose queue tells once its save settles)', (h) => void (h.rows[0]!.now = resting({ busy: true }))],
    ['a row’s engine working', (h) => void (h.rows[0]!.now = resting({ engineState: 'running' }))],
    ['a row’s engine waiting on the owner', (h) => void (h.rows[0]!.now = resting({ engineState: 'requires_action' }))],
    ['a row’s pending request', (h) => void (h.rows[0]!.now = resting({ pendingRequests: 1 }))],
    ['a row’s pending plan', (h) => void (h.rows[0]!.now = resting({ pendingPlan: {} as never }))],
    ['a row’s queued message', (h) => void (h.rows[0]!.now = resting({ queue: { length: 1, paused: false } }))],
    ['a row’s background task', (h) => void (h.rows[0]!.now = resting({ backgroundTasks: [{ taskId: 't' as never, taskType: 'local_agent', description: 'd', ambient: false }] }))],
    ['a row’s cron', (h) => void (h.rows[0]!.now = resting({ work: { unknown: null, crons: [{}] } } as never))],
    ['a row’s work the host cannot read', (h) => void (h.rows[0]!.now = resting({ work: { unknown: 'unreadable', crons: [] } } as never))],
    ['a row’s held peer message', (h) => void (h.rows[0]!.now = resting({ heldPeerMessages: [{}] } as never))],
    ['a row stopping', (h) => Object.assign(h.rows[0]!, { lifecycle: 'exiting', now: resting({ process: 'exiting' }) })],
    ['a new row starting', (h) => void h.rows.push(row(resting({ process: 'starting' })))],
    ['interest in a session', (h) => void (h.state.interested = true)],
    ['a launch preparing its row', (h) => void (h.state.launching = true)],
    ['the plugin runner holding work', (h) => void (h.state.pluginsBusy = true)],
    ['a stop-all', (h) => void h.handlers.get('host.stopAll')!({ graceMs: 100 }, { client: endableClientRef('1') })],
  ];

  // P5 Decision Log 273: the quiet entry's predicate over the same sources. What holds the host's quiet but runs nothing
  // here (a client's interest, a row's hold or prompt) leaves it unoccupied; anything that runs or is about to does not.
  const holdsNothingRunning = new Set(['interest in a session', 'a row’s pending request', 'a row’s pending plan', 'a row’s queued message', 'a row’s background task', 'a row’s cron', 'a row’s work the host cannot read', 'a row’s held peer message']);
  it.each(pending)('%s: the quiet entry’s predicate', (name, pend) => {
    const h = collecting();
    h.rows.push(row(resting()));
    h.told();
    expect(h.supervision.unoccupied()).toBe(true);
    pend(h);
    expect(h.supervision.quiet()).toBe(false);
    expect(h.supervision.unoccupied()).toBe(holdsNothingRunning.has(name));
  });

  // The reviewer's reproduction (round 3, finding 1): the real table and session, the queue's save held. The send marks
  // its use, which tells a status still at rest, then makes the queue busy, which it tells only once the save settles.
  it('holds off over a real session whose send’s queue save is still pending', async () => {
    const table = new ProcessTable({ ps: async () => '' });
    const store = new MemorySessionStateStore();
    const save = store.saveQueue.bind(store);
    const held: (() => void)[] = [];
    let hold = false;
    store.saveQueue = async (id, queue) => {
      if (hold) await new Promise<void>((resolve) => void held.push(resolve));
      return save(id, queue);
    };
    const s = scriptedSession({ spec: { appSessionId: 'app-q' as AppSessionId }, session: { store } });
    table.reserve('app-q' as AppSessionId, () => s.session);
    await s.session.start();
    const h = collecting({ table, plugins: { busy: () => false, onIdle: () => () => {}, onBusy: () => () => {} } });
    h.turn();
    expect(h.collect).toHaveBeenCalledOnce(); // its start's entry
    const holder = endableClientRef('main');
    table.setInterest(holder, ['app-q' as AppSessionId]);
    table.setInterest(holder, []); // the tab closed: an entry, its collection queued
    hold = true;
    const sent = s.session.send('hi');
    await vi.waitFor(() => expect(held).toHaveLength(1)); // its linked reads prepared, its save pending
    expect(s.session.status().busy).toBe(true);
    h.turn();
    expect(h.collect).toHaveBeenCalledOnce();
    held[0]!();
    await sent;
  });
});

// P5 O16 M3b (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M3; D9, D11, D33, D34): the handover, armed by
// host.handover or by a refused link's `exit idle` from a client that adopts, freezes the hosted rows once, detaches
// them once every row has drained (fix wave 1: all at once, at the settle), and runs the exit order after its answer
// is written.
describe('the handover', () => {
  it('exit idle on a welcomed link keeps E10’s meaning whatever the hello listed; on a refused link from a client that adopts it hands over', async () => {
    const welcomed = harness();
    welcomed.start();
    welcomed.launch(true);
    welcomed.supervision.exitAsked('idle', { refused: false, capabilities: ['host.holder'] });
    expect(welcomed.supervision.status()).toMatchObject({ exitWhenIdle: true, holder: { handover: 'none' } });
    expect(welcomed.freezes()).toBe(0);

    const bare = harness();
    bare.start();
    bare.launch(true);
    bare.supervision.exitAsked('idle', { refused: true, capabilities: [] }); // an older client: E10's wait
    expect(bare.supervision.status()).toMatchObject({ exitWhenIdle: true, holder: { handover: 'none' } });

    const adopting = harness();
    adopting.start();
    adopting.launch(true);
    const row = drainingRow(1);
    adopting.draining.push(row);
    adopting.supervision.exitAsked('idle', { refused: true, capabilities: ['host.holder'] });
    expect(adopting.freezes()).toBe(1);
    expect(adopting.supervision.status()).toMatchObject({ exitWhenIdle: false, holder: { handover: 'draining' } });
    expect(adopting.emitted.at(-1)?.holder?.handover).toBe('draining');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(adopting.exits).toEqual([]); // a call in flight: deferred, never forced
    row.retire();
    await vi.advanceTimersByTimeAsync(0);
    expect(row.detached).toEqual(['handover']);
    expect(adopting.exits).toEqual(['handover']);
  });

  it('fences the old host’s producer at the freeze and waits for it before detaching (SB-17)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'maws-freeze-'));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let started!: () => void;
    const writing = new Promise<void>((resolve) => (started = resolve));
    const store = new IndexStore({ dir, buildId: 'old', platform: 'linux', floorBytes: 0, write: async (...args) => {
      started();
      await gate;
      return atomicWriteChunks(...args);
    } });
    try {
      await store.open();
      const key = { path: '/projects/session.jsonl', sessionId: 's', role: 'events' as const, agentId: null, parentToolUseId: null };
      const hash = new PrefixHasher();
      hash.update(Buffer.from('\n'));
      const header = { appSessionId: 'app', stat: { dev: 1, ino: 1, size: 1, birthtimeNs: '1', mtimeNs: '1', ctimeNs: '1' }, end: 1, digest: hash.finish(1), counts: {} };
      const put = store.put(key, header, [], store.generation(key, 'app'));
      await writing;
      const h = harness('detached', 'laptop', { stopIndexStore: () => store.stop() });
      h.start();
      const row = drainingRow(0);
      h.draining.push(row);
      const drain = h.supervision.armHandover();
      await vi.advanceTimersByTimeAsync(0);
      expect(row.detached).toEqual([]);
      expect(drain.settled).toBe(false);
      expect(await store.put(key, header, [], store.generation(key, 'app'))).toMatchObject({ reason: 'stopped' });
      release();
      expect(await put).toMatchObject({ reason: 'fence' });
      await store.settled();
      await vi.advanceTimersByTimeAsync(0);
      expect(row.detached).toEqual(['handover']);
      expect(await readdir(join(dir, 'old'))).toEqual([]);
    } finally {
      release();
      await store.settled();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('exit now from any client runs the exit order at once, with no drain', () => {
    const h = harness();
    h.start();
    h.launch(true);
    h.supervision.exitAsked('now', { refused: false, capabilities: [] });
    expect(h.exits).toEqual(['exit']);
    expect(h.freezes()).toBe(0);
  });

  it.each(['handover', 'replacement with no chats'])('a %s waits through a setup item giving a connector back', async (how) => {
    const home = await mkdtemp(join(tmpdir(), 'maws-handover-'));
    try {
      const key = 'c'.repeat(64);
      const folder = join(home, '.claude');
      await mkdir(folder);
      const file = join(home, '.claude.json');
      const old = { type: 'http', url: 'https://old.example/mcp', headers: { Authorization: 'planted' } };
      const original = JSON.stringify({ mcpServers: { reports: old } });
      await writeFile(file, original);
      let removed!: () => void;
      const absent = new Promise<void>((resolve) => { removed = resolve; });
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const deps: Pick<ApplyDeps, 'captureEnv' | 'binary' | 'mcp'> = {
        captureEnv: async () => ({ HOME: home }),
        binary: async () => ({ ok: true, path: '/claude', version: '2.1.358', testedVersion: '2.1.358', error: null }),
        mcp: async (_name, json, _cwd, _binary, check) => {
          const halted = await check();
          if (halted) return halted;
          if (json === null) {
            await writeFile(file, '{"mcpServers":{}}');
            removed();
            await held;
          } else if (json === JSON.stringify(old)) await writeFile(file, original);
          else return { ok: false, error: { code: 'cli_failed', failureCode: null, message: '', shownCommand: null } };
          return { ok: true, result: {} };
        },
      };
      const setup = new Applying(deps as ApplyDeps);
      const h = harness('detached', 'laptop', { setup });
      h.start();
      const was = connectorWord(marksUnder(key), (await lookAtConnectors(key, ['reports'], deps)).get('reports')!.row);
      const item = setup.one('op 0', { key, folder }, { do: 'connector-put', id: 'reports', was, entry: { type: 'http', url: 'https://new.example/mcp', headers: [] } });
      await absent;
      const busy = h.emitted.at(-1)?.holder?.inFlight;
      const answer = how === 'handover' ? h.call('host.handover', { graceMs: 10 }) : h.supervision.exitAsked('now', { refused: false, capabilities: [] });
      await vi.advanceTimersByTimeAsync(20);
      const before = [...h.exits];
      release();
      expect(await item).toMatchObject({ is: 'refused', why: 'claude' });
      expect(await readFile(file, 'utf8')).toBe(original);
      expect(before).toEqual([]);
      expect(busy).toBe(1);
      if (how === 'handover') expect(await answer).toEqual({ state: 'deferred', inFlight: 1 });
      await vi.advanceTimersByTimeAsync(0);
      expect(h.exits).toHaveLength(1);
      expect(h.emitted.at(-1)?.holder?.inFlight).toBe(0);
      expect(await setup.one('op 1', { key, folder }, { do: 'connector-remove', id: 'reports', was })).toEqual({ is: 'not-begun' });
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  it('host.handover answers deferred with the calls in flight after its grace, then the exit follows the drain', async () => {
    const h = harness();
    h.start();
    h.launch(true);
    h.launch(true);
    const busy = drainingRow(2);
    const idle = drainingRow(0);
    h.draining.push(busy, idle);
    const answer = h.call('host.handover', { graceMs: 5_000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(idle.detached).toEqual([]); // fix wave 1: drained, it waits for the drain's settle, so a stop-all can still take it back
    expect(h.supervision.quiet()).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await answer).toEqual({ state: 'deferred', inFlight: 2, tool: 'show_pane' /* P5 O16 M3c fix wave 2 */ });
    const again = h.call('host.handover', { graceMs: 0 }); // asked again: the same drain
    await vi.advanceTimersByTimeAsync(0);
    expect(await again).toEqual({ state: 'deferred', inFlight: 2, tool: 'show_pane' });
    expect(h.freezes()).toBe(1);
    busy.retire();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.exits).toEqual([]);
    busy.retire();
    await vi.advanceTimersByTimeAsync(0);
    expect(busy.detached).toEqual(['handover']);
    expect(idle.detached).toEqual(['handover']); // both at the settle
    expect(h.exits).toEqual(['handover']);
  });

  it('host.handover answers detaching once the drain settles within its grace, and the exit follows the answer', async () => {
    const h = harness();
    h.start();
    h.launch(true);
    const row = drainingRow(1);
    h.draining.push(row);
    const answer = h.call('host.handover', {}); // the default grace, 10 s
    await vi.advanceTimersByTimeAsync(9_000);
    row.retire();
    await vi.advanceTimersByTimeAsync(0);
    expect(await answer).toEqual({ state: 'detaching' });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.exits).toEqual(['handover']);
  });

  // P5 O16 M3c fix wave 2 (D63): what an update's handover waits for, pushed in the status at each change, so the client
  // that would hand the host over asks at its first quiet report and never polls
  it('reports the calls in flight through delivery over the hosted rows and the first one’s tool, published at each change', () => {
    const h = harness();
    h.start();
    h.launch(true);
    h.launch(true);
    h.launch(false); // a row with no session host is no handover's
    expect(h.supervision.status().holder).toMatchObject({ inFlight: 0 });
    expect(h.supervision.status().holder).not.toHaveProperty('tool');
    const before = h.emitted.length;
    h.deliver(1, 2, 'artifact_list');
    expect(h.emitted.length).toBe(before + 1);
    expect(h.emitted.at(-1)?.holder).toMatchObject({ inFlight: 2, tool: 'artifact_list' });
    h.deliver(0, 1, 'show_pane');
    expect(h.emitted.at(-1)?.holder).toMatchObject({ inFlight: 3, tool: 'show_pane' });
    h.deliver(2, 4, 'send_file');
    expect(h.emitted.at(-1)?.holder).toMatchObject({ inFlight: 3 });
    h.deliver(0, 0, null);
    h.deliver(1, 0, null);
    expect(h.emitted.at(-1)?.holder).toMatchObject({ inFlight: 0 });
    expect(h.emitted.at(-1)?.holder).not.toHaveProperty('tool');
    const quiet = h.emitted.length;
    h.deliver(1, 0, null); // nothing changed: nothing published
    expect(h.emitted.length).toBe(quiet);
  });

  // P5 O16 M3c fix wave 2 (the re-review's item 6): main reads a handover's close as planned only once the old host said
  // every row was detached, which it says after the detaches settle, before its exit order closes the link
  it('says detached once the drain has settled and every row’s detach has ended, and not before', async () => {
    const h = harness();
    h.start();
    h.launch(true);
    const row = drainingRow(1);
    let detached: () => void = () => {};
    row.detach = (reason) => new Promise<void>((resolve) => (detached = () => (row.detached.push(reason), resolve())));
    h.draining.push(row);
    void h.call('host.handover', { graceMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.emitted.at(-1)?.holder).toMatchObject({ handover: 'draining' });
    expect(h.emitted.at(-1)?.holder?.detached).toBeUndefined();
    row.retire();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.emitted.at(-1)?.holder?.detached).toBeUndefined(); // settled, its detach still writing
    detached();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.emitted.at(-1)?.holder).toMatchObject({ handover: 'draining', detached: true });
  });
});

// P5 O16 panel fix wave 1 follow-up (the architect's ruling): an unattached session host (a failed adoption, D59(6); a
// losing host, D59(10)) is no live session: the idle exit and the park's exit-when-idle run past it, so the next start
// reads the roster and retries its adoption; a hold, by contrast, keeps the host.
describe('an unattached session host and the supervisor’s clocks', () => {
  function withTable(table: ProcessTable) {
    const supervision = new Supervision({
      mode: 'detached', identity: IDENTITY, role: 'laptop', table,
      plugins: { busy: () => false, onIdle: () => () => {}, onBusy: () => () => {} },
      shutdown: async () => ({ stopped: 0, forced: 0 }),
      emit: () => true,
      log: () => {},
    });
    const handlers = new Map<string, (input: unknown, ctx: { client: ClientRef }) => Promise<unknown>>();
    supervision.register((name, handler) => void handlers.set(name, handler as (input: unknown, ctx: { client: ClientRef }) => Promise<unknown>), { onConnect: () => {} });
    const exits: SupervisorExit[] = [];
    supervision.started(DETACHED, (reason) => void exits.push(reason));
    return { supervision, exits, call: (name: string, input: unknown) => handlers.get(name)!(input, { client: endableClientRef('1') }) };
  }
  const unattachedTable = () => {
    const table = new ProcessTable({ ps: async () => '', log: () => {}, isAlive: () => true, procStartOf: () => 'then' });
    table.unattach('app-u' as AppSessionId, { holderId: 'L1', host: { pid: 4242, procStart: 'then' }, child: () => null, stop: async () => 'stopped' });
    return table;
  };

  it('the park’s exit-when-idle leaves with one standing; a hold would keep the host', async () => {
    const parked = withTable(unattachedTable());
    parked.supervision.clientChanged(true);
    await parked.call('host.exitWhenIdle', { armed: true });
    expect(parked.exits).toEqual(['exitWhenIdle']);
    const held = new ProcessTable({ ps: async () => '', log: () => {} });
    held.holdForAdoption(['app-u' as AppSessionId]);
    const holding = withTable(held);
    holding.supervision.clientChanged(true);
    await holding.call('host.exitWhenIdle', { armed: true });
    expect(holding.exits).toEqual([]);
  });
});
