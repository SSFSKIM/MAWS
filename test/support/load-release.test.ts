// test/support/load-release.ts (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M12's Mac diagnostic): what
// the follow-release diagnostic reads from the engine host's probe lines (its reads, releases and read-throughs), the
// switch-back summary, the footprint around a release, and the follow rows of the heap owners.
import { describe, expect, test } from 'vitest';
import type { Sample } from './load';
import { followReleaseEnv, followRows, footprintAround, readThroughAfter, releasedAfter, servingReads, switchBackSummary, type ReleaseLine } from './load-release';

const S = 'app-300';
const line = (at: number, fields: Partial<ReleaseLine> = {}): ReleaseLine => ({ role: 'engine-host', at, ...fields });
const read = (name: 'historySeam' | 'eventsSnapshot', at: number, ms: number, session = S, outcome = 'reading', page: 'first' | 'older' = 'first') => ({ read: name, page, session, at, ms, outcome });

describe("the engine host's release entries", () => {
  const lines: ReleaseLine[] = [
    line(1_000, { backfills: [{ session: S, quiet: false, at: 500, ms: 400 }] }), // the follow before the resume: not quiet
    line(2_000, { backfills: [{ session: S, quiet: true, at: 1_500, ms: 300 }, { session: 'other', quiet: true, at: 1_600, ms: 10 }] }),
    line(9_000, { releases: [{ session: S, quiet: true, at: 8_800 }, { session: 'other', quiet: true, at: 8_900 }] }),
    line(10_000, { releases: [{ session: S, quiet: false, at: 9_900 }] }), // an event-sending follow's: not this one's
    line(12_000, { reads: [read('historySeam', 11_100, 2_004.2)], backfills: [{ session: S, quiet: true, at: 11_050, ms: 6_100 }] }),
    line(12_500, { role: 'main', releases: [{ session: S, quiet: true, at: 12_400 }] }), // another role's line
  ];

  test("the session's quiet release at or after a moment, from the engine host only", () => {
    expect(releasedAfter(lines, S, 0)).toBe(8_800);
    expect(releasedAfter(lines, S, 8_801)).toBeNull();
  });

  test("the session's quiet read-through started at or after a moment", () => {
    expect(readThroughAfter(lines, S, 0)).toEqual({ session: S, quiet: true, at: 1_500, ms: 300 });
    expect(readThroughAfter(lines, S, 9_000)).toEqual({ session: S, quiet: true, at: 11_050, ms: 6_100 });
    expect(readThroughAfter(lines, S, 11_051)).toBeNull();
  });

  test("a switch's first-page reads that began after its click and ended by its live moment serve it; the session's other reads in the span are apart", () => {
    const scroll = read('eventsSnapshot', 11_900, 4.1, S, 'complete', 'older'); // a page before a cursor: a scroll's, not the switch's
    const late = read('eventsSnapshot', 11_500, 1_900, S, 'complete'); // a first page that ended after live
    const more = [...lines, line(13_000, { reads: [scroll, late, read('historySeam', 11_000, 1, 'other'), read('historySeam', 10_900, 2)] })];
    expect(servingReads(more, S, 11_000, 13_200)).toEqual({ serving: [read('historySeam', 11_100, 2_004.2)], other: [late, scroll] });
  });
});

describe('switchBackSummary', () => {
  test('the median of the switches to live, each read by name with its count and median time, and the read-throughs', () => {
    const summary = switchBackSummary([
      { clickToLiveMs: 2_300, reads: [read('historySeam', 1, 2_004)], readThroughMs: 6_000 },
      { clickToLiveMs: 2_100, reads: [read('historySeam', 1, 2_001), read('eventsSnapshot', 2, 3)], readThroughMs: 5_500 },
      { clickToLiveMs: 2_500, reads: [read('historySeam', 1, 2_003)], readThroughMs: null },
    ]);
    expect(summary).toEqual({
      switches: 3,
      clickToLiveMs: { median: 2_300, each: [2_300, 2_100, 2_500] },
      servedBy: ['historySeam', 'eventsSnapshot'],
      reads: { historySeam: { count: 3, medianMs: 2_003, each: [2_004, 2_001, 2_003] }, eventsSnapshot: { count: 1, medianMs: 3, each: [3] } },
      readThroughMs: { median: 5_750, each: [6_000, 5_500, null] },
    });
  });
  test('no switch, no median', () => {
    expect(switchBackSummary([])).toEqual({ switches: 0, clickToLiveMs: { median: null, each: [] }, servedBy: [], reads: {}, readThroughMs: { median: null, each: [] } });
  });
});

