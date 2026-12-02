// The idle release keyed on attention (perf-under-load M14: docs/doperpowers/specs/2026-12-02-perf-under-load-design.md,
// Design §3, Interfaces §G): on a laptop interest no longer holds a row, the attended session is deferred and not
// restarted, a holder that names no attended set keeps today's rule, and a server keeps its use of interest. Over the
// release alone, with its rows' statuses fed by hand and the clock faked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { endableClientRef } from '@shared/ipc/client';
import { EngineSessionStatusSchema, type EngineSessionStatus } from '@shared/engine/status';
import { ATTENTION_GRACE_MS, attentionGraceMs, IdleRelease, type IdleReleasePolicy } from './idle-release';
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

function harness(policy: IdleReleasePolicy = LAPTOP, stateful: readonly string[] = [], prestarts: ReadonlySet<string> = new Set()) {
  const statuses = new Map<EngineSession, EngineSessionStatus>();
  const released: string[] = [];
  const release = new IdleRelease({
    current: (session) => statuses.get(session) ?? null,
    stateful: () => new Set(stateful),
    log: () => {},
    release: (session) => (released.push(statuses.get(session)!.appSessionId), true),
    prestart: (id) => prestarts.has(id), // the panel's F1: a New chat's hidden row, by its id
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
  return { release, released, live, sessions };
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
  it('a row in a tab strip that nobody attends is due after the idle time: interest no longer holds it', async () => {
    const h = harness();
    const app = endableClientRef('app');
    h.release.setInterest(app, ids('a', 'b'), { shown: ids('b'), attended: [] });
    h.live('a');
    h.live('b'); // shown in a window without focus: not attended
    await minutes(15);
    expect(h.released.sort()).toEqual(['a', 'b']);
  });

  it('an attended row is never due while it stays attended', async () => {
    const h = harness();
    h.release.setInterest(endableClientRef('app'), ids('a'), { shown: ids('a'), attended: ids('a') });
    h.live('a');
    await minutes(10 * 15);
    expect(h.released).toEqual([]);
    expect(h.release.held('a' as AppSessionId)).toBe(true);
  });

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
    expect(ATTENTION_GRACE_MS).toBe(2 * 60_000);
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

  it('attention ending close to the idle time is due at the end of attention plus the grace', async () => {
    const h = harness();
    const app = endableClientRef('app');
    h.live('a');
    h.release.setInterest(app, ids('a'), { attended: ids('a') });
    await minutes(14);
    h.release.setInterest(app, ids('a'), { attended: [] });
    await minutes(1); // its 15 minutes are up, the grace is not
    expect(h.released).toEqual([]);
    await minutes(1);
    expect(h.released).toEqual(['a']);
  });

  it('the attending holder gone ends its attention: the grace applies', async () => {
    const h = harness();
    const app = endableClientRef('app');
    h.live('a');
    h.release.setInterest(app, ids('a'), { attended: ids('a') });
    await minutes(30);
    app.end();
    await vi.advanceTimersByTimeAsync(ATTENTION_GRACE_MS);
    expect(h.released).toEqual(['a']);
  });

  it('a holder that sends no attended set keeps today’s rule: nothing it holds is released, and its end restarts the clock', async () => {
    const h = harness();
    const older = endableClientRef('older-app');
    h.release.setInterest(older, ids('a'));
    h.live('a');
    await minutes(10 * 15);
    expect(h.released).toEqual([]);
    expect(h.release.held('a' as AppSessionId)).toBe(true);
    h.release.setInterest(older, []);
    await vi.advanceTimersByTimeAsync(IDLE - 1);
    expect(h.released).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.released).toEqual(['a']);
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

  it('the Keep mark, a hard reason and a stateful server still hold a row nobody attends', async () => {
    const h = harness(LAPTOP, ['plugin:twin:srv']);
    h.release.setInterest(endableClientRef('app'), ids('k', 'q', 's', 'p'), { attended: [] });
    h.live('k', { kept: true });
    h.live('q', { queue: { length: 1, paused: false } });
    h.live('s', { mcpServers: [{ name: 'plugin:twin:srv', status: 'connected', source: 'plugin' }] });
    h.live('p', { pendingRequests: 1 });
    await minutes(10 * 15);
    expect(h.released).toEqual([]);
  });

  it('under an armed exit-when-idle attention is ignored as interest is', async () => {
    const h = harness();
    h.release.setInterest(endableClientRef('app'), ids('a'), { attended: ids('a') });
    h.live('a');
    h.release.setPolicy({ ...LAPTOP, ignoreInterest: true });
    expect(h.release.held('a' as AppSessionId)).toBe(false);
    await minutes(15);
    expect(h.released).toEqual(['a']);
  });

  it('the reap’s read holds a row that became attended, and not one only in the tab strip', () => {
    const h = harness();
    const app = endableClientRef('app');
    h.release.setInterest(app, ids('a', 'b'), { attended: ids('a') });
    expect(h.release.held('a' as AppSessionId)).toBe(true);
    expect(h.release.held('b' as AppSessionId)).toBe(false);
  });

  it('keeps each holder’s shown set for its readers; a holder that sends none shows its whole set', () => {
    const h = harness();
    h.release.setInterest(endableClientRef('app'), ids('a', 'b'), { shown: ids('a'), attended: [] });
    h.release.setInterest(endableClientRef('older-app'), ids('c'));
    expect([...h.release.shownUnion()].sort()).toEqual(['a', 'c']);
    expect([...h.release.interestUnion()].sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('the attention’s grace', () => {
  it('is two minutes, shortened by MAWS_E2E_ATTENTION_GRACE_MS only under MAWS_E2E', () => {
    expect(attentionGraceMs({})).toBe(ATTENTION_GRACE_MS);
    expect(attentionGraceMs({ MAWS_E2E_ATTENTION_GRACE_MS: '1000' })).toBe(ATTENTION_GRACE_MS);
    expect(attentionGraceMs({ MAWS_E2E: '1', MAWS_E2E_ATTENTION_GRACE_MS: '1000' })).toBe(1_000);
    expect(attentionGraceMs({ MAWS_E2E: '1', MAWS_E2E_ATTENTION_GRACE_MS: '1.5' })).toBe(ATTENTION_GRACE_MS);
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

// M14's confirming review: a tab's close is kept only for a New chat's hidden row the release tracks, and only while it
// does; every other id that leaves the window's sets leaves nothing behind
describe('the close of a New chat tab (perf-under-load M14)', () => {
  const closes = (h: ReturnType<typeof harness>) => (h.release as unknown as { openEnded: Map<string, number> }).openEnded;

  it('keeps no close for a tab that is no tracked prestart, and drops a prestart’s with its row', async () => {
    const h = harness(LAPTOP, [], new Set(['p']));
    const app = endableClientRef('app');
    h.live('p');
    h.release.setInterest(app, ids('p', 'x', 'y'), { attended: [] });
    h.release.setInterest(app, ids(), { attended: [] }); // every tab closed
    expect([...closes(h).keys()]).toEqual(['p']);
    h.release.track(h.sessions.get('p')!, { ...status('p'), process: 'exited' });
    expect(closes(h).size).toBe(0);
  });

  it('a prestart is due an idle time after its tab’s close, not before', async () => {
    const h = harness(LAPTOP, [], new Set(['p']));
    const app = endableClientRef('app');
    h.live('p');
    h.release.setInterest(app, ids('p'), { attended: [] });
    await minutes(20);
    expect(h.released).toEqual([]);
    h.release.setInterest(app, ids(), { attended: [] });
    await minutes(14);
    expect(h.released).toEqual([]);
    await minutes(1);
    expect(h.released).toEqual(['p']);
  });
});
