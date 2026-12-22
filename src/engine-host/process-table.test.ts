import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, RequestId } from '@shared/graph/ids'; // C12: RequestId
import type { EngineSessionStatus } from '@shared/engine/status';
import { handshakeResponder, scriptedSession } from './conformance/session-harness';
import { HANDING_OVER, parsePsTree, ProcessTable } from './process-table';
import { stopHeldHost, type HeldStopOutcome } from './holder/stop-held'; // P5 O16 wave 1 verification; re-verification: stopHeldHost
import type { RosterEntry } from './holder/roster'; // P5 O16 wave 1 re-verification
import { endableClientRef } from '@shared/ipc/client'; // P5 O2 M2
import { evaluate, isIdleRow } from './budget'; // P5 O2 M2
import { SERVER_RELEASE_MS } from './supervision'; // P5 O2 M2
import { MemorySessionStateStore } from './store/memory-session-state-store'; // P5 O2 M2
import { FileSessionStateStore } from './store/file-session-state-store'; // P5 O2 branch review
import { mkdtemp, rm, writeFile } from 'node:fs/promises'; // P5 O2 branch review
import { tmpdir } from 'node:os'; // P5 O2 branch review
import type { CronRecord } from '@shared/engine/session-state-store'; // P5 O2 M2
import { EngineSession } from './session';
import { HandoverDrain } from './handover'; // P5 O16 M3b fix wave 1
import type { LiveRow } from './live-ledger'; // E10
// C12 start
import { readFileSync } from 'node:fs';
import { collectCounts } from '@shared/perf/load-probe'; // perf-under-load M10: M0's count of publications
import { join } from 'node:path';
import type { BudgetState } from '@shared/ipc/schema/engine';
// C12 end

const flush = () => new Promise((r) => setImmediate(r));
async function until(check: () => boolean, what: string, ms = 5_000): Promise<void> { // P5 O16 M3b fix wave 1
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe('keep-alive reasons', () => {
  it('a session reports background_tasks after background_tasks_changed with one task and drops it when the list empties (pass1/subagent seq 171, 363)', async () => {
    const s = scriptedSession();
    await s.session.start();
    s.transport.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'ad286defbc77bc090', task_type: 'local_agent', description: 'Read and report one.txt content' }], uuid: 'b-1', session_id: 's' });
    await flush();
    expect(s.session.status().keepAlive).toEqual(['background_tasks']);
    expect(s.session.status().backgroundTasks).toEqual([{ taskId: 'ad286defbc77bc090', taskType: 'local_agent', description: 'Read and report one.txt content', ambient: false }]);
    s.transport.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [], uuid: 'b-2', session_id: 's' });
    await flush();
    expect(s.session.status().keepAlive).toEqual([]);
  });

  it('a held peer message keeps the process and leaves the table five minutes after heldAt even without a release', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date('2026-09-28T10:00:00.000Z'));
    const s = scriptedSession();
    await s.session.start();
    const statuses: EngineSessionStatus[] = [];
    s.session.on('status', (st) => statuses.push(st));
    s.transport.push({ type: 'system', subtype: 'peer_message_hold', state: 'held', message_uuid: 'm-1', lane: 'socket', from: 'uds:/tmp/a', from_name: 'agent A', cause: 'explicit-setting', uuid: 'p-1', session_id: 's' });
    s.transport.push({ type: 'system', subtype: 'peer_message_hold', state: 'held', message_uuid: 'm-2', lane: 'socket', from: 'uds:/tmp/b', uuid: 'p-2', session_id: 's' });
    s.transport.push({ type: 'system', subtype: 'peer_message_hold', state: 'released', message_uuid: 'm-2', lane: 'socket', from: 'uds:/tmp/b', uuid: 'p-3', session_id: 's' });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.session.status().heldPeerMessages).toEqual([{ messageUuid: 'm-1', from: 'uds:/tmp/a', fromName: 'agent A', lane: 'socket', heldAt: '2026-09-28T10:00:00.000Z', expiresAt: '2026-09-28T10:05:00.000Z' }]);
    expect(s.session.status().keepAlive).toEqual(['held_peer_message']);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(s.session.status().heldPeerMessages).toEqual([]);
    expect(statuses.at(-1)!.keepAlive).toEqual([]);
  });

  it('the exited status carries no held peer message: a dead process cannot release one (M5 review)', async () => {
    const s = scriptedSession();
    await s.session.start();
    const statuses: EngineSessionStatus[] = [];
    s.session.on('status', (st) => statuses.push(st));
    s.transport.push({ type: 'system', subtype: 'peer_message_hold', state: 'held', message_uuid: 'm-1', lane: 'socket', from: 'uds:/tmp/a', uuid: 'p-1', session_id: 's' });
    await flush();
    expect(s.session.status().heldPeerMessages).toHaveLength(1);
    s.transport.exit(1);
    await s.session.exited;
    expect(statuses.at(-1)).toMatchObject({ process: 'exited', heldPeerMessages: [], keepAlive: [] });
    expect(statuses.filter((st) => st.process === 'exited').every((st) => st.heldPeerMessages.length === 0)).toBe(true);
  });

  it('grants and connected MCP servers no longer keep a process (§4.4 as amended, C12)', async () => {
    const s = scriptedSession({ session: { grants: { allow: ['Bash(ls)'] } } });
    await s.session.start();
    s.transport.push({ type: 'system', subtype: 'init', cwd: '/w', session_id: 's', tools: [], mcp_servers: [{ name: 'gh', status: 'connected', source: 'user' }], model: 'm', permissionMode: 'auto', slash_commands: [], claude_code_version: '2.1.283', output_style: 'default', uuid: 'i-1' });
    await flush();
    expect(s.session.status().keepAlive).toEqual(['turn']); // the init opened an engine-initiated turn
  });
});

describe('memory sampling', () => {
  const PS = ['  100     1   1000', '  101   100    500', '  102   101    200', '  200     1   9999', '  300     1     64', '  301   300     36', ''].join('\n');

  it('parses the tree: own and tree RSS for a root pid', () => {
    const tree = parsePsTree(PS);
    expect(tree.sample(100)).toEqual({ rssKiB: 1000, treeRssKiB: 1700 });
    expect(tree.sample(300)).toEqual({ rssKiB: 64, treeRssKiB: 100 });
    expect(tree.sample(999)).toBeNull();
    // perf-under-load M10: the same census gives each root's tree, root included, which the detail read asks for
    expect(tree.pids(100)!.sort((x, y) => x - y)).toEqual([100, 101, 102]);
    expect(tree.pids(200)).toEqual([200]); // a root alone
    expect(tree.pids(999)).toBeNull();
  });

  it('one ps per interval for every live process; each status carries its sample and the peak rides the exit row', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-09-28T10:00:00.000Z'));
    let calls = 0;
    const table = new ProcessTable({ ps: async () => (calls += 1, PS) });
    const a = scriptedSession({ spec: { appSessionId: 'app-a' as AppSessionId }, transport: { pid: 100 } });
    const b = scriptedSession({ spec: { appSessionId: 'app-b' as AppSessionId }, transport: { pid: 300 } });
    table.reserve('app-a' as AppSessionId, () => a.session);
    table.reserve('app-b' as AppSessionId, () => b.session);
    await Promise.all([a.session.start(), b.session.start()]);
    table.startSampling();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toBe(1);
    expect(a.session.status().memory).toEqual({ rssKiB: 1000, treeRssKiB: 1700, sampledAt: '2026-09-28T10:00:10.000Z' });
    expect(b.session.status().memory).toMatchObject({ rssKiB: 64, treeRssKiB: 100 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toBe(2);
    table.stopSampling();
    a.transport.exit(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(a.journal.rows.at(-1)!.frame).toMatchObject({ event: 'exit', peakTreeRssKiB: 1700 });
  });
});

// perf-under-load M10 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §5; Acceptance 3): a memory
// sample publishes a status only when the tree moved by 2% or more since the last published value
describe('the idle heartbeats (perf-under-load M10)', () => {
  const tree = (kib: number | null) => (kib === null ? '' : `  100     1   ${kib}\n`); // null: the pid gone from the listing
  const idleFrame = { type: 'system', subtype: 'session_state_changed', state: 'idle', uuid: 'idle-a', session_id: 's' };

  async function sampled(opts: { limitKiB?: number } = {}) {
    let kib: number | null = 1000;
    const table = new ProcessTable({ ps: async () => tree(kib) });
    const a = scriptedSession({ spec: { appSessionId: 'app-a' as AppSessionId }, transport: { pid: 100 }, responder: handshakeResponder({ end_session: () => null }) });
    table.reserve('app-a' as AppSessionId, () => a.session);
    await a.session.start();
    a.transport.push(idleFrame);
    await flush();
    if (opts.limitKiB !== undefined) table.configure({ enabled: true, limitKiB: opts.limitKiB, statefulMcpServers: [] });
    await table.sampleMemory(); // the first sample is always news
    await table.sampleMemory(); // and the second makes the row quiet, a change of the budget's candidates
    const statuses: EngineSessionStatus[] = [];
    table.onChange((status) => statuses.push(status));
    const budgets: BudgetState[] = [];
    table.onBudget((state) => budgets.push(state));
    const sample = async (next: number | null) => {
      kib = next;
      await table.sampleMemory();
    };
    return { table, a, statuses, budgets, sample };
  }

  let stopCounting: (() => unknown) | null = null;
  afterEach(() => {
    stopCounting?.();
    stopCounting = null;
  });

  it('sixty samples that each move the tree by under 2% of the last published value publish no status, and one at 2% does', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-02T10:00:00.000Z'));
    const { a, statuses, budgets, sample } = await sampled();
    const published = a.session.status().memory;
    expect(published).toEqual({ rssKiB: 1000, treeRssKiB: 1000, sampledAt: '2026-12-02T10:00:00.000Z' });
    const collect = collectCounts();
    stopCounting = collect;
    for (let i = 0; i < 60; i += 1) {
      vi.setSystemTime(new Date(Date.parse('2026-12-02T10:00:00.000Z') + (i + 1) * 10_000));
      await sample(i % 2 === 0 ? 1019 : 981); // within 2% of 1000 either way; the sample's time moves every time
    }
    expect(statuses).toEqual([]);
    expect(budgets).toEqual([]); // the budget's total follows the same rule
    expect(collect()['status.out#app-a']).toBeUndefined(); // the probe's count of publications (M0)
    expect(a.session.status().memory).toEqual(published); // Session info's figure and its time stand
    vi.setSystemTime(new Date('2026-12-02T10:11:00.000Z'));
    await sample(1020);
    expect(statuses).toHaveLength(1);
    expect(statuses[0]!.memory).toEqual({ rssKiB: 1020, treeRssKiB: 1020, sampledAt: '2026-12-02T10:11:00.000Z' });
    expect(budgets.map((state) => state.totalKiB)).toEqual([1020]);
    await sample(1001); // under 2% below 1020, the new published value
    expect(statuses).toHaveLength(1);
    await sample(999); // 2% below 1020 is 999.6: this moved by more
    expect(statuses).toHaveLength(2);
  });

  it('compares with the last published value, not the last sample: a slow drift is published once it adds up to 2%', async () => {
    const { statuses, sample } = await sampled();
    for (const kib of [1004, 1008, 1012, 1016]) await sample(kib);
    expect(statuses).toEqual([]);
    await sample(1020);
    expect(statuses.map((status) => status.memory.treeRssKiB)).toEqual([1020]);
  });

  it('a status change of any other field publishes at once, with the published memory', async () => {
    const { a, statuses, sample } = await sampled();
    await sample(1010);
    a.transport.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 't1', task_type: 'local_bash', description: 'sleep 900' }], uuid: 'bg', session_id: 's' });
    await flush();
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toMatchObject({ keepAlive: ['background_tasks'], memory: { treeRssKiB: 1000 } });
  });

  it('a tree that stops reading (null) or starts reading again is published', async () => {
    const { statuses, sample } = await sampled();
    await sample(null);
    expect(statuses.map((status) => status.memory.treeRssKiB)).toEqual([null]);
    await sample(null);
    expect(statuses).toHaveLength(1);
    await sample(1000);
    expect(statuses.map((status) => status.memory.treeRssKiB)).toEqual([null, 1000]);
  });

  it('the budget still reads every sample: a total under 2% above the published one that crosses the limit is over, and releases', async () => {
    const { a, budgets, sample } = await sampled({ limitKiB: 1010 });
    expect(a.session.status().memory.treeRssKiB).toBe(1000);
    await sample(1015); // under 2% from the published 1000, but over the limit
    expect(a.session.status().memory.treeRssKiB).toBe(1000); // no status for it
    expect(budgets.at(-1)).toMatchObject({ over: true });
    expect(a.session.lifecycle).toBe('exiting'); // quiet since the previous sample: the budget released it
  });

  it('when the verdict crosses, the fresh total goes with it: over, over with no candidate, and back under, each within 2%', async () => {
    const { a, budgets, sample } = await sampled({ limitKiB: 1010 });
    a.transport.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 't1', task_type: 'local_bash', description: 'sleep 900' }], uuid: 'bg', session_id: 's' });
    await flush();
    budgets.length = 0; // the task's own change of the verdict's blocked list
    await sample(1015); // under 2% from the published 1000, over the limit
    expect(budgets.map((b) => [b.over, b.overWithoutCandidate, b.totalKiB])).toEqual([[true, false, 1015]]);
    await sample(1018); // the second over sample with no candidate raises the flag
    expect(budgets.map((b) => [b.over, b.overWithoutCandidate, b.totalKiB])).toEqual([[true, false, 1015], [true, true, 1018]]);
    await sample(1019); // nothing crossed, under 2%
    expect(budgets).toHaveLength(2);
    await sample(1005); // back under the limit
    expect(budgets.at(-1)).toMatchObject({ over: false, overWithoutCandidate: false, totalKiB: 1005 });
    expect(budgets).toHaveLength(3);
  });

  it('a limit that puts the total kept on the other side of it from the verdict publishes the fresh total: never 1,000 of 1,005 while over', async () => {
    const { a, table, budgets, sample } = await sampled();
    a.transport.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 't1', task_type: 'local_bash', description: 'sleep 900' }], uuid: 'bg', session_id: 's' });
    await flush();
    table.configure({ enabled: true, limitKiB: 990, statefulMcpServers: [] });
    expect(budgets.at(-1)).toMatchObject({ over: true, limitKiB: 990, totalKiB: 1000 });
    await sample(1000);
    await sample(1000); // the second over sample with no candidate: the flag is up
    expect(budgets.at(-1)).toMatchObject({ over: true, overWithoutCandidate: true, totalKiB: 1000 });
    await sample(1010); // under 2%, the verdict unchanged: nothing published
    expect(table.budgetState()).toMatchObject({ over: true, totalKiB: 1000 });
    table.configure({ enabled: true, limitKiB: 1005, statefulMcpServers: [] }); // still over at 1010, but not at the kept 1000
    expect(budgets.at(-1)).toMatchObject({ over: true, overWithoutCandidate: true, limitKiB: 1005, totalKiB: 1010 });
  });
});

