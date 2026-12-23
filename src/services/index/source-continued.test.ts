// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3 "When a fact is applied", M2): the
// session source decides when a continuation is applied. Fed one move's events and summaries in any order, the index
// ends with one record; it never names the successor without the registry's holder, and finds an old session that ran
// again. The engine host is scripted: its registry events are fired by hand, and its exact reads answer from `disk`.
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { ipcError } from '@shared/ipc/errors';
import { TRANSCRIPT_MISSING } from '@shared/ipc/schema/fs';
import type { CommandName, CommandResult, EventName, EventPayload } from '@shared/ipc/schema';
import { EngineSessionStatusSchema, type EngineSessionStatus } from '@shared/engine/status';
import { validateEventPayload } from '@shared/ipc/validate';
import type { Holder, TranscriptSummary } from '@shared/wire/store';
import { sessionIdFor, summary, tempDir } from '../../../test/support/index-fixture';
import { Index } from './index';
import { IndexSessionSource, type ReadModelWriter, type SourceHost } from './source';

type Listener = (payload: unknown) => void;
// A transcript on the scripted disk: its last `continued-in` row (null: none), and what follows an offset; `fail`, a file
// that is there but cannot be read now. A session with no file is refused as missing.
type File = { row: { successor: SessionId; at: number } | null; size: number; rowsFrom?: number; fail?: true };

const X = sessionIdFor(0x940_101);
const Y = sessionIdFor(0x940_102);
const Z = sessionIdFor(0x940_103);
const F = sessionIdFor(0x940_104);
const ROOT = '00000000-0000-4000-8000-0000000000cc' as MessageUuid;
const TERMINAL: Holder = { kind: 'terminal', pid: 4242 };
const CUSTODY: Holder = { kind: 'background_job', pid: null, jobId: Y.slice(0, 8) };
const WORKER: Holder = { kind: 'background_job', pid: 7777, jobId: Y.slice(0, 8) };
const NONE: Holder = { kind: 'none' };

const at = (sessionId: SessionId, over: Partial<TranscriptSummary> = {}) => summary({ sessionId, directory: '/nowhere/w', rootUuid: ROOT, birthtimeMs: 1_000, size: 300, ...over });
// a transcript whose `continued-in` row naming `to` is its last word
const moved = (sessionId: SessionId, to: SessionId, over: Partial<TranscriptSummary> = {}) => at(sessionId, { size: 500, continuedIn: to, continuedAt: 480, continuedThenWrote: false, ...over });

type Registry = { sessionId: SessionId; holder: Holder }[];
function scriptedHost(disk: Map<SessionId, File>, holders: Registry | Promise<Registry> = []) {
  const listeners = new Map<string, Set<Listener>>();
  const reads: { name: CommandName; sessionId: SessionId }[] = [];
  let readsHeld: Promise<void> | null = null; // the exact reads wait while it is out
  let older = false; // an engine host too old to know the exact reads (§8)
  const host: SourceHost = {
    dispatch: vi.fn(async (_owner, name, input) => {
      const ok = (value: unknown) => ({ ok: true, value }) as CommandResult<CommandName>;
      if (name === 'fs.scan') return ok({ projects: 0, sessions: 0, changed: 0, durationMs: 1 });
      if (name === 'fs.state') return ok({ configHome: '/cfg', watching: true, projects: 0, sessions: 0, bound: 0, followed: [], holders: (await holders).map((h) => ({ ...h, appSessionId: null })), lastScanAt: null, lastScan: null });
      if (name === 'fs.continuation' || name === 'fs.conversationPast') {
        const { sessionId, offset } = input as { sessionId: SessionId; offset?: number };
        reads.push({ name, sessionId });
        if (older) return { ok: false, error: ipcError('unknown_command', `unknown command: ${name}`) } as CommandResult<CommandName>;
        if (readsHeld !== null) await readsHeld;
        const file = disk.get(sessionId);
        if (file?.fail === true) return { ok: false, error: ipcError('internal', `EACCES reading ${sessionId}`) } as CommandResult<CommandName>;
        if (file === undefined) return { ok: false, error: ipcError('internal', `${TRANSCRIPT_MISSING} ${sessionId}`) } as CommandResult<CommandName>;
        if (name === 'fs.continuation') return ok(file.row);
        return ok({ rows: file.rowsFrom !== undefined && file.rowsFrom >= offset!, size: file.size });
      }
      return ok(undefined);
    }),
    onEvent: ((name: string, listener: Listener) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(listener);
      return () => listeners.get(name)!.delete(listener);
    }) as SourceHost['onEvent'],
    onState: () => () => {},
    onStreaming: () => () => {},
    snapshot: () => ({ state: 'ready', pid: 1, restarts: 0, revision: 1 }),
  };
  return {
    host,
    reads,
    // the exact reads asked from now on wait until the answer is released
    holdReads(): () => void {
      let release: () => void = () => {};
      readsHeld = new Promise((resolve) => (release = resolve));
      return () => {
        readsHeld = null;
        release();
      };
    },
    olderHost(): void {
      older = true;
    },
    fire<N extends EventName>(name: N, payload: EventPayload<N>) {
      const checked = validateEventPayload(name, payload);
      if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
      listeners.get(name)?.forEach((l) => l(checked.value));
    },
  };
}

