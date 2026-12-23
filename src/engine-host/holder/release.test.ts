// O16 M5: the verified-empty release end to end inside the engine host (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md,
// M5 and acceptance 2): the process table's idle and budget releases through each row's reap, over a real gate and a
// fake observer on a real Unix socket, with scripted sessions and the table's `ps` stood in by a tree the test writes:
// the observer's arm before any signal and its turn cancelling, a silent observer holding the row, the work under the
// engine read at each sample and again at the step, the registrations (the bridge child by the observer's pid, the MCP
// servers by `mcp_status`), the gate's counts, the observer seen kept in the state file, and the SIGTERM's lease (D70).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { handshakeResponder, scriptedSession } from '../conformance/session-harness';
import { ProcessTable } from '../process-table';
import { LADDER_MS } from '../session-ladder';
import { MemorySessionStateStore } from '../store/memory-session-state-store';
import { endableClientRef } from '@shared/ipc/client'; // perf-under-load M14
import { FakeObserver } from './fake-observer';
import { Gate } from './gate';
import { releaseGate, type ReleaseCause, type ReleaseTarget, type ReleaseVerdict } from '../release-gate'; // MAWS #974
import { adoptedSminosHome, type AdoptedEngine, type AdoptedHome } from '../adopted-home'; // MAWS #1131

const IDLE_MS = 300;
const SILENCE_MS = 200;
const ENGINE = 700;
const PINNED = '33333333-3333-4333-8333-333333333333'; // the harness's pinned engine session id
const SERVER = ['/usr/bin/node', '/tmp/o16-mcp.mjs', 'user'];

