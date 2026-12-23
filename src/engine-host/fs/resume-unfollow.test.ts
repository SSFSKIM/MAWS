// Ticket 1176 (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, S-21 and IX-36): a resume sends two
// `fs.unfollow` with no agent, its own handoff before the launch and main's at the launch's first status, and the second
// races the seam's ask. The handoff stops every follow, as before; main's says `keep: 'history'` and keeps the session's
// history follow, so the history is read once at launch in either order. Not one whose index ends in the exit its
// follower supplied, which a seam would otherwise be placed on. A history follow read before the handoff is never kept:
// it may miss the last turn its writer appended, or supply an exit once its read ends. A rebind of the live session
// follows nothing again with events, `unbind` stops everything, and IX-18's fault state is the transcript's. Through the
// fs service over a real store and registry, with a reader that counts every read and can hold the follow's reads past a
// point, and a watcher that can be kept from hearing the transcript. Synthetic content only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import { longTranscript, LONG_DIR as DIR, LONG_SESSION as SESSION } from '../../../test/support/long-transcript';
import { StoreFixture } from '../../../test/support/store-fixture';
import type { FileReader } from './chain-follower';
import { FsFileReader, SEAM_READING, type Follow } from './follow';
import { FsService, type FsServiceOptions } from './service';
import { TranscriptIndex } from './transcript-index';
import { recursiveWatch } from '@shared/fs/watch-tree';
import { DEBOUNCE_MS, SETTLE_MS, STORE_RECONCILE_MS, type WatchFn } from './watcher';