// perf-under-load M10 (Design §5): the census (pid, ppid, rss of every process) is the sample; the detail read of the
// live engines' trees feeds the descendant veto alone
describe('the sample’s census and detail read (perf-under-load M10)', () => {
  type Proc = [pid: number, ppid: number, rssKiB: number, command: string];
  const census = (world: Proc[]) => world.map(([pid, ppid, kib]) => `  ${pid}  ${ppid}  ${kib}`).join('\n') + '\n';
  // the detail read's own RSS column is junk on purpose: the sample must never read it
  const detail = (world: Proc[], pids: readonly number[]) => world.filter(([pid]) => pids.includes(pid)).map(([pid, ppid, , command]) => `  ${pid}  ${ppid}      1 S    Wed Dec  2 10:00:00 2026     ${command}`).join('\n') + '\n';
  const idleFrame = (id: string) => ({ type: 'system', subtype: 'session_state_changed', state: 'idle', uuid: `idle-${id}`, session_id: 's' });

  async function world(procs: Proc[], ids: [string, number][], psDetail?: (pids: readonly number[]) => Promise<string>) {
    const state = { procs, details: [] as number[][] };
    const table = new ProcessTable({
      ps: async () => census(state.procs),
      psDetail: psDetail ?? (async (pids) => (state.details.push([...pids].sort((x, y) => x - y)), detail(state.procs, pids))),
    });
    const s: Record<string, ReturnType<typeof scriptedSession>> = {};
    for (const [id, pid] of ids) {
      // the veto asks mcp_status about a child it cannot name: no server, so the child is work
      s[id] = scriptedSession({ spec: { appSessionId: id as AppSessionId }, transport: { pid }, responder: handshakeResponder({ end_session: () => null, mcp_status: () => ({ response: { mcpServers: [] } }) }) });
      table.reserve(id as AppSessionId, () => s[id]!.session);
    }
    await Promise.all(Object.values(s).map((x) => x.session.start()));
    for (const [id] of ids) s[id]!.transport.push(idleFrame(id));
    await flush();
    const budgets: BudgetState[] = [];
    table.onBudget((b) => budgets.push(b));
    return { table, s, state, budgets };
  }

  it('through both reads on the census’s RSS: under, over, over with no candidate, then a release once the work under the engine is gone', async () => {
    const { table, s, state, budgets } = await world([[100, 1, 600, 'claude'], [101, 100, 300, 'sleep 900'], [900, 1, 5000, 'other']], [['a', 100]]);
    table.configure({ enabled: true, limitKiB: 1000, statefulMcpServers: [] });
    budgets.length = 0; // the policy's own event
    await table.sampleMemory();
    await flush(); // the veto's mcp_status ask answered
    expect(s.a!.session.status().memory).toMatchObject({ rssKiB: 600, treeRssKiB: 900 }); // the census's, never the detail's 1s
    expect(s.a!.session.status().work).toMatchObject({ descendants: 1, unknown: null }); // the sleep is work
    expect(s.a!.session.status().keepAlive).toEqual(['background_tasks']);
    expect(table.budgetState()).toMatchObject({ totalKiB: 900, over: false });
    state.procs[0]![2] = 800;
    await table.sampleMemory();
    expect(table.budgetState()).toMatchObject({ totalKiB: 1100, over: true, overWithoutCandidate: false, candidates: 0 });
    await table.sampleMemory();
    expect(table.budgetState()).toMatchObject({ totalKiB: 1100, over: true, overWithoutCandidate: true });
    expect(state.details).toEqual([[100, 101], [100, 101], [100, 101]]); // the trees alone, never pid 900
    state.procs = [[100, 1, 1200, 'claude'], [900, 1, 5000, 'other']]; // the sleep ended
    await table.sampleMemory();
    expect(state.details).toHaveLength(3); // nothing under the engine: no detail read
    expect(s.a!.session.status().work).toMatchObject({ descendants: 0, unknown: null });
    expect(s.a!.session.lifecycle).toBe('exiting');
    expect(table.budgetState()).toMatchObject({ releasing: 'a', lastRelease: { appSessionId: 'a', totalKiB: 1200 } });
    // one event per sample; the release's sample has two: the reap's lastRelease on the snapshot as it stood (its own
    // total in lastRelease alone), then the verdict with the row releasing and the fresh total
    expect(budgets.map((b) => [b.over, b.overWithoutCandidate, b.releasing, b.totalKiB, b.lastRelease?.totalKiB ?? null])).toEqual([[false, false, null, 900, null], [true, false, null, 1100, null], [true, true, null, 1100, null], [true, true, null, 1100, 1200], [true, false, 'a', 1200, 1200]]);
  });

  it('an immediate crossing with a release: the reap’s event keeps the snapshot it had, its own total only in lastRelease; the verdict brings the fresh total', async () => {
    const { table, s, state, budgets } = await world([[100, 1, 900, 'claude']], [['a', 100]]);
    table.configure({ enabled: true, limitKiB: 1000, statefulMcpServers: [] });
    await table.sampleMemory();
    await table.sampleMemory(); // quiet: a candidate, under the limit
    budgets.length = 0;
    state.procs[0]![2] = 1100; // over the limit: the verdict crosses and releases at once
    await table.sampleMemory();
    expect(s.a!.session.lifecycle).toBe('exiting');
    expect(budgets.map((b) => ({ over: b.over, totalKiB: b.totalKiB, releasing: b.releasing, released: b.lastRelease?.totalKiB ?? null }))).toEqual([
      { over: false, totalKiB: 900, releasing: null, released: 1100 }, // the reap's: the snapshot as it stood, with the release
      { over: true, totalKiB: 1100, releasing: 'a', released: 1100 }, // the verdict's, with its own total
    ]);
  });

  it('with no process under any live engine the detail read is skipped, and the census shows no work', async () => {
    const { table, s, state } = await world([[100, 1, 600, 'claude'], [200, 1, 400, 'claude']], [['a', 100], ['b', 200]]);
    for (let i = 0; i < 3; i += 1) await table.sampleMemory();
    expect(state.details).toEqual([]);
    expect([s.a, s.b].map((x) => x!.session.status().work?.descendants)).toEqual([0, 0]);
    expect(s.b!.session.status().memory.treeRssKiB).toBe(400);
  });

  it('records the census’s RSS before it waits for the detail read: an engine that exits meanwhile keeps it as its exit row’s peak (board 951 panel)', async () => {
    let answer!: (text: string) => void;
    const { table, s } = await world([[100, 1, 600, 'claude'], [101, 100, 300, 'sleep 900']], [['a', 100]], () => new Promise<string>((resolve) => (answer = resolve)));
    const sampling = table.sampleMemory();
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
    expect(s.a!.session.memorySample()).toMatchObject({ rssKiB: 600, treeRssKiB: 900 }); // recorded while the detail read is out
    s.a!.transport.exit(0);
    await s.a!.session.exited;
    answer('');
    await sampling;
    expect(s.a!.journal.rows.at(-1)!.frame).toMatchObject({ event: 'exit', peakTreeRssKiB: 900 });
  });

  it('a failed detail read keeps the sample: RSS recorded and the budget evaluated; a row with processes under it reads unreadable work, a root alone none', async () => {
    const { table, s } = await world([[100, 1, 600, 'claude'], [101, 100, 300, 'sleep 900'], [200, 1, 400, 'claude']], [['a', 100], ['b', 200]], async () => {
      throw new Error('ps failed');
    });
    await table.sampleMemory();
    expect(s.a!.session.status().memory.treeRssKiB).toBe(900);
    expect(s.a!.session.status().work).toMatchObject({ descendants: null, unknown: 'descendants_unreadable' });
    expect(s.a!.session.status().keepAlive).toEqual(['background_tasks']);
    expect(s.b!.session.status().work).toMatchObject({ descendants: 0, unknown: null });
    expect(table.budgetState()).toMatchObject({ totalKiB: 1300 });
    expect(table.budgetState().sampledAt).not.toBeNull();
  });
});