let root: string;
let gate: Gate;
let path: string;
let tree: string[];
const observers: FakeObserver[] = [];
const tables: ProcessTable[] = [];

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'maws-release-'));
  path = join(root, 'supervisor', 'gate.sock');
  gate = new Gate({ log: () => {}, silenceMs: SILENCE_MS });
  await gate.listen(path);
  tree = [];
});
afterEach(async () => {
  vi.useRealTimers();
  for (const o of observers.splice(0)) if (!o.isClosed) await o.close();
  for (const t of tables.splice(0)) t.setIdleRelease({ idleMs: null, active: false });
  await gate.close();
  rmSync(root, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => boolean, what: string, ms = 3_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
};
const proc = (pid: number, ppid: number, command: string, stat = 'S') => `${pid} ${ppid} 1024 ${stat} ${command}`;

async function rows(names: string[], opts: { mcp?: string[][]; servers?: Record<string, unknown>[]; store?: MemorySessionStateStore; psSync?: () => string; ps?: () => Promise<string>; hosted?: boolean; attentionGraceMs?: number; releaseAsk?: (target: ReleaseTarget, cause: ReleaseCause) => Promise<ReleaseVerdict> /* MAWS #974 */; releaseEnd?: (target: ReleaseTarget) => void; adopted?: boolean /* MAWS #974: an adopted launch whose arguments name no sminos home */; adoptedHome?: (engine: AdoptedEngine) => Promise<AdoptedHome> /* MAWS #1131 */ } = {}) {
  const logs: string[] = [];
  const table = new ProcessTable({ ps: opts.ps ?? (async () => tree.join('\n')), psSync: opts.psSync, sampleMs: 60_000, gate, log: (line) => void logs.push(line), ...(opts.attentionGraceMs !== undefined && { attentionGraceMs: opts.attentionGraceMs }), ...(opts.releaseAsk && { releaseAsk: opts.releaseAsk }), ...(opts.releaseEnd && { releaseEnd: opts.releaseEnd }), ...(opts.adoptedHome && { adoptedHome: opts.adoptedHome }) });
  tables.push(table);
  const servers = opts.servers ?? (opts.mcp ?? []).map(([command, ...args], i) => ({ name: `s${i}`, status: 'connected', config: { type: 'stdio', command, args } }));
  const s = Object.fromEntries(names.map((name, i) => {
    const x = scriptedSession({
      spec: { appSessionId: name as AppSessionId, sessionId: `${PINNED.slice(0, -1)}${i}` as never },
      transport: { pid: ENGINE + i, ...(opts.hosted && { holder: { pid: 4100 + i, holderId: `L-${name}`, fence: 1 } }) }, // P5 O16 M3b fix wave 1: under a session host
      responder: handshakeResponder({ end_session: () => null, mcp_status: () => ({ response: { mcpServers: servers } }) }),
      session: opts.store ? { store: opts.store } : {},
      ...(opts.adopted && { plan: { environmentRebuilt: true as const } }),
    });
    table.reserve(name as AppSessionId, () => x.session);
    return [name, x];
  }));
  await Promise.all(Object.values(s).map((x) => x.session.start()));
  return { table, s, logs };
}
type Row = Awaited<ReturnType<typeof rows>>['s'][string];
const engineIdOf = (x: Row) => x.session.status().engineSessionId!;
const releasing = (x: Row) => x.transport.requestsOf('end_session').length > 0;

async function observe(x: Row, opts: { childPid?: number; beat?: boolean } = {}): Promise<FakeObserver> {
  const o = await FakeObserver.connect(path);
  observers.push(o);
  o.hello(engineIdOf(x), { pid: x.session.pid, childPid: opts.childPid ?? null });
  await o.next('welcome');
  if (opts.beat !== false) o.beat(50);
  return o;
}

describe('the idle release through the gate', () => {
  // P5 O16 M3b fix wave 1: the handover's freeze cancels the row's reap and retires its gate channel, so no fence armed
  // by the old host can stop a turn the engine runs under the successor, and the closed idle release holds every row
  it('a freeze for the handover disarms an armed reap and closes its channel; nothing is signalled and the release holds', async () => {
    const { table, s } = await rows(['a'], { hosted: true });
    const o = await observe(s.a!);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    expect(await o.next('arm', IDLE_MS + 1_000)).toEqual({ t: 'arm', fence: 1, leaseMs: 10_000 });
    expect(table.freezeForHandover()).toEqual([s.a!.session]);
    expect(await o.next('disarm')).toEqual({ t: 'disarm', fence: 1 });
    await o.closed; // the row's channel retired: its observer says hello to the successor's gate
    expect(s.a!.session.status().reap?.state).toBe('idle');
    await sleep(IDLE_MS * 2);
    expect(releasing(s.a!)).toBe(false);
    expect(table.gateCounts().armed).toBe(0);
  });

  it('a row whose observer is healthy is armed first and released only after armed', async () => {
    const { table, s } = await rows(['a']);
    const o = await observe(s.a!);
    await until(() => s.a!.session.status().reap?.observer === 'healthy', 'the observer in the status');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    const arm = await o.next('arm', IDLE_MS + 1_000);
    expect(arm).toEqual({ t: 'arm', fence: 1, leaseMs: 10_000 });
    expect(s.a!.session.status().reap).toEqual({ state: 'arming', observer: 'healthy' });
    expect(table.gateCounts()).toEqual({ armed: 1, observed: 1, unhealthy: 0, absent: 0 });
    await sleep(50);
    expect(releasing(s.a!)).toBe(false);
    o.send({ t: 'armed', fence: 1 });
    await until(() => releasing(s.a!), 'the reap’s end_session');
    o.send({ t: 'turn', fence: 1, origin: 'cron' });
    expect(await o.next('stop')).toMatchObject({ t: 'stop', fence: 1 });
    s.a!.transport.exit(0);
    await s.a!.session.exited;
    expect(s.a!.session.status().exit).toMatchObject({ reason: 'idle' });
    expect(table.takeReleased('a' as AppSessionId)).toBe(true);
    await o.closed; // the row's channel closed with its process
  });

  it('a turn after the arm is answered proceed: the row is not released and its clock starts again', async () => {
    const { table, s } = await rows(['a']);
    const o = await observe(s.a!);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await o.next('arm', IDLE_MS + 1_000);
    const turnAt = Date.now();
    o.send({ t: 'turn', fence: 1, origin: 'query' });
    expect(await o.next('proceed')).toEqual({ t: 'proceed', fence: 1 });
    expect(await o.next('disarm')).toEqual({ t: 'disarm', fence: 1 });
    expect(releasing(s.a!)).toBe(false);
    expect(await o.next('arm', IDLE_MS + 1_000)).toEqual({ t: 'arm', fence: 2, leaseMs: 10_000 }); // a whole period later
    expect(Date.now() - turnAt).toBeGreaterThanOrEqual(IDLE_MS - 20);
  });

  // perf-under-load M14 (the review's first item): attention against a reap under way. A laptop's release
  // (`byAttention`) holds an attended row and defers it by the grace once attention ends, and its veto at the reap's
  // step keeps the row's clock: the row is due again at the grace's end, never a whole idle time later.
  describe('attention against an armed reap (perf-under-load M14)', () => {
    const GRACE = 100; // shorter than the idle time, so a restarted clock (IDLE_MS) and a kept one (the grace) differ
    const LAPTOP = { idleMs: IDLE_MS, active: true, byAttention: true };

    it('a row looked at while its arm is pending, then away, is not stopped inside the grace; it is armed again at the grace’s end', async () => {
      const { table, s } = await rows(['a'], { attentionGraceMs: GRACE });
      const o = await observe(s.a!);
      const app = endableClientRef('app');
      table.setInterest(app, ['a'] as AppSessionId[], { attended: [] });
      table.setIdleRelease(LAPTOP);
      expect(await o.next('arm', IDLE_MS + 1_000)).toEqual({ t: 'arm', fence: 1, leaseMs: 10_000 });
      table.setInterest(app, ['a'] as AppSessionId[], { attended: ['a'] as AppSessionId[] }); // looked at
      table.setInterest(app, ['a'] as AppSessionId[], { attended: [] }); // and away
      const away = Date.now();
      o.send({ t: 'armed', fence: 1 });
      expect(await o.next('disarm')).toEqual({ t: 'disarm', fence: 1 }); // the step read the grace
      expect(releasing(s.a!)).toBe(false);
      expect(await o.next('arm', IDLE_MS + 1_000)).toEqual({ t: 'arm', fence: 2, leaseMs: 10_000 });
      const after = Date.now() - away;
      expect(after).toBeGreaterThanOrEqual(GRACE - 20);
      expect(after).toBeLessThan(IDLE_MS); // its clock kept: not a whole idle time from the veto
    });

    it('a row still looked at when the observer answers is held, and once attention ends it is due at the grace’s end, not a fresh idle time', async () => {
      const { table, s } = await rows(['a'], { attentionGraceMs: GRACE });
      const o = await observe(s.a!);
      const app = endableClientRef('app');
      table.setInterest(app, ['a'] as AppSessionId[], { attended: [] });
      table.setIdleRelease(LAPTOP);
      await o.next('arm', IDLE_MS + 1_000);
      table.setInterest(app, ['a'] as AppSessionId[], { attended: ['a'] as AppSessionId[] }); // looking when it answers
      o.send({ t: 'armed', fence: 1 });
      expect(await o.next('disarm')).toEqual({ t: 'disarm', fence: 1 });
      await sleep(50); // still looking
      expect(o.pending().filter((f) => f.t === 'arm')).toEqual([]);
      table.setInterest(app, ['a'] as AppSessionId[], { attended: [] }); // looked away
      const away = Date.now();
      expect(await o.next('arm', IDLE_MS + 1_000)).toEqual({ t: 'arm', fence: 2, leaseMs: 10_000 });
      const after = Date.now() - away;
      expect(after).toBeGreaterThanOrEqual(GRACE - 20);
      expect(after).toBeLessThan(IDLE_MS - 100); // a clock restarted at the veto would arm about 250 ms after this
      o.send({ t: 'armed', fence: 2 });
      await until(() => releasing(s.a!), 'the reap’s end_session');
    });

    // The Keep veto comes before interest's (reap.ts `veto`), so a row kept while its arm is pending is held by Keep, not
    // attention, even inside attention's grace: its clock is not the arm's, and Keep's clearing starts a whole idle time.
    it('Keep set while the arm is pending, inside attention’s grace, then cleared: a whole idle time from the clearing, not the arm’s clock', async () => {
      const { table, s } = await rows(['a'], { attentionGraceMs: GRACE });
      const o = await observe(s.a!);
      const app = endableClientRef('app');
      table.setInterest(app, ['a'] as AppSessionId[], { attended: [] });
      table.setIdleRelease(LAPTOP);
      await o.next('arm', IDLE_MS + 1_000);
      table.setInterest(app, ['a'] as AppSessionId[], { attended: ['a'] as AppSessionId[] });
      table.setInterest(app, ['a'] as AppSessionId[], { attended: [] }); // attention's grace runs
      s.a!.session.setKept(true);
      o.send({ t: 'armed', fence: 1 });
      expect(await o.next('disarm')).toEqual({ t: 'disarm', fence: 1 });
      s.a!.session.setKept(false);
      const cleared = Date.now();
      expect(await o.next('arm', IDLE_MS + 1_000)).toEqual({ t: 'arm', fence: 2, leaseMs: 10_000 });
      expect(Date.now() - cleared).toBeGreaterThanOrEqual(IDLE_MS - 20); // the arm's clock would arm at the grace's end
    });

    it('Keep set and cleared while the arm is pending, then interest’s veto inside the grace: the clearing stands in the kept clock', async () => {
      const { table, s } = await rows(['a'], { attentionGraceMs: GRACE });
      const o = await observe(s.a!);
      const app = endableClientRef('app');
      table.setInterest(app, ['a'] as AppSessionId[], { attended: [] });
      table.setIdleRelease(LAPTOP);
      await o.next('arm', IDLE_MS + 1_000);
      s.a!.session.setKept(true);
      s.a!.session.setKept(false);
      const cleared = Date.now();
      table.setInterest(app, ['a'] as AppSessionId[], { attended: ['a'] as AppSessionId[] });
      table.setInterest(app, ['a'] as AppSessionId[], { attended: [] }); // attention's grace runs
      o.send({ t: 'armed', fence: 1 });
      expect(await o.next('disarm')).toEqual({ t: 'disarm', fence: 1 }); // held by attention alone: the clock kept
      expect(await o.next('arm', IDLE_MS + 1_000)).toEqual({ t: 'arm', fence: 2, leaseMs: 10_000 });
      expect(Date.now() - cleared).toBeGreaterThanOrEqual(IDLE_MS - 20); // the arm's own clock, older than the clearing, would arm at the grace's end
    });
  });

  it('an observer that went silent holds the row, unhealthy, until it says hello again', async () => {
    const { table, s } = await rows(['a']);
    const o = await observe(s.a!, { beat: false });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => s.a!.session.status().reap?.observer === 'unhealthy', 'the silence');
    expect(s.a!.session.status().work?.unknown).toBe('observer_unhealthy');
    expect(table.gateCounts()).toEqual({ armed: 0, observed: 0, unhealthy: 1, absent: 0 });
    await sleep(3 * IDLE_MS);
    expect(releasing(s.a!)).toBe(false);
    expect(o.pending().filter((f) => f.t === 'arm')).toEqual([]);
    o.hello(engineIdOf(s.a!), { pid: ENGINE });
    o.beat(50);
    expect(await o.next('arm', IDLE_MS + 1_000)).toMatchObject({ t: 'arm' }); // heard again: its clock ran from the hello
  });

  it('the step’s final health read is against the clock: a slow tree read that outlasts the silence window holds the row', async () => {
    let slow = false;
    const { table, s, logs } = await rows(['a'], {
      psSync: () => {
        if (slow) {
          const until = Date.now() + SILENCE_MS + 60; // the event loop blocked: no heartbeat read, no silence timer run
          while (Date.now() < until) { /* a slow ps */ }
        }
        return proc(ENGINE, 1, 'claude');
      },
    });
    const o = await observe(s.a!);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await o.next('arm', IDLE_MS + 1_000);
    slow = true;
    o.send({ t: 'armed', fence: 1 });
    expect(await o.next('disarm')).toEqual({ t: 'disarm', fence: 1 });
    expect(releasing(s.a!)).toBe(false);
    expect(logs.some((l) => /idle reap of a cancelled at the step: the observer is unhealthy/.test(l))).toBe(true);
  });

  it('a row on which no observer was ever seen is released on verified-empty alone; a hello for no row is closed', async () => {
    const { table, s } = await rows(['a']);
    const stray = await FakeObserver.connect(path);
    observers.push(stray);
    stray.hello('another-session');
    await stray.closed;
    expect(table.gateCounts()).toEqual({ armed: 0, observed: 0, unhealthy: 0, absent: 1 });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => releasing(s.a!), 'the release');
    expect(s.a!.session.status().reap).toEqual({ state: 'signalled', observer: 'absent' });
  });

  it('the first hello of the launch is kept in the state file', async () => {
    const store = new MemorySessionStateStore();
    const { s } = await rows(['a'], { store });
    await observe(s.a!);
    await until(() => store.observerSeen.get('a' as AppSessionId) === s.a!.session.status().launchId, 'observerSeenLaunch');
  });
});

