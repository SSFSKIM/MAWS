// The watch of the sheet's records outside the spine (the question sheet's C6.3, docs/doperpowers/plans/
// 2026-11-30-question-sheet-c6-3-phone.md V18, V19; src/mawsd/sheet-watch.ts): while the spine is not loaded, a record
// whose stamp is not the one the notifier kept, a record with none kept, a kept one gone, or nothing kept at all asks
// for a load; the same differences are asked for again only on the backoff, kept in `retry` (written before each ask),
// so a daemon started again does not ask at once for what it already asked; the slow pass sees a change the file events
// missed; and it reads no record, only lists and stamps them.
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WatchTreeHandle } from '@shared/fs/watch-tree';
import { asked, fixtureSession, rewriteState, seedRecord } from '../../test/support/sheet-records';
import type { SheetRetry } from '../endpoint/index';
import { recordStamp } from '../services/sheet/reader';
import { retryWaitMs, watchSheets, type SheetWatchDeps } from './sheet-watch';

vi.setConfig({ testTimeout: 20_000 });

const TWO = fixtureSession('two-surfaces');
const REFS = fixtureSession('references');
const GONE = '5eed0000-0000-4000-8000-0000000000fe';
const MINUTE = 60_000;

const scratch: string[] = [];
const stops: Array<() => void> = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  for (const dir of scratch.splice(0)) {
    try {
      chmodSync(join(dir, 'sheet', TWO, 'state.json'), 0o600);
    } catch {
      // not made unreadable here
    }
    rmSync(dir, { recursive: true, force: true });
  }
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

/**
 * A watch over `sminos` with everything in the test's hands: the kept stamps, the spine's state, the clock, the backoff's
 * store, and the file events (`fire`, or none at all with `deaf`). `steps` holds each `retry` write and each load, in order.
 */