describe('process table: change notification, shutdown and reservations', () => {
  it('forwards every session\'s status changes to its listeners', async () => {
    const table = new ProcessTable({ ps: async () => '' });
    const seen: string[] = [];
    table.onChange((s) => seen.push(`${s.appSessionId}:${s.process}`));
    const s = scriptedSession();
    table.reserve(s.session.status().appSessionId, () => s.session);
    await s.session.start();
    expect(seen).toContain('app-s:ready');
  });

  it('engine.shutdown { graceMs: 5000 } waits 3 s, not 5, before SIGTERM; counts exits before SIGKILL as stopped and the SIGKILLs as forced', async () => {
    vi.useFakeTimers();
    const table = new ProcessTable({ ps: async () => '' });
    const polite = scriptedSession({ spec: { appSessionId: 'app-polite' as AppSessionId }, responder: handshakeResponder({ end_session: () => null }) });
    const stubborn = scriptedSession({ spec: { appSessionId: 'app-stubborn' as AppSessionId } });
    for (const s of [polite, stubborn]) table.reserve(s.session.status().appSessionId, () => s.session);
    await vi.advanceTimersByTimeAsync(0);
    const shutdown = table.shutdown({ graceMs: 5_000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(polite.transport.requestsOf('end_session')).toHaveLength(1);
    polite.transport.exit(0); // exits on end_session
    await vi.advanceTimersByTimeAsync(2_999);
    expect(stubborn.transport.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(stubborn.transport.calls).toEqual(['endInput', 'kill:SIGTERM']);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(stubborn.transport.calls).toEqual(['endInput', 'kill:SIGTERM', 'kill:SIGKILL']);
    stubborn.transport.exit(null, 'SIGKILL');
    expect(await shutdown).toEqual({ stopped: 1, forced: 1 });
    expect(polite.session.status().exit).toMatchObject({ reason: 'quit' });
    expect(stubborn.session.status().exit).toMatchObject({ reason: 'quit', signal: 'SIGKILL' });
    expect(await table.shutdown({ graceMs: 5_000 })).toEqual({ stopped: 0, forced: 0 }); // idempotent
  });

  it('closes admission before awaiting shutdown stops, including after shutdown returns', async () => {
    const table = new ProcessTable({ ps: async () => '' });
    const first = scriptedSession();
    table.reserve('app-s' as AppSessionId, () => first.session);
    await first.session.start();
    const shutdown = table.shutdown({ graceMs: 5_000 });
    const create = vi.fn(() => scriptedSession().session);
    try {
      expect(() => table.reserve('late' as AppSessionId, create)).toThrow(/shutting down/);
      expect(create).not.toHaveBeenCalled();
    } finally {
      first.transport.exit(0);
      await shutdown;
    }
    expect(await shutdown).toEqual({ stopped: 1, forced: 0 });
    expect(table.list().every((row) => row.lifecycle === 'exited')).toBe(true);
    expect(() => table.reserve('after' as AppSessionId, create)).toThrow(/shutting down/);
  });

  // P5 O16 M3b (D9): the handover's one synchronous step and the detached exit order's shutdown
  it('freezes every live hosted row at the handover, refuses every launch after it, and the detach shutdown leaves hosted rows running', async () => {
    const table = new ProcessTable({ ps: async () => '' });
    const hosted = scriptedSession({ spec: { appSessionId: 'app-hosted' as AppSessionId }, transport: { holder: { pid: 4100, holderId: 'L1', fence: 1 } } });
    const direct = scriptedSession({ spec: { appSessionId: 'app-direct' as AppSessionId }, responder: handshakeResponder({ end_session: () => null }) });
    for (const s of [hosted, direct]) table.reserve(s.session.status().appSessionId, () => s.session);
    await hosted.session.start();
    await direct.session.start();
    expect(table.freezeForHandover()).toEqual([hosted.session]); // the direct row is the exit order's ladder's
    const create = vi.fn(() => scriptedSession().session);
    expect(() => table.reserve('late' as AppSessionId, create)).toThrow(HANDING_OVER);
    expect(() => table.reserve('adopted' as AppSessionId, create, { adoption: true })).toThrow(HANDING_OVER);
    expect(create).not.toHaveBeenCalled();
    const shutdown = table.shutdown({ graceMs: 5_000, mode: 'detach' });
    await flush();
    direct.transport.exit(0); // exits on end_session
    expect(await shutdown).toEqual({ stopped: 1, forced: 0 });
    expect(hosted.transport.calls).toEqual(['detach:ack']);
    expect(hosted.session.lifecycle).toBe('ready');
    expect(direct.session.lifecycle).toBe('exited');
  });

  // P5 O16 M3b fix wave 1 (Interfaces §D: a stop-all and a quit stay deliberate): a stop after the freeze takes the row
  // back from the handover and runs the real ladder; nothing is left to a successor
  it('a stop-all after the freeze stops every frozen row through the ladder: the engine exits, nothing detached', async () => {
    const table = new ProcessTable({ ps: async () => '' });
    const hosted = scriptedSession({ spec: { appSessionId: 'app-hosted' as AppSessionId }, transport: { holder: { pid: 4100, holderId: 'L1', fence: 1 } }, responder: handshakeResponder({ end_session: () => null }) });
    table.reserve('app-hosted' as AppSessionId, () => hosted.session);
    await hosted.session.start();
    const drain = new HandoverDrain(table.freezeForHandover(), { log: () => {}, settled: () => {} });
    const shutdown = table.shutdown({ graceMs: 5_000, mode: 'stop' });
    await until(() => hosted.transport.requestsOf('end_session').length === 1, 'the ladder’s end_session');
    hosted.transport.exit(0);
    expect(await shutdown).toEqual({ stopped: 1, forced: 0 });
    expect(hosted.session.lifecycle).toBe('exited');
    expect(hosted.session.status().exit).toMatchObject({ reason: 'quit' });
    expect(hosted.transport.calls).not.toContain('detach:ack');
    expect(hosted.journal.rows.some((row) => (row.frame as { event?: string }).event === 'host_detach')).toBe(false);
    expect(drain.settled).toBe(true); // the row left the drain; nothing waits for a successor
  });

  it('a user’s stop of a frozen row during the drain stops it through the ladder and takes it out of the handover; the rest still detach', async () => {
    const table = new ProcessTable({ ps: async () => '' });
    const rows = ['app-a', 'app-b'].map((id, i) => scriptedSession({ spec: { appSessionId: id as AppSessionId }, transport: { holder: { pid: 4100 + i, holderId: `L${i}`, fence: 1 } }, responder: handshakeResponder({ end_session: () => null }) }));
    for (const row of rows) table.reserve(row.session.status().appSessionId, () => row.session);
    for (const row of rows) await row.session.start();
    const [a, b] = rows as [typeof rows[0], typeof rows[0]];
    let settled = false;
    new HandoverDrain(table.freezeForHandover(), { log: () => {}, settled: () => void (settled = true) });
    const stopped = a.session.stop('stop');
    await until(() => a.transport.requestsOf('end_session').length === 1, 'the ladder’s end_session');
    a.transport.exit(0);
    await stopped;
    expect(a.session.status().exit).toMatchObject({ reason: 'stop' });
    await until(() => settled, 'the drain');
    await until(() => b.transport.calls.includes('detach:ack'), 'the other row’s detach');
    expect(a.transport.calls).not.toContain('detach:ack');
    expect(b.session.lifecycle).toBe('ready');
  });

  // P5 O16 M3 (D10): a row held for an adoption from before the first client is answered: live, holding the host as a
  // launch does, refusing a launch of its id; the adoption's own reservation takes it, a failed one releases it
  it('holds a row for an adoption: a launch of its id is refused, only the adoption reserves it, and its end releases the hold', async () => {
    const table = new ProcessTable({ ps: async () => '' });
    let rowsChanged = 0;
    table.onRowsChanged(() => void (rowsChanged += 1));
    table.holdForAdoption(['app-s' as AppSessionId, 'app-t' as AppSessionId]);
    expect([table.adoptingCount, table.launching(), table.isAdopting('app-s' as AppSessionId), rowsChanged]).toEqual([2, true, true, 1]);
    const create = vi.fn(() => scriptedSession().session);
    expect(table.reserve('app-s' as AppSessionId, create)).toEqual({ status: 'refused', reason: 'already_live', message: 'process is being adopted' });
    expect(create).not.toHaveBeenCalled();
    const s = scriptedSession();
    expect(table.reserve('app-s' as AppSessionId, () => s.session, { adoption: true })).toMatchObject({ status: 'launching' });
    expect(table.adoptingCount).toBe(1);
    table.adoptionEnded('app-s' as AppSessionId); // reserved already: nothing to release
    table.adoptionEnded('app-t' as AppSessionId); // failed: released
    expect([table.adoptingCount, table.launching()]).toEqual([0, false]);
    s.transport.exit(0);
    await s.session.exited;
  });

  // P5 O16 panel fix wave 1 (scalpel-1#1): a stop-all during the start's adoptions, before they reserve their rows. The
  // stop-all closes reservation, so a held session never becomes a row the ladder could stop: its engine is stopped
  // through the hold's own stop (one given up included: a failed adoption leaves its engine running) and counted with the
  // rows'. An exit that detaches leaves the holds for the successor; a stop-all asked again awaits the same stops.
  it('a stop-all stops the sessions held for adoption and counts them; a detaching exit leaves them', async () => {
    const S = 'app-s' as AppSessionId;
    const T = 'app-t' as AppSessionId;
    const asked: AppSessionId[] = [];
    const detaching = new ProcessTable({ ps: async () => '' });
    detaching.holdForAdoption([S], async (id) => {
      asked.push(id);
      return 'stopped';
    });
    expect(await detaching.shutdown({ graceMs: 0, mode: 'detach' })).toEqual({ stopped: 0, forced: 0 });
    expect(asked).toEqual([]);

    let finish!: () => void;
    const finishing = new Promise<void>((resolve) => (finish = resolve));
    const table = new ProcessTable({ ps: async () => '' });
    table.holdForAdoption([S, T], async (id) => {
      asked.push(id);
      await finishing;
      return id === S ? 'stopped' : 'forced';
    });
    table.adoptionFailed(T); // given up, its hold kept until every adoption has ended
    const row = scriptedSession({ spec: { appSessionId: 'app-row' as AppSessionId }, responder: handshakeResponder({ end_session: () => null }) });
    table.reserve('app-row' as AppSessionId, () => row.session);
    await row.session.start();
    const first = table.shutdown({ graceMs: 0 });
    expect(() => table.reserve(S, () => scriptedSession().session, { adoption: true })).toThrow(/shutting down/); // no row can come
    const again = table.shutdown({ graceMs: 0 });
    await until(() => row.transport.requestsOf('end_session').length > 0, 'the row’s ladder');
    row.transport.exit(0);
    finish();
    expect(await first).toEqual({ stopped: 2, forced: 1 });
    expect(await again).toEqual({ stopped: 2, forced: 1 }); // each stop under way awaited, as a row's ladder is, never asked twice
    expect(asked).toEqual([S, T]);
    expect(await table.shutdown({ graceMs: 0 })).toEqual({ stopped: 0, forced: 0 }); // idempotent once they ended
  });

  // P5 O16 panel fix wave 1 follow-up (the architect's ruling): an unattached session host, one the start left running
  // with its engine and no row (a failed adoption, D59(6); a losing host, D59(10)). Not live for supervision; a stop-all
  // stops it and counts it; a reservation under its id is refused until it is stopped; a gone one is dropped on consult.
  describe('an unattached session host', () => {
    const U = 'app-u' as AppSessionId;
    const KEY = { pid: 4242, procStart: 'then' };
    const tableWith = (alive: { now: boolean }) => new ProcessTable({ ps: async () => '', log: () => {}, isAlive: (pid) => pid === KEY.pid && alive.now, procStartOf: () => 'then' });

    it('is no row, no hold and no launch: nothing holds the host for it', () => {
      const table = tableWith({ now: true });
      table.unattach(U, { holderId: 'L1', host: KEY, child: () => null, stop: async () => 'stopped' });
      expect([table.list().length, table.adoptingCount, table.launching(), table.isAdopting(U), table.unattachedHosts(U).map((h) => h.holderId)]).toEqual([0, 0, false, false, ['L1']]);
    });

    it('a stop-all stops it and counts it; a detaching exit leaves it', async () => {
      const alive = { now: true };
      const asked: string[] = [];
      const stop = async () => {
        asked.push('L1');
        alive.now = false;
        return 'forced' as const;
      };
      const detaching = tableWith(alive);
      detaching.unattach(U, { holderId: 'L1', host: KEY, child: () => null, stop });
      expect(await detaching.shutdown({ graceMs: 0, mode: 'detach' })).toEqual({ stopped: 0, forced: 0 });
      expect(asked).toEqual([]);
      const table = tableWith(alive);
      table.unattach(U, { holderId: 'L1', host: KEY, child: () => null, stop });
      expect(await table.shutdown({ graceMs: 0 })).toEqual({ stopped: 0, forced: 1 });
      expect(asked).toEqual(['L1']);
      expect(await table.shutdown({ graceMs: 0 })).toEqual({ stopped: 0, forced: 0 }); // stopped, and gone: not asked again
    });

    it('a reservation under its id is refused until it is stopped, each stopped once, then admitted', async () => {
      const alive = { now: true };
      let stops = 0;
      let finish!: () => void;
      const finishing = new Promise<void>((resolve) => (finish = resolve));
      const table = tableWith(alive);
      table.unattach(U, { holderId: 'L1', host: KEY, child: () => null, stop: async () => {
        stops += 1;
        await finishing;
        alive.now = false;
        return 'stopped';
      } });
      expect(table.reserve(U, () => scriptedSession().session)).toMatchObject({ status: 'refused', reason: 'already_live' });
      const first = table.stopUnattached(U);
      const second = table.stopUnattached(U);
      finish();
      expect(await first).toEqual([{ holderId: 'L1', outcome: 'stopped' }]);
      expect(await second).toEqual([{ holderId: 'L1', outcome: 'stopped' }]);
      expect(stops).toBe(1);
      expect(table.unattachedHosts(U)).toEqual([]);
      const s = scriptedSession({ spec: { appSessionId: U } });
      expect(table.reserve(U, () => s.session)).toMatchObject({ status: 'launching' });
      s.transport.exit(0);
      await s.session.exited;
    });

    // wave 1 verification: a stop whose outcome is not known (a committed spawn the host still waits for, a process whose
    // start time cannot be read) is not done: the record and the reserve guard stay, the next consult asks again, and a
    // stop-all counts it in neither; a hold's unresolved stop is asked again the same way
    it('an unresolved stop keeps the record and the guard, is asked again, and a stop-all counts it in neither', async () => {
      const alive = { now: true };
      const answers: HeldStopOutcome[] = ['incomplete', 'unverified', 'stopped'];
      let stops = 0;
      const table = tableWith(alive);
      table.unattach(U, { holderId: 'L1', host: KEY, child: () => null, stop: async () => {
        const answer = answers[stops++]!;
        if (answer === 'stopped') alive.now = false;
        return answer;
      } });
      expect(await table.stopUnattached(U)).toEqual([{ holderId: 'L1', outcome: 'incomplete' }]);
      expect(table.unattachedHosts(U).map((h) => h.holderId)).toEqual(['L1']);
      expect(table.reserve(U, () => scriptedSession().session)).toMatchObject({ status: 'refused', reason: 'already_live' });
      expect(await table.shutdown({ graceMs: 0 })).toEqual({ stopped: 0, forced: 0 }); // 'unverified': in neither
      expect(table.unattachedHosts(U).map((h) => h.holderId)).toEqual(['L1']);
      expect(await table.stopUnattached(U)).toEqual([{ holderId: 'L1', outcome: 'stopped' }]);
      expect([stops, table.unattachedHosts(U)]).toEqual([3, []]);

      const held = new ProcessTable({ ps: async () => '', log: () => {} });
      const heldAnswers: HeldStopOutcome[] = ['incomplete', 'forced'];
      let heldStops = 0;
      held.holdForAdoption([U], async () => heldAnswers[heldStops++]!);
      expect(await held.shutdown({ graceMs: 0 })).toEqual({ stopped: 0, forced: 0 });
      expect(await held.shutdown({ graceMs: 0 })).toEqual({ stopped: 0, forced: 1 }); // asked again, now done
      expect(await held.shutdown({ graceMs: 0 })).toEqual({ stopped: 0, forced: 0 });
      expect(heldStops).toBe(2);
    });

    // wave 1 re-verification: a record is dropped only when every process it guards is verified gone, its host and its
    // engine (killed with ESRCH, or its start read and another's). A host gone past its grace with its engine alive and
    // unreadable stays, guards the launch, is asked again at each consult (no signal to the unverified pid), and goes once
    // its engine is verified gone.
    it('a host gone with its engine alive and unverifiable keeps the record until the engine is verified gone', async () => {
      const HOST = { pid: 4242, procStart: 'then' };
      const CHILD = { pid: 5151, procStart: 'child-start' };
      const world: Record<number, { alive: boolean; start: string | null }> = { [HOST.pid]: { alive: true, start: HOST.procStart }, [CHILD.pid]: { alive: true, start: CHILD.procStart } };
      const isAlive = (pid: number) => world[pid]?.alive ?? false;
      const procStartOf = (pid: number) => (world[pid]?.alive ? (world[pid]!.start ?? null) : null);
      const signals: string[] = [];
      const entry: RosterEntry = {
        protocol: 1, holderId: 'L1', pid: HOST.pid, procStart: HOST.procStart, startedAt: '2026-11-01T10:00:00.000Z', socket: '/x/h.sock', binary: '/x/maws-session-host',
        appSessionId: U, engineSessionId: 'eng', state: 'running', child: CHILD, fence: 1, exit: null,
      };
      const deps = { hostsDir: '/nonexistent/hosts', isAlive, procStartOf, signal: (pid: number, name: string) => void signals.push(`${name} ${pid}`), log: () => {}, graceMs: 300,
        sleep: async () => {
          world[HOST.pid]!.alive = false; // the host leaves after its grace
          world[CHILD.pid]!.start = null; // its engine outlives it, and `ps` no longer answers for it
        } };
      const table = new ProcessTable({ ps: async () => '', log: () => {}, isAlive, procStartOf });
      table.unattach(U, { holderId: 'L1', host: HOST, child: () => CHILD, stop: () => stopHeldHost(entry, deps) });
      expect(await table.stopUnattached(U)).toEqual([{ holderId: 'L1', outcome: 'unverified' }]);
      expect(table.unattachedHosts(U).map((h) => h.holderId)).toEqual(['L1']); // the host is gone; its engine is not
      expect(table.reserve(U, () => scriptedSession().session)).toMatchObject({ status: 'refused', reason: 'already_live' });
      expect(await table.stopUnattached(U)).toEqual([{ holderId: 'L1', outcome: 'unverified' }]); // asked again
      expect(signals).toEqual([`SIGTERM ${HOST.pid}`]); // the unverified pid never signalled
      world[CHILD.pid]!.start = 'another'; // its pid now another process's: verified gone
      expect(table.unattachedHosts(U)).toEqual([]);
      const s = scriptedSession({ spec: { appSessionId: U } });
      expect(table.reserve(U, () => s.session)).toMatchObject({ status: 'launching' });
      s.transport.exit(0);
      await s.session.exited;

      // a host that left on its own, its engine still running (known from the roster): kept, not dropped with its host
      const kept = new ProcessTable({ ps: async () => '', log: () => {}, isAlive, procStartOf });
      world[CHILD.pid] = { alive: true, start: CHILD.procStart };
      kept.unattach(U, { holderId: 'L2', host: HOST, child: () => CHILD, stop: async () => 'forced' });
      expect(kept.unattachedHosts(U).map((h) => h.holderId)).toEqual(['L2']);
      world[CHILD.pid]!.alive = false; // ESRCH
      expect(kept.unattachedHosts(U)).toEqual([]);
    });

    it('a gone one is dropped on consult and never stopped', async () => {
      const alive = { now: true };
      let stops = 0;
      const table = tableWith(alive);
      table.unattach(U, { holderId: 'L1', host: KEY, child: () => null, stop: async () => ((stops += 1), 'stopped' as const) });
      alive.now = false; // its host exited on its own
      expect(table.unattachedHosts(U)).toEqual([]);
      table.unattach(U, { holderId: 'L2', host: KEY, child: () => null, stop: async () => ((stops += 1), 'stopped' as const) });
      expect(await table.stopUnattached(U)).toEqual([]);
      expect(await table.shutdown({ graceMs: 0 })).toEqual({ stopped: 0, forced: 0 });
      expect(stops).toBe(0);
    });
  });

  // P5 O16 M4 ("Stream redelivery"): a read of a session held for adoption waits for its row, or for its adoption's end
  describe('a read of a session held for adoption (adoptionSettled)', () => {
    const S = 'app-s' as AppSessionId;
    const settledBy = async (wait: Promise<void> | null) => {
      let settled = false;
      void wait?.then(() => void (settled = true));
      for (let i = 0; i < 5; i++) await Promise.resolve(); // microtasks only: some cases fake the timers
      return settled;
    };

    it('has nothing to wait for when the session is not held', () => {
      const table = new ProcessTable({ ps: async () => '' });
      expect(table.adoptionSettled(S, 5_000)).toBeNull();
    });

    it('waits until the hold becomes the row', async () => {
      const table = new ProcessTable({ ps: async () => '' });
      table.holdForAdoption([S]);
      const wait = table.adoptionSettled(S, 5_000);
      expect(await settledBy(wait)).toBe(false);
      const s = scriptedSession();
      let rowAtWake: unknown = null;
      void wait!.then(() => void (rowAtWake = table.get(S)));
      table.reserve(S, () => s.session, { adoption: true });
      await settledBy(wait);
      expect(rowAtWake).toBe(s.session); // woken with the row there
      expect(table.adoptionSettled(S, 5_000)).toBeNull();
      s.transport.exit(0);
      await s.session.exited;
    });

    it('wakes the reads of an adoption that gave up at once, and has none wait for it after, its hold kept', async () => {
      vi.useFakeTimers();
      const table = new ProcessTable({ ps: async () => '' });
      table.holdForAdoption([S]);
      const wait = table.adoptionSettled(S, 5_000);
      table.adoptionFailed(S);
      expect(await settledBy(wait)).toBe(true); // woken, not run out: no timer advanced
      expect(table.adoptionSettled(S, 5_000)).toBeNull();
      expect(table.isAdopting(S)).toBe(true); // a launch of its id is still refused until every adoption ended
      table.adoptionEnded(S);
      expect(table.isAdopting(S)).toBe(false);
    });

    it('wakes them when the adoptions end', async () => {
      const table = new ProcessTable({ ps: async () => '' });
      table.holdForAdoption([S]);
      const wait = table.adoptionSettled(S, 5_000);
      table.adoptionEnded(S);
      expect(await settledBy(wait)).toBe(true);
    });

    it('answers a read past its bound', async () => {
      vi.useFakeTimers();
      const table = new ProcessTable({ ps: async () => '' });
      table.holdForAdoption([S]);
      const wait = table.adoptionSettled(S, 5_000);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(await settledBy(wait)).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await settledBy(wait)).toBe(true);
    });

    it('has none wait once a handover froze the host, and wakes those waiting', async () => {
      const table = new ProcessTable({ ps: async () => '' });
      table.holdForAdoption([S]);
      const wait = table.adoptionSettled(S, 5_000);
      table.freezeForHandover();
      expect(await settledBy(wait)).toBe(true);
      expect(table.adoptionSettled(S, 5_000)).toBeNull();
    });
  });

  it('release frees an exited row only: a live one stays reserved, an exited one leaves the table (archive, whole-branch review)', async () => {
    const table = new ProcessTable({ ps: async () => '' });
    const s = scriptedSession();
    table.reserve('app-s' as AppSessionId, () => s.session);
    await s.session.start();
    expect(table.release('app-s' as AppSessionId)).toBe(false);
    expect(table.get('app-s' as AppSessionId)).toBe(s.session);
    s.transport.exit(0);
    await s.session.exited;
    expect(table.release('app-s' as AppSessionId)).toBe(true);
    expect(table.get('app-s' as AppSessionId)).toBeUndefined();
    expect(table.list()).toEqual([]);
    expect(table.release('app-s' as AppSessionId)).toBe(false); // nothing left to release
  });

  it('after a journal_failed exit the reservation is released and a resume for the same app session is accepted', async () => {
    const table = new ProcessTable({ ps: async () => '' });
    const first = scriptedSession();
    table.reserve('app-s' as AppSessionId, () => first.session);
    await first.session.start();
    first.journal.failOnce = (direction) => direction === 'out';
    await first.session.send('hi').catch(() => {});
    await flush();
    expect(first.journal.rows.some((r) => (r.frame as { event?: string; code?: string }).code === 'journal_failed')).toBe(true);
    expect(first.transport.calls).toContain('kill:SIGTERM');
    expect(table.reserve('app-s' as AppSessionId, () => { throw new Error('must not create'); })).toMatchObject({ status: 'refused', reason: 'already_live' });
    first.transport.exit(null, 'SIGTERM');
    await first.session.exited;
    expect(first.session.status().exit).toMatchObject({ reason: 'crash' });
    const exitIndex = first.journal.rows.findIndex((r) => (r.frame as { event?: string }).event === 'exit');
    const failedIndex = first.journal.rows.findIndex((r) => (r.frame as { code?: string }).code === 'journal_failed');
    expect(failedIndex).toBeGreaterThanOrEqual(0);
    expect(failedIndex).toBeLessThan(exitIndex);

    const resumed = scriptedSession({ spec: { resume: { sessionId: '33333333-3333-4333-8333-333333333333' as never, fork: false }, sessionId: null } });
    const outcome = table.reserve('app-s' as AppSessionId, () => resumed.session);
    expect(outcome).toMatchObject({ status: 'launching' });
    expect((outcome as { session: EngineSession }).session).toBe(resumed.session);
    await resumed.session.start();
    expect(resumed.session.status().process).toBe('ready');
  });
});

// C12 start: the budget's table side (C12 execution document, Interfaces "The table's side"; M1 task 4)
describe('process table (C12): the memory budget', () => {
  type Scripted = ReturnType<typeof scriptedSession>;
  const RSS = (rows: [number, number][]) => rows.map(([pid, kib]) => `  ${pid}     1   ${kib}`).join('\n') + '\n';
  const idleFrame = (uuid: string) => ({ type: 'system', subtype: 'session_state_changed', state: 'idle', uuid, session_id: 's' });

  // Ready, engine-idle sessions under one table whose `ps` answers the given trees (KiB by pid). end_session is never
  // answered, so a released process stays `exiting` until the test pushes its exit.
  async function budgetTable(trees: Record<string, number>, opts: { limitKiB?: number; stateful?: string[] } = {}) {
    const rss = new Map<number, number>();
    const table = new ProcessTable({ ps: async () => RSS([...rss]) });
    const s: Record<string, Scripted> = {};
    let pid = 500;
    for (const [name, kib] of Object.entries(trees)) {
      pid += 1;
      rss.set(pid, kib);
      s[name] = scriptedSession({ spec: { appSessionId: name as AppSessionId }, transport: { pid }, responder: handshakeResponder({ end_session: () => null }), session: { statefulMcpServers: () => table.statefulMcpServers } });
      table.reserve(name as AppSessionId, () => s[name]!.session);
    }
    await Promise.all(Object.values(s).map((x) => x.session.start()));
    for (const [name, x] of Object.entries(s)) x.transport.push(idleFrame(`idle-${name}`));
    await flush();
    const states: BudgetState[] = [];
    table.onBudget((state) => states.push(state));
    if (opts.limitKiB !== undefined) table.configure({ enabled: true, limitKiB: opts.limitKiB, statefulMcpServers: opts.stateful ?? [] });
    return { table, s, states, rss };
  }
  const reasons = (x: Scripted) => x.session.status().exit?.reason ?? null;
  const fixture = readFileSync(join(__dirname, '../../spikes/protocol-probe/fixtures/subagent.jsonl'), 'utf8').split('\n');
  const TASK_RESULT = (JSON.parse(fixture[423]!) as { frame: Record<string, unknown> }).frame; // seq 424
  const FOLLOW_UP_INIT = (JSON.parse(fixture[424]!) as { frame: Record<string, unknown> }).frame; // seq 425
  const exitOf = async (x: Scripted) => {
    x.transport.exit(0);
    await x.session.exited;
  };

  it('evaluates after each sample: nothing is quiet at the first, and the second releases the least recently used idle session through the ladder with reason budget', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-29T10:00:00.000Z'));
    const { table, s, states } = await budgetTable({ a: 400, b: 300, c: 200 }, { limitKiB: 800 });
    s.b!.session.markUsed(); // a is now the least recently used, then c
    vi.setSystemTime(new Date('2026-09-29T10:00:01.000Z'));
    s.c!.session.markUsed();
    vi.setSystemTime(new Date('2026-09-29T10:00:02.000Z'));
    s.b!.session.markUsed();
    await table.sampleMemory();
    expect(table.budgetState()).toMatchObject({ totalKiB: 900, limitKiB: 800, over: true, candidates: 0, settling: 3, releasing: null, sampledAt: '2026-09-29T10:00:02.000Z' });
    expect(Object.values(s).map((x) => x.session.lifecycle)).toEqual(['ready', 'ready', 'ready']);
    await table.sampleMemory();
    expect(s.a!.session.lifecycle).toBe('exiting');
    expect(s.a!.transport.requestsOf('end_session').map((r) => r.request.reason)).toEqual(['stop']); // `budget` never goes on the wire
    expect(table.budgetState()).toMatchObject({ over: true, candidates: 3, releasing: 'a', lastRelease: { appSessionId: 'a', at: '2026-09-29T10:00:02.000Z', totalKiB: 900 } });
    expect(states.at(-1)).toMatchObject({ releasing: 'a' });
    await exitOf(s.a!);
    expect(s.a!.session.status().exit).toMatchObject({ reason: 'budget', release: { limitKiB: 800, totalKiB: 900 } });
    expect(table.budgetState().releasing).toBeNull();
    await table.sampleMemory();
    expect(table.budgetState()).toMatchObject({ totalKiB: 500, over: false });
    expect([s.b, s.c].map((x) => x!.session.lifecycle)).toEqual(['ready', 'ready']);
  });

  it('evaluates at a policy change against the previous sample, without waiting for the next', async () => {
    const { table, s } = await budgetTable({ a: 400, b: 300 });
    await table.sampleMemory(); // records each row's lastEventSeq; the default budget is far above 700 KiB
    await table.sampleMemory(); // classifies each row quiet
    expect(table.budgetState()).toMatchObject({ over: false, releasing: null });
    const state = table.configure({ enabled: true, limitKiB: 500, statefulMcpServers: [] });
    expect(state).toMatchObject({ limitKiB: 500, over: true, releasing: 'a' }); // a launched first, so it is the least recently used
    expect(s.a!.session.lifecycle).toBe('exiting');
  });

  // W7: the budget switched off in settings (charter §4.4 as amended 2026-10-01): the pre-C12 rule, with the totals kept
  it('with the budget off, keeps sampling and publishing the totals but never releases nor flags; on again, releases at the policy change', async () => {
    const { table, s, states } = await budgetTable({ a: 400, b: 300 }, { limitKiB: 10_000 });
    expect(table.configure({ enabled: false, limitKiB: 100, statefulMcpServers: [] })).toMatchObject({ enabled: false, limitKiB: 100, over: false });
    for (let i = 0; i < 3; i += 1) await table.sampleMemory();
    expect(table.budgetState()).toMatchObject({ enabled: false, totalKiB: 700, over: false, overWithoutCandidate: false, candidates: 2, releasing: null, lastRelease: null });
    expect(states.at(-1)).toMatchObject({ enabled: false, totalKiB: 700 }); // Session info's line follows the event
    expect([s.a, s.b].map((x) => x!.session.lifecycle)).toEqual(['ready', 'ready']);
    expect(table.configure({ enabled: true, limitKiB: 100, statefulMcpServers: [] })).toMatchObject({ enabled: true, over: true, releasing: 'a' });
    expect(s.a!.session.lifecycle).toBe('exiting');
  });

  it('with the budget off, a session holding work raises no over-budget flag however many samples pass', async () => {
    const { table, s } = await budgetTable({ a: 400 }, { limitKiB: 100 });
    s.a!.transport.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 't1', task_type: 'local_bash', description: 'sleep 900' }], uuid: 'bg', session_id: 's' });
    await flush();
    await table.sampleMemory();
    await table.sampleMemory();
    expect(table.budgetState().overWithoutCandidate).toBe(true);
    table.configure({ enabled: false, limitKiB: 100, statefulMcpServers: [] }); // off clears it at once
    expect(table.budgetState()).toMatchObject({ over: false, overWithoutCandidate: false, blocked: [{ appSessionId: 'a', reasons: ['background_tasks'] }] });
    await table.sampleMemory();
    await table.sampleMemory();
    expect(table.budgetState().overWithoutCandidate).toBe(false);
  });

  // pass1/subagent.jsonl seq 424-425: a task-notification turn's `result`, then the engine's own follow-up `system/init`
  // 3 ms later. Between the two the row has no turn, so only quiet protects it; a sample that saw the result must not
  // hand a policy change a fresh baseline to call quiet (M1 re-review of the unknown engine state).
  it('a policy change calls a row quiet only if the latest sample did and nothing moved since: result, sample, configure before the follow-up init releases nothing; the init then protects by its turn', async () => {
    const { table, s } = await budgetTable({ a: 400 });
    await table.sampleMemory();
    await table.sampleMemory(); // a is quiet at this sample
    const seq = s.a!.session.status().lastEventSeq;
    s.a!.transport.push({ ...TASK_RESULT, session_id: 's' });
    await flush();
    expect(s.a!.session.status().lastEventSeq).toBeGreaterThan(seq);
    expect(s.a!.session.status().turn).toBeNull();
    await table.sampleMemory(); // sees the result: not quiet, and records the new lastEventSeq
    expect(table.configure({ enabled: true, limitKiB: 100, statefulMcpServers: [] })).toMatchObject({ over: true, candidates: 0, releasing: null });
    expect(s.a!.session.lifecycle).toBe('ready');
    s.a!.transport.push({ ...FOLLOW_UP_INIT, session_id: 's' });
    await flush();
    expect(s.a!.session.status().turn).toMatchObject({ origin: 'engine' });
    expect(table.configure({ enabled: true, limitKiB: 100, statefulMcpServers: [] })).toMatchObject({ candidates: 0, releasing: null, blocked: [{ appSessionId: 'a', reasons: ['turn'] }] });
    await table.sampleMemory();
    await table.sampleMemory();
    expect(s.a!.session.lifecycle).toBe('ready');
  });

  // C12 M5: the real states, from the probe's recording under CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1 (pass3/
  // launch-env-state-events.jsonl: running at seq 6, requires_action at 29 with the can_use_tool at 30, running at 36,
  // the result at 53, idle at 55). The engine's frames are replayed in order (its echo of the host's answer, an `in`
  // control_response, is the host's own and is skipped; the host answers the request itself). Between the result and
  // `idle` the row holds no hard reason, so only its engine state keeps it: `running` blocks a release there, and the
  // release follows `idle` once the row is quiet.
  it('real engine states: running and requires_action block a release, idle allows it (pass3/launch-env-state-events)', async () => {
    const rows = readFileSync(join(__dirname, '../../spikes/protocol-probe/fixtures/pass3/launch-env-state-events.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { seq: number; direction: string; frame: Record<string, unknown> });
    const engine = rows.filter((r) => r.direction === 'in' && r.frame.type !== 'control_response');
    const { table, s } = await budgetTable({ a: 400 }, { limitKiB: 100 });
    const a = s.a!;
    let next = 0;
    const replayThrough = async (seq: number) => {
      while (next < engine.length && engine[next]!.seq <= seq) a.transport.push({ ...engine[next++]!.frame, session_id: 's' });
      await flush();
    };
    const twoSamples = async () => {
      await table.sampleMemory();
      await table.sampleMemory();
    };

    await replayThrough(6);
    expect(a.session.status().engineState).toBe('running');
    await twoSamples();
    expect(a.session.lifecycle).toBe('ready');

    await replayThrough(30);
    expect(a.session.status()).toMatchObject({ engineState: 'requires_action', pendingRequests: 1 });
    await twoSamples();
    expect(a.session.lifecycle).toBe('ready');
    expect(await a.session.answer('babe54eb-6089-4878-a021-386ba22f4141' as RequestId, { kind: 'permission', decision: 'allow', scope: 'once' })).toBe('delivered');

    await replayThrough(53); // the result: the turn is over, the engine has not said idle yet
    expect(a.session.status()).toMatchObject({ engineState: 'running', turn: null, busy: false, pendingRequests: 0, keepAlive: [] });
    await twoSamples();
    expect(a.session.lifecycle).toBe('ready');
    expect(table.budgetState()).toMatchObject({ over: true, candidates: 0, settling: 1, blocked: [], releasing: null });

    await replayThrough(55);
    expect(a.session.status().engineState).toBe('idle');
    await table.sampleMemory(); // idle moved lastEventSeq: not quiet yet
    expect(a.session.lifecycle).toBe('ready');
    await table.sampleMemory();
    expect(a.session.lifecycle).toBe('exiting');
    await exitOf(a);
    expect(a.session.status().exit).toMatchObject({ reason: 'budget' });
  });

  it('a row whose lastEventSeq moved since the previous sample is not quiet, so it is not released', async () => {
    const { table, s } = await budgetTable({ a: 400 }, { limitKiB: 100 });
    await table.sampleMemory();
    s.a!.transport.push(idleFrame('idle-again'));
    await flush();
    await table.sampleMemory();
    expect(s.a!.session.lifecycle).toBe('ready');
    expect(table.budgetState()).toMatchObject({ candidates: 0, settling: 1 });
    await table.sampleMemory();
    expect(s.a!.session.lifecycle).toBe('exiting');
  });

  it('evaluates and stops in one synchronous step: a frame queued while the sample lands reaches the session only after the end_session', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-29T10:00:00.000Z'));
    const { table, s } = await budgetTable({ a: 400 }, { limitKiB: 100 });
    await table.sampleMemory();
    vi.setSystemTime(new Date('2026-09-29T10:00:10.000Z')); // the next sample's time, so its status goes out
    const turn = { type: 'system', subtype: 'init', cwd: '/w', session_id: 's', tools: [], mcp_servers: [], model: 'm', permissionMode: 'auto', slash_commands: [], claude_code_version: '2.1.283', output_style: 'default', uuid: 'late-init' };
    let pushed = false;
    s.a!.session.on('status', (st) => {
      if (!pushed && st.memory.sampledAt !== null && st.process === 'ready') {
        pushed = true;
        s.a!.transport.push(turn); // arrives while the table is between the sample and its verdict
      }
    });
    await table.sampleMemory();
    expect(pushed).toBe(true);
    await flush();
    const rows = s.a!.journal.rows.map((r) => r.frame as { type?: string; uuid?: string; request?: { subtype?: string } });
    const endSession = rows.findIndex((f) => f.type === 'control_request' && f.request?.subtype === 'end_session');
    const late = rows.findIndex((f) => f.uuid === 'late-init');
    expect(endSession).toBeGreaterThanOrEqual(0);
    expect(late).toBeGreaterThan(endSession);
    expect(s.a!.session.lifecycle).toBe('exiting');
  });

  it('releases no second session while one is exiting, then one per sample', async () => {
    const { table, s } = await budgetTable({ a: 400, b: 300, c: 200 }, { limitKiB: 100 });
    await table.sampleMemory();
    await table.sampleMemory();
    expect(Object.values(s).map((x) => x.session.lifecycle)).toEqual(['exiting', 'ready', 'ready']);
    await table.sampleMemory();
    expect(Object.values(s).map((x) => x.session.lifecycle)).toEqual(['exiting', 'ready', 'ready']);
    expect(table.budgetState()).toMatchObject({ totalKiB: 500, releasing: 'a' }); // the exiting tree is not in the sum
    await exitOf(s.a!);
    await table.sampleMemory();
    expect(Object.values(s).map((x) => x.session.lifecycle)).toEqual(['exited', 'exiting', 'ready']);
  });

  it('never releases a session whose ! command is still running past its no-output warning; it becomes a candidate once the output arrives', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { table, s } = await budgetTable({ a: 400 }, { limitKiB: 100 });
    await s.a!.session.bash('sleep 100');
    await vi.advanceTimersByTimeAsync(30_000); // the warning: no output yet
    await table.sampleMemory();
    await table.sampleMemory();
    expect(s.a!.session.lifecycle).toBe('ready');
    expect(table.budgetState()).toMatchObject({ candidates: 0, blocked: [{ appSessionId: 'a', reasons: ['busy'] }] });
    s.a!.transport.push({ type: 'user', message: { role: 'user', content: '<bash-input>sleep 100</bash-input>' }, parent_tool_use_id: null, session_id: 's' });
    s.a!.transport.push({ type: 'user', message: { role: 'user', content: '<bash-stdout></bash-stdout><bash-stderr></bash-stderr><bash-exit-code>0</bash-exit-code>' }, parent_tool_use_id: null, session_id: 's' });
    await vi.advanceTimersByTimeAsync(0);
    await table.sampleMemory(); // not quiet yet: the output moved lastEventSeq
    expect(s.a!.session.lifecycle).toBe('ready');
    await table.sampleMemory();
    expect(s.a!.session.lifecycle).toBe('exiting');
  });

  it('never touches a session with a hard reason, and names why in the state', async () => {
    const { table, s } = await budgetTable({ a: 400, b: 300 }, { limitKiB: 100, stateful: ['c12-kernel'] });
    s.a!.transport.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 't1', task_type: 'local_bash', description: 'sleep 900' }], uuid: 'bg', session_id: 's' });
    s.b!.transport.push({ type: 'system', subtype: 'init', cwd: '/w', session_id: 's', tools: [], mcp_servers: [{ name: 'c12-kernel', status: 'connected', source: 'project' }], model: 'm', permissionMode: 'auto', slash_commands: [], claude_code_version: '2.1.283', output_style: 'default', uuid: 'i-b' });
    s.b!.transport.push({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 0, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed' });
    s.b!.transport.push(idleFrame('idle-b2'));
    await flush();
    await table.sampleMemory();
    await table.sampleMemory();
    expect([s.a, s.b].map((x) => x!.session.lifecycle)).toEqual(['ready', 'ready']);
    expect(table.budgetState()).toMatchObject({ over: true, candidates: 0, blocked: [{ appSessionId: 'a', reasons: ['background_tasks'] }, { appSessionId: 'b', reasons: ['stateful_mcp'] }] });
    expect(s.b!.session.status().keepAlive).toEqual(['stateful_mcp']);
  });

  it('raises overWithoutCandidate only on the second consecutive sample over budget with no candidate, and emits it', async () => {
    const { table, s, states } = await budgetTable({ a: 400 }, { limitKiB: 100 });
    s.a!.transport.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 't1', task_type: 'local_bash', description: 'sleep 900' }], uuid: 'bg', session_id: 's' });
    await flush();
    await table.sampleMemory();
    expect(table.budgetState()).toMatchObject({ over: true, candidates: 0, overWithoutCandidate: false });
    await table.sampleMemory();
    expect(table.budgetState().overWithoutCandidate).toBe(true);
    expect(states.at(-1)!.overWithoutCandidate).toBe(true);
    table.configure({ enabled: true, limitKiB: 1_000, statefulMcpServers: [] }); // under budget again: cleared at once
    expect(table.budgetState()).toMatchObject({ over: false, overWithoutCandidate: false });
  });

  it('emits the budget state when a field other than sampledAt changes, and at every release', async () => {
    const { table, states } = await budgetTable({ a: 400 }, { limitKiB: 10_000 });
    const before = states.length;
    await table.sampleMemory();
    const afterFirst = states.length;
    expect(afterFirst).toBeGreaterThan(before); // the total moved from nothing to 400
    await table.sampleMemory(); // a turns quiet: candidates 0 → 1
    await table.sampleMemory(); // nothing but sampledAt moved
    expect(states.length).toBe(afterFirst + 1);
    table.configure({ enabled: true, limitKiB: 100, statefulMcpServers: [] });
    expect(states.at(-1)).toMatchObject({ releasing: 'a', lastRelease: { appSessionId: 'a' } });
  });

  it("keeps the ids it released, each taken once by the id's next launch, and never an id whose release an explicit stop overrode", async () => {
    const { table, s } = await budgetTable({ a: 400, b: 300 }, { limitKiB: 100 });
    await table.sampleMemory();
    await table.sampleMemory();
    await exitOf(s.a!);
    await table.sampleMemory();
    expect(s.b!.session.lifecycle).toBe('exiting');
    void s.b!.session.stop('stop'); // the owner's stop during the release's ladder wins
    await exitOf(s.b!);
    expect(reasons(s.b!)).toBe('stop');
    expect(table.takeReleased('a' as AppSessionId)).toBe(true);
    expect(table.takeReleased('a' as AppSessionId)).toBe(false);
    expect(table.takeReleased('b' as AppSessionId)).toBe(false);
  });

  it('a released process that speaks again after its id relaunched does not mark the new launch released', async () => {
    const { table, s } = await budgetTable({ a: 400 }, { limitKiB: 100 });
    await table.sampleMemory();
    await table.sampleMemory();
    await exitOf(s.a!);
    expect(table.takeReleased('a' as AppSessionId)).toBe(true); // the launcher takes it as it creates the next launch
    const next = scriptedSession({ spec: { appSessionId: 'a' as AppSessionId } });
    table.reserve('a' as AppSessionId, () => next.session);
    await next.session.start();
    s.a!.session.markUsed(); // the old process emits another exited status
    expect(table.takeReleased('a' as AppSessionId)).toBe(false);
  });

  it('a policy change re-reads every live status, so keepAlive follows the stateful list', async () => {
    const { table, s } = await budgetTable({ a: 400 });
    s.a!.transport.push({ type: 'system', subtype: 'init', cwd: '/w', session_id: 's', tools: [], mcp_servers: [{ name: 'c12-kernel', status: 'pending', source: 'project' }], model: 'm', permissionMode: 'auto', slash_commands: [], claude_code_version: '2.1.283', output_style: 'default', uuid: 'i-a' });
    s.a!.transport.push({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 0, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed' });
    await flush();
    const seen: EngineSessionStatus[] = [];
    table.onChange((st) => seen.push(st));
    table.configure({ enabled: true, limitKiB: 10_000, statefulMcpServers: ['c12-kernel'] });
    expect(seen.at(-1)!.keepAlive).toEqual(['stateful_mcp']);
  });

  it('defaults the budget to a quarter of physical memory until a policy arrives', () => {
    const table = new ProcessTable({ ps: async () => '', totalMemBytes: 32 * 1024 ** 3 });
    expect(table.budgetState()).toEqual({
      enabled: true, limitKiB: 8 * 1024 ** 2, totalKiB: 0, sampledAt: null, over: false, overWithoutCandidate: false, candidates: 0, settling: 0, releasing: null, blocked: [], lastRelease: null,
    });
  });
});
// C12 end