describe('the work under the engine', () => {
  it('a background job under the engine holds the row from the sample on; once it ends, the row is released', async () => {
    const { table, s } = await rows(['a']);
    tree = [proc(ENGINE, 1, 'claude'), proc(800, ENGINE, '/bin/bash -c source /x/snapshot.sh && eval \'sleep 600\'', 'Ss'), proc(801, 800, 'sleep 600')];
    await table.sampleMemory();
    expect(s.a!.session.status().work?.descendants).toBe(2);
    expect(s.a!.session.status().keepAlive).toContain('background_tasks');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await sleep(3 * IDLE_MS);
    expect(releasing(s.a!)).toBe(false);
    tree = [proc(ENGINE, 1, 'claude')];
    await table.sampleMemory();
    expect(s.a!.session.status().work?.descendants).toBe(0);
    await until(() => releasing(s.a!), 'the release once the job ended');
  });

  it('the step reads the tree afresh: a job started after the last sample vetoes the release, and the clock starts again', async () => {
    let now = [proc(ENGINE, 1, 'claude')];
    const { table, s, logs } = await rows(['a'], { psSync: () => now.join('\n') });
    tree = [proc(ENGINE, 1, 'claude')];
    await table.sampleMemory();
    expect(s.a!.session.status().work?.descendants).toBe(0);
    const o = await observe(s.a!);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await o.next('arm', IDLE_MS + 1_000);
    now = [proc(ENGINE, 1, 'claude'), proc(810, ENGINE, 'sleep 300')]; // after the sample, before the step
    o.send({ t: 'armed', fence: 1 });
    expect(await o.next('disarm')).toEqual({ t: 'disarm', fence: 1 });
    expect(releasing(s.a!)).toBe(false);
    expect(s.a!.session.status().work?.descendants).toBe(1); // the step's read, kept in the status
    expect(logs.some((l) => /idle reap of a cancelled at the step: 1 process of its work under the engine/.test(l))).toBe(true);
  });

  it('the bridge child (the observer’s pid) and the launch’s stdio MCP servers (mcp_status, asked once) are not work', async () => {
    const { table, s } = await rows(['a'], { mcp: [SERVER] });
    tree = [proc(ENGINE, 1, 'claude'), proc(820, ENGINE, SERVER.join(' ')), proc(821, ENGINE, 'python3 sminos.py bridge --session x')];
    await table.sampleMemory();
    expect(s.a!.session.status().work?.descendants).toBe(2); // neither is named yet; the server is asked of the engine
    await until(() => s.a!.session.mcpCommands() !== null, 'mcp_status');
    await observe(s.a!, { childPid: 821 });
    await table.sampleMemory();
    expect(s.a!.session.status().work?.descendants).toBe(0);
    await table.sampleMemory();
    expect(s.a!.transport.requestsOf('mcp_status')).toHaveLength(2); // once, and the session's own at ready (ticket 619)
  });

  it('a sample whose ps began before a newer read bound the bridge, applied after it, changes nothing: 0 stays 0', async () => {
    const live = [proc(ENGINE, 1, 'claude'), proc(821, ENGINE, 'python3 sminos.py bridge --session x')];
    let late: ((output: string) => void) | null = null;
    const { table, s } = await rows(['a'], {
      ps: () => (late === null && tree.length === 0 ? new Promise((resolve) => (late = resolve)) : Promise.resolve(tree.join('\n'))),
      psSync: () => live.join('\n'),
    });
    const o = await observe(s.a!, { childPid: 821 });
    const older = table.sampleMemory(); // its ps under way
    await until(() => late !== null, 'the older sample’s ps');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await o.next('arm', IDLE_MS + 1_000); // the due's fresh read bound the bridge: nothing of its work
    expect(s.a!.session.status().work?.descendants).toBe(0);
    late!([proc(ENGINE, 1, 'claude'), proc(830, ENGINE, 'node --startup-probe')].join('\n')); // from before the bridge
    await older;
    expect(s.a!.session.status().work?.descendants).toBe(0);
    tree = live;
    await table.sampleMemory();
    expect(s.a!.session.status().work?.descendants).toBe(0); // the bridge still bound
  });

  it('a sample whose ps fails leaves the work unreadable, never zero, until a read succeeds', async () => {
    let fail = false;
    const table = new ProcessTable({ ps: async () => { if (fail) throw new Error('ps: no'); return proc(ENGINE, 1, 'claude'); }, sampleMs: 60_000, log: () => {} });
    tables.push(table);
    const x = scriptedSession({ spec: { appSessionId: 'u' as AppSessionId }, transport: { pid: ENGINE }, responder: handshakeResponder({ end_session: () => null }) });
    table.reserve('u' as AppSessionId, () => x.session);
    await x.session.start();
    fail = true;
    await table.sampleMemory();
    expect(x.session.status().work).toMatchObject({ descendants: null, unknown: 'descendants_unreadable' });
    fail = false;
    await table.sampleMemory();
    expect(x.session.status().work).toMatchObject({ descendants: 0, unknown: null });
  });
});

