// test/support/load-diag-math.ts (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1's diagnostics): what a
// replay moved in the stubs' counts, the two halves of the appends contrast held to one replay, the deltas a stub
// delivered, and a least-squares slope.
import { describe, expect, test } from 'vitest';
import type { Sample } from './load';
import { contrastOf, countsMoved, deliveredDeltas, idleReading, probeCost, replayMismatch, replayState, roundTripSummary, slope, stretchValidity, type DiagCounts } from './load-diag-math';

const c = (pid: number, frames: Record<string, number>, images = 0, toolWrites = 0): DiagCounts => ({ pid, frames, images, toolWrites });

describe('countsMoved', () => {
  test('each process from its own earlier counts, a process new since from zero, summed', () => {
    const before = new Map([['e1', [c(1, { ping: 10, 'stream_event:content_block_delta:text_delta': 5 }, 1, 2)]]]);
    const after = new Map([['e1', [c(1, { ping: 16, 'stream_event:content_block_delta:text_delta': 9 }, 2, 3), c(2, { ping: 4 }, 0, 1)]], ['e2', [c(3, { ping: 1 })]]]);
    expect(countsMoved(before, after, ['e1'])).toEqual({ frames: { ping: 10, 'stream_event:content_block_delta:text_delta': 4 }, images: 1, toolWrites: 2 });
  });
});

describe('replayMismatch', () => {
  const a = { frames: { ping: 10, x: 4 }, images: 1, toolWrites: 3 };
  test('none when both halves played the same replay', () => {
    expect(replayMismatch(a, { frames: { x: 4, ping: 10 }, images: 1, toolWrites: 3 })).toEqual([]);
  });
  test('each difference named: a frame kind, the images, the tool writes', () => {
    expect(replayMismatch(a, { frames: { ping: 10, x: 5, y: 1 }, images: 0, toolWrites: 3 })).toEqual(['frames x 4 against 5', 'frames y 0 against 1', 'images 1 against 0']);
  });
});

describe('deliveredDeltas and slope', () => {
  test('the content deltas a stub wrote, of every subtype', () => {
    expect(deliveredDeltas({ ping: 3, 'stream_event:content_block_delta:text_delta': 7, 'stream_event:content_block_delta:input_json_delta': 2, 'stream_event:content_block_start': 1 })).toBe(9);
  });
  test('the least-squares slope, null with fewer than two distinct x', () => {
    expect(slope([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }])).toBe(2);
    expect(slope([{ x: 1, y: 1 }])).toBeNull();
    expect(slope([{ x: 1, y: 1 }, { x: 1, y: 2 }])).toBeNull();
  });
});

describe('replayState: a replay is the directives this phase sent, each started, closed and as planned', () => {
  const d = (profile: string, seconds: number, startedAt: number, endedAt: number | null) => ({ profile, seconds, startedAt, endedAt });
  const plan = (profile: string, seconds: number): Record<string, number> => (profile === 'realistic' ? { ping: 10 * seconds, x: seconds } : { y: 2 * seconds });
  const at = (frames: Record<string, number>, directives: ReturnType<typeof d>[], pid = 1): DiagCounts => ({ pid, frames, images: 0, toolWrites: 0, directives });
  const before = new Map([['e1', [at({ ping: 100, x: 10 }, [d('realistic', 10, 1, 9)])]]]); // an earlier replay, closed
  const sent = { e1: [{ profile: 'realistic', seconds: 6 }] };

  test('not done while a sent directive has not started, or has not closed: an earlier closed one does not stand in', () => {
    expect(replayState(before, before, sent, plan)).toMatchObject({ done: false, problems: ['e1 started 0 of 1 directives'] });
    const playing = new Map([['e1', [at({ ping: 130, x: 13 }, [d('realistic', 10, 1, 9), d('realistic', 6, 20, null)])]]]);
    expect(replayState(before, playing, sent, plan)).toMatchObject({ done: false, problems: ['e1 directive 1 not closed'] });
  });

  test('done and clean when each sent directive closed and the engine moved exactly its planned frames', () => {
    const after = new Map([['e1', [at({ ping: 160, x: 16 }, [d('realistic', 10, 1, 9), d('realistic', 6, 20, 27)])]]]);
    expect(replayState(before, after, sent, plan)).toEqual({ done: true, problems: [] });
  });

  test('done with a problem when the frames differ from the plan, or the directive is not the one sent', () => {
    const short = new Map([['e1', [at({ ping: 150, x: 16 }, [d('realistic', 10, 1, 9), d('realistic', 6, 20, 27)])]]]);
    expect(replayState(before, short, sent, plan)).toEqual({ done: true, problems: ['e1 frames ping 50 of 60'] });
    const other = new Map([['e1', [at({ ping: 100, x: 10, y: 12 }, [d('realistic', 10, 1, 9), d('burst', 6, 20, 27)])]]]);
    expect(replayState(before, other, sent, plan).problems).toEqual(['e1 directive 1 is burst:6, not realistic:6', 'e1 frames ping 0 of 60', 'e1 frames x 0 of 6', 'e1 frames y 12 of 0']);
  });

  test('a directive this phase did not send is a problem, and a session sent none is held to none', () => {
    const extra = new Map([['e1', [at({ ping: 160, x: 16 }, [d('realistic', 10, 1, 9), d('realistic', 6, 20, 27)]), at({ y: 2 }, [d('burst', 1, 30, 31)], 2)]]]);
    expect(replayState(before, extra, sent, plan).problems).toEqual(['e1 played 2 directives, 1 sent', 'e1 frames y 2 of 0']);
    const quiet = new Map([...before, ['e2', [at({ y: 3 }, [d('burst', 1, 30, 31)], 3)]]]);
    expect(replayState(before, quiet, { e2: [] }, plan).problems).toEqual(['e2 played 1 directives, 0 sent', 'e2 frames y 3 of 0']);
  });
});

