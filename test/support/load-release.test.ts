// test/support/load-release.ts (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M12's Mac diagnostic): what
// the follow-release diagnostic reads from the engine host's probe lines (its reads, releases and read-throughs), the
// switch-back summary, the footprint around a release, and the follow rows of the heap owners.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { Sample } from './load';
import { INDEX_EVICT_REQUEST, INDEX_STORE_REQUEST } from '../../src/engine-host/fs/service';
import { attemptReadThrough, completeReadsSince, counterBetween, movesToTop, INDEX_STORE_REQUEST_FILE, loadAfter, openCpuAfter, storeReadingsEnv, storeSwitchedAfter, storeWriteBefore, storeWritesOf, eventFollowFigures, followEnded, openTiming, evictedAfter, FOLLOW_CLASSES, followReleaseEnv, followRows, indexEvictEnv, INDEX_EVICT_REQUEST_FILE, footprintAround, indexReports, newestWindowReads, ownersReading, ownersHostChange, followingAfter, pinReading, readThroughAfter, readThroughs, readyAfter, releasedAfter, servingReads, snapshotPid, switchBackByKind, switchBackSummary, writeRequest, type IndexEntry, type ReleaseLine } from './load-release';

const S = 'app-300';
const line = (at: number, fields: Partial<ReleaseLine> = {}): ReleaseLine => ({ role: 'engine-host', pid: 41, at, ...fields });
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

  test("the session's quiet release at or after a moment, from the engine host only, with the pid of the host that released it", () => {
    expect(releasedAfter(lines, S, 0)).toEqual({ at: 8_800, pid: 41, kept: null });
    expect(releasedAfter(lines, S, 8_801)).toBeNull();
    expect(releasedAfter([...lines, line(20_000, { pid: 77, releases: [{ session: S, quiet: true, at: 19_000 }] })], S, 9_000)).toEqual({ at: 19_000, pid: 77, kept: null });
  });

  test("the session's eviction at or after a moment, the engine host's only, with its bytes and pid", () => {
    const evicted = [line(30_000, { evictions: [{ session: 'other', at: 29_000, bytes: 5 }, { session: S, at: 29_500, bytes: 7_000 }] }), line(31_000, { role: 'main', evictions: [{ session: S, at: 30_500, bytes: 1 }] })];
    expect(evictedAfter(evicted, S, 0)).toEqual({ at: 29_500, bytes: 7_000, pid: 41 });
    expect(evictedAfter(evicted, S, 29_501)).toBeNull();
    expect(evictedAfter(lines, S, 0)).toBeNull();
  });

  test('the eviction seam is armed only where asked, and its request file is the one the engine host serves', () => {
    expect(indexEvictEnv(undefined)).toEqual({});
    expect(indexEvictEnv(false)).toEqual({});
    expect(indexEvictEnv(true)).toEqual({ MAWS_E2E_INDEX_EVICT: '1' });
    expect(INDEX_EVICT_REQUEST_FILE).toBe(`${INDEX_EVICT_REQUEST}-request-engine-host`);
  });

  test('a request file appears whole under its own name, leaving nothing else behind', () => {
    const dir = mkdtempSync(join(tmpdir(), 'load-release-'));
    try {
      writeRequest(dir, INDEX_EVICT_REQUEST_FILE, 'app-300');
      expect(readdirSync(dir)).toEqual([INDEX_EVICT_REQUEST_FILE]);
      expect(readFileSync(join(dir, INDEX_EVICT_REQUEST_FILE), 'utf8')).toBe('app-300');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a dormant follow stopped because its session left interest is not the switch's release", () => {
    const kept = (dormant: boolean) => ({ rows: 1, occurrences: 1, lost: 0, bytes: { rows: 1, occurrences: 1, literal: 0, dictionaries: 1, resolver: 1 }, dormant });
    const two = [line(30_000, { releases: [{ session: S, quiet: true, at: 29_000, cause: 'left-interest', kept: kept(false) }] }), line(40_000, { releases: [{ session: S, quiet: true, at: 39_000, cause: 'unshown', kept: kept(true) }] })];
    expect(releasedAfter(two, S, 0)).toMatchObject({ at: 39_000, kept: { dormant: true } });
    expect(releasedAfter(two.slice(0, 1), S, 0)).toBeNull();
  });

  test("a release carries the report of the index it let go, taken before the stop, and whether the index stayed", () => {
    const kept = { rows: 10, occurrences: 15, lost: 0, bytes: { rows: 5_000, occurrences: 700, literal: 80, dictionaries: 11_000, resolver: 550 }, dormant: false };
    expect(releasedAfter([line(30_000, { releases: [{ session: S, quiet: true, at: 29_000, kept }] })], S, 0)).toEqual({ at: 29_000, pid: 41, kept });
  });

  test('the first read-through of the session in the launch is the earliest quiet one', () => {
    expect(readThroughAfter(lines, S, -Infinity)).toEqual({ session: S, quiet: true, at: 1_500, ms: 300, pid: 41 });
  });

  test("the launch's first read-through, said to be before the step or not, apart from the step's own", () => {
    expect(readThroughs(lines, S, 9_000)).toEqual({ first: { at: 1_500, ms: 300, pid: 41, beforeStep: true }, step: { at: 11_050, ms: 6_100, pid: 41 } });
    expect(readThroughs(lines, S, 1_000)).toEqual({ first: { at: 1_500, ms: 300, pid: 41, beforeStep: false }, step: { at: 1_500, ms: 300, pid: 41 } }); // the step's read was the first
    expect(readThroughs(lines, S, 20_000)).toEqual({ first: { at: 1_500, ms: 300, pid: 41, beforeStep: true }, step: null });
    expect(readThroughs(lines, 'none', 0)).toEqual({ first: null, step: null });
  });

  test("the session's quiet read-through started at or after a moment", () => {
    expect(readThroughAfter(lines, S, 0)).toEqual({ session: S, quiet: true, at: 1_500, ms: 300, pid: 41 });
    expect(readThroughAfter(lines, S, 9_000)).toEqual({ session: S, quiet: true, at: 11_050, ms: 6_100, pid: 41 });
    expect(readThroughAfter(lines, S, 11_051)).toBeNull();
  });

  test("a switch's first-page reads that began after its click and ended by its live moment serve it; the session's other reads in the span are apart", () => {
    const scroll = read('eventsSnapshot', 11_900, 4.1, S, 'complete', 'older'); // a page before a cursor: a scroll's, not the switch's
    const late = read('eventsSnapshot', 11_500, 1_900, S, 'complete'); // a first page that ended after live
    const more = [...lines, line(13_000, { reads: [scroll, late, read('historySeam', 11_000, 1, 'other'), read('historySeam', 10_900, 2)] })];
    expect(servingReads(more, S, 11_000, 13_200)).toEqual({ serving: [read('historySeam', 11_100, 2_004.2)], other: [late, scroll] });
  });
});

