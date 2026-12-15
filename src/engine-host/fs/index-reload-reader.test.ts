// The transcript index, Stage 2 (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, acceptance 9 and M4's
// entry decision): a reader is never left waiting by a reload. A session written elsewhere has an event-delivering follow,
// read through `session.events` by the renderer's session source (`eventsOnceKnown` in
// src/renderer/src/transcript/source/ipc.ts). That reader asks for the newest window; an empty incomplete answer is "still
// reading", and it asks again at a sign (an `fs.followState` other than `backfilling` for the session, or a batch of its
// events), up to BACKFILL_WAIT_MS from the first such answer. The model below is that reader's loop. The reload is held
// past SNAPSHOT_WAIT_MS and delivers nothing (the file replaced with the same lines), so whatever brings the reader back is
// the reload's own end, never a later write to the transcript. Synthetic content only.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { longTranscript, LONG_DIR as DIR, LONG_SESSION as SESSION } from '../../../test/support/long-transcript';
import { StoreFixture } from '../../../test/support/store-fixture';
import type { FileReader } from './chain-follower';
import { FsFileReader, SNAPSHOT_WAIT_MS, type Follow, type HistoryPage } from './follow';
import { FsService } from './service';
import { DEBOUNCE_MS, SETTLE_MS } from './watcher';

const APP = 'app-reload-reader' as AppSessionId;
const WINDOW = { soft: 4 * 1024, hard: 32 * 1024 };
const READER_BOUND_MS = 30_000; // well inside the renderer's BACKFILL_WAIT_MS (60 s): a reader still waiting then was left waiting
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Emitted {
  name: string;
  payload: { appSessionId?: string; agentId?: string | null; state?: string; events?: unknown[] };
  at: number;
}

describe('a reader through a reload (the transcript index, acceptance 9)', () => {
  let fixture: StoreFixture;
  let service: FsService | null;
  let gate: { open: Promise<void>; release: () => void } | null; // every read waits while held: a reload held mid-read
  let emitted: Emitted[];
  let signs: Set<() => void>;
  beforeEach(async () => {
    fixture = await StoreFixture.create();
    service = null;
    gate = null;
    emitted = [];
    signs = new Set();
  });
  afterEach(async () => {
    gate?.release();
    service?.stop();
    await fixture.dispose();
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
      stat: () => inner.stat(),
      read: async (offset, length) => {
        if (gate) await gate.open;
        return inner.read(offset, length);
      },
    };
  };
  const start = async () => {
    service = new FsService({
      paths: fixture.paths,
      emit: (name, payload) => {
        emitted.push({ name, payload: payload as Emitted['payload'], at: performance.now() });
        for (const sign of signs) sign();
        return true;
      },
      reconcileMs: 60_000,
      followStatMs: 60_000,
      log: () => {},
      openReader,
      window: WINDOW,
    });
    await service.start();
    await pause(SETTLE_MS + DEBOUNCE_MS + 50);
    service.bind([{ sessionId: SESSION, appSessionId: APP }]);
    return service;
  };
  const sessionFollow = (fs: FsService): Follow => (fs as unknown as { follows: Map<string, { follow: Follow }> }).follows.get(`${APP}\0`)!.follow;

  // The renderer's session source, reading a newest window (eventsOnceKnown): a sign is listened for before each read, an
  // empty incomplete answer waits for one, and any other answer is the one it keeps
  const readAsTheRendererDoes = async (fs: FsService): Promise<{ page: HistoryPage; asks: number }> => {
    const deadline = performance.now() + READER_BOUND_MS;
    let asks = 0;
    for (;;) {
      let signalled = false;
      let wake: (() => void) | null = null;
      const sign = () => {
        const last = emitted[emitted.length - 1]!;
        const ours = last.payload.appSessionId === APP && (last.name === 'session.eventBatch' || (last.name === 'fs.followState' && last.payload.agentId === null && last.payload.state !== 'backfilling'));
        if (!ours) return;
        signalled = true;
        wake?.();
      };
      signs.add(sign);
      try {
        asks += 1;
        const page = await fs.eventsSnapshot(APP, null, {});
        if (!(page.events.length === 0 && !page.complete)) return { page, asks };
        if (!signalled) {
          const woke = await new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(false), Math.max(0, deadline - performance.now()));
            wake = () => {
              clearTimeout(timer);
              resolve(true);
            };
          });
          if (!woke) return { page, asks }; // left waiting
        }
      } finally {
        signs.delete(sign);
      }
    }
  };

  // IX-27: the read waits out the reload up to SNAPSHOT_WAIT_MS, answers not ready past it, and the reload's `following`
  // brings the reader back (written first and held failing until M4 built it)
  it('a newest-window read taken during a reload longer than the wait reaches a complete page, with no further event from the transcript', async () => {
    const lines = longTranscript(30);
    const path = await fixture.addTranscript(DIR, SESSION, lines);
    const fs = await start();
    const before = await fs.eventsSnapshot(APP, null, {});
    expect(before.complete).toBe(true);
    expect(before.events.length).toBeGreaterThan(0);
    const follow = sessionFollow(fs);
    expect(follow.state).toBe('following');

    // The file replaced with the same lines (a new inode, the engine's GC shape): the next poke reloads, and the fresh read
    // finds every record already delivered, so the reload delivers nothing. Its read is held past SNAPSHOT_WAIT_MS.
    await fixture.rewriteFile(path, lines);
    gate = held();
    const reloadBegan = emitted.length;
    const poked = follow.poke();
    await expect.poll(() => follow.state, { timeout: 2_000, interval: 5 }).toBe('reloading');

    const reading = readAsTheRendererDoes(fs);
    await pause(SNAPSHOT_WAIT_MS + 250);
    gate.release();
    gate = null;
    await poked;
    const { page, asks } = await reading;

    expect(asks).toBe(2); // the first answer was not ready, past the wait
    expect(follow.state).toBe('following');
    // no event of the transcript was sent after the reload began: what brought the reader back is the reload's end
    const sentSince = emitted.slice(reloadBegan).filter((e) => e.name === 'session.eventBatch' && e.payload.appSessionId === APP);
    expect(sentSince.flatMap((e) => e.payload.events ?? [])).toEqual([]);
    // the reader holds the newest window, whole: the same page as before the reload, `complete`
    expect(page.complete).toBe(true);
    expect(JSON.stringify(page)).toBe(JSON.stringify(before));
  }, 20_000);

  it('a newest-window read taken during a reload shorter than the wait is answered complete, with no not-ready answer', async () => {
    const lines = longTranscript(30);
    const path = await fixture.addTranscript(DIR, SESSION, lines);
    const fs = await start();
    const before = await fs.eventsSnapshot(APP, null, {});
    expect(before.complete).toBe(true);
    const follow = sessionFollow(fs);
    await fixture.rewriteFile(path, lines);
    gate = held();
    const poked = follow.poke();
    await expect.poll(() => follow.state, { timeout: 2_000, interval: 5 }).toBe('reloading');

    const reading = readAsTheRendererDoes(fs);
    await pause(SNAPSHOT_WAIT_MS / 4);
    gate.release();
    gate = null;
    await poked;
    const { page, asks } = await reading;
    expect(asks).toBe(1); // the one read waited for the reload and answered it
    expect(page.complete).toBe(true);
    expect(JSON.stringify(page)).toBe(JSON.stringify(before));
  }, 20_000);
});