// C12 start: the exited-row cap (C12 execution document, M1 task 5)
describe('process table (C12): exited rows beyond the cap', () => {
  it('drops the oldest exit first once more rows have exited than the cap, telling its listeners; live rows are never dropped', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const table = new ProcessTable({ ps: async () => '', exitedRowsMax: 2 });
    const dropped: string[] = [];
    table.onDropped((id) => dropped.push(id));
    const names = ['a', 'b', 'c', 'd'];
    const sessions = names.map((name) => scriptedSession({ spec: { appSessionId: name as AppSessionId }, responder: handshakeResponder({ end_session: () => null }) }));
    sessions.forEach((x, i) => table.reserve(names[i] as AppSessionId, () => x.session));
    await Promise.all(sessions.map((x) => x.session.start()));
    const exit = async (i: number, at: string) => {
      vi.setSystemTime(new Date(at));
      const stopping = sessions[i]!.session.stop('stop');
      sessions[i]!.transport.exit(0);
      await stopping;
    };
    await exit(0, '2026-09-29T10:00:00.000Z');
    await exit(1, '2026-09-29T10:01:00.000Z');
    await exit(2, '2026-09-29T10:02:00.000Z');
    expect(dropped).toEqual(['a']);
    expect(table.list().map((x) => x.status().appSessionId)).toEqual(['b', 'c', 'd']); // d is live
    await exit(3, '2026-09-29T10:03:00.000Z');
    expect(dropped).toEqual(['a', 'b']);
    expect(table.list().map((x) => x.status().appSessionId)).toEqual(['c', 'd']);
  });

  // A row the budget released neither counts nor goes (tracker row: a capped row's released id survived archive, since
  // main archives through the host's row and the host's released id outlived it). The released ids and their rows now
  // leave together: at the id's next launch, which replaces the row, or at an archive or forget, which drops both.
  it('keeps a released row past the cap, so an archive reaches it and takes its released id; other exits stay capped', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-29T10:00:00.000Z'));
    const table = new ProcessTable({ ps: async () => '  601     1   400\n  602     1   400\n', exitedRowsMax: 1 });
    const dropped: string[] = [];
    table.onDropped((id) => dropped.push(id));
    const names = ['a', 'b', 'c', 'd', 'e'];
    const sessions = names.map((name, i) => scriptedSession({ spec: { appSessionId: name as AppSessionId }, transport: { pid: 601 + i }, responder: handshakeResponder({ end_session: () => null }) }));
    sessions.forEach((x, i) => table.reserve(names[i] as AppSessionId, () => x.session));
    await Promise.all(sessions.map((x) => x.session.start()));
    const [a, b] = sessions as [ReturnType<typeof scriptedSession>, ReturnType<typeof scriptedSession>];
    // a, then b, released by the budget (c, d and e are engine-unknown, never candidates)
    a.transport.push({ type: 'system', subtype: 'session_state_changed', state: 'idle', uuid: 'idle-a', session_id: 's' });
    b.transport.push({ type: 'system', subtype: 'session_state_changed', state: 'idle', uuid: 'idle-b', session_id: 's' });
    await flush();
    table.configure({ enabled: true, limitKiB: 100, statefulMcpServers: [] });
    await table.sampleMemory();
    await table.sampleMemory();
    expect(table.budgetState().releasing).toBe('a');
    a.transport.exit(0);
    await a.session.exited;
    await table.sampleMemory();
    expect(table.budgetState().releasing).toBe('b');
    b.transport.exit(0);
    await b.session.exited;
    expect([a, b].map((x) => x.session.status().exit?.reason)).toEqual(['budget', 'budget']);
    for (const [i, at] of [[2, '2026-09-29T10:01:00.000Z'], [3, '2026-09-29T10:02:00.000Z'], [4, '2026-09-29T10:03:00.000Z']] as const) {
      vi.setSystemTime(new Date(at));
      const stopping = sessions[i]!.session.stop('stop');
      sessions[i]!.transport.exit(0);
      await stopping;
    }
    expect(dropped).toEqual(['c', 'd']); // the cap still bounds the exits that were not releases
    expect(table.list().map((x) => x.status().appSessionId)).toEqual(['a', 'b', 'e']);
    expect(table.release('a' as AppSessionId)).toBe(true); // the archive's release
    expect(table.takeReleased('a' as AppSessionId)).toBe(false); // an unarchived a launches fresh, with no Resumed row
    expect(table.takeReleased('b' as AppSessionId)).toBe(true); // b's next launch still reconnects as process_exit
  });
});