describe('newestWindowReads (the transcript index, §2 and §4)', () => {
  test("the session's eventsSnapshot first pages before a moment: no seam read, no older page, no other session's", () => {
    const first = read('eventsSnapshot', 1_000, 30, S, 'reading');
    const after = read('eventsSnapshot', 2_000, 310, S, 'complete');
    const lines = [line(3_000, { reads: [after, first, read('historySeam', 1_500, 3), read('eventsSnapshot', 1_600, 4, S, 'complete', 'older'), read('eventsSnapshot', 1_700, 5, 'other', 'complete')] }), line(9_000, { reads: [read('eventsSnapshot', 8_000, 2, S, 'complete')] })];
    expect(newestWindowReads(lines, S, 5_000)).toEqual([first, after]);
    expect(newestWindowReads(lines, S, 1_000)).toEqual([]);
  });
});

describe("the shadow launch's paging", () => {
  test("a session's complete reads for a page since a click: not the load's own read before it, nor one still reading", () => {
    const setup = read('eventsSnapshot', 1_000, 30, S, 'complete');
    const reading = read('eventsSnapshot', 5_000, 2, S, 'reading');
    const shown = read('eventsSnapshot', 5_100, 40, S, 'complete');
    const older = read('eventsSnapshot', 6_000, 4, S, 'complete', 'older');
    const before = [line(2_000, { reads: [setup] }), line(5_050, { reads: [reading] })];
    expect(completeReadsSince(before, S, 5_000, 'first')).toEqual([]);
    const lines = [...before, line(7_000, { reads: [older, shown, read('eventsSnapshot', 5_200, 1, 'other', 'complete')] })];
    expect(completeReadsSince(lines, S, 5_000, 'first')).toEqual([shown]);
    expect(completeReadsSince(lines, S, 5_000, 'older')).toEqual([older]);
  });

  test('a list reaches its top by a move that changes its offset, or has no room to', () => {
    expect(movesToTop({ top: 4_000, room: 9_000, view: 800 })).toEqual([0]);
    expect(movesToTop({ top: 0, room: 9_000, view: 800 })).toEqual([800, 0]);
    expect(movesToTop({ top: 0, room: 300, view: 800 })).toEqual([150, 0]);
    expect(movesToTop({ top: 0, room: 0, view: 800 })).toBeNull();
  });
});

describe('pinReading (IX-30)', () => {
  test("the engine hosts' pins: the peak and refusals their counters reached, and the most a line found held", () => {
    const lines = [
      line(1_000, { pinned: 3_000, counters: { 'fs.index.pin.peak': { n: 3_000 } } }),
      line(2_000, { pinned: 0, counters: { 'fs.index.pin.peak': { n: 9_000 }, 'fs.index.pin.refused': { n: 2 } } }),
      { ...line(3_000, { pinned: 50_000 }), role: 'main' },
    ];
    expect(pinReading(lines)).toEqual({ peak: 9_000, refused: 2, heldMost: 3_000 });
    expect(pinReading([line(1_000, {})])).toBeNull(); // a host that predates it
  });
});