// The plan's D69: the registration after landing, over the owner's server shapes as the veto probe recorded them
// (spikes/protocol-probe/fixtures/p5/p5-o16-veto-mcp[-installed].jsonl) and the live MacBook's tree: cua's bare `node`,
// ptc's launcher exec'd into its venv's python (no configured command line matches it), a configured absolute path, and
// sminos's bridge child with no observer hello (sminos 1.31.0 has none yet). Each is claude's direct child, spawned in the
// same second as claude; a background Bash is claude's Bash wrapper with its command under it.
describe('D69: the owner’s server shapes on a fresh launch', () => {
  const BORN = 'Mon Nov  2 14:26:56 2026';
  const HOUR = 'Mon Nov  2 15:31:40 2026';
  const at = (pid: number, ppid: number, start: string, command: string) => `${pid} ${ppid} 1024 S ${start} ${command}`;
  const CUA = ['--disable-sigusr1', '/u/.claude/plugins/cache/cua/cua/0.21.0/cua-shim.mjs'];
  const PTC = '/u/.claude/plugins/cache/ptc-tool/ptc/0.6.1/bin/ptc-launch';
  const ABS = ['/x/server.mjs', 'flag'];
  const SERVERS = [
    { name: 'plugin:cua:cua_repl', status: 'connected', scope: 'dynamic', source: 'plugin', transport: 'stdio', config: { type: 'stdio', command: 'node', args: CUA } },
    { name: 'plugin:ptc:ptc', status: 'connected', scope: 'dynamic', source: 'plugin', transport: 'stdio', config: { type: 'stdio', command: PTC, args: [] } },
    { name: 'flag', status: 'connected', scope: 'dynamic', source: 'dynamic', transport: 'stdio', config: { type: 'stdio', command: '/usr/bin/node', args: ABS } },
    { name: 'notion', status: 'connected', scope: 'dynamic', config: { type: 'http', url: 'https://mcp.notion.com/mcp' } },
    { name: 'maws', status: 'connected', scope: 'dynamic', transport: 'sdk' },
  ];
  const SESSION = `${PINNED.slice(0, -1)}0`; // row a's engine session id
  const resting = () => [
    at(ENGINE, 1, BORN, '/u/.local/share/claude/versions/2.1.316 -p --input-format stream-json'),
    at(820, ENGINE, BORN, `node ${CUA.join(' ')}`),
    at(821, ENGINE, BORN, '/u/.ptc/venvs/4c410075651a/bin/python -m ptc.mcp'),
    at(822, ENGINE, BORN, `/usr/bin/node ${ABS.join(' ')}`),
    at(823, ENGINE, BORN, `/Library/Frameworks/Python.framework/Versions/3.12/Resources/Python.app/Contents/MacOS/Python /u/.claude/plugins/cache/doperpowers/sminos/1.31.0/skills/sminos/scripts/sminos.py bridge --session ${SESSION} --launch=k9vHeE6YTaP3bkSm5E93tw`),
  ];
  const BASH = [at(830, ENGINE, HOUR, "/opt/homebrew/bin/bash -c source /u/.claude/shell-snapshots/snapshot-bash-1793629565532-co9nny.sh 2>/dev/null || true && eval 'sleep 600'"), at(831, 830, HOUR, 'sleep 600')];
  const work = (x: Row) => x.session.status().work?.descendants;

  it('nothing under the engine is its work once mcp_status names the servers, and the idle release takes the row', async () => {
    const { table, s } = await rows(['a'], { servers: SERVERS });
    tree = resting();
    await table.sampleMemory();
    await until(() => work(s.a!) === 0, 'the servers bound');
    expect(s.a!.transport.requestsOf('mcp_status')).toHaveLength(2); // once, and the session's own at ready (ticket 619)
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => releasing(s.a!), 'the idle release');
  });

  it('the budget release takes the row as well', async () => {
    const { table, s } = await rows(['a'], { servers: SERVERS });
    tree = resting();
    await table.sampleMemory();
    await until(() => work(s.a!) === 0, 'the servers bound');
    table.configure({ enabled: true, limitKiB: 1, statefulMcpServers: [] });
    await table.sampleMemory();
    await table.sampleMemory();
    await until(() => releasing(s.a!), 'the budget release');
    expect(table.budgetState().releasing).toBe('a');
  });

  it('a background Bash is still work under either release, until it ends', async () => {
    const { table, s } = await rows(['a'], { servers: SERVERS });
    tree = [...resting(), ...BASH];
    await table.sampleMemory();
    await until(() => work(s.a!) === 2, 'the servers bound, the Bash counted');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    table.configure({ enabled: true, limitKiB: 1, statefulMcpServers: [] });
    await table.sampleMemory();
    await sleep(3 * IDLE_MS);
    expect(releasing(s.a!)).toBe(false);
    tree = resting();
    await table.sampleMemory();
    expect(work(s.a!)).toBe(0);
    await until(() => releasing(s.a!), 'a release once the Bash ended');
  });

  it('the probe’s d: a server killed stays connected, and a child the engine starts after it is work, not its replacement', async () => {
    const { table, s } = await rows(['a'], { servers: SERVERS });
    tree = resting();
    await table.sampleMemory();
    await until(() => work(s.a!) === 0, 'the servers bound');
    tree = [...resting().filter((l) => !l.startsWith('821 ')), at(840, ENGINE, HOUR, '/u/.local/bin/claude --teammate')];
    await table.sampleMemory();
    await sleep(20);
    await table.sampleMemory();
    expect(work(s.a!)).toBe(1);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await sleep(3 * IDLE_MS);
    expect(releasing(s.a!)).toBe(false);
  });

  it('the probe’s d after the first turn: a child born after it, even in the engine’s first minute, is work, never a dead server’s replacement', async () => {
    const { table, s } = await rows(['a'], { servers: SERVERS });
    s.a!.transport.push({ type: 'system', subtype: 'init', timestamp: '2026-11-02T14:27:01.400Z', cwd: '/w', session_id: SESSION, tools: [], mcp_servers: [], model: 'm', permissionMode: 'default', slash_commands: [], claude_code_version: '2.1.316', output_style: 'default', uuid: 'i-1', plugins: [{ name: 'sminos', path: '/u/.claude/plugins/cache/doperpowers/sminos/1.31.0', source: 'sminos@doperpowers', version: '1.31.0' }] });
    await until(() => s.a!.session.firstTurnAt === '2026-11-02T14:27:01.400Z', 'the first turn');
    tree = resting();
    await table.sampleMemory();
    await until(() => work(s.a!) === 0, 'the servers bound');
    tree = [...resting().filter((l) => !l.startsWith('821 ')), at(840, ENGINE, 'Mon Nov  2 14:27:26 2026', '/u/.local/bin/claude --teammate')];
    await table.sampleMemory();
    await sleep(20);
    await table.sampleMemory();
    expect(work(s.a!)).toBe(1);
  });

  it('an answer counted against a tree with a passing helper in it is asked again once the helper is gone; so is one whose tree could not be read', async () => {
    for (const failure of ['helper', 'ps'] as const) {
      const list = SERVERS.map((server) => (server.name === 'plugin:ptc:ptc' ? { ...server, status: 'pending' } : { ...server }));
      const helper = at(850, ENGINE, BORN, '/bin/sh -c "${CLAUDE_PLUGIN_ROOT}/hooks/smns-record.sh"');
      let reads = 0;
      const { table, s } = await rows(['a'], {
        servers: list,
        psSync: () => {
          reads += 1;
          if (reads === 2 && failure === 'ps') throw new Error('ps: no');
          return [...resting(), ...(reads === 2 && failure === 'helper' ? [helper] : [])].join('\n');
        },
      });
      const asks = () => s.a!.transport.requestsOf('mcp_status').length;
      tree = resting();
      await table.sampleMemory(); // asked: ptc pending, so nothing by count
      await until(() => reads === 1, 'the first answer counted');
      list[1]!.status = 'connected';
      await table.sampleMemory(); // asked again (a server was pending), counted against the helper's tree, or none read
      await until(() => reads === 2, 'the second answer counted');
      await sleep(10);
      expect(work(s.a!)).not.toBe(0);
      await table.sampleMemory(); // the helper gone: asked again, and bound
      await until(() => work(s.a!) === 0, `the servers bound (${failure})`);
      expect(asks()).toBe(4); // three, and the session's own at ready (ticket 619)
      tables.splice(tables.indexOf(table), 1)[0]!.setIdleRelease({ idleMs: null, active: false });
    }
  });

  it('the bridge bound by its argv stays bound when its observer’s hello names it, and the bindings are kept for an adopter', async () => {
    const store = new MemorySessionStateStore();
    const { table, s } = await rows(['a'], { servers: SERVERS, store });
    tree = resting();
    await table.sampleMemory();
    await until(() => work(s.a!) === 0, 'the servers bound');
    await until(() => (store.infrastructure.get('a' as AppSessionId)?.processes.length ?? 0) === 4, 'the bindings saved');
    expect(store.infrastructure.get('a' as AppSessionId)).toEqual({ launch: s.a!.session.status().launchId, processes: expect.arrayContaining([
      { pid: 820, start: BORN, kind: 'server' }, { pid: 821, start: BORN, kind: 'server' }, { pid: 822, start: BORN, kind: 'server' }, { pid: 823, start: BORN, kind: 'bridge' },
    ]) });
    await observe(s.a!, { childPid: 823 });
    await table.sampleMemory();
    expect(work(s.a!)).toBe(0);
    await until(() => store.infrastructure.get('a' as AppSessionId)?.processes.length === 3, 'the bridge left to its hello');
  });
});

