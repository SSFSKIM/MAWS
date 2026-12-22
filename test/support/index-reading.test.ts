// scripts/index-reading.mjs (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, M1c; §8's packing rule, U-2):
// the reading printed from a followRelease.json, built here as e2e/support/load-diag.ts builds one, from the engine
// host's probe lines through load-release.ts, so the writer and the reader are held to one shape.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { indexBytes, indexReading, readingLines, size, storeLines, storeReading } from '../../scripts/index-reading.mjs';
import { checkedLoadEvidence, eventFollowFigures, indexReports, newestWindowReads, ownersReading, readThroughs, readyAfter, releasedAfter, reopensEvidence, storeOffCycleEvidence, storeWritesFigure, type IndexEntry, type ReadEntry, type ReleaseLine } from './load-release';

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

// The stored index's Acceptance 5 (2026-12-19-stored-index-design.md, M4): followRelease.json's `store` section, built as
// load-diag.ts builds it from the engine host's lines through load-release.ts, judged and printed by the reader
describe("the stored index's readings from followRelease.json", () => {
  const DISK = 'app-disk-1';
  const PREFIX = 300 * MIB;
  const APPENDED = 70_000;
  const load = (at: number, role: 'history' | 'events', o: Record<string, unknown>) => ({ session: role === 'history' ? S300 : DISK, role, at, ms: 140, kind: 'load', bytesRead: 0, checkMs: 0, checkBytes: 0, suffixMs: 0, suffixBytes: 0, prefixRowBytes: 0, ...o }) as never;
  const write = (session: string, role: 'history' | 'events', at: number) => ({ session, role, at, encodeMs: 80, writeMs: 40, bytes: 30 * MIB });
  const counted = (at: number, tails: number, more: Partial<ReleaseLine> = {}) => line(at, { counters: { 'fs.store.tail': { n: tails } }, ...more });
  // the release launch's lines: the history checkpoint, the store off and on, the checked load, the events checkpoint,
  // the store-on reopen (a fast load), the store off, the store-off reopen (a read from nothing)
  function lines(o: { checked?: Record<string, unknown>; fast?: Record<string, unknown>; tailsOn?: number; noWrite?: boolean; rebuilt?: boolean; offHost?: number; onCold?: boolean; offCpuTwice?: boolean } = {}): ReleaseLine[] {
    return [
      counted(1_000, 3, o.noWrite ? {} : { storeWrites: [write(S300, 'history', 900)] }),
      counted(2_000, 3, { storeSwitches: [{ at: 1_500, enabled: false }] }), // cycle 6 off
      counted(9_000, 3, { evictions: [{ session: S300, at: 7_700, bytes: 30 * MIB }], backfills: [{ session: S300, quiet: true, at: 8_000, ms: 1_900, bytesRead: PREFIX }], storeSwitches: [{ at: 8_500, enabled: true }] }),
      counted(10_000, 3, { evictions: [{ session: S300, at: 9_500, bytes: 30 * MIB }] }),
      counted(21_000, 3, o.rebuilt ? { backfills: [{ session: S300, quiet: true, at: 20_100, ms: 1_900, bytesRead: PREFIX + APPENDED }] } : { wakes: [load(20_100, 'history', { cause: 'checked', usable: 'answer', bytesRead: PREFIX + APPENDED, checkMs: 25, checkBytes: PREFIX, suffixMs: 3, suffixBytes: APPENDED, ...o.checked })] }),
      counted(30_000, 3, { storeWrites: [write(DISK, 'events', 29_000)] }),
      counted(31_000, 3, { storeSwitches: [{ at: 30_500, enabled: true }] }),
      counted(39_000, 3), // before the store-on reopen
      counted(41_000, 3 + (o.tailsOn ?? 0), { wakes: [load(40_010, 'events', { cause: 'fast', usable: 'window', ms: 160, prefixRowBytes: 900 * 1_024, ...o.fast })], openCpu: [{ session: DISK, role: 'events', at: 40_005, ms: 165, userMs: 90, systemMs: 10, load: true }], ...(o.onCold && { backfills: [{ session: DISK, quiet: false, at: 40_020, ms: 300, bytesRead: 100 * MIB }] }) }),
      counted(50_000, 3, { pid: o.offHost ?? 41, storeSwitches: [{ at: 49_000, enabled: false }] }),
      counted(52_000, 4, { backfills: [{ session: DISK, quiet: false, at: 51_020, ms: 900, bytesRead: 100 * MIB }], openCpu: [{ session: DISK, role: 'events', at: 51_010, ms: 980, userMs: 1_100, systemMs: 100, load: false }, ...(o.offCpuTwice ? [{ session: DISK, role: 'events' as const, at: 51_015, ms: 970, userMs: 1_000, systemMs: 90, load: false }] : [])] }),
    ];
  }
  const open = (clickAt: number, followingAt: number) => ({ clickAt, followingAt, clickToFollowingMs: followingAt - clickAt, restarted: null });
  function file(o: Parameters<typeof lines>[0] & { append?: { at: number; bytes: number; sizeBefore: number; sizeAfter: number } | null; on?: ReturnType<typeof open> | null; checkedInvalid?: string; offInvalid?: string; evictedBy?: number } = {}) {
    const l = lines(o);
    const append = o.append === undefined ? { at: 9_600, bytes: APPENDED, sizeBefore: PREFIX, sizeAfter: PREFIX + APPENDED } : o.append;
    const store = {
      checkedLoad: checkedLoadEvidence(l, S300, { cycle: 8, append, eviction: { at: 9_500, bytes: 30 * MIB, quietMs: 10_050, pid: o.evictedBy ?? 41 }, clickAt: 20_000, clickToLiveMs: 310.5, back: readyAfter(l, S300, 19_000), releasedPid: 41, invalid: o.checkedInvalid ?? null }),
      storeOff: storeOffCycleEvidence(l, { cycle: 6, askedAt: 1_400, eviction: { at: 7_700, bytes: 30 * MIB, quietMs: 10_000, pid: o.evictedBy ?? 41 }, clickAt: 7_900, back: readyAfter(l, S300, 7_000), releasedPid: 41, invalid: o.offInvalid ?? null }),
      ...reopensEvidence(l, DISK, { on: o.on === undefined ? open(40_000, 40_400) : o.on, off: open(51_000, 51_950), offAskedAt: 48_900 }),
      writes: storeWritesFigure(l, new Map([[S300, 'resumed-300'], [DISK, 'disk-1']])),
      error: null,
    };
    return { ...followRelease(), store };
  }
  const refusal = (f: ReturnType<typeof file>, name: string) => storeReading(f)!.readings.find((r) => r.name.startsWith(name))!.refused;
  // a schema refusal names the path that failed (and the rule never ran on it)
  const gap = (path: string) => new RegExp(`^incomplete evidence at ${path.replace(/\./g, '\\.')}: `);

  test('every reading prints its figures with the evidence it rests on', () => {
    const reading = storeReading(file())!;
    expect(reading.readings.map((r) => r.refused)).toEqual([null, null, null, null, null]);
    expect(storeLines(reading)).toEqual([
      'stored index, checked load (cycle 8): check 25.0 ms over 300.00 MiB; suffix 3.0 ms over 68.4 KiB, exactly the bytes appended; prefix row reads 0.0 KiB; first usable result 140.0 ms (its first answer); click to live 310.5 ms',
      '  evidence: checkpoint: history, written (encode 80.0 ms, write 40.0 ms, 30.00 MiB), writes settled 7.6 s after',
      '  evidence: append: 68.4 KiB onto 300.00 MiB, 1.1 s after the writes settled',
      '  evidence: eviction: 30.00 MiB freed, then 10.1 s of quiet',
      '  evidence: switch back: load (checked), 300.07 MiB read, pid 41, usable as its first answer',
      'stored index, store off (cycle 6): a rebuild caused by eviction, 1900 ms to read through, 300.00 MiB read',
      '  evidence: switch: acknowledged off before the click',
      '  evidence: switch back: rebuild (eviction), 300.00 MiB read',
      "stored index, fast load: no check, no forward read, no tail; prefix row reads 900.0 KiB; 160.0 ms to its window's commit; 400 ms from the click to following",
      '  evidence: checkpoint: events, written (encode 80.0 ms, write 40.0 ms, 30.00 MiB), writes settled before the reopen',
      '  evidence: open: 400 ms from the click to following',
      '  evidence: load entry: fast, usable as its window, check 0.0 KiB, suffix 0.0 KiB, 0.0 KiB read by the follower',
      '  evidence: tail-first reads begun: 0',
      'stored index, CPU per open: store on (a load) 100.0 ms of CPU over 165.0 ms; store off (a read from nothing) 1200.0 ms over 980.0 ms; off ÷ on 12.000',
      '  evidence: store on: open: 400 ms from the click to following; load entry: fast, usable as its window, check 0.0 KiB, suffix 0.0 KiB, 0.0 KiB read by the follower; CPU user 90.0 ms, system 10.0 ms over 165.0 ms, a load',
      '  evidence: store off: open: 950 ms from the click to following; no load entry; read-through 900 ms; CPU user 1100.0 ms, system 100.0 ms over 980.0 ms, a read from nothing',
      'stored index, write cost: 2 checkpoints written',
      '  evidence: resumed-300 history: encode 80.0 ms on the queue, write 40.0 ms off it, 30.00 MiB',
      '  evidence: disk-1 events: encode 80.0 ms on the queue, write 40.0 ms off it, 30.00 MiB',
      'stored index (Acceptance 5): 0 of 5 readings refused',
    ]);
  });

  test('a checked load is refused unless it loaded, checked the whole prefix and parsed exactly the bytes appended', () => {
    expect(refusal(file({ noWrite: true }), 'checked load')).toMatch(gap('store.checkedLoad.write'));
    expect(refusal(file({ append: null }), 'checked load')).toMatch(gap('store.checkedLoad.append'));
    expect(refusal(file({ append: { at: 9_600, bytes: 0, sizeBefore: PREFIX, sizeAfter: PREFIX } }), 'checked load')).toBe('the append was empty');
    expect(refusal(file({ checked: { suffixBytes: APPENDED + 4_096 } }), 'checked load')).toBe(`the load parsed ${APPENDED + 4_096} bytes past its checkpoint, not exactly the ${APPENDED} appended`);
    expect(refusal(file({ checked: { checkBytes: PREFIX - 4_096 } }), 'checked load')).toBe(`the check read ${PREFIX - 4_096} bytes, not the whole stored prefix (${PREFIX} before the append)`);
    expect(refusal(file({ checked: { cause: 'fast' } }), 'checked load')).toBe('the switch back was a load caused fast, not checked: the prefix was not checked against the grown file');
    expect(refusal(file({ checked: { usable: 'window' } }), 'checked load')).toBe("the history follow's first usable result was a window, not its first complete answer");
    // no load at all: the eviction's rebuild is a backfill, never taken for a load
    const rebuilt = file({ rebuilt: true });
    expect(rebuilt.store.checkedLoad.back).toMatchObject({ how: 'rebuild', cause: 'eviction' });
    expect(refusal(rebuilt, 'checked load')).toBe('the switch back was rebuild (cause eviction), not a load');
    expect(storeLines(storeReading(rebuilt)!)).toContain('stored index, checked load (cycle 8): REFUSED: the switch back was rebuild (cause eviction), not a load');
  });

  test('a fast load is refused when it checked, read forward, began a tail, or was timed short of its window', () => {
    expect(refusal(file({ fast: { checkBytes: 4_096, bytesRead: 4_096 } }), 'fast load')).toBe('the load read 4096 bytes to check its prefix');
    expect(refusal(file({ fast: { bytesRead: 8_192 } }), 'fast load')).toBe('the follower read 8192 bytes beyond its check and suffix: a forward read of the prefix');
    expect(refusal(file({ tailsOn: 1 }), 'fast load')).toBe('1 tail-first read began over the reopen');
    expect(refusal(file({ fast: { usable: 'answer' } }), 'fast load')).toBe("the load was timed to its answer, not its window's commit");
    expect(refusal(file({ fast: { cause: 'checked' } }), 'fast load')).toBe('the reopen was a load caused checked, not fast');
    expect(refusal(file({ fast: { session: 'other' } }), 'fast load')).toMatch(gap('store.fastLoad.wake'));
    expect(refusal(file({ on: null }), 'fast load')).toMatch(gap('store.fastLoad.open'));
    // no engine host line after the reopen: whether a tail began is unread, never zero
    const f = file();
    f.store.fastLoad.tails = null;
    expect(refusal(f, 'fast load')).toMatch(gap('store.fastLoad.tails'));
  });

  test('the CPU per open is refused unless the store-on open was a load and the store-off one a read from nothing, the store confirmed off', () => {
    expect(refusal(file({ fast: { session: 'other' } }), 'CPU per open')).toMatch(gap('store.fastLoad.wake'));
    const off = file();
    off.store.storeOffOpen.switched = null;
    expect(refusal(off, 'CPU per open')).toMatch(gap('store.storeOffOpen.switched'));
    const noCpu = file();
    noCpu.store.storeOffOpen.cpu = null;
    expect(refusal(noCpu, 'CPU per open')).toMatch(gap('store.storeOffOpen.cpu'));
    const noRead = file();
    noRead.store.storeOffOpen.backfill = null;
    expect(refusal(noRead, 'CPU per open')).toMatch(gap('store.storeOffOpen.backfill'));
  });

  test('the store-off cycle is refused unless the store was confirmed off and its switch back stayed a rebuild caused by eviction', () => {
    const f = file();
    f.store.storeOff.switched = null;
    expect(refusal(f, 'store off')).toMatch(gap('store.storeOff.switched'));
    const loaded = file();
    loaded.store.storeOff.back = { how: 'load', cause: 'fast', ms: 100, bytesRead: 0, pid: 41 };
    expect(refusal(loaded, 'store off')).toBe('the switch back was load (cause fast), not a rebuild caused by eviction');
  });

  // the high review's third round: one strict schema over the whole store section before any rule runs
  test('every witness is required: an eviction, a released pid or a tail counter host that is missing refuses its reading by path', () => {
    const edit = (mutate: (f: Record<string, Record<string, Record<string, unknown>>>) => void) => {
      const f = file();
      mutate(f as unknown as Record<string, Record<string, Record<string, unknown>>>);
      return f;
    };
    expect(refusal(edit((f) => (f.store.storeOff.eviction = null)), 'store off')).toMatch(gap('store.storeOff.eviction'));
    expect(refusal(edit((f) => delete f.store.storeOff.releasedPid), 'store off')).toMatch(gap('store.storeOff.releasedPid'));
    expect(refusal(edit((f) => (f.store.checkedLoad.releasedPid = null)), 'checked load')).toMatch(gap('store.checkedLoad.releasedPid'));
    expect(refusal(edit((f) => (f.store.fastLoad.tailsPid = null)), 'fast load')).toMatch(gap('store.fastLoad.tailsPid'));
    expect(refusal(edit((f) => ((f.store.checkedLoad.back as Record<string, unknown>).pid = 0)), 'checked load')).toMatch(gap('store.checkedLoad.back.pid'));
    expect(refusal(edit((f) => (f.store.storeOff.switched = { at: 1_500, pid: 41.5 })), 'store off')).toMatch(gap('store.storeOff.switched.pid'));
    // the CPU pair's checkpoint is one of its witnesses: one written by another host refuses it
    expect(refusal(edit((f) => ((f.store.fastLoad.write as Record<string, unknown>).pid = 52)), 'CPU per open')).toBe('its entries come from more than one engine host (pids 52, 41)');
  });

  test('every moment is a finite timestamp in the order the step makes them, and every attempt count explicit', () => {
    const edit = (mutate: (f: Record<string, Record<string, Record<string, unknown>>>) => void) => {
      const f = file();
      mutate(f as unknown as Record<string, Record<string, Record<string, unknown>>>);
      return f;
    };
    expect(refusal(edit((f) => delete (f.store.checkedLoad.settled as Record<string, unknown>).at), 'checked load')).toMatch(gap('store.checkedLoad.settled.at'));
    expect(refusal(edit((f) => ((f.store.checkedLoad.settled as Record<string, unknown>).at = 800)), 'checked load')).toBe('the settle acknowledgement (at 800) comes before the checkpoint write (at 900)');
    expect(refusal(edit((f) => ((f.store.fastLoad.settled as Record<string, unknown>).at = 28_000)), 'fast load')).toBe('the settle acknowledgement (at 28000) comes before the checkpoint write (at 29000)');
    expect(refusal(edit((f) => ((f.store.storeOffOpen.switched as Record<string, unknown>).at = Number.NaN)), 'CPU per open')).toMatch(gap('store.storeOffOpen.switched.at'));
    expect(refusal(edit((f) => delete (f.store.fastLoad.open as Record<string, unknown>).followingAt), 'fast load')).toMatch(gap('store.fastLoad.open.followingAt'));
    expect(refusal(edit((f) => (f.store.fastLoad.loads = 0)), 'fast load')).toBe('the reopen has 0 load entries in its span, not exactly one');
    expect(refusal(edit((f) => delete f.store.fastLoad.backfills), 'fast load')).toMatch(gap('store.fastLoad.backfills'));
    // a read-through entry beside a count of none contradicts itself: refused, for the fast load and the CPU pair alike
    const contradicted = edit((f) => (f.store.fastLoad.backfill = structuredClone(f.store.storeOffOpen.backfill)));
    expect(refusal(contradicted, 'fast load')).toBe('the reopen carries a read-through entry beside a count of none');
    expect(refusal(contradicted, 'CPU per open')).toBe('the store-on reopen carries a read-through entry beside a count of none');
    expect(refusal(edit((f) => delete f.store.storeOffOpen.cpus), 'CPU per open')).toMatch(gap('store.storeOffOpen.cpus'));
    expect(refusal(edit((f) => (f.store.storeOffOpen.loads = 1)), 'CPU per open')).toBe('the store-off reopen has 1 load entry in its span, not none');
  });

  test('a write list with any invalid record refuses the write cost, and an IX-31 encode it leaves unread prints absent, never a throw', () => {
    const f = file();
    (f.store.writes as unknown[]).splice(1, 0, null);
    expect(refusal(f, 'write cost')).toMatch(gap('store.writes.1'));
    expect(() => readingLines(indexReading(f))).not.toThrow();
    expect(readingLines(indexReading(f))).toContain('  open 2: 2000 ms to following, 20.000 ms per MiB; 55 ms to backfilling; backfills.ms unread; encode: absent');
    const broken = { ...file(), store: { ...file().store, writes: 'none' } };
    expect(refusal(broken as never, 'write cost')).toMatch(gap('store.writes'));
    expect(readingLines(indexReading(broken))).toContain('  open 1: 3000 ms to following, 30.000 ms per MiB; 40 ms to backfilling; backfills.ms 2900 (pid 41); encode: absent');
    const empty = file();
    empty.store.writes = [];
    expect(refusal(empty, 'write cost')).toMatch(gap('store.writes'));
  });

  // IX-31's opens run with the store on: each open's first read encodes its checkpoint, a share a head-against-master
  // comparison must see. Never a refusal: the opens are the parent's readings
  test("each IX-31 open prints its checkpoint's encode beside its time to following, or encode: absent", () => {
    const f = file();
    f.store.writes = storeWritesFigure([line(30_000, { storeWrites: [{ session: 'app-disk-1', role: 'events', at: 29_000, encodeMs: 81.25, writeMs: 40, bytes: MIB }, { session: 'app-disk-1', role: 'events', at: 45_000, encodeMs: 7, writeMs: 1, bytes: MIB }, { session: 'app-disk-3', role: 'history', at: 31_000, encodeMs: 9, writeMs: 1, bytes: MIB }] })], new Map([['app-disk-1', 'disk-1'], ['app-disk-3', 'disk-3']]));
    const lines = readingLines(indexReading(f));
    expect(lines).toContain('  open 1: 3000 ms to following, 30.000 ms per MiB; 40 ms to backfilling; backfills.ms 2900 (pid 41); encode 81.3 ms');
    expect(lines).toContain('  open 2: 2000 ms to following, 20.000 ms per MiB; 55 ms to backfilling; backfills.ms unread; encode: absent');
    expect(lines).toContain('  open 3: 2500.5 ms to following, 25.005 ms per MiB; 35 ms to backfilling; backfills.ms 2400 (pid 41); encode: absent'); // a history write is not the open's
    expect(indexReading(f).eventFollow!.opens.map((o) => o.encodeMs ?? null)).toEqual([81.25, null, null]);
    expect(indexReading(f).notes).toEqual([]);
    // without the store section the opens print as they did before
    expect(readingLines(indexReading(followRelease()))).toContain('  open 1: 3000 ms to following, 30.000 ms per MiB; 40 ms to backfilling; backfills.ms 2900 (pid 41)');
  });

  // the whole-branch review's fix wave (M4): a cycle's own invalid reason, and the host of every entry a reading rests on
  test("a checked load or store-off cycle the step found invalid is refused for it, and so is one read across two hosts", () => {
    const restarted = 'the engine host that released (pid 41) is not the one that made the session ready after the switch (pid 52)';
    expect(refusal(file({ checkedInvalid: restarted }), 'checked load')).toBe(`the cycle is invalid: ${restarted}`);
    expect(refusal(file({ offInvalid: restarted }), 'store off')).toBe(`the cycle is invalid: ${restarted}`);
    expect(refusal(file({ evictedBy: 52 }), 'checked load')).toBe('its entries come from more than one engine host (pids 41, 52)');
    expect(refusal(file({ evictedBy: 52 }), 'store off')).toBe('its entries come from more than one engine host (pids 41, 52)');
    const otherAck = file();
    otherAck.store.storeOff.switched = { at: 1_500, pid: 52 };
    expect(refusal(otherAck, 'store off')).toBe('its entries come from more than one engine host (pids 52, 41)');
  });

  test('a reopen span holding a conflicting attempt, more than one CPU entry, or a switch from another host is refused', () => {
    expect(refusal(file({ onCold: true }), 'fast load')).toBe('the reopen also read from nothing (1 read-through in its span)');
    expect(refusal(file({ onCold: true }), 'CPU per open')).toBe('the store-on reopen also read from nothing (1 read-through in its span)');
    expect(refusal(file({ offCpuTwice: true }), 'CPU per open')).toBe('the store-off reopen has 2 CPU entries in its span, not exactly one');
    expect(refusal(file({ offHost: 52 }), 'CPU per open')).toBe('its entries come from more than one engine host (pids 41, 52)');
    expect(file().store.fastLoad).toMatchObject({ loads: 1, backfills: 0, cpus: 1, wake: { pid: 41 }, cpu: { pid: 41 }, tailsPid: 41 });
  });

  test('a record missing a published measurement, or one not a finite nonnegative number, is refused, never a NaN figure', () => {
    const drop = (mutate: (f: ReturnType<typeof file>) => void) => {
      const f = file();
      mutate(f);
      return f;
    };
    const back = (f: ReturnType<typeof file>) => f.store.checkedLoad.back as unknown as { load: Record<string, unknown>; bytesRead: unknown };
    expect(refusal(drop((f) => delete back(f).load.checkMs), 'checked load')).toMatch(gap('store.checkedLoad.back.load.checkMs'));
    expect(refusal(drop((f) => delete back(f).load.prefixRowBytes), 'checked load')).toMatch(gap('store.checkedLoad.back.load.prefixRowBytes'));
    expect(refusal(drop((f) => (back(f).load.suffixBytes = APPENDED + 0.5)), 'checked load')).toMatch(gap('store.checkedLoad.back.load.suffixBytes'));
    expect(refusal(drop((f) => (back(f).bytesRead = 0)), 'checked load')).toBe(`the follower read 0 bytes, not its check and suffix (${PREFIX + APPENDED})`);
    expect(refusal(drop((f) => delete (f.store.storeOffOpen.cpu as Record<string, unknown> | null)!.userMs), 'CPU per open')).toMatch(gap('store.storeOffOpen.cpu.userMs'));
    expect(refusal(drop((f) => delete (f.store.writes[0] as Record<string, unknown>).writeMs), 'write cost')).toMatch(gap('store.writes.0.writeMs'));
    expect(refusal(drop((f) => ((f.store.fastLoad.wake as Record<string, unknown> | null)!.ms = -1)), 'fast load')).toMatch(gap('store.fastLoad.wake.ms'));
    // an omitted object is an explicit refusal, never a throw
    const omitted = drop((f) => {
      delete (f.store.fastLoad as Record<string, unknown>).write;
      delete (f.store.checkedLoad as Record<string, unknown>).back;
      delete (f.store.storeOffOpen as Record<string, unknown>).open;
    });
    expect(refusal(omitted, 'fast load')).toMatch(gap('store.fastLoad.write'));
    expect(refusal(omitted, 'checked load')).toMatch(gap('store.checkedLoad.back'));
    expect(refusal(omitted, 'CPU per open')).toMatch(gap('store.fastLoad.write'));
    const lines = storeLines(storeReading(omitted)!);
    expect(lines.join('\n')).not.toMatch(/NaN|undefined/);
  });

  test('a file without the store section has no store reading, and the command prints it as before', () => {
    expect(storeReading(followRelease())).toBeNull();
    expect(storeLines(null)).toEqual(['stored index (Acceptance 5): unread, the file has no store section']);
  });

  test('the command prints the store readings after the rest, and exits 1 when any is refused', () => {
    const dir = mkdtempSync(join(tmpdir(), 'index-reading-'));
    try {
      const path = join(dir, 'followRelease.json');
      const script = join(__dirname, '../../scripts/index-reading.mjs');
      writeFileSync(path, JSON.stringify(file()));
      const read = spawnSync(process.execPath, [script, path], { encoding: 'utf8' });
      expect([read.status, read.stdout]).toEqual([0, `${[...readingLines(indexReading(file())), ...storeLines(storeReading(file()))].join('\n')}\n`]);
      writeFileSync(path, JSON.stringify(file({ tailsOn: 2 })));
      const refused = spawnSync(process.execPath, [script, path], { encoding: 'utf8' });
      expect(refused.status).toBe(1);
      expect(refused.stdout).toContain('stored index, fast load: REFUSED: 2 tail-first reads began over the reopen');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