describe('contrastOf: a reading missing on either side is unavailable, never zero', () => {
  test('the difference, mean and spread by process; null wherever a repeat lacks the reading', () => {
    const out = contrastOf([
      { a: { main: 1, gpu: 0.5 }, b: { main: 1.5, gpu: 0.7, mawsd: 0.2 } },
      { a: { main: 1, gpu: null }, b: { main: 1.3, gpu: 0.6 } },
    ]);
    expect(out.repeats.map((r) => r.diff)).toEqual([{ main: 0.5, gpu: 0.2, mawsd: null }, { main: 0.3, gpu: null }]);
    expect(out.mean).toEqual({ main: 0.4, gpu: null, mawsd: null });
    expect(out.spread).toEqual({ main: 0.2, gpu: null, mawsd: null });
    expect(out.unavailable).toEqual(['gpu', 'mawsd']);
  });
});

describe('roundTripSummary: only answered requests are times', () => {
  test('the median of the answered ones, the failed ones counted apart', () => {
    expect(roundTripSummary([{ ok: true, ms: 4 }, { ok: false, ms: 1 }, { ok: true, ms: 8 }, { ok: true, ms: 6 }])).toEqual({ medianMs: 6, answered: 3, failed: 1 });
    expect(roundTripSummary([{ ok: false, ms: 1 }])).toEqual({ medianMs: null, answered: 0, failed: 1 });
  });
});

describe("idleReading and probeCost (perf-under-load M12: the probe's own cost in an idle stretch)", () => {
  const sample = (at: number, procs: [string, number, number, number | null][]): Sample => ({ at, window: null, procs: procs.map(([role, pid, cpuMs, wakeups]) => ({ pid, role, footprintKiB: 1, cpuMs, wakeups })) });
  // one minute: main spends 1.2 s and 600 wakeups with the probe on, 0.4 s and 120 with it off; the engine host 0.5 and 0.3
  const on = [sample(0, [['main', 1, 1_000, 100], ['engine-host', 2, 0, 0]]), sample(60_000, [['main', 1, 2_200, 700], ['engine-host', 2, 500, 300]])];
  const off = [sample(0, [['main', 3, 5_000, 0], ['engine-host', 4, 0, 0]]), sample(60_000, [['main', 3, 5_400, 120], ['engine-host', 4, 300, 60]])];

  test("a role's CPU seconds and wakeups per minute over the stretch's outside readings; unread is null, never zero", () => {
    expect(idleReading(on, ['main', 'engine-host', 'mawsd'])).toEqual({ main: { cpu: 1.2, wakeups: 600 }, 'engine-host': { cpu: 0.5, wakeups: 300 }, mawsd: { cpu: null, wakeups: null } });
  });

  test('with the probe on against off, by role: each side and the difference, null where either side is unread', () => {
    const roles = ['main', 'engine-host', 'mawsd'];
    expect(probeCost(idleReading(on, roles), idleReading(off, roles))).toEqual({
      main: { on: { cpu: 1.2, wakeups: 600 }, off: { cpu: 0.4, wakeups: 120 }, cost: { cpu: 0.8, wakeups: 480 } },
      'engine-host': { on: { cpu: 0.5, wakeups: 300 }, off: { cpu: 0.3, wakeups: 60 }, cost: { cpu: 0.2, wakeups: 240 } },
      mawsd: { on: { cpu: null, wakeups: null }, off: { cpu: null, wakeups: null }, cost: { cpu: null, wakeups: null } },
    });
  });
});

describe('an idle stretch reads the processes it started with (perf-under-load M12)', () => {
  const tree = [{ pid: 10, role: 'main' }, { pid: 11, role: 'engine-host' }, { pid: 12, role: 'mawsd' }];
  test('the same processes at both ends: valid', () => {
    expect(stretchValidity(tree, [...tree].reverse())).toEqual({ valid: true, reason: null });
  });
  test('a process that restarted (a new pid for its role) makes the stretch invalid, naming the role', () => {
    const after = [tree[0]!, { pid: 21, role: 'engine-host' }, tree[2]!];
    expect(stretchValidity(tree, after)).toEqual({ valid: false, reason: 'the processes changed during the stretch (engine-host left, engine-host came)' });
  });
  test('a process that only came, or only left, makes it invalid too', () => {
    expect(stretchValidity(tree, [...tree, { pid: 30, role: 'tab' }]).valid).toBe(false);
    expect(stretchValidity(tree, tree.slice(1)).valid).toBe(false);
  });
});
