// The transcript index, M2 (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §5, §6, §8 and §10):
// a history follow answers from its index and holds no log, goes dormant at its release with its index kept, wakes when
// its session is shown or read, and is dropped for the budget only while dormant. Through the fs service, over a real
// store with a reader that counts every stat and read: acceptance 2 (a released follow is not read whole, and does not
// make a reader wait for what it already knows), 5 (the budget holds and says what it did), 7's unit check (a report
// moves with what the index holds, not with the payload), 11 (nothing is written, nothing private is told) and IX-18's
// read again. Synthetic content only.
import { chmod, mkdir, readdir, rename, stat as statOf } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import { FOLLOW_RECOVERED } from '@shared/graph/history-window';
import { holdProbe, probing, readProbe } from '@shared/perf/counters';
import { longTranscript, LONG_DIR as DIR, LONG_SESSION as SESSION } from '../../../test/support/long-transcript';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { StoreFixture } from '../../../test/support/store-fixture';
import type { FileReader } from './chain-follower';
import { FsFileReader, QuietFollow, SEAM_READING, type Follow } from './follow';
import { FsService, type FsServiceOptions, type InterestSource } from './service';
import { TranscriptIndex } from './transcript-index';
import { DEBOUNCE_MS, SETTLE_MS } from './watcher';

const APP = 'app-dormant' as AppSessionId;
const OTHER_APP = 'app-dormant-other' as AppSessionId;
const OTHER = '44444444-4444-4444-8444-444444444444' as SessionId;
const WINDOW = { soft: 4 * 1024, hard: 32 * 1024 };
const otherTranscript = (turns: number) => longTranscript(turns).map((line) => line.replaceAll(SESSION, OTHER));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Op {
  kind: 'stat' | 'read';
  path: string;
  offset?: number;
  bytes?: number;
}