// C3's status as its process table reports it (src/shared/engine/status.ts), validated (as source.test.ts builds it)
const status = (appSessionId: AppSessionId, over: Partial<EngineSessionStatus> = {}): EngineSessionStatus =>
  EngineSessionStatusSchema.parse({
    appSessionId, engineSessionId: null, pid: 42, launchId: 'L1', launchedAt: '2026-09-28T10:00:00.000Z', taskListId: null, cwd: '/x', pendingPlan: null,
    process: 'ready', exit: null, engineState: 'idle', activity: null, turn: null, model: { requested: null, resolved: 'claude-opus-5' }, effort: null,
    permissionMode: { requested: 'default', effective: 'default', refusal: null }, prePlanMode: null,
    gateway: { mode: 'gateway', baseUrl: 'http://127.0.0.1:8641', verified: 'routed', autoModeServer: 'enabled', localLane: null },
    subagentModel: null, modelOverrides: {}, engineVersion: '2.1.283', fileCheckpointing: true, bin: '/b/claude',
    fastMode: { state: null, disabledReason: null }, plugins: [], pluginErrors: [], pluginWarnings: [], pluginsObservedAt: null,
    backgroundTasks: [], grants: [], mcpServers: [], heldPeerMessages: [], pendingRequests: 0, queue: { length: 0, paused: false }, keepAlive: [], busy: false, lastUsedAt: '2026-09-28T10:00:00.000Z',
    memory: { rssKiB: null, treeRssKiB: null, sampledAt: null }, journalPath: '/j', hostHooks: [], lastEventSeq: 0, trust: { attested: false, recorded: null }, ...over,
  });

const writer: ReadModelWriter = { observeRecord: () => {}, observeRemoved: () => {}, observeProject: () => {}, observeProjectRemoved: () => {}, setDigest: () => {} };
const until = (check: () => void) => vi.waitFor(check, { timeout: 5_000, interval: 2 });
const settle = () => new Promise((resolve) => setTimeout(resolve, 15));