describe('footprintAround', () => {
  const sample = (at: number, footprintKiB: number | null, role = 'engine-host'): Sample => ({ at, window: null, procs: [{ pid: 1, role, footprintKiB, cpuMs: 0, wakeups: 0 }] });
  const samples = [sample(0, 500 * 1_024), sample(5_000, 480 * 1_024), sample(9_000, 470 * 1_024, 'main'), sample(10_000, null), sample(15_000, 300 * 1_024), sample(40_000, 200 * 1_024), sample(46_000, 190 * 1_024)];

  test("the role's last footprint before the release and its first at least `afterMs` after, in MiB, with the readings between", () => {
    expect(footprintAround(samples, 'engine-host', 12_000, 30_000)).toEqual({
      before: { at: 5_000, footprintMiB: 480 },
      after: { at: 46_000, footprintMiB: 190 },
      changeMiB: -290,
      series: [
        { sFromRelease: -12, footprintMiB: 500 },
        { sFromRelease: -7, footprintMiB: 480 },
        { sFromRelease: 3, footprintMiB: 300 },
        { sFromRelease: 28, footprintMiB: 200 },
        { sFromRelease: 34, footprintMiB: 190 },
      ],
    });
  });
  test('a reading before the release older than `beforeWithinMs` is no reading of just before it', () => {
    expect(footprintAround(samples, 'engine-host', 12_000, 30_000, { beforeWithinMs: 5_000 })).toMatchObject({ before: null, changeMiB: null });
    expect(footprintAround(samples, 'engine-host', 12_000, 30_000, { beforeWithinMs: 7_000 })).toMatchObject({ before: { at: 5_000 } });
  });
  test('a side with no reading is null, never zero', () => {
    expect(footprintAround(samples, 'engine-host', 12_000, 60_000)).toMatchObject({ before: { footprintMiB: 480 }, after: null, changeMiB: null });
    expect(footprintAround(samples, 'mawsd', 12_000, 30_000)).toEqual({ before: null, after: null, changeMiB: null, series: [] });
  });
});

describe('followRows', () => {
  const owners = [
    { name: 'Follow', count: 3, selfKiB: 10, retainedKiB: 300 * 1_024 },
    { name: 'QuietFollow', count: 1, selfKiB: 2, retainedKiB: 160 * 1_024 },
    { name: 'Map', count: 900, selfKiB: 4_000, retainedKiB: 9 * 1_024 },
  ];
  test('QuietFollow and Follow as rows of their own, objects and MiB', () => {
    expect(followRows(owners)).toEqual([
      { name: 'QuietFollow', listed: true, objects: 1, retainedMiB: 160 },
      { name: 'Follow', listed: true, objects: 3, retainedMiB: 300 },
    ]);
  });
  test('a class not among the listed owners is said so, under the smallest listed size, never zero', () => {
    expect(followRows(owners.filter((o) => o.name !== 'QuietFollow'))).toEqual([
      { name: 'QuietFollow', listed: false, objects: null, retainedMiB: null, belowMiB: 9 },
      { name: 'Follow', listed: true, objects: 3, retainedMiB: 300 },
    ]);
  });
});

describe('followReleaseEnv', () => {
  test("a launch given no grace sets nothing, so the diagnostics' main launch keeps the product's two minutes", () => {
    expect(followReleaseEnv(undefined)).toEqual({});
  });
  test('the follow-release launch sets the test switch to its grace', () => {
    expect(followReleaseEnv(20_000)).toEqual({ MAWS_E2E_FOLLOW_RELEASE_MS: '20000' });
  });
});
