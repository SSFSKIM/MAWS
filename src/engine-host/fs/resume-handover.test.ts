// Ticket 1176 (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, S-21 and IX-36): at a resume the session's
// `fs.unfollow` hands the event follow's read over to the session's history follow, which goes on from where it is, and
// keeps the history follow it finds. A resume makes two such unfollows (the resume's handoff before the launch, and
// main's at the launch's first status), and the seam's ask may come before or after the second, or land on the event
// follow before any; in every order the transcript is read once and the index built while it is read is the one that
// answers. Through the fs service over a real store, with a reader that counts every read and can hold the follow's
// reads past a point. Synthetic content only.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId, EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import { holdProbe, probing, readProbe } from '@shared/perf/counters';
import { longTranscript, LONG_DIR as DIR, LONG_SESSION as SESSION } from '../../../test/support/long-transcript';
import { StoreFixture } from '../../../test/support/store-fixture';
import type { FileReader } from './chain-follower';
import { FsFileReader, QuietFollow, type Follow } from './follow';
import { FsService, type FsServiceOptions, type InterestSource } from './service';
import { DEBOUNCE_MS, SETTLE_MS } from './watcher';

const APP = 'app-resumed' as AppSessionId;
const OTHER = '44444444-4444-4444-8444-444444444444' as SessionId; // the transcript a `/clear` binds the session to
const WINDOW = { soft: 4 * 1024, hard: 32 * 1024 };
const FOLLOWER_PAGE = 1024 * 1024; // chain-follower.ts PAGE_BYTES: a first read past it is read in more than one read
const LONG_TURNS = 500; // past FOLLOWER_PAGE, so a read can be held partway
const LAUNCH: MessageUuid[] = ['u490' as MessageUuid]; // the launch's first message, as its journal names it
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Read {
  offset: number;
  bytes: number;
}