describe('the budget release through the gate', () => {
  it('is armed the same way; a turn before the signal clears releasing, so the next evaluation may pick another', async () => {
    const { table, s } = await rows(['a', 'b']);
    const o = await observe(s.a!);
    s.a!.session.markUsed(); // a is used before b ...
    await sleep(5);
    s.b!.session.markUsed();
    tree = [proc(ENGINE, 1, 'claude'), proc(ENGINE + 1, 1, 'claude')]; // measured, nothing under either
    table.configure({ enabled: true, limitKiB: 1, statefulMcpServers: [] }); // over; ... but nothing is quiet before a sample
    await table.sampleMemory(); // the baseline
    await table.sampleMemory(); // quiet: a, the least recently used, is picked
    expect(await o.next('arm')).toMatchObject({ t: 'arm', fence: 1 });
    expect(table.budgetState().releasing).toBe('a');
    expect(releasing(s.a!)).toBe(false);
    o.send({ t: 'turn', fence: 1, origin: 'peer', delivery: 'd-1' });
    await o.next('proceed');
    await until(() => table.budgetState().releasing === null, 'releasing cleared');
    expect(table.budgetState().lastRelease).toBeNull(); // nothing was released
  });

  // perf-under-load M10: the reap's event, once armed, carries its release's total in lastRelease alone; the snapshot's
  // total stays the one the latest verdict published, never the older one the release was decided on
  it('a total published while the arm is pending is not overwritten by the release’s older one', async () => {
    const { table, s } = await rows(['a', 'b']);
    const o = await observe(s.a!);
    s.a!.session.markUsed();
    await sleep(5);
    s.b!.session.markUsed();
    const budgets: { totalKiB: number; over: boolean; released: number | null }[] = [];
    table.onBudget((b) => budgets.push({ totalKiB: b.totalKiB, over: b.over, released: b.lastRelease?.totalKiB ?? null }));
    tree = [proc(ENGINE, 1, 'claude'), proc(ENGINE + 1, 1, 'claude')]; // 1024 KiB each
    table.configure({ enabled: true, limitKiB: 1, statefulMcpServers: [] });
    await table.sampleMemory();
    await table.sampleMemory(); // a is picked: its arm goes out and waits
    expect(await o.next('arm')).toMatchObject({ t: 'arm', fence: 1 });
    expect(table.budgetState()).toMatchObject({ releasing: 'a', totalKiB: 2048 });
    tree = [proc(ENGINE, 1, 'claude'), `${ENGINE + 1} 1 4096 S claude`]; // b grew: a new total, published with its verdict
    await table.sampleMemory();
    expect(table.budgetState()).toMatchObject({ releasing: 'a', totalKiB: 5120 });
    o.send({ t: 'armed', fence: 1 });
    await until(() => table.budgetState().lastRelease !== null, 'the release');
    expect(table.budgetState()).toMatchObject({ totalKiB: 5120, lastRelease: { appSessionId: 'a', totalKiB: 2048 } });
    expect(budgets.at(-1)).toEqual({ totalKiB: 5120, over: true, released: 2048 });
  });

  it('a row whose idle reap is under way is not marked releasing; once that reap ends, the budget may pick it', async () => {
    const { table, s } = await rows(['a']);
    const o = await observe(s.a!);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    expect(await o.next('arm', IDLE_MS + 1_000)).toEqual({ t: 'arm', fence: 1, leaseMs: 10_000 }); // the idle reap's
    tree = [proc(ENGINE, 1, 'claude')];
    table.configure({ enabled: true, limitKiB: 1, statefulMcpServers: [] });
    await table.sampleMemory();
    await table.sampleMemory(); // the budget picks a: its reap is the idle one, under way
    expect(table.budgetState().releasing).toBeNull();
    expect(o.pending().filter((f) => f.t === 'arm')).toEqual([]);
    o.send({ t: 'turn', fence: 1, origin: 'cron' }); // the idle reap ends without a signal
    await o.next('disarm');
    await table.sampleMemory();
    expect(await o.next('arm')).toEqual({ t: 'arm', fence: 2, leaseMs: 10_000 }); // the budget's own
    expect(table.budgetState().releasing).toBe('a');
    o.send({ t: 'turn', fence: 2, origin: 'cron' });
    await o.next('disarm');
    await until(() => table.budgetState().releasing === null, 'the budget reap’s marker cleared');
  });
});

// D70, on fake timers over the real gate socket (Date, performance and the timers faked; setImmediate and
// process.hrtime real, so the socket's I/O runs between the steps of `pass`), at the table's production lease.
describe('the SIGTERM under the lease, through the table (D70)', () => {
  const settle = async (check: () => boolean, what: string, ms = 2_000) => {
    const end = process.hrtime.bigint() + BigInt(ms) * 1_000_000n;
    while (!check()) {
      if (process.hrtime.bigint() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise((r) => setImmediate(r));
    }
  };
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 250) {
      await vi.advanceTimersByTimeAsync(Math.min(250, left));
      await settle(() => false, 'nothing', 5).catch(() => {});
    }
  };

  it('an idle reap whose renewal goes unanswered withholds its SIGTERM: the row stays ready and its clock starts again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
    await gate.close();
    gate = new Gate({ log: () => {} }); // the production silence window
    await gate.listen(path);
    const { table, s, logs } = await rows(['a']);
    const o = await observe(s.a!, { beat: false });
    o.beat(5_000);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await pass(IDLE_MS);
    expect(await o.next('arm')).toEqual({ t: 'arm', fence: 1, leaseMs: 10_000 });
    await pass(7_000); // answered late, inside the lease less its margin: the renewal falls due before the SIGTERM
    o.send({ t: 'armed', fence: 1 });
    await settle(() => releasing(s.a!), 'the end_session');
    await pass(2_000);
    expect(await o.next('arm')).toEqual({ t: 'arm', fence: 1, leaseMs: 10_000 }); // the renewal, left unanswered
    await pass(LADDER_MS.endSession - 2_000);
    expect(await o.next('arm')).toEqual({ t: 'arm', fence: 1, leaseMs: 10_000 }); // the re-arm at the SIGTERM's due time
    await pass(9_000);
    expect(await o.next('disarm')).toEqual({ t: 'disarm', fence: 1 });
    expect(s.a!.transport.calls).toEqual([]); // no SIGTERM, and stdin open
    expect(s.a!.session.lifecycle).toBe('ready');
    expect(s.a!.session.status().reap).toEqual({ state: 'idle', observer: 'healthy' });
    expect(logs.some((l) => /idle reap of a: no SIGTERM/.test(l))).toBe(true);
    await pass(IDLE_MS);
    expect(await o.next('arm')).toEqual({ t: 'arm', fence: 2, leaseMs: 10_000 }); // the row's clock started again
  });

  // perf-under-load M14: the end_session cannot be recalled, but the fallback SIGTERM reads interest again at its instant,
  // and attention that came back meanwhile withholds it (reap.test.ts pins the veto as interest's, which keeps the clock
  // of a row attention alone holds; here the engine's state reads unknown after its end_session, so the row's clock waits
  // for it to read idle again)
  it('attention that returns after the end_session withholds the fallback SIGTERM', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
    await gate.close();
    gate = new Gate({ log: () => {} });
    await gate.listen(path);
    const { table, s, logs } = await rows(['a'], { attentionGraceMs: 100 });
    const o = await observe(s.a!, { beat: false });
    o.beat(5_000);
    const app = endableClientRef('app');
    table.setInterest(app, ['a'] as AppSessionId[], { attended: [] });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true, byAttention: true });
    await pass(IDLE_MS);
    expect(await o.next('arm')).toEqual({ t: 'arm', fence: 1, leaseMs: 10_000 });
    o.send({ t: 'armed', fence: 1 });
    await settle(() => releasing(s.a!), 'the end_session');
    table.setInterest(app, ['a'] as AppSessionId[], { attended: ['a'] as AppSessionId[] }); // looked at while it winds down
    await pass(LADDER_MS.endSession + 500); // the SIGTERM's due time, the lease still confirmed
    expect(s.a!.transport.calls).toEqual([]); // no SIGTERM
    expect(await o.next('disarm')).toEqual({ t: 'disarm', fence: 1 });
    expect(logs.some((l) => /idle reap of a: no SIGTERM: interest held/.test(l))).toBe(true);
    expect(s.a!.session.lifecycle).toBe('ready');
    expect(s.a!.session.status().reap).toEqual({ state: 'idle', observer: 'healthy' });
  });
});

