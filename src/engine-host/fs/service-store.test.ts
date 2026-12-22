// Stored transcript index (2026-12-19-stored-index-design.md, Acceptance 2–4). Real files and real follows;
// only a read's return is held, to land the other side of a race exactly while the first read is in flight.
import { atomicWriteChunks } from '@shared/fs/atomic-write';
import { EventEmitter } from 'node:events';
import { mkdir, readdir, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { FOLLOW_RECOVERED } from '@shared/graph/history-window';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { holdProbe, readProbe } from '@shared/perf/counters';
import { longTranscript, LONG_SESSION } from '../../../test/support/long-transcript';
import { oracleFollow } from '../../../test/support/oracle-follow';
import { StoreFixture } from '../../../test/support/store-fixture';
import { IndexStore, indexStoreDir, type StoreKey } from '../store/index-store';
import { Discovery } from './discovery';
import { FsFileReader, type Follow } from './follow';
import { FsService } from './service';
import { reportStore } from './stored-index';
import { TranscriptIndex } from './transcript-index';

// Inject a stuck canonicalization only for this transcript (or the fallback to its parent). The
// transcript itself remains readable, so neither a cold first read nor a tail should get stuck behind it.
const resolving = vi.hoisted(() => ({ path: '', calls: 0, parent: false, gate: undefined as Promise<string> | undefined }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return { ...fs, realpath: async (name: string, ...args: unknown[]) => {
    if (name === resolving.path) {
      resolving.calls++;
      if (resolving.parent) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      if (resolving.gate) return resolving.gate;
    }
    if (resolving.parent && name === dirname(resolving.path)) return resolving.gate;
    return Reflect.apply(fs.realpath, fs, [name, ...args]);
  } };
});

const ID = '11111111-1111-4111-8111-111111111111' as SessionId;
const APP = 'app-one' as AppSessionId;
const OTHER = 'app-two' as AppSessionId;
const row = (uuid: string, parentUuid: string | null, content = uuid, own = false) => JSON.stringify({
  type: 'user', uuid, parentUuid, cwd: '/work', timestamp: '2026-11-01T00:00:00.000Z',
  ...(own && { pid: process.pid, entrypoint: 'sdk-ts' }), message: { role: 'user', content },
});
const first = row('u1', null, 'private words');
type Emitted = { [N in EventName]: { name: N; payload: EventPayload<N> } }[EventName];

describe('the stored index through the service', () => {
  let fixture: StoreFixture;
  let service: FsService;
  let store: IndexStore;
  let path: string;
  let real: string;
  let said: Emitted[];
  let logs: string[];
  let probe: () => void;
  let reads: [number, number][];
  let release: (() => void) | undefined;
  let hold: ((offset: number) => Promise<void>) | undefined;
  let beforeStat: (() => Promise<void>) | undefined;
  const afterSuffix = () => {
    let stats = 0;
    const gate = new Promise<void>((resolve) => (release = resolve));
    return new Promise<void>((resolve) => {
      beforeStat = async () => {
        if (++stats !== 3) return; // S₀, the cut, then the stat after the suffix page was flushed
        beforeStat = undefined;
        resolve();
        await gate;
      };
    });
  };
  const key = (quiet = false): StoreKey => ({ path: real, sessionId: ID, role: quiet ? 'history' : 'events', agentId: null, parentToolUseId: null });
  const files = () => readdir(join(indexStoreDir(fixture.configHome), 'build'));
  const events = <N extends EventName>(name: N) => said.filter((event) => event.name === name).map((e) => e.payload as EventPayload<N>);
  const delivered = () => events('session.eventBatch').flatMap((batch) => batch.events);
  const follows = () => (service as unknown as { follows: Map<string, { follow: Follow }> }).follows;
  const loaded = () => readProbe()!.fields.wakes;
  const waitForRead = (from = 0) => {
    const gate = new Promise<void>((resolve) => (release = resolve));
    return new Promise<void>((resolve) => {
      hold = async (offset) => {
        if (offset < from) return;
        hold = undefined;
        resolve();
        await gate;
      };
    });
  };
  const start = async (owner = APP, shadow: boolean | 'oracle' = false, write?: typeof atomicWriteChunks) => {
    service?.stop();
    store = new IndexStore({ dir: indexStoreDir(fixture.configHome), buildId: 'build', platform: 'linux', floorBytes: 0, report: reportStore, write });
    service = new FsService({
      paths: fixture.paths, indexStore: store, storeMinBytes: 1, followShadow: shadow === true ? 'throw' : undefined, oracle: shadow === 'oracle' ? oracleFollow : undefined,
      log: (line) => void logs.push(line), watch: () => Object.assign(new EventEmitter(), { close: vi.fn() }),
      emit: (name, payload) => { said.push({ name, payload } as Emitted); return true; },
      holders: { ownPids: () => new Set([process.pid]) }, reconcileMs: 60_000, followStatMs: 60_000,
      openReader: (locate) => {
        const reader = new FsFileReader(locate);
        return {
          get path() { return reader.path; },
          stat: async () => {
            await beforeStat?.();
            return reader.stat();
          },
          read: async (offset, length) => {
            const bytes = await reader.read(offset, length);
            reads.push([offset, bytes.length]);
            await hold?.(offset);
            return bytes;
          },
        };
      },
    });
    await service.start();
    await service.bind([{ appSessionId: owner, sessionId: ID }]);
    await store.settled();
  };
  beforeEach(async () => {
    fixture = await StoreFixture.create();
    path = await fixture.addTranscript('/work', ID, [first]);
    real = await realpath(path);
    said = [];
    logs = [];
    reads = [];
    probe = holdProbe('ordinal');
    await start();
  });
  afterEach(async () => {
    release?.();
    release = hold = beforeStat = undefined;
    Object.assign(resolving, { path: '', calls: 0, parent: false, gate: undefined });
    service.stop();
    await store.settled();
    probe();
    vi.restoreAllMocks();
    await fixture.dispose();
  });
  const seed = async (quiet = false) => {
    const page = await service.eventsSnapshot(APP, null, {}, quiet);
    await store.settled();
    expect(store.lookup(key(quiet))?.appSessionId).toBe(APP);
    await service.unfollow(APP, null);
    said.length = reads.length = 0;
    return page;
  };

  it.each(['shadow', 'oracle'] as const)('%s cold starts never resolve a store key', async (mode) => {
    await start(APP, mode === 'shadow' ? true : 'oracle');
    resolving.path = path;
    const page = await service.eventsSnapshot(APP, null, { provisional: true });
    expect(page.complete).toBe(true);
    expect(resolving.calls).toBe(0);
    expect(readProbe()!.counters['fs.store.refused.' + mode]?.n).toBe(1);
    await store.settled();
    expect(await files()).toEqual([]);
  });

  it('an erase-only host with no build identity skips key resolution', async () => {
    service.stop();
    store = new IndexStore({ dir: indexStoreDir(fixture.configHome), buildId: null });
    service = new FsService({ paths: fixture.paths, indexStore: store, emit: () => true, watch: () => Object.assign(new EventEmitter(), { close: vi.fn() }) });
    await service.start();
    await service.bind([{ sessionId: ID, appSessionId: APP }]);
    resolving.path = path;
    expect((await service.eventsSnapshot(APP, null)).complete).toBe(true);
    expect(resolving.calls).toBe(0);
  });

  it.each(['provisional', 'quiet', 'parent'])('a stuck realpath leaves the %s open cold, counted and never stored', async (mode) => {
    resolving.path = path;
    resolving.parent = mode === 'parent';
    resolving.gate = new Promise<string>((resolve) => (release = () => resolve(real)));
    const read = vi.spyOn(store, 'read');
    const put = vi.spyOn(store, 'put');
    let complete = false;
    const pending = service.eventsSnapshot(APP, null, { provisional: mode === 'provisional' }, mode === 'quiet').then((page) => {
      complete = page.complete;
      return page;
    });
    try {
      await expect.poll(() => complete, { timeout: 1500 }).toBe(true);
      expect((await pending).events.map((event) => event.id)).toContain('u1');
      expect(resolving.calls).toBe(1); // the provisional path must not pay for a second attempt
      expect(readProbe()!.counters['fs.store.realpathTimeout']?.n).toBe(1);
    } finally {
      release!();
      await pending;
      await store.settled();
    }
    expect(read).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect(await files()).toEqual([]);
  });

  it('loads an unchanged event follow without a tail or prefix pass, reporting at the window commit', async () => {
    const page = await seed();
    const writes = readProbe()!.fields.storeWrites;
    expect(writes).toEqual([expect.objectContaining({ role: 'events', bytes: expect.any(Number), encodeMs: expect.any(Number), writeMs: expect.any(Number) })]);
    const waiting = waitForRead();
    const pending = service.eventsSnapshot(APP, null, { provisional: true });
    await waiting; // the first window's row, after the fast check
    expect(loaded()).toBeUndefined();
    expect(delivered()).toEqual([]);
    release!();
    await pending;
    await expect.poll(() => events('fs.followState').at(-1)?.state).toBe('following');
    expect(await service.eventsSnapshot(APP, null)).toEqual(page);
    const report = readProbe()!;
    expect(report.fields.wakes).toEqual([expect.objectContaining({ role: 'events', kind: 'load', cause: 'fast', usable: 'window', checkBytes: 0, suffixBytes: 0, prefixRowBytes: expect.any(Number), ms: expect.any(Number) })]);
    expect(report.counters['fs.store.tail']).toBeUndefined();
    expect(reads).not.toContainEqual([0, (await stat(path)).size]);
    expect(JSON.stringify([report.fields, writes])).not.toMatch(/private words|app-one|11111111|jsonl/);
  });

  it('a fast hint whose snapshot times out still answers provisionally from the tail before the cold read', async () => {
    await fixture.rewriteFile(path, longTranscript(40).map((line) => line.replaceAll(LONG_SESSION, ID)));
    service.stop();
    service = new FsService({ paths: fixture.paths, indexStore: store, storeMinBytes: 1, window: { soft: 16384, hard: 65536 }, tailRungs: [24576],
      emit: () => true, log: () => {}, watch: () => Object.assign(new EventEmitter(), { close: vi.fn() }) });
    await service.start();
    await service.bind([{ sessionId: ID, appSessionId: APP }]);
    const full = await seed();
    vi.spyOn(store, 'read').mockImplementationOnce(() => new Promise(() => {}));
    const page = await service.eventsSnapshot(APP, null, { provisional: true });
    expect(page.provisional).toBe(true);
    expect(page.events).toEqual(full.events);
    expect(readProbe()!.counters['fs.store.tail']?.n).toBe(1);
    expect((await service.eventsSnapshot(APP, null)).complete).toBe(true);
  });

  it('checks a grown prefix, folds only the suffix and writes its extended digest; no load is also a backfill', async () => {
    await seed(true);
    const end = (await stat(path)).size;
    const suffix = row('u2', 'u1');
    await fixture.appendLines(path, [suffix]);
    readProbe();
    const page = await service.eventsSnapshot(APP, null, {}, true);
    expect(page.events.map((event) => event.id)).toContain('u2');
    const report = readProbe()!;
    expect(report.fields.wakes).toEqual([expect.objectContaining({ role: 'history', kind: 'load', cause: 'checked', usable: 'answer', checkBytes: end, suffixBytes: suffix.length + 1 })]);
    expect(report.fields.backfills).toBeUndefined();
    await store.settled();
    expect(store.lookup(key(true))!.digest.segments.map((s) => s.start)).toEqual([0, end]);
  });

  it('ends a proactive show at the first successful prime, without waiting for a client page', async () => {
    const shown = new Set([APP]);
    let changed!: () => void;
    service.watchInterest({ set: () => new Set([APP]), shown: () => shown, onChange: (listener) => { changed = listener; return () => {}; } });
    await service.eventsSnapshot(APP, null, {}, true);
    await store.settled();
    shown.clear();
    changed();
    (service as unknown as { releaseUnwanted(now: number): void }).releaseUnwanted(Date.now() + 1_000_000);
    await expect.poll(() => service.evictDormant(APP)).toBe(1);
    const waiting = waitForRead();
    shown.add(APP);
    changed();
    await waiting;
    expect(loaded()).toBeUndefined();
    release!();
    await expect.poll(() => loaded()).toMatchObject([{ kind: 'load', cause: 'fast', usable: 'prime' }]);
  });

  // SI-5: what a drop costs the next show is what that show must parse, so the soft budget drops only what is cheap to show
  describe('the soft budget (SI-5)', () => {
    const SECOND = '33333333-3333-4333-8333-333333333333' as SessionId;
    const suffix = row('u2', 'u1', 'x'.repeat(4096));
    const budgets = () => service as unknown as { softBudget: number; softParse: number; indexBudget: number; releaseUnwanted(now: number): void; keepBudget(): void };
    const history = (app: AppSessionId) => [...(service as unknown as { follows: Map<string, { follow: Follow; quiet: boolean }> }).follows.values()].find((e) => e.quiet && e.follow.appSessionId === app)?.follow;
    const rest = (app: AppSessionId) => history(app)?.rest ?? 'dropped';
    // Two history follows, OTHER's the least recently used, both dormant with every budget wide open
    const dormantPair = async (before: () => Promise<void> = async () => {}) => {
      await fixture.addTranscript('/work', SECOND, [first.replaceAll(ID, SECOND)]);
      await service.scan([]);
      await service.bind([{ appSessionId: OTHER, sessionId: SECOND }]);
      const shown = new Set([APP, OTHER]);
      let changed!: () => void;
      service.watchInterest({ set: () => new Set([APP, OTHER]), shown: () => shown, onChange: (listener) => { changed = listener; return () => {}; } });
      await service.eventsSnapshot(OTHER, null, {}, true);
      await service.eventsSnapshot(APP, null, {}, true);
      await store.settled();
      await before();
      budgets().softParse = 1024;
      const hide = async (app: AppSessionId) => {
        shown.delete(app);
        changed();
        budgets().releaseUnwanted(Date.now() + 1_000_000);
        await expect.poll(() => rest(app)).toBe('dormant');
      };
      await hide(OTHER);
      await new Promise((resolve) => setTimeout(resolve, 5)); // a later usedAt
      await hide(APP);
      return { show: (app: AppSessionId) => { shown.add(app); changed(); } };
    };

    it('drops the index whose checkpoint covers it, though a less recently used one would have to be read again; its next show loads', async () => {
      const { show } = await dormantPair(async () => {
        await store.remove({ path: join(dirname(real), `${SECOND}.jsonl`), sessionId: SECOND, role: 'history', agentId: null, parentToolUseId: null }, 'refusal');
      });
      budgets().softParse = 1; // OTHER has no checkpoint, so any of its bytes is too much to parse again
      budgets().softBudget = 1;
      budgets().keepBudget();
      expect([rest(APP), rest(OTHER)]).toEqual(['dropped', 'dormant']);
      readProbe();
      show(APP);
      await expect.poll(() => loaded()).toMatchObject([{ role: 'history', kind: 'load', cause: 'fast', suffixBytes: 0 }]);
    });

    it('keeps an index that has read far past its checkpoint, until the hard budget', async () => {
      await dormantPair(async () => {
        await fixture.appendLines(path, [suffix]);
        await history(APP)!.poke();
      });
      expect(store.lookup(key(true))!.end).toBeLessThan((await stat(path)).size - 1024);
      budgets().softBudget = 1;
      budgets().keepBudget();
      expect([rest(APP), rest(OTHER)]).toEqual(['dormant', 'dropped']);
      budgets().indexBudget = 1;
      budgets().keepBudget();
      expect(rest(APP)).toBe('dropped');
    });

    it('counts no checkpoint while the store is off', async () => {
      await dormantPair();
      service.switchStore(false);
      budgets().softParse = 1;
      budgets().softBudget = 1;
      budgets().keepBudget();
      expect([rest(APP), rest(OTHER)]).toEqual(['dormant', 'dormant']);
    });

    it('drops nothing under the soft budget, and only the least recently used until it is met', async () => {
      await dormantPair();
      budgets().keepBudget();
      expect([rest(APP), rest(OTHER)]).toEqual(['dormant', 'dormant']);
      budgets().softBudget = Object.values(history(APP)!.indexReport()!.bytes).reduce((sum, bytes) => sum + bytes, 0);
      budgets().keepBudget();
      expect([rest(APP), rest(OTHER)]).toEqual(['dormant', 'dropped']);
    });
  });

  it('the runtime switch skips reads and writes until turned back on', async () => {
    await seed();
    service.switchStore(false);
    await store.settled();
    await fixture.appendLines(path, [row('next', 'u1')]);
    await service.eventsSnapshot(APP, null);
    await store.settled();
    expect(loaded()).toBeUndefined();
    await service.unfollow(APP, null);
    service.switchStore(true);
    await store.settled();
    await service.eventsSnapshot(APP, null, { provisional: true });
    await expect.poll(() => loaded()).toMatchObject([{ kind: 'load', cause: 'checked', suffixBytes: row('next', 'u1').length + 1 }]);
  });

  it.each(['repoint', 'displace'])('a reconnect scan stops the previous sender during the prefix check (%s)', async (via) => {
    const next = '22222222-2222-4222-8222-222222222222' as SessionId;
    await fixture.addTranscript('/work', next, [row('fresh', null)]);
    await service.scan([]);
    await seed();
    await fixture.appendLines(path, [row('old', 'u1')]);
    const waiting = waitForRead();
    const pending = service.eventsSnapshot(APP, null);
    await waiting;
    const binding = via === 'repoint' ? { appSessionId: APP, sessionId: next } : { appSessionId: OTHER, sessionId: ID };
    const scan = service.scan([{ ...binding, size: 0, mtimeMs: 0 }]);
    const stopped = events('fs.followState').at(-1)?.state;
    release!();
    const [page] = await Promise.all([pending, scan]);
    expect(stopped).toBe('stopped');
    expect(page.events).toEqual([]);
    if (via === 'repoint') {
      await expect.poll(() => delivered().filter((e) => e.kind === 'user.message')).toMatchObject([{ content: 'fresh' }]);
      expect((await service.eventsSnapshot(APP, null)).events.map((e) => e.id)).toContain('fresh');
    } else {
      expect(delivered()).toEqual([]);
      expect(service.state().followed).toEqual([]);
    }
  });

  it('a reconnect scan transfers a provisional request waiting on the SI-2 stat to the replacement sender', async () => {
    const next = '22222222-2222-4222-8222-222222222222' as SessionId;
    await fixture.addTranscript('/work', next, [row('fresh', null)]);
    await service.scan([]);
    await seed();
    let reached!: () => void;
    const waiting = new Promise<void>((resolve) => (reached = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    beforeStat = async () => { beforeStat = undefined; reached(); await gate; };
    const pending = service.eventsSnapshot(APP, null, { provisional: true });
    await waiting;
    const rebound = service.scan([{ sessionId: next, appSessionId: APP, size: 0, mtimeMs: 0 }]);
    release!();
    await rebound;
    expect(await pending).toMatchObject({ complete: false, events: [] });
    // No second request: the renderer is waiting for this sender's window and following.
    await expect.poll(() => events('fs.followState').at(-1)?.state).toBe('following');
    expect(delivered().filter((e) => e.kind === 'user.message')).toMatchObject([{ content: 'fresh' }]);
  });

  it('a resume unfollow during the SI-2 stat invalidates the old request even with the same binding', async () => {
    await seed();
    let reached!: () => void;
    const waiting = new Promise<void>((resolve) => (reached = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    beforeStat = async () => { beforeStat = undefined; reached(); await gate; };
    const pending = service.eventsSnapshot(APP, null, { provisional: true });
    await waiting;
    await service.unfollow(APP, null);
    release!();
    expect(await pending).toMatchObject({ complete: false, events: [] });
    expect(service.state().followed).toEqual([]);
    expect(delivered()).toEqual([]);
  });

  it('sweeps even after the initial listing failed and still reports that failure', async () => {
    await seed();
    await rm(path);
    const failure = new Error('listing failed');
    vi.spyOn(Discovery.prototype, 'list').mockRejectedValueOnce(failure);
    await expect(start()).rejects.toBe(failure);
    await store.settled();
    expect(await files()).toEqual([]);
  });

  it('uses the log if a history fault exhausted the shared IX-18 bound during the event store read', async () => {
    await seed();
    const read = store.read.bind(store);
    let reached!: () => void;
    const waiting = new Promise<void>((resolve) => (reached = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    vi.spyOn(store, 'read').mockImplementation(async (key, opts) => {
      const snapshot = await read(key, opts);
      if (key.role === 'events') { reached(); await gate; }
      return snapshot;
    });
    const event = service.eventsSnapshot(APP, null);
    await waiting;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const add = vi.spyOn(TranscriptIndex.prototype, 'add').mockImplementation(() => { throw new Error('fault'); });
    await service.eventsSnapshot(APP, null, {}, true);
    await expect.poll(() => readProbe()!.counters['fs.index.fallback']?.n).toBe(1);
    add.mockRestore();
    release!();
    expect((await event).events.map((e) => e.id)).toContain('u1');
    expect([...follows().values()].every(({ follow }) => follow.transcriptIndex === null)).toBe(true);
    await service.unfollow(APP, null);
    resolving.path = path;
    expect((await service.eventsSnapshot(APP, null)).complete).toBe(true);
    expect(resolving.calls).toBe(0); // both roles now know this transcript can only be followed indexless
  });

  it('a reload after a load invalidates the old checkpoint', async () => {
    await seed(true);
    await service.eventsSnapshot(APP, null, {}, true);
    await fixture.rewriteFile(path, [row('new', null)]);
    await [...follows().values()][0]!.follow.poke();
    await store.settled();
    expect(await files()).toEqual([]);
    expect(readProbe()!.counters['fs.store.deleted.refusal']?.n).toBe(1);
  });

  it('a holder gone during the absence gets the exit that was never in the checkpoint', async () => {
    await fixture.addRegistryRecord(process.pid, { sessionId: ID, kind: 'interactive' });
    const refresh = () => service.holdersNow({ sessionIds: [ID], directories: null });
    await refresh();
    expect((await seed()).events.some((e) => e.kind === 'process.exited')).toBe(false);
    await fixture.removeRegistryRecord(process.pid);
    await refresh();
    await service.eventsSnapshot(APP, null, { provisional: true });
    await expect.poll(() => delivered().filter((e) => e.kind === 'process.exited')).toHaveLength(1);
    expect(loaded()).toMatchObject([{ kind: 'load', cause: 'fast' }]);
  });

  it('a /clear moves A to Y before B binds X: both of A’s X roles go, including a write already underway', async () => {
    const next = '22222222-2222-4222-8222-222222222222' as SessionId;
    await fixture.addTranscript('/work', next, [row('fresh', null)]);
    let entered!: () => void;
    let pause = false;
    const writing = new Promise<void>((resolve) => (entered = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    await start(APP, false, async (file, chunks, commit) => {
      if (pause) { entered(); await gate; }
      return atomicWriteChunks(file, chunks, commit);
    });
    await seed();
    await seed(true);
    await fixture.appendLines(path, [row('append', 'u1')]);
    pause = true;
    await service.eventsSnapshot(APP, null, {}, true);
    await writing;
    await service.bind([{ appSessionId: APP, sessionId: next }]);
    await service.bind([{ appSessionId: OTHER, sessionId: ID }]);
    release!();
    await store.settled();
    expect(readProbe()!.counters['fs.store.put.fence']?.n).toBe(1);
    expect(await files()).toEqual([]);
  });

  it.each(['bind', 'scan'] as const)('loses both roles on a %s rebind before the new owner opens either, then forgets its new role', async (via) => {
    await seed();
    await seed(true);
    const binding = { appSessionId: OTHER, sessionId: ID };
    if (via === 'bind') await service.bind([binding]);
    else await service.scan([{ ...binding, size: 0, mtimeMs: 0 }]);
    await store.settled();
    expect(await files()).toEqual([]);
    await service.eventsSnapshot(OTHER, null);
    await store.settled();
    expect(store.lookup(key())?.appSessionId).toBe(OTHER);
    await service.purgeAppSession(OTHER);
    expect(await files()).toEqual([]);
  });

  it.each(['before', 'after'])('a rebind %s the first listing also purges checkpoints this host never opened', async (when) => {
    await seed();
    await seed(true);
    service.stop();
    store = new IndexStore({ dir: indexStoreDir(fixture.configHome), buildId: 'build', platform: 'linux', floorBytes: 0, report: reportStore });
    service = new FsService({ paths: fixture.paths, indexStore: store, emit: () => true, watch: () => Object.assign(new EventEmitter(), { close: vi.fn() }) });
    const started = service.start();
    if (when === 'after') await started;
    await service.bind([{ appSessionId: APP, sessionId: ID }]);
    if (when === 'before') await service.scan([{ appSessionId: OTHER, sessionId: ID, size: 0, mtimeMs: 0 }]);
    else await service.bind([{ appSessionId: OTHER, sessionId: ID }]);
    await started;
    await store.settled();
    expect(await files()).toEqual([]);
  });

  it('an unbound startup keeps the checkpoint for a subsequent binding to its owner', async () => {
    await seed();
    service.stop();
    store = new IndexStore({ dir: indexStoreDir(fixture.configHome), buildId: 'build', platform: 'linux', floorBytes: 0, report: reportStore });
    service = new FsService({ paths: fixture.paths, indexStore: store, emit: () => true, watch: () => Object.assign(new EventEmitter(), { close: vi.fn() }) });
    await service.start();
    await store.settled();
    expect(store.lookup(key())?.appSessionId).toBe(APP);
    expect(await store.read(key(), { owner: APP })).toBeNull(); // unknown is not permission to load
    await service.bind([{ sessionId: ID, appSessionId: APP }]);
    await service.eventsSnapshot(APP, null, { provisional: true });
    expect(loaded()).toMatchObject([{ kind: 'load', cause: 'fast' }]);
  });

  it('a sweep repairs a missed rebind after a transient stat failure dropped the catalog entry', async () => {
    await seed(true);
    await store.sweep(async () => { throw new Error('temporary'); });
    expect(store.lookup(key(true))).toBeNull();
    await service.bind([{ sessionId: ID, appSessionId: OTHER }]);
    await store.settled();
    expect(await files()).toHaveLength(1); // the catalog-only rebind could not see the file
    await store.sweep();
    expect(await files()).toEqual([]);
    expect(store.lookup(key(true))).toBeNull();
  });

  it('a displaced start cannot mistake the new owner’s valid checkpoint for a bad one', async () => {
    const read = store.read.bind(store);
    let reached!: () => void;
    const waiting = new Promise<void>((resolve) => (reached = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    vi.spyOn(store, 'read').mockImplementation(async (key, options) => {
      if (options?.owner === APP) { reached(); await gate; }
      return read(key, options);
    });
    const stale = service.eventsSnapshot(APP, null);
    await waiting;
    const changed = service.bind([{ sessionId: ID, appSessionId: OTHER }]);
    await service.eventsSnapshot(OTHER, null);
    await store.settled();
    expect(store.lookup(key())?.appSessionId).toBe(OTHER);
    release!();
    await Promise.all([changed, stale]);
    await store.settled();
    expect(store.lookup(key())?.appSessionId).toBe(OTHER);
    expect(await files()).toHaveLength(1);
  });

  it('rejects another owner on a fresh host before either role opens and does not load under shadow', async () => {
    await seed();
    await start(OTHER);
    expect(await files()).toEqual([]);
    expect(readProbe()!.counters['fs.store.deleted.rebound']?.n).toBe(1);
    await service.eventsSnapshot(OTHER, null);
    await store.settled();
    expect(store.lookup(key())?.appSessionId).toBe(OTHER);
    await start(OTHER, true);
    await service.eventsSnapshot(OTHER, null);
    expect(loaded()).toBeUndefined();
    expect(readProbe()!.counters['fs.store.refused.shadow']?.n).toBe(1);
  });

  it.each(['forget', 'listing'])('a %s during the read fences its late write, including the temp file', async (via) => {
    const waiting = waitForRead();
    const pending = service.eventsSnapshot(APP, null);
    await waiting;
    if (via === 'listing') {
      await rm(path);
      await service.scan([]);
      expect(events('fs.sessionRemoved')).toHaveLength(1);
    } else await service.purgeAppSession(APP);
    release!();
    await pending;
    await store.settled();
    expect(await files()).toEqual([]);
    expect(readProbe()!.counters['fs.store.put.fence']?.n).toBe(1);
  });

  it('reads a drifted load again with one tail, fresh workflow state and no index fault or restart charged', async () => {
    await seed();
    await fixture.addSidecar(ID, 'workflows/wf-one.json', { runId: 'wf-one', status: 'running', workflowProgress: [] });
    await writeFile(path, first.replace('private words', 'current words') + '\n');
    logs.length = 0;
    const waiting = waitForRead();
    const pending = service.eventsSnapshot(APP, null, { provisional: true });
    await waiting;
    expect(events('fs.followState')).toMatchObject([{ state: 'backfilling', chainLength: 0, leafUuid: null, gap: null, skippedLines: 0 }]);
    const current = [...follows().values()][0]!;
    await (service as unknown as { syncWorkflows(entry: unknown, run: null): Promise<void> }).syncWorkflows(current, null);
    expect(delivered()).toEqual([]);
    release!();
    await pending;
    await expect.poll(() => delivered().filter((event) => event.kind === 'workflow.progress')).toHaveLength(1);
    expect(events('fs.followState')).toContainEqual(expect.objectContaining({ state: 'stopped', message: FOLLOW_RECOVERED }));
    expect(delivered().filter((event) => event.kind === 'user.message')).toMatchObject([{ content: 'current words' }]);
    const report = readProbe()!;
    expect(report.counters['fs.store.tail']?.n).toBe(1);
    expect(report.counters['fs.store.readAgain.mismatch']?.n).toBe(1);
    expect(report.fields.wakes).toMatchObject([{ kind: 'rebuild', cause: 'store' }]);
    expect(report.counters['fs.index.fallback']).toBeUndefined();
    expect(logs.some((line) => line.includes('mismatch'))).toBe(true);
    expect(logs.join(' ')).not.toMatch(/app-one|private words|11111111|jsonl/);
  });

  it('carries the producer fence through a quiet read-again after a forget', async () => {
    await seed(true);
    await writeFile(path, first.replace('private words', 'current words') + '\n');
    const waiting = waitForRead();
    const pending = service.eventsSnapshot(APP, null, {}, true);
    await waiting;
    await service.purgeAppSession(APP);
    release!();
    await pending;
    await expect.poll(() => readProbe()!.counters['fs.store.put.fence']?.n).toBe(1);
    expect((await service.eventsSnapshot(APP, null, {}, true)).events.some((e) => e.kind === 'user.message' && e.content === 'current words')).toBe(true);
    expect(await files()).toEqual([]);
    expect(events('fs.followState')).toEqual([]);
  });

  it('an index fault in a loaded suffix takes IX-18 once with no second load', async () => {
    await seed(true);
    logs.length = 0;
    await fixture.appendLines(path, [row('u2', 'u1')]);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(TranscriptIndex.prototype, 'add').mockImplementationOnce(() => { throw new Error('test'); });
    await service.eventsSnapshot(APP, null, {}, true);
    await expect.poll(() => [...follows().values()][0]?.follow.backfillDone).toBe(true);
    expect((await service.eventsSnapshot(APP, null, {}, true)).events.map((e) => e.id)).toContain('u2');
    expect(loaded()).toMatchObject([{ kind: 'rebuild', cause: 'index-error' }]);
    expect(logs.join(' ')).not.toMatch(/app-one|11111111|jsonl/);
    expect(readProbe()!.counters['fs.index.fallback']).toBeUndefined();
  });

  it('discards the entire failed load, even after a suffix page was flushed', async () => {
    await seed();
    await fixture.appendLines(path, [row('suffix', 'u1')]);
    const waiting = afterSuffix();
    const pending = service.eventsSnapshot(APP, null);
    await waiting;
    expect(delivered()).toEqual([]);
    expect(events('fs.followState')).toMatchObject([{ state: 'backfilling', chainLength: 0, leafUuid: null }]);
    await fixture.rewriteFile(path, [row('now', null)]);
    release!();
    await pending;
    await expect.poll(() => delivered().filter((e) => e.kind === 'user.message')).toMatchObject([{ content: 'now' }]);
    expect(readProbe()!.counters['fs.store.readAgain.replaced']?.n).toBe(1);
  });

  it('a file gone after the listing still invalidates the candidate and reports a missing load', async () => {
    await seed(true);
    await rm(path);
    await service.eventsSnapshot(APP, null, {}, true);
    await store.settled();
    expect(readProbe()!.counters['fs.store.readAgain.missing']?.n).toBe(1);
    expect(await files()).toEqual([]);
  });

  it.each(['listed', 'never listed', 'other build'])('purges an unlinked transcript alias by engine id when this host never followed it (%s)', async (which) => {
    const target = join(fixture.configHome, 'target');
    await rename(path, target);
    await symlink(target, path);
    real = await realpath(path);
    await seed(true);
    service.stop();
    if (which !== 'listed') await rm(path);
    store = new IndexStore({ dir: indexStoreDir(fixture.configHome), buildId: which === 'other build' ? 'new' : 'build', platform: 'linux', floorBytes: 0 });
    service = new FsService({ paths: fixture.paths, indexStore: store, emit: () => true, watch: () => Object.assign(new EventEmitter(), { close: vi.fn() }) });
    await service.start();
    if (which === 'other build') {
      await service.bind([{ sessionId: ID, appSessionId: OTHER }]);
      await service.purgeAppSession(OTHER);
    } else {
      if (which === 'listed') await rm(path);
      await service.scan([{ sessionId: ID, appSessionId: APP, size: 0, mtimeMs: 0 }]);
    }
    await store.settled();
    expect(await files()).toEqual([]);
  });

  it('a relaunch serves a fast load without waiting for exclusion or the catalog walk', async () => {
    await seed();
    service.stop();
    const gate = new Promise<boolean>((resolve) => (release = () => resolve(true)));
    store = new IndexStore({ dir: indexStoreDir(fixture.configHome), buildId: 'build', platform: 'darwin', floorBytes: 0,
      exclusion: { isExcluded: () => gate, exclude: async () => true } });
    service = new FsService({ paths: fixture.paths, indexStore: store, storeMinBytes: 1, emit: () => true, watch: () => Object.assign(new EventEmitter(), { close: vi.fn() }) });
    await service.start();
    await service.bind([{ sessionId: ID, appSessionId: APP }]);
    const pending = service.eventsSnapshot(APP, null, { provisional: true });
    try {
      await expect.poll(() => loaded()).toMatchObject([{ kind: 'load', cause: 'fast' }]);
      expect(readProbe()!.counters['fs.store.tail']).toBeUndefined();
    } finally {
      release!();
      await pending;
    }
  });

  it.each([false, true])('a pending exclusion check does not hold the first read or the tail (provisional %s)', async (provisional) => {
    service.stop();
    const gate = new Promise<boolean>((resolve) => (release = () => resolve(true)));
    store = new IndexStore({ dir: indexStoreDir(fixture.configHome), buildId: 'build', platform: 'darwin', floorBytes: 0,
      exclusion: { isExcluded: () => gate, exclude: async () => true } });
    service = new FsService({ paths: fixture.paths, indexStore: store, storeMinBytes: 1, emit: () => true, watch: () => Object.assign(new EventEmitter(), { close: vi.fn() }) });
    await service.start();
    await service.bind([{ sessionId: ID, appSessionId: APP }]);
    let answered = false;
    const pending = service.eventsSnapshot(APP, null, { provisional }).then((page) => { answered = page.complete; });
    try {
      await expect.poll(() => answered).toBe(true);
      expect(await files()).toEqual([]);
    } finally {
      release!();
      await pending;
      await store.settled();
    }
    expect(await files()).toHaveLength(1);
  });

  it('sweeps a gone transcript after the first listing, without opening it again', async () => {
    await seed(true);
    await rm(path);
    await start();
    expect(await files()).toEqual([]);
    expect(readProbe()!.counters['fs.store.deleted.gone']?.n).toBe(1);
  });

  it('a move during the check reaches the mapped load, including bytes at its new path', async () => {
    await seed(true);
    await fixture.appendLines(path, [row('u2', 'u1')]);
    const waiting = waitForRead();
    const pending = service.eventsSnapshot(APP, null, {}, true);
    await waiting;
    const dir = join(fixture.paths.projects, 'moved');
    await mkdir(dir);
    const moved = join(dir, ID + '.jsonl');
    await rename(path, moved);
    await fixture.appendLines(moved, [row('u3', 'u2')]);
    await service.scan([]);
    release!();
    expect((await pending).events.map((e) => e.id)).toContain('u3');
    expect(loaded()).toMatchObject([{ kind: 'load', cause: 'checked' }]);
    await store.settled();
    expect(store.lookup(key(true))).toBeNull(); // no late write under the transcript's old path
  });

  it('a holder exit during a checked load resolves a branch held in the suffix', async () => {
    await fixture.appendLines(path, [row('ours', 'u1', 'ours', true)]);
    await fixture.addRegistryRecord(process.pid, { sessionId: ID, kind: 'interactive' });
    await service.holdersNow({ sessionIds: [ID], directories: null });
    await seed();
    await fixture.appendLines(path, [row('other', 'u1')]);
    const waiting = afterSuffix();
    const pending = service.eventsSnapshot(APP, null);
    await waiting;
    await fixture.removeRegistryRecord(process.pid);
    await service.holdersNow({ sessionIds: [ID], directories: null });
    release!();
    await pending;
    await expect.poll(() => delivered().some((e) => e.kind === 'user.message' && e.content === 'other')).toBe(true);
    expect(delivered().some((event) => event.kind === 'notice.posted' && event.key === 'transcript_branch_held')).toBe(true);
    expect(delivered().some((event) => event.kind === 'notice.posted' && event.key === 'transcript_refold')).toBe(true);
    expect(loaded()).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'load' })]));
  });
});
