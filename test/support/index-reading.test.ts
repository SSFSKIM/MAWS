// scripts/index-reading.mjs (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, M1c; §8's packing rule, U-2):
// the reading printed from a followRelease.json, built here as e2e/support/load-diag.ts builds one, from the engine
// host's probe lines through load-release.ts, so the writer and the reader are held to one shape.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { indexBytes, indexReading, readingLines, size } from '../../scripts/index-reading.mjs';
import { eventFollowFigures, indexReports, newestWindowReads, ownersReading, readThroughs, releasedAfter, type IndexEntry, type ReadEntry, type ReleaseLine } from './load-release';

const S300 = 'app-300';
const MIB = 1_048_576;
const line = (at: number, fields: Partial<ReleaseLine> = {}): ReleaseLine => ({ role: 'engine-host', pid: 41, at, ...fields });
const bytes = (rows: number) => ({ rows: rows * MIB, occurrences: 12 * MIB, literal: 2 * MIB, dictionaries: 11_264, resolver: 10 * MIB });
const entry = (session: string, role: IndexEntry['role'], rowsMiB: number): IndexEntry => ({ session, role, state: 'following', rows: 200_000, occurrences: 300_000, lost: 0, bytes: bytes(rowsMiB) });
const owner = (name: string, retainedMiB: number) => ({ name, count: 1, selfKiB: 1, retainedKiB: retainedMiB * 1_024 });
const snapshotRead = (at: number, ms: number, outcome: string, more: Partial<ReadEntry> = {}): ReadEntry => ({ read: 'eventsSnapshot', page: 'first', session: S300, at, ms, outcome, ...more });
// a read as followRelease names it in the file
const named = (r: ReadEntry) => ({ read: r.read, page: r.page, ms: r.ms, outcome: r.outcome, bytesRead: r.bytesRead ?? null, from: r.from ?? null, waited: r.waited ?? null });

// a followRelease.json's index fields, as followRelease writes them from these lines and owners
function followRelease(o: { quietMiB?: number; withIndexes?: boolean; first?: boolean } = {}) {
  const kept = { rows: 200_000, occurrences: 300_000, lost: 0, bytes: bytes(100), dormant: false };
  const lines: ReleaseLine[] = [
    // the tab opened while the session was disk-only: a first page before the read-through, then one after it
    line(500, { backfills: [{ session: S300, quiet: true, at: 100, ms: 1_950 }], reads: [snapshotRead(120, 30.5, 'reading', { bytesRead: 0, from: 'log', waited: false })] }),
    line(2_500, { reads: [snapshotRead(2_100, 312.4, 'complete', { bytesRead: 900 * 1_024, from: 'index', waited: false }), { ...snapshotRead(2_200, 5, 'cursor'), read: 'historySeam' }, snapshotRead(2_300, 4, 'complete', { session: 'app-100' })] }),
    line(18_500, { reads: [snapshotRead(18_100, 2, 'complete', { from: 'cache', bytesRead: 0, waited: false })] }), // the step's own: not before it
    line(9_000, { releases: [{ session: S300, quiet: true, at: 8_900, kept }] }),
    line(19_000, { backfills: [{ session: S300, quiet: true, at: 18_000, ms: 1_700 }] }),
    line(20_400, o.withIndexes === false ? {} : { indexes: [entry(S300, 'history', 100), entry('app-100', 'history', 30), entry('app-x', 'events', 50)] }),
    line(30_000, { releases: [{ session: S300, quiet: true, at: 29_900, kept }] }),
    line(31_200, { indexes: [] }),
  ];
  const before = ownersReading({ totalKiB: 600 * 1_024, owners: [owner('QuietFollow', o.quietMiB ?? 520), owner('TranscriptIndex', 25)] }, 41, 20_000, indexReports(lines, 20_000, 41));
  const after = ownersReading({ totalKiB: 200 * 1_024, owners: [owner('Map', 3)] }, 41, 31_000, indexReports(lines, 31_000, 41));
  const throughs = o.first === false ? { first: null, step: null } : readThroughs(lines, S300, 17_000);
  return {
    driver: 'test',
    stepFrom: 18_000,
    firstReadThrough: throughs.first,
    stepReadThrough: throughs.step,
    newestWindowReads: newestWindowReads(lines, S300, 18_000).map(named),
    // cycle 1 as a file written before M2 holds it; cycle 3 with readyAfter's fields
    switchBack: { perSwitch: [{ cycle: 1, kind: 'after-footprint-wait', readThroughMs: 1_800 }, { cycle: 3, kind: 'ordinary', readThroughMs: 40, how: 'caught-up', cause: null, bytesRead: 2_048, waited: true, invalid: null }, { cycle: 4, kind: 'ordinary', readThroughMs: 1_750, how: 'rebuild', cause: 'eviction', bytesRead: 3 * MIB, waited: false, invalid: 'the switch back was a rebuild (cause eviction), not a wake' }] },
    coldRead: { figure: 'the head’s cold read (IX-24)', cycle: 6, readThroughMs: 4_100, clickToLiveMs: 4_650.5, how: 'rebuild', cause: 'eviction', bytesRead: 300 * MIB, evictedBytes: 30 * MIB, quietMs: 10_020, invalid: null },
    eventFollow: { figure: 'IX-31', count: 3, transcriptMiB: 100, quietMs: 10_000, writeMs: 3_400, ...eventFollowFigures([{ transcriptBytes: 100 * MIB, clickToBackfillingMs: 40, clickToFollowingMs: 3_000, backfill: { ms: 2_900, bytesRead: 100 * MIB, pid: 41 } }, { transcriptBytes: 100 * MIB, clickToBackfillingMs: 55, clickToFollowingMs: 2_000, backfill: null }, { transcriptBytes: 100 * MIB, clickToBackfillingMs: 35, clickToFollowingMs: 2_500.5, backfill: { ms: 2_400, bytesRead: 100 * MIB, pid: 41 } }]) },
    releases: [{ cycle: 1, afterUnshownS: 21, pid: 41, kept: releasedAfter(lines, S300, 0)!.kept }, { cycle: 2, afterUnshownS: 22, pid: 41, kept: releasedAfter(lines, S300, 20_000)!.kept }],
    owners: { cycle: 2, before, after, invalid: null },
  };
}

