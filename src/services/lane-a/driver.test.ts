// The local lane A driver against the fake bridge (P5 O9 M2, "Proves"): discovery, the bridge's states, the state stream
// and its backoff, watches, each control's body, the delivery lane, decisions. UX wave U8d M2: a watched session's
// subagents.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentId, AppSessionId } from '@shared/graph/ids';
import type { ClientRef } from '@shared/ipc/client';
import { endableClientRef } from '@shared/ipc/client';
import type { SubagentEntry } from '@shared/ipc/schema/fs';
import type { LaneAState, PlaneMessage } from '@shared/ipc/schema/lane-a';
import type { LaneAAgent } from '@shared/lane-a/agents';
import { askedOf, settles } from '@shared/lane-a/asked';
import { presentedAnswerOf } from '@shared/lane-a/presented';
import { FULL_CAPABILITIES, startFakeBridge, type FakeBridge, type FakeReply } from '../../../test/support/fake-bridge';
import { GitFixture } from '../../../test/support/git-fixture';
import { createLaneADriver, registerLaneA, type LaneADeps, type LaneADriver, type LaneAView } from './driver';

// Every transcript read, by the path it read, in order. A test can hold the first read of a path once it has read the file
// (`holds`), so that the read stays out.
const counts = vi.hoisted(() => ({ reads: [] as string[], holds: new Map<string, Promise<void>>(), held: new Set<string>(), afterStatus: null as (() => Promise<void>) | null }));
// A test can run something once, after a `GET /status` answered and before the driver reads the answer
// (`afterStatus`): a replacement bridge taking the socket between the probe and the stream it opens.
vi.mock('./bridge-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./bridge-client')>();
  return {
    ...actual,
    call: async (...args: Parameters<typeof actual.call>) => {
      const answer = await actual.call(...args);
      const then = args[1] === 'GET' && args[2] === '/status' ? counts.afterStatus : null;
      if (then !== null) {
        counts.afterStatus = null;
        await then();
      }
      return answer;
    },
  };
});
vi.mock('./transcript-jobs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./transcript-jobs')>();
  class Counted extends actual.TranscriptJobs {
    private readonly located: { path: string | null };
    constructor(locate: () => Promise<string | null>) {
      const located = { path: null as string | null }; // the path the last read located
      // one locate per read
      super(() =>
        locate().then((path) => {
          counts.reads.push(String(path));
          located.path = path;
          return path;
        }),
      );
      this.located = located;
    }
    override read(): Promise<void> {
      return super.read().then(async () => {
        const { path } = this.located;
        const hold = path === null ? undefined : counts.holds.get(path);
        if (hold === undefined) return;
        counts.holds.delete(path!);
        counts.held.add(path!);
        await hold;
      });
    }
  }
  return { ...actual, TranscriptJobs: Counted };
});

const MACHINE = 'machineref0123456789';
const APP = 'app-1' as AppSessionId;
const ENGINE = 'e5b1c0de-0000-4000-8000-000000000001';
const terminal = { kind: 'terminal' as const, pid: 4242 };

const scratch: string[] = [];
const bridges: FakeBridge[] = [];
const drivers: LaneADriver[] = [];
const tmp = (prefix: string) => {
  const d = mkdtempSync(join('/tmp', prefix)); // short: the socket path must stay under 104 bytes
  scratch.push(d);
  return d;
};

beforeEach(() => {
  counts.reads.length = 0;
  counts.holds.clear();
  counts.held.clear();
  counts.afterStatus = null;
  vi.stubEnv('SMINOS_HOME', tmp('o9s-'));
  vi.stubEnv('HOME', tmp('o9h-'));
  vi.stubEnv('CLAUDE_CONFIG_DIR', tmp('o9c-'));
  vi.stubEnv('MAWS_USER_DATA', tmp('o9u-'));
});
afterEach(async () => {
  for (const d of drivers.splice(0)) d.stop();
  for (const b of bridges.splice(0)) await b.close().catch(() => {});
  vi.unstubAllEnvs();
  for (const d of scratch.splice(0)) rmSync(d, { recursive: true, force: true });
});

// `expect.poll` at a period near the driver's own here (30 ms ticks): its default 50 ms was most of this file's time.
const poll = <T>(read: () => T, options: { timeout?: number } = {}) => expect.poll(read, { interval: 10, ...options });

type Changed = { appSessionId: string; state: LaneAState | null };
type Plane = { appSessionId: string; watch: string; messages?: PlaneMessage[]; reset?: true; ended?: string };

function harness(home = process.env.SMINOS_HOME!, timing: Record<string, unknown> = {}, transcript: string | null = null, more: Partial<LaneADeps> = {}) {
  const changes: Changed[] = [];
  const planes: Plane[] = [];
  const driver = createLaneADriver({
    machine: MACHINE,
    home,
    userData: process.env.MAWS_USER_DATA!,
    emit: (name, payload) => {
      if (name === 'laneA.changed') return void changes.push(payload as Changed);
      planes.push(payload as Plane);
    },
    log: () => {},
    transcript: async (appId, engine) => (appId === APP && engine === ENGINE ? transcript : null),
    processAlive: () => false, // the terminal's process: gone unless a case says it runs (ticket 701)
    ...more,
    timing: {
      jobsPollMs: 30,
      probeMs: 500, commandWaitMs: 400, requestMs: 500, decisionMs: 500, dirPollMs: 50,
      backoff: { firstMs: 30, maxMs: 120, healthyMs: 60_000 },
      lane: { retryDelaysMs: [20, 40], answerMs: 600, keepMs: 2000, capacity: 8 },
      ...timing,
    },
  });
  drivers.push(driver);
  const raisers: Array<string | null> = []; // whose list each view shows, view by view
  driver.onChange((_, view) => view !== null && void raisers.push(view.launch));
  const state = () => driver.state(APP);
  const live = async () => poll(() => state()?.bridge, { timeout: 3000 }).toBe('live');
  return { driver, changes, planes, raisers, state, live, home };
}

async function bridge(options: Partial<Parameters<typeof startFakeBridge>[0]> = {}) {
  const b = await startFakeBridge({ home: process.env.SMINOS_HOME!, session: ENGINE, ...options });
  bridges.push(b);
  return b;
}

const client = (): ClientRef & { end(): void } => endableClientRef(`client-${Math.random()}`);
const messagesOf = (planes: Plane[], watch: string) => planes.filter((p) => p.watch === watch).flatMap((p) => p.messages ?? []);
const readsOf = (path: string) => counts.reads.filter((read) => read === path).length;
// Waits until `path` has been read `more` times past now (the driver's ticks go on while a test waits on them).
const readsPast = async (path: string, more: number) => {
  const target = readsOf(path) + more;
  await poll(() => readsOf(path), { timeout: 5000 }).toBeGreaterThanOrEqual(target);
};

// Waits until the driver has read all that `b`'s state stream has sent: a marker after it, shown in the driver's state.
let marks = 0;
const streamRead = async (b: FakeBridge, state: () => LaneAState | null) => {
  marks += 1;
  b.emit({ type: 'model', model: `claude-haiku-mark-${marks}`, effort: null });
  await poll(() => state()?.override?.model).toBe(`claude-haiku-mark-${marks}`);
};

describe('discovery', () => {
  it('finds a bridge whose socket appears after the holder did', async () => {
    const h = harness();
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await new Promise((r) => setTimeout(r, 100));
    expect(h.state()).toBeNull();
    await bridge();
    await h.live();
  });
});

describe('the bridge’s states', () => {
  it('is observer for a lane B verdict, none for a sminos with no controls, each with its reason', async () => {
    const b = await bridge({ lane: 'match' });
    const h = harness();
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await poll(() => h.state()?.bridge).toBe('observer');
    expect(h.state()?.reason).toBe('MAWS controls this session');
    expect(b.subscribers()).toBe(0); // no stream: nothing to drive
    expect(await h.driver.interrupt(APP)).toEqual({ state: 'refused', code: 'no-bridge', message: 'MAWS controls this session' });

    b.setStatus({ lane: undefined, capabilities: { ...FULL_CAPABILITIES, sminos: '1.10.0', controls: undefined } });
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: { kind: 'terminal', pid: 9 } }); // another process: probed again
    await poll(() => h.state()?.bridge).toBe('none');
    expect(h.state()?.reason).toMatch(/sminos \(1\.10\.0\) predates MAWS’s controls: update sminos, then run \/reload-plugins/);
  });

  // The bridge retries an unresolved lane verdict on its own (sminos_bridge.py `settle_lane`); a verdict that resolves
  // reaches its subscribers as a resync, which ends each stream, so the state stream held open re-reads /status.
  it('holds an unresolved verdict as starting, every control closed, and turns live when the verdict resolves to mismatch', async () => {
    const b = await bridge({ lane: 'unresolved' });
    const h = harness();
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await poll(() => h.state()?.bridge).toBe('starting');
    expect(h.state()?.reason).toBe('the bridge is still deciding whether MAWS controls this session');
    await poll(() => b.subscribers()).toBe(1); // its state stream, held open for the verdict
    expect(await h.driver.interrupt(APP)).toEqual({ state: 'refused', code: 'no-bridge', message: 'the bridge is still deciding whether MAWS controls this session' });
    b.setStatus({ lane: 'mismatch' });
    b.reset(); // the resync the resolved verdict brings ends every stream
    await h.live();
    expect(h.state()?.reason).toBeNull();
  });

  it('turns a starting bridge live through its stream, with no holder or directory change', async () => {
    const b = await bridge({ ready: false, readyWaitMs: 5000 });
    const h = harness();
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await poll(() => h.state()?.bridge).toBe('starting');
    expect(h.state()?.reason).toBe('the session’s bridge is starting');
    b.setReady(true);
    await h.live();
  });

  it('resubscribes with backoff after a refusal cut off mid-body', async () => {
    // a bridge that names itself starting and refuses /events with a 503 whose body never finishes
    mkdirSync(join(process.env.SMINOS_HOME!, 'bridge'), { recursive: true, mode: 0o700 });
    const path = join(process.env.SMINOS_HOME!, 'bridge', `${ENGINE}.sock`);
    let subscriptions = 0;
    const raw = createServer((socket) =>
      socket.once('data', (data) => {
        if (data.toString('utf8').startsWith('GET /events')) {
          subscriptions += 1;
          socket.write('HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"error": "not re');
          socket.destroy();
          return;
        }
        const body = JSON.stringify({ session: ENGINE, pid: 1, protocol: 1, ready: false });
        socket.end(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
      }),
    );
    await new Promise<void>((r) => raw.listen(path, () => r()));
    try {
      const h = harness();
      h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
      await poll(() => h.state()?.bridge).toBe('starting');
      await poll(() => subscriptions, { timeout: 3000 }).toBeGreaterThanOrEqual(3);
    } finally {
      await new Promise<void>((r) => raw.close(() => r()));
    }
  });

  it('resubscribes its state stream after an end, and the fresh snapshot carries on', async () => {
    const b = await bridge();
    const h = harness();
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    await poll(() => b.subscribers()).toBe(1);
    b.reset();
    b.raise({ request: 'toolu_1', tool: 'Bash', input: { command: 'ls' } }); // raised while no stream holds
    await poll(() => h.state()?.pending.map((p) => p.request), { timeout: 3000 }).toEqual(['toolu_1']);
    await poll(() => b.subscribers()).toBe(1);
  });

  it('follows the main turn, a subagent’s turn leaving it running, and the override', async () => {
    const b = await bridge();
    const h = harness();
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    await poll(() => b.subscribers()).toBe(1);
    b.emit({ type: 'turn', phase: 'start', turnId: 't1', agentId: null });
    await poll(() => h.state()?.turn.running).toBe(true);
    b.emit({ type: 'turn', phase: 'start', turnId: 't2', agentId: 'a1' });
    b.emit({ type: 'turn', phase: 'complete', turnId: 't2', agentId: 'a1' });
    b.emit({ type: 'model', model: 'claude-haiku-4-5', effort: 'low' });
    await poll(() => h.state()?.override).toEqual({ model: 'claude-haiku-4-5', effort: 'low' });
    expect(h.state()?.turn.running).toBe(true);
    b.emit({ type: 'turn', phase: 'complete', turnId: 't1', agentId: null });
    await poll(() => h.state()?.turn.running).toBe(false);
  });

  // sminos 1.27.14: the heartbeat carries the mode the session last reported; a fresh stream's snapshot carries none
  it('follows the mode its heartbeat reports, kept across a fresh stream until a heartbeat says otherwise', async () => {
    const b = await bridge({ capabilities: { ...FULL_CAPABILITIES, sminos: '1.27.14' } });
    const h = harness();
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    await poll(() => b.subscribers()).toBe(1);
    expect(h.state()?.mode).toBeNull(); // the session's start reports none
    b.setMode({ mode: 'acceptEdits', at: 1_761_700_000_000, from: 'permission_mode_changed' });
    b.heartbeat();
    await poll(() => h.state()?.mode).toEqual({ mode: 'acceptEdits', at: 1_761_700_000_000, from: 'permission_mode_changed' });
    expect(h.changes.at(-1)?.state?.mode).toEqual({ mode: 'acceptEdits', at: 1_761_700_000_000, from: 'permission_mode_changed' }); // to every page
    b.reset();
    await poll(() => b.subscribers()).toBe(1);
    await streamRead(b, h.state); // the fresh snapshot too
    expect(h.state()?.mode).toMatchObject({ mode: 'acceptEdits' });
    b.setMode(null); // a new process: its bridge holds none
    b.heartbeat();
    await poll(() => h.state()?.mode).toBeNull();
  });
});