describe('the source continues a session', () => {
  let dir: ReturnType<typeof tempDir>;
  let index: Index;
  let source: IndexSessionSource | null;
  let stop: (() => void) | null;
  let announced: [SessionRecord, string][];
  let disk: Map<SessionId, File>;
  beforeEach(() => {
    dir = tempDir();
    index = new Index(join(dir.path, 'index.sqlite'));
    source = null;
    stop = null;
    announced = [];
    disk = new Map();
    index.sessions.onChange((record, cause) => announced.push([record, cause]));
  });
  afterEach(() => {
    stop?.();
    index.close();
    dir.dispose();
  });

  const s = () => index.sessions;
  const rows = () => s().list({ includeArchived: true });
  // A started source whose first sync has folded the registry (`holders`), so the registry has spoken.
  const begin = async (holders: Registry = [], successorHoldMs = 10_000) => {
    const fake = scriptedHost(disk, holders);
    source = new IndexSessionSource(index, fake.host, { emit: () => true, tickMs: 1, successorHoldMs, warmLinkedWorktrees: async () => {} });
    stop = source.start(writer);
    await until(() => expect(source!.holdersFolded()).toBe(true));
    return fake;
  };
  // A started source whose registry snapshot (`fs.state`) is answered only when `fold` is called, with what it is given.
  const beginUnfolded = async () => {
    let answer: (registry: Registry) => void = () => {};
    const fake = scriptedHost(disk, new Promise<Registry>((resolve) => (answer = resolve)));
    source = new IndexSessionSource(index, fake.host, { emit: () => true, tickMs: 1, successorHoldMs: 10_000, warmLinkedWorktrees: async () => {} });
    stop = source.start(writer);
    await settle();
    const fold = async (registry: Registry) => {
      answer(registry);
      await until(() => expect(source!.holdersFolded()).toBe(true));
      await settle();
    };
    return { fake, fold };
  };
  const discover = async (fake: ReturnType<typeof scriptedHost>, ...summaries: TranscriptSummary[]) => {
    for (const one of summaries) {
      if (!disk.has(one.sessionId)) disk.set(one.sessionId, { row: one.continuedIn === undefined ? null : { successor: one.continuedIn, at: one.continuedAt! }, size: one.size });
      fake.fire('fs.sessionChanged', { summary: one, appSessionId: null });
    }
    await until(() => expect(source!.discoveryApplied()).toBe(true));
    await settle();
  };
  const holder = async (fake: ReturnType<typeof scriptedHost>, sessionId: SessionId, held: Holder) => {
    fake.fire('fs.holderChanged', { sessionId, holder: held, appSessionId: null, registry: null, job: null });
    await settle();
  };
  const continued = async (fake: ReturnType<typeof scriptedHost>, from: SessionId, to: SessionId) => {
    fake.fire('fs.continued', { sessionId: from, successor: to, jobId: to.slice(0, 8) });
    await settle();
  };
  const ids = () => rows().map((r) => r.engineSessionId);

  describe('orders', () => {
    it.each([['X then Y'], ['Y then X']])('with no registry event, %s ends with one row naming Y', async (order) => {
      const fake = await begin();
      const pair = [moved(X, Y), at(Y, { birthtimeMs: 2_000 })];
      for (const one of order === 'X then Y' ? pair : [...pair].reverse()) await discover(fake, one);
      expect(ids()).toEqual([Y]);
      expect(rows()[0].continuedFrom).toEqual([X]);
      if (order === 'X then Y') expect(announced[0][0].appId).toBe(rows()[0].appId);
    });

    const chain = [moved(X, Y), moved(Y, Z, { birthtimeMs: 2_000 }), at(Z, { birthtimeMs: 3_000 })];
    // the three files are on disk before any is read (a move made while the app was closed, or a rebuilt index)
    const onDisk = () => {
      disk.set(X, { row: { successor: Y, at: 480 }, size: 500 });
      disk.set(Y, { row: { successor: Z, at: 480 }, size: 500 });
      disk.set(Z, { row: null, size: 300 });
    };
    it.each([
      ['Z, Y, X', [2, 1, 0]],
      ['Y, X, Z', [1, 0, 2]],
    ])('a chain X → Y → Z read %s, each in a batch of its own: one row at Z', async (_name, order) => {
      onDisk();
      const fake = await begin();
      for (const i of order) await discover(fake, chain[i]);
      expect(ids()).toEqual([Z]);
      const [row] = rows();
      expect(row.continuedFrom).toEqual([X, Y]);
      expect(s().getByEngineId(X)?.appId).toBe(row.appId);
      expect(s().getByEngineId(Y)?.appId).toBe(row.appId);
      expect(new Set(announced.map(([r]) => r.appId))).toEqual(new Set([row.appId])); // no other row was ever announced
    });

    it.each([
      ['Z, Y, X', [2, 1, 0]],
      ['X, Y, Z', [0, 1, 2]],
    ])('the same chain read %s with a pinned row for X from before: X\'s app id', async (_name, order) => {
      const pinned = s().upsertFromSummary(at(X)).record.appId;
      s().setPinned(pinned, true);
      onDisk();
      const fake = await begin();
      announced = [];
      for (const i of order) await discover(fake, chain[i]);
      expect(rows().map((r) => [r.appId, r.engineSessionId, r.pinned])).toEqual([[pinned, Z, true]]);
      expect(new Set(announced.map(([r]) => r.appId))).toEqual(new Set([pinned]));
    });
  });

  describe('a predecessor that already has a row', () => {
    it.each([['Y first'], ['X first']])('Y written while the app was closed, %s: one row, X\'s app id, Y never announced', async (order) => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      const fake = await begin();
      announced = [];
      const pair = [moved(X, Y), at(Y, { birthtimeMs: 2_000 })];
      if (order === 'Y first') {
        disk.set(X, { row: { successor: Y, at: 480 }, size: 500 }); // X's file holds the row its queued summary will show
        await discover(fake, pair[1]);
        await discover(fake, pair[0]);
      } else for (const one of pair) await discover(fake, one);
      expect(rows().map((r) => [r.appId, r.engineSessionId])).toEqual([[own, Y]]);
      expect(announced.every(([r]) => r.appId === own)).toBe(true);
    });

    it('a new transcript with X\'s root that X does not continue into (a plain fork) gets its own row', async () => {
      s().upsertFromSummary(at(X));
      const fake = await begin();
      disk.set(X, { row: null, size: 300 });
      await discover(fake, at(F, { birthtimeMs: 2_000 }));
      expect(ids().sort()).toEqual([X, F].sort());
    });
  });

  describe('no second row', () => {
    it('with X held and its fact waiting, Y\'s summary makes no row and announces nothing; Y held then re-points and applies it in one announcement', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      const fake = await begin([{ sessionId: X, holder: TERMINAL }]);
      await discover(fake, moved(X, Y));
      announced = [];
      await discover(fake, at(Y, { size: 2_000, birthtimeMs: 2_000 }));
      expect(announced).toEqual([]);
      expect(ids()).toEqual([X]);
      await holder(fake, Y, WORKER);
      expect(announced).toHaveLength(1);
      expect(announced[0][0]).toMatchObject({ appId: own, engineSessionId: Y, holder: WORKER, continuedFrom: [X] });
      expect(s().summaryOf(own)).toMatchObject({ sessionId: Y, size: 2_000 }); // phase 2 in the same transaction
    });

    it('with the hold run out first, Y\'s summary makes a row and the two stay two', async () => {
      s().upsertFromSummary(at(X));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const fake = await begin([{ sessionId: X, holder: TERMINAL }], 30);
      await discover(fake, moved(X, Y));
      await discover(fake, at(Y, { birthtimeMs: 2_000 }));
      await until(() => expect(ids().sort()).toEqual([X, Y].sort()));
      await holder(fake, Y, WORKER);
      expect(ids().sort()).toEqual([X, Y].sort());
      expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([`[index] ${X} continues in ${Y}, and both have rows: kept as two`]);
      warn.mockRestore();
    });
  });

  describe('when a fact is applied', () => {
    it('X\'s summary with Y neither held nor on disk continues nothing; Y\'s holder later continues it', async () => {
      s().upsertFromSummary(at(X));
      const fake = await begin();
      await discover(fake, moved(X, Y));
      expect(ids()).toEqual([X]);
      await holder(fake, Y, CUSTODY);
      expect(rows()).toMatchObject([{ engineSessionId: Y, holder: CUSTODY, continuedFrom: [X] }]);
    });

    it('Y\'s summary while X is held continues nothing until X\'s holder ends', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      const fake = await begin([{ sessionId: X, holder: TERMINAL }]);
      await discover(fake, moved(X, Y), at(Y, { birthtimeMs: 2_000 }));
      expect(ids()).toEqual([X]);
      await holder(fake, X, NONE);
      expect(rows().map((r) => [r.appId, r.engineSessionId, r.holder])).toEqual([[own, Y, NONE]]);
    });

    // A7's index half: over orders of one move's events (the registry's own order kept, its snapshot at the source's
    // start between two of its reads, the two summaries anywhere), each announced record names X with X's holder, or the
    // successor with a holder the registry had reported for it by then. The source starts cold: X's row keeps the holder
    // its last run saw, and the registry speaks only at the snapshot. The decision on `fs.continued` reads X's file, and
    // the events after it arrive while those reads are out. Custody, `fs.continued` and X's `none` are one read's (§2,
    // "The order of events within one recompute"), so no snapshot falls between them. The seven are the ways the move is
    // met: live with the summaries last, before the worker or before the registry; a summary landing while the reads are
    // out; and the source started before, within or after the move.
    const orders: string[][] = [
      ['snapshot', 'custody', 'continued', 'X none', 'worker', 'X summary', 'Y summary'],
      ['snapshot', 'custody', 'continued', 'X none', 'Y summary', 'X summary', 'worker'],
      ['snapshot', 'Y summary', 'X summary', 'custody', 'continued', 'X none', 'worker'],
      ['X summary', 'snapshot', 'custody', 'continued', 'Y summary', 'X none', 'worker'],
      ['custody', 'continued', 'X none', 'snapshot', 'Y summary', 'X summary', 'worker'],
      ['Y summary', 'custody', 'continued', 'X none', 'worker', 'snapshot', 'X summary'],
      ['X summary', 'Y summary', 'custody', 'continued', 'X none', 'worker', 'snapshot'],
    ];
    it.each(orders.map((order) => [order.join(', '), order] as const))('one move\'s events in the order %s', async (_name, order) => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      s().setHolder(X, TERMINAL); // as the last run left it
      disk.set(X, { row: { successor: Y, at: 480 }, size: 500 });
      const live = new Map<SessionId, Holder>([[X, TERMINAL]]); // the registry as it stands
      const reportedY = new Set<string>(); // what it has reported for Y so far
      const seen: { engineSessionId: SessionId | null; holder: Holder; reportedY: string[] }[] = [];
      index.sessions.onChange((record) => seen.push({ engineSessionId: record.engineSessionId, holder: record.holder, reportedY: [...reportedY] }));
      const { fake, fold } = await beginUnfolded();
      let release: (() => void) | null = null;
      const answer = async () => {
        release?.();
        release = null;
        await settle();
      };
      for (const step of order) {
        if (step === 'snapshot') {
          const snapshot = [...live].map(([sessionId, holder]) => ({ sessionId, holder }));
          if (release === null) await fold(snapshot);
          else {
            void fold(snapshot); // folded once the decision is in
            await settle(); // its answer reaches the source before the registry's next event
          }
        }
        if (step === 'custody') {
          live.set(Y, CUSTODY);
          reportedY.add(JSON.stringify(CUSTODY));
          await holder(fake, Y, CUSTODY);
        }
        if (step === 'continued') {
          release = fake.holdReads();
          await continued(fake, X, Y);
        }
        if (step === 'X none') {
          live.delete(X);
          await holder(fake, X, NONE);
        }
        if (step === 'worker') {
          live.set(Y, WORKER);
          reportedY.add(JSON.stringify(WORKER));
          await holder(fake, Y, WORKER);
        }
        if (step === 'X summary') {
          await answer();
          await discover(fake, moved(X, Y));
        }
        if (step === 'Y summary') {
          await answer();
          await discover(fake, at(Y, { size: 2_000, birthtimeMs: 2_000 }));
        }
      }
      await answer();
      await until(() => expect(source!.holdersFolded()).toBe(true));
      await settle();

      for (const record of seen) {
        if (record.engineSessionId === Y) expect(record.reportedY).toContain(JSON.stringify(record.holder));
        else expect(record).toMatchObject({ engineSessionId: X, holder: TERMINAL });
      }
      expect(rows().map((r) => [r.appId, r.engineSessionId, r.holder])).toEqual([[own, Y, WORKER]]);
      expect(s().summaryOf(own)?.sessionId).toBe(Y);
    });
  });

  // M3 (§4, "The chain reaches the host at a cold start too"): what a binding carries beyond its pair goes to the host on
  // fs.bind and on fs.scan's known alike.
  describe('the binding sent to the host', () => {
    const sent = (fake: ReturnType<typeof scriptedHost>, name: 'fs.bind' | 'fs.scan') =>
      vi.mocked(fake.host.dispatch).mock.calls.filter(([, called]) => called === name).map(([, , input]) => input as { bindings?: unknown[]; known?: unknown[] });
    const binds = (fake: ReturnType<typeof scriptedHost>) => sent(fake, 'fs.bind').flatMap((input) => input.bindings ?? []);

    it('fs.bind carries runsAs in phase 1, then the chain\'s earlier id once the successor\'s transcript is bound', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      const fake = await begin([{ sessionId: X, holder: TERMINAL }]);
      disk.set(X, { row: null, size: 300 });
      await holder(fake, Y, CUSTODY);
      await continued(fake, X, Y);
      await holder(fake, X, NONE);
      await until(() => expect(binds(fake)).toContainEqual({ sessionId: X, appSessionId: own, runsAs: Y }));
      disk.set(X, { row: { successor: Y, at: 480 }, size: 500 });
      await discover(fake, moved(X, Y), at(Y, { birthtimeMs: 2_000 }));
      await until(() => expect(binds(fake).at(-1)).toEqual({ sessionId: Y, appSessionId: own, earlier: [X] }));
    });

    // The review of M3: the sync's scan must not carry a chain older than a bind already sent. A join recorded while the
    // sync's bare bind is out reaches the host on fs.bind at once; the scan that follows carries it too.
    it('a chain changed while the sync\'s bare bind is out: the scan after it carries the new chain', async () => {
      const launched = s().createForLaunch({ directory: '/nowhere/w', additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode: { requested: 'default', effective: 'default', refusal: null } }).record;
      s().bindEngineId(launched.appId, F); // bound, no transcript yet: the sync binds it bare before its scan
      const own = s().upsertFromSummary(at(Y)).record.appId;
      const fake = scriptedHost(disk, []);
      const answer = vi.mocked(fake.host.dispatch).getMockImplementation()!;
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      let first = true;
      vi.mocked(fake.host.dispatch).mockImplementation(async (owner, name, input) => {
        if (name === 'fs.bind' && first) {
          first = false;
          await held;
        }
        return answer(owner, name, input);
      });
      source = new IndexSessionSource(index, fake.host, { emit: () => true, tickMs: 1, successorHoldMs: 10_000, warmLinkedWorktrees: async () => {} });
      stop = source.start(writer);
      await until(() => expect(sent(fake, 'fs.bind')).toHaveLength(1)); // the bare bind, out
      expect(s().continueSession(X, Y, 'transcript', { summary: moved(X, Y) })).toEqual({ outcome: 'recorded', appId: own });
      await until(() => expect(binds(fake)).toContainEqual({ sessionId: Y, appSessionId: own, earlier: [X] }));
      release();
      await until(() => expect(source!.holdersFolded()).toBe(true));
      const known = sent(fake, 'fs.scan')[0]!.known as { sessionId: SessionId; earlier?: SessionId[] }[];
      expect(known.find((entry) => entry.sessionId === Y)).toMatchObject({ appSessionId: own, earlier: [X] });
    });

    it('a sync\'s known entry carries the same: a restart in phase 2 and in phase 1', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      s().continueSession(X, Y, 'registry');
      const phase1 = await begin([{ sessionId: Y, holder: WORKER }]);
      expect(sent(phase1, 'fs.scan')[0]!.known).toContainEqual(expect.objectContaining({ sessionId: X, appSessionId: own, runsAs: Y }));
      expect(sent(phase1, 'fs.scan')[0]!.known).not.toContainEqual(expect.objectContaining({ earlier: expect.anything() }));
      stop!();
      s().upsertFromSummary(at(Y));
      const phase2 = await begin([{ sessionId: Y, holder: WORKER }]);
      const known = sent(phase2, 'fs.scan')[0]!.known as { sessionId: SessionId; runsAs?: SessionId; earlier?: SessionId[] }[];
      expect(known.find((entry) => entry.sessionId === Y)).toMatchObject({ appSessionId: own, earlier: [X] });
      expect(known.find((entry) => entry.sessionId === Y)!.runsAs).toBeUndefined();
    });
  });

  describe('a dead successor', () => {
    it('a holder ending before Y has a transcript undoes the continuation: the row is X\'s again with X\'s remembered holder', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      const fake = await begin();
      await holder(fake, X, CUSTODY); // X in custody while nothing names Y
      await holder(fake, Y, CUSTODY);
      await discover(fake, moved(X, Y));
      expect(rows()).toMatchObject([{ engineSessionId: Y }]);
      await holder(fake, Y, NONE);
      expect(rows().map((r) => [r.appId, r.engineSessionId, r.holder])).toEqual([[own, X, CUSTODY]]);
      expect(rows()[0].continuedFrom).toBeUndefined();
      // the fact waits again: the job running again joins it
      await holder(fake, Y, WORKER);
      expect(rows()).toMatchObject([{ appId: own, engineSessionId: Y, holder: WORKER }]);
    });

    it('a fact that waited when the app quit is applied after a restart once its successor is held', async () => {
      const own = s().upsertFromSummary(moved(X, Y)).record.appId; // stored before the quit, Y never held then
      const fake = await begin();
      expect(ids()).toEqual([X]);
      await holder(fake, Y, WORKER);
      expect(rows()).toMatchObject([{ appId: own, engineSessionId: Y, continuedFrom: [X] }]);
    });
  });

  describe('an old session resumed while the app was closed', () => {
    const phase2 = async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      s().continueSession(X, Y, 'registry', { seamAt: 480, clearTo: 500 });
      s().upsertFromSummary(at(Y, { birthtimeMs: 2_000 }));
      const fake = await begin();
      announced = [];
      return { own, fake };
    };

    it('a conversation row appended past the seam: X is a row of its own holding it, and the edge apart', async () => {
      const { own, fake } = await phase2();
      await discover(fake, moved(X, Y, { size: 900, continuedThenWrote: true, lastAssistantText: 'a new turn' }));
      const x = s().getByEngineId(X)!;
      expect(x.appId).not.toBe(own);
      expect(s().summaryOf(x.appId)).toMatchObject({ size: 900, lastAssistantText: 'a new turn' });
      expect(s().continuation(X, Y)).toMatchObject({ state: 'apart' });
      expect(s().get(own)).toMatchObject({ engineSessionId: Y });
      expect(s().get(own)!.continuedFrom).toBeUndefined();
    });

    it('the same when the appended row is 150 KiB and the summary shows no continuation: the exact read decides', async () => {
      const { own, fake } = await phase2();
      disk.set(X, { row: { successor: Y, at: 480 }, size: 154_000, rowsFrom: 600 }); // a 150 KiB conversation row past clear_to
      await discover(fake, at(X, { size: 154_000, lastAssistantText: 'a large turn' }));
      expect(fake.reads.filter((r) => r.sessionId === X).map((r) => r.name)).toEqual(['fs.continuation', 'fs.conversationPast']);
      expect(s().getByEngineId(X)!.appId).not.toBe(own);
      expect(s().continuation(X, Y)?.state).toBe('apart');
    });

    it('a summary that adds only cost-state rows is ignored and moves clear_to', async () => {
      const { fake } = await phase2();
      await discover(fake, moved(X, Y, { size: 700 }));
      expect(announced).toEqual([]);
      expect(s().continuation(X, Y)).toMatchObject({ state: 'joined', clearTo: 700 });
      expect(ids()).toEqual([Y]);
    });

    it('a failed read decides nothing and is asked again at the next summary', async () => {
      const { fake } = await phase2();
      disk.delete(X);
      fake.fire('fs.sessionChanged', { summary: at(X, { size: 154_000 }), appSessionId: null });
      await until(() => expect(source!.discoveryApplied()).toBe(true));
      await settle();
      expect(ids()).toEqual([Y]);
      expect(s().continuation(X, Y)).toMatchObject({ state: 'joined', clearTo: 500 });
      disk.set(X, { row: { successor: Y, at: 480 }, size: 154_000 });
      await discover(fake, at(X, { size: 154_000 }));
      expect(s().continuation(X, Y)).toMatchObject({ state: 'joined', clearTo: 154_000 });
      expect(fake.reads.filter((r) => r.sessionId === X && r.name === 'fs.continuation')).toHaveLength(2);
    });

    it('a live process on X in phase 2 sets X apart: X is a row from its kept summary, drawn as a fork, and later summaries update it', async () => {
      const { own, fake } = await phase2();
      s().applySummary(moved(X, Y, { size: 520 })); // the summary its entry keeps
      await holder(fake, X, TERMINAL);
      const x = s().getByEngineId(X)!;
      expect(x).toMatchObject({ engineSessionId: X, holder: TERMINAL, lineage: { kind: 'fork', parentAppSessionId: own } });
      await discover(fake, moved(X, Y, { size: 900, continuedThenWrote: true }));
      expect(s().summaryOf(x.appId)?.size).toBe(900);
    });
  });

  describe('an edge from the registry', () => {
    it('X diverged after its row (its summary shows it): the edge is apart, X\'s row unchanged, and Y\'s summary makes its own row', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      const fake = await begin();
      await discover(fake, moved(X, Y, { continuedThenWrote: true, size: 900 }));
      await holder(fake, Y, WORKER);
      await continued(fake, X, Y);
      expect(s().continuation(X, Y)?.state).toBe('apart');
      expect(s().get(own)).toMatchObject({ engineSessionId: X });
      await discover(fake, at(Y, { birthtimeMs: 2_000 }));
      expect(ids().sort()).toEqual([X, Y].sort());
    });
  });

  // The panel's review of the branch (board 940): the registry's edge before X's row, a stale pair, answers that outlived
  // their round, and an old status replayed
  describe('the panel\'s review', () => {
    const move = (fake: ReturnType<typeof scriptedHost>) => {
      fake.fire('fs.holderChanged', { sessionId: Y, holder: WORKER, appSessionId: null, registry: null, job: null });
      fake.fire('fs.continued', { sessionId: X, successor: Y, jobId: Y.slice(0, 8) });
      fake.fire('fs.holderChanged', { sessionId: X, holder: NONE, appSessionId: null, registry: null, job: null });
    };

    // sweep#1: the seam is estimated at X's indexed size when the registry is faster than the row
    it('with no row naming Y in X yet, the rows of X\'s old turn past the estimate are no divergence; X\'s row then joins', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      const fake = await begin([{ sessionId: X, holder: TERMINAL }]);
      disk.set(X, { row: null, size: 300 });
      move(fake);
      await until(() => expect(rows().map((r) => [r.appId, r.engineSessionId])).toEqual([[own, Y]]));
      disk.set(X, { row: null, size: 450, rowsFrom: 320 }); // the old turn's last rows, past what the index had read
      await discover(fake, at(X, { size: 450 }));
      expect(s().continuation(X, Y)?.state).toBe('joined');
      expect(rows().map((r) => [r.appId, r.engineSessionId])).toEqual([[own, Y]]);
      disk.set(X, { row: { successor: Y, at: 480 }, size: 500, rowsFrom: 320 });
      await discover(fake, moved(X, Y));
      expect(s().continuation(X, Y)).toMatchObject({ state: 'joined', seamAt: 480, clearTo: 500 });
      await discover(fake, at(Y, { birthtimeMs: 2_000 }));
      expect(rows().map((r) => [r.appId, r.engineSessionId])).toEqual([[own, Y]]);
    });

    // scalpel-1#1
    it('a parked pair X → Y whose X ends with a row naming Z is refused: nothing re-pointed, nothing recorded', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      const fake = await begin([{ sessionId: X, holder: TERMINAL }]);
      disk.set(X, { row: { successor: Z, at: 480 }, size: 500 });
      move(fake);
      await until(() => expect(fake.reads.filter((r) => r.sessionId === X).map((r) => r.name)).toEqual(['fs.continuation', 'fs.conversationPast']));
      await settle();
      expect(s().continuation(X, Y)).toBeNull();
      expect(rows().map((r) => [r.appId, r.engineSessionId])).toEqual([[own, X]]);
    });

    // scalpel-5#2
    it('an exact read answers only the round that asked it: X read for a fork, then X moved, does not let Y make a row', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      const fake = await begin();
      disk.set(X, { row: null, size: 300 });
      await discover(fake, at(F, { birthtimeMs: 5_000 })); // a fork of X's root, born later: X is read and names nobody
      expect(fake.reads.filter((r) => r.sessionId === X && r.name === 'fs.continuation')).toHaveLength(1);
      disk.set(X, { row: { successor: Y, at: 480 }, size: 500 });
      disk.set(Y, { row: null, size: 300 });
      fake.fire('fs.sessionChanged', { summary: at(Y, { birthtimeMs: 3_000 }), appSessionId: null });
      fake.fire('fs.holderChanged', { sessionId: Y, holder: WORKER, appSessionId: null, registry: null, job: null }); // applies what it may first
      await until(() => expect(source!.discoveryApplied()).toBe(true));
      await settle();
      expect(s().getByEngineId(Y)?.appId).toBe(own);
      expect(rows().map((r) => r.engineSessionId).sort()).toEqual([F, Y].sort());
    });

    // scalpel-1#2
    it('a status of the old engine session, replayed at a reconnect, binds nothing: the record stays on its successor', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      s().continueSession(X, Y, 'registry', { holder: WORKER });
      s().upsertFromSummary(at(Y, { birthtimeMs: 2_000 }));
      const fake = await begin([{ sessionId: Y, holder: WORKER }]);
      fake.fire('session.status', { appSessionId: own, status: status(own, { engineSessionId: X, process: 'exited' }) });
      await settle();
      expect(rows().map((r) => [r.appId, r.engineSessionId, r.holder])).toEqual([[own, Y, WORKER]]);
      expect(s().continuation(X, Y)).toMatchObject({ state: 'joined', appId: own });
    });

    // the medium review of the panel fixes: the status passes before the queued summary that continues the record lands
    it('and one that arrives while the summary that continues the record is still queued binds nothing either', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      const fake = await begin([{ sessionId: Y, holder: WORKER }]);
      fake.fire('fs.sessionChanged', { summary: moved(X, Y), appSessionId: null }); // queued: the drain runs next turn
      fake.fire('session.status', { appSessionId: own, status: status(own, { engineSessionId: X, process: 'exited' }) });
      await until(() => expect(source!.discoveryApplied()).toBe(true));
      await settle();
      expect(rows().map((r) => [r.appId, r.engineSessionId, r.holder])).toEqual([[own, Y, WORKER]]);
      expect(s().continuation(X, Y)).toMatchObject({ state: 'joined', appId: own });
    });
  });

  describe('the ignored summary', () => {
    it('after phase 2, with Y\'s search job queued, a summary of X leaves it queued; a word only Y holds finds the session', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      s().continueSession(X, Y, 'registry');
      const fake = await begin();
      const ySummary = at(Y, { birthtimeMs: 2_000 });
      let release: () => void = () => {};
      const text = new Promise<void>((resolve) => (release = resolve));
      const dispatch = fake.host.dispatch;
      fake.host.dispatch = vi.fn(async (owner, name, input) => {
        if (name === 'fs.sessionText') {
          await text;
          const { sessionId } = input as { sessionId: SessionId };
          return { ok: true, value: { text: sessionId === Y ? 'only the successor says pelican' : 'the old one', cursor: null, size: ySummary.size, mtimeMs: ySummary.mtimeMs } } as CommandResult<CommandName>;
        }
        return dispatch(owner, name, input);
      }) as SourceHost['dispatch'];
      await discover(fake, ySummary);
      await discover(fake, moved(X, Y, { size: 700 }));
      release();
      await until(() => expect(index.sessionSearch.search('pelican').map((hit) => hit.appSessionId)).toEqual([own as AppSessionId]));
    });
  });

  // The review of M2: what a fact waits on, and what a read that is not answered settles
  describe('the evidence a fact waits on', () => {
    it('a newer summary of X that wrote past its row ends the fact waiting from it: Y held later re-points nothing', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      const fake = await begin();
      await discover(fake, moved(X, Y)); // Y neither held nor written: the fact waits
      expect(ids()).toEqual([X]);
      disk.set(X, { row: { successor: Y, at: 480 }, size: 900, rowsFrom: 600 });
      await discover(fake, moved(X, Y, { size: 900, continuedThenWrote: true }));
      await holder(fake, Y, WORKER);
      expect(rows().map((r) => [r.appId, r.engineSessionId])).toEqual([[own, X]]);
      expect(s().continuation(X, Y)).toBeNull();
    });

    it('X\'s transcript joins T(Y) by the same rule: while X is held its summary makes no row and joins nothing, and X\'s end joins it', async () => {
      const y = s().upsertFromSummary(at(Y, { birthtimeMs: 2_000 })).record.appId;
      const fake = await begin([{ sessionId: X, holder: TERMINAL }]);
      announced = [];
      await discover(fake, moved(X, Y));
      expect(s().continuation(X, Y)).toBeNull();
      expect(rows().map((r) => r.appId)).toEqual([y]);
      expect(announced).toEqual([]);
      await holder(fake, X, NONE);
      expect(s().continuation(X, Y)).toMatchObject({ state: 'joined', appId: y });
      expect(rows().map((r) => [r.appId, r.engineSessionId, r.continuedFrom])).toEqual([[y, Y, [X]]]);
    });

    it('a candidate whose read fails settles nothing: the new transcript makes no row, and its next summary, read again, joins', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      disk.set(X, { row: { successor: Y, at: 480 }, size: 500, fail: true }); // there, but not readable yet
      const fake = await begin();
      announced = [];
      await discover(fake, at(Y, { birthtimeMs: 2_000 }));
      expect(rows().map((r) => r.engineSessionId)).toEqual([X]);
      expect(announced).toEqual([]);
      disk.set(X, { row: { successor: Y, at: 480 }, size: 500 });
      await discover(fake, at(Y, { size: 400, birthtimeMs: 2_000 }));
      expect(rows().map((r) => [r.appId, r.engineSessionId])).toEqual([[own, Y]]);
      expect(s().summaryOf(own)?.size).toBe(400);
    });

    it('a summary of X past its window, grown by a 150 KiB turn, ends the fact waiting from it once X is read from the seam', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      const fake = await begin();
      await discover(fake, moved(X, Y)); // the fact waits
      const size = 150 * 1024 + 500;
      disk.set(X, { row: { successor: Y, at: 480 }, size, rowsFrom: 600 }); // a resumed X wrote a large turn
      await discover(fake, at(X, { size })); // its tail window no longer holds the row
      await holder(fake, Y, WORKER);
      expect(rows().map((r) => [r.appId, r.engineSessionId])).toEqual([[own, X]]);
      expect(s().continuation(X, Y)).toBeNull();
    });

    it('with an engine host too old to know the exact reads, a new transcript is a row of its own as before (§8)', async () => {
      s().upsertFromSummary(at(X));
      const fake = await begin();
      fake.olderHost();
      await discover(fake, at(Y, { birthtimeMs: 2_000 }));
      expect(ids().sort()).toEqual([X, Y].sort());
    });

    it('a removal is applied in the transcript\'s order: a summary queued before it that still owes a read is dropped, one after it stays', async () => {
      s().upsertFromSummary(at(X));
      disk.set(X, { row: null, size: 300 });
      const fake = await begin();
      const release = fake.holdReads();
      fake.fire('fs.sessionChanged', { summary: at(Y, { birthtimeMs: 2_000 }), appSessionId: null }); // owes X's read
      await settle();
      fake.fire('fs.sessionRemoved', { sessionId: Y, appSessionId: null });
      release();
      await until(() => expect(source!.discoveryApplied()).toBe(true));
      await settle();
      expect(ids()).toEqual([X]);
      await discover(fake, at(Y, { size: 600, birthtimeMs: 2_000 })); // the file back
      expect(s().getByEngineId(Y)).toMatchObject({ engineSessionId: Y, archived: false });
    });

    it('a re-point that fails leaves the fact and the successor\'s kept summary as they were, for the next try', async () => {
      const own = s().upsertFromSummary(at(X)).record.appId;
      const fake = await begin([{ sessionId: X, holder: TERMINAL }]);
      await discover(fake, moved(X, Y), at(Y, { size: 2_000, birthtimeMs: 2_000 })); // X held: Y's summary is kept
      const store = s();
      const real = store.applySummary.bind(store);
      let failed = false;
      vi.spyOn(store, 'applySummary').mockImplementation((one) => {
        if (one.sessionId === Y && !failed) {
          failed = true;
          throw new Error('disk I/O error');
        }
        return real(one);
      });
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      await holder(fake, Y, WORKER); // the re-point, rolled back
      expect(failed).toBe(true);
      expect(logged).toHaveBeenCalledWith('[index] fs.holderChanged could not be applied:', 'disk I/O error');
      expect(ids()).toEqual([X]);
      await holder(fake, X, NONE); // no new discovery: the fact and the kept summary are tried again
      expect(rows().map((r) => [r.appId, r.engineSessionId, r.holder])).toEqual([[own, Y, WORKER]]);
      expect(s().summaryOf(own)).toMatchObject({ sessionId: Y, size: 2_000 });
      logged.mockRestore();
      vi.mocked(store.applySummary).mockRestore();
    });
  });
});