describe("an event follow's first read, head against master (IX-31 as amended)", () => {
  const D = 'app-disk';
  const MiB = 1_048_576;
  const lines: ReleaseLine[] = [
    line(1_000, { backfills: [{ session: D, quiet: true, at: 900, ms: 50, bytesRead: MiB }] }), // a quiet follow of it: not this one
    line(2_000, { backfills: [{ session: S, quiet: false, at: 1_900, ms: 80, bytesRead: MiB }] }), // another session's
    line(3_000, { role: 'main', backfills: [{ session: D, quiet: false, at: 2_900, ms: 5, bytesRead: MiB }] }), // another role's line
    line(9_000, { pid: 77, backfills: [{ session: D, quiet: false, at: 4_000, ms: 3_000, bytesRead: 100 * MiB }] }),
    line(12_000, { backfills: [{ session: D, quiet: false, at: 11_000, ms: 900, bytesRead: 100 * MiB }] }), // a later one
  ];

  test("an attempt's event-delivering read-through: the session's, on the engine host's lines only, with its pid", () => {
    expect(attemptReadThrough(lines, D, 2_000, 5_000)).toEqual({ session: D, quiet: false, at: 4_000, ms: 3_000, bytesRead: 100 * MiB, pid: 77 });
    expect(attemptReadThrough(lines, D, 4_100, 12_000)).toEqual({ session: D, quiet: false, at: 11_000, ms: 900, bytesRead: 100 * MiB, pid: 41 });
    expect(attemptReadThrough(lines, D, 11_100, 20_000)).toBeNull();
    expect(attemptReadThrough(lines, D, 2_000, 12_000)).toBeNull(); // two reads in one span: no one attempt
  });

  const state = (at: number, s: string, id = D, agentId: string | null = null) => ({ appSessionId: id, agentId, state: s, at });
  test("an open's times: from its one click to its first backfilling and its first following", () => {
    const clicks = [{ address: 'a-other', at: 1_900 }, { address: 'a-disk', at: 2_000 }, { address: 'a-disk', at: 9_000 }];
    const states = [state(1_500, 'following', 'other'), state(2_100, 'backfilling', D, 'agent-1'), state(2_150, 'backfilling'), state(2_200, 'following', 'other'), state(5_150, 'following'), state(5_300, 'following')];
    expect(openTiming(clicks, states, 'a-disk', D, 0)).toEqual({ clickAt: 2_000, clickToBackfillingMs: 150, clickToFollowingMs: 3_150, backfillingAt: 2_150, followingAt: 5_150, restarted: null });
    expect(openTiming(clicks, states, 'a-disk', D, 6_000)).toBeNull(); // nothing since a later moment
    expect(openTiming(clicks, states.slice(0, 3), 'a-disk', D, 0)).toBeNull(); // not following yet
    // a read begun before any click of its row is no open's
    expect(() => openTiming([{ address: 'a-disk', at: 3_000 }], states, 'a-disk', D, 0)).toThrow('began before its tab was opened');
  });

  // the panel's scalpel-5#3: the step clicks once, so a second click before the read leaves which one opened it unknown
  test('two clicks of its row before its read began are no timing', () => {
    const states = [state(2_150, 'backfilling'), state(5_150, 'following')];
    expect(() => openTiming([{ address: 'a-disk', at: 1_000 }, { address: 'a-disk', at: 2_000 }], states, 'a-disk', D, 0)).toThrow('clicked 2 times');
  });

  // the panel's scalpel-5#2: a first read abandoned and begun again is not one attempt; its times are kept, said restarted
  test('a first attempt that did not go straight from backfilling to following is said restarted, with what it went through', () => {
    const clicks = [{ address: 'a-disk', at: 2_000 }];
    const states = [state(2_150, 'backfilling'), state(2_900, 'stopped'), state(3_000, 'backfilling'), state(5_150, 'following')];
    expect(openTiming(clicks, states, 'a-disk', D, 0)).toEqual({ clickAt: 2_000, clickToBackfillingMs: 150, clickToFollowingMs: 3_150, backfillingAt: 2_150, followingAt: 5_150, restarted: ['backfilling', 'stopped', 'backfilling', 'following'] });
    const reloaded = [state(2_150, 'backfilling'), state(2_900, 'reloading'), state(5_150, 'following')];
    expect(openTiming(clicks, reloaded, 'a-disk', D, 0)?.restarted).toEqual(['backfilling', 'reloading', 'following']);
  });

  test("the read-through of the accepted attempt: the session's one event read-through from its click to its following", () => {
    const through = (at: number, ms = 500) => ({ session: D, quiet: false, at, ms, bytesRead: MiB });
    const attempt = [line(6_000, { backfills: [through(2_100)] })];
    expect(attemptReadThrough(attempt, D, 2_000, 5_000)).toEqual({ ...through(2_100), pid: 41 });
    expect(attemptReadThrough(attempt, D, 2_200, 5_000)).toBeNull(); // began before the click
    expect(attemptReadThrough(attempt, D, 1_000, 2_000)).toBeNull(); // began after the following
    expect(attemptReadThrough([line(6_000, { backfills: [through(2_100), through(3_000)] })], D, 2_000, 5_000)).toBeNull(); // two reads: no one attempt
    expect(attemptReadThrough([line(6_000, { backfills: [{ ...through(2_100), quiet: true }] })], D, 2_000, 5_000)).toBeNull(); // a quiet follow's
  });

  // the panel's scalpel-5#1: the next open waits until this one's follow is gone
  test("an open's follow ended: the engine host's release of the event follow, or the page told it stopped, at or after a moment", () => {
    const released = [line(40_000, { releases: [{ session: D, quiet: true, at: 30_000 }, { session: 'other', quiet: false, at: 31_000 }, { session: D, quiet: false, at: 35_000, cause: 'unshown' }] })];
    expect(followEnded(released, [], D, 10_000)).toEqual({ how: 'released', at: 35_000 });
    expect(followEnded(released, [], D, 36_000)).toBeNull();
    const stopped = [state(5_000, 'stopped'), state(12_000, 'stopped', D, 'agent-1'), state(20_000, 'stopped')];
    expect(followEnded([], stopped, D, 10_000)).toEqual({ how: 'stopped', at: 20_000 });
    expect(followEnded(released, stopped, D, 10_000)).toEqual({ how: 'stopped', at: 20_000 }); // the earlier
    expect(followEnded([], [state(20_000, 'following')], D, 10_000)).toBeNull();
  });

  test('the opens summarised: each in ms and ms per MiB of its transcript, and the median of each', () => {
    const opens = [
      { transcriptBytes: 100 * MiB, clickToBackfillingMs: 40, clickToFollowingMs: 3_000, backfill: { ms: 2_900, bytesRead: 100 * MiB, pid: 41 } },
      { transcriptBytes: 100 * MiB, clickToBackfillingMs: 50, clickToFollowingMs: 2_000, backfill: null },
      { transcriptBytes: 50 * MiB, clickToBackfillingMs: 30, clickToFollowingMs: 2_500, backfill: { ms: 2_400, bytesRead: 50 * MiB, pid: 41 } },
    ];
    const figures = eventFollowFigures(opens);
    expect(figures.opens.map((o) => o.msPerMiB)).toEqual([30, 20, 50]);
    expect(figures.opens[0]).toEqual({ ...opens[0], msPerMiB: 30 });
    expect(figures.median).toEqual({ clickToFollowingMs: 2_500, msPerMiB: 30, backfillMs: 2_650 });
    expect(figures.restarted).toBe(0);
    expect(eventFollowFigures([]).median).toEqual({ clickToFollowingMs: null, msPerMiB: null, backfillMs: null });
  });

  test('a restarted open is kept and counted, and left out of the medians', () => {
    const open = (clickToFollowingMs: number, restarted: string[] | null) => ({ transcriptBytes: 100 * MiB, clickToBackfillingMs: 40, clickToFollowingMs, backfill: restarted === null ? { ms: clickToFollowingMs - 100, bytesRead: 100 * MiB, pid: 41 } : null, restarted });
    const figures = eventFollowFigures([open(3_000, null), open(9_000, ['backfilling', 'stopped', 'backfilling', 'following']), open(2_000, null)]);
    expect(figures.opens).toHaveLength(3);
    expect(figures.opens[1]).toMatchObject({ clickToFollowingMs: 9_000, msPerMiB: 90, restarted: ['backfilling', 'stopped', 'backfilling', 'following'] });
    expect(figures.restarted).toBe(1);
    expect(figures.median).toEqual({ clickToFollowingMs: 2_500, msPerMiB: 25, backfillMs: 2_400 });
  });
});