describe('watches', () => {
  it('seeds each watch from its own snapshot; a second, opened mid-reply, starts from the streamed text', async () => {
    const b = await bridge();
    const h = harness();
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    const first = h.driver.watch(APP, client()).watch;
    await poll(() => messagesOf(h.planes, first).map((m) => m.kind)).toEqual(['snapshot']);
    b.emit({ type: 'step', phase: 'start', turnId: 't1', agentId: null, step: 1 });
    b.emit({ type: 'chunk', turnId: 't1', agentId: null, step: 1, chunkIndex: 0, chunk: { index: 0, delta: { text: 'Hello' } } });
    await poll(() => messagesOf(h.planes, first).map((m) => m.kind)).toEqual(['snapshot', 'chunk']);
    const second = h.driver.watch(APP, client()).watch;
    await poll(() => messagesOf(h.planes, second).length).toBe(1);
    const snap = messagesOf(h.planes, second)[0]!;
    expect(snap).toMatchObject({ kind: 'snapshot', sub: second, n: 0, machine: MACHINE, session: ENGINE });
    expect((snap.body as { streaming: { blocks: { text: string }[] }[] }).streaming[0]!.blocks[0]!.text).toBe('Hello');
    // that turn aborts with no step end: the second watch closes the step its snapshot named
    b.emit({ type: 'turn', phase: 'complete', turnId: 't1', agentId: null, reason: 'aborted' });
    await poll(() => messagesOf(h.planes, second).map((m) => m.kind)).toEqual(['snapshot', 'step-end']);
    expect(messagesOf(h.planes, second)[1]!.body).toEqual({ turnId: 't1', agentId: null, step: 1, t: expect.any(Number) }); // the bridge's time of the turn's end
    await poll(() => messagesOf(h.planes, first).map((m) => m.kind)).toEqual(['snapshot', 'chunk', 'step-end']);
  });

  it('announces a reset when a watch’s stream ends, then its fresh snapshot; ends at unwatch and at the page’s end', async () => {
    const b = await bridge();
    const h = harness();
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    const page = client();
    const { watch } = h.driver.watch(APP, page);
    await poll(() => messagesOf(h.planes, watch).length).toBe(1);
    await poll(() => b.subscribers()).toBe(2);
    b.reset();
    await poll(() => h.planes.filter((p) => p.watch === watch).map((p) => (p.reset ? 'reset' : p.messages?.[0]?.kind))).toEqual(['snapshot', 'reset', 'snapshot']);
    await poll(() => b.subscribers()).toBe(2);
    page.end(); // the page's clientGone
    await poll(() => b.subscribers()).toBe(1);
    const other = h.driver.watch(APP, client()).watch;
    await poll(() => b.subscribers()).toBe(2);
    h.driver.unwatch(APP, other);
    await poll(() => b.subscribers()).toBe(1);
  });
});

describe('jobs', () => {
  const row = (r: unknown) => `${JSON.stringify(r)}\n`;
  const shell = (n: number) =>
    row({ type: 'assistant', uuid: `a${n}`, timestamp: `T${n}`, message: { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${n}`, name: 'Bash', input: { command: `sleep ${n}`, description: `sleep ${n}` } }] } }) +
    row({ type: 'user', uuid: `u${n}`, timestamp: `T${n}`, toolUseResult: { backgroundTaskId: `bshell00${n}` }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${n}`, content: 'Command running in background' }] } });
  const ended = (n: number, status: string) =>
    row({ type: 'attachment', uuid: `n${n}`, timestamp: `E${n}`, attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: `<task-notification><task-id>bshell00${n}</task-id><status>${status}</status></task-notification>` } });
  const jobsOf = (planes: Plane[], watch: string) =>
    messagesOf(planes, watch).filter((m) => m.kind === 'snapshot' || m.kind === 'subagents').map((m) => (m.body as { jobs: { taskId: string; status: string }[] }).jobs.map((j) => `${j.taskId} ${j.status}`));

  async function watched(transcriptRows: string, more: Partial<LaneADeps> = {}) {
    const path = join(tmp('o9t-'), 'session.jsonl');
    writeFileSync(path, transcriptRows);
    const b = await bridge();
    const h = harness(undefined, {}, path, more);
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    const { watch } = h.driver.watch(APP, client());
    await poll(() => jobsOf(h.planes, watch).flat().includes('bshell001 running')).toBe(true);
    return { b, h, path, watch };
  }

  // Ticket 701: a bridge that goes while its terminal's process runs is not the process gone. The watch ends on the job
  // as last heard, which the window no longer takes to run (status unknown), until the bridge answers again.
  it('says nothing of a running job’s end when the session’s bridge goes while its process runs; its holder ending then says it', async () => {
    const asked: number[] = [];
    const { b, h, watch } = await watched(shell(1), { processAlive: (pid) => (asked.push(pid), true) });
    await b.close();
    await poll(() => h.planes.some((p) => p.watch === watch && p.ended !== undefined), { timeout: 3000 }).toBe(true);
    expect(asked).toContain(terminal.pid);
    expect(jobsOf(h.planes, watch).flat()).not.toContain('bshell001 exited');
    expect(jobsOf(h.planes, watch).at(-1)).toEqual(['bshell001 running']);
    // the bridge answers again: a fresh watch's snapshot says what runs; then the holder ends, and the job with it
    await bridge();
    await h.live();
    const again = h.driver.watch(APP, client()).watch;
    await poll(() => jobsOf(h.planes, again).at(-1)).toEqual(['bshell001 running']);
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: { kind: 'none' } });
    expect(jobsOf(h.planes, again).at(-1)).toEqual(['bshell001 exited']);
  });

  it('stops only a job the transcript holds running; a task it doesn’t hold is the bridge’s to judge', async () => {
    const { b, h } = await watched(shell(1) + shell(2) + ended(2, 'killed'));
    expect(await h.driver.stopTask(APP, 'bshell002')).toEqual({ state: 'refused', code: 'not-running', message: expect.stringMatching(/not running/) as unknown });
    expect(await h.driver.stopTask(APP, 'bshell001')).toMatchObject({ state: 'done' });
    expect(await h.driver.stopTask(APP, 'b-agents1')).toMatchObject({ state: 'done' }); // a subagent's, say
    expect(b.commands.filter((c) => c.op === 'stop').map((c) => c.body)).toEqual([{ op: 'stop', taskId: 'bshell001' }, { op: 'stop', taskId: 'b-agents1' }]);
  });
});