// whole-branch review (P2): an exited row that still holds a queue is exempt from the cap's count and from eviction, so
// session.queue.edit and remove keep answering for what the list shows; once its queue is empty the next exit's cap
// picks it up
describe('process table (C12): exited rows holding a queue', () => {
  it('stay past the cap while their queue holds entries, and go at the next exit once it is empty', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const table = new ProcessTable({ ps: async () => '', exitedRowsMax: 1 });
    const dropped: string[] = [];
    table.onDropped((id) => dropped.push(id));
    const names = ['q1', 'q2', 'p1', 'p2', 'p3'];
    // q1 and q2's first message fails its write and waits in their paused queue (session.test: write_failed)
    const rows = names.map((name) => scriptedSession({ spec: { appSessionId: name as AppSessionId }, responder: handshakeResponder({ end_session: () => null }), transport: name.startsWith('q') ? { failWrite: (f) => f.type === 'user' } : {} }));
    rows.forEach((x, i) => table.reserve(names[i] as AppSessionId, () => x.session));
    await Promise.all(rows.map((x) => x.session.start()));
    const [q1, q2, p1, p2, p3] = rows as [(typeof rows)[number], (typeof rows)[number], (typeof rows)[number], (typeof rows)[number], (typeof rows)[number]];
    const entry1 = (await q1.session.send('draft one')).entry!;
    const entry2 = (await q2.session.send('draft two')).entry!;
    const exit = async (x: (typeof rows)[number], at: string) => {
      vi.setSystemTime(new Date(at));
      const stopping = x.session.stop('stop');
      x.transport.exit(0);
      await stopping;
    };
    await exit(q1, '2026-09-30T10:00:00.000Z');
    await exit(q2, '2026-09-30T10:01:00.000Z');
    await exit(p1, '2026-09-30T10:02:00.000Z');
    await exit(p2, '2026-09-30T10:03:00.000Z');
    expect(dropped).toEqual(['p1']); // the queue-holders neither count nor go
    const id = (x: string) => x as AppSessionId;
    await expect(table.get(id('q1'))!.queue.edit(entry1.queueId, 'draft one, edited')).resolves.toMatchObject({ content: 'draft one, edited' });
    await table.get(id('q2'))!.queue.remove(entry2.queueId); // q2's queue is now empty
    expect(dropped).toEqual(['p1']); // eligible again, picked up at the cap's next application
    await exit(p3, '2026-09-30T10:04:00.000Z');
    expect(dropped).toEqual(['p1', 'q2', 'p2']);
    expect(table.list().map((x) => x.status().appSessionId)).toEqual(['q1', 'p3']);
  });
});