describe('readyAfter (the transcript index, §10; K-13)', () => {
  const wake = (at: number, kind: 'hit' | 'caught-up' | 'rebuild' | 'absent' | 'failed', cause: 'replaced' | 'index-error' | null = null, bytesRead = 0) => ({ session: S, at, ms: 40, kind, cause, bytesRead });
  const kept = (dormant: boolean) => ({ rows: 1, occurrences: 1, lost: 0, bytes: { rows: 1, occurrences: 1, literal: 0, dictionaries: 1, resolver: 1 }, dormant });

  test("a dormant follow's wake after the moment, as it names itself, with the host that wrote it", () => {
    const lines = [line(5_000, { releases: [{ session: S, quiet: true, at: 4_000, kept: kept(true) }], wakes: [wake(4_500, 'hit'), { ...wake(6_000, 'caught-up', null, 1_200), session: 'other' }] }), line(9_000, { pid: 52, wakes: [wake(8_000, 'caught-up', null, 1_200)] })];
    expect(readyAfter(lines, S, 4_000)).toEqual({ how: 'hit', cause: null, at: 4_500, ms: 40, bytesRead: 0, pid: 41 });
    expect(readyAfter(lines, S, 5_000)).toEqual({ how: 'caught-up', cause: null, at: 8_000, ms: 40, bytesRead: 1_200, pid: 52 });
    expect(readyAfter(lines, S, 8_001)).toBeNull();
  });

  // the panel's scalpel-5#4: a wake that found no file or whose sync failed read nothing to be ready from
  test('a wake that found no file or failed is not ready: the next ready one is read, or none', () => {
    const lines = [line(5_000, { wakes: [wake(4_100, 'absent'), wake(4_200, 'failed')] }), line(9_000, { wakes: [wake(8_000, 'hit')] })];
    expect(readyAfter(lines, S, 4_000)).toMatchObject({ how: 'hit', at: 8_000 });
    expect(readyAfter(lines.slice(0, 1), S, 4_000)).toBeNull();
  });

  test('a reload outside a wake is a rebuild with its cause', () => {
    expect(readyAfter([line(3_000, { wakes: [wake(2_000, 'rebuild', 'replaced', 9_000)] })], S, 0)).toMatchObject({ how: 'rebuild', cause: 'replaced', bytesRead: 9_000 });
  });

  test("an event or agent follow's rebuild of the same session is not its history follow's readiness (M4)", () => {
    const lines = [line(3_000, { wakes: [{ ...wake(2_000, 'rebuild', 'replaced'), role: 'events' as const }, { ...wake(2_100, 'rebuild', 'index-error'), role: 'agent' as const }, { ...wake(2_500, 'hit'), role: 'history' as const }] })];
    expect(readyAfter(lines, S, 0)).toMatchObject({ how: 'hit', at: 2_500 });
  });

  test("a fresh follow's read-through is a rebuild whose cause is what let the one before go: the eviction or a stopping release", () => {
    const through = (at: number, bytesRead?: number) => ({ session: S, quiet: true, at, ms: 6_000, ...(bytesRead === undefined ? {} : { bytesRead }) });
    const evicted = [line(1_000, { releases: [{ session: S, quiet: true, at: 900, kept: kept(true) }], evictions: [{ session: S, at: 950, bytes: 10 }] }), line(9_000, { backfills: [through(2_000, 5_000)] })];
    expect(readyAfter(evicted, S, 1_500)).toEqual({ how: 'rebuild', cause: 'eviction', at: 2_000, ms: 6_000, bytesRead: 5_000, pid: 41 });
    const stopped = [line(1_000, { releases: [{ session: S, quiet: true, at: 900, kept: kept(false) }] }), line(9_000, { backfills: [through(2_000)] })];
    expect(readyAfter(stopped, S, 1_500)).toEqual({ how: 'rebuild', cause: 'release', at: 2_000, ms: 6_000, bytesRead: null, pid: 41 });
    expect(readyAfter([line(9_000, { backfills: [through(2_000, 5)] })], S, 0)).toMatchObject({ how: 'rebuild', cause: null }); // the launch's first read
    // an eviction older than a stopping release is not the cause
    const both = [line(1_000, { evictions: [{ session: S, at: 500, bytes: 10 }], releases: [{ session: S, quiet: true, at: 900, kept: kept(false) }] }), line(9_000, { backfills: [through(2_000)] })];
    expect(readyAfter(both, S, 1_500)!.cause).toBe('release');
  });

  test('a read again after the index threw writes a read-through and a wake; the wake, which names the cause, is the one read', () => {
    const lines = [line(9_000, { backfills: [{ session: S, quiet: true, at: 2_000, ms: 6_000, bytesRead: 5_000 }], wakes: [{ ...wake(2_000, 'rebuild', 'index-error', 5_000), ms: 6_000 }] })];
    expect(readyAfter(lines, S, 0)).toEqual({ how: 'rebuild', cause: 'index-error', at: 2_000, ms: 6_000, bytesRead: 5_000, pid: 41 });
  });
});

