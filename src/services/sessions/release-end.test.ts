// MAWS #974: `sminos release <id> --end` when the person archives or deletes a session, once at a time, and again on a
// ladder while sminos answers 1 (its delivery lock busy) or not at all.
import { describe, expect, it } from 'vitest';
import type { ReleaseAnswer } from '../sheet/release';
import { RELEASE_END_RETRY_MS, startReleaseEnder } from './release-end';

function world(answers: ReleaseAnswer[], located = true) {
  const calls: string[] = [];
  const timers: { ms: number; run: () => void; cancelled: boolean }[] = [];
  const logs: string[] = [];
  let release!: () => void;
  let held: Promise<void> | null = null;
  const ender = startReleaseEnder({
    locate: async () => (located ? { path: '/bin/sminos', env: {} } : null),
    call: async (_cli, session, end) => {
      calls.push(`${session}${end ? ' --end' : ''}`);
      if (held !== null) await held;
      return answers.shift() ?? 'done';
    },
    after: (ms, run) => {
      const timer = { ms, run, cancelled: false };
      timers.push(timer);
      return () => (timer.cancelled = true);
    },
    log: (line) => void logs.push(line),
  });
  const hold = () => (held = new Promise((resolve) => (release = () => ((held = null), resolve()))));
  return { ender, calls, timers, logs, hold, release: () => release() };
}

describe('the release’s end on archive and delete', () => {
  it('calls `release <id> --end` once; exit 0 and exit 4 are done', async () => {
    const w = world(['done', 'unknown']);
    w.ender.end('s-1');
    w.ender.end('s-2');
    await w.ender.idle();
    expect(w.calls).toEqual(['s-1 --end', 's-2 --end']);
    expect(w.timers).toEqual([]);
  });

  it('calls it again on the ladder while sminos answers 1, and stops once it is done', async () => {
    const w = world(['refused', 'refused', 'done']);
    w.ender.end('s-1');
    await w.ender.idle();
    expect(w.timers.map((t) => t.ms)).toEqual([RELEASE_END_RETRY_MS[0]]);
    w.timers[0]!.run();
    await w.ender.idle();
    expect(w.timers.map((t) => t.ms)).toEqual(RELEASE_END_RETRY_MS.slice(0, 2));
    w.timers[1]!.run();
    await w.ender.idle();
    expect(w.calls).toEqual(['s-1 --end', 's-1 --end', 's-1 --end']);
    expect(w.timers).toHaveLength(2);
  });

  it('gives up after the ladder, saying so (sminos ends a release itself after 30 days)', async () => {
    const w = world(Array<ReleaseAnswer>(RELEASE_END_RETRY_MS.length + 1).fill('none'));
    w.ender.end('s-1');
    await w.ender.idle();
    for (let i = 0; i < RELEASE_END_RETRY_MS.length; i += 1) {
      w.timers[i]!.run();
      await w.ender.idle();
    }
    expect(w.calls).toHaveLength(RELEASE_END_RETRY_MS.length + 1);
    expect(w.timers).toHaveLength(RELEASE_END_RETRY_MS.length);
    expect(w.logs.at(-1)).toMatch(/s-1.*given up/);
  });

  it('runs one call at a time, and asks once for a session asked twice meanwhile', async () => {
    const w = world([]);
    w.hold();
    w.ender.end('s-1');
    w.ender.end('s-1');
    w.ender.end('s-2');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(w.calls).toEqual(['s-1 --end']);
    w.release();
    await w.ender.idle();
    expect(w.calls).toEqual(['s-1 --end', 's-2 --end']);
  });

  it('asks nothing where no sminos command is found', async () => {
    const w = world([], false);
    w.ender.end('s-1');
    await w.ender.idle();
    expect(w.calls).toEqual([]);
    expect(w.timers).toEqual([]);
  });

  it('once stopped, takes nothing more and cancels what waits', async () => {
    const w = world(['refused']);
    w.ender.end('s-1');
    await w.ender.idle();
    w.ender.stop();
    expect(w.timers[0]!.cancelled).toBe(true);
    w.ender.end('s-2');
    await w.ender.idle();
    expect(w.calls).toEqual(['s-1 --end']);
  });
});