const APP = 'app-resumed' as AppSessionId;
const OTHER = '44444444-4444-4444-8444-444444444444' as SessionId; // the transcript a `/clear` binds the session to
const WINDOW = { soft: 4 * 1024, hard: 32 * 1024 };
const FOLLOWER_PAGE = 1024 * 1024; // chain-follower.ts PAGE_BYTES: a first read past it is read in more than one read
const LAUNCH: MessageUuid[] = ['u490' as MessageUuid]; // the launch's first message, as its journal names it
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('a resume\'s unfollow keeps the session\'s history (ticket 1176)', () => {
  let fixture: StoreFixture;
  let service: FsService | null;
  let reads: { offset: number; bytes: number }[];
  let emitted: { name: string; payload: { appSessionId?: string | null; sessionId?: string; holder?: { kind: string } } }[];
  // reads past `from` wait while held; `waiting` once one does
  let gate: { from: number; open: Promise<void>; release: () => void; waiting: boolean } | null;
  let deaf: boolean; // the watcher hears nothing of the session's transcript while set
  beforeEach(async () => {
    fixture = await StoreFixture.create();
    service = null;
    reads = [];
    emitted = [];
    gate = null;
    deaf = false;
  });
  afterEach(async () => {
    gate?.release();
    service?.stop();
    await fixture.dispose();
  });

  const hold = (from: number) => {
    let release!: () => void;
    const open = new Promise<void>((resolve) => (release = resolve));
    gate = { from, open, release, waiting: false };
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
        if (held && offset >= held.from) {
          held.waiting = true;
          await held.open;
        }
        const bytes = await inner.read(offset, length);
        reads.push({ offset, bytes: bytes.length });
        return bytes;
      },
    };
  };
  const realWatch = recursiveWatch(process.platform, { reconcileMs: STORE_RECONCILE_MS });
  const watch: WatchFn = (path, options, listener) => realWatch(path, options, (event, filename) => (deaf && filename?.includes(SESSION) ? undefined : listener(event, filename)));
  const start = async (options: Partial<FsServiceOptions> = {}) => {
    service = new FsService({
      watch,
      paths: fixture.paths,
      emit: (name, payload) => (emitted.push({ name, payload: payload as never }), true),
      reconcileMs: 60_000,
      followStatMs: 60_000,
      log: () => {},
      openReader,
      window: WINDOW,
      ...options,
    });
    await service.start();
    await pause(SETTLE_MS + DEBOUNCE_MS + 50);
    await service.bind([{ sessionId: SESSION, appSessionId: APP }]);
    return service;
  };
  const follows = (fs: FsService) => (fs as unknown as { follows: Map<string, { follow: Follow }> }).follows;
  const historyOf = (fs: FsService) => follows(fs).get(`${APP}\0\0history`)?.follow ?? null;
  const eventFollowOf = (fs: FsService) => follows(fs).get(`${APP}\0`)?.follow ?? null;
  const told = (name: string) => emitted.filter((e) => e.name === name && e.payload.appSessionId === APP);
  // every read from the transcript's start since `since`: a read of the whole history again makes another
  const fromStart = (since = 0) => reads.slice(since).filter((r) => r.offset === 0).length;
  const holderTold = () => emitted.filter((e) => e.name === 'fs.holderChanged' && e.payload.sessionId === SESSION && e.payload.holder?.kind !== 'none').length;
  // the launch: its process's registry record, as the engine writes one, seen by the host as the session's holder
  const launch = async () => {
    const told = holderTold();
    await fixture.addRegistryRecord(process.pid, { sessionId: SESSION, cwd: DIR, startedAt: Date.now() });
    await expect.poll(holderTold, { timeout: 5_000 }).toBeGreaterThan(told);
  };
  const KEEP = 'history' as const; // main's unfollow at the launch's first status

  describe.each([
    { second: 'before', order: 'the seam\'s ask comes after main\'s unfollow' },
    { second: 'after', order: 'main\'s unfollow lands while the seam\'s history follow reads' },
  ] as const)('the resume\'s handoff, the launch, then main\'s unfollow $second the seam\'s ask ($order)', ({ second }) => {
    it('reads the history once at launch, and the seam is answered from that read', async () => {
      const path = await fixture.addTranscript(DIR, SESSION, longTranscript(500));
      const size = (await new FsFileReader(() => path).stat())!.size;
      expect(size).toBeGreaterThan(FOLLOWER_PAGE); // so the history's read can be held partway
      const fs = await start();
      await fs.eventsSnapshot(APP, null); // the pane's read from disk before the resume
      await fs.unfollow(APP, null); // the resume's handoff: the event follow stops, as before
      expect(eventFollowOf(fs)).toBeNull();
      await launch();
      const since = reads.length;
      const held = hold(FOLLOWER_PAGE);
      if (second === 'before') await fs.unfollow(APP, null, undefined, KEEP); // main's, at the launch's first status
      const seam = fs.historySeam(APP, async () => LAUNCH);
      await expect.poll(() => held.waiting, { timeout: 5_000, interval: 5 }).toBe(true);
      const history = historyOf(fs)!;
      const index = history.transcriptIndex;
      expect(index).not.toBeNull();
      if (second === 'after') await fs.unfollow(APP, null, undefined, KEEP); // lands on the history follow still reading: it stays
      expect(historyOf(fs)).toBe(history);
      held.release();
      const cursor = await seam;
      expect(cursor).not.toBe(SEAM_READING);
      expect(cursor).toMatch(/^history-seam:/);
      expect(historyOf(fs)).toBe(history);
      expect(history.transcriptIndex).toBe(index);
      expect(history.bytesRead).toBe(size);
      expect(fromStart(since)).toBe(1);
      // the pages before the seam come from that read, with no read from the start again
      const older = await fs.eventsSnapshot(APP, null, { before: cursor! }, true);
      expect(older.complete).toBe(true);
      expect(older.events.length).toBeGreaterThan(0);
      expect(fromStart(since)).toBe(1);
    });
  });

  it('a history follow whose index ends in the exit its follower supplied is stopped, and the seam is placed on a transcript row', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(10));
    const fs = await start();
    // read with no live process: the follower supplies the exit at the end of the read (X-168)
    await fs.eventsSnapshot(APP, null, {}, true);
    const placed = historyOf(fs)!.placed();
    expect(placed.at(placed.length - 1)!.kind).toBe('process.exited');
    await fs.unfollow(APP, null, undefined, KEEP);
    expect(historyOf(fs)).toBeNull();
    expect(fs.state().followed).toEqual([]);
    // the launch, before it has written a message: the seam's read, made with the process live, supplies none
    await launch();
    const seam = (await fs.historySeam(APP, async () => []))!;
    expect(seam).toMatch(/^history-seam:/);
    expect(seam).not.toContain(':exited');
    const fresh = historyOf(fs)!.placed();
    expect(fresh.at(fresh.length - 1)!.kind).not.toBe('process.exited');
  });

  it('the resume\'s handoff stops a history follow read before it, so a last turn it never heard is in the older pages', async () => {
    const path = await fixture.addTranscript(DIR, SESSION, longTranscript(10));
    const fs = await start();
    await launch(); // the earlier run, whose seam started the history follow
    expect(await fs.historySeam(APP, async () => [])).toMatch(/^history-seam:/);
    const earlier = historyOf(fs)!;
    // its writer appends its last turn, and the watcher and the poll have caught neither that nor its exit; the registry
    // record stays, the resumed process's here
    deaf = true;
    await fixture.appendLines(path, longTranscript(11).slice(-5));
    await pause(SETTLE_MS + DEBOUNCE_MS + 100);
    const heard = earlier.placed();
    expect(heard.at(heard.length - 1)!.id).toBe('d10'); // its cut: the turn before the last
    await fs.unfollow(APP, null); // the resume's handoff
    expect(historyOf(fs)).toBeNull();
    const cursor = (await fs.historySeam(APP, async () => []))!;
    await fs.unfollow(APP, null, undefined, KEEP); // main's, at the launch's first status
    const older = await fs.eventsSnapshot(APP, null, { before: cursor }, true);
    expect(older.events.some((event) => event.id === 'u11')).toBe(true);
  });

  it('a read from before the handoff that ends after it, holderless, is not the seam\'s: the seam asked before main\'s unfollow is a transcript row', async () => {
    const path = await fixture.addTranscript(DIR, SESSION, longTranscript(500));
    expect((await new FsFileReader(() => path).stat())!.size).toBeGreaterThan(FOLLOWER_PAGE);
    const fs = await start();
    // an earlier run's read of the older pages, still reading at the handoff, with no process live
    const held = hold(FOLLOWER_PAGE);
    const prior = fs.eventsSnapshot(APP, null, {}, true).catch(() => null);
    await expect.poll(() => held.waiting, { timeout: 5_000, interval: 5 }).toBe(true);
    expect(historyOf(fs)).not.toBeNull();
    await fs.unfollow(APP, null); // the resume's handoff
    expect(historyOf(fs)).toBeNull();
    // the read goes on and ends before the launch: a follow that went on with it would supply the exit
    held.release();
    await prior;
    await pause(50);
    await launch();
    const cursor = (await fs.historySeam(APP, async () => []))!;
    expect(cursor).toMatch(/^history-seam:/);
    expect(cursor).not.toContain(':exited');
    await fs.unfollow(APP, null, undefined, KEEP); // main's, after the seam's ask
    expect(historyOf(fs)).not.toBeNull();
    const older = await fs.eventsSnapshot(APP, null, { before: cursor }, true);
    expect(older.events.some((event) => event.id === 'u500')).toBe(true);
  });

  it('a live session rebound (a `/clear`) is not followed again with events: its kept history follow goes as stale', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(10));
    await fixture.addTranscript(DIR, OTHER, longTranscript(6).map((line) => line.replaceAll(SESSION, OTHER)));
    const fs = await start();
    await launch();
    expect(await fs.historySeam(APP, async () => [])).toMatch(/^history-seam:/);
    await fs.unfollow(APP, null, undefined, KEEP);
    expect(fs.state().followed).toEqual([{ appSessionId: APP, agentId: null }]); // the history follow, kept
    const batches = told('session.eventBatch').length;
    const states = told('fs.followState').length;
    await fs.bind([{ sessionId: OTHER, appSessionId: APP }]);
    await fixture.appendLines(fixture.transcriptPath(OTHER), longTranscript(7).slice(-5).map((line) => line.replaceAll(SESSION, OTHER)));
    await pause(SETTLE_MS + DEBOUNCE_MS + 100);
    expect(fs.state().followed).toEqual([]);
    expect(told('session.eventBatch')).toHaveLength(batches);
    expect(told('fs.followState')).toHaveLength(states);
  });

  it('unbind stops the history follow the unfollow kept', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(10));
    const fs = await start();
    await launch();
    await fs.historySeam(APP, async () => []);
    await fs.unfollow(APP, null, undefined, KEEP);
    expect(fs.state().followed).toEqual([{ appSessionId: APP, agentId: null }]);
    await fs.unbind(APP);
    expect(fs.state().followed).toEqual([]);
  });

  it('IX-18: the session\'s event follow and its history follow share the transcript\'s fault state', async () => {
    await fixture.addTranscript(DIR, SESSION, longTranscript(6));
    const lines: string[] = [];
    const fs = await start({ log: (line: string) => lines.push(line) });
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const add = vi.spyOn(TranscriptIndex.prototype, 'add').mockImplementation(() => {
      throw new Error('transcript index: a test failure for user.message u1');
    });
    try {
      await fs.eventsSnapshot(APP, null);
      // the event follow's index threw on its read and on its read again: it answers from a log, with no index
      await expect.poll(() => eventFollowOf(fs)?.transcriptIndex === null && eventFollowOf(fs)?.backfillDone === true, { timeout: 3_000, interval: 10 }).toBe(true);
      add.mockRestore();
      await fs.unfollow(APP, null);
      // the history follow reads the same transcript: it is followed with no index from the start, not read with one again
      const page = await fs.eventsSnapshot(APP, null, {}, true);
      expect(page.events.some((event) => event.id === 'u6')).toBe(true);
      expect(historyOf(fs)!.transcriptIndex).toBeNull();
      expect(lines.filter((line) => line.includes('no index'))).toHaveLength(1);
    } finally {
      add.mockRestore();
      said.mockRestore();
    }
  });
});