describe('followingAfter', () => {
  const index = (state: string, role: IndexEntry['role'] = 'history', session = S): IndexEntry => ({ session, role, state, rows: 1, occurrences: 1, lost: 0, bytes: { rows: 1, occurrences: 1, literal: 0, dictionaries: 1, resolver: 1 } });
  test("the session's history follow following on the latest line after the moment that carries indexes", () => {
    const lines = [line(1_000, { indexes: [index('following')] }), line(3_000, { indexes: [index('waking')] }), line(4_000, {})];
    expect(followingAfter(lines, S, 500)).toBeNull(); // the latest such line says waking
    expect(followingAfter([...lines, line(5_000, { indexes: [index('following')] })], S, 500)).toBe(true);
    expect(followingAfter([line(1_000, { indexes: [index('following')] })], S, 2_000)).toBeNull(); // none written since
    expect(followingAfter([line(3_000, { indexes: [index('following', 'events'), index('following', 'history', 'other')] })], S, 0)).toBeNull();
  });
});

describe('switchBackSummary', () => {
  test('the median of the switches to live, each read by name with its count and median time, and the read-throughs', () => {
    const summary = switchBackSummary([
      { clickToLiveMs: 2_300, reads: [read('historySeam', 1, 2_004)], readThroughMs: 6_000 },
      { clickToLiveMs: 2_100, reads: [read('historySeam', 1, 2_001), read('eventsSnapshot', 2, 3)], readThroughMs: 5_500 },
      { clickToLiveMs: 2_500, reads: [read('historySeam', 1, 2_003)], readThroughMs: null, how: 'caught-up', bytesRead: 900 },
    ]);
    expect(summary).toEqual({
      switches: 3,
      clickToLiveMs: { median: 2_300, each: [2_300, 2_100, 2_500] },
      servedBy: ['historySeam', 'eventsSnapshot'],
      reads: { historySeam: { count: 3, medianMs: 2_003, each: [2_004, 2_001, 2_003] }, eventsSnapshot: { count: 1, medianMs: 3, each: [3] } },
      readThroughMs: { median: 5_750, each: [6_000, 5_500, null] },
      how: [null, null, 'caught-up'],
      bytesRead: { median: 900, each: [null, null, 900] },
    });
  });
  test('no switch, no median', () => {
    expect(switchBackSummary([])).toEqual({ switches: 0, clickToLiveMs: { median: null, each: [] }, servedBy: [], reads: {}, readThroughMs: { median: null, each: [] }, how: [], bytesRead: { median: null, each: [] } });
  });
});

describe('switchBackByKind', () => {
  const sw = (kind: string, clickToLiveMs: number, invalid: string | null = null) => ({ kind, invalid, clickToLiveMs, reads: [read('historySeam', 1, clickToLiveMs - 100)], readThroughMs: 5_000 });
  test('each kind of cycle summarised apart, never pooled: an intervention before the click is its own figure', () => {
    const byKind = switchBackByKind([sw('after-footprint-wait', 2_900), sw('after-heap-snapshot', 1_200), sw('ordinary', 2_300)]);
    expect(Object.keys(byKind)).toEqual(['after-footprint-wait', 'after-heap-snapshot', 'ordinary']);
    expect(byKind.ordinary).toEqual({ ...switchBackSummary([sw('ordinary', 2_300)]), invalid: 0 });
    expect(byKind['after-heap-snapshot']!.clickToLiveMs).toEqual({ median: 1_200, each: [1_200] });
  });
  test('three ordinary cycles give the median of three, with each value', () => {
    const byKind = switchBackByKind([sw('after-footprint-wait', 2_900), sw('after-heap-snapshot', 1_200), sw('ordinary', 2_300), sw('ordinary', 2_100), sw('ordinary', 2_600)]);
    expect(byKind.ordinary).toMatchObject({ switches: 3, invalid: 0, clickToLiveMs: { median: 2_300, each: [2_300, 2_100, 2_600] } });
  });
  test("an invalid cycle drops out of its kind's median, and the count dropped is named; a kind left with none has no figure rather than another kind's", () => {
    const three = switchBackByKind([sw('ordinary', 2_300), sw('ordinary', 9_000, 'the engine host changed'), sw('ordinary', 2_600)]);
    expect(three.ordinary).toMatchObject({ switches: 2, invalid: 1, clickToLiveMs: { median: 2_450, each: [2_300, 2_600] } });
    const byKind = switchBackByKind([sw('ordinary', 2_300, 'the engine host changed'), sw('after-heap-snapshot', 1_200)]);
    expect(byKind.ordinary).toEqual({ ...switchBackSummary([]), invalid: 1 });
    expect(byKind['after-heap-snapshot']!.switches).toBe(1);
  });
});