describe('process table (C12): the cap never exceeds itself when exit times tie or go backward', () => {
  async function twoRows(max: number) {
    const table = new ProcessTable({ ps: async () => '', exitedRowsMax: max });
    const dropped: string[] = [];
    table.onDropped((id) => dropped.push(id));
    const rows = ['a', 'b'].map((name) => scriptedSession({ spec: { appSessionId: name as AppSessionId }, responder: handshakeResponder({ end_session: () => null }) }));
    rows.forEach((x, i) => table.reserve(['a', 'b'][i] as AppSessionId, () => x.session));
    await Promise.all(rows.map((x) => x.session.start()));
    const exit = async (x: (typeof rows)[number], at: string) => {
      vi.setSystemTime(new Date(at));
      const stopping = x.session.stop('stop');
      x.transport.exit(0);
      await stopping;
    };
    return { table, dropped, a: rows[0]!, b: rows[1]!, exit };
  }

  it('a tie with the row whose exit is being delivered drops the other row', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { table, dropped, a, b, exit } = await twoRows(1);
    await exit(b, '2026-09-29T10:00:00.000Z');
    await exit(a, '2026-09-29T10:00:00.000Z'); // a is first in the table's order and ties with b
    expect(dropped).toEqual(['b']);
    expect(table.list().map((x) => x.status().appSessionId)).toEqual(['a']);
  });

  it('an exit stamped before an earlier one (the clock went back) still keeps the table at the cap', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { table, dropped, a, b, exit } = await twoRows(1);
    await exit(a, '2026-09-29T10:05:00.000Z');
    await exit(b, '2026-09-29T10:00:00.000Z');
    expect(dropped).toEqual(['a']);
    expect(table.list().map((x) => x.status().appSessionId)).toEqual(['b']);
  });
});
// C12 end