describe('a history follow at rest (the transcript index, M2)', () => {
  let fixture: StoreFixture;
  let service: FsService | null;
  let probe: (() => void) | null;
  let ops: Op[];
  // reads at or past `from` wait while held: a catch-up held mid-read
  let gate: { from: number; open: Promise<void>; release: () => void } | null;
  let statGate: { open: Promise<void>; release: () => void } | null;
  // the file gone once a read is made after this is set: a stat finds no file
  let vanish: { reads: number } | null;
  beforeEach(async () => {
    fixture = await StoreFixture.create();
    service = null;
    probe = null;
    ops = [];
    gate = null;
    statGate = null;
    vanish = null;
  });
  afterEach(async () => {
    gate?.release();
    statGate?.release();
    service?.stop();
    probe?.();
    await fixture.dispose();
    expect(probing()).toBe(false);
  });

  const held = () => {
    let release!: () => void;
    const open = new Promise<void>((resolve) => (release = resolve));
    return { open, release };
  };
  const openReader = (locate: () => string | null): FileReader => {
    const inner = new FsFileReader(locate);
    return {
      get path() {
        return inner.path;
      },
      stat: async () => {
        if (statGate) await statGate.open;
        ops.push({ kind: 'stat', path: inner.path });
        if (vanish !== null && vanish.reads > 0) return null;
        return inner.stat();
      },
      read: async (offset, length) => {
        if (gate && offset >= gate.from) await gate.open;
        const bytes = await inner.read(offset, length);
        if (vanish !== null) vanish.reads += 1;
        ops.push({ kind: 'read', path: inner.path, offset, bytes: bytes.length });
        return bytes;
      },
    };
  };
  // Timers that do not fire within a test unless it asks for them (`quiet`: the reconcile's pokes and releases, the follow
  // stat), so every stat and read it sees is the one it caused; `release` runs the reconcile's release pass as it would
  const start = async (options: Partial<FsServiceOptions> = {}, bindings = [{ sessionId: SESSION, appSessionId: APP }]) => {
    service = new FsService({ paths: fixture.paths, emit: () => true, reconcileMs: 60_000, followStatMs: 60_000, releaseMs: 150, log: () => {}, openReader, window: WINDOW, ...options });
    await service.start();
    await pause(SETTLE_MS + DEBOUNCE_MS + 50);
    service.bind(bindings);
    return service;
  };
  const interestOf = (apps: AppSessionId[]) => {
    let shown = new Set(apps);
    const listeners = new Set<() => void>();
    const value: InterestSource = { set: () => new Set(apps), shown: () => shown, onChange: (listener) => (listeners.add(listener), () => listeners.delete(listener)) };
    const tell = () => listeners.forEach((listener) => listener());
    return { value, hide: (app: AppSessionId) => ((shown = new Set([...shown].filter((a) => a !== app))), tell()), show: (app: AppSessionId) => ((shown = new Set([...shown, app])), tell()) };
  };
  const follows = (fs: FsService) => (fs as unknown as { follows: Map<string, { follow: Follow; usedAt: number }> }).follows;
  const historyOf = (fs: FsService, app = APP): Follow => follows(fs).get(`${app}\0\0history`)!.follow;
  const restOf = (fs: FsService, app = APP) => follows(fs).get(`${app}\0\0history`)?.follow.rest ?? 'none';
  const releasePass = (fs: FsService) => (fs as unknown as { releaseUnwanted(now: number): void }).releaseUnwanted(Date.now() + 1_000);
  const dormant = async (fs: FsService, app = APP) => {
    releasePass(fs);
    await expect.poll(() => restOf(fs, app), { timeout: 2_000, interval: 10 }).toBe('dormant');
  };
  const awake = async (fs: FsService, app = APP) => expect.poll(() => restOf(fs, app), { timeout: 2_000, interval: 10 }).toBe('awake');
  const readsOf = (list: Op[]) => list.filter((op) => op.kind === 'read');

  describe('acceptance 2: a released follow is not read whole, and does not make a reader wait for what it already knows', () => {
    it('on an unchanged file, release then show: the wake makes one stat and reads nothing, and the seam is answered', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(30));
      const fs = await start();
      probe = holdProbe();
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      expect(historyOf(fs).log).toEqual([]); // the index and no log
      interest.hide(APP);
      await dormant(fs);
      readProbe();
      ops.length = 0;
      interest.show(APP);
      await awake(fs);
      expect(ops.map((op) => op.kind)).toEqual(['stat']);
      expect(await fs.historySeam(APP, async () => [] as MessageUuid[])).toMatch(/^history-seam:/);
      expect(await fs.historySeam(APP, async () => ['u12'] as MessageUuid[])).toMatch(/^history-seam:/);
      expect(ops.map((op) => op.kind)).toEqual(['stat']);
      const reading = readProbe()!;
      expect(reading.fields.wakes).toEqual([{ session: APP, role: 'history', at: expect.any(Number), ms: expect.any(Number), kind: 'hit', cause: null, bytesRead: 0 }]);
      expect(reading.counters['fs.index.wake.hit']?.n).toBe(1);
    });

    it('the pages after a wake read only their own rows, and a turn one page sized is not read again by the next', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(40));
      const fs = await start();
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      interest.hide(APP);
      await dormant(fs); // its cache entries went with the release
      interest.show(APP);
      await awake(fs);
      ops.length = 0;
      let page = await fs.eventsSnapshot(APP, null, {}, true); // the switch's first page: its rows and the turn before it
      const seen = new Set(readsOf(ops).map((op) => op.offset));
      expect(seen.size).toBeGreaterThan(0);
      for (let n = 0; n < 4 && page.earlier !== undefined; n++) {
        ops.length = 0;
        page = await fs.eventsSnapshot(APP, null, { before: page.earlier }, true);
        const reads = readsOf(ops);
        for (const read of reads) expect(seen.has(read.offset)).toBe(false); // the turn the page before sized came from the cache
        for (const read of reads) seen.add(read.offset);
        expect(page.events.length).toBeGreaterThan(0);
      }
    });

    it('with k bytes appended while dormant, the wake reads exactly those k bytes', async () => {
      const path = await fixture.addTranscript(DIR, SESSION, longTranscript(20));
      const fs = await start();
      probe = holdProbe();
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      interest.hide(APP);
      await dormant(fs);
      ops.length = 0;
      const before = (await statOf(path)).size;
      const more = longTranscript(24).slice(20 * 5); // four more turns, chained on the twentieth
      await fixture.appendLines(path, more);
      const k = (await statOf(path)).size - before;
      await pause(150); // the watcher's event and several stat periods: a dormant follow reads none of it (B-10)
      expect(ops).toEqual([]);
      readProbe();
      ops.length = 0;
      interest.show(APP);
      await awake(fs);
      expect(readsOf(ops).reduce((sum, op) => sum + op.bytes!, 0)).toBe(k);
      expect(readsOf(ops)[0]!.offset).toBe(before);
      expect(readProbe()!.fields.wakes).toEqual([{ session: APP, role: 'history', at: expect.any(Number), ms: expect.any(Number), kind: 'caught-up', cause: null, bytesRead: k }]);
      const page = await fs.eventsSnapshot(APP, null, {}, true);
      expect(page.events.some((event) => event.id === 'u24')).toBe(true);
    });

    it('with a large append held mid-read: a page below the dormant end, the seam and a seek below it answer before the catch-up ends; the newest window waits', async () => {
      const path = await fixture.addTranscript(DIR, SESSION, longTranscript(30));
      const fs = await start();
      probe = holdProbe();
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      const newest = await fs.eventsSnapshot(APP, null, {}, true);
      const cursor = newest.earlier!;
      interest.hide(APP);
      await dormant(fs);
      const end = (await statOf(path)).size;
      await fixture.appendLines(path, longTranscript(60).slice(30 * 5)); // thirty more turns
      gate = { from: end, ...held() };
      const answered: string[] = [];
      const window = fs.eventsSnapshot(APP, null, {}, true).then((page) => (answered.push('newest'), page)); // wakes it
      await expect.poll(() => ops.filter((op) => op.kind === 'stat').length, { timeout: 2_000, interval: 5 }).toBeGreaterThan(0);
      expect(restOf(fs)).toBe('waking');
      const older = await fs.eventsSnapshot(APP, null, { before: cursor }, true);
      expect(older.events.length).toBeGreaterThan(0);
      expect(older.complete).toBe(true);
      expect(await fs.historySeam(APP, async () => ['u20', 'u31'] as MessageUuid[])).toMatch(/^history-seam:/);
      const sought = await fs.eventsSnapshot(APP, null, { before: cursor, seek: 'u3' as MessageUuid }, true);
      expect(sought.sought).toBeDefined();
      expect(answered).toEqual([]); // the newest window needs the suffix: it waits for the wake
      expect(restOf(fs)).toBe('waking');
      gate.release();
      const page = await window;
      expect(page.events.some((event) => event.id === 'u60')).toBe(true);
      const reading = readProbe()!;
      const reads = reading.fields.reads as { page: string; waited: boolean; from: string }[];
      expect(reads.filter((r) => r.waited).length).toBe(1); // the newest window alone
      expect((reading.fields.wakes as { kind: string }[]).map((w) => w.kind)).toEqual(['caught-up']);
    });

    it('a seam or a jump whose message is not below the dormant end, and a cursor past it, wait for the wake', async () => {
      const path = await fixture.addTranscript(DIR, SESSION, longTranscript(10));
      const fs = await start();
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      interest.hide(APP);
      await dormant(fs);
      const end = (await statOf(path)).size;
      await fixture.appendLines(path, longTranscript(14).slice(10 * 5));
      gate = { from: end, ...held() };
      let seam: EventId | null | undefined;
      const seamRead = fs.historySeam(APP, async () => ['u13'] as MessageUuid[]).then((value) => (seam = value));
      await pause(100);
      expect(seam).toBeUndefined();
      gate.release();
      await seamRead;
      expect(seam).toMatch(/^history-seam:/);
      expect(seam).not.toBe(SEAM_READING);
    });

    // the panel's sweep#2: a release is serialized with the follower's queue. A poke the reconcile queued before it (or a
    // reload under way) runs first, with the follow awake and not evictable; the follow goes dormant after it, once its
    // owner still wants it so, and reads nothing from then on
    it('a release while the follower has work queued goes dormant after that work, not under it', async () => {
      const path = await fixture.addTranscript(DIR, SESSION, longTranscript(8));
      const fs = await start();
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      await fixture.appendLines(path, longTranscript(9).slice(8 * 5));
      statGate = held();
      const follow = historyOf(fs);
      const poked = follow.poke(); // the reconcile's poke, its stat held
      interest.hide(APP);
      const budget = fs as unknown as { indexBudget: number; keepBudget(): void };
      const room = budget.indexBudget;
      budget.indexBudget = 1;
      releasePass(fs);
      expect(restOf(fs)).toBe('awake'); // not dormant under the poke, so no budget pass drops it
      budget.keepBudget();
      expect(restOf(fs)).toBe('awake');
      budget.indexBudget = room;
      statGate.release();
      await poked;
      await expect.poll(() => restOf(fs), { timeout: 2_000, interval: 10 }).toBe('dormant');
      expect(follow.transcriptIndex!.position('u9' as EventId)).toBeDefined(); // the poke read u9, before the sleep
      ops.length = 0;
      await pause(50);
      expect(ops).toEqual([]);
    });

    it('a release deferred behind work that does not finish is no reason to keep a follow whose session left interest', async () => {
      const path = await fixture.addTranscript(DIR, SESSION, longTranscript(8));
      const fs = await start();
      let apps = new Set([APP]);
      const listeners = new Set<() => void>();
      fs.watchInterest({ set: () => apps, shown: () => apps, onChange: (listener) => (listeners.add(listener), () => listeners.delete(listener)) });
      await fs.eventsSnapshot(APP, null, {}, true);
      await fixture.appendLines(path, longTranscript(9).slice(8 * 5));
      statGate = held();
      void historyOf(fs).poke(); // held for good
      apps = new Set();
      listeners.forEach((listener) => listener()); // unshown, and out of interest at the next pass
      (fs as unknown as { interested: Set<AppSessionId> }).interested = new Set([APP]); // the pass that asks the sleep still has it in interest
      releasePass(fs);
      expect(restOf(fs)).toBe('awake');
      (fs as unknown as { interested: Set<AppSessionId> }).interested = new Set();
      releasePass(fs);
      expect(restOf(fs)).toBe('none');
    });

    it('a release deferred behind queued work is let go when its session is shown again meanwhile', async () => {
      const path = await fixture.addTranscript(DIR, SESSION, longTranscript(8));
      const fs = await start();
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      await fixture.appendLines(path, longTranscript(9).slice(8 * 5));
      statGate = held();
      const poked = historyOf(fs).poke();
      interest.hide(APP);
      releasePass(fs);
      interest.show(APP); // wanted again before the queued work is through
      statGate.release();
      await poked;
      await pause(50);
      expect(restOf(fs)).toBe('awake');
      expect((await fs.eventsSnapshot(APP, null, {}, true)).events.some((event) => event.id === 'u9')).toBe(true);
    });

    // the panel's scalpel-2#1: a seam that waited for the wake reads the launch's journal again after it, so a message the
    // launch wrote meanwhile, which the wake read into the index and the stream already carries, is past the seam
    it('a seam that waited for the wake places it by the journal as it stands after the wait', async () => {
      const path = await fixture.addTranscript(DIR, SESSION, longTranscript(8));
      const fs = await start();
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      interest.hide(APP);
      await dormant(fs);
      await fixture.appendLines(path, longTranscript(9).slice(8 * 5)); // the launch's first message, u9
      let asked = 0;
      const journal = async () => (asked++ === 0 ? [] : ['u9']) as MessageUuid[]; // the stream has it by the second ask
      const seam = await fs.historySeam(APP, journal);
      expect(restOf(fs)).toBe('awake');
      expect(seam).toBe(await fs.historySeam(APP, async () => ['u9'] as MessageUuid[]));
      expect(seam).not.toBe(await fs.historySeam(APP, async () => [] as MessageUuid[]));
      // a journal that cannot place the seam after the wait answers none
      interest.show(APP);
      interest.hide(APP);
      await dormant(fs);
      await fixture.appendLines(path, longTranscript(10).slice(9 * 5));
      let again = 0;
      expect(await fs.historySeam(APP, async () => (again++ === 0 ? ([] as MessageUuid[]) : null))).toBeNull();
    });

    // the confirming review's R5: a journal is the launch's first page and its rolling ring, not a list that only grows,
    // so a launch message the first sample held may have rolled out of the second; the seam keeps both samples' messages
    it('a seam that waited keeps the launch messages of its first journal sample that the second no longer holds', async () => {
      const path = await fixture.addTranscript(DIR, SESSION, longTranscript(8));
      const fs = await start();
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      interest.hide(APP);
      await dormant(fs);
      await fixture.appendLines(path, longTranscript(10).slice(8 * 5)); // the launch's u9 and u10
      let asked = 0;
      const seam = await fs.historySeam(APP, async () => (asked++ === 0 ? ['u9'] : ['u10']) as MessageUuid[]); // u9 rolled out of the ring
      expect(asked).toBe(2);
      expect(seam).toBe(await fs.historySeam(APP, async () => ['u9', 'u10'] as MessageUuid[]));
    });

    it('a dormant follow arms no timer and makes no stat or read until a wake (B-10)', async () => {
      const path = await fixture.addTranscript(DIR, SESSION, longTranscript(8));
      const fs = await start({ reconcileMs: 20, followStatMs: 20 }); // the timers running: twenty periods in the wait below
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      interest.hide(APP);
      await dormant(fs);
      await pause(60);
      ops.length = 0;
      await fixture.appendLines(path, longTranscript(9).slice(8 * 5)); // the watcher fires; the stat timer would see it
      await pause(400); // twenty stat periods, twenty reconcile passes
      expect(ops).toEqual([]);
      expect((fs as unknown as { followStat: unknown }).followStat).toBeNull();
      interest.show(APP);
      await awake(fs);
      expect(ops.length).toBeGreaterThan(0);
      expect((fs as unknown as { followStat: unknown }).followStat).not.toBeNull(); // armed again for the awake follow
    });

    it('a file moved to a new path while dormant: the path is taken at once (K-20), and the wake finds the file there and reads on', async () => {
      const path = await fixture.addTranscript(DIR, SESSION, longTranscript(8));
      const fs = await start();
      probe = holdProbe();
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      interest.hide(APP);
      await dormant(fs);
      const target = join(fixture.paths.projects, '-work-moved', `${SESSION}.jsonl`);
      await mkdir(dirname(target), { recursive: true });
      await rename(path, target); // the inode stays
      await fixture.appendLines(target, longTranscript(9).slice(8 * 5));
      const location = () => (follows(fs).get(`${APP}\0\0history`) as unknown as { location: { path: string | null } }).location.path;
      await expect.poll(location, { timeout: 3_000, interval: 20 }).toBe(target); // taken while dormant, with no read
      expect(ops.filter((op) => op.path === target)).toEqual([]);
      readProbe();
      interest.show(APP);
      await awake(fs);
      expect((readProbe()!.fields.wakes as { kind: string }[]).map((w) => w.kind)).toEqual(['caught-up']); // the same inode, read on
      expect((await fs.eventsSnapshot(APP, null, {}, true)).events.some((event) => event.id === 'u9')).toBe(true);
    });

    it('owes the holder changes told while dormant and replays them at the wake, in order', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(6));
      const fs = await start();
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      interest.hide(APP);
      await dormant(fs);
      const follow = historyOf(fs);
      const calls: string[] = [];
      // the wake runs each owed call's work in its own task (`refoldHere`, a poke's `syncHere`), after its own sync
      const follower = (follow as unknown as { follower: { refoldHere(...args: unknown[]): Promise<unknown>; syncHere(...args: unknown[]): Promise<unknown> } }).follower;
      const [refold, poke] = [follower.refoldHere.bind(follower), follower.syncHere.bind(follower)];
      follower.refoldHere = (...args) => (calls.push('refold'), refold(...args));
      follower.syncHere = (...args) => (calls.push('poke'), poke(...args));
      ops.length = 0;
      await follow.holderChanged(false);
      await follow.holderChanged(true);
      await follow.holderChanged(false);
      expect(ops).toEqual([]); // owed, not read
      expect(calls).toEqual([]);
      await follow.wake();
      expect(calls).toEqual(['poke', 'poke', 'refold', 'poke']); // the wake's own sync, then each as the call it was, never merged (IX-14)
    });
  });

  it('a request the session\'s event follow answers leaves a dormant history follow asleep; a quiet one wakes it', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(8));
    const fs = await start();
    const interest = interestOf([APP]);
    fs.watchInterest(interest.value);
    await fs.eventsSnapshot(APP, null, {}, true);
    interest.hide(APP);
    await dormant(fs);
    expect((await fs.eventsSnapshot(APP, null, {}, false)).events.length).toBeGreaterThan(0); // the event follow's first page
    expect(restOf(fs)).toBe('dormant');
    expect(follows(fs).has(`${APP}\0`)).toBe(true);
    await fs.eventsSnapshot(APP, null, {}, true); // with the event follow there, a quiet request is its too
    expect(restOf(fs)).toBe('dormant');
  });

  // the branch's xhigh review: once the session's event follow exists it answers every request (historyFollow), so a
  // history follow beside it is kept for nothing; released, it is dropped rather than put to sleep, and a show does not
  // wake it
  it('a history follow the session\'s event follow supersedes is dropped at its release, not kept dormant', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(8));
    const fs = await start();
    const interest = interestOf([APP]);
    fs.watchInterest(interest.value);
    // awake when the event follow arrives: its release drops it
    await fs.eventsSnapshot(APP, null, {}, true);
    expect((await fs.eventsSnapshot(APP, null, {}, false)).events.length).toBeGreaterThan(0);
    expect(restOf(fs)).toBe('awake');
    interest.hide(APP);
    releasePass(fs);
    expect(restOf(fs)).toBe('none');
    expect(follows(fs).has(`${APP}\0`)).toBe(true); // the event follow stays while its session is in interest
  });

  it('one its session still shows goes too, after the release grace and by the drop, with nothing marked to follow again', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(8));
    const fs = await start();
    const interest = interestOf([APP]);
    fs.watchInterest(interest.value);
    await fs.eventsSnapshot(APP, null, {}, true);
    expect((await fs.eventsSnapshot(APP, null, {}, false)).events.length).toBeGreaterThan(0);
    const release = (now: number) => (fs as unknown as { releaseUnwanted(now: number): void }).releaseUnwanted(now);
    release(Date.now()); // within the grace: kept
    expect(restOf(fs)).toBe('awake');
    releasePass(fs); // past it: shown, but superseded
    expect(restOf(fs)).toBe('none');
    expect((fs as unknown as { quietReleased: Set<AppSessionId> }).quietReleased.has(APP)).toBe(false);
    expect(follows(fs).has(`${APP}\0`)).toBe(true);
  });

  // the panel's sweep#4: an interest notification about something else does not refresh a superseded follow's grace, so
  // notifications that keep coming within each grace do not keep it, as the release pass does not
  it('one its session still shows is not kept by interest notifications about other sessions within each grace', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(8));
    const fs = await start();
    const interest = interestOf([APP]);
    fs.watchInterest(interest.value);
    await fs.eventsSnapshot(APP, null, {}, true);
    expect((await fs.eventsSnapshot(APP, null, {}, false)).events.length).toBeGreaterThan(0);
    const release = (now: number) => (fs as unknown as { releaseUnwanted(now: number): void }).releaseUnwanted(now);
    await pause(200); // past the grace since the history follow was last read
    interest.show(OTHER_APP); // a notification about another session
    release(Date.now() + 100); // within a grace of the notification, past it since the follow was wanted
    expect(restOf(fs)).toBe('none');
  });

  it('a dormant history follow the event follow then supersedes is not woken by a show, and goes at the next release', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(8));
    const fs = await start();
    const interest = interestOf([APP]);
    fs.watchInterest(interest.value);
    await fs.eventsSnapshot(APP, null, {}, true);
    interest.hide(APP);
    await dormant(fs);
    await fs.eventsSnapshot(APP, null, {}, false); // the event follow
    interest.show(APP);
    await pause(50);
    expect(restOf(fs)).toBe('dormant'); // not woken: it would answer nothing
    interest.hide(APP);
    releasePass(fs);
    expect(restOf(fs)).toBe('none');
  });

  describe('acceptance 5: the budget holds and says what it did', () => {
    const reportBytes = (follow: Follow) => Object.values(follow.indexReport()!.bytes).reduce((sum, bytes) => sum + bytes, 0);
    const twoSessions = async (options: Partial<FsServiceOptions> = {}) => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(12));
      await fixture.addTranscript('/work/long-other', OTHER, otherTranscript(12));
      const lines: string[] = [];
      const fs = await start({ log: (line) => lines.push(line), ...options }, [{ sessionId: SESSION, appSessionId: APP }, { sessionId: OTHER, appSessionId: OTHER_APP }]);
      const interest = interestOf([APP, OTHER_APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      await fs.eventsSnapshot(OTHER_APP, null, {}, true);
      return { fs, interest, lines };
    };

    it('drops the least recently used dormant index past the budget, counted and logged, and its next show is a fresh read', async () => {
      const { fs, interest, lines } = await twoSessions({ indexBudgetBytes: 1 << 30 });
      probe = holdProbe();
      interest.hide(APP);
      await dormant(fs, APP);
      const bytes = reportBytes(historyOf(fs, APP));
      (fs as unknown as { indexBudget: number }).indexBudget = bytes + 1024; // room for one dormant index, not two
      interest.hide(OTHER_APP);
      releasePass(fs);
      expect(restOf(fs, APP)).toBe('none'); // the older one went
      expect(restOf(fs, OTHER_APP)).toBe('dormant');
      const reading = readProbe()!;
      expect(reading.counters['fs.index.evicted']?.n).toBe(1);
      expect(reading.fields.evictions).toEqual([{ session: APP, at: expect.any(Number), bytes: expect.any(Number) }]);
      expect((reading.fields.evictions as { bytes: number }[])[0]!.bytes).toBeLessThanOrEqual(bytes); // compacted at dormancy
      expect(lines.filter((line) => line.includes('dropped for the budget'))).toEqual([expect.stringContaining(APP)]);
      interest.show(APP); // its next show reads the transcript again (the diagnostics' rebuild caused by eviction)
      await expect.poll(() => restOf(fs, APP), { timeout: 2_000, interval: 10 }).toBe('awake');
      await historyOf(fs, APP).started;
      expect((readProbe()!.fields.backfills as { session: string }[]).map((b) => b.session)).toEqual([APP]);
    });

    it("the eviction seam (IX-24) drops the named session's dormant index through the budget's eviction, and nothing awake", async () => {
      const { fs, interest, lines } = await twoSessions({ indexBudgetBytes: 1 << 30 });
      probe = holdProbe();
      interest.hide(APP);
      await dormant(fs, APP);
      expect(restOf(fs, OTHER_APP)).toBe('awake');
      expect(fs.evictDormant(OTHER_APP)).toBe(0); // awake: never dropped, as the budget never drops it
      expect(fs.evictDormant(APP)).toBe(1);
      expect(restOf(fs, APP)).toBe('none');
      expect(restOf(fs, OTHER_APP)).toBe('awake');
      const reading = readProbe()!;
      expect(reading.counters['fs.index.evicted']?.n).toBe(1);
      expect(reading.fields.evictions).toEqual([{ session: APP, at: expect.any(Number), bytes: expect.any(Number) }]);
      expect(lines.filter((line) => line.includes('dropped by the test seam'))).toEqual([expect.stringContaining(APP)]);
      // the next show is a fresh read, which the diagnostics call a rebuild caused by eviction (load-release.ts readyAfter)
      const shownAt = Date.now();
      interest.show(APP);
      await expect.poll(() => restOf(fs, APP), { timeout: 2_000, interval: 10 }).toBe('awake');
      await historyOf(fs, APP).started;
      expect((readProbe()!.fields.backfills as { session: string; at: number }[]).filter((b) => b.at >= shownAt).map((b) => b.session)).toEqual([APP]);
    });

    it('a page request marks its dormant follow waking before any await, so a budget pass between the request and its wake drops nothing', async () => {
      const { fs, interest } = await twoSessions({ indexBudgetBytes: 1 << 30 });
      probe = holdProbe();
      interest.hide(APP);
      await dormant(fs, APP);
      statGate = held(); // the wake's stat held
      const page = fs.eventsSnapshot(APP, null, {}, true); // the newest window: it needs the suffix, so it waits on the wake
      expect(restOf(fs, APP)).toBe('waking'); // taken synchronously, before the request's first await
      (fs as unknown as { indexBudget: number }).indexBudget = 1;
      (fs as unknown as { keepBudget(): void }).keepBudget();
      releasePass(fs);
      expect(restOf(fs, APP)).toBe('waking');
      expect(readProbe()!.counters['fs.index.evicted']).toBeUndefined();
      statGate.release();
      expect((await page).events.length).toBeGreaterThan(0);
      expect(restOf(fs, APP)).toBe('awake');
    });

    // the branch's xhigh review: the budget's pass runs every reconcile; a dormant index's report is held until the index
    // changes, and the awake ones are summed only when nothing dormant is left, so a pass over nothing changed reports
    // nothing, and what it weighs is still each index's own report (B-16)
    it('a pass with nothing changed computes no report, and the report it holds is the report', async () => {
      const path = await fixture.addTranscript(DIR, SESSION, longTranscript(8));
      await fixture.addTranscript('/work/long-other', OTHER, otherTranscript(8));
      const fs = await start({}, [{ sessionId: SESSION, appSessionId: APP }, { sessionId: OTHER, appSessionId: OTHER_APP }]);
      const interest = interestOf([APP, OTHER_APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      await fs.eventsSnapshot(OTHER_APP, null, {}, true);
      interest.hide(APP);
      await dormant(fs, APP); // one dormant, one awake
      const keepBudget = () => (fs as unknown as { keepBudget(): void }).keepBudget();
      const fresh = (follow: Follow) => follow.transcriptIndex!.report((follow as unknown as { follower: { footprint(): never } }).follower.footprint());
      keepBudget();
      const reports = vi.spyOn(TranscriptIndex.prototype, 'report');
      try {
        keepBudget();
        keepBudget();
        expect(reports).not.toHaveBeenCalled();
        expect(historyOf(fs, APP).indexReport()).toEqual(fresh(historyOf(fs, APP)));
        // woken and asleep again: its report is taken afresh, once
        interest.show(APP);
        await awake(fs, APP);
        await fs.eventsSnapshot(APP, null, {}, true);
        interest.hide(APP);
        await dormant(fs, APP);
        reports.mockClear();
        keepBudget();
        keepBudget();
        expect(reports).not.toHaveBeenCalled();
        expect(historyOf(fs, APP).indexReport()).toEqual(fresh(historyOf(fs, APP)));
        // nothing dormant left: the awake ones are summed for the diagnostic, each by the report it holds while its index
        // and its follower's state are unchanged (the panel's sweep#6), so a pass over nothing changed reports nothing
        interest.show(APP);
        await awake(fs, APP);
        keepBudget();
        reports.mockClear();
        keepBudget();
        keepBudget();
        expect(reports).not.toHaveBeenCalled();
        for (const app of [APP, OTHER_APP]) expect(historyOf(fs, app).indexReport()).toEqual(fresh(historyOf(fs, app)));
        // one that read more is reported afresh, once; the other is not
        await fixture.appendLines(path, longTranscript(9).slice(8 * 5));
        await historyOf(fs, APP).poke();
        reports.mockClear();
        keepBudget();
        keepBudget();
        expect(reports).toHaveBeenCalledTimes(1);
        expect(historyOf(fs, APP).indexReport()).toEqual(fresh(historyOf(fs, APP)));
      } finally {
        reports.mockRestore();
      }
    });

    // IX-21: drops are weighed on the dormant indexes alone; the total over every live history index only counts, and
    // only once none is dormant
    it('a large awake index never causes a drop: over the budget summed, under it dormant, nothing goes; awake alone over it with none dormant, the excess is counted and nothing goes', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(4));
      await fixture.addTranscript('/work/long-other', OTHER, otherTranscript(40));
      const fs = await start({}, [{ sessionId: SESSION, appSessionId: APP }, { sessionId: OTHER, appSessionId: OTHER_APP }]);
      const interest = interestOf([APP, OTHER_APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      await fs.eventsSnapshot(OTHER_APP, null, {}, true);
      probe = holdProbe();
      interest.hide(APP);
      await dormant(fs, APP);
      const small = reportBytes(historyOf(fs, APP));
      const large = reportBytes(historyOf(fs, OTHER_APP));
      expect(restOf(fs, OTHER_APP)).toBe('awake');
      expect(large).toBeGreaterThan(2 * small);
      const budget = Math.floor((small + large) / 2); // above the dormant one, below the awake one and so below the sum
      (fs as unknown as { indexBudget: number }).indexBudget = budget;
      const keepBudget = () => (fs as unknown as { keepBudget(): void }).keepBudget();
      keepBudget();
      expect(restOf(fs, APP)).toBe('dormant');
      expect(readProbe()!.counters['fs.index.evicted']).toBeUndefined();
      expect(readProbe()!.counters['fs.index.overBudget']).toBeUndefined();
      interest.show(APP); // nothing dormant now; the awake one alone is past the budget
      await awake(fs, APP);
      keepBudget();
      keepBudget();
      expect(restOf(fs, APP)).toBe('awake');
      expect(restOf(fs, OTHER_APP)).toBe('awake');
      const reading = readProbe()!;
      expect(reading.counters['fs.index.evicted']).toBeUndefined();
      expect(reading.counters['fs.index.overBudget']?.n).toBe(1);
    });

    it('never drops a follow that is not dormant, a waking one included; over the budget with nothing dormant, it counts the excess once', async () => {
      const { fs, interest, lines } = await twoSessions({ indexBudgetBytes: 1 << 30 });
      probe = holdProbe();
      interest.hide(APP);
      await dormant(fs, APP);
      statGate = held(); // the wake's stat held: the follow stays waking
      interest.show(APP);
      expect(restOf(fs, APP)).toBe('waking');
      (fs as unknown as { indexBudget: number }).indexBudget = 1;
      const keepBudget = () => (fs as unknown as { keepBudget(): void }).keepBudget();
      keepBudget();
      keepBudget();
      expect(restOf(fs, APP)).toBe('waking');
      expect(restOf(fs, OTHER_APP)).toBe('awake');
      const reading = readProbe()!;
      expect(reading.counters['fs.index.evicted']).toBeUndefined();
      expect(reading.counters['fs.index.overBudget']?.n).toBe(1); // once until back under it
      expect(lines.filter((line) => line.includes('over the budget'))).toHaveLength(1);
      statGate.release();
      await awake(fs, APP);
    });
  });

  describe("IX-18 from M2: an index that throws outside the check", () => {
    it('stops the follow and reads it again, a rebuild named index-error and counted', async () => {
      const path = await fixture.addTranscript(DIR, SESSION, longTranscript(6));
      const fs = await start();
      probe = holdProbe();
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      const first = historyOf(fs);
      const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        first.transcriptIndex!.add = () => {
          throw new Error('transcript index: a test failure for user.message u7');
        };
        await fixture.appendLines(path, longTranscript(7).slice(6 * 5));
        await expect.poll(() => historyOf(fs) !== undefined && historyOf(fs) !== first, { timeout: 2_000, interval: 10 }).toBe(true);
        await historyOf(fs).started;
        const reading = readProbe()!;
        expect(reading.counters['fs.index.dropped']?.n).toBe(1);
        expect(reading.counters['fs.index.wake.rebuild']?.n).toBe(1);
        expect(reading.fields.wakes).toEqual([{ session: APP, role: 'history', at: expect.any(Number), ms: expect.any(Number), kind: 'rebuild', cause: 'index-error', bytesRead: (await statOf(path)).size }]);
        expect(said).toHaveBeenCalledWith('[fs] transcript index let go taking an event: Error'); // its class, never its text (B-17)
        const page = await fs.eventsSnapshot(APP, null, {}, true);
        expect(page.events.some((event) => event.id === 'u7')).toBe(true);
      } finally {
        said.mockRestore();
      }
    });
  });

  // IX-18 as amended (2026-12-14, the branch's xhigh review): the read again happens once a session; an index that throws
  // in the follow the read again made too is a fault the input brings every time, so that follow is made again with no
  // index, answering from its log as before M2, logged once and counted, and no page retry reads the transcript again
  describe('IX-18 amended: an index that throws on every reading of the session', () => {
    it('is read again once, then followed with no index, answering from its log; no loop', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(6));
      const lines: string[] = [];
      const fs = await start({ log: (line: string) => lines.push(line) });
      probe = holdProbe();
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      const made = vi.spyOn(fs as never as { quietFollow(...args: unknown[]): Promise<unknown> }, 'quietFollow');
      const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const add = vi.spyOn(TranscriptIndex.prototype, 'add').mockImplementation(() => {
        throw new Error('transcript index: a test failure for user.message u1');
      });
      try {
        await fs.eventsSnapshot(APP, null, {}, true);
        await expect.poll(() => historyOf(fs)?.transcriptIndex === null && made.mock.calls.length === 3, { timeout: 3_000, interval: 10 }).toBe(true);
        await historyOf(fs).started;
        await pause(200); // and nothing reads it again after
        expect(made.mock.calls.length).toBe(3); // the first, its one read again, the follow with no index
        const page = await fs.eventsSnapshot(APP, null, {}, true);
        expect(page.events.some((event) => event.id === 'u6')).toBe(true); // answered from its log
        expect(made.mock.calls.length).toBe(3);
        const reading = readProbe()!;
        expect(reading.counters['fs.index.dropped']?.n).toBe(2);
        expect(reading.counters['fs.index.fallback']?.n).toBe(1);
        expect(lines.filter((line) => line.includes('no index'))).toEqual([expect.stringContaining(APP)]);
      } finally {
        add.mockRestore();
        said.mockRestore();
      }
    });
  });

  // the panel's sweep#5: the session's own event follow is given the agent listing too, which a reload a page's failed
  // check asks for waits on (chain-follower.ts `invalidate`)
  it('the session\'s own event follow waits on the agent listing, as a history follow does', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(6));
    const fs = await start();
    await fs.eventsSnapshot(APP, null);
    const own = follows(fs).get(`${APP}\0`)!.follow as unknown as { options: { prepareWake?: () => Promise<void> | null } };
    expect(own.options.prepareWake).toBeTypeOf('function');
  });

  // the panel's gap-sweep#3: what IX-18 keeps (a fault, the fallback) is the transcript's, not the app session's: a `/clear`
  // that binds the same app session to another transcript follows that one with its index
  describe('IX-18 keyed by transcript', () => {
    it('two faults in one transcript, then the app session bound to another: the other is followed with an index', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(6));
      await fixture.addTranscript('/work/long-other', OTHER, otherTranscript(6));
      const fs = await start();
      probe = holdProbe();
      const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const add = vi.spyOn(TranscriptIndex.prototype, 'add').mockImplementation(() => {
        throw new Error('transcript index: a test failure for user.message u1');
      });
      const own = () => follows(fs).get(`${APP}\0`)?.follow;
      try {
        await fs.eventsSnapshot(APP, null);
        await expect.poll(() => own() !== undefined && own()!.transcriptIndex === null && own()!.backfillDone, { timeout: 3_000, interval: 10 }).toBe(true);
        expect(readProbe()!.counters['fs.index.fallback']?.n).toBe(1); // the first transcript followed with no index
        add.mockRestore();
        fs.bind([{ sessionId: OTHER, appSessionId: APP }]);
        await fs.eventsSnapshot(APP, null);
        const entry = () => follows(fs).get(`${APP}\0`) as { follow: Follow; sessionId: SessionId } | undefined;
        await expect.poll(() => entry()?.sessionId === OTHER && entry()!.follow.backfillDone, { timeout: 3_000, interval: 10 }).toBe(true);
        expect(own()!.transcriptIndex).not.toBeNull();
      } finally {
        add.mockRestore();
        said.mockRestore();
      }
    });
  });

  // M4: the session's own event follow and an agent's are read again as a history follow is, and their rebuilds are listed
  // too, each with its role (the review's finding 5)
  describe('IX-18 for a follow that sends events: its rebuilds listed', () => {
    it('an event follow whose index throws on every reading: its read again and the follow with no index, the rebuild named index-error', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(6));
      const lines: string[] = [];
      const fs = await start({ log: (line: string) => lines.push(line) });
      probe = holdProbe();
      const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const add = vi.spyOn(TranscriptIndex.prototype, 'add').mockImplementation(() => {
        throw new Error('transcript index: a test failure for user.message u1');
      });
      const own = () => follows(fs).get(`${APP}\0`)?.follow;
      try {
        await fs.eventsSnapshot(APP, null);
        await expect.poll(() => own() !== undefined && own()!.transcriptIndex === null && own()!.backfillDone, { timeout: 3_000, interval: 10 }).toBe(true);
        await own()!.started;
        await pause(20); // the read-through's entries written
        const reading = readProbe()!; // once: a reading takes the period's entries
        expect(reading.fields.wakes).toEqual([{ session: APP, role: 'events', at: expect.any(Number), ms: expect.any(Number), kind: 'rebuild', cause: 'index-error', bytesRead: expect.any(Number) }]);
        expect(reading.counters['fs.index.fallback']?.n).toBe(1);
        expect(reading.counters['fs.index.dropped']?.n).toBe(2);
        expect(reading.counters['fs.index.wake.rebuild']?.n).toBe(1);
        expect(lines.filter((line) => line.includes('no index'))).toHaveLength(1);
      } finally {
        add.mockRestore();
        said.mockRestore();
      }
    });
  });

  // IX-35 (b): a first window that cannot be sent as the oracle sends it has its follow stopped and started afresh by the
  // service, through the path any follow takes: a fresh entry (what it kept per follow, its workflow deliveries, started
  // over), its readers told to read again, and no IX-18 count or fallback
  describe('IX-35 (b): an event follow started afresh', () => {
    it('its owner drops it (FOLLOW_RECOVERED, gap-sweep#2) and follows the session again in a fresh entry, no index fault counted', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(6));
      const sent: { name: string; payload: { appSessionId?: string; state?: string; message?: string | null } }[] = [];
      const fs = await start({ emit: (name, payload) => (sent.push({ name, payload: payload as never }), true) });
      probe = holdProbe();
      const own = () => follows(fs).get(`${APP}\0`) as unknown as { follow: Follow; workflows: Map<string, string> } | undefined;
      await fs.eventsSnapshot(APP, null);
      await expect.poll(() => own()?.follow.backfillDone, { timeout: 3_000, interval: 10 }).toBe(true);
      const before = own()!;
      before.workflows.set('run-1', 'a delivered snapshot');
      (before.follow as unknown as { options: { onRestart?: () => void } }).options.onRestart?.();
      await expect.poll(() => own() !== undefined && own() !== before && own()!.follow.backfillDone, { timeout: 3_000, interval: 10 }).toBe(true);
      expect(before.follow.state).toBe('stopped');
      expect(sent).toContainEqual(expect.objectContaining({ name: 'fs.followState', payload: expect.objectContaining({ appSessionId: APP, state: 'stopped', message: FOLLOW_RECOVERED }) }));
      expect(own()!.workflows.size).toBe(0); // what the service kept for the follow before, started over
      const reading = readProbe()!;
      expect(reading.counters['fs.index.fallback']).toBeUndefined();
      expect(reading.counters['fs.index.dropped']).toBeUndefined();
    });
  });

  // IX-35 (b), bounded: neither exit that restarts a follow loops. A file gone restarts it once (the follow started afresh
  // commits what it read, the oracle's end); a window that cannot be sent again and again restarts it WINDOW_RESTARTS_MAX
  // times in a row, then IX-18 reads it again (its own bound and fallback); a first window sent starts the count over
  describe('IX-35 (b), bounded: the restarts end', () => {
    const optionsOf = (follow: Follow) => (follow as unknown as { options: { onRestart?: () => void; afresh?: boolean } }).options;
    const own = (fs: FsService) => follows(fs).get(`${APP}\0`);

    it('a file gone, then gone again in the follow started afresh: that follow ends as the oracle\'s does, no second restart', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(6));
      const fs = await start({ pinBudgetBytes: 0 }); // the window read back from its rows, its commit preceded by a stat
      probe = holdProbe();
      await fs.eventsSnapshot(APP, null);
      await expect.poll(() => own(fs)?.follow.backfillDone, { timeout: 3_000, interval: 10 }).toBe(true);
      const before = own(fs)!;
      vanish = { reads: 0 }; // the fresh follow reads the file through, and its window's commit finds it gone
      const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        optionsOf(before.follow).onRestart?.(); // the first follow's file found gone (IX-35 (b))
        await expect.poll(() => own(fs) !== undefined && own(fs) !== before && own(fs)!.follow.backfillDone, { timeout: 3_000, interval: 10 }).toBe(true);
        const fresh = own(fs)!;
        expect(optionsOf(fresh.follow).afresh).toBe(true);
        await pause(100);
        expect(vanish.reads).toBeGreaterThan(0);
        expect(own(fs)).toBe(fresh); // not restarted again
        expect(readProbe()!.counters['fs.index.window.absent']).toBeUndefined();
      } finally {
        said.mockRestore();
      }
    });

    it('restarted again and again before a first window goes out: the third restart is IX-18\'s read again; a window sent starts the count over', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(6));
      const logged: string[] = [];
      const fs = await start({ log: (line: string) => logged.push(line) });
      probe = holdProbe();
      // every follow the session's own key stores, restarted once its start is through and before its first window can
      // go out (an occurrence its window needs lost each time)
      const map = follows(fs);
      const starting = (fs as unknown as { starting: Map<string, unknown> }).starting;
      const set = map.set.bind(map);
      let restarts = 3;
      map.set = (key, entry) => {
        set(key, entry);
        if (key === `${APP}\0` && restarts-- > 0) {
          void (async () => {
            while (starting.has(key)) await Promise.resolve();
            optionsOf(entry.follow).onRestart?.();
          })();
        }
        return map;
      };
      await fs.eventsSnapshot(APP, null);
      await expect.poll(() => restarts < 0 && own(fs)?.follow.backfillDone === true, { timeout: 3_000, interval: 10 }).toBe(true);
      await own(fs)!.follow.started;
      const reading = readProbe()!;
      expect(reading.counters['fs.index.wake.rebuild']?.n).toBe(1); // IX-18's read again, named a rebuild
      expect(reading.fields.wakes).toEqual([expect.objectContaining({ session: APP, role: 'events', kind: 'rebuild', cause: 'index-error' })]);
      expect(logged).toContain(`[fs] transcript index of ${APP}: a first window not sent after 2 restarts; read again`);
      expect(own(fs)!.follow.transcriptIndex).not.toBeNull(); // IX-18's first read again keeps its index
      expect((fs as unknown as { restarts: Map<string, number> }).restarts.size).toBe(0); // its window went out
    });
  });

  // IX-18 while answering: an index that throws inside a page's answer or the seam's (anything but a host command's own
  // refusal) is let go as one that throws in delivery is; the request is not ready (B-12) and the follow is read again
  describe('IX-18 from M2: an index that throws while answering', () => {
    it.each(['page', 'seam'] as const)('a %s whose decode or placement throws: not ready, then the follow is stopped and read again, a rebuild named index-error', async (asked) => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(16));
      const fs = await start({ pageCacheBytes: 0 }); // no cache: the page's rows are read and decoded
      probe = holdProbe();
      const interest = interestOf([APP]);
      fs.watchInterest(interest.value);
      const newest = await fs.eventsSnapshot(APP, null, {}, true);
      const first = historyOf(fs);
      const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const index = first.transcriptIndex!;
        if (asked === 'page') {
          index.decode = () => {
            throw new Error('transcript index: a test failure decoding user.message u3');
          };
          index.firstMessage = () => {
            throw new Error('unused');
          };
          const page = await fs.eventsSnapshot(APP, null, { before: newest.earlier! }, true);
          expect(page).toMatchObject({ events: [], complete: false, earlier: newest.earlier }); // B-12's not-ready page
        } else {
          index.firstMessage = () => {
            throw new Error('transcript index: a test failure placing user.message u3');
          };
          expect(await fs.historySeam(APP, async () => ['u3' as MessageUuid])).toBe(SEAM_READING);
        }
        await expect.poll(() => historyOf(fs) !== undefined && historyOf(fs) !== first, { timeout: 2_000, interval: 10 }).toBe(true);
        expect((first as unknown as { stopped: boolean }).stopped).toBe(true);
        await historyOf(fs).started;
        const reading = readProbe()!;
        expect(reading.counters['fs.index.dropped']?.n).toBe(1);
        expect(reading.counters['fs.index.wake.rebuild']?.n).toBe(1);
        expect(reading.fields.wakes).toEqual([expect.objectContaining({ session: APP, kind: 'rebuild', cause: 'index-error' })]);
        expect(said).toHaveBeenCalledWith('[fs] transcript index let go answering: Error');
        expect((await fs.eventsSnapshot(APP, null, { before: newest.earlier! }, true)).events.length).toBeGreaterThan(0); // the fresh follow answers
      } finally {
        said.mockRestore();
      }
    });

    it('a host command refusal from the index (an unknown cursor) is the request\'s, and lets nothing go', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(8));
      const fs = await start();
      probe = holdProbe();
      await fs.eventsSnapshot(APP, null, {}, true);
      const first = historyOf(fs);
      await expect(fs.eventsSnapshot(APP, null, { before: 'no-such-event' as EventId }, true)).rejects.toThrow(/unknown history cursor/);
      expect(historyOf(fs)).toBe(first);
      expect(first.transcriptIndex).not.toBeNull();
      expect(readProbe()!.counters['fs.index.dropped']).toBeUndefined();
    });
  });

  // The panel's gap-sweep#5: a launch-wide count of comparisons does not say a given read was compared; each read's entry
  // says what its comparison found, so the shadow launch can require a match for the older page after a wake
  describe("each read's shadow outcome on its probe entry (§10's reads)", () => {
    it('match for a page and a seam compared equal, after a wake too; mismatch for one that differs', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(12));
      const fs = await start({ followShadow: 'count' });
      probe = holdProbe();
      const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const interest = interestOf([APP]);
        fs.watchInterest(interest.value);
        const newest = await fs.eventsSnapshot(APP, null, {}, true);
        const older = await fs.eventsSnapshot(APP, null, { before: newest.earlier! }, true);
        await fs.historySeam(APP, async () => ['u3' as MessageUuid]);
        interest.hide(APP);
        await dormant(fs);
        interest.show(APP);
        await awake(fs);
        await fs.eventsSnapshot(APP, null, { before: newest.earlier! }, true);
        const index = historyOf(fs).transcriptIndex!;
        const decode = index.decode.bind(index);
        index.decode = (p, record) => ({ ...decode(p, record), at: '1999-01-01T00:00:00.000Z' });
        await fs.eventsSnapshot(APP, null, { before: older.earlier! }, true); // a page not read before: its rows decoded
        const reads = readProbe()!.fields.reads as { read: string; page: string; shadow?: string }[];
        expect(reads.map((r) => [r.read, r.page, r.shadow])).toEqual([
          ['eventsSnapshot', 'first', 'match'],
          ['eventsSnapshot', 'older', 'match'],
          ['historySeam', 'first', 'match'],
          ['eventsSnapshot', 'older', 'match'], // after the wake
          ['eventsSnapshot', 'older', 'mismatch'],
        ]);
      } finally {
        said.mockRestore();
      }
    });

    // the review's finding 6: a read that takes a provisional window, the read from the start answering it (a transcript no
    // longer than the tail's first rung), carries its comparison too
    it('a provisional read the follow answers: its comparison on its entry', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(12));
      const fs = await start({ followShadow: 'count' });
      probe = holdProbe();
      const page = await fs.eventsSnapshot(APP, null, { provisional: true });
      expect(page.complete).toBe(true);
      expect((readProbe()!.fields.reads as { shadow?: string }[]).map((r) => r.shadow)).toEqual(['match']);
    });

    it('none outside the shadow', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(6));
      const fs = await start();
      probe = holdProbe();
      const newest = await fs.eventsSnapshot(APP, null, {}, true);
      await fs.eventsSnapshot(APP, null, { before: newest.earlier! }, true);
      expect((readProbe()!.fields.reads as { shadow?: string }[]).map((r) => r.shadow)).toEqual([undefined, undefined]);
    });
  });

  describe('acceptance 11: nothing is written, and nothing private is told', () => {
    it('follows, releases, wakes and pages over a store it cannot write to (B-7)', async () => {
      await fixture.addTranscript(DIR, SESSION, longTranscript(16));
      const locked: string[] = [];
      const lock = async (dir: string) => {
        for (const name of await readdir(dir, { withFileTypes: true })) {
          const path = join(dir, name.name);
          if (name.isDirectory()) await lock(path);
          await chmod(path, name.isDirectory() ? 0o555 : 0o444);
          locked.push(path);
        }
      };
      await lock(fixture.paths.configHome);
      await chmod(fixture.paths.configHome, 0o555);
      try {
        const fs = await start();
        const interest = interestOf([APP]);
        fs.watchInterest(interest.value);
        const first = await fs.eventsSnapshot(APP, null, {}, true);
        interest.hide(APP);
        await dormant(fs);
        interest.show(APP);
        await awake(fs);
        const older = await fs.eventsSnapshot(APP, null, { before: first.earlier! }, true);
        expect(older.events.length).toBeGreaterThan(0);
        expect(await fs.historySeam(APP, async () => [] as MessageUuid[])).toMatch(/^history-seam:/);
      } finally {
        await chmod(fixture.paths.configHome, 0o755);
        for (const path of locked.reverse()) await chmod(path, 0o755);
      }
    });

    it('a marked transcript followed, released, woken, reloaded and compared in shadow with a difference forced: no probe entry, counter or log line holds the mark (B-17)', async () => {
      const MARK = 'PRIVATE-MARK-7f3a9c';
      // the eighth turn's rows carry the mark in their uuids too, so its events' ids and a cursor the log holds carry it
      const markIds = (line: string) => line.replace(/"([a-z])8"/g, (_, kind: string) => `"${kind}8-${MARK}"`);
      const marked = longTranscript(12).map((line) => markIds(line.replace(/prompt (\d+) /, `prompt $1 ${MARK} `).replace(/reply (\d+) /, `reply $1 ${MARK} `)));
      const path = await fixture.addTranscript(DIR, SESSION, marked);
      const logged: string[] = [];
      const fs = await start({ followShadow: 'count', log: (line) => logged.push(line) });
      probe = holdProbe();
      const said = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')));
      try {
        const interest = interestOf([APP]);
        fs.watchInterest(interest.value);
        await fs.eventsSnapshot(APP, null, {}, true);
        interest.hide(APP);
        await dormant(fs);
        interest.show(APP);
        await awake(fs);
        await fixture.rewriteFile(path, marked.slice(0, 11 * 5)); // replaced (another inode) and shorter: a reload
        await expect.poll(() => (historyOf(fs) as unknown as { follower: { epoch: number } }).follower.epoch, { timeout: 2_000, interval: 10 }).toBe(1);
        const index = historyOf(fs).transcriptIndex!;
        const decode = index.decode.bind(index);
        index.decode = (p, record) => ({ ...decode(p, record), at: '1999-01-01T00:00:00.000Z' }); // a difference the shadow must find
        await fs.eventsSnapshot(APP, null, {}, true);
        await fs.eventsSnapshot(APP, null, {}, true);
        // the confirming review's R8: a page whose differing events carry the mark in their ids, one asked before a cursor
        // the log holds that carries it, and a seam whose two answers differ and carry it: each said by a fixed label
        await fs.eventsSnapshot(APP, null, { before: 'u9' as EventId }, true);
        await fs.eventsSnapshot(APP, null, { before: `u8-${MARK}` as EventId }, true);
        const firstMessage = index.firstMessage.bind(index);
        index.firstMessage = (uuid) => Math.max(0, firstMessage(uuid) - 1); // a seam one event earlier than the log's
        await fs.historySeam(APP, async () => ['u9' as MessageUuid]);
        index.firstMessage = firstMessage;
                expect(logged.filter((line) => line.includes('transcript index shadow: the seam'))).toHaveLength(1);
        // the panel's scalpel-5#1: an exception whose text carries the mark, from the index answering (a refusal the shadow
        // compares) and from the index taking an event (let go), and then a cursor no follow gave, carrying the mark too:
        // each is said by a fixed category, never by its text
        // R8: an error's class is said from a fixed list, never by its name, which any code may set
        const marking = () => Object.assign(new Error(`a failure carrying ${MARK}`), { name: MARK });
        index.decode = () => {
          throw marking();
        };
        await fs.eventsSnapshot(APP, null, {}, true);
        index.add = () => {
          throw marking();
        };
        await fixture.appendLines(path, longTranscript(12).slice(11 * 5).map((line) => line.replaceAll('prompt 12', `prompt 12 ${MARK}`)));
        await historyOf(fs).poke();
        expect(historyOf(fs).transcriptIndex).toBeNull(); // let go
        await expect(fs.eventsSnapshot(APP, null, { before: `cursor-${MARK}` as EventId }, true)).rejects.toThrow();
        expect(logged).toContain('[fs] transcript index let go taking an event: Error');
        expect(logged.some((line) => line.includes('(the index refused: Error)'))).toBe(true);
        expect(logged.some((line) => line.includes('page before a cursor: the index was let go'))).toBe(true);
        const reading = readProbe()!;
        expect(reading.counters['fs.index.shadowDiff']?.n).toBeGreaterThan(0);
        expect(reading.counters['fs.index.shadowChecks']?.n).toBeGreaterThan(0);
        expect((reading.fields.wakes as { kind: string; cause: string }[]).map((w) => [w.kind, w.cause])).toEqual([['hit', null], ['rebuild', 'replaced']]);
        expect(logged.some((line) => line.includes('transcript index shadow'))).toBe(true);
        expect(JSON.stringify(reading)).not.toContain(MARK);
        for (const line of logged) expect(line).not.toContain(MARK);
      } finally {
        said.mockRestore();
      }
    });
  });
});

