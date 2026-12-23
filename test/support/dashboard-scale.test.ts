// The dashboard scale gate's judging, free of Playwright (P3-E2 M6; parent Decision Log 42, the execution document's
// Decision Log 36): a timing trial started at a 1-minute load of 10 or more never counts; the scroll row is the p95 of
// every admitted event pooled across trials; the renderer's memory is the later of the first two samples both started
// at or after 30 s and within 5 %, a late sample never deciding.
import { describe, expect, it } from 'vitest';
import { MEMORY_SPACING_MS, memoryVerdict, scrollVerdict, timingVerdict } from '../../e2e/support/dashboard-scale';

const at = (load: number) => (value: number) => ({ value, load });

describe('a timing row', () => {
  it('never counts a trial started at load 10 or more: fewer than three admitted is hardware-blocked, not met', () => {
    const trials = [at(3)(10), at(12)(10), at(4)(10)];
    expect(timingVerdict(trials, 30)).toMatchObject({ verdict: 'hardware-blocked', admitted: 2 });
    // an excluded trial over the bound is not a product failure either
    expect(timingVerdict([at(3)(10), at(3)(11), at(15)(999), at(3)(12)], 30)).toMatchObject({ verdict: 'met', admitted: 3 });
    // a failed admitted trial still fails the row, however many trials were excluded
    expect(timingVerdict([at(3)(31), at(11)(1), at(11)(1)], 30)).toMatchObject({ verdict: 'failed' });
  });
});

describe('the scroll row', () => {
  const trial = (work: number[]) => ({ work, load: 3, longTasks: [] as number[] });

  it('gates the p95 of every admitted event pooled across trials, a trial’s own p95 only information', () => {
    // two quiet trials and one whose p95 alone would miss: pooled, 95 % of the 300 events are within 16 ms
    const quiet = Array.from({ length: 100 }, () => 2);
    const loud = [...Array.from({ length: 85 }, () => 2), ...Array.from({ length: 15 }, () => 30)];
    const judged = scrollVerdict([trial(quiet), trial(quiet), trial(loud)], 16);
    expect(judged.perTrialP95).toEqual([2, 2, 30]);
    expect(judged.pooledP95).toBe(2);
    expect(judged.verdict).toBe('met');
    // pooled over the bound fails, though two trials alone are within it
    const worse = [...Array.from({ length: 40 }, () => 2), ...Array.from({ length: 60 }, () => 30)];
    expect(scrollVerdict([trial(quiet), trial(quiet), trial(worse)], 16)).toMatchObject({ verdict: 'failed', pooledP95: 30 });
  });
});

describe('the renderer’s memory (parent Decision Log 42(5), amended)', () => {
  // a sample: when it started and completed (ms from the first sample's start), the 1-minute load as it started, the
  // renderer's private memory in MB
  const sample = (startedAt: number, completedAt: number, mb: number, load = 3) => ({ startedAt, completedAt, load, mb });
  // the seven samples on the 10 s marks 0 through 60, each completing 40 ms after its start
  const marks = (mbs: readonly number[]) => mbs.map((mb, k) => sample(k * MEMORY_SPACING_MS, k * MEMORY_SPACING_MS + 40, mb));

  it('never admits a pair with a sample started before 30 s: the old 0/10 s pair is not the figure', () => {
    // run 39003524044's early pair, 503.6 and 505.7 MB at 0 and 10 s, settled and failed under the then-current policy;
    // under the amendment the first pair both started at or after 30 s decides (20/30 s is within 5 % too, but early)
    expect(memoryVerdict(marks([503.6, 505.7, 470, 450, 452, 460, 455]), 500)).toMatchObject({ verdict: 'met', value: 452 });
    // nor does a low early pair pass a row that grows afterwards
    expect(memoryVerdict(marks([300, 301, 302, 560, 600, 700, 800]), 500)).toMatchObject({ verdict: 'failed', value: 800 });
  });

  it('keeps a sample started more than 1 s after its mark out of the deciding pair only, every sample kept and the excluded named (P3-F L249)', () => {
    // a slow read delays the 40 s sample 1.2 s past its mark: 30/40 s (within 5 %) cannot decide, nor 40/50 s; 50/60 s does
    const late = [...marks([600, 560, 520, 480]), sample(41_200, 41_250, 482), ...[490, 492].map((mb, k) => sample((5 + k) * MEMORY_SPACING_MS, (5 + k) * MEMORY_SPACING_MS + 40, mb))];
    const verdict = memoryVerdict(late, 500);
    expect(verdict).toMatchObject({ verdict: 'met', value: 492, excluded: [{ mark: 40_000, startedAt: 41_200, mb: 482 }] });
    expect(late).toHaveLength(7); // the input is never trimmed
    // exactly 1 s late is not late
    expect(memoryVerdict([...marks([600, 560, 520, 480]), sample(41_000, 41_050, 482), ...[300, 200].map((mb, k) => sample((5 + k) * MEMORY_SPACING_MS, (5 + k) * MEMORY_SPACING_MS + 40, mb))], 500)).toMatchObject({ verdict: 'met', value: 482, excluded: [] });
    // the catch-up burst after a slow read: the 50 s sample starts at 61.5 s, right after the slow 40 s one; neither
    // decides a pair, and the 60 s figure is the sample on the 60 s mark, never the late 50 s one that started after 60 s
    const burst = [...marks([600, 560, 520, 400]), sample(40_000, 61_400, 512), sample(61_500, 61_540, 300), sample(61_600, 61_640, 700)];
    expect(memoryVerdict(burst, 500)).toMatchObject({ verdict: 'failed', value: 700, excluded: [{ mark: 50_000, startedAt: 61_500, mb: 300 }, { mark: 60_000, startedAt: 61_600, mb: 700 }] });
    // an excluded sample vetoes nothing: a later qualifying pair still decides
    expect(memoryVerdict([...marks([600, 560, 520, 470]), sample(42_000, 42_040, 900), sample(50_000, 50_040, 471), sample(60_000, 60_040, 472)], 500)).toMatchObject({ verdict: 'met', value: 472 });
    // load still blocks on every sample, the excluded ones included
    expect(memoryVerdict([...marks([600, 560, 520, 470]), sample(42_000, 42_040, 471, 12), sample(50_000, 50_040, 471), sample(60_000, 60_040, 472)], 500)).toMatchObject({ verdict: 'hardware-blocked' });
  });
});
