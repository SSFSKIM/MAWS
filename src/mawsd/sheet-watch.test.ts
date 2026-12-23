// The watch of the sheet's records outside the spine (the question sheet's C6.3, docs/doperpowers/plans/
// 2026-11-30-question-sheet-c6-3-phone.md V18, V19; src/mawsd/sheet-watch.ts): while the spine is not loaded, a record
// whose stamp is not the one the notifier kept, a record with none kept, a kept one gone, or nothing kept at all asks
// for a load; the same differences are asked for again only on the backoff, kept in `retry` (written before each ask),
// so a daemon started again does not ask at once for what it already asked; the slow pass sees a change the file events
// missed. Here, the differences that ask; the backoff, the restart and the slow pass are sheet-quiet.test.ts's.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WatchTreeHandle } from '@shared/fs/watch-tree';
import { asked, fixtureSession, rewriteState, seedRecord } from '../../test/support/sheet-records';
import type { SheetRetry } from '../endpoint/index';
import { recordStamp } from '../services/sheet/reader';
import { watchSheets, type SheetWatchDeps } from './sheet-watch';

vi.setConfig({ testTimeout: 20_000 });

const TWO = fixtureSession('two-surfaces');
const REFS = fixtureSession('references');
const GONE = '5eed0000-0000-4000-8000-0000000000fe';
const MINUTE = 60_000;

const scratch: string[] = [];
const stops: Array<() => void> = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A scratch sminos home with `two-surfaces`' record seeded. */
function home(): string {
  const dir = mkdtempSync(join(tmpdir(), 'maws-sheet-watch-'));
  scratch.push(dir);
  seedRecord(dir, 'two-surfaces');
  return dir;
}

/** The stamps on disk now, as the notifier would keep them once it disposed of every record. */
async function stampsOf(sminos: string, sessions: readonly string[]): Promise<Map<string, string>> {
  return new Map(await Promise.all(sessions.map(async (session) => [session, await recordStamp(sminos, session)] as const)));
}

/** A watch over `sminos` with the kept stamps and the file events (`fire`) in the test's hands, its loads counted. */
function watching(sminos: string, kept: ReadonlyMap<string, string>) {
  const state = { kept, passes: 0 };
  let retry: SheetRetry | null = null;
  let loads = 0;
  let listener: (() => void) | null = null;
  const watch = ((_root: string, _options: unknown, heard: () => void) => {
    listener = heard;
    return { close: () => (listener = null), on: () => undefined, reconcileNow: () => {} } as unknown as WatchTreeHandle;
  }) as unknown as NonNullable<SheetWatchDeps['watch']>;
  const stop = watchSheets({
    home: Promise.resolve(sminos),
    kept: () => state.kept,
    loaded: () => false,
    load: () => void (loads += 1),
    retry: {
      get: () => {
        state.passes += 1;
        return retry;
      },
      set: (next) => void (retry = next),
    },
    watch,
    pollMs: 60 * MINUTE,
    now: () => Date.UTC(2026, 10, 30),
    log: () => {},
  });
  stops.push(stop);
  return {
    state,
    loads: () => loads,
    /** Waits for the next pass to have compared (its `retry` read). */
    settled: async (after: number) => vi.waitFor(() => expect(state.passes).toBeGreaterThan(after), { timeout: 3_000, interval: 5 }),
    /** One file event, and the pass it causes. */
    fire: async () => {
      const before = state.passes;
      listener?.();
      await vi.waitFor(() => expect(state.passes).toBeGreaterThan(before), { timeout: 3_000, interval: 5 });
    },
  };
}

describe('the watch outside the spine (V18, V19)', () => {
  it('asks once for a new record, once for a stamp moved, once for a kept record gone', async () => {
    const sminos = home();
    const w = watching(sminos, await stampsOf(sminos, [TWO]));
    await w.settled(0);
    expect(w.loads()).toBe(0);

    seedRecord(sminos, 'references'); // a record with no stamp kept
    await w.fire();
    expect(w.loads()).toBe(1);
    await w.fire();
    expect(w.loads()).toBe(1); // the same difference: within its backoff

    w.state.kept = await stampsOf(sminos, [TWO, REFS]); // disposed of
    rewriteState(sminos, TWO, asked('Which one?', '2026-11-30T10:00:00.000Z', 'call-2')); // a question added: its stamp moved
    await w.fire();
    expect(w.loads()).toBe(2);

    w.state.kept = new Map([...(await stampsOf(sminos, [TWO, REFS])), [GONE, '1:1|-']]); // a record kept that is not on disk
    await w.fire();
    expect(w.loads()).toBe(3);
  });
});

