// The idle release keyed on attention (perf-under-load M14: docs/doperpowers/specs/2026-12-02-perf-under-load-design.md,
// Design §3, Interfaces §G): on a laptop interest no longer holds a row, the attended session is deferred and not
// restarted, a holder that names no attended set keeps today's rule, and a server keeps its use of interest. Over the
// release alone, with its rows' statuses fed by hand and the clock faked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { endableClientRef } from '@shared/ipc/client';
import { EngineSessionStatusSchema, type EngineSessionStatus } from '@shared/engine/status';
import { ATTENTION_GRACE_MS, IdleRelease, type IdleReleasePolicy } from './idle-release';
import type { EngineSession } from './session';

const IDLE = 15 * 60_000;
const T0 = new Date('2026-12-02T10:00:00.000Z');
const LAPTOP: IdleReleasePolicy = { idleMs: IDLE, active: true, byAttention: true };
const SERVER: IdleReleasePolicy = { idleMs: IDLE, active: true }; // a server's use of interest is unchanged

function status(appSessionId: string, over: Partial<EngineSessionStatus> = {}): EngineSessionStatus {
  return EngineSessionStatusSchema.parse({
    appSessionId, engineSessionId: null, pid: 100, launchId: 'L1', launchedAt: T0.toISOString(), taskListId: null, cwd: '/w', pendingPlan: null,
    process: 'ready', exit: null, engineState: 'idle', activity: null, turn: null, model: { requested: null, resolved: null }, effort: null,
    permissionMode: { requested: 'default', effective: 'default', refusal: null }, prePlanMode: null,
    gateway: { mode: 'gateway', baseUrl: null, verified: 'routed', autoModeServer: 'unknown', localLane: null },
    subagentModel: null, modelOverrides: {}, engineVersion: '2.1.309', fileCheckpointing: true, bin: '/b/claude', fastMode: { state: null, disabledReason: null },
    plugins: [], pluginErrors: [], pluginWarnings: [], pluginsObservedAt: null, backgroundTasks: [], grants: [], mcpServers: [], heldPeerMessages: [], pendingRequests: 0,
    queue: { length: 0, paused: false }, keepAlive: [], busy: false, lastUsedAt: T0.toISOString(),
    memory: { rssKiB: 100_000, treeRssKiB: 400_000, sampledAt: T0.toISOString() }, journalPath: '/j', hostHooks: [], lastEventSeq: 7,
    trust: { attested: false, recorded: null }, ...over,
  });
}

function harness(policy: IdleReleasePolicy = LAPTOP) {
  const statuses = new Map<EngineSession, EngineSessionStatus>();
  const released: string[] = [];
  const release = new IdleRelease({
    current: (session) => statuses.get(session) ?? null,
    stateful: () => new Set(),
    log: () => {},
    release: (session) => (released.push(statuses.get(session)!.appSessionId), true),
  });
  release.setPolicy(policy);
  const sessions = new Map<string, EngineSession>();
  // A ready, idle row: its clock starts now
  const live = (id: string, over: Partial<EngineSessionStatus> = {}) => {
    const session = sessions.get(id) ?? ({ id } as unknown as EngineSession);
    sessions.set(id, session);
    statuses.set(session, status(id, over));
    release.track(session, statuses.get(session)!);
  };
  return { release, released, live };
}

const ids = (...list: string[]) => list as AppSessionId[];
const minutes = (n: number) => vi.advanceTimersByTimeAsync(n * 60_000);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the idle release on a laptop (perf-under-load M14)', () => {
  it('attended past its idle time, it is due two minutes after attention ends, its clock not restarted', async () => {
    const h = harness();
    const app = endableClientRef('app');
    h.live('a');
    h.release.setInterest(app, ids('a'), { shown: ids('a'), attended: ids('a') });
    await minutes(60); // read for an hour after its last turn
    h.release.setInterest(app, ids('a'), { shown: [], attended: [] }); // looked away
    await vi.advanceTimersByTimeAsync(ATTENTION_GRACE_MS - 1);
    expect(h.released).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.released).toEqual(['a']);
  });

  it('attended for a moment, it is due at its own idle time: looking does not buy another fifteen minutes', async () => {
    const h = harness();
    const app = endableClientRef('app');
    h.live('a');
    await minutes(5);
    h.release.setInterest(app, ids('a'), { attended: ids('a') });
    await minutes(1);
    h.release.setInterest(app, ids('a'), { attended: [] });
    await vi.advanceTimersByTimeAsync(9 * 60_000 - 1);
    expect(h.released).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.released).toEqual(['a']); // at idleSince + 15 minutes
  });

  it('a session held by one holder’s whole set is held whatever another holder attends', async () => {
    const h = harness();
    h.release.setInterest(endableClientRef('older-app'), ids('a'));
    h.release.setInterest(endableClientRef('app'), ids('a', 'b'), { attended: [] });
    h.live('a');
    h.live('b');
    await minutes(15);
    expect(h.released).toEqual(['b']);
  });
});

describe('the idle release on a server (perf-under-load M14: unchanged)', () => {
  it('interest holds a row whether or not the holder names attended sessions', async () => {
    const h = harness(SERVER);
    const app = endableClientRef('app');
    h.release.setInterest(app, ids('a'), { attended: [] });
    h.live('a');
    await minutes(10 * 15);
    expect(h.released).toEqual([]);
    h.release.setInterest(app, [], { attended: [] });
    await vi.advanceTimersByTimeAsync(IDLE);
    expect(h.released).toEqual(['a']); // its interest's end restarted the clock, as before
  });
});