describe("acceptance 7's unit check: a history follow's report moves with what it holds, not with its payload", () => {
  // `turns` turns whose prompts and replies are `pad` bytes of text
  const transcript = (turns: number, pad: number) => Buffer.from(`${longTranscript(turns).map((line) => line.replaceAll('x'.repeat(600), 'y'.repeat(pad))).join('\n')}\n`);

  it('two transcripts with the same rows and events, one with ten times the payload, report alike awake and dormant but for literal', async () => {
    const reports = [];
    for (const pad of [300, 3_000]) {
      const follow = new QuietFollow({ appSessionId: APP, sessionId: SESSION, agent: null, reader: new MemoryFileReader(transcript(30, pad)), emit: () => true, index: true });
      await follow.started;
      expect(follow.log).toEqual([]);
      const awakeReport = follow.indexReport()!;
      expect(follow.sleep()).toBe(true);
      reports.push({ awake: awakeReport, dormant: follow.indexReport()! });
      follow.stop();
    }
    for (const state of ['awake', 'dormant'] as const) {
      const [small, large] = [reports[0]![state], reports[1]![state]];
      expect(small.occurrences).toBeGreaterThan(100);
      expect({ ...large, bytes: { ...large.bytes, literal: 0 } }).toEqual({ ...small, bytes: { ...small.bytes, literal: 0 } });
    }
  });
});