describe("the owners snapshots' host", () => {
  test('a snapshot names the pid of the process that wrote it in its file name', () => {
    expect(snapshotPid('/x/probe/engine-host-4123-2.heapsnapshot')).toBe(4123);
    expect(snapshotPid('engine-host-77-1.heapsnapshot')).toBe(77);
    expect(snapshotPid('/x/probe/engine-host.heapsnapshot')).toBeNull();
  });
  test('both snapshots of the owners cycle come from the host that released, or the cycle is invalid and says so', () => {
    expect(ownersHostChange(41, 41, 41)).toBeNull();
    expect(ownersHostChange(41, 40, 41)).toBe('the engine host that released (pid 41) is not the one snapshotted before it (pid 40): a restarted host, so the cycle reads no release');
    expect(ownersHostChange(41, 41, null)).toBe('the engine host that released (pid 41) is not the one snapshotted after it (pid unknown): a restarted host, so the cycle reads no release');
  });
});

describe('footprintAround', () => {
  const sample = (at: number, footprintKiB: number | null, role = 'engine-host'): Sample => ({ at, window: null, procs: [{ pid: 1, role, footprintKiB, cpuMs: 0, wakeups: 0 }] });
  const samples = [sample(0, 500 * 1_024), sample(5_000, 480 * 1_024), sample(9_000, 470 * 1_024, 'main'), sample(10_000, null), sample(15_000, 300 * 1_024), sample(40_000, 200 * 1_024), sample(46_000, 190 * 1_024)];

  test("the role's last footprint before the release and its first at least `afterMs` after, in MiB, with the readings between", () => {
    expect(footprintAround(samples, 'engine-host', 12_000, 30_000)).toEqual({
      before: { at: 5_000, pid: 1, footprintMiB: 480 },
      after: { at: 46_000, pid: 1, footprintMiB: 190 },
      changeMiB: -290,
      pid: null,
      invalid: null,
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
  test('paired by pid: both sides read the engine host that released, or the cycle is invalid, with no change, and says so', () => {
    expect(footprintAround(samples, 'engine-host', 12_000, 30_000, { pid: 1 })).toMatchObject({ before: { at: 5_000, pid: 1 }, after: { at: 46_000, pid: 1 }, changeMiB: -290, pid: 1, invalid: null });
    // a restart in the wait: a smaller replacement reads after, which is no saving
    const restarted = [...samples.slice(0, 5), { ...sample(40_000, 200 * 1_024), procs: [{ pid: 2, role: 'engine-host', footprintKiB: 200 * 1_024, cpuMs: 0, wakeups: 0 }] }, { ...sample(46_000, 0), procs: [{ pid: 2, role: 'engine-host', footprintKiB: 190 * 1_024, cpuMs: 0, wakeups: 0 }] }];
    expect(footprintAround(restarted, 'engine-host', 12_000, 30_000, { pid: 1 })).toMatchObject({
      before: { at: 5_000, pid: 1 },
      after: { at: 46_000, pid: 2 },
      changeMiB: null,
      invalid: 'the engine host that released (pid 1) is not the one read after it (pid 2): a restarted host, so the cycle reads no release',
    });
    // the before side read from another host: as invalid
    expect(footprintAround(samples, 'engine-host', 12_000, 30_000, { pid: 3 })).toMatchObject({ changeMiB: null, invalid: 'the engine host that released (pid 3) is not the one read before it (pid 1) or after it (pid 1): a restarted host, so the cycle reads no release' });
  });
  test('a side with no reading is null, never zero', () => {
    expect(footprintAround(samples, 'engine-host', 12_000, 60_000)).toMatchObject({ before: { footprintMiB: 480 }, after: null, changeMiB: null });
    expect(footprintAround(samples, 'mawsd', 12_000, 30_000)).toEqual({ before: null, after: null, changeMiB: null, pid: null, invalid: null, series: [] });
  });
});

const report = (rows: number, bytes: Partial<IndexEntry['bytes']> = {}) => ({ rows, occurrences: rows * 2, lost: 0, bytes: { rows: rows * 500, occurrences: rows * 90, literal: rows * 8, dictionaries: 11_000, resolver: rows * 55, ...bytes } });
const entry = (session: string, role: IndexEntry['role'], rows: number): IndexEntry => ({ session, role, state: 'following', ...report(rows) });

describe('the indexes line field', () => {
  // the probe writes a line, then serves the snapshot requests it finds (src/shared/perf/load-probe.ts), so the line of the
  // tick that took a snapshot requested at a moment is the host's first line at or after it
  const lines: ReleaseLine[] = [
    line(1_000, { indexes: [entry(S, 'history', 100)] }),
    line(2_000, { role: 'main', indexes: [entry('x', 'history', 1)] }),
    line(2_400, { pid: 77, indexes: [entry('other-host', 'history', 1)] }),
    line(2_500, { indexes: [entry(S, 'history', 120), entry('app-100', 'history', 30)] }),
    line(3_500, {}), // a line that carries no field: an older host's
    line(4_500, { indexes: [] }),
  ];
  test("the indexes of the engine host's first line at or after a moment, from the host named", () => {
    expect(indexReports(lines, 2_100, 41)).toEqual({ at: 2_500, pid: 41, entries: [entry(S, 'history', 120), entry('app-100', 'history', 30)] });
    expect(indexReports(lines, 2_100)).toEqual({ at: 2_400, pid: 77, entries: [entry('other-host', 'history', 1)] });
    expect(indexReports(lines, 3_600, 41)).toEqual({ at: 4_500, pid: 41, entries: [] }); // no index alive: an empty list, not none
    expect(indexReports(lines, 2_600, 41)).toBeNull(); // the tick's line carries no field: no later line stands in for it
    expect(indexReports(lines, 4_501, 41)).toBeNull();
  });
});

describe('ownersReading', () => {
  test('one side of the owners cycle: its host, the heap, the follow rows and the indexes alive at its snapshot', () => {
    const owners = [{ name: 'QuietFollow', count: 1, selfKiB: 2, retainedKiB: 160 * 1_024 }, { name: 'TranscriptIndex', count: 1, selfKiB: 1, retainedKiB: 20 * 1_024 }];
    const indexes = { at: 2_500, pid: 41, entries: [entry(S, 'history', 120)] };
    expect(ownersReading({ totalKiB: 300 * 1_024, owners }, 41, 2_100, indexes)).toEqual({ pid: 41, totalMiB: 300, follows: followRows(owners), indexes: { requestedAt: 2_100, ...indexes } });
    expect(ownersReading({ totalKiB: 300 * 1_024, owners }, null, 2_100, null)).toMatchObject({ pid: null, indexes: null });
  });
  test('the follow classes include the index and the page cache, so the owners name their rows apart', () => {
    expect(FOLLOW_CLASSES).toContain('TranscriptIndex');
    expect(FOLLOW_CLASSES).toContain('PageCache');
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
      { name: 'TranscriptIndex', listed: false, objects: null, retainedMiB: null, belowMiB: 9 },
      { name: 'PageCache', listed: false, objects: null, retainedMiB: null, belowMiB: 9 },
    ]);
  });
  test('a class not among the listed owners is said so, under the smallest listed size, never zero', () => {
    expect(followRows(owners.filter((o) => o.name !== 'QuietFollow'))).toEqual([
      { name: 'QuietFollow', listed: false, objects: null, retainedMiB: null, belowMiB: 9 },
      { name: 'Follow', listed: true, objects: 3, retainedMiB: 300 },
      { name: 'TranscriptIndex', listed: false, objects: null, retainedMiB: null, belowMiB: 9 },
      { name: 'PageCache', listed: false, objects: null, retainedMiB: null, belowMiB: 9 },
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

// the stored index's M4 (docs/doperpowers/specs/2026-12-19-stored-index-design.md, Acceptance 5): a load told apart from a
// backfill, and the entries each reading rests on
describe('the stored index: loads, writes, switches and the per-open CPU', () => {
  const figures = { checkMs: 25, checkBytes: 300 * 1_048_576, suffixMs: 3, suffixBytes: 65_536, prefixRowBytes: 0 };
  const load = (at: number, cause: 'fast' | 'checked', role: 'history' | 'events' = 'history', usable: 'window' | 'answer' | 'prime' = 'answer') => ({ session: S, role, at, ms: 140, kind: 'load' as const, cause, usable, bytesRead: figures.checkBytes + figures.suffixBytes, ...figures });

  test('a load is ready as a load, with its cause and its figures; a backfill stays a rebuild with none', () => {
    const lines = [line(1_000, { evictions: [{ session: S, at: 900, bytes: 10 }] }), line(3_000, { wakes: [load(2_000, 'checked')] })];
    expect(readyAfter(lines, S, 1_500)).toEqual({ how: 'load', cause: 'checked', at: 2_000, ms: 140, bytesRead: figures.checkBytes + figures.suffixBytes, pid: 41, load: { cause: 'checked', usable: 'answer', ...figures } });
    // the store off: no load, and the fresh follow's read-through is the eviction's rebuild, as before the store
    const off = [lines[0]!, line(9_000, { backfills: [{ session: S, quiet: true, at: 2_000, ms: 6_000, bytesRead: 5_000 }] })];
    expect(readyAfter(off, S, 1_500)).toEqual({ how: 'rebuild', cause: 'eviction', at: 2_000, ms: 6_000, bytesRead: 5_000, pid: 41 });
    // a load that failed its check is read again: a rebuild caused by the store, its wake read over its read-through
    const failed = [line(9_000, { backfills: [{ session: S, quiet: true, at: 2_000, ms: 6_000, bytesRead: 5_000 }], wakes: [{ session: S, role: 'history', at: 2_000, ms: 6_000, kind: 'rebuild', cause: 'store', bytesRead: 5_000 }] })];
    expect(readyAfter(failed, S, 0)).toMatchObject({ how: 'rebuild', cause: 'store' });
    // an event follow's load is not the history follow's readiness
    expect(readyAfter([line(3_000, { wakes: [load(2_000, 'fast', 'events', 'window')] })], S, 0)).toBeNull();
  });

  test("a role's first load at or after a moment, with its host", () => {
    const lines = [line(3_000, { wakes: [load(2_000, 'fast', 'events', 'window'), { ...load(2_100, 'checked'), session: 'other' }] }), line(6_000, { pid: 52, wakes: [load(5_000, 'checked')] })];
    expect(loadAfter(lines, S, 'events', 0)).toEqual({ ...load(2_000, 'fast', 'events', 'window'), pid: 41 });
    expect(loadAfter(lines, S, 'history', 0)).toEqual({ ...load(5_000, 'checked'), pid: 52 });
    expect(loadAfter(lines, S, 'events', 2_001)).toBeNull();
    expect(loadAfter([line(3_000, { wakes: [{ session: S, role: 'events', at: 2_000, ms: 1, kind: 'rebuild', cause: 'store', bytesRead: 1 }] })], S, 'events', 0)).toBeNull();
  });

  test('the writes the store reported, oldest first; the write a reading rests on is the last of its session and role by a moment', () => {
    const write = (at: number, role: 'history' | 'events', session = S) => ({ session, role, at, encodeMs: 80, writeMs: 40, bytes: 30_000_000 });
    const lines = [line(5_000, { storeWrites: [write(4_000, 'events'), write(4_500, 'history')] }), line(2_000, { storeWrites: [write(1_500, 'history', 'other')] }), line(9_000, { role: 'main', storeWrites: [write(8_000, 'history')] })];
    expect(storeWritesOf(lines).map((w) => [w.session, w.role, w.at, w.pid])).toEqual([['other', 'history', 1_500, 41], [S, 'events', 4_000, 41], [S, 'history', 4_500, 41]]);
    expect(storeWritesOf(lines, 4_100).map((w) => w.at)).toEqual([4_500]);
    expect(storeWriteBefore(lines, S, 'history', 9_000)).toEqual({ ...write(4_500, 'history'), pid: 41 });
    expect(storeWriteBefore(lines, S, 'history', 4_499)).toBeNull();
    expect(storeWriteBefore(lines, S, 'events', 9_000)).toMatchObject({ at: 4_000 });
  });

  test("the store switch's acknowledgement at or after a moment, by the state it names", () => {
    const lines = [line(3_000, { storeSwitches: [{ at: 2_000, enabled: false }] }), line(6_000, { storeSwitches: [{ at: 5_000, enabled: true }] })];
    expect(storeSwitchedAfter(lines, false, 0)).toEqual({ at: 2_000, enabled: false, pid: 41 });
    expect(storeSwitchedAfter(lines, false, 2_001)).toBeNull();
    expect(storeSwitchedAfter(lines, true, 0)).toEqual({ at: 5_000, enabled: true, pid: 41 });
  });

  test("an open's CPU entry at or after a moment", () => {
    const cpu = (at: number, isLoad: boolean, session = S) => ({ session, role: 'events' as const, at, ms: 300, userMs: 200, systemMs: 20, load: isLoad });
    const lines = [line(3_000, { openCpu: [cpu(2_000, true, 'other'), cpu(2_100, true)] }), line(9_000, { openCpu: [cpu(8_000, false)] })];
    expect(openCpuAfter(lines, S, 0)).toEqual({ ...cpu(2_100, true), pid: 41 });
    expect(openCpuAfter(lines, S, 2_101)).toEqual({ ...cpu(8_000, false), pid: 41 });
    expect(openCpuAfter(lines, S, 8_001)).toBeNull();
  });

  test("a counter's moves between two moments, from one host's lines on each side, or unread", () => {
    const counted = (at: number, n: number | null, pid = 41) => line(at, { pid, counters: n === null ? {} : { 'fs.store.tail': { n } } });
    const lines = [counted(1_000, 2), counted(2_000, 2), counted(5_000, 2), counted(6_000, 3)];
    expect(counterBetween(lines, 'fs.store.tail', 2_500, 4_500)).toBe(0); // 2_000's line to 5_000's
    expect(counterBetween(lines, 'fs.store.tail', 2_500, 5_500)).toBe(1);
    expect(counterBetween([counted(1_000, null), counted(5_000, null)], 'fs.store.tail', 2_000, 4_000)).toBe(0); // never counted
    expect(counterBetween(lines, 'fs.store.tail', 500, 4_500)).toBeNull(); // no line before
    expect(counterBetween(lines, 'fs.store.tail', 2_500, 7_000)).toBeNull(); // none after yet
    expect(counterBetween([counted(1_000, 2), counted(5_000, 0, 52)], 'fs.store.tail', 2_000, 4_000)).toBeNull(); // another host after
    expect(counterBetween([counted(1_000, 2), line(5_000)], 'fs.store.tail', 2_000, 4_000)).toBeNull(); // a line without counters
    expect(counterBetween([counted(1_000, 2), line(5_000, { role: 'main', counters: {} }), counted(6_000, 2)], 'fs.store.tail', 2_000, 4_000)).toBe(0);
  });

  test('the store seam and the open CPU hook are armed only where asked, and the request file is the one the engine host serves', () => {
    expect(storeReadingsEnv(undefined)).toEqual({});
    expect(storeReadingsEnv(false)).toEqual({});
    expect(storeReadingsEnv(true)).toEqual({ MAWS_E2E_INDEX_STORE: '1', MAWS_E2E_OPEN_CPU: '1' });
    expect(INDEX_STORE_REQUEST_FILE).toBe(`${INDEX_STORE_REQUEST}-request-engine-host`);
  });
});