// UX wave U8d M2 (docs/doperpowers/plans/2026-11-15-ux-wave-U8d-terminal-subagents.md, "What it proves"): a watch of a
// terminal session carries the session's subagents with their statuses, from three inputs (the transcripts' rows, the
// engine host's listing of the sidecars, the bridge's agents).
describe('subagents', () => {
  const row = (r: unknown) => `${JSON.stringify(r)}\n`;
  const at = (n: number) => `2026-11-15T10:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.000Z`;
  // invented agent ids, a toolUseId for each
  const A1 = 'a0b1c2d3e4f500001';
  const A2 = 'a0b1c2d3e4f500002';
  const P = 'a0b1c2d3e4f5000p1'; // a parent
  const N = 'a0b1c2d3e4f5000n1'; // nested under P
  const tool = (agentId: string) => `toolu_made_up_${agentId.slice(-3)}`;
  const call = (agentId: string, n: number) =>
    row({ type: 'assistant', uuid: `c-${agentId}`, timestamp: at(n), message: { role: 'assistant', content: [{ type: 'tool_use', id: tool(agentId), name: 'Agent', input: { description: `count the files, part ${agentId.slice(-3)}`, prompt: 'count them', subagent_type: 'general-purpose', run_in_background: 'true' } }] } });
  const launch = (agentId: string, n: number) =>
    row({ type: 'user', uuid: `l-${agentId}`, timestamp: at(n), toolUseResult: { status: 'async_launched', agentId, outputFile: `/tmp/made-up/${agentId}.output` }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool(agentId), content: `Async agent launched successfully.\nagentId: ${agentId}` }] } });
  const launched = (agentId: string, n: number) => call(agentId, n) + launch(agentId, n);
  const block = (agentId: string, status: string) => `<task-notification><task-id>${agentId}</task-id><tool-use-id>${tool(agentId)}</tool-use-id><status>${status}</status><summary>made-up summary</summary></task-notification>`;
  // the main transcript's queue record, and the notification row an agent's own file gets
  const queued = (agentId: string, status: string, n: number) => row({ type: 'queue-operation', operation: 'enqueue', timestamp: at(n), content: block(agentId, status) });
  const told = (agentId: string, status: string, n: number) => row({ type: 'user', uuid: `n-${agentId}-${n}`, timestamp: at(n), origin: { kind: 'task-notification' }, message: { role: 'user', content: block(agentId, status) } });
  const chatter = (n: number) => row({ type: 'assistant', uuid: `t-${n}`, timestamp: at(n % 3600), message: { role: 'assistant', content: [{ type: 'text', text: `still counting, step ${n}` }] } });

  // The engine host's listing as main's dependencies reach it: `fs.subagents` (each read counted; a test can fail or
  // hold the next ones), `fs.subagentsChanged`, and the host streaming again.
  class Listing {
    reads = 0;
    private failing = 0;
    private held: ((entries: SubagentEntry[]) => void) | null = null;
    private holding = false;
    private readonly changed = new Set<(appId: AppSessionId, agents: SubagentEntry[]) => void>();
    private readonly streams = new Set<() => void>();
    constructor(public entries: SubagentEntry[]) {}
    readonly deps: Pick<LaneADeps, 'subagents' | 'onSubagentsChanged' | 'onHostStreaming'> = {
      subagents: (appId) => {
        this.reads += 1;
        if (this.failing > 0) {
          this.failing -= 1;
          return Promise.reject(new Error('the engine host is restarting'));
        }
        if (this.holding) return new Promise((resolve) => (this.held = resolve));
        return Promise.resolve(appId === APP ? this.entries : []);
      },
      onSubagentsChanged: (listener) => {
        this.changed.add(listener);
        return () => void this.changed.delete(listener);
      },
      onHostStreaming: (listener) => {
        this.streams.add(listener);
        return () => void this.streams.delete(listener);
      },
    };
    fail(times: number): void {
      this.failing = times;
    }
    hold(): void {
      this.holding = true;
    }
    release(entries: SubagentEntry[]): void {
      this.holding = false;
      this.held?.(entries);
      this.held = null;
    }
    change(entries: SubagentEntry[]): void {
      this.entries = entries;
      for (const listener of this.changed) listener(APP, entries);
    }
    streaming(): void {
      for (const listener of this.streams) listener();
    }
  }

  const fileOf = (dir: string, agentId: string) => join(dir, 'subagents', `agent-${agentId}.jsonl`);
  const entry = (dir: string, agentId: string, meta: Record<string, unknown> = {}): SubagentEntry => ({
    agentId: agentId as AgentId,
    meta: { agentType: 'general-purpose', description: `count the files, part ${agentId.slice(-3)}`, toolUseId: tool(agentId), requestShape: 'background', ...meta } as SubagentEntry['meta'],
    transcriptPath: fileOf(dir, agentId),
    size: 0,
    mtimeMs: 0,
    runId: null,
  });
  const nested = (dir: string, agentId: string, parent: string, meta: Record<string, unknown> = {}) => entry(dir, agentId, { parentAgentId: parent, spawnDepth: 2, ...meta });

  interface Setup {
    main?: string;
    files?: Record<string, string>; // an agent's own transcript, by agent id
    entries?: (dir: string) => SubagentEntry[];
    timing?: Record<string, unknown>;
    before?: (b: FakeBridge) => void; // what the bridge holds before the driver finds it
    prepare?: (listing: Listing) => void; // how the host answers, before the watch starts its follow
    hold?: string[]; // agents whose transcript's first read is held once it has read the file, until `releaseFile`
  }

  async function session(setup: Setup = {}) {
    const dir = tmp('u8d-');
    const path = join(dir, 'session.jsonl');
    writeFileSync(path, setup.main ?? '');
    mkdirSync(join(dir, 'subagents'));
    for (const [id, rows] of Object.entries(setup.files ?? {})) writeFileSync(fileOf(dir, id), rows);
    const listing = new Listing(setup.entries?.(dir) ?? []);
    setup.prepare?.(listing);
    const b = await bridge();
    setup.before?.(b);
    const held = new Map<string, () => void>();
    for (const id of setup.hold ?? []) counts.holds.set(fileOf(dir, id), new Promise<void>((resolve) => held.set(id, resolve)));
    const h = harness(undefined, setup.timing ?? {}, path, listing.deps);
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    const watch = h.driver.watch(APP, client()).watch;
    await poll(() => messagesOf(h.planes, watch).length).toBeGreaterThan(0);
    return { b, h, dir, path, listing, watch, file: (id: string) => fileOf(dir, id), releaseFile: (id: string) => held.get(id)?.(), settledStream: () => streamRead(b, h.state) };
  }

  const bodiesOf = (planes: Plane[], watch: string) =>
    messagesOf(planes, watch).filter((m) => m.kind === 'snapshot' || m.kind === 'subagents').map((m) => (m.body as { subagents?: LaneAAgent[] }).subagents ?? []);
  const agentsOf = (planes: Plane[], watch: string) => bodiesOf(planes, watch).at(-1) ?? [];
  const statusOf = (planes: Plane[], watch: string, agentId: string) => {
    const found = agentsOf(planes, watch).find((a) => a.agentId === agentId);
    return found === undefined ? 'no entry' : `${found.status}/${found.evidence}`;
  };
  // the origin the last body names: the holder whose bridge child its facts came from (the fence review's ruling)
  const originOf = (planes: Plane[], watch: string) =>
    (messagesOf(planes, watch).filter((m) => m.kind === 'snapshot' || m.kind === 'subagents').at(-1)?.body as { origin?: unknown } | undefined)?.origin;

  it('carries each listed agent with its status and when its call was made, in a watch’s snapshot and whenever it changes', async () => {
    const s = await session({
      main: launched(A1, 1) + launched(P, 2),
      files: { [P]: launched(N, 3) },
      entries: (dir) => [entry(dir, A1), entry(dir, P), nested(dir, N, P)],
    });
    await poll(() => agentsOf(s.h.planes, s.watch).map((a) => `${a.agentId} ${a.status}/${a.evidence}`)).toEqual([`${A1} running/rows`, `${P} running/rows`, `${N} running/rows`]);
    const first = agentsOf(s.h.planes, s.watch);
    expect(first.find((a) => a.agentId === A1)).toMatchObject({ meta: { toolUseId: tool(A1), requestShape: 'background' }, outcome: { status: 'running', raw: 'async_launched' }, startedAt: at(1) });
    expect(first.find((a) => a.agentId === N)?.startedAt).toBe(at(3)); // its call is in its parent's transcript
    expect(first.every((a) => !('file' in a))).toBe(true);
    expect(messagesOf(s.h.planes, s.watch).at(-1)).toMatchObject({ kind: 'subagents', body: { jobs: [], mcp: [], origin: 'terminal:4242' } });

    // a second watch of the session gets them in its own snapshot
    const second = s.h.driver.watch(APP, client()).watch;
    await poll(() => messagesOf(s.h.planes, second).length).toBeGreaterThan(0);
    const snapshot = messagesOf(s.h.planes, second)[0]!;
    expect(snapshot).toMatchObject({ kind: 'snapshot', n: 0, body: { jobs: [] } });
    expect((snapshot.body as { subagents: LaneAAgent[] }).subagents).toEqual(first);
    expect(snapshot.body).toMatchObject({ origin: 'terminal:4242' }); // beside the list, the terminal the facts came from

    appendFileSync(s.path, queued(A1, 'completed', 4));
    await poll(() => statusOf(s.h.planes, s.watch, A1)).toBe('completed/rows');
    await poll(() => statusOf(s.h.planes, second, A1)).toBe('completed/rows');
    expect(agentsOf(s.h.planes, s.watch).find((a) => a.agentId === A1)?.outcome).toMatchObject({ status: 'completed', raw: 'completed', summary: 'made-up summary' });
  });

  it('says every agent the rows hold no end for ended with the session when its holder ends, before the watch ends', async () => {
    const s = await session({ main: launched(A1, 1) + launched(A2, 2) + queued(A2, 'failed', 3), entries: (dir) => [entry(dir, A1), entry(dir, A2)], before: (b) => b.agentSpawned({ agentId: A1, toolUseId: tool(A1) }) });
    await poll(() => [statusOf(s.h.planes, s.watch, A1), statusOf(s.h.planes, s.watch, A2)]).toEqual(['running/bridge', 'failed/rows']);
    s.h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: { kind: 'none' } });
    const mine = s.h.planes.filter((p) => p.watch === s.watch);
    expect(mine.at(-1)?.ended).toBeDefined();
    expect(agentsOf(s.h.planes, s.watch).map((a) => [a.agentId, a.status, a.evidence])).toEqual([[A1, 'exited', 'session'], [A2, 'failed', 'rows']]);
    expect(agentsOf(s.h.planes, s.watch).some((a) => a.status === 'running' || a.running !== undefined)).toBe(false);
    expect(agentsOf(s.h.planes, s.watch)[0]?.spawn).toMatchObject({ toolUseId: tool(A1) }); // the bridge's spawn, kept
    expect(originOf(s.h.planes, s.watch)).toBe('terminal:4242');
  });

  // X-168 on a slow host: the watch's stream broke and its next stream has not opened (its snapshot unsent, or the bridge
  // gone) when the process is found gone. The last stream's reshaper still carries the final body, so the window keeps
  // the agents ended rather than forgetting them as still running.
  it('says every agent ended with the session to a watch whose stream is opening again when its bridge goes with its process, before the watch ends', async () => {
    const s = await session({ main: launched(A1, 1), entries: (dir) => [entry(dir, A1)], before: (b) => b.agentSpawned({ agentId: A1, toolUseId: tool(A1) }) });
    await poll(() => statusOf(s.h.planes, s.watch, A1)).toBe('running/bridge');
    s.b.holdStreams(true);
    s.b.reset(); // every stream ends, and the next one waits with no snapshot
    await poll(() => s.h.planes.some((p) => p.watch === s.watch && p.reset === true)).toBe(true);
    await new Promise((r) => setTimeout(r, 150)); // past the watch's backoff (30 ms): its next stream asked for, unanswered
    void s.b.close();
    await poll(() => s.h.planes.some((p) => p.watch === s.watch && p.ended !== undefined), { timeout: 3000 }).toBe(true);
    expect(s.h.planes.filter((p) => p.watch === s.watch).at(-1)?.ended).toBeDefined();
    expect(statusOf(s.h.planes, s.watch, A1)).toBe('exited/session');
    expect(s.h.planes.filter((p) => p.watch === s.watch && p.reset === true)).toHaveLength(1); // the attempt that never opened drew nothing to reset
  });

  // The fence review's first finding (its ruling's point 2): the origin is fixed by the probe whose bridge child the body's
  // facts came from, never read from the session's holder when the body is sent. A holder change from one terminal to
  // another reprobes in place, the follow and the watches kept.
  it('names the next terminal once its bridge child’s snapshot replaces the last one’s, sending that body though nothing else changed', async () => {
    const s = await session({ main: launched(A1, 1), entries: (dir) => [entry(dir, A1)] });
    await poll(() => [statusOf(s.h.planes, s.watch, A1), originOf(s.h.planes, s.watch)]).toEqual(['running/rows', 'terminal:4242']);
    const before = agentsOf(s.h.planes, s.watch);
    await bridge({ pid: 5151, launch: 'launch-2' }); // the next terminal's bridge child takes the socket; the last one's streams go on
    s.h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: { kind: 'terminal', pid: 5151 } });
    await s.settledStream(); // the state stream is still the last child's
    await readsPast(s.path, 2); // and a whole tick has passed under the new holder
    expect(originOf(s.h.planes, s.watch)).toBe('terminal:4242');
    expect([s.h.state()?.launch, s.h.raisers.at(-1)], 'what it lists was raised by the child whose stream it is (RW10 X8)').toEqual(['launch-2', 'launch-1']);
    s.b.reset(); // the last child's streams end: the state stream opens on the next child, whose snapshot follows
    await poll(() => originOf(s.h.planes, s.watch), { timeout: 3000 }).toBe('terminal:5151');
    expect(agentsOf(s.h.planes, s.watch)).toEqual(before);
    expect(s.h.planes.some((p) => p.watch === s.watch && p.ended !== undefined)).toBe(false);
  });

  // Item 5, finding 1: `/status` and the state stream are two connections, so a replacement bridge can take the socket
  // between the probe's answer and the stream it opens. The stream's snapshot names its child (`pid`, the child's own,
  // as `/status` does): one that is not the child the probe found is ended unread and the session probed again, so the
  // next child's agents never ride a body under the last child's origin.
  it('ends unread a state stream that opened on another bridge child than its probe found, and names the child that answers', async () => {
    const s = await session({ main: launched(A1, 1), entries: (dir) => [entry(dir, A1)] });
    await poll(() => [statusOf(s.h.planes, s.watch, A1), originOf(s.h.planes, s.watch)]).toEqual(['running/rows', 'terminal:4242']);
    s.h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: { kind: 'terminal', pid: 5151 } }); // the last child still answers
    await s.h.driver.probes.settled();
    counts.afterStatus = async () => {
      // the next terminal's child takes the socket after the last child answered the reconnect's probe
      const next = await bridge({ pid: 5151, launch: 'launch-2' });
      next.agentSpawned({ agentId: A1, toolUseId: tool(A1) });
    };
    s.b.reset();
    await poll(() => [statusOf(s.h.planes, s.watch, A1), originOf(s.h.planes, s.watch)], { timeout: 3000 }).toEqual(['running/bridge', 'terminal:5151']);
    const bodies = messagesOf(s.h.planes, s.watch).filter((m) => m.kind === 'snapshot' || m.kind === 'subagents').map((m) => m.body as { origin?: string; subagents?: LaneAAgent[] });
    expect(bodies.some((b) => b.origin === 'terminal:4242' && (b.subagents ?? []).some((a) => a.evidence === 'bridge'))).toBe(false);
  });

  // A launch is the engine process a bridge child serves. The next terminal's child can answer a reconnect while the
  // index still names the last terminal: its body names that terminal (the probe's holder) until the holder moves to
  // the next one, and then, with nothing else changed, the next one. This proves the branch where the last terminal's
  // launch was observed first; when the driver's first observation is the next terminal's child, the launch stays tied
  // to the last holder (a tracker row, not built).
  it('names the next terminal once the holder moves to it, when that terminal’s bridge child answered before it did', async () => {
    const s = await session({ main: launched(A1, 1), entries: (dir) => [entry(dir, A1)] });
    await poll(() => originOf(s.h.planes, s.watch)).toBe('terminal:4242');
    const next = await bridge({ pid: 5151, launch: 'launch-2' });
    s.b.reset(); // the last child's streams end, and the next child answers the reconnect under the holder still named
    await poll(() => s.h.state()?.launch, { timeout: 3000 }).toBe('launch-2');
    next.emit({ type: 'model', model: 'claude-haiku-mark-next', effort: null }); // once the state shows it, the next child's stream is read
    await poll(() => s.h.state()?.override?.model, { timeout: 3000 }).toBe('claude-haiku-mark-next');
    expect(originOf(s.h.planes, s.watch)).toBe('terminal:4242');
    s.h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: { kind: 'terminal', pid: 5151 } });
    await poll(() => originOf(s.h.planes, s.watch), { timeout: 3000 }).toBe('terminal:5151');
    expect(statusOf(s.h.planes, s.watch, A1)).toBe('running/rows');
  });

  it('makes no entry for a spawn the bridge reports before the listing names the agent; the listing’s change makes it', async () => {
    const s = await session({ entries: () => [] });
    s.b.agentSpawned({ agentId: A1, toolUseId: tool(A1) });
    await s.settledStream();
    await readsPast(s.path, 2);
    expect(agentsOf(s.h.planes, s.watch)).toEqual([]);
    s.listing.change([entry(s.dir, A1)]);
    await poll(() => statusOf(s.h.planes, s.watch, A1)).toBe('running/bridge');
    expect(agentsOf(s.h.planes, s.watch)[0]).toMatchObject({ running: true, spawn: { toolUseId: tool(A1), background: true, parentAgentId: null } });
  });

  // F1: a nested agent ended on the bridge's word alone is provisional, so its parent's file stays read
  it('reads the late row after a provisional ending: the bridge stops a nested agent before its row, which then says failed in its parent’s file', async () => {
    const s = await session({
      main: launched(P, 1),
      files: { [P]: launched(N, 2) },
      entries: (dir) => [entry(dir, P), nested(dir, N, P)],
      before: (b) => {
        b.agentSpawned({ agentId: P, toolUseId: tool(P) });
        b.agentSpawned({ agentId: N, toolUseId: tool(N), parentAgentId: P });
      },
    });
    await poll(() => [statusOf(s.h.planes, s.watch, P), statusOf(s.h.planes, s.watch, N)]).toEqual(['running/bridge', 'running/bridge']);
    s.b.agentStopped(N);
    await poll(() => statusOf(s.h.planes, s.watch, N)).toBe('exited/bridge');
    // its parent is open: read on each tick, though no meta and no spawn changes
    await readsPast(s.file(P), 3);
    appendFileSync(s.file(P), told(N, 'failed', 9));
    await poll(() => statusOf(s.h.planes, s.watch, N), { timeout: 5000 }).toBe('failed/rows');
  });

  // N2: a nested background agent can outlive its parent, so the parent's end does not close its file
  it('keeps reading a settled parent while a background agent under it runs, and takes that agent’s row', async () => {
    const s = await session({
      main: launched(P, 1),
      files: { [P]: launched(N, 2) },
      entries: (dir) => [entry(dir, P), nested(dir, N, P)],
      before: (b) => b.agentSpawned({ agentId: N, toolUseId: tool(N), parentAgentId: P }),
    });
    await poll(() => [statusOf(s.h.planes, s.watch, P), statusOf(s.h.planes, s.watch, N)]).toEqual(['running/rows', 'running/bridge']);
    appendFileSync(s.path, queued(P, 'completed', 5));
    await poll(() => [statusOf(s.h.planes, s.watch, P), statusOf(s.h.planes, s.watch, N)]).toEqual(['completed/rows', 'running/bridge']);
    await readsPast(s.file(P), 3); // still read on each tick
    appendFileSync(s.file(P), told(N, 'completed', 8));
    await poll(() => statusOf(s.h.planes, s.watch, N), { timeout: 5000 }).toBe('completed/rows');
  });

  // An agent whose turn is over while its own command or agent goes on (./jobs.ts, "An agent that waits"): the bridge
  // hears only that it stopped, and often nobody is told more.
  describe('an agent that waits on work of its own', () => {
    const reply = (n: number) => row({ type: 'assistant', uuid: `e-${n}`, timestamp: at(n), message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'waiting for the count' }] } });
    const ran = (id: string, n: number) =>
      row({ type: 'assistant', uuid: `s-${id}`, timestamp: at(n), message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: `toolu_${id}`, name: 'Bash', input: { command: 'make count', description: `count with ${id}`, run_in_background: true } }] } }) +
      row({ type: 'user', uuid: `o-${id}`, timestamp: at(n), toolUseResult: { backgroundTaskId: id }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${id}`, content: 'started' }] } });
    const waitOf = (s: Awaited<ReturnType<typeof session>>, agentId: string) => agentsOf(s.h.planes, s.watch).find((a) => a.agentId === agentId)?.waiting?.on;
    const spawned = (b: FakeBridge) => b.agentSpawned({ agentId: A1, toolUseId: tool(A1) });
    const stands = (s: Awaited<ReturnType<typeof session>>) => [statusOf(s.h.planes, s.watch, A1), waitOf(s, A1)];

    it('shows it waiting on its command, working when it wakes, waiting again, and finished', async () => {
      const s = await session({ main: launched(A1, 1), files: { [A1]: ran('bshell0a1', 2) }, entries: (dir) => [entry(dir, A1)], before: spawned });
      await poll(() => stands(s)).toEqual(['running/bridge', undefined]);
      appendFileSync(s.file(A1), reply(3));
      s.b.agentStopped(A1);
      await poll(() => stands(s)).toEqual(['running/rows', ['count with bshell0a1']]);
      appendFileSync(s.path, queued('bshell0a1', 'completed', 4));
      appendFileSync(s.file(A1), told('bshell0a1', 'completed', 4)); // its end wakes it, which the bridge does not say
      await poll(() => stands(s)).toEqual(['running/rows', undefined]);
      appendFileSync(s.file(A1), ran('bshell0a2', 5) + reply(6));
      await poll(() => stands(s)).toEqual(['running/rows', ['count with bshell0a2']]);
      appendFileSync(s.path, queued(A1, 'completed', 8));
      await poll(() => stands(s)).toEqual(['completed/rows', undefined]);
    });

    it('ends it when its command ended, it never woke, and the engine’s record says that nothing runs', async () => {
      const held = (state: 'shell' | 'idle' | 'busy', n: number | null = null) => ({ appId: APP, engineSessionId: ENGINE, holder: terminal, held: { state, since: n === null ? null : at(n), what: null } });
      const waits = `<task-notification>\n<task-id>${A1}</task-id>\n<status>completed</status>\n<summary>Agent "count the files, part 0001" is waiting on its own background work</summary>\n</task-notification>`;
      const s = await session({
        main: launched(A1, 1) + row({ type: 'queue-operation', operation: 'enqueue', timestamp: at(4), sessionId: ENGINE, content: waits }), files: { [A1]: ran('bshell0a1', 2) + reply(3) }, entries: (dir) => [entry(dir, A1)],
        before: (b) => {
          spawned(b);
          b.agentStopped(A1);
        },
      });
      s.h.driver.observe(held('shell'));
      await poll(() => waitOf(s, A1)).toHaveLength(1);
      appendFileSync(s.path, queued('bshell0a1', 'completed', 5));
      await readsPast(s.path, 3);
      s.h.driver.observe(held('idle', 6));
      await poll(() => stands(s)).toEqual(['exited/bridge', undefined]);
      // the session works again, at something else: that says nothing of the agent; a row of its own does
      s.h.driver.observe(held('busy', 7));
      await readsPast(s.file(A1), 3);
      expect(stands(s)).toEqual(['exited/bridge', undefined]);
      appendFileSync(s.file(A1), told('bshell0a1', 'completed', 8));
      await poll(() => stands(s)).toEqual(['running/rows', undefined]);
    });
  });

  it('reads a listing it holds again when the engine host streams again, since a restarted host says changes only for sessions it has read', async () => {
    const s = await session({ main: launched(A1, 1) + launched(A2, 2), entries: (dir) => [entry(dir, A1)] });
    await poll(() => statusOf(s.h.planes, s.watch, A1)).toBe('running/rows');
    expect(s.listing.reads).toBe(1);
    s.listing.entries = [entry(s.dir, A1), entry(s.dir, A2)];
    s.listing.streaming();
    await poll(() => statusOf(s.h.planes, s.watch, A2)).toBe('running/rows');
    expect(s.listing.reads).toBe(2);
  });

  it('replaces the bridge’s agents with the fresh snapshot of a reconnected state stream', async () => {
    const s = await session({ entries: (dir) => [entry(dir, A1), entry(dir, A2)], before: (b) => b.agentSpawned({ agentId: A1, toolUseId: tool(A1) }) });
    await poll(() => [statusOf(s.h.planes, s.watch, A1), statusOf(s.h.planes, s.watch, A2)]).toEqual(['running/bridge', 'unknown/none']);
    s.b.resyncAgents([{ agentId: A2, parentAgentId: null, subagentType: 'general-purpose', description: '', name: null, background: true, model: 'claude-haiku-4-5', toolUseId: tool(A2), running: true }]);
    await poll(() => [statusOf(s.h.planes, s.watch, A1), statusOf(s.h.planes, s.watch, A2)], { timeout: 5000 }).toEqual(['unknown/none', 'running/bridge']);
  });

  // M2's review, finding 1: only the latest listing read asked discharges the debt
  it('lets no older listing answer discharge a newer read: the read asked at the host’s streaming signal stays owed until answered', async () => {
    const s = await session({
      main: launched(A1, 1),
      entries: (dir) => [entry(dir, A1)],
      timing: { backoff: { firstMs: 300, maxMs: 300, healthyMs: 60_000 } },
      prepare: (listing) => listing.hold(), // the first read stays out
    });
    await poll(() => s.listing.reads).toBe(1);
    s.listing.fail(1);
    s.listing.streaming(); // the restarted host's read, which fails
    expect(s.listing.reads).toBe(2);
    s.listing.release(s.listing.entries); // the first read answers late
    await poll(() => s.listing.reads, { timeout: 5000 }).toBe(3); // the second read's debt stands: asked again
    await poll(() => statusOf(s.h.planes, s.watch, A1)).toBe('running/rows');
  });

  // M2's review, finding 3: an agent listed under a parent while the parent's read is out is read for when it lands
  it('reads a parent again for an agent listed under it while its read was out', async () => {
    const N2 = 'a0b1c2d3e4f5000n2';
    const forked = { toolUseId: undefined, requestShape: undefined }; // no call: the rows say nothing of them
    const s = await session({ main: chatter(1), files: { [P]: chatter(2) }, entries: (dir) => [entry(dir, P, forked), nested(dir, N, P, forked)], hold: [P] });
    await poll(() => counts.held.has(s.file(P))).toBe(true); // its first read has read the file, and is out
    s.listing.change([entry(s.dir, P, forked), nested(s.dir, N, P, forked), nested(s.dir, N2, P)]);
    appendFileSync(s.file(P), launched(N2, 3)); // after that read
    await poll(() => statusOf(s.h.planes, s.watch, N2)).toBe('unknown/none');
    s.releaseFile(P);
    await poll(() => statusOf(s.h.planes, s.watch, N2)).toBe('running/rows');
    expect(readsOf(s.file(P))).toBeGreaterThanOrEqual(2);
  });
});

describe('controls', () => {
  async function liveBridge(options: Partial<Parameters<typeof startFakeBridge>[0]> = {}) {
    const b = await bridge(options);
    const h = harness();
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    await poll(() => b.subscribers()).toBe(1);
    return { b, h };
  }

  it('posts each control’s exact body with the launch', async () => {
    const { b, h } = await liveBridge();
    b.answer('command', () => ({ status: 200, body: { ok: true, result: { queued: true, route: 'run', id: 'cmd-x' } } }));
    b.answer('btw', () => ({ status: 200, body: { ok: true, result: { started: true, id: 'cmd-y' } } }));
    b.answer('compact', () => ({ status: 200, body: { ok: true, result: { started: true } } }));
    expect(await h.driver.interrupt(APP)).toMatchObject({ state: 'done' });
    expect(await h.driver.command(APP, 'rename', 'o9')).toEqual({ state: 'done', result: { queued: true, route: 'run', id: 'cmd-x' } });
    expect(await h.driver.btw(APP, 'why?')).toEqual({ state: 'done', result: { started: true, id: 'cmd-y' } });
    const compact = await h.driver.compact(APP, 'keep the file list');
    expect(compact).toMatchObject({ state: 'done', result: { started: true } });
    expect((compact as { result: { id: string } }).result.id).toMatch(/^cmd-/); // the op's id in its later compact messages
    await h.driver.compact(APP);
    await h.driver.stopAgent(APP, 'agent-1');
    await h.driver.tell(APP, 'agent-1', 'stop there');
    await h.driver.stopTask(APP, 'task-1');
    expect(b.commands.map((c) => c.body)).toEqual([
      { op: 'interrupt' },
      { op: 'command', name: 'rename', args: 'o9' },
      { op: 'btw', prompt: 'why?' },
      { op: 'compact', instructions: 'keep the file list' },
      { op: 'compact' },
      { op: 'stop-agent', agentId: 'agent-1' },
      { op: 'tell', agentId: 'agent-1', text: 'stop there' },
      { op: 'stop', taskId: 'task-1' },
    ]);
  });

  it('is refused launch for a session’s earlier process', async () => {
    const { b, h } = await liveBridge();
    b.setStatus({ launch: 'launch-2' }); // the child is another launch now; the driver still holds the first
    expect(await h.driver.interrupt(APP)).toMatchObject({ state: 'refused', code: 'launch' });
  });

  // RW6: a Stop acts on what was on screen. Unbound, it interrupted whichever turn ran as it landed.
  describe('a Stop on the turn shown', () => {
    const ENDED = { state: 'refused', code: 'turn-ended', message: 'the turn you stopped had already ended' };
    async function running(options: Partial<Parameters<typeof startFakeBridge>[0]> = {}) {
      const { b, h } = await liveBridge(options);
      b.emit({ type: 'turn', phase: 'start', turnId: 't2', agentId: null });
      await poll(() => h.state()?.turn.running).toBe(true);
      return { b, h };
    }

    it('posts nothing once that turn or its process is gone, and interrupts the one it names', async () => {
      const { b, h } = await running();
      expect(await h.driver.interrupt(APP, { launch: 'launch-1', turn: 't1' })).toEqual(ENDED); // t2 has begun since
      expect(await h.driver.interrupt(APP, { launch: 'launch-0', turn: 't2' })).toEqual(ENDED);
      expect(b.commands).toEqual([]);
      expect(await h.driver.interrupt(APP, { launch: 'launch-1', turn: 't2' })).toMatchObject({ state: 'done' });
      expect(b.commands.map((c) => c.body)).toEqual([{ op: 'interrupt' }]); // this sminos compares no turn: none is named to it
    });

    it('names the turn to a sminos that compares it, and says its refusal', async () => {
      const { b, h } = await running({ capabilities: { ...FULL_CAPABILITIES, controls: { ...FULL_CAPABILITIES.controls, 'interrupt.turn': { available: true } } } });
      b.answer('interrupt', () => ({ status: 200, body: { ok: false, code: 'turn-ended', error: 'turn t2 is over' } }));
      expect(await h.driver.interrupt(APP, { launch: 'launch-1', turn: 't2' })).toEqual(ENDED);
      expect(b.commands.map((c) => c.body)).toEqual([{ op: 'interrupt', turn: 't2' }]);
    });
  });

  it('answers unknown on a 504 or a lost socket, naming the op’s id when the bridge gave one', async () => {
    const { b, h } = await liveBridge();
    b.answer('interrupt', () => ({ status: 504, body: { error: 'the session did not answer within 10000 ms' } }));
    expect(await h.driver.interrupt(APP)).toMatchObject({ state: 'unknown', why: 'timeout', id: expect.stringMatching(/^cmd-/) as unknown });
    b.answer('btw', () => ({ drop: true }));
    expect(await h.driver.btw(APP, 'q')).toEqual({ state: 'unknown', why: 'gone' });
    expect(b.commands.filter((c) => c.op === 'btw')).toHaveLength(1); // never retried
  });

  it('changes the model alone, keeping the effort read fresh, and the effort alone', async () => {
    const { b, h } = await liveBridge();
    b.emit({ type: 'model', model: null, effort: 'high' }); // set in the terminal meanwhile
    expect(await h.driver.model(APP, { model: 'claude-haiku-4-5' })).toMatchObject({ state: 'done' });
    expect(await h.driver.model(APP, { effort: 'low' })).toMatchObject({ state: 'done' });
    expect(b.commands.map((c) => c.body)).toEqual([
      { op: 'read', what: 'status' },
      { op: 'model', model: 'claude-haiku-4-5', effort: 'high' },
      { op: 'read', what: 'status' },
      { op: 'model', model: 'claude-haiku-4-5', effort: 'low' },
    ]);
  });

  // The bridge reads the model once, as it loads; a `/model` typed in the terminal afterwards has no event
  it('asks the engine for its model when the session is watched, and keeps what a request then ran on', async () => {
    const { b, h } = await liveBridge();
    const asked = () => b.commands.filter((c) => c.op === 'read').length;
    expect(h.state()?.model).toBe('claude-opus-4-5');
    expect(asked()).toBe(0); // nobody looks at it
    b.answer('read', () => ({ status: 200, body: { ok: true, result: { model: 'claude-haiku-4-5', override: null } } }));
    const viewer = client();
    h.driver.watch(APP, viewer);
    await poll(() => h.state()?.model).toBe('claude-haiku-4-5');
    expect(asked()).toBe(1);
    b.reset(); // the next snapshot says the loaded model again
    await poll(asked).toBe(2);
    await poll(() => h.state()?.model).toBe('claude-haiku-4-5');
    b.emit({ type: 'step', phase: 'start', turnId: 't1', agentId: null, step: 0, model: 'claude-sonnet-5', effort: 'high' });
    await poll(() => h.state()?.model).toBe('claude-sonnet-5');
    h.driver.watch(APP, viewer);
    await new Promise((r) => setTimeout(r, 60));
    expect(asked()).toBe(2); // the request named its own
    expect(h.state()?.model).toBe('claude-sonnet-5');
  });
});

describe('sends', () => {
  async function liveBridge() {
    const b = await bridge();
    const h = harness();
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    await poll(() => b.subscribers()).toBe(1);
    return { b, h };
  }
  const writer = `maws/${MACHINE}`;

  it('reads the bridge’s `delivered held` as the hold of a submitted send, and its clearing as none', async () => {
    const { b, h } = await liveBridge();
    b.answer('deliver', () => ({ status: 200, body: { ok: true, result: { submitted: true } } }));
    await h.driver.send(APP, 'words');
    await poll(() => h.state()?.deliveries[0]?.state).toBe('submitted');
    b.emit({ type: 'delivered', key: { writer, seq: 1 }, outcome: 'held', hold: 'panel' });
    await poll(() => h.state()?.deliveries[0]?.hold).toBe('panel');
    // a hold this app does not know (a newer bridge's) is ignored: it neither names nor clears one
    b.emit({ type: 'delivered', key: { writer, seq: 1 }, outcome: 'held', hold: 'a-dialog-of-a-newer-bridge' });
    b.emit({ type: 'delivered', key: { writer, seq: 1 }, outcome: 'held' });
    await streamRead(b, h.state);
    expect(h.state()?.deliveries[0]?.hold).toBe('panel');
    b.emit({ type: 'delivered', key: { writer, seq: 1 }, outcome: 'held', hold: 'stalled' });
    await poll(() => h.state()?.deliveries[0]?.hold).toBe('stalled');
    b.emit({ type: 'delivered', key: { writer, seq: 1 }, outcome: 'held', hold: null });
    await poll(() => h.state()?.deliveries[0]).not.toHaveProperty('hold');
  });

  it('makes a send unconfirmed when the state stream is lost while it is submitted', async () => {
    const { b, h } = await liveBridge();
    b.answer('deliver', () => ({ status: 200, body: { ok: true, result: { submitted: true } } })); // the fate never comes
    const answer = h.driver.send(APP, 'words');
    await poll(() => h.state()?.deliveries[0]?.state).toBe('submitted');
    b.reset();
    expect(await answer).toMatchObject({ key: { writer, seq: 1 }, state: 'unconfirmed' });
  });

  it('retries a timed-out deliver under the same key, the retry answered duplicate', async () => {
    const { b, h } = await liveBridge();
    let posts = 0;
    b.answer('deliver', (body) => {
      posts += 1;
      if (posts === 1) return { status: 504, body: { error: 'the session did not answer' } };
      b.emit({ type: 'delivered', key: body.key, outcome: 'entered', uuid: 'row-late' });
      return { status: 200, body: { ok: true, result: { submitted: true } } };
    });
    // the fake's mark took the first copy, so the retry is answered duplicate before the script runs again
    const answer = await h.driver.send(APP, 'words');
    expect(b.commands.map((c) => c.body)).toEqual([
      { op: 'deliver', key: { writer, seq: 1 }, text: 'words' },
      { op: 'deliver', key: { writer, seq: 1 }, text: 'words' },
    ]);
    expect(answer).toMatchObject({ key: { writer, seq: 1 }, state: 'submitted' });
  });
});

describe('decisions', () => {
  async function raised(raise: Parameters<FakeBridge['raise']>[0], options: Partial<Parameters<typeof startFakeBridge>[0]> = {}) {
    const b = await bridge(options);
    const h = harness();
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    await poll(() => b.subscribers()).toBe(1);
    b.raise(raise);
    await poll(() => h.state()?.pending.map((p) => p.request)).toEqual([raise.request]);
    return { b, h };
  }
  const rule = { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' };

  it('posts a scoped allow with the request’s one suggestion, by maws, with the launch, after re-reading the request', async () => {
    const { b, h } = await raised({ request: 'toolu_1', tool: 'Bash', input: { command: 'npm test' }, suggestions: [rule] });
    expect(await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'allow', scope: 'session' })).toEqual({ outcome: 'delivered' });
    expect(b.requestReads).toEqual(['toolu_1']);
    expect(b.decisions).toEqual([{ request: 'toolu_1', body: { behavior: 'allow', updatedPermissions: [{ ...rule, destination: 'session' }], by: 'maws', launch: 'launch-1' } }]);
  });

  // RW6: a request settled and raised again under its id is another request, which the person has not read
  const CHANGED = { outcome: 'refused', code: 'request-changed', message: 'Not answered: the request changed. Review the current request.' };
  const shownIn = (h: ReturnType<typeof harness>) => presentedAnswerOf(h.state()!.pending[0]!, 'launch-1');
  it.each([
    ['asking something else', { command: 'ls' }, {}, { command: 'rm -rf build' }, {}],
    ['in the same words', { command: 'ls' }, { appearance: 'raise-1' }, { command: 'ls' }, { appearance: 'raise-2' }],
  ])('decides nothing on a request raised again since it was shown, %s', async (_how, before, first, after, second) => {
    const { b, h } = await raised({ request: 'toolu_1', tool: 'Bash', input: before, ...first });
    const shown = await shownIn(h);
    b.settle('toolu_1', 'terminal');
    b.raise({ request: 'toolu_1', tool: 'Bash', input: after, ...second });
    expect(await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'allow', scope: 'once' }, shown)).toEqual(CHANGED);
    expect(b.decisions).toEqual([]);
  });

  it('names the raise it decides, and says a refusal of it', async () => {
    const { b, h } = await raised({ request: 'toolu_1', tool: 'Bash', input: { command: 'ls' }, appearance: 'raise-1' });
    const shown = await shownIn(h);
    b.answer('decision', () => ({ status: 409, body: { error: 'another raise is pending', code: 'appearance' } }));
    expect(await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'deny' }, shown)).toEqual(CHANGED);
    b.answer('decision', () => ({ status: 200, body: { accepted: true } }));
    expect(await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'deny' }, shown)).toEqual({ outcome: 'delivered' });
    expect(b.decisions.map((d) => d.body)).toEqual([{ behavior: 'deny', by: 'maws', launch: 'launch-1', appearance: 'raise-1' }]);
  });

  it('states a settlement as the one of the raise a card shows, heard live or in a later snapshot, and of no other', async () => {
    const { b, h } = await raised({ request: 'toolu_1', tool: 'Bash', input: { command: 'ls' }, appearance: 'raise-1' });
    const asked = await askedOf(h.state()!.pending[0]!, 'launch-1');
    b.settle('toolu_1', 'terminal', 'allow');
    await poll(() => h.state()?.pending).toEqual([]);
    expect(h.state()!.settled.map((s) => settles(s, asked))).toEqual([true]);
    expect(h.state()!.settled.map((s) => settles(s, { ...asked, appearance: 'raise-2' }))).toEqual([false]);
    b.reset(); // a fresh stream restates it in its snapshot
    b.raise({ request: 'toolu_2', tool: 'Bash', input: { command: 'pwd' }, appearance: 'raise-3' });
    await poll(() => h.state()?.pending.map((p) => p.request)).toEqual(['toolu_2']);
    expect(h.state()!.settled.map((s) => settles(s, asked))).toEqual([true]);
  });

  it('answers a decision on a settled request with its settlement, posting nothing', async () => {
    const { b, h } = await raised({ request: 'toolu_1', tool: 'Bash', input: {} });
    b.settle('toolu_1', 'terminal', 'allow');
    await poll(() => h.state()?.pending).toEqual([]);
    expect(await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'allow', scope: 'once' })).toEqual({
      outcome: 'not_pending', settled: { request: 'toolu_1', winner: 'terminal', outcome: 'allow', by: 'terminal', t: expect.any(Number) as unknown }, message: 'already answered: allow by terminal',
    });
    expect(b.decisions).toEqual([]);
  });

  it('reads the terminal winning the race as its settlement, never an error', async () => {
    const { b, h } = await raised({ request: 'toolu_1', tool: 'Bash', input: {} });
    b.answer('decision', () => ({ status: 409, body: { error: 'the terminal answered it; its settlement follows', winner: 'terminal', by: 'terminal' } }));
    expect(await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'deny' })).toEqual({
      outcome: 'not_pending', settled: { winner: 'terminal', by: 'terminal' }, message: 'the terminal answered it; its settlement follows',
    });
    b.answer('decision', () => ({ status: 409, body: { error: 'the window closed; the terminal answers it', terminalOnly: true } }));
    expect(await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'deny' })).toMatchObject({ outcome: 'not_pending', terminalOnly: true });
  });

  // U1a §G: the bridge's dismissal of an asynchronous question (sminos 1.47.0), and what the driver makes of each answer
  const asyncQ = { request: 'toolu_plugin_1', tool: 'mcp__sminos__AskUserQuestion', input: { questions: [{ question: 'Which?' }] }, async: true as const };
  const DISMISSING = { ...FULL_CAPABILITIES, controls: { ...FULL_CAPABILITIES.controls, 'decide.dismiss': { available: true } } };
  const dismiss = { kind: 'permission', decision: 'deny' } as const;

  it('posts an asynchronous question’s dismissal by maws with the launch and no other key, where the bridge declares it', async () => {
    const { b, h } = await raised(asyncQ, { capabilities: DISMISSING });
    expect(await h.driver.answer(APP, 'toolu_plugin_1', dismiss)).toEqual({ outcome: 'delivered' });
    expect(b.decisions).toEqual([{ request: 'toolu_plugin_1', body: { behavior: 'dismiss', by: 'maws', launch: 'launch-1' } }]);
  });

  it('reads a decision answered 404 as no longer pending, and 503 or 504 as unknown: the answer may have been taken', async () => {
    const { b, h } = await raised({ request: 'toolu_1', tool: 'Bash', input: {} });
    b.answer('decision', () => ({ status: 404, body: { error: 'no request toolu_1 is pending in this session' } }));
    expect(await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'deny' })).toEqual({ outcome: 'not_pending', settled: null, message: 'no request toolu_1 is pending in this session' });
    b.answer('decision', () => ({ status: 503, body: { error: 'the session is gone' } }));
    expect(await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'deny' })).toEqual({ outcome: 'unknown', why: 'gone' });
    b.answer('decision', () => ({ status: 504, body: { id: 'cmd-9', error: 'the session did not answer within 5000 ms' } }));
    expect(await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'deny' })).toEqual({ outcome: 'unknown', why: 'timeout' });
  });

  // Decision 8: a 409 that names no winner (the mod refused a relayed answer or dismissal) leaves the request pending at
  // the bridge, so the driver reads the request again before it says anything; each course with the re-read held open
  const reread = [
    ['still pending: refused with the bridge’s sentence', { status: 200, body: { ...asyncQ, session: ENGINE } }, { outcome: 'refused', code: 'refused', message: 'the session refused the dismissal' }],
    ['settled meanwhile: no longer pending, with its settlement', { status: 410, body: { error: 'settled', settled: { request: 'toolu_plugin_1', winner: 'terminal', outcome: 'withdrawn', by: 'terminal' } } },
      { outcome: 'not_pending', settled: { request: 'toolu_plugin_1', winner: 'terminal', outcome: 'withdrawn', by: 'terminal' }, message: 'already answered: withdrawn by terminal' }],
    ['unanswered: unknown', { drop: true }, { outcome: 'unknown', why: 'gone' }],
  ] as const;
  it.each(reread)('reads the request again after a bare 409 and says what it finds: %s', async (_course, reply, outcome) => {
    const { b, h } = await raised(asyncQ, { capabilities: DISMISSING });
    let release: (reply: FakeReply) => void = () => {};
    const held = new Promise<FakeReply>((resolve) => (release = resolve));
    b.answer('decision', () => {
      b.answer('request', () => held); // the re-read, not the read before the decision
      return { status: 409, body: { error: 'the session refused the dismissal' } };
    });
    let said = false;
    const answered = h.driver.answer(APP, 'toolu_plugin_1', dismiss).finally(() => (said = true));
    await poll(() => b.requestReads).toEqual(['toolu_plugin_1', 'toolu_plugin_1']);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(said).toBe(false); // nothing is said while the re-read is out
    release(reply as FakeReply);
    expect(await answered).toEqual(outcome);
    expect(b.decisions).toEqual([]);
  });
});

// UC-1 (U1a's Interfaces §B, "One holder"): the bridge publishes nothing when it takes an answer, so the driver tells its
// listeners (the lane A list) who heard the 200: its own answer, or this machine's endpoint through `laneA.accepted`.
describe('an answer the bridge took', () => {
  async function driving() {
    const b = await bridge();
    const h = harness();
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    await poll(() => b.subscribers()).toBe(1);
    b.raise({ request: 'toolu_1', tool: 'Bash', input: { command: 'echo made-up' } });
    await poll(() => h.state()?.pending.map((p) => p.request)).toEqual(['toolu_1']);
    const told: Array<[AppSessionId, string]> = [];
    h.driver.onAccepted((appId, request) => void told.push([appId, request]));
    return { b, h, told };
  }

  it('is told once by the driver’s own delivered answer, and never by a refused, settled or unknown one', async () => {
    const { b, h, told } = await driving();
    b.answer('decision', () => ({ status: 409, body: { error: 'the terminal answered it; its settlement follows', winner: 'terminal', by: 'terminal' } }));
    await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'allow', scope: 'once' });
    b.answer('decision', () => ({ status: 504, body: { error: 'the session did not answer within 5000 ms' } }));
    await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'allow', scope: 'once' });
    await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'deny_and_stop' });
    expect(told).toEqual([]);
    b.answer('decision', () => ({ status: 200, body: { accepted: true } }));
    expect(await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'allow', scope: 'once' })).toEqual({ outcome: 'delivered' });
    expect(told).toEqual([[APP, 'toolu_1']]);
  });

  it('is told by laneA.accepted naming the engine session it drives, and by none naming another', async () => {
    const { h, told } = await driving();
    const handlers = new Map<string, (input: unknown, ctx: unknown) => unknown>();
    registerLaneA(h.driver, ((name: string, handler: (input: unknown, ctx: unknown) => unknown) => void handlers.set(name, handler)) as never);
    handlers.get('laneA.accepted')!({ session: 'e5b1c0de-0000-4000-8000-00000000ffff', request: 'toolu_1' }, {});
    expect(told).toEqual([]);
    handlers.get('laneA.accepted')!({ session: ENGINE, request: 'toolu_1' }, {});
    expect(told).toEqual([[APP, 'toolu_1']]);
  });
});

// Fix wave 1, finding 1: an operation keeps the launch it was admitted under through every post and retry.
describe('the launch an operation was admitted under', () => {
  async function liveBridge() {
    const b = await bridge();
    const h = harness(undefined, { lane: { retryDelaysMs: [300, 300], answerMs: 3000, keepMs: 2000, capacity: 8 } });
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    await poll(() => b.subscribers()).toBe(1);
    return { b, h };
  }
  const writer = `maws/${MACHINE}`;

  it('refuses a send’s retry launch once the session’s process changed, never retargeting it', async () => {
    const { b, h } = await liveBridge();
    b.answer('deliver', () => {
      b.setStatus({ launch: 'launch-2' }); // a new process holds the session; rediscovery reads it before the retry
      b.reset();
      return { status: 504, body: { error: 'the session did not answer' } };
    });
    const answer = h.driver.send(APP, 'words');
    await poll(() => h.state()?.launch).toBe('launch-2');
    expect(await answer).toMatchObject({ key: { writer, seq: 1 }, state: 'unconfirmed' }); // RW6: the first post may have entered
    expect(b.commands.filter((c) => c.op === 'deliver')).toHaveLength(1); // the retry was fenced before the mod
  });

  it('recovers a send whose bridge child restarted within the same launch', async () => {
    const { b, h } = await liveBridge();
    let next: FakeBridge | null = null;
    b.answer('deliver', () => {
      setTimeout(() => void b.close().then(async () => (next = await bridge({ launch: 'launch-1' }))), 0);
      return { drop: true };
    });
    const answer = h.driver.send(APP, 'words');
    await poll(() => next?.commands.length ?? 0, { timeout: 3000 }).toBe(1);
    expect(next!.commands[0]!.body).toEqual({ op: 'deliver', key: { writer, seq: 1 }, text: 'words' });
    expect((await answer).state).not.toBe('refused');
  });

  // Fix wave 2: discovery closing an active state stream is a lost stream too.
  it('makes a submitted send unconfirmed when discovery drops its bridge and a replacement comes up under the same launch', async () => {
    const { b, h } = await liveBridge();
    b.answer('deliver', () => ({ status: 200, body: { ok: true, result: { submitted: true } } })); // no fate follows
    const answer = h.driver.send(APP, 'words');
    await poll(() => h.state()?.deliveries[0]?.state).toBe('submitted');
    rmSync(b.socket); // the socket goes while the old stream stays open: discovery finds no bridge and closes it
    await poll(() => h.state(), { timeout: 3000 }).toBeNull();
    await bridge({ launch: 'launch-1' }); // the replacement, under the same launch
    await h.live();
    expect(await answer).toMatchObject({ key: { writer, seq: 1 }, state: 'unconfirmed' });
    expect(h.state()?.deliveries[0]).toMatchObject({ state: 'unconfirmed' });
  });

  it('posts a model change’s read and change under one launch', async () => {
    const { b, h } = await liveBridge();
    b.answer('read', async () => {
      b.setStatus({ launch: 'launch-2' });
      b.reset();
      await poll(() => h.state()?.launch).toBe('launch-2'); // rediscovered between the read and the change
      return { status: 200, body: { ok: true, result: { override: null } } };
    });
    expect(await h.driver.model(APP, { effort: 'low' })).toMatchObject({ state: 'refused', code: 'launch' });
    expect(b.commands.map((c) => c.op)).toEqual(['read']);
  });
});

// P5 O9 M6: what main's attention and digest read of each session.
// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §5 "Lane A across the move"; M4): ← in the
// terminal moves the session to the background host under a new engine id. The index re-points the record and names
// the old id in `continuedFrom`; the driver follows it in place, the old bridge's stream drained for the old sends'
// fates, and every unsettled send keeps its place on the successor's bridge.
describe('across the move', () => {
  const SUCCESSOR = 'e5b1c0de-0000-4000-8000-000000000002';
  const JOB = SUCCESSOR.slice(0, 8);
  const custody = { kind: 'background_job' as const, pid: null, jobId: JOB };
  const worker = { kind: 'background_job' as const, pid: 5151, jobId: JOB };
  const writer = `maws/${MACHINE}`;
  const WORDS = 'the session moved to the background (← in the terminal)';
  const key = (seq: number) => ({ writer, seq });
  const delivers = (b: FakeBridge) => b.commands.filter((c) => c.op === 'deliver').map((c) => c.body);
  const repoint = (h: ReturnType<typeof harness>, holder: typeof custody | typeof worker = custody) =>
    h.driver.observe({ appId: APP, engineSessionId: SUCCESSOR, holder, continuedFrom: [ENGINE] });
  const deferred = () => {
    let release!: () => void;
    const promise = new Promise<void>((r) => (release = r));
    return { promise, release };
  };

  async function liveOld(windowMs = 3000, lane: Record<string, unknown> = {}) {
    const old = await bridge();
    const h = harness(undefined, { moveWindowMs: windowMs, lane: { retryDelaysMs: [20, 40], answerMs: 600, keepMs: 5000, capacity: 8, ...lane } });
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    await poll(() => old.subscribers(), { timeout: 3000 }).toBe(1);
    return { old, h };
  }
  const successor = () => bridge({ session: SUCCESSOR, pid: 5151, launch: 'launch-y' });
  // a second case in one test: the first one's drivers and bridges go
  const again = async () => {
    for (const d of drivers.splice(0)) d.stop();
    for (const b of bridges.splice(0)) await b.close();
  };

  it('takes a message pressed before the move, and none pressed before a /clear', async () => {
    const { h } = await liveOld();
    const next = await successor();
    repoint(h);
    await poll(() => h.state()?.bridge, { timeout: 3000 }).toBe('live');
    void h.driver.send(APP, 'still this one', ENGINE);
    await poll(() => delivers(next), { timeout: 3000 }).toHaveLength(1);
    const CLEARED = 'e5b1c0de-0000-4000-8000-000000000003';
    const other = await bridge({ session: CLEARED, launch: 'launch-z' });
    h.driver.observe({ appId: APP, engineSessionId: CLEARED, holder: terminal });
    await poll(() => h.state()?.bridge, { timeout: 3000 }).toBe('live');
    expect(await h.driver.send(APP, 'not here', ENGINE)).toMatchObject({ state: 'refused', code: 'cleared' });
    expect(await h.driver.command(APP, 'compact', '', ENGINE)).toMatchObject({ state: 'refused', code: 'cleared' });
    expect(other.commands.filter((c) => c.op !== 'read')).toEqual([]);
  });

  // The ticket's test: the old bridge takes a send at the move and settles it refused as the move (M0's `race` set).
  it('sends a message the old bridge refused as the move to the successor under a new key, where it enters, its entry following', async () => {
    const { old, h } = await liveOld();
    old.answer('deliver', (body) => {
      queueMicrotask(() => {
        old.move();
        old.refuseMoved(body.key as Record<string, unknown>);
      });
      return { status: 200, body: { ok: true, result: { submitted: true } } };
    });
    const answer = h.driver.send(APP, 'carry on');
    // the old bridge said moved: not live, and why
    await poll(() => h.state(), { timeout: 3000 }).toMatchObject({ bridge: 'none', reason: WORDS, deliveries: [{ key: key(1), state: 'submitted' }] });
    const next = await successor();
    repoint(h);
    await poll(() => delivers(next), { timeout: 3000 }).toEqual([{ op: 'deliver', key: key(2), text: 'carry on' }]);
    expect(await answer).toEqual({ key: key(2), state: 'entered', uuid: 'row-2' });
    await poll(() => h.state()?.deliveries, { timeout: 3000 }).toEqual([
      { key: key(1), at: expect.any(String), state: 'refused', reason: WORDS, code: 'moved', resentAs: key(2) },
      { key: key(2), at: expect.any(String), state: 'entered', uuid: 'row-2' },
    ]);
    expect(h.state()).toMatchObject({ engineSessionId: SUCCESSOR, bridge: 'live', reason: null });
    expect(h.state()).not.toHaveProperty('moving');
    expect(delivers(old)).toHaveLength(1); // the old bridge heard nothing after the re-point
    // RW6: main asks by the key it was given, whichever session the message is in by now
    expect(h.driver.fate(key(1))).toMatchObject({ state: 'entered', uuid: 'row-2' });
    expect(h.driver.fate(key(9))).toBeNull();
  });

  describe('places, in order of posts and of keys', () => {
    // A is taken by the old bridge, B queued behind it, the hold re-points, C is sent, and the successor's bridge is
    // live before the old bridge names A.
    async function staged(windowMs = 3000) {
      const { old, h } = await liveOld(windowMs, { answerMs: 8000 }); // `laneA.send` still waits when its send is carried
      const gate = deferred();
      old.answer('deliver', async () => {
        await gate.promise;
        return { status: 200, body: { ok: true, result: { submitted: true } } }; // taken; no fate yet
      });
      const a = h.driver.send(APP, 'A');
      await poll(() => delivers(old), { timeout: 3000 }).toHaveLength(1);
      const b = h.driver.send(APP, 'B');
      old.move(); // the bridge noticed: B is never posted to it
      await poll(() => h.state()?.bridge, { timeout: 3000 }).toBe('none');
      gate.release();
      await poll(() => h.state()?.deliveries.map((d) => d.state), { timeout: 3000 }).toEqual(['submitted', 'queued']);
      const next = await successor();
      repoint(h);
      const c = h.driver.send(APP, 'C');
      await poll(() => next.subscribers(), { timeout: 3000 }).toBe(1);
      await poll(() => h.state()?.bridge, { timeout: 3000 }).toBe('live');
      return { old, next, h, a, b, c };
    }

    it('sends A, B and C under rising keys once the drain names A refused as the move, and all three enter', async () => {
      const { old, next, h, a, b, c } = await staged();
      await new Promise((r) => setTimeout(r, 100));
      expect(delivers(next)).toEqual([]); // nothing passes A's place while its fate is unknown
      old.refuseMoved(key(1));
      await poll(() => delivers(next).map((d) => [d.text, (d.key as { seq: number }).seq]), { timeout: 3000 }).toEqual([['A', 3], ['B', 4], ['C', 5]]);
      expect(await a).toMatchObject({ key: key(3), state: 'entered' });
      expect(await b).toMatchObject({ key: key(4), state: 'entered' });
      expect(await c).toMatchObject({ key: key(5), state: 'entered' });
      // every key distinct across the move, the old entries kept beside the new ones, each following its own delivery
      expect(h.state()?.deliveries.map((d) => [d.key.seq, d.state, d.resentAs?.seq ?? null])).toEqual([[1, 'refused', 3], [2, 'refused', 4], [3, 'entered', null], [4, 'entered', null], [5, 'entered', null]]);
      expect(delivers(old)).toHaveLength(1);
    });

    it('sends B and C when A entered on the old bridge, never A’s reserved key', async () => {
      const { old, next, h } = await staged();
      old.emit({ type: 'delivered', key: key(1), outcome: 'entered', uuid: 'row-old' });
      await poll(() => delivers(next).map((d) => [d.text, (d.key as { seq: number }).seq]), { timeout: 3000 }).toEqual([['B', 4], ['C', 5]]);
      await poll(() => h.state()?.deliveries.map((d) => [d.key.seq, d.state]), { timeout: 3000 }).toEqual([[1, 'entered'], [2, 'refused'], [4, 'entered'], [5, 'entered']]);
    });

    it('sends B and C when the window ends with A never named, A unconfirmed', async () => {
      const { next, h } = await staged(800);
      await poll(() => delivers(next).map((d) => d.text), { timeout: 3000 }).toEqual(['B', 'C']);
      expect(h.state()?.deliveries[0]).toMatchObject({ key: key(1), state: 'unconfirmed' });
      expect(h.state()?.deliveries[0]).not.toHaveProperty('resentAs');
    });
  });

  it('settles a send refused as the move with no re-point in the window refused moved, or unconfirmed where a post was lost', async () => {
    const { old, h } = await liveOld(250, { answerMs: 50 }); // each send answers before the window ends
    old.answer('deliver', () => ({ status: 200, body: { ok: false, error: WORDS, code: 'moved' } }));
    expect(await h.driver.send(APP, 'words')).toMatchObject({ state: 'queued' });
    await poll(() => h.state()?.deliveries, { timeout: 3000 }).toEqual([{ key: key(1), at: expect.any(String), state: 'refused', reason: WORDS, code: 'moved' }]);
    await again();

    const lost = await liveOld(250, { answerMs: 50 });
    lost.old.answer('deliver', () => {
      lost.old.move({}, { announce: false });
      return { drop: true };
    });
    expect(await lost.h.driver.send(APP, 'words')).toMatchObject({ state: 'queued' });
    await poll(() => lost.h.state()?.deliveries.map((d) => d.state), { timeout: 3000 }).toEqual(['unconfirmed']);
    expect(delivers(lost.old)).toHaveLength(2);
  });

  it('reports a starting state that says it is moving between the two bridges, never null, and no moving outside a move', async () => {
    const { h } = await liveOld();
    expect(h.changes.every((c) => c.state === null || !('moving' in c.state))).toBe(true);
    const from = h.changes.length;
    repoint(h);
    expect(h.state()).toMatchObject({ appSessionId: APP, engineSessionId: SUCCESSOR, bridge: 'starting', reason: 'moved to the background; connecting', moving: true, ops: [], controls: {} });
    expect(h.state()?.turn, 'the turn not known between the two bridges: not at rest').toEqual({ running: false, unknown: true });
    expect(await h.driver.interrupt(APP)).toEqual({ state: 'refused', code: 'no-bridge', message: 'moved to the background; connecting' });
    await successor();
    await poll(() => h.state()?.bridge, { timeout: 3000 }).toBe('live');
    const between = h.changes.slice(from);
    expect(between.some((c) => c.state === null)).toBe(false);
    expect(between.filter((c) => c.state?.moving === true).length).toBeGreaterThan(0);
    expect(h.state()).not.toHaveProperty('moving');
  });

  it('reads a bridge that says moved as none with the moved reason, and refuses a send with no key', async () => {
    const { old, h } = await liveOld();
    old.move();
    await poll(() => h.state()?.bridge, { timeout: 3000 }).toBe('none');
    expect(h.state()?.reason).toBe(WORDS);
    expect(await h.driver.send(APP, 'words')).toEqual({ key: null, state: 'refused', reason: WORDS, code: 'moved' });
    old.move({ successor: SUCCESSOR, alias: 'work-7e' });
    await poll(() => h.state()?.reason, { timeout: 3000 }).toBe(`${WORDS}; it continues as work-7e (${JOB})`);
    expect(await h.driver.command(APP, 'compact', '')).toMatchObject({ state: 'refused', code: 'moved' });
    // a resync's snapshot carries the move
    old.reset();
    await poll(() => old.subscribers(), { timeout: 3000 }).toBe(1);
    await streamRead(old, h.state);
    expect(h.state()?.reason).toBe(`${WORDS}; it continues as work-7e (${JOB})`);
    expect(delivers(old)).toEqual([]);
  });

  it('does not read a successor in custody whose bridge is not up as its process gone', async () => {
    const path = join(tmp('o9t-'), 'session.jsonl');
    const call = { type: 'assistant', uuid: 'a1', timestamp: 'T1', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'sleep 1', description: 'sleep 1' } }] } };
    const result = { type: 'user', uuid: 'u1', timestamp: 'T1', toolUseResult: { backgroundTaskId: 'bshell001' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'Command running in background' }] } };
    writeFileSync(path, `${JSON.stringify(call)}\n${JSON.stringify(result)}\n`);
    await bridge();
    const h = harness(undefined, { moveWindowMs: 300 }, null, { transcript: async () => path }); // the old session's, described until the successor writes
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    const { watch } = h.driver.watch(APP, client());
    const jobs = () => messagesOf(h.planes, watch).filter((m) => m.kind === 'snapshot' || m.kind === 'subagents').flatMap((m) => (m.body as { jobs: { taskId: string; status: string }[] }).jobs.map((j) => `${j.taskId} ${j.status}`));
    await poll(() => jobs(), { timeout: 3000 }).toContain('bshell001 running');
    repoint(h);
    expect(h.planes.filter((p) => p.watch === watch).some((p) => p.reset === true)).toBe(true); // the watch starts over
    // the window ends, the successor's bridge never up: no bridge to drive
    await poll(() => h.planes.some((p) => p.watch === watch && p.ended !== undefined), { timeout: 3000 }).toBe(true);
    expect(jobs()).not.toContain('bshell001 exited');
  });

  it('follows the successor’s bridge for its watches once it answers', async () => {
    const { h } = await liveOld();
    const { watch } = h.driver.watch(APP, client());
    await poll(() => messagesOf(h.planes, watch).map((m) => m.kind), { timeout: 3000 }).toEqual(['snapshot']);
    const next = await successor();
    repoint(h, worker);
    await poll(() => h.planes.filter((p) => p.watch === watch).map((p) => (p.reset ? 'reset' : p.messages?.[0]?.kind)), { timeout: 3000 }).toEqual(['snapshot', 'reset', 'snapshot']);
    expect(messagesOf(h.planes, watch).at(-1)).toMatchObject({ kind: 'snapshot', session: SUCCESSOR });
    await poll(() => next.subscribers(), { timeout: 3000 }).toBe(2); // the state stream and the watch's
  });

  it('drops and creates for another engine id that is not a continuation, and drops a continuation undone, refusing what waits', async () => {
    const { old, h } = await liveOld();
    h.driver.observe({ appId: APP, engineSessionId: SUCCESSOR, holder: terminal }); // a `/clear` in the terminal: a new conversation
    await poll(() => old.subscribers(), { timeout: 3000 }).toBe(0);
    expect(h.changes.some((c) => c.state === null)).toBe(true);
    await again();

    const undone = await liveOld();
    repoint(undone.h);
    const waiting = undone.h.driver.send(APP, 'words');
    undone.h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: { kind: 'none' } }); // the successor stopped before it wrote
    expect(await waiting).toMatchObject({ state: 'refused', code: 'no-bridge' });
    expect(undone.h.state()).toBeNull();
  });

  describe('the review’s fixes', () => {
    // item 3: `/background` ends the terminal's process, and its bridge with it, about a second before the re-point
    it('keeps a moved bridge that went away, and its queued send, until the re-point carries the send', async () => {
      const { old, h } = await liveOld(5000, { answerMs: 8000 });
      const gate = deferred();
      old.answer('deliver', async () => {
        await gate.promise;
        return { status: 200, body: { ok: true, result: { submitted: true } } };
      });
      void h.driver.send(APP, 'A');
      await poll(() => delivers(old), { timeout: 3000 }).toHaveLength(1);
      const b = h.driver.send(APP, 'B');
      old.move();
      await poll(() => h.state()?.bridge, { timeout: 3000 }).toBe('none');
      gate.release();
      await poll(() => h.state()?.deliveries.map((d) => d.state), { timeout: 3000 }).toEqual(['submitted', 'queued']);
      const from = h.changes.length;
      await old.close(); // the process exits
      await new Promise((r) => setTimeout(r, 400)); // probes find no bridge
      expect(h.changes.slice(from).some((c) => c.state === null)).toBe(false);
      expect(h.state()).toMatchObject({ bridge: 'none', reason: WORDS });
      expect(h.state()?.deliveries.map((d) => d.state)).toEqual(['submitted', 'queued']);
      const next = await successor();
      repoint(h);
      await poll(() => delivers(next).map((d) => d.text), { timeout: 3000 }).toEqual(['B']); // A's fate went with its stream
      expect(await b).toMatchObject({ key: key(4), state: 'entered' });
      expect(h.state()?.deliveries[0]).toMatchObject({ key: key(1), state: 'unconfirmed' });
    });

    // the panel's scalpel-3#1: `/background` ends the process, and its bridge, before the bridge's heartbeat says moved
    it('keeps a send never posted when the bridge goes with its process before it said moved, and the re-point carries it', async () => {
      const { old, h } = await liveOld(5000, { answerMs: 8000, retryDelaysMs: [1000, 3000] });
      old.answer('deliver', () => new Promise<never>(() => {})); // A is out when the process exits
      void h.driver.send(APP, 'A');
      await poll(() => delivers(old), { timeout: 3000 }).toHaveLength(1);
      const b = h.driver.send(APP, 'B');
      await poll(() => h.state()?.deliveries.map((d) => d.state), { timeout: 3000 }).toEqual(['queued', 'queued']);
      await old.close(); // the process exits, its bridge with it, no word of a move
      await poll(() => h.state()?.bridge, { timeout: 3000 }).toBe('none'); // the bridge read gone, B shown kept
      expect(h.state()?.deliveries[1]).toMatchObject({ key: key(2), state: 'queued' });
      const next = await successor();
      repoint(h);
      await poll(() => delivers(next).map((d) => d.text), { timeout: 3000 }).toEqual(['B']);
      expect(await b).toMatchObject({ key: key(4), state: 'entered' });
    });

    // the medium review of the panel fixes: an ordinary exit, no re-point; the kept send's refusal is shown, its lane with it
    it('shows the lane while a kept send waits, nothing drivable, and its refusal once the session is dropped, never a departure', async () => {
      const { old, h } = await liveOld(5000, { answerMs: 8000, retryDelaysMs: [1000, 3000] });
      old.answer('deliver', () => new Promise<never>(() => {}));
      void h.driver.send(APP, 'A');
      await poll(() => delivers(old), { timeout: 3000 }).toHaveLength(1);
      const b = h.driver.send(APP, 'B');
      await poll(() => h.state()?.deliveries.map((d) => d.state), { timeout: 3000 }).toEqual(['queued', 'queued']);
      const from = h.changes.length;
      await old.close(); // the terminal exits
      await poll(() => h.state()?.bridge, { timeout: 3000 }).toBe('none');
      expect(h.state()).toMatchObject({ ops: [], controls: {}, deliveries: [expect.objectContaining({ key: key(1) }), expect.objectContaining({ key: key(2), state: 'queued' })] });
      expect(h.changes.slice(from).some((c) => c.state === null)).toBe(false);
      h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: { kind: 'none' } }); // its holder ended
      expect(await b).toMatchObject({ key: key(2), state: 'refused', code: 'no-bridge' });
      const shown = h.changes.slice(from).filter((c) => c.state !== null).at(-1)!.state!;
      expect(shown.deliveries.find((d) => d.key.seq === 2)).toMatchObject({ state: 'refused', code: 'no-bridge' });
      expect(h.changes.at(-1)!.state).toBeNull();
    });

    // the panel's scalpel-3#3: the old stream ends at once at `/background`, while a send's first post is still out
    it('keeps a send whose first post is out when the old stream ends, and carries it once that post is answered moved', async () => {
      const { old, h } = await liveOld(3000, { answerMs: 8000 });
      const gate = deferred();
      old.answer('deliver', async () => {
        await gate.promise;
        return { status: 200, body: { ok: false, error: WORDS, code: 'moved' } };
      });
      const a = h.driver.send(APP, 'A');
      await poll(() => delivers(old), { timeout: 3000 }).toHaveLength(1);
      const next = await successor();
      repoint(h);
      old.reset(); // the drain ends
      await new Promise((r) => setTimeout(r, 100));
      expect(h.state()?.deliveries.map((d) => d.state)).not.toContain('unconfirmed');
      gate.release();
      await poll(() => delivers(next).map((d) => d.text), { timeout: 3000 }).toEqual(['A']);
      expect(await a).toMatchObject({ key: key(2), state: 'entered' });
    });

    it('but not one whose earlier post was lost: its retry answered moved proves nothing, and it is unconfirmed when the stream ends', async () => {
      const { old, h } = await liveOld(3000, { answerMs: 8000 });
      const gate = deferred();
      let posts = 0;
      old.answer('deliver', async () => {
        posts += 1;
        if (posts === 1) return { drop: true }; // taken, its answer lost
        await gate.promise;
        return { status: 200, body: { ok: false, error: WORDS, code: 'moved' } };
      });
      void h.driver.send(APP, 'A');
      await poll(() => delivers(old), { timeout: 3000 }).toHaveLength(2);
      const next = await successor();
      repoint(h);
      old.reset();
      await poll(() => h.state()?.deliveries.map((d) => d.state), { timeout: 3000 }).toEqual(['unconfirmed']);
      gate.release();
      await new Promise((r) => setTimeout(r, 200));
      expect(delivers(next)).toEqual([]);
    });

    // round 2, item 3: a successor ready by `/status` whose stream's snapshot never comes is not live
    it('keeps a successor whose snapshot has not come starting past the window, taking no send, until it does', async () => {
      const { h } = await liveOld(500, { answerMs: 8000 });
      const next = await successor();
      next.holdStreams(true);
      repoint(h, worker);
      const a = h.driver.send(APP, 'A');
      expect(await a).toMatchObject({ state: 'refused', code: 'no-bridge' });
      await poll(() => h.state()?.moving, { timeout: 3000 }).toBeUndefined();
      expect(h.state()).toMatchObject({ bridge: 'starting', reason: 'the session’s bridge is starting' });
      expect(await h.driver.send(APP, 'B')).toEqual({ key: null, state: 'refused', reason: 'the session’s bridge is starting', code: 'no-bridge' });
      next.holdStreams(false);
      await poll(() => h.state()?.bridge, { timeout: 3000 }).toBe('live');
      expect(await h.driver.send(APP, 'C')).toMatchObject({ state: 'entered' });
      expect(delivers(next).map((d) => d.text)).toEqual(['C']);
    });

    // item 4: the window ends with no successor bridge; what waited is published refused before the state goes
    it('publishes the refusals of what waited before the state of a successor that never answered goes', async () => {
      const { old, h } = await liveOld(500, { answerMs: 8000 });
      old.answer('deliver', () => ({ status: 200, body: { ok: false, error: WORDS, code: 'moved' } }));
      const a = h.driver.send(APP, 'A');
      await poll(() => delivers(old), { timeout: 3000 }).toHaveLength(1);
      repoint(h);
      const c = h.driver.send(APP, 'C');
      expect(await c).toMatchObject({ key: key(3), state: 'refused', code: 'no-bridge' });
      expect(await a).toMatchObject({ key: key(2), state: 'refused', code: 'no-bridge' });
      await poll(() => h.state(), { timeout: 3000 }).toBeNull();
      const last = h.changes.filter((ch) => ch.state !== null).at(-1)!.state!;
      expect(last.deliveries.map((d) => [d.key.seq, d.state, d.code, d.resentAs?.seq ?? null])).toEqual([[1, 'refused', 'moved', 2], [2, 'refused', 'no-bridge', null], [3, 'refused', 'no-bridge', null]]);
    });

    // item 5: an operation admitted under the old session is never posted to the successor's bridge
    it('refuses a decision and a model change whose session was re-pointed after their admission, sending neither', async () => {
      const old = await bridge({ launch: null }); // no launch: no fence at the bridge would catch it
      const h = harness(undefined, { moveWindowMs: 5000 });
      h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
      await h.live();
      old.raise({ request: 'toolu_1', tool: 'Bash', input: { command: 'ls' } });
      await poll(() => h.state()?.pending.map((p) => p.request), { timeout: 3000 }).toEqual(['toolu_1']);
      const next = await successor();
      next.raise({ request: 'toolu_1', tool: 'Bash', input: { command: 'ls' } });
      old.answer('request', () => {
        repoint(h, worker); // between the read and the decision
        return { status: 200, body: { request: 'toolu_1', tool: 'Bash', input: { command: 'ls' }, agentId: null, session: ENGINE } };
      });
      expect(await h.driver.answer(APP, 'toolu_1', { kind: 'permission', decision: 'deny' })).toEqual({ outcome: 'refused', code: 'moved', message: expect.stringMatching(/nothing was sent/) as unknown });
      expect(old.decisions).toEqual([]);
      expect(next.decisions).toEqual([]);
      for (const d of drivers.splice(0)) d.stop();

      const h2 = harness(undefined, { moveWindowMs: 5000 });
      h2.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
      await poll(() => h2.state()?.bridge, { timeout: 3000 }).toBe('live');
      old.answer('read', () => {
        repoint(h2, worker); // between the model change's read and its change
        return { status: 200, body: { ok: true, result: { override: null } } };
      });
      expect(await h2.driver.model(APP, { model: 'claude-haiku-4-5' })).toMatchObject({ state: 'refused', code: 'moved' });
      expect(old.commands.filter((c) => c.op === 'model')).toEqual([]);
      expect(next.commands.filter((c) => c.op === 'model' || c.op === 'read')).toEqual([]);
    });

    // item 6: a continuation undone, the old id driven again: no key the strip still holds is given again
    it('counts on past the successor’s keys when the old session is driven again after the continuation is undone', async () => {
      const { old, h } = await liveOld();
      expect(await h.driver.send(APP, 'on X')).toMatchObject({ key: key(1), state: 'entered' });
      await successor();
      repoint(h, worker);
      await poll(() => h.state()?.bridge, { timeout: 3000 }).toBe('live');
      expect(await h.driver.send(APP, 'on Y')).toMatchObject({ key: key(2), state: 'entered' });
      h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: { kind: 'none' } }); // undone
      h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal }); // X runs again
      await h.live();
      await poll(() => old.subscribers(), { timeout: 3000 }).toBe(1); // the stream that names the send's fate
      expect(await h.driver.send(APP, 'on X again')).toMatchObject({ key: key(3), state: 'entered' });
    });
  });
});

describe('the view main’s own consumers follow', () => {
  it('tells each change, the stream’s currency and the main loop’s tool, and null when the session leaves', async () => {
    const b = await bridge();
    const h = harness();
    const views: (LaneAView | null)[] = [];
    h.driver.onChange((appId, view) => appId === APP && views.push(view));
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await poll(() => views.at(-1)?.fresh, { timeout: 3000 }).toBe(true);
    b.raise({ request: 'toolu_r1', tool: 'Bash', input: { command: 'ls' } });
    await poll(() => views.at(-1)?.state.pending.map((p) => p.request)).toEqual(['toolu_r1']);
    b.emit({ type: 'turn', phase: 'start', turnId: 't1', agentId: null });
    b.emit({ type: 'tool', phase: 'call', toolUseId: 'u1', tool: 'Read', agentId: null, input: { file_path: '/a/b.ts' } });
    await poll(() => views.at(-1)?.tool).toEqual({ tool: 'Read', input: { file_path: '/a/b.ts' }, running: true });
    b.reset(); // the stream ends: what it said of the requests is no longer current, until its next snapshot
    await poll(() => views.some((v) => v !== null && !v.fresh && v.state.pending.length === 1)).toBe(true);
    await poll(() => views.at(-1)?.fresh, { timeout: 3000 }).toBe(true);
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: { kind: 'none' } });
    expect(views.at(-1)).toBeNull();
  });
});

// P5 O9 M7: an upload through the bridge's `media` op, saved under the session's own directory (a scratch repository).
describe('media', () => {
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const PDF = Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64');
  const files = [{ name: 'shot.png', mediaType: 'image/png', data: PNG }, { name: 'notes.pdf', mediaType: 'application/pdf', data: PDF }];

  async function liveIn(cwd: string) {
    const b = await bridge({ sessionInfo: { session: ENGINE, cwd, model: 'claude-opus-4-5', version: '2.1.300' } });
    const h = harness();
    h.driver.observe({ appId: APP, engineSessionId: ENGINE, holder: terminal });
    await h.live();
    return { b, h };
  }

  async function repo(): Promise<GitFixture> {
    const f = await GitFixture.create();
    scratch.push(f.root, f.home);
    return f;
  }

  it('reads where the session works, saves the files there and posts media naming them, the exclude entry added and the root recorded', async () => {
    const f = await repo();
    const { b, h } = await liveIn(f.root);
    const result = await h.driver.media(APP, files);
    const root = join(f.root, '.claude', 'desk-uploads', ENGINE);
    expect(result).toMatchObject({ state: 'done', result: { root } });
    const upload = (result as { result: { upload: string } }).result.upload;
    expect(upload).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(b.commands.map((c) => c.body)).toEqual([
      { op: 'read', what: 'status' },
      {
        op: 'media', upload, root, files: [
          { n: 0, path: join(root, `${upload}.0.png`), name: 'shot.png', mediaType: 'image/png' },
          { n: 1, path: join(root, `${upload}.1.pdf`), name: 'notes.pdf', mediaType: 'application/pdf' },
        ],
      },
    ]);
    expect(readFileSync(join(root, `${upload}.0.png`)).toString('base64')).toBe(PNG);
    expect(readFileSync(join(root, `${upload}.1.pdf`)).toString('base64')).toBe(PDF);
    expect(readFileSync(join(f.root, '.git', 'info', 'exclude'), 'utf8')).toContain('**/.claude/desk-uploads/');
    expect(JSON.parse(readFileSync(join(process.env.MAWS_USER_DATA!, 'lane-a', 'uploads.json'), 'utf8')).roots).toEqual([{ path: root, session: ENGINE, at: expect.any(String) as unknown }]);
  });

  it('takes the files back when the bridge refuses the upload', async () => {
    const f = await repo();
    const { b, h } = await liveIn(f.root);
    b.answer('media', () => ({ status: 200, body: { ok: false, error: 'the upload could not be kept in the session state' } }));
    expect(await h.driver.media(APP, files)).toMatchObject({ state: 'refused', message: 'the upload could not be kept in the session state' });
    expect(existsSync(join(f.root, '.claude', 'desk-uploads', ENGINE))).toBe(false);
  });

  it('posts a lost answer again under the same upload, a duplicate meaning the bridge holds it; all lost is unknown and the files stay', async () => {
    const f = await repo();
    const { b, h } = await liveIn(f.root);
    let posts = 0;
    b.answer('media', (body) => (++posts === 1 ? { status: 504, body: { error: 'the session did not answer' } } : { status: 200, body: { ok: true, result: { duplicate: true, upload: body.upload } } }));
    expect(await h.driver.media(APP, files)).toMatchObject({ state: 'done' });
    const sent = b.commands.filter((c) => c.op === 'media').map((c) => c.body.upload);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);

    b.answer('media', () => ({ drop: true }));
    const lost = await h.driver.media(APP, [files[0]!]);
    expect(lost).toMatchObject({ state: 'unknown', why: 'timeout' });
    const upload = (lost as { id: string }).id;
    expect(b.commands.filter((c) => c.op === 'media' && c.body.upload === upload)).toHaveLength(3);
    expect(existsSync(join(f.root, '.claude', 'desk-uploads', ENGINE, `${upload}.0.png`))).toBe(true);
  });
});

// 2026-11-06 (the remote lane A drill-in): `laneA.watch`'s `agentId` is a remote session's (main's remote adapter, over
// `rl2.agent-scope`); this machine's drill-in reads the agent's transcript from the disk, so the driver refuses one rather
// than watch the main loop in its place.
describe('registration', () => {
  it('refuses a watch of one subagent’s transcript, watching nothing', () => {
    const handlers = new Map<string, (input: unknown, ctx: unknown) => unknown>();
    const watch = vi.fn(() => ({ watch: 'w1' }));
    registerLaneA({ watch } as unknown as LaneADriver, ((name: string, handler: (input: unknown, ctx: unknown) => unknown) => void handlers.set(name, handler)) as never);
    const ctx = { client: endableClientRef('page') };
    expect(() => handlers.get('laneA.watch')!({ appSessionId: 'app-1', agentId: 'ab5e2e00000000001' }, ctx)).toThrow(/subagent/);
    expect(watch).not.toHaveBeenCalled();
    expect(handlers.get('laneA.watch')!({ appSessionId: 'app-1' }, ctx)).toEqual({ watch: 'w1' });
  });
});