describe("the index reading from followRelease.json", () => {
  test('Q is the QuietFollow row at owners.before; S sums the history indexes at its snapshot; the ratio is S ÷ (Q − S)', () => {
    const reading = indexReading(followRelease());
    const s = indexBytes(bytes(100)) + indexBytes(bytes(30)); // the events follow's index is not a history follow's
    expect(reading.Q).toBe(520);
    expect(reading.S).toBe(s);
    expect(reading.ratio).toBeCloseTo(s / MIB / (520 - s / MIB), 9);
    expect(reading.snapshot).toEqual({ requestedAt: 20_000, lineAt: 20_400, pid: 41 });
    expect(reading.indexes.map((e) => [e.session, e.summed])).toEqual([[S300, true], ['app-100', true], ['app-x', false]]);
    expect(reading.firstReadThrough).toEqual({ at: 100, ms: 1_950, pid: 41, beforeStep: true }); // the launch's first, while it was built
    expect(reading.stepReadThrough).toEqual({ at: 18_000, ms: 1_700, pid: 41 }); // the step's own
    expect(reading.switches).toEqual([
      { cycle: 1, kind: 'after-footprint-wait', readThroughMs: 1_800, how: null, cause: null, bytesRead: null, waited: null, invalid: null },
      { cycle: 3, kind: 'ordinary', readThroughMs: 40, how: 'caught-up', cause: null, bytesRead: 2_048, waited: true, invalid: null },
      { cycle: 4, kind: 'ordinary', readThroughMs: 1_750, how: 'rebuild', cause: 'eviction', bytesRead: 3 * MIB, waited: false, invalid: 'the switch back was a rebuild (cause eviction), not a wake' },
    ]);
    expect(reading.kept.map((k) => [k.cycle, k.kept?.dormant])).toEqual([[1, false], [2, false]]);
    expect(reading.notes).toEqual([]);
  });

  test('prints each figure, each index with its five terms, the TranscriptIndex row and each release', () => {
    expect(readingLines(indexReading(followRelease()))).toEqual([
      'Q  QuietFollow at owners.before: 520.0 MiB',
      "S  history indexes at that snapshot: 178.02 MiB over 2, from the engine host's line 0.4 s after the snapshot was asked for",
      'ratio S ÷ (Q − S): 0.521',
      '  index app-300 (history, following): 200000 rows, 300000 occurrences, 0 lost; rows 100.00 MiB, occurrences 12.00 MiB, literal 2.00 MiB, dictionaries 11.0 KiB, resolver 10.00 MiB; total 124.01 MiB',
      '  index app-100 (history, following): 200000 rows, 300000 occurrences, 0 lost; rows 30.00 MiB, occurrences 12.00 MiB, literal 2.00 MiB, dictionaries 11.0 KiB, resolver 10.00 MiB; total 54.01 MiB',
      '  index app-x (events, following, not in S): 200000 rows, 300000 occurrences, 0 lost; rows 50.00 MiB, occurrences 12.00 MiB, literal 2.00 MiB, dictionaries 11.0 KiB, resolver 10.00 MiB; total 74.01 MiB',
      'TranscriptIndex owners row: 25.0 MiB, 1 objects',
      "  (not a check of S: the rows term is the follower's rows, held by ChainFollower, outside this row)",
      'firstReadThrough.ms: 1950 (pid 41, begun before the step, while the launch was built: contended)',
      'stepReadThrough.ms: 1700 (pid 41)',
      'newestWindowReads[] (before the step, outside the seam): 30.5 ms, reading, from log, 0.0 KiB read',
      'newestWindowReads[] (before the step, outside the seam): 312.4 ms, complete, from index, 900.0 KiB read',
      'switchBack.perSwitch[] cycle 1 (after-footprint-wait): readThroughMs 1800, how unread, bytes read unread, waited unread',
      'switchBack.perSwitch[] cycle 3 (ordinary): readThroughMs 40, caught-up, 2.0 KiB read, a serving read waited',
      'switchBack.perSwitch[] cycle 4 (ordinary): readThroughMs 1750, rebuild (eviction), 3.00 MiB read, no serving read waited; invalid: the switch back was a rebuild (cause eviction), not a wake',
      "coldRead (IX-24, the head's cold read, cycle 6): readThroughMs 4100, clickToLiveMs 4650.5, rebuild (eviction), 300.00 MiB read; the eviction freed 30.00 MiB after which 10.0 s of quiet",
      'eventFollow (IX-31, 3 sessions read from disk, 100 MiB each): from the click to following, median 2500.5 ms, 25.005 ms per MiB (backfills.ms median 2650)',
      '  open 1: 3000 ms to following, 30.000 ms per MiB; 40 ms to backfilling; backfills.ms 2900 (pid 41)',
      '  open 2: 2000 ms to following, 20.000 ms per MiB; 55 ms to backfilling; backfills.ms unread',
      '  open 3: 2500.5 ms to following, 25.005 ms per MiB; 35 ms to backfilling; backfills.ms 2400 (pid 41)',
      '  release, cycle 1: kept 124.01 MiB (200000 rows, 300000 occurrences, 0 lost), stopped',
      '  release, cycle 2: kept 124.01 MiB (200000 rows, 300000 occurrences, 0 lost), stopped',
    ]);
  });

  test("ticket 1176: a first read-through the resume handed over says so", () => {
    const file = followRelease();
    const reading = indexReading({ ...file, firstReadThrough: { ...file.firstReadThrough!, handedOver: true } });
    expect(reading.firstReadThrough).toEqual({ at: 100, ms: 1_950, pid: 41, beforeStep: true, handedOver: true });
    expect(readingLines(reading)).toContain("firstReadThrough.ms: 1950 (pid 41, begun before the step, while the launch was built: contended, begun by its tab's read from disk and handed over at its resume)");
  });

  test('a missing figure is unread and says why, never zero', () => {
    const none = indexReading(followRelease({ withIndexes: false, first: false }));
    expect(none).toMatchObject({ Q: 520, S: null, ratio: null, snapshot: null, indexes: [], firstReadThrough: null, stepReadThrough: null });
    expect(none.notes).toEqual(['owners.before carries no indexes: the engine host wrote no indexes line field at the snapshot', "firstReadThrough is absent: no read-through of the session was on the engine host's lines", "stepReadThrough is absent: the step's own read-through is not in the file"]);
    const over = indexReading(followRelease({ quietMiB: 150 }));
    expect(over.ratio).toBeNull();
    expect(over.notes).toEqual(['Q (150 MiB) is not above S (178.02 MiB): the reports overstate what the follows hold (B-16)']);
    expect(() => indexReading({ driver: 'test' })).toThrow('not a followRelease.json');
    const older: Partial<ReturnType<typeof followRelease>> = followRelease(); // a file written before the reads were kept
    delete older.newestWindowReads;
    delete older.coldRead;
    delete older.eventFollow;
    expect(indexReading(older).newestWindowReads).toBeNull();
    expect(indexReading(older).eventFollow).toBeNull();
    expect(readingLines(indexReading(older))).toContain('eventFollow (IX-31): unread');
    const unopened = { ...followRelease(), eventFollow: { ...followRelease().eventFollow, ...eventFollowFigures([]) } };
    expect(readingLines(indexReading(unopened))).toContain('eventFollow (IX-31, 3 sessions read from disk, 100 MiB each): from the click to following, median unread, unread per MiB (backfills.ms median unread)');
    expect(indexReading(older).coldRead).toBeNull();
    expect(readingLines(indexReading(older))).toContain("coldRead (IX-24, the head's cold read): unread");
    const invalid = { ...followRelease(), coldRead: { ...followRelease().coldRead, how: 'hit', cause: null, evictedBytes: null, quietMs: null, invalid: 'the release did not keep the index dormant, so the eviction seam had none to drop' } };
    expect(readingLines(indexReading(invalid))).toContain("coldRead (IX-24, the head's cold read, cycle 6): readThroughMs 4100, clickToLiveMs 4650.5, hit, 300.00 MiB read; no eviction; invalid: the release did not keep the index dormant, so the eviction seam had none to drop");
    expect(readingLines(indexReading(older))).toContain('newestWindowReads[]: unread');
    expect(readingLines(indexReading({ ...followRelease(), newestWindowReads: [] }))).toContain('newestWindowReads[]: none before the step');
  });

  // the panel's scalpel-5#2: a restarted open is printed with what it went through, and said out of the medians
  test('a restarted open is said restarted, and the medians say they leave it out', () => {
    const opens = [
      { transcriptBytes: 100 * MIB, clickToBackfillingMs: 40, clickToFollowingMs: 3_000, backfill: { ms: 2_900, bytesRead: 100 * MIB, pid: 41 }, restarted: null },
      { transcriptBytes: 100 * MIB, clickToBackfillingMs: 55, clickToFollowingMs: 9_000, backfill: null, restarted: ['backfilling', 'stopped', 'backfilling', 'following'] },
    ];
    const file = { ...followRelease(), eventFollow: { ...followRelease().eventFollow, ...eventFollowFigures(opens) } };
    const lines = readingLines(indexReading(file));
    expect(lines).toContain('eventFollow (IX-31, 3 sessions read from disk, 100 MiB each): from the click to following, median 3000 ms, 30.000 ms per MiB (backfills.ms median 2900); 1 restarted open left out of the medians');
    expect(lines).toContain('  open 2: 9000 ms to following, 90.000 ms per MiB; 55 ms to backfilling; backfills.ms unread; restarted: backfilling, stopped, backfilling, following');
  });

  test("a step whose follow woke has no read-through of its own, and says how it was ready instead", () => {
    const file = { ...followRelease({ first: false }), stepReady: { how: 'hit', cause: null, ms: 12, bytesRead: 0, pid: 41 } };
    const reading = indexReading(file);
    expect(reading.notes).toContain("stepReadThrough is absent: the step's follow was ready without a read-through (hit)");
    expect(readingLines(reading)).toContain('stepReady: hit, 12 ms, 0.0 KiB read');
    expect(readingLines(indexReading({ ...file, stepReady: { how: 'following' } }))).toContain('stepReady: following, already through when its tab was shown');
  });

  test('sizes read as MiB to two places, KiB below a MiB', () => {
    expect(size(3 * MIB + MIB / 2)).toBe('3.50 MiB');
    expect(size(11_264)).toBe('11.0 KiB');
  });

  test('the command prints the reading of a downloaded file, and refuses anything else', () => {
    const dir = mkdtempSync(join(tmpdir(), 'index-reading-'));
    try {
      const file = join(dir, 'followRelease.json');
      writeFileSync(file, JSON.stringify(followRelease()));
      const script = join(__dirname, '../../scripts/index-reading.mjs');
      expect(execFileSync(process.execPath, [script, file], { encoding: 'utf8' })).toBe(`${readingLines(indexReading(followRelease())).join('\n')}\n`);
      writeFileSync(file, '{}');
      const refused = spawnSync(process.execPath, [script, file], { encoding: 'utf8' });
      expect([refused.status, refused.stdout, refused.stderr]).toEqual([2, '', 'index-reading: no owners reading: not a followRelease.json\n']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