// MAWS #974: the idle release asks sminos (`sminos release <id>`, release-gate.ts) before it hands the row to its reap
const KEPT: ReleaseVerdict = { stop: false, marked: false, answered: true, why: 'sminos refused `release` (exit 1)' };
const MARKED: ReleaseVerdict = { stop: true, marked: true, answered: true, why: null };
const NO_RECORD: ReleaseVerdict = { stop: true, marked: false, answered: true, why: null }; // exit 4
const NONE_FOUND: ReleaseVerdict = { stop: true, marked: false, answered: false, why: null }; // no sminos anywhere it could have loaded one from
describe('the idle release asks sminos first', () => {
  it('a release sminos does not accept leaves the session running, and is asked again an idle time later', async () => {
    const asked: ReleaseTarget[] = [];
    const { table, s, logs } = await rows(['a'], { releaseAsk: async (target) => (asked.push(target), KEPT) });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => asked.length === 1, 'the first ask');
    await sleep(IDLE_MS / 2);
    expect(releasing(s.a!)).toBe(false);
    expect(s.a!.session.status().reap?.state).toBe('idle');
    expect(logs).toContain('idle release of a: kept running: sminos refused `release` (exit 1)');
    await until(() => asked.length === 2, 'the ask an idle time later', IDLE_MS * 4);
    expect(releasing(s.a!)).toBe(false);
    expect(asked[0]).toMatchObject({ appSessionId: 'a', engineSessionId: engineIdOf(s.a!) });
  });

  it('a session sminos still lists a message for stays running past its idle times, and is released once the message is off the listing', async () => {
    const home = join(root, 'held');
    mkdirSync(join(home, 'released'), { recursive: true });
    const list = (held: object[]) => writeFileSync(join(home, 'released', 'held.json'), JSON.stringify({ v: 1, held }));
    const called: string[] = [];
    const { table, s, logs } = await rows(['a'], { releaseAsk: releaseGate({ locate: async () => ({ path: '/bin/sminos', env: { SMINOS_HOME: home } }), call: async (_cli, session) => (called.push(session), 'done') }) });
    list([{ session: engineIdOf(s.a!), project: 'p-1', key: 'peer:1', kind: 'say', owed: '2026-12-23T16:21:46.300Z' }]);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    const kept = () => logs.filter((line) => line === 'idle release of a: kept running: sminos still holds 1 message for it').length;
    await until(() => kept() === 2, 'kept at two idle dues', IDLE_MS * 4);
    expect(called).toEqual([]);
    expect(releasing(s.a!)).toBe(false);
    list([]);
    await until(() => releasing(s.a!), 'its release once nothing waits', IDLE_MS * 4);
    expect(called).toEqual([engineIdOf(s.a!)]);
  });

  it('one it accepts hands the row to its reap, which signals it', async () => {
    const asked: ReleaseTarget[] = [];
    const { table, s } = await rows(['a'], { releaseAsk: async (target) => (asked.push(target), MARKED) });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => releasing(s.a!), 'the release');
    expect(asked).toHaveLength(1);
    expect(s.a!.session.status().reap).toEqual({ state: 'signalled', observer: 'absent' });
  });

  it('the reap reads the row again after the answer: a Keep set while sminos answers holds it', async () => {
    let answer!: (verdict: ReleaseVerdict) => void;
    const { table, s } = await rows(['a'], { releaseAsk: () => new Promise((resolve) => (answer = resolve)) });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => answer !== undefined, 'the ask');
    s.a!.session.setKept(true);
    answer(MARKED);
    await sleep(IDLE_MS * 2);
    expect(releasing(s.a!)).toBe(false);
  });

  it('a row that exited while sminos answered is not reaped', async () => {
    let answer!: (verdict: ReleaseVerdict) => void;
    const { table, s, logs } = await rows(['a'], { releaseAsk: () => new Promise((resolve) => (answer = resolve)) });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => answer !== undefined, 'the ask');
    s.a!.transport.exit(0);
    await until(() => s.a!.session.status().process === 'exited', 'the exit');
    answer(MARKED);
    await sleep(50);
    expect(logs.filter((line) => /idle reap of a/.test(line))).toEqual([]);
  });

  it('a row that moved on to another engine session while sminos answered (a /clear) is not reaped: the new one is asked an idle time later', async () => {
    const asked: ReleaseTarget[] = [];
    let answer!: (verdict: ReleaseVerdict) => void;
    const { table, s, logs } = await rows(['a'], { releaseAsk: (target) => (asked.push(target), new Promise((resolve) => (answer = resolve))) });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => asked.length === 1, 'the ask');
    const before = engineIdOf(s.a!);
    const cleared = `${PINNED.slice(0, -1)}9`;
    s.a!.transport.push({ type: 'system', subtype: 'init', cwd: '/w', session_id: cleared, tools: [], mcp_servers: [], model: 'm', permissionMode: 'auto', slash_commands: [], claude_code_version: '2.1.283', output_style: 'default', uuid: 'i-clear' });
    s.a!.transport.push({ type: 'result', subtype: 'success', session_id: cleared, is_error: false, duration_ms: 1, num_turns: 0, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed' }); // the /clear's turn ends
    await until(() => engineIdOf(s.a!) === cleared, 'the new engine session');
    answer(MARKED);
    await sleep(IDLE_MS / 2);
    expect(releasing(s.a!)).toBe(false);
    expect(logs).toContain(`idle release of a: kept running: it moved on from engine session ${before} while sminos answered`);
    await until(() => asked.length === 2, 'the ask for the new one', IDLE_MS * 4);
    expect(asked[1]!.engineSessionId).toBe(cleared);
  });

  // the L4 panel's scalpel-1#1: a /clear that lands between the arm and its `armed` (the wire fixture
  // qsheet-p5-d-clear.jsonl: a new engine session id and a zero-turn result) leaves the row empty again at the step, so the
  // step itself checks the engine session sminos was told of, and the new one is left running and asked an idle time later
  it('a row that moved on to another engine session between the arm and its armed is not signalled: the new one is asked an idle time later', async () => {
    const asked: ReleaseTarget[] = [];
    const { table, s, logs } = await rows(['a'], { releaseAsk: async (target) => (asked.push(target), MARKED) });
    const o = await observe(s.a!);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    expect(await o.next('arm', IDLE_MS + 1_000)).toEqual({ t: 'arm', fence: 1, leaseMs: 10_000 });
    const before = engineIdOf(s.a!);
    const cleared = `${PINNED.slice(0, -1)}9`;
    s.a!.transport.push({ type: 'system', subtype: 'init', cwd: '/w', session_id: cleared, tools: [], mcp_servers: [], model: 'm', permissionMode: 'auto', slash_commands: [], claude_code_version: '2.1.283', output_style: 'default', uuid: 'i-clear' });
    s.a!.transport.push({ type: 'result', subtype: 'success', session_id: cleared, is_error: false, duration_ms: 1, num_turns: 0, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed' });
    await until(() => engineIdOf(s.a!) === cleared, 'the new engine session');
    o.send({ t: 'armed', fence: 1 });
    expect(await o.next('disarm')).toEqual({ t: 'disarm', fence: 1 });
    expect(releasing(s.a!), 'the new engine session is not stopped under the old one’s mark').toBe(false);
    expect(logs.some((line) => line.includes(`cancelled at the step: it moved on from engine session ${before}`))).toBe(true);
    await until(() => asked.length === 2, 'the ask for the new one', IDLE_MS * 4);
    expect(asked[1]!.engineSessionId).toBe(cleared);
  });

  it('reads the due time again after the answer: a turn that ran during the call puts it back on its clock', async () => {
    const asked: ReleaseTarget[] = [];
    let answer!: (verdict: ReleaseVerdict) => void;
    const { table, s } = await rows(['a'], { releaseAsk: (target) => (asked.push(target), new Promise((resolve) => (answer = resolve))) });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => asked.length === 1, 'the ask');
    // a turn runs and ends while sminos answers
    const { messageUuid } = await s.a!.session.send('go');
    s.a!.transport.push({ type: 'command_lifecycle', command_uuid: messageUuid, state: 'started', uuid: `lc-${messageUuid}`, session_id: 's' });
    await sleep(20);
    s.a!.transport.push({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', user_message_uuids: [messageUuid], origin: { kind: 'human' } });
    s.a!.transport.push({ type: 'command_lifecycle', command_uuid: messageUuid, state: 'completed', uuid: `lc-done-${messageUuid}`, session_id: 's' });
    await sleep(IDLE_MS / 3);
    const turnEnded = Date.now();
    answer(MARKED);
    await sleep(IDLE_MS / 3);
    expect(releasing(s.a!), 'not stopped early').toBe(false);
    await until(() => releasing(s.a!) || asked.length > 1, 'its release an idle time after the turn', IDLE_MS * 4);
    expect(Date.now() - turnEnded).toBeGreaterThanOrEqual(IDLE_MS - 50);
  });

  it('reads the due time again after the answer: an idle time raised during the call is waited out', async () => {
    let answer!: (verdict: ReleaseVerdict) => void;
    const { table, s } = await rows(['a'], { releaseAsk: () => new Promise((resolve) => (answer = resolve)) });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => answer !== undefined, 'the ask');
    table.setIdleRelease({ idleMs: IDLE_MS * 20, active: true });
    answer(MARKED);
    await sleep(IDLE_MS * 2);
    expect(releasing(s.a!)).toBe(false);
  });

  // MAWS #1131 (adopted-home.ts): an adopted engine whose launch names no sminos home (one launched before Landing 4) is
  // proven to be in the home MAWS uses only by its own sminos bridge's record there, naming its pid; then it is asked
  // there as any other, and stops only on a command's answer. Unproven, it is kept running and not asked.
  const adoptedScene = () => {
    const home = join(root, 'sminos');
    mkdirSync(join(home, 'bridge'), { recursive: true });
    const proofs: AdoptedEngine[] = [];
    const adoptedHome = (engine: AdoptedEngine) => (proofs.push(engine), adoptedSminosHome(engine, home));
    // what sminos's bridge writes as it starts under the engine (sminos_bridge.py `parent_path`)
    const bridgeRecord = (engineSessionId: string, content: unknown) => writeFileSync(join(home, 'bridge', `${engineSessionId}.parent`), typeof content === 'string' ? content : JSON.stringify(content));
    const ofPid = (pid: number) => ({ record: `/Users/x/.claude/sessions/${pid}.json`, child: 9000 + pid });
    return { home, proofs, adoptedHome, bridgeRecord, ofPid };
  };
  const keptLines = (logs: string[]) => logs.filter((line) => line.startsWith('idle release of a: kept running: it was adopted'));

  it('an adopted engine whose bridge record in MAWS\'s home names its pid is asked there and released, on a mark and on no record', async () => {
    const { home, adoptedHome, bridgeRecord, ofPid } = adoptedScene();
    const asked: ReleaseTarget[] = [];
    const { table, s, logs } = await rows(['a', 'b'], { adopted: true, adoptedHome, releaseAsk: async (target) => (asked.push(target), target.appSessionId === 'a' ? MARKED : NO_RECORD) });
    for (const x of [s.a!, s.b!]) bridgeRecord(engineIdOf(x), ofPid(x.session.pid!));
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => releasing(s.a!) && releasing(s.b!), 'both released');
    expect(asked).toHaveLength(2);
    expect(asked).toEqual(expect.arrayContaining([expect.objectContaining({ appSessionId: 'a', home }), expect.objectContaining({ appSessionId: 'b', home })]));
    expect(logs).toContain(`a: adopted with no sminos home in its launch; its engine's sminos bridge is in ${home}`);
  });

  const unproven: [string, (scene: ReturnType<typeof adoptedScene>, x: Row) => void, RegExp][] = [
    ['no bridge record', () => {}, /no sminos bridge record at .*\.parent$/],
    ['a bridge record naming another pid', ({ bridgeRecord, ofPid }, x) => bridgeRecord(engineIdOf(x), ofPid(x.session.pid! + 1)), /names the engine record .*, not pid \d+'s$/],
    ['a bridge record that is not JSON', ({ bridgeRecord }, x) => bridgeRecord(engineIdOf(x), '{"record":'), /\.parent is not JSON$/],
  ];
  it.each(unproven)('an adopted engine is kept running and not asked, its home proven once, with %s', async (_, setup, why) => {
    const scene = adoptedScene();
    const asked: ReleaseTarget[] = [];
    const { table, s, logs } = await rows(['a'], { adopted: true, adoptedHome: scene.adoptedHome, releaseAsk: async (target) => (asked.push(target), MARKED) });
    setup(scene, s.a!);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => keptLines(logs).length === 2, 'kept at two idle dues', IDLE_MS * 4);
    expect(keptLines(logs)[0]).toMatch(/^idle release of a: kept running: it was adopted, and its sminos home is not known: /);
    expect(keptLines(logs)[0]).toMatch(why);
    expect(scene.proofs).toEqual([{ engineSessionId: engineIdOf(s.a!), pid: s.a!.session.pid }]);
    expect(asked).toEqual([]);
    expect(releasing(s.a!)).toBe(false);
  });

  it('an adopted engine whose home is proven is kept running where no sminos command is found to answer, and asked again an idle time later', async () => {
    const { adoptedHome, bridgeRecord, ofPid } = adoptedScene();
    const asked: ReleaseTarget[] = [];
    const { table, s, logs } = await rows(['a'], { adopted: true, adoptedHome, releaseAsk: async (target) => (asked.push(target), NONE_FOUND) });
    bridgeRecord(engineIdOf(s.a!), ofPid(s.a!.session.pid!));
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => asked.length === 2, 'asked again an idle time later', IDLE_MS * 4);
    expect(releasing(s.a!)).toBe(false);
    expect(logs).toContain('idle release of a: kept running: it was adopted, and no sminos command answered `release` for it');
    const own = await rows(['b'], { releaseAsk: async () => NONE_FOUND });
    own.table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => releasing(own.s.b!), 'a launch of this host\'s released as before, with no command found', IDLE_MS * 4);
  });

  it('proves an adopted engine\'s home once for each engine session: a new one (a /clear) needs a bridge record of its own', async () => {
    const { proofs, adoptedHome, bridgeRecord, ofPid } = adoptedScene();
    const asked: ReleaseTarget[] = [];
    const { table, s, logs } = await rows(['a'], { adopted: true, adoptedHome, releaseAsk: async (target) => (asked.push(target), KEPT) });
    bridgeRecord(engineIdOf(s.a!), ofPid(s.a!.session.pid!));
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => asked.length === 2, 'asked at two idle dues', IDLE_MS * 4);
    expect(proofs).toHaveLength(1);
    const first = engineIdOf(s.a!);
    const cleared = `${PINNED.slice(0, -1)}9`;
    s.a!.transport.push({ type: 'system', subtype: 'init', cwd: '/w', session_id: cleared, tools: [], mcp_servers: [], model: 'm', permissionMode: 'auto', slash_commands: [], claude_code_version: '2.1.283', output_style: 'default', uuid: 'i-clear' });
    s.a!.transport.push({ type: 'result', subtype: 'success', session_id: cleared, is_error: false, duration_ms: 1, num_turns: 0, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed' });
    await until(() => engineIdOf(s.a!) === cleared, 'the new engine session');
    await until(() => keptLines(logs).some((line) => line.endsWith(`no sminos bridge record at ${join(root, 'sminos', 'bridge', `${cleared}.parent`)}`)), 'the new one kept', IDLE_MS * 4);
    expect(proofs.map((p) => p.engineSessionId)).toEqual([first, cleared]);
    expect(asked.every((t) => t.engineSessionId === first), 'the new engine session is not asked').toBe(true);
    expect(releasing(s.a!)).toBe(false);
  });

  it('the budget still marks an adopted engine whose home is not proven, with the best-known home, and stops it', async () => {
    const { adoptedHome } = adoptedScene();
    const asked: ReleaseTarget[] = [];
    const { table, s, logs } = await rows(['a'], { adopted: true, adoptedHome, releaseAsk: async (target) => (asked.push(target), MARKED) });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => keptLines(logs).length > 0, 'kept by the idle release');
    table.setIdleRelease({ idleMs: null, active: false });
    tree = [proc(ENGINE, 1, 'claude')];
    table.configure({ enabled: true, limitKiB: 1, statefulMcpServers: [] });
    await table.sampleMemory();
    await table.sampleMemory();
    await until(() => releasing(s.a!), 'the budget release');
    expect(asked).toEqual([expect.objectContaining({ appSessionId: 'a', home: null })]);
  });

  it('asks once per row: a budget pick while the idle ask is in flight shares it', async () => {
    const asked: ReleaseTarget[] = [];
    let answer!: (verdict: ReleaseVerdict) => void;
    const { table, s } = await rows(['a'], { releaseAsk: (target) => (asked.push(target), new Promise((resolve) => (answer = resolve))) });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => asked.length === 1, 'the idle ask');
    tree = [proc(ENGINE, 1, 'claude')];
    table.configure({ enabled: true, limitKiB: 1, statefulMcpServers: [] });
    await table.sampleMemory();
    await table.sampleMemory();
    expect(asked).toHaveLength(1);
    answer(MARKED);
    await until(() => releasing(s.a!), 'the release');
    expect(asked).toHaveLength(1);
  });

  it('an archive that meets a mark in flight ends it once it lands; one that meets no ask ends nothing here', async () => {
    const ended: ReleaseTarget[] = [];
    const answers = new Map<string, (verdict: ReleaseVerdict) => void>();
    const { table } = await rows(['a', 'b'], { releaseAsk: (target) => new Promise((resolve) => void answers.set(target.appSessionId, resolve)), releaseEnd: (target) => void ended.push(target) });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => answers.has('a'), 'the ask');
    table.retired('a' as AppSessionId);
    await sleep(10);
    expect(ended).toEqual([]);
    answers.get('a')!(MARKED);
    await until(() => ended.length > 0, 'the late end');
    expect(ended.map((t) => t.appSessionId)).toEqual(['a']);
    answers.get('b')?.(KEPT);
    table.retired('b' as AppSessionId); // its ask answered: nothing in flight
    await sleep(10);
    expect(ended.map((t) => t.appSessionId)).toEqual(['a']);
  });
});