describe('a resume hands the session\'s read over to its history (ticket 1176)', () => {
  let fixture: StoreFixture;
  let service: FsService | null;
  let probe: (() => void) | null;
  let reads: Read[];
  let emitted: { name: string; payload: { appSessionId?: string; state?: string; message?: string | null } }[];
  // reads past `from` (or every read after the first `after`) wait while held; `waiting` once one does
  let gate: { from: number; after: number; open: Promise<void>; release: () => void; waiting: boolean } | null;
  beforeEach(async () => {
    fixture = await StoreFixture.create();
    service = null;
    probe = null;
    reads = [];
    emitted = [];
    gate = null;
  });
  afterEach(async () => {
    gate?.release();
    service?.stop();
    probe?.();
    await fixture.dispose();
    expect(probing()).toBe(false);
  });

  const hold = (at: { from?: number; after?: number }) => {
    let release!: () => void;
    const open = new Promise<void>((resolve) => (release = resolve));
    gate = { from: at.from ?? Infinity, after: at.after ?? Infinity, open, release, waiting: false };
    return gate;
  };
  const openReader = (locate: () => string | null): FileReader => {
    const inner = new FsFileReader(locate);
    return {
      get path() {
        return inner.path;
      },
      stat: () => inner.stat(),
      read: async (offset, length) => {
        const held = gate;
        if (held && (offset >= held.from || reads.length >= held.after)) {
          held.waiting = true;
          await held.open;
        }
        const bytes = await inner.read(offset, length);
        reads.push({ offset, bytes: bytes.length });
        return bytes;
      },
    };
  };
  const start = async (options: Partial<FsServiceOptions> = {}) => {
    service = new FsService({
      paths: fixture.paths,
      emit: (name, payload) => (emitted.push({ name, payload: payload as never }), true),
      reconcileMs: 60_000,
      followStatMs: 60_000,
      releaseMs: 150,
      log: () => {},
      openReader,
      window: WINDOW,
      ...options,
    });
    await service.start();
    await pause(SETTLE_MS + DEBOUNCE_MS + 50);
    service.bind([{ sessionId: SESSION, appSessionId: APP }]);
    return service;
  };
  const follows = (fs: FsService) => (fs as unknown as { follows: Map<string, { follow: Follow }> }).follows;
  const eventFollowOf = (fs: FsService) => follows(fs).get(`${APP}\0`)?.follow ?? null;
  const historyOf = (fs: FsService) => follows(fs).get(`${APP}\0\0history`)?.follow ?? null;
  const told = (name: string) => emitted.filter((e) => e.name === name && e.payload.appSessionId === APP);
  const states = () => told('fs.followState').map((e) => e.payload.state);
  // every read the follower made from the transcript's start: a read of it again would make a second
  const fromStart = () => reads.filter((r) => r.offset === 0).length;
  const seamOf = (fs: FsService) => fs.historySeam(APP, async () => LAUNCH);

  // The pane's read before the launch (a session read from disk), held past its first page: the event follow is partway
  const partway = async () => {
    const path = await fixture.addTranscript(DIR, SESSION, longTranscript(LONG_TURNS));
    const size = (await new FsFileReader(() => path).stat())!.size;
    expect(size).toBeGreaterThan(FOLLOWER_PAGE);
    const fs = await start();
    const held = hold({ from: FOLLOWER_PAGE });
    const pane = fs.eventsSnapshot(APP, null);
    await expect.poll(() => held.waiting, { timeout: 5_000, interval: 5 }).toBe(true);
    const own = eventFollowOf(fs)!;
    expect(own.backfillDone).toBe(false);
    const index = own.transcriptIndex!;
    expect(index.occurrences).toBeGreaterThan(0); // what it has built of the first page
    return { fs, size, held, pane, index };
  };

  describe.each([
    { second: 'before', order: 'the seam\'s ask comes after main\'s unfollow' },
    { second: 'after', order: 'main\'s unfollow comes after the seam\'s ask' },
  ] as const)('the resume\'s unfollow, then the seam\'s ask, main\'s unfollow $second it ($order)', ({ second }) => {
    it('goes on with the read the event follow began: one read of the transcript, the same index, the seam answered', async () => {
      const { fs, size, held, pane, index } = await partway();
      await fs.unfollow(APP, null); // the resume's handoff, before the launch
      const history = historyOf(fs)!;
      expect(history).toBeInstanceOf(QuietFollow);
      expect(history.transcriptIndex).toBe(index);
      expect(eventFollowOf(fs)).toBeNull();
      expect(fs.state().followed).toEqual([{ appSessionId: APP, agentId: null }]);
      if (second === 'before') await fs.unfollow(APP, null); // main's, at the launch's first status
      const seam = seamOf(fs);
      await pause(20);
      if (second === 'after') await fs.unfollow(APP, null);
      expect(historyOf(fs)).toBe(history); // kept by the second unfollow, whichever side of the ask it came
      held.release();
      expect(await seam).toMatch(/^history-seam:/);
      expect(history.backfillDone).toBe(true);
      expect(history.transcriptIndex).toBe(index);
      expect(history.bytesRead).toBe(size);
      expect(fromStart()).toBe(1);
      // what went out is what a stop sent: the event follow's backfilling, then its stopped with no message; no batch
      expect(states()).toEqual(['backfilling', 'stopped']);
      expect(told('fs.followState').at(-1)!.payload.message).toBeNull();
      expect(told('session.eventBatch')).toEqual([]);
      // the pane's read waited on the follow it asked, and is answered by the one its read went to
      expect((await pane).complete).toBe(true);
      expect(fromStart()).toBe(1);
    });
  });

  it('a seam asked of the event follow before any unfollow, which then hands its read over, is answered by the follow it went to', async () => {
    const { fs, size, held, index } = await partway();
    const seam = seamOf(fs); // lands on the event follow: the session's own answers every request while it stands
    await pause(20);
    await fs.unfollow(APP, null);
    await fs.unfollow(APP, null);
    held.release();
    expect(await seam).toMatch(/^history-seam:/); // not "still reading": the read went on, and was through within the wait
    const history = historyOf(fs)!;
    expect(history.transcriptIndex).toBe(index);
    expect(history.bytesRead).toBe(size);
    expect(fromStart()).toBe(1);
  });

  it('a finished read is kept the same way: no byte read again, and its pages are a fresh history follow\'s', async () => {
    const path = await fixture.addTranscript(DIR, SESSION, longTranscript(40));
    const size = (await new FsFileReader(() => path).stat())!.size;
    const fs = await start();
    expect((await fs.eventsSnapshot(APP, null)).complete).toBe(true);
    expect(reads.filter((r) => r.offset === 0 && r.bytes === size)).toHaveLength(1); // read through in one read
    const index = eventFollowOf(fs)!.transcriptIndex!;
    reads.length = 0;
    await fs.unfollow(APP, null);
    await fs.unfollow(APP, null);
    const history = historyOf(fs)!;
    expect(history).toBeInstanceOf(QuietFollow);
    expect(history.transcriptIndex).toBe(index);
    const journal = async () => ['u30'] as MessageUuid[];
    const seam = (await fs.historySeam(APP, journal))!;
    expect(seam).toMatch(/^history-seam:/);
    expect(reads).toEqual([]); // the seam places itself over the index: nothing read
    const pagesBefore = async (cursor: EventId) => {
      const pages: string[][] = [];
      for (let earlier: EventId | undefined = cursor; earlier !== undefined; ) {
        const page = await fs.eventsSnapshot(APP, null, { before: earlier }, true);
        expect(page.complete).toBe(true);
        pages.unshift(page.events.map((e) => e.id));
        earlier = page.earlier;
      }
      return pages.flat();
    };
    const kept = await pagesBefore(seam);
    expect(reads.filter((r) => r.offset === 0 && r.bytes === size)).toEqual([]); // rows read back for pages, never the file again
    expect(history.bytesRead).toBe(size);
    expect(told('session.eventBatch').length).toBeGreaterThan(0); // the event follow's window, before the handover
    const batches = told('session.eventBatch').length;
    // the same session's history read afresh by a history follow of its own, once the binding is cleared and made again
    await fs.unbind(APP);
    expect(fs.state().followed).toEqual([]);
    await fs.bind([{ sessionId: SESSION, appSessionId: APP }]);
    const fresh = (await fs.historySeam(APP, journal))!;
    expect(historyOf(fs)!.transcriptIndex).not.toBe(index);
    expect(await pagesBefore(fresh)).toEqual(kept);
    expect(told('session.eventBatch')).toHaveLength(batches);
  });

  it('a first window being read back when the read is handed over is not sent: the stop goes out, then nothing (IX-35 (a))', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(40));
    // no pin (IX-30): the first window is read back from its rows on the follower's queue, and that read is held
    const fs = await start({ pinBudgetBytes: 1 });
    const held = hold({ after: 1 });
    void fs.eventsSnapshot(APP, null);
    await expect.poll(() => held.waiting && eventFollowOf(fs)?.backfillDone === true, { timeout: 5_000, interval: 5 }).toBe(true);
    const index = eventFollowOf(fs)!.transcriptIndex!;
    await fs.unfollow(APP, null);
    held.release();
    const history = historyOf(fs)!;
    expect(history.transcriptIndex).toBe(index);
    const newest = await fs.eventsSnapshot(APP, null, {}, true);
    expect(newest.complete).toBe(true);
    expect(newest.events.length).toBeGreaterThan(0);
    await pause(50);
    expect(states()).toEqual(['backfilling', 'stopped']); // its `following` waited behind the window, and went with it
    expect(told('session.eventBatch')).toEqual([]);
    expect(fromStart()).toBe(1);
  });

  it('the follow handed over is a history follow: released unshown it sleeps with its index, which the budget weighs', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(40));
    const fs = await start({ indexBudgetBytes: 1 });
    let shown = new Set([APP]);
    const listeners = new Set<() => void>();
    const interest: InterestSource = { set: () => new Set([APP]), shown: () => shown, onChange: (listener) => (listeners.add(listener), () => listeners.delete(listener)) };
    fs.watchInterest(interest);
    await fs.eventsSnapshot(APP, null);
    await fs.unfollow(APP, null);
    const history = historyOf(fs)!;
    expect(fs.indexEntries().map((e) => [e.role, e.state])).toEqual([['history', 'following']]);
    shown = new Set();
    listeners.forEach((listener) => listener());
    // the reconcile's release pass, past the grace: it sleeps, and the budget (one byte) then lets the dormant index go
    probe = holdProbe();
    (fs as unknown as { releaseUnwanted(now: number): void }).releaseUnwanted(Date.now() + 1_000);
    await expect.poll(() => readProbe()?.counters['fs.index.evicted']?.n ?? 0, { timeout: 2_000, interval: 10 }).toBe(1);
    expect(history.transcriptIndex).toBeNull();
    expect(fs.state().followed).toEqual([]);
  });

  it('its read-through is one line, from the read\'s start, said as the history follow\'s it ended in', async () => {
    probe = holdProbe();
    const { fs, size, held } = await partway();
    await fs.unfollow(APP, null);
    held.release();
    await expect.poll(() => historyOf(fs)?.backfillDone, { timeout: 5_000, interval: 5 }).toBe(true);
    await pause(10);
    const backfills = (readProbe()!.fields.backfills ?? []) as { session: string; quiet: boolean; handedOver?: boolean; bytesRead: number }[];
    expect(backfills.filter((b) => b.session === APP)).toEqual([{ session: APP, quiet: true, at: expect.any(Number), ms: expect.any(Number), bytesRead: size, handedOver: true }]);
  });

  it('a read already through when it is handed over is said again, from its start, as the history follow\'s', async () => {
    probe = holdProbe();
    const path = await fixture.addTranscript(DIR, SESSION, longTranscript(40));
    const size = (await new FsFileReader(() => path).stat())!.size;
    const fs = await start();
    await fs.eventsSnapshot(APP, null);
    await pause(10);
    await fs.unfollow(APP, null);
    const backfills = (readProbe()!.fields.backfills ?? []) as { session: string; at: number; ms: number }[];
    const mine = backfills.filter((b) => b.session === APP);
    expect(mine).toEqual([
      { session: APP, quiet: false, at: expect.any(Number), ms: expect.any(Number), bytesRead: size },
      { session: APP, quiet: true, at: mine[0]!.at, ms: mine[0]!.ms, bytesRead: size, handedOver: true },
    ]);
  });

  it('an index that throws in a read the event follow began before the handover is let go by the history follow, and read again (IX-18)', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(40));
    const fs = await start({ pinBudgetBytes: 1 }); // no pin: the first window is read back on the follower's queue
    const held = hold({ after: 0 });
    void fs.eventsSnapshot(APP, null);
    await expect.poll(() => eventFollowOf(fs) !== null && held.waiting, { timeout: 5_000, interval: 5 }).toBe(true);
    // the event follow's window read back, held, then failing as an index fault would (not the file refusing a row)
    const own = eventFollowOf(fs)!;
    const index = own.transcriptIndex!;
    const followIndex = (own as unknown as { indexed: { window: (...args: unknown[]) => Promise<unknown> } }).indexed;
    let fail!: () => void;
    const failing = new Promise<void>((resolve) => (fail = resolve));
    let asked = false;
    followIndex.window = async () => {
      asked = true;
      await failing;
      throw new Error('an index fault');
    };
    held.release();
    await expect.poll(() => asked, { timeout: 5_000, interval: 5 }).toBe(true);
    await fs.unfollow(APP, null);
    const history = historyOf(fs)!;
    expect(history.transcriptIndex).toBe(index);
    fail();
    // the history follow holds the index the fault is in: it lets it go, and the session's history is read again
    await expect.poll(() => historyOf(fs) !== history && historyOf(fs)?.backfillDone === true, { timeout: 5_000, interval: 10 }).toBe(true);
    expect(history.transcriptIndex).toBeNull();
    expect(historyOf(fs)!.transcriptIndex).not.toBe(index);
    expect(fromStart()).toBe(2);
    expect((await fs.eventsSnapshot(APP, null, {}, true)).complete).toBe(true);
  });

  it('a live session rebound (a `/clear`) after the handover is not followed again with events: its kept history goes', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(10));
    await fixture.addTranscript(DIR, OTHER, longTranscript(6).map((line) => line.replaceAll(SESSION, OTHER)));
    const fs = await start();
    await fs.eventsSnapshot(APP, null);
    await fs.unfollow(APP, null);
    await fs.unfollow(APP, null);
    const batches = told('session.eventBatch').length;
    const followStates = told('fs.followState').length;
    await fs.bind([{ sessionId: OTHER, appSessionId: APP }]);
    await fixture.appendLines(fixture.transcriptPath(OTHER), longTranscript(7).slice(-5).map((line) => line.replaceAll(SESSION, OTHER)));
    await pause(SETTLE_MS + DEBOUNCE_MS + 100);
    expect(fs.state().followed).toEqual([]);
    expect(told('session.eventBatch')).toHaveLength(batches);
    expect(told('fs.followState')).toHaveLength(followStates);
  });

  it('unbind stops the history the unfollow kept', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(10));
    const fs = await start();
    await fs.eventsSnapshot(APP, null);
    await fs.unfollow(APP, null);
    expect(fs.state().followed).toEqual([{ appSessionId: APP, agentId: null }]);
    await fs.unbind(APP);
    expect(fs.state().followed).toEqual([]);
  });
});