function watching(sminos: string, options: { kept?: ReadonlyMap<string, string> | null; retry?: { value: SheetRetry | null }; deaf?: boolean; pollMs?: number; clock?: { at: number } } = {}) {
  const state = { kept: options.kept === undefined ? new Map<string, string>() : options.kept, loaded: false, passes: 0 };
  const retry = options.retry ?? { value: null };
  const clock = options.clock ?? { at: Date.UTC(2026, 10, 30) };
  const steps: string[] = [];
  let listener: (() => void) | null = null;
  const watch = ((_root: string, _options: unknown, heard: () => void) => {
    if (!options.deaf) listener = heard;
    return { close: () => (listener = null), on: () => undefined, reconcileNow: () => {} } as unknown as WatchTreeHandle;
  }) as unknown as NonNullable<SheetWatchDeps['watch']>;
  const stop = watchSheets({
    home: Promise.resolve(sminos),
    kept: () => state.kept,
    loaded: () => state.loaded,
    load: () => void steps.push('load'),
    retry: {
      get: () => {
        state.passes += 1;
        return retry.value;
      },
      set: (next) => {
        retry.value = next;
        steps.push(next === null ? 'clear' : `retry ${next.tries}`);
      },
    },
    watch,
    pollMs: options.pollMs ?? 60 * MINUTE,
    now: () => clock.at,
    log: () => {},
  });
  stops.push(stop);
  const loads = () => steps.filter((step) => step === 'load').length;
  return {
    state,
    retry,
    clock,
    steps,
    loads,
    stop,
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
  it('with nothing kept asks one load at once, written to `retry` before the load, and not again on the next pass', async () => {
    const w = watching(home(), { kept: null });
    await w.settled(0);
    expect(w.steps).toEqual(['retry 1', 'load']);
    await w.fire();
    expect(w.loads()).toBe(1);
  });

  it('asks nothing while what is on disk is what was kept, and a pass with no difference clears `retry`', async () => {
    const sminos = home();
    const w = watching(sminos, { kept: await stampsOf(sminos, [TWO]), retry: { value: { of: 'an older difference', at: 0, tries: 3 } } });
    await w.settled(0);
    expect(w.steps).toEqual(['clear']);
    expect(w.retry.value).toBeNull();
  });

  it('asks once for a new record, once for a stamp moved, once for a kept record gone', async () => {
    const sminos = home();
    const w = watching(sminos, { kept: await stampsOf(sminos, [TWO]) });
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

  it('asks nothing while the spine is loaded (its own service follows the records), and asks once it is not', async () => {
    const w = watching(home(), { kept: new Map(), pollMs: 40 });
    w.state.loaded = true;
    await new Promise((resolve) => setTimeout(resolve, 200)); // the first pass and a few slow ones
    expect(w.steps).toEqual([]);
    w.state.loaded = false;
    await vi.waitFor(() => expect(w.steps).toEqual(['retry 1', 'load']), { timeout: 2_000, interval: 10 });
  });

  it('asks again for the same differences only once the backoff has passed on its clock: 1, 2, 4, 8 minutes, then every 10', async () => {
    const w = watching(home(), { kept: new Map() });
    await w.settled(0);
    expect(w.loads()).toBe(1);
    const asks: number[] = [0];
    const start = w.clock.at;
    for (let minute = 1; minute <= 40; minute++) {
      w.clock.at = start + minute * MINUTE;
      await w.fire();
      if (w.loads() > asks.length) asks.push(minute);
    }
    expect(asks).toEqual([0, 1, 3, 7, 15, 25, 35]);
    expect([1, 2, 3, 4, 5, 6].map(retryWaitMs)).toEqual([MINUTE, 2 * MINUTE, 4 * MINUTE, 8 * MINUTE, 10 * MINUTE, 10 * MINUTE]);
    // each ask written before it was made
    expect(w.steps.slice(0, 4)).toEqual(['retry 1', 'load', 'retry 2', 'load']);
  });

  it('started again over the same kept `retry` (a daemon started again after a release) does not ask at once for what it asked for', async () => {
    const sminos = home();
    const retry = { value: null as SheetRetry | null };
    const clock = { at: Date.UTC(2026, 10, 30) };
    const first = watching(sminos, { kept: new Map(), retry, clock });
    await first.settled(0);
    expect(first.loads()).toBe(1);
    first.stop();
    clock.at += 30_000;
    const second = watching(sminos, { kept: new Map(), retry, clock });
    await second.settled(0);
    expect(second.loads()).toBe(0);
    second.stop();
    clock.at += 31_000;
    const third = watching(sminos, { kept: new Map(), retry, clock });
    await third.settled(0);
    expect(third.loads()).toBe(1);
  });

  it('over an hour with nothing ever disposed of and a new process at each minute, asks at most what the backoff allows', async () => {
    const sminos = home();
    const retry = { value: null as SheetRetry | null };
    const clock = { at: Date.UTC(2026, 10, 30) };
    const asks: number[] = [];
    for (let minute = 0; minute < 60; minute++) {
      clock.at = Date.UTC(2026, 10, 30) + minute * MINUTE;
      const w = watching(sminos, { kept: new Map(), retry, clock });
      await w.settled(0);
      if (w.loads() > 0) asks.push(minute);
      w.stop();
    }
    expect(asks).toEqual([0, 1, 3, 7, 15, 25, 35, 45, 55]);
  });

  it('sees a change within one slow pass when the file events are deaf', async () => {
    const sminos = home();
    const w = watching(sminos, { kept: await stampsOf(sminos, [TWO]), deaf: true, pollMs: 150 });
    await w.settled(0);
    expect(w.loads()).toBe(0);
    rewriteState(sminos, TWO, asked('Which one?', '2026-11-30T10:00:00.000Z', 'call-2'));
    const at = Date.now();
    await vi.waitFor(() => expect(w.loads()).toBe(1), { timeout: 2_000, interval: 10 });
    expect(Date.now() - at).toBeLessThan(1_000);
  });

  it('opens no record file: a state.json no one may read is still listed and stamped', async () => {
    const sminos = home();
    const kept = await stampsOf(sminos, [TWO]);
    chmodSync(join(sminos, 'sheet', TWO, 'state.json'), 0o000);
    const w = watching(sminos, { kept });
    await w.settled(0);
    expect(w.steps).toEqual([]); // listed, stamped as kept: no difference, no read refused
    w.state.kept = new Map();
    await w.fire();
    expect(w.loads()).toBe(1);
  });

  it('logs a pass whose backoff write fails, asks no load then, and tries again at the next pass', async () => {
    const lines: string[] = [];
    let refuse = true;
    let loads = 0;
    const deaf = (() => ({ close: () => {}, on: () => undefined, reconcileNow: () => {} }) as unknown as WatchTreeHandle) as unknown as NonNullable<SheetWatchDeps['watch']>;
    stops.push(
      watchSheets({
        home: Promise.resolve(home()),
        kept: () => new Map(),
        loaded: () => false,
        load: () => void (loads += 1),
        retry: {
          get: () => null,
          set: () => {
            if (refuse) throw new Error('the endpoint state refuses writes');
          },
        },
        watch: deaf,
        pollMs: 40,
        log: (line) => void lines.push(line),
      }),
    );
    await vi.waitFor(() => expect(lines.some((line) => line.includes('a pass failed (the endpoint state refuses writes)'))).toBe(true), { timeout: 3_000, interval: 10 });
    expect(loads).toBe(0);
    refuse = false;
    await vi.waitFor(() => expect(loads).toBeGreaterThan(0), { timeout: 3_000, interval: 10 });
  });
});