// MAWS #974 (DL-57): the budget's stop marks the session with sminos first, and stops whatever the answer
describe('the budget release marks the session with sminos first', () => {
  it('a pick that shared an idle ask kept for a held message asks for the mark itself, and stops the session marked', async () => {
    const asked: ReleaseCause[] = [];
    let keep!: (verdict: ReleaseVerdict) => void;
    const { table, s, logs } = await rows(['a'], { releaseAsk: (_target, cause) => (asked.push(cause), cause === 'idle' ? new Promise((resolve) => (keep = resolve)) : Promise.resolve(MARKED)) });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => asked.length === 1, 'the idle ask');
    tree = [proc(ENGINE, 1, 'claude')];
    table.configure({ enabled: true, limitKiB: 1, statefulMcpServers: [] });
    await table.sampleMemory();
    await table.sampleMemory();
    expect(table.budgetState().releasing).toBe('a');
    keep({ stop: false, marked: false, answered: false, why: 'sminos still holds 1 message for it', awaiting: true });
    await until(() => releasing(s.a!), 'the budget release');
    expect(asked).toEqual(['idle', 'budget']);
    expect(logs.filter((line) => line.includes('not marked with sminos'))).toEqual([]);
  });

  it('nor asks again for a row archived meanwhile: no mark is made after its end, and the budget is free to pick another', async () => {
    const asked: ReleaseCause[] = [];
    let keep!: (verdict: ReleaseVerdict) => void;
    const { table, s } = await rows(['a'], { releaseAsk: (_target, cause) => (asked.push(cause), new Promise((resolve) => (keep = resolve))) });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await until(() => asked.length === 1, 'the idle ask');
    tree = [proc(ENGINE, 1, 'claude')];
    table.configure({ enabled: true, limitKiB: 1, statefulMcpServers: [] });
    await table.sampleMemory();
    await table.sampleMemory();
    expect(table.budgetState().releasing).toBe('a');
    table.retired('a' as AppSessionId); // session.stop('archive'): the ask in flight, then the stop
    void s.a!.session.stop('archive');
    keep({ stop: false, marked: false, answered: false, why: 'sminos still holds 1 message for it', awaiting: true });
    await until(() => table.budgetState().releasing === null, 'the pick given up');
    expect(s.a!.session.lifecycle, 'before its exit').toBe('exiting');
    expect(asked).toEqual(['idle']);
  });

  async function overBudget(verdict: ReleaseVerdict | (() => Promise<ReleaseVerdict>)) {
    const asked: ReleaseTarget[] = [];
    const scene = await rows(['a'], { releaseAsk: (target) => (asked.push(target), typeof verdict === 'function' ? verdict() : Promise.resolve(verdict)) });
    tree = [proc(ENGINE, 1, 'claude')];
    scene.table.configure({ enabled: true, limitKiB: 1, statefulMcpServers: [] });
    await scene.table.sampleMemory();
    await scene.table.sampleMemory();
    return { ...scene, asked };
  }

  it('asks `release` before the reap, then stops it', async () => {
    const { s, asked } = await overBudget(MARKED);
    await until(() => releasing(s.a!), 'the budget release');
    expect(asked).toEqual([expect.objectContaining({ appSessionId: 'a', engineSessionId: engineIdOf(s.a!) })]);
  });

  it('stops it whatever sminos answers, the failed mark logged: the bound is hard', async () => {
    const { s, logs } = await overBudget(KEPT);
    await until(() => releasing(s.a!), 'the budget release');
    expect(logs).toContain('budget release of a: not marked with sminos (sminos refused `release` (exit 1)); stopped anyway, the bound being hard');
  });

  // the L4 panel's scalpel-1#2: the budget's own call is read again once sminos answers (charter §4.4: the budget stops a
  // session only while memory calls for it)
  it.each([
    ['turned off', { enabled: false, limitKiB: 1 }],
    ['lifted', { enabled: true, limitKiB: 1024 * 1024 * 1024 }],
  ])('stops nothing when the budget was %s while sminos answered', async (_what, policy) => {
    let answer!: (verdict: ReleaseVerdict) => void;
    const { table, s, logs } = await overBudget(() => new Promise((resolve) => (answer = resolve)));
    expect(table.budgetState().releasing).toBe('a');
    table.configure({ ...policy, statefulMcpServers: [] });
    answer(MARKED);
    await sleep(50);
    expect(releasing(s.a!)).toBe(false);
    expect(s.a!.session.status().reap?.state).toBe('idle');
    expect(table.budgetState().releasing).toBeNull();
    expect(logs).toContain('budget release of a: not stopped: the budget no longer calls for it (off, lifted, or the total under it since sminos was asked)');
  });

  it('holds the row as the budget’s while sminos answers, so no other is picked', async () => {
    let answer!: (verdict: ReleaseVerdict) => void;
    const { table, s, asked } = await overBudget(() => new Promise((resolve) => (answer = resolve)));
    expect(table.budgetState().releasing).toBe('a');
    await table.sampleMemory();
    expect(asked).toHaveLength(1);
    expect(releasing(s.a!)).toBe(false);
    answer(MARKED);
    await until(() => releasing(s.a!), 'the budget release');
  });
});