// E10 start: the supervisor's idle-row release (E10 execution document, §Design 1 "Idle exit, and idle rows"): while no
// app is connected, or under an armed exit-when-idle (the policy's `active`), a ready row that has held no hard reason
// for the idle time is stopped with reason `idle`, a release like the budget's. Its clock starts at the later of the
// moment its last hard reason cleared and the moment the release became active.
describe('process table (E10): the idle-row release', () => {
  const IDLE_MS = 60_000;
  const T0 = new Date('2026-10-06T10:00:00.000Z');
  type Scripted = ReturnType<typeof scriptedSession>;
  const tasks = (list: unknown[], uuid: string) => ({ type: 'system', subtype: 'background_tasks_changed', tasks: list, uuid, session_id: 's' });
  const TASK = { task_id: 't-1', task_type: 'local_agent', description: 'work' };
  const engineState = (state: string, uuid: string) => ({ type: 'system', subtype: 'session_state_changed', state, uuid, session_id: 's' });

  // Ready rows under one table, the clock faked; end_session is never answered, so a released row stays `exiting`.
  async function idleTable(names: string[], opts: { exitedRowsMax?: number } = {}) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(T0);
    const logs: string[] = [];
    const table = new ProcessTable({ ps: async () => '', exitedRowsMax: opts.exitedRowsMax, log: (line) => void logs.push(line) });
    const s: Record<string, Scripted> = {};
    for (const [i, name] of names.entries()) {
      s[name] = scriptedSession({ spec: { appSessionId: name as AppSessionId }, transport: { pid: 700 + i }, responder: handshakeResponder({ end_session: () => null }) });
      table.reserve(name as AppSessionId, () => s[name]!.session);
    }
    await Promise.all(Object.values(s).map((x) => x.session.start()));
    await vi.advanceTimersByTimeAsync(0);
    return { table, s, logs };
  }
  // O16 M5: an idle release goes through the row's reap, which leaves the process state alone and writes end_session
  // first (holder/reap-session.test.ts): a row it released reads `released` here
  const lifecycle = (x: Scripted) => (x.transport.requestsOf('end_session').length > 0 ? 'released' : x.session.lifecycle);

  it('stops a ready row with no hard reason once the idle time has passed since the release became active, as reason idle', async () => {
    const { table, s, logs } = await idleTable(['a']);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(lifecycle(s.a!)).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect(lifecycle(s.a!)).toBe('released');
    expect(logs).toEqual(['idle release of a: idle for 60000 ms with no interest held', 'idle reap of a: signalled (no observer was ever seen on the process)']); // P5 O2 M2: re-keyed on interest; O16 M5: through the reap
    expect(s.a!.transport.requestsOf('end_session').map((r) => r.request.reason)).toEqual(['stop']); // `idle` never goes on the wire
    s.a!.transport.exit(0);
    await s.a!.session.exited;
    expect(s.a!.session.status().exit).toMatchObject({ reason: 'idle', release: null });
    expect(table.takeReleased('a' as AppSessionId)).toBe(true); // its next launch reconnects as process_exit, as a budget release's
  });

  it('keeps a row while it holds a hard reason, and starts its clock when the last one clears', async () => {
    const { table, s } = await idleTable(['a']);
    s.a!.transport.push(tasks([TASK], 'b-1'));
    await vi.advanceTimersByTimeAsync(0);
    expect(s.a!.session.status().keepAlive).toEqual(['background_tasks']);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(3 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    s.a!.transport.push(tasks([], 'b-2'));
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(lifecycle(s.a!)).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('a hard reason that comes and goes inside the idle time restarts the clock', async () => {
    const { table, s } = await idleTable(['a']);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS / 2);
    s.a!.transport.push(tasks([TASK], 'b-1'));
    await vi.advanceTimersByTimeAsync(IDLE_MS / 2);
    s.a!.transport.push(tasks([], 'b-2'));
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(lifecycle(s.a!)).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('a row the engine says is working is not idle (running), even with no hard reason', async () => {
    const { table, s } = await idleTable(['a']);
    s.a!.transport.push(engineState('running', 'st-1'));
    await vi.advanceTimersByTimeAsync(0);
    expect(s.a!.session.status()).toMatchObject({ engineState: 'running', keepAlive: [] });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(3 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    s.a!.transport.push(engineState('idle', 'st-2'));
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('releases nothing while inactive (a client connected), however long the row has been idle; activation starts the clock', async () => {
    const { table, s } = await idleTable(['a']);
    table.setIdleRelease({ idleMs: IDLE_MS, active: false });
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true }); // the client left
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(lifecycle(s.a!)).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('a client connecting cancels the clock; one leaving again starts it afresh; a new idle time keeps the activation', async () => {
    const { table, s } = await idleTable(['a']);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS - 10);
    table.setIdleRelease({ idleMs: IDLE_MS, active: false });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS / 2);
    table.setIdleRelease({ idleMs: 2 * IDLE_MS, active: true }); // host.configure while away: same activation, longer time
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    await vi.advanceTimersByTimeAsync(IDLE_MS / 2);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('never releases with no idle time (never)', async () => {
    const { table, s, logs } = await idleTable(['a']);
    table.setIdleRelease({ idleMs: null, active: true });
    await vi.advanceTimersByTimeAsync(100 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    expect(logs).toEqual([]);
  });

  it('an idle-released row is in the released set, so it survives exited-row pruning until its archive', async () => {
    const { table, s } = await idleTable(['a', 'b', 'c'], { exitedRowsMax: 1 });
    s.b!.transport.push(tasks([TASK], 'b-1')); // b and c hold work and are stopped by hand
    s.c!.transport.push(tasks([TASK], 'c-1'));
    await vi.advanceTimersByTimeAsync(0);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect([s.a, s.b, s.c].map((x) => lifecycle(x!))).toEqual(['released', 'ready', 'ready']);
    s.a!.transport.exit(0);
    await s.a!.session.exited;
    for (const x of [s.b!, s.c!]) {
      vi.setSystemTime(Date.now() + 1_000);
      const stopping = x.session.stop('stop');
      x.transport.exit(0);
      await stopping;
    }
    expect(table.list().map((x) => x.status().appSessionId)).toEqual(['a', 'c']); // b went at the cap; the released a stayed
    expect(table.release('a' as AppSessionId)).toBe(true); // the archive's release takes the released id with the row
    expect(table.takeReleased('a' as AppSessionId)).toBe(false);
  });
});
// E10 end

// E10 start: the orphan ledger's rows (E10 execution document, §Design 1 "The orphan ledger and sweep")
describe('process table (E10): the orphan ledger', () => {
  type Scripted = ReturnType<typeof scriptedSession>;
  function ledgerTable() {
    const procStartOf = vi.fn((pid: number): string | null => `T${pid}`);
    const logs: string[] = [];
    const table = new ProcessTable({ ps: async () => '', procStartOf, log: (line) => void logs.push(line) });
    const writes: LiveRow[][] = [];
    const launch = async (name: string, pid: number): Promise<Scripted> => {
      const s = scriptedSession({ spec: { appSessionId: name as AppSessionId }, transport: { pid } });
      table.reserve(name as AppSessionId, () => s.session);
      await s.session.start();
      return s;
    };
    const row = (s: Scripted, pid: number): LiveRow => ({ appSessionId: s.session.status().appSessionId, pid, procStart: `T${pid}`, launchId: s.session.status().launchId, holderId: null });
    return { table, procStartOf, logs, writes, launch, row, record: () => table.recordLive((rows) => void writes.push([...rows])) };
  }

  it('writes nothing until it records, then the live rows at once', async () => {
    const { table, writes, launch, row, record } = ledgerTable();
    const a = await launch('a', 701);
    expect(writes).toEqual([]);
    record();
    expect(writes).toEqual([[row(a, 701)]]);
    expect(table.list()).toHaveLength(1);
  });

  it('rewrites at every launch and exit, and only then: statuses that leave the live set as it was write nothing', async () => {
    const { writes, launch, row, record, procStartOf } = ledgerTable();
    record();
    expect(writes).toEqual([[]]);
    const a = await launch('a', 701);
    const b = await launch('b', 702);
    expect(writes.at(-1)).toEqual([row(a, 701), row(b, 702)]);
    const count = writes.length;
    a.transport.push({ type: 'system', subtype: 'session_state_changed', state: 'running', uuid: 'u-1', session_id: 's' });
    await flush();
    expect(writes).toHaveLength(count);
    a.transport.exit(0);
    await a.session.exited;
    expect(writes.at(-1)).toEqual([row(b, 702)]);
    expect(writes).toHaveLength(count + 1);
    expect(procStartOf.mock.calls.map(([pid]) => pid)).toEqual([701, 702]); // once per process
  });

  // P5 O16 M2 (Interfaces §B): a row under a session host names it
  it('names the session host a row runs under', async () => {
    const { table, writes, record } = ledgerTable();
    const s = scriptedSession({ spec: { appSessionId: 'h' as AppSessionId }, transport: { pid: 703 }, session: { holder: { pid: 99, holderId: 'L-h', binary: '/bin/host' } } });
    table.reserve('h' as AppSessionId, () => s.session);
    await s.session.start();
    record();
    expect(writes.at(-1)).toEqual([{ appSessionId: 'h', pid: 703, procStart: 'T703', launchId: s.session.status().launchId, holderId: 'L-h' }]);
  });

  it('records a start time it cannot read as empty, and a failed write is logged and retried at the next change', async () => {
    const { table, logs, procStartOf, launch } = ledgerTable();
    procStartOf.mockReturnValueOnce(null);
    let fail = true;
    const writes: LiveRow[][] = [];
    table.recordLive((rows) => {
      if (fail) throw new Error('disk full');
      writes.push([...rows]);
    });
    const a = await launch('a', 701);
    expect(logs.some((line) => line.includes('disk full'))).toBe(true);
    expect(logs.filter((line) => line.includes('start time'))).toEqual([expect.stringContaining('pid 701')]); // the '' leaves a trace
    fail = false;
    const b = await launch('b', 702);
    expect(writes.at(-1)!.map((r) => [r.appSessionId, r.procStart])).toEqual([[a.session.status().appSessionId, ''], [b.session.status().appSessionId, 'T702']]);
  });
});
// E10 end

// P5 O2 M2 start: the strict, interest-keyed idle release (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M2 "The
// release rule"; P5 §2 "Idle release"). A row is eligible when it is ready, the engine is not running or waiting, it holds
// no hard reason (background work of every kind, a session cron and unreadable work included), it is not kept, and no
// client holds interest in it; its clock starts at the latest of its eligibility by state, its interest's end, its keep
// mark's clearing and the release's activation. The memory budget honours the same work through `evaluate`.
describe('process table (P5 O2 M2): the strict, interest-keyed idle release', () => {
  const IDLE_MS = 10 * 60_000; // a laptop's default
  const T0 = new Date('2026-10-27T10:00:00.000Z');
  type Scripted = ReturnType<typeof scriptedSession>;
  const tasks = (list: unknown[], uuid: string) => ({ type: 'system', subtype: 'background_tasks_changed', tasks: list, uuid, session_id: 's' });
  const task = (taskType: string, ambient = false, description = 'work') => ({ task_id: `t-${taskType}`, task_type: taskType, description, ambient });
  const cron = { id: 'c-1', schedule: '*/5 * * * *', recurring: true, prompt: 'check the build' };
  const stop = (sessionCrons: unknown, id = 'stop-1') => ({ type: 'control_request', request_id: id, request: { subtype: 'hook_callback', callback_id: 'maws_Stop_1', input: { hook_event_name: 'Stop', session_id: 's', stop_hook_active: false, last_assistant_message: 'Done.', background_tasks: [], session_crons: sessionCrons } } });
  const assistantTool = (name: string, parent: string | null = null) => ({ type: 'assistant', message: { id: `msg-${name}`, role: 'assistant', content: [{ type: 'tool_use', id: `toolu-${name}`, name, input: {} }] }, parent_tool_use_id: parent, session_id: 's', uuid: `a-${name}` });
  const RESULT = { type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed' };

  async function releaseTable(names: string[], per: (name: string) => NonNullable<Parameters<typeof scriptedSession>[0]> = () => ({})) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(T0);
    const logs: string[] = [];
    const table = new ProcessTable({ ps: async () => '', log: (line) => void logs.push(line) });
    const s: Record<string, Scripted> = {};
    for (const [i, name] of names.entries()) {
      const opts = per(name);
      s[name] = scriptedSession({ ...opts, spec: { appSessionId: name as AppSessionId, ...opts.spec }, transport: { pid: 800 + i }, responder: handshakeResponder({ end_session: () => null }) });
      table.reserve(name as AppSessionId, () => s[name]!.session);
    }
    await Promise.all(Object.values(s).map((x) => x.session.start()));
    await vi.advanceTimersByTimeAsync(0);
    return { table, s, logs };
  }
  // O16 M5: an idle release goes through the row's reap, which leaves the process state alone and writes end_session
  // first (holder/reap-session.test.ts): a row it released reads `released` here
  const lifecycle = (x: Scripted) => (x.transport.requestsOf('end_session').length > 0 ? 'released' : x.session.lifecycle);
  // One human turn, its frames pushed between the engine's `started` and its result.
  async function humanTurn(x: Scripted, frames: unknown[]): Promise<void> {
    const { messageUuid } = await x.session.send('go');
    x.transport.push({ type: 'command_lifecycle', command_uuid: messageUuid, state: 'started', uuid: `lc-${messageUuid}`, session_id: 's' });
    for (const frame of frames) x.transport.push(frame);
    x.transport.push({ ...RESULT, user_message_uuids: [messageUuid], origin: { kind: 'human' } });
    x.transport.push({ type: 'command_lifecycle', command_uuid: messageUuid, state: 'completed', uuid: `lc-done-${messageUuid}`, session_id: 's' });
    await vi.advanceTimersByTimeAsync(0);
  }
  // The memory budget's verdict on one row, over its limit and quiet, so a row with nothing held is its candidate.
  const budgetOf = (x: Scripted) => {
    x.session.recordMemory({ rssKiB: 1, treeRssKiB: 100, sampledAt: T0.toISOString() });
    const status = x.session.status();
    return evaluate({ rows: [status], policy: { enabled: true, limitKiB: 1, statefulMcpServers: [] }, quiet: new Set([status.appSessionId]), releasing: null, previousOverWithoutCandidate: false });
  };

  // Acceptance 3, first bullet: every non-ambient background task kind, by the idle release and by the memory budget
  it.each([
    ['a Bash job', task('local_bash', false, 'sleep 900')],
    ['a subagent', task('local_agent')],
    ['a Monitor (the Monitor tool’s local_bash)', task('local_bash', false, 'Monitor: tail -f build.log')],
    ['a Monitor (monitor_mcp)', task('monitor_mcp')],
    ['an MCP task', task('mcp_task')],
    ['a workflow', task('local_workflow')],
  ])('%s is never released, by the idle release or the memory budget', async (_kind, held) => {
    const { table, s } = await releaseTable(['a']);
    s.a!.transport.push(tasks([held], 'b-1'));
    await vi.advanceTimersByTimeAsync(0);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    expect(isIdleRow(s.a!.session.status(), new Set())).toBe(false);
    expect(budgetOf(s.a!)).toMatchObject({ over: true, release: null, blocked: [{ appSessionId: 'a', reasons: ['background_tasks'] }] });
  });

  it('only ambient tasks (an auto-started monitor_ws watcher, a dream) hold nothing: the session is released, and is the budget’s candidate', async () => {
    const { table, s } = await releaseTable(['a']);
    s.a!.transport.push(tasks([task('monitor_ws', true), task('dream', true)], 'b-1'));
    await vi.advanceTimersByTimeAsync(0);
    expect(budgetOf(s.a!)).toMatchObject({ over: true, release: 'a', blocked: [] });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('a session whose last Stop listed a session cron is never released; a Stop listing none starts its clock', async () => {
    const { table, s } = await releaseTable(['a']);
    await humanTurn(s.a!, [assistantTool('CronCreate'), stop([cron])]);
    expect(s.a!.session.status()).toMatchObject({ work: { crons: [cron], unknown: null }, keepAlive: ['background_tasks'] });
    expect(s.a!.transport.writes.filter((w) => w.type === 'control_response').map((w) => (w as { response: unknown }).response)).toContainEqual({ subtype: 'success', request_id: 'stop-1', response: {} }); // answered at once
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    expect(budgetOf(s.a!)).toMatchObject({ release: null, blocked: [{ appSessionId: 'a', reasons: ['background_tasks'] }] });
    await humanTurn(s.a!, [assistantTool('CronDelete'), stop([], 'stop-2')]);
    expect(s.a!.session.status().work).toEqual({ crons: [], unknown: null, descendants: 0 });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('a cron tool (a subagent’s included) in a turn that ended without Stop holds the session until the next Stop', async () => {
    const { table, s } = await releaseTable(['a']);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await humanTurn(s.a!, [assistantTool('CronCreate', 'toolu-agent')]); // interrupted: no Stop
    expect(s.a!.session.status().work).toEqual({ crons: [], unknown: 'turn_ended_without_stop', descendants: 0 });
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    await humanTurn(s.a!, [stop([])]);
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(lifecycle(s.a!)).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('a --resume after an exit that was not a release holds the session until its first Stop (a resurrected session-only cron can fire before it)', async () => {
    const { table, s } = await releaseTable(['a'], () => ({ spec: { resume: { sessionId: '44444444-4444-4444-8444-444444444444' as never, fork: false }, sessionId: null } }));
    expect(s.a!.session.status().work).toEqual({ crons: [], unknown: 'resumed', descendants: 0 });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    await humanTurn(s.a!, [stop([])]);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('a resume after a release starts known: nothing holds it', async () => {
    const { table, s } = await releaseTable(['a'], () => ({ spec: { resume: { sessionId: '44444444-4444-4444-8444-444444444444' as never, fork: false }, sessionId: null }, session: { launchKind: 'resumed_after_release' } }));
    expect(s.a!.session.status().work).toEqual({ crons: [], unknown: null, descendants: 0 });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(lifecycle(s.a!)).toBe('released');
  });

  // P5 Decision Log 46: the durable crons, in the project's scheduled-tasks file, which no Stop lists
  const RESUMED = '44444444-4444-4444-8444-444444444444';
  const durableJob = (createdBySessionId = RESUMED) => ({ id: 'd-1', cron: '0 3 * * *', prompt: 'nightly', createdAt: 1_793_094_929_539, recurring: true, createdBySessionId });
  const tasksFile = (files: Map<string, string>) => (path: string) => files.get(path) ?? null;
  const resumeOf = (kind: 'resumed' | 'resumed_after_release', files: Map<string, string>) => () => ({
    spec: { resume: { sessionId: RESUMED as never, fork: false }, sessionId: null, cwd: '/p' },
    session: { launchKind: kind, scheduledTasksFile: tasksFile(files) },
  });

  it.each(['resumed', 'resumed_after_release'] as const)('a durable job created before a resume (%s) holds the session from its launch; its deletion, read at a Stop, frees it', async (kind) => {
    const files = new Map([['/p/.claude/scheduled_tasks.json', JSON.stringify({ tasks: [durableJob(), durableJob('someone-else')] })]]);
    const { table, s } = await releaseTable(['a'], resumeOf(kind, files));
    const job = { id: 'd-1', schedule: '0 3 * * *', recurring: true, prompt: 'nightly' };
    expect(s.a!.session.status()).toMatchObject({ work: { crons: [job] }, keepAlive: ['background_tasks'] });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await humanTurn(s.a!, [stop([])]); // the Stop lists no durable job; the file still holds it
    expect(s.a!.session.status().work).toEqual({ crons: [job], unknown: null, descendants: 0 });
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    expect(budgetOf(s.a!)).toMatchObject({ release: null, blocked: [{ appSessionId: 'a', reasons: ['background_tasks'] }] });
    files.set('/p/.claude/scheduled_tasks.json', JSON.stringify({ tasks: [durableJob('someone-else')] })); // CronDelete
    await humanTurn(s.a!, [assistantTool('CronDelete'), stop([], 'stop-2')]);
    expect(s.a!.session.status().work).toEqual({ crons: [], unknown: null, descendants: 0 });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('a scheduled-tasks file that exists but cannot be read holds the session until a read succeeds', async () => {
    const files = new Map([['/p/.claude/scheduled_tasks.json', '{"tasks": [']]);
    const { table, s } = await releaseTable(['a'], resumeOf('resumed_after_release', files));
    expect(s.a!.session.status().work).toEqual({ crons: [], unknown: 'durable_unreadable', descendants: 0 });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    files.delete('/p/.claude/scheduled_tasks.json');
    await humanTurn(s.a!, [stop([])]);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(lifecycle(s.a!)).toBe('released');
  });

  // P5 Decision Log 49: the cron record beside the state file bounds a resume's unknown
  it('each Stop and each cron tool writes the cron record', async () => {
    const store = new MemorySessionStateStore();
    const { s } = await releaseTable(['a'], () => ({ session: { store } }));
    await humanTurn(s.a!, [assistantTool('CronCreate')]); // interrupted: no Stop
    expect(await store.loadCronRecord('a' as AppSessionId)).toEqual({ sessionCrons: [], toolSinceStop: true });
    await humanTurn(s.a!, [stop([cron])]);
    expect(await store.loadCronRecord('a' as AppSessionId)).toEqual({ sessionCrons: [cron], toolSinceStop: false });
  });

  it('a failed cron record write fails closed: the record reads as unknown until a write succeeds, and the same Stop is written again once storage recovers', async () => {
    const store = new MemorySessionStateStore();
    const { s } = await releaseTable(['a'], () => ({ session: { store } }));
    await humanTurn(s.a!, [stop([])]);
    expect(await store.loadCronRecord('a' as AppSessionId)).toEqual({ sessionCrons: [], toolSinceStop: false }); // clean on disk
    store.cronRecordWriteError = Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    await humanTurn(s.a!, [assistantTool('CronCreate'), stop([cron])]);
    expect(s.a!.logs.filter((line) => line.includes('cron record not saved'))).toHaveLength(2); // the tool's and the Stop's
    expect(await store.loadCronRecord('a' as AppSessionId)).toBeNull(); // the older, cleaner record was removed
    // a resume while the record is unconfirmed is unknown, not known-empty
    const resumed = await releaseTable(['a'], () => ({ spec: { resume: { sessionId: RESUMED as never, fork: false }, sessionId: null }, session: { store } }));
    expect(resumed.s.a!.session.status().work).toEqual({ crons: [], unknown: 'resumed', descendants: 0 });
    // storage recovers: the next Stop, identical to the failed one, is written
    store.cronRecordWriteError = null;
    await humanTurn(s.a!, [stop([cron], 'stop-3')]);
    expect(await store.loadCronRecord('a' as AppSessionId)).toEqual({ sessionCrons: [cron], toolSinceStop: false });
  });

  const resumeWithRecord = (record: CronRecord | null) => () => {
    const store = new MemorySessionStateStore();
    if (record !== null) void store.saveCronRecord('a' as AppSessionId, record);
    return { spec: { resume: { sessionId: RESUMED as never, fork: false }, sessionId: null }, session: { store } };
  };

  it('a resume whose record shows no listed cron and no cron tool since starts known and empty, and is released', async () => {
    const { table, s } = await releaseTable(['a'], resumeWithRecord({ sessionCrons: [], toolSinceStop: false }));
    expect(s.a!.session.status().work).toEqual({ crons: [], unknown: null, descendants: 0 });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it.each<[string, CronRecord | null]>([
    ['a listed session cron', { sessionCrons: [cron], toolSinceStop: false }],
    ['a cron tool since the Stop', { sessionCrons: [], toolSinceStop: true }],
    ['no record', null],
  ])('a resume whose record shows %s holds the session until its first Stop', async (_case, record) => {
    const { table, s } = await releaseTable(['a'], resumeWithRecord(record));
    expect(s.a!.session.status().work).toEqual({ crons: [], unknown: 'resumed', descendants: 0 });
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
  });

  it('a record the state file cannot give (an unreadable file) holds the session too', async () => {
    const store = new MemorySessionStateStore();
    store.loadCronRecord = async () => {
      throw new Error('state file unreadable');
    };
    const { table, s } = await releaseTable(['a'], () => ({ spec: { resume: { sessionId: RESUMED as never, fork: false }, sessionId: null }, session: { store } }));
    expect(s.a!.session.status().work).toEqual({ crons: [], unknown: 'resumed', descendants: 0 });
    expect(s.a!.logs).toContainEqual(expect.stringContaining('cron record not loaded'));
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
  });

  // Branch review: a durable job an id before a /clear created, its lineage lost with an unreadable state file, read
  // through the disk store, its cron record clean. Whichever load finds the file unreadable, the job may be the
  // session's, so the resume stays unknown and is never released.
  it.each([
    ['the keep mark\'s load finds the unreadable state file first', false],
    ['the lineage\'s load finds it first', true],
  ])('a lineage lost with an unreadable state file holds a resume while another id\'s durable job exists (%s)', async (_case, lineageFirst) => {
    const userData = await mkdtemp(join(tmpdir(), 'maws-lineage-'));
    try {
      const store = new FileSessionStateStore(userData, { warn: () => {} });
      await store.saveCronRecord('a' as AppSessionId, { sessionCrons: [], toolSinceStop: false }); // clean: alone it would clear the resume's unknown
      await writeFile(join(userData, 'engine-host', 'state', 'a.json'), '{"version":1,"engineSessionIds":["');
      if (lineageFirst) store.loadKeep = async () => false; // the keep mark read elsewhere: the lineage's load is the first read
      const beforeClear = '66666666-6666-4666-8666-666666666666'; // the id the job keeps after a /clear moved the session on
      const files = new Map([['/p/.claude/scheduled_tasks.json', JSON.stringify({ tasks: [durableJob(beforeClear)] })]]);
      const { table, s } = await releaseTable(['a'], () => ({ spec: resumeOf('resumed', files)().spec, session: { launchKind: 'resumed', scheduledTasksFile: tasksFile(files), store } }));
      expect(s.a!.session.status().work).toEqual({ crons: [], unknown: 'durable_unreadable', descendants: 0 });
      expect(s.a!.logs).toContainEqual(expect.stringContaining('engine session ids not loaded'));
      table.setIdleRelease({ idleMs: IDLE_MS, active: true });
      await humanTurn(s.a!, [stop([])]); // a Stop re-reads the file on the same lost lineage
      expect(s.a!.session.status().work).toEqual({ crons: [], unknown: 'durable_unreadable', descendants: 0 });
      await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
      expect(lifecycle(s.a!)).toBe('ready');
      expect(budgetOf(s.a!)).toMatchObject({ release: null, blocked: [{ appSessionId: 'a' }] });
    } finally {
      await rm(userData, { recursive: true, force: true });
    }
  });

  // P5 O16 M2 (D48): a Stop that carries `background_tasks` reads the tasks too; one without them leaves them unknown
  it('an adopted process holds the session until its tasks and its crons have both been read', async () => {
    const { table, s } = await releaseTable(['a'], () => ({ session: { launchKind: 'adopted' } }));
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    const withoutTasks = stop([]);
    delete (withoutTasks.request.input as { background_tasks?: unknown }).background_tasks;
    await humanTurn(s.a!, [withoutTasks]);
    expect(s.a!.session.status().work).toEqual({ crons: [], unknown: 'adopted', descendants: 0 }); // the tasks are not read yet
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    s.a!.transport.push(tasks([], 'b-1'));
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('an adopted process\'s Stop with its background_tasks reads both at once (D48)', async () => {
    const { table, s } = await releaseTable(['a'], () => ({ session: { launchKind: 'adopted' } }));
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await humanTurn(s.a!, [stop([])]);
    expect(s.a!.session.status().work).toEqual({ crons: [], unknown: null, descendants: 0 });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(lifecycle(s.a!)).toBe('released'); // O16 M5: through the reap
  });

  it('interest holds a row; its end (a set without it, or the holder gone) starts the clock', async () => {
    const { table, s } = await releaseTable(['a', 'b']);
    const app = endableClientRef('1');
    table.setInterest(app, ['a', 'b'] as AppSessionId[]);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect([lifecycle(s.a!), lifecycle(s.b!)]).toEqual(['ready', 'ready']);
    table.setInterest(app, ['b'] as AppSessionId[]); // a's tab closed
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(lifecycle(s.a!)).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect([lifecycle(s.a!), lifecycle(s.b!)]).toEqual(['released', 'ready']);
    app.end(); // the client's connection ended
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(lifecycle(s.b!)).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect(lifecycle(s.b!)).toBe('released');
  });

  it('interest is the union of its holders; a holder already gone holds nothing', async () => {
    const { table, s } = await releaseTable(['a']);
    const gone = endableClientRef('old');
    gone.end();
    table.setInterest(gone, ['a'] as AppSessionId[]);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    const first = endableClientRef('1');
    const second = endableClientRef('2');
    table.setInterest(first, ['a'] as AppSessionId[]);
    table.setInterest(second, ['a'] as AppSessionId[]);
    first.end();
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    table.setInterest(second, []);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(lifecycle(s.a!)).toBe('released');
  });

  // perf-under-load M12 (Interfaces §G, DL-52): what each holder shows, beside its set, for the fs service's release of
  // a quiet follow; a holder that names nothing shown shows its whole set (an older client, today's reading). What is
  // shown never holds a row: the idle release still reads the whole interest.
  it('keeps what each holder shows; a holder naming none shows its whole set, and one gone shows nothing', async () => {
    const { table, s } = await releaseTable(['a']);
    const app = endableClientRef('1');
    const reader = endableClientRef('2');
    let told = 0;
    table.onHoldChanged(() => void (told += 1));
    table.setInterest(app, ['a', 'b', 'c'] as AppSessionId[], { shown: ['b'] as AppSessionId[] });
    table.setInterest(reader, ['d'] as AppSessionId[]); // an older client: all it holds is shown
    expect([...table.shown()].sort()).toEqual(['b', 'd']);
    expect([...table.interest()].sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(told).toBe(2);
    table.setInterest(app, ['a', 'b', 'c'] as AppSessionId[], { shown: ['c'] as AppSessionId[] }); // a tab switch alone
    expect([...table.shown()].sort()).toEqual(['c', 'd']);
    expect(told).toBe(3);
    reader.end();
    expect([...table.shown()]).toEqual(['c']);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready'); // in interest, unshown: its row is held as before
  });

  it('a server’s idle time (24 hours) on the same rule; a due time passed while the machine slept releases soon after it wakes', async () => {
    const { table, s } = await releaseTable(['a', 'b']);
    s.b!.session.setKept(true);
    table.setIdleRelease({ idleMs: SERVER_RELEASE_MS, active: true });
    await vi.advanceTimersByTimeAsync(SERVER_RELEASE_MS - 1);
    expect(lifecycle(s.a!)).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect([lifecycle(s.a!), lifecycle(s.b!)]).toEqual(['released', 'ready']);
    // b's mark clears; then the wall clock jumps past its due time while no timer runs (the machine slept)
    s.b!.session.setKept(false);
    vi.setSystemTime(Date.now() + 2 * SERVER_RELEASE_MS);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(lifecycle(s.b!)).toBe('released');
  });

  it('a kept session is never idle-released, though the memory budget may still release it; clearing the mark starts the clock', async () => {
    const { table, s } = await releaseTable(['a']);
    s.a!.session.setKept(true);
    expect(s.a!.session.status()).toMatchObject({ kept: true, keepAlive: [] });
    expect(budgetOf(s.a!)).toMatchObject({ release: 'a' }); // keep exempts the idle release only
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    s.a!.session.setKept(false);
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(lifecycle(s.a!)).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('under an armed exit-when-idle interest is ignored, its clock starting at the arming, and the keep mark is honoured', async () => {
    const { table, s, logs } = await releaseTable(['a', 'b']);
    table.setInterest(endableClientRef('1'), ['a', 'b'] as AppSessionId[]);
    s.b!.session.setKept(true);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(5 * IDLE_MS);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true, ignoreInterest: true }); // an old supervisor asked to empty
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(lifecycle(s.a!)).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect([lifecycle(s.a!), lifecycle(s.b!)]).toEqual(['released', 'ready']);
    expect(logs).toEqual(['idle release of a: idle for 600000 ms with no interest held (exit-when-idle armed: interest ignored)', 'idle reap of a: signalled (no observer was ever seen on the process)']); // O16 M5: the reap's step reads the interest as ignored too
  });
});
// P5 O2 M2 end

// P5 O17 M7 start (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, M7 and Interfaces §E; D20): the idle exception
// for a headless tab's hold. The hold is work everywhere (budget.ts `holdsWork`) but the idle release's clock: a session
// idle in every way but its hold starts its clock, and at its due time the table asks once (`onBrowserIdleDue`, which
// browser-work.ts turns into `host.browserIdle`) and waits, with no timer, until the status change that clears the hold
// hands it to its reap without restarting its clock. The rows are real sessions; the hold is set through the session.
describe('process table (P5 O17 M7): the idle exception for a headless tab', () => {
  const IDLE_MS = 10 * 60_000;
  const T0 = new Date('2026-11-02T10:00:00.000Z');
  type Scripted = ReturnType<typeof scriptedSession>;
  const RESULT = { type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed' };

  async function idleTable(names: string[]) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(T0);
    const logs: string[] = [];
    const table = new ProcessTable({ ps: async () => '', log: (line) => void logs.push(line) });
    const asked: string[] = [];
    table.onBrowserIdleDue((appSessionId) => void asked.push(appSessionId));
    const s: Record<string, Scripted> = {};
    for (const [i, name] of names.entries()) {
      s[name] = scriptedSession({ spec: { appSessionId: name as AppSessionId }, transport: { pid: 900 + i }, responder: handshakeResponder({ end_session: () => null }) });
      table.reserve(name as AppSessionId, () => s[name]!.session);
    }
    await Promise.all(Object.values(s).map((x) => x.session.start()));
    await vi.advanceTimersByTimeAsync(0);
    return { table, s, asked, logs };
  }
  const lifecycle = (x: Scripted) => (x.transport.requestsOf('end_session').length > 0 ? 'released' : x.session.lifecycle);
  async function humanTurn(x: Scripted): Promise<void> {
    const { messageUuid } = await x.session.send('go');
    x.transport.push({ type: 'command_lifecycle', command_uuid: messageUuid, state: 'started', uuid: `lc-${messageUuid}`, session_id: 's' });
    x.transport.push({ ...RESULT, user_message_uuids: [messageUuid], origin: { kind: 'human' } });
    x.transport.push({ type: 'command_lifecycle', command_uuid: messageUuid, state: 'completed', uuid: `lc-done-${messageUuid}`, session_id: 's' });
    await vi.advanceTimersByTimeAsync(0);
  }

  it('a held row idle in every other way starts its clock, asks once at its due time, waits with no timer, and is released at the clear without its clock restarting', async () => {
    const { table, s, asked, logs } = await idleTable(['a']);
    s.a!.session.setBrowserHold('held');
    expect(s.a!.session.status()).toMatchObject({ work: { holds: { browser: 'held' } }, keepAlive: ['background_tasks'] });
    // the release's own timer, read directly: the table's other timers (a reap's ladder, a sample) come and go meanwhile
    const idleTimer = () => (table as unknown as { idle: { timer: unknown } }).idle.timer;
    expect(idleTimer()).toBeNull();
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    expect(idleTimer()).not.toBeNull(); // its clock runs
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(asked).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toEqual(['a']);
    expect(lifecycle(s.a!)).toBe('ready');
    expect(idleTimer()).toBeNull(); // waiting: no timer, so no `fire` loop
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(asked).toEqual(['a']); // once for the due period
    expect(lifecycle(s.a!)).toBe('ready');
    expect(logs).toEqual([expect.stringContaining('idle release of a: due, held by its headless browser work')]);
    s.a!.session.setBrowserHold(null); // mawsd's next snapshot, after it closed the tabs
    await vi.advanceTimersByTimeAsync(0);
    expect(lifecycle(s.a!)).toBe('released'); // at once, its clock not restarted
  });

  it('keeps no browser state on an ordinary row: the waits exist only while some row waits', async () => {
    const { table, s } = await idleTable(['a', 'b']);
    const idle = (table as unknown as { idle: { rows: Map<unknown, object>; waits: Map<unknown, boolean> | null } }).idle;
    const clockKeys = () => [...idle.rows.values()].map((clock) => Object.keys(clock).sort());
    s.a!.session.setBrowserHold('held');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    expect(idle.waits).toBeNull();
    expect(clockKeys()).toEqual([['appSessionId', 'kept', 'keptClearedAt', 'since'], ['appSessionId', 'kept', 'keptClearedAt', 'since']]);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(idle.waits?.size).toBe(1); // a waits; b was released as idle
    s.a!.session.setBrowserHold(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(idle.waits).toBeNull();
  });

  it('`unknown` is waited on the same way', async () => {
    const { table, s, asked } = await idleTable(['a']);
    s.a!.session.setBrowserHold('unknown:lost');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(asked).toEqual(['a']);
    expect(lifecycle(s.a!)).toBe('ready');
    s.a!.session.setBrowserHold(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('a turn between the ask and the clear restarts the clock as today: the next due period asks again', async () => {
    const { table, s, asked } = await idleTable(['a']);
    s.a!.session.setBrowserHold('held');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(asked).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(60_000);
    await humanTurn(s.a!);
    s.a!.session.setBrowserHold(null); // cleared after the turn: the clock started again at the turn's end
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(lifecycle(s.a!)).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect(lifecycle(s.a!)).toBe('released');
    expect(asked).toEqual(['a']);
  });

  it('a turn, then the hold kept: the next due period asks again', async () => {
    const { table, s, asked } = await idleTable(['a']);
    s.a!.session.setBrowserHold('held');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    await humanTurn(s.a!);
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(asked).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toEqual(['a', 'a']);
  });

  it('interest between the ask and the clear ends the wait; its end restarts the clock and the next due asks again', async () => {
    const { table, s, asked } = await idleTable(['a']);
    s.a!.session.setBrowserHold('held');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(asked).toEqual(['a']);
    const app = endableClientRef('1');
    table.setInterest(app, ['a'] as AppSessionId[]);
    s.a!.session.setBrowserHold(null); // cleared while interest holds it: no release
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    s.a!.session.setBrowserHold('held');
    app.end();
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(asked).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toEqual(['a', 'a']);
    expect(lifecycle(s.a!)).toBe('ready');
  });

  it('a kept row never asks, held or not', async () => {
    const { table, s, asked } = await idleTable(['a']);
    s.a!.session.setBrowserHold('held');
    s.a!.session.setKept(true);
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(asked).toEqual([]);
    expect(lifecycle(s.a!)).toBe('ready');
  });

  it('a Keep mark set while it waits ends the wait; its clearing restarts the clock', async () => {
    const { table, s, asked } = await idleTable(['a']);
    s.a!.session.setBrowserHold('held');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    s.a!.session.setKept(true);
    s.a!.session.setBrowserHold(null);
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(lifecycle(s.a!)).toBe('ready');
    s.a!.session.setKept(false);
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(lifecycle(s.a!)).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect(lifecycle(s.a!)).toBe('released');
    expect(asked).toEqual(['a']);
  });

  it('under an armed exit-when-idle, the same path, interest ignored', async () => {
    const { table, s, asked } = await idleTable(['a']);
    table.setInterest(endableClientRef('1'), ['a'] as AppSessionId[]);
    s.a!.session.setBrowserHold('held');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true, ignoreInterest: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(asked).toEqual(['a']);
    expect(lifecycle(s.a!)).toBe('ready');
    s.a!.session.setBrowserHold(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('two sessions\' holds are independent', async () => {
    const { table, s, asked } = await idleTable(['a', 'b']);
    s.a!.session.setBrowserHold('held');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(asked).toEqual(['a']);
    expect([lifecycle(s.a!), lifecycle(s.b!)]).toEqual(['ready', 'released']);
    s.a!.session.setBrowserHold(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(lifecycle(s.a!)).toBe('released');
  });

  it('a fresh link\'s first snapshot asks again for a row still due and held, once; a row not waiting is not asked', async () => {
    const { table, s, asked } = await idleTable(['a', 'b']);
    s.a!.session.setBrowserHold('held');
    s.b!.session.setBrowserHold('held');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS - 60_000);
    await humanTurn(s.b!); // b's clock starts again: not due yet
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toEqual(['a']);
    table.browserSnapshotApplied();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toEqual(['a', 'a']);
    await vi.advanceTimersByTimeAsync(IDLE_MS - 60_000 - 1);
    expect(asked).toEqual(['a', 'a']);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toEqual(['a', 'a', 'b']);
  });

  it('a frozen host asks nothing: neither at a due time nor after a snapshot', async () => {
    const { table, s, asked } = await idleTable(['a']);
    s.a!.session.setBrowserHold('held');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    table.freezeForHandover();
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    table.browserSnapshotApplied();
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(asked).toEqual([]);
    expect(lifecycle(s.a!)).toBe('ready');
  });

  it('a waiting row frozen after its ask is not asked again', async () => {
    const { table, s, asked } = await idleTable(['a']);
    s.a!.session.setBrowserHold('held');
    table.setIdleRelease({ idleMs: IDLE_MS, active: true });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(asked).toEqual(['a']);
    table.freezeForHandover();
    table.browserSnapshotApplied();
    s.a!.session.setBrowserHold(null);
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(asked).toEqual(['a']);
    expect(lifecycle(s.a!)).toBe('ready'); // the successor's to release (O16 D61(3))
  });
});
// P5 O17 M7 end
