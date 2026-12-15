// U-2 of the transcript index's spec (docs/doperpowers/specs/2026-12-12-transcript-index-design.md): what building the
// index costs a history follow's first read, judged on the shape M2 gives it. The first read-through of a generated
// 300 MiB transcript (the load scene's own generator, test/support/load-transcript.ts, so the density of rows the
// scene's 300 MiB session has), in three arms, in turn in one job, the file in the page cache:
//
//   off          the history follow before the index: a QuietFollow with no index, holding the log (Follow's and the
//                follower's), and no row fingerprinted (the CRC is stubbed out for this arm alone, below)
//   fingerprint  the same with each row fingerprinted (B-8), as every follow is at M1: the fingerprint's share
//   on           what ships: a history follow built as the service builds one (a QuietFollow with an index and the
//                service's PageCache at PAGE_CACHE_BYTES), which keeps no log once its first read ends; its newest
//                window enters the cache at that end (§5), timed apart (`primeMs`)
//   on-32, on-256  the same with the matching dial turned down (IX-20): strings below a record's own fields shorter than
//                32 or 256 characters kept in the form rather than looked for in the line; each prints its literal share
//
// Then one more `on` read under V8's CPU profiler, its functions by self time printed (where the encoding's cost is).
//
// Nothing in production changes for any arm. The figures are ratios of medians: on/off covers encoding and
// fingerprinting together; on/fingerprint is encoding alone (the on arm fingerprints too, so the fingerprint arm is its
// like-for-like baseline); fingerprint/off is the fingerprint's own part (U-2's fallback weighs it). Each arm's minimum
// is printed beside its median, the least contended reading on a shared runner. The absolute time is the scene's own
// first read-through in `e2e:load-diag` (`followRelease.json`'s `firstReadThrough`). Each read-through is timed from the
// follower's making to its transcript read through, after a full collection so neither arm starts on the other's
// garbage; each arm's memory after another collection, with the read's result still held, says what it retains: the
// heap and the ArrayBuffer backing stores together (`heapUsed + arrayBuffers`), since the index keeps its columns and
// arenas in typed arrays, whose bytes `heapUsed` leaves out. The on arm's retained figure is what B-16's report is
// checked against (sizes only).
//
// Each arm also times a newest-window read (`snapshot({})`, a first page as a switch to the session asks for it) once
// its read-through is done (`answerMs`): the log arms answer it from the log, the on arms from the index, after the
// newest window entered the cache, so it times placement (the window and the cron history before it) and no row read.
// `primeMs` is the on arms' first such answer, which reads the window's rows.
//
// The on arms' retained figure is read twice: with the cache's entries held (what the follow retains as it ships) and
// after they are let go, which is what B-16's report is checked against (the report counts the index, not the cache).
//
// M5, the event follow's arm (a second test, below): what the index, with §5's pin and its `jsonFloor` walk, costs the
// first read of a follow that sends events. The same transcript read through by the event-delivering follow as the
// service builds one (not quiet: the index, the service's PageCache and a PinBudget at PIN_BUDGET_BYTES), and by test
// support's indexless reference (`oracleFollow`, not quiet), which is master's event follow: its log, and no row
// fingerprinted, as the `off` arm. Three rounds of the two in turn, after an unrecorded warming read; each timed from the
// follow's making to its first `following`, its first window sent (B-13). U-2's bar for it, read by the spec's author: the
// on/off ratio of medians at most 1.25. Then one read of each arm under V8's CPU profiler, its functions by self time.
//
// It prints and asserts nothing about time: a timed bound on shared runners is noisy, and a red there would block every
// landing; the spec's author reads the ratio against U-2's bar. macOS only, so the unit:darwin lane runs it
// (scripts/darwin-unit-files.sh, gate-offload §6); MAWS_INDEX_BENCH_MB resizes the file.
import { mkdtemp, rm } from 'node:fs/promises';
import { loadavg, tmpdir } from 'node:os';
import { Session } from 'node:inspector/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { writeLoadTranscript } from '../../../test/support/load-transcript';
import { oracleFollow } from '../../../test/support/oracle-follow';
import type { ChainFollower } from './chain-follower';
import { Follow, FsFileReader, messageOf, QuietFollow } from './follow';
import { PinBudget } from './follow-index';
import { PageCache } from './page-cache';
import { PAGE_CACHE_BYTES, PIN_BUDGET_BYTES } from './service';
import type { IndexReport } from './transcript-index';

// The rows' CRC (chain-follower.ts `lineFingerprint`, over node:zlib's crc32), stubbed to a constant while `fingerprints`
// is off: the off arm's follower then records no fingerprint's work, which no follow needed before the index
const fingerprints = vi.hoisted(() => ({ on: true }));
vi.mock('node:zlib', async (importOriginal) => {
  const zlib = await importOriginal<typeof import('node:zlib')>();
  return { ...zlib, crc32: (data: Parameters<typeof zlib.crc32>[0], value?: number) => (fingerprints.on ? zlib.crc32(data, value) : 0) };
});

const SESSION = '55555555-5555-4555-8555-555555555555' as SessionId;
const APP = 'app-index-bench' as AppSessionId;
const MB_SET = process.env.MAWS_INDEX_BENCH_MB;
const MB = MB_SET === undefined ? 300 : /^[1-9][0-9]*$/.test(MB_SET) ? Number(MB_SET) : Number.NaN; // a whole number of MiB, or refused in the test
const ROUNDS = 5; // the three arms in turn, five times: each arm's median is of five, and a drift over the job reaches all
const MIB = 1_048_576;
const report = (name: string, value: unknown) => console.log(`[index bench] ${name}: ${JSON.stringify(value)} (load ${loadavg()[0]!.toFixed(1)})`);

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};
const mib = (bytes: number) => Math.round((bytes / MIB) * 10) / 10;
// What the process holds that a read can retain: the JS heap and the ArrayBuffers' backing stores (typed arrays, Buffers)
const held = (): number => {
  const usage = process.memoryUsage();
  return usage.heapUsed + usage.arrayBuffers;
};

interface Reading {
  ms: number; // from the follower's making to its transcript read through
  events: number; // delivered: the off arm's log, the on arm's occurrences, so both arms are seen to read the same
  retainedMiB: number; // heap and ArrayBuffers after a collection with the read's result held, less the same before the read
  indexOnlyMiB: number | null; // the on arms': the same after the cache's entries are let go (B-16's figure)
  cache: { entries: number; chargeMiB: number; primeMs?: number } | null; // the on arms': what the cache held once the newest window entered, and how long that took
  answerMs: number; // a newest-window read once the read-through is done: from the log, or from the index with the window in the cache
  index: IndexReport | null;
  fingerprint: number | undefined; // one row's, so the CRC stub is seen to reach the follower (0 in the off arm alone)
}

type Arm = 'off' | 'fingerprint' | 'on' | 'on-32' | 'on-256';
const ARMS: readonly Arm[] = ['off', 'fingerprint', 'on', 'on-32', 'on-256'];
const INDEXED: readonly Arm[] = ['on', 'on-32', 'on-256'];
const DIAL: Partial<Record<Arm, number>> = { 'on-32': 32, 'on-256': 256 }; // TranscriptIndexOptions.deepStringMin

async function readThrough(path: string, arm: Arm, gc: () => void): Promise<Reading> {
  fingerprints.on = arm !== 'off';
  gc();
  const base = held();
  const reader = new FsFileReader(() => path);
  if (!INDEXED.includes(arm)) {
    const started = performance.now();
    const follow = oracleFollow({ appSessionId: APP, sessionId: SESSION, agent: null, reader, emit: () => true, quiet: true }); // B-14's oracle, test support's
    await follow.started;
    const ms = Math.round(performance.now() - started);
    const answerMs = await timed(() => follow.snapshot({}));
    gc();
    const retainedMiB = mib(held() - base);
    const events = follow.log.length;
    const fingerprint = firstRow((follow as unknown as { follower: ChainFollower }).follower, follow.log);
    follow.stop();
    return { ms, events, retainedMiB, indexOnlyMiB: null, cache: null, answerMs, index: null, fingerprint };
  }
  const cache = new PageCache(PAGE_CACHE_BYTES);
  const started = performance.now();
  // as the service builds a history follow (service.ts newFollow): quiet, indexed, the cache beside it
  const follow = new QuietFollow({ appSessionId: APP, sessionId: SESSION, agent: null, reader, emit: () => true, index: DIAL[arm] === undefined ? true : { deepStringMin: DIAL[arm] }, cache });
  await follow.started;
  const ms = Math.round(performance.now() - started);
  // the newest window entering the cache at the first read's end (§5), after the read and outside its time: waited for,
  // so the retained figure with the cache held is what a follow holds once that is done
  const primed = performance.now();
  await (follow as unknown as { indexed: { priming: Promise<unknown> | null } }).indexed.priming;
  const primeMs = Math.round(performance.now() - primed);
  const answerMs = await timed(() => follow.snapshot({}));
  const follower = (follow as unknown as { follower: ChainFollower }).follower;
  expect(follow.log).toEqual([]); // no log kept
  expect(follower.materialized()).toEqual([]);
  gc();
  const retainedMiB = mib(held() - base);
  const cacheHeld = { entries: cache.size, chargeMiB: mib(cache.bytes) };
  cache.dropFollow((follow as unknown as { indexed: { cacheId: number } }).indexed.cacheId);
  gc();
  const indexOnlyMiB = mib(held() - base);
  const table = follow.transcriptIndex!;
  const indexReport = follow.indexReport()!;
  let fingerprint: number | undefined;
  for (let p = 0; p < table.occurrences && fingerprint === undefined; p++) {
    const uuid = table.sourceOf(p);
    if (uuid !== null) fingerprint = follower.rowOf(uuid)?.fingerprint;
  }
  follow.stop();
  return { ms, events: indexReport.occurrences, retainedMiB, indexOnlyMiB, cache: { ...cacheHeld, primeMs }, answerMs, index: indexReport, fingerprint };
}

// How long `run` takes, in milliseconds, and that it answered a page with events
async function timed(run: () => Promise<{ events: readonly unknown[] }>): Promise<number> {
  const started = performance.now();
  const page = await run();
  const ms = Math.round((performance.now() - started) * 10) / 10;
  expect(page.events.length).toBeGreaterThan(0);
  return ms;
}

// The fingerprint of the row of the log's first event that has one
function firstRow(follower: ChainFollower, log: readonly SessionEvent[]): number | undefined {
  for (const event of log) {
    const uuid = messageOf(event);
    const row = uuid === null ? undefined : follower.rowOf(uuid);
    if (row !== undefined) return row.fingerprint;
  }
  return undefined;
}

// `run` under V8's sampling profiler: the 25 functions with the most self samples, each with its file's name and line
async function profiled(run: () => Promise<unknown>): Promise<string[]> {
  const session = new Session();
  session.connect();
  try {
    await session.post('Profiler.enable');
    await session.post('Profiler.setSamplingInterval', { interval: 500 });
    await session.post('Profiler.start');
    await run();
    const { profile } = await session.post('Profiler.stop');
    const self = new Map<string, number>();
    let total = 0;
    for (const node of profile.nodes) {
      const hits = node.hitCount ?? 0;
      total += hits;
      const { functionName, url, lineNumber } = node.callFrame;
      const name = `${functionName || '(anonymous)'} ${url.split('/').pop() ?? ''}:${lineNumber + 1}`;
      self.set(name, (self.get(name) ?? 0) + hits);
    }
    return [...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([name, hits]) => `${(Math.round((hits / Math.max(1, total)) * 1_000) / 10).toFixed(1)}% ${name}`);
  } finally {
    session.disconnect();
  }
}

const EVENT_ROUNDS = 3;

interface EventReading {
  ms: number; // from the follow's making to its first `following`, its first window sent
  sent: number; // the events its first window's batches carried, so both arms are seen to send the same
  pinPeakMiB: number | null; // the on arm's: the most its pin held (IX-30)
  refused: boolean | null; // the on arm's: whether its first read was refused a pin
}

// One first read-through by an event-delivering follow: `on`, as the service builds one; `off`, test support's indexless
// reference (master's event follow), no row fingerprinted
async function eventReadThrough(path: string, arm: 'on' | 'off', gc: () => void): Promise<EventReading> {
  fingerprints.on = arm === 'on';
  gc();
  let sent = 0;
  let following = false;
  const emit = ((name: string, payload: { state?: string; events?: unknown[] }) => {
    if (name === 'session.eventBatch' && !following) sent += payload.events?.length ?? 0;
    if (name === 'fs.followState' && payload.state === 'following') following = true;
    return true;
  }) as never;
  const reader = new FsFileReader(() => path);
  // the service's budget, counting its refusals (the probe is off here, so `fs.index.pin.refused` would not)
  const pins = new (class extends PinBudget {
    refused = false;
    override take(bytes: number): boolean {
      const taken = super.take(bytes);
      this.refused ||= !taken;
      return taken;
    }
  })(PIN_BUDGET_BYTES);
  const started = performance.now();
  const follow =
    arm === 'on'
      ? new Follow({ appSessionId: APP, sessionId: SESSION, agent: null, reader, emit, index: true, cache: new PageCache(PAGE_CACHE_BYTES), pins })
      : oracleFollow({ appSessionId: APP, sessionId: SESSION, agent: null, reader, emit });
  await follow.started;
  const ms = Math.round(performance.now() - started);
  expect(following).toBe(true);
  if (arm === 'on') expect(follow.log).toEqual([]); // no log kept
  const refused = arm === 'on' ? pins.refused : null;
  follow.stop();
  return { ms, sent, pinPeakMiB: arm === 'on' ? mib(pins.peak) : null, refused };
}

describe.skipIf(process.platform !== 'darwin')("the index's cost to a history follow's first read, on M2's shape (U-2)", () => {
  it(`${MB_SET ?? MB} MiB of the scene's generator: read through with the log, with fingerprints, and with the index alone, the ratio printed`, { timeout: 15 * 60_000 }, async () => {
    if (!Number.isFinite(MB)) throw new Error(`MAWS_INDEX_BENCH_MB must be a whole number of MiB above 0, not ${JSON.stringify(MB_SET)}`);
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const dir = await mkdtemp(join(tmpdir(), 'maws-index-bench-'));
    try {
      const path = join(dir, `${SESSION}.jsonl`);
      const written = writeLoadTranscript(path, { sessionId: SESSION, cwd: '/work/index-bench', bytes: MB * MIB });
      const readings: Record<Arm, Reading[]> = { off: [], fingerprint: [], on: [], 'on-32': [], 'on-256': [] };
      await readThrough(path, 'off', gc); // a first read, unrecorded: the file into the page cache, the code paths warm
      for (let round = 0; round < ROUNDS; round += 1) for (const arm of ARMS) readings[arm].push(await readThrough(path, arm, gc));
      const ms = (arm: Arm) => median(readings[arm].map((r) => r.ms));
      const ratio = (arm: Arm, to: Arm = 'off') => Math.round((ms(arm) / ms(to)) * 1_000) / 1_000;
      const least = (arm: Arm) => Math.min(...readings[arm].map((r) => r.ms));
      report('transcript', { MiB: Math.round(written.bytes / MIB), records: written.records, turns: written.turns });
      report('off (log, no index, no fingerprint) ms', readings.off.map((r) => r.ms));
      report('fingerprint (log, fingerprints, no index) ms', readings.fingerprint.map((r) => r.ms));
      report('on (index, no log) ms', readings.on.map((r) => r.ms));
      report('ms per arm, minimum and median', Object.fromEntries(ARMS.map((arm) => [arm, { min: least(arm), median: ms(arm) }])));
      report('newest-window read once read through, ms: log arms from the log, on arms from the index with the window cached; minimum and median', Object.fromEntries(ARMS.map((arm) => [arm, { min: Math.min(...readings[arm].map((r) => r.answerMs)), median: median(readings[arm].map((r) => r.answerMs)) }])));
      report('on arms: the first newest-window answer (its rows read into the cache), ms', Object.fromEntries(INDEXED.map((arm) => [arm, readings[arm].map((r) => r.cache!.primeMs)])));
      report('retained after the read (heapUsed + arrayBuffers), MiB', Object.fromEntries(ARMS.map((arm) => [arm, readings[arm].map((r) => r.retainedMiB)])));
      report('on arms: retained with the cache let go, MiB; the cache once the newest window entered', Object.fromEntries(INDEXED.map((arm) => [arm, { indexOnly: readings[arm].map((r) => r.indexOnlyMiB), cache: readings[arm][0]!.cache }])));
      const indexReport = readings.on[0]!.index!;
      const reportMiB = mib(Object.values(indexReport.bytes).reduce((sum, bytes) => sum + bytes, 0));
      const retainedOn = median(readings.on.map((r) => r.indexOnlyMiB!));
      report('index', indexReport);
      report("B-16: the index's report against the on arm's retained memory, MiB", { report: reportMiB, retained: retainedOn, ratio: Math.round((reportMiB / retainedOn) * 1_000) / 1_000 });
      report('ratio fingerprint/off (medians)', ratio('fingerprint'));
      for (const arm of INDEXED) {
        const own = readings[arm][0]!.index!;
        const total = Object.values(own.bytes).reduce((sum, bytes) => sum + bytes, 0);
        report(`${arm}: on/off and on/fingerprint, medians and minimums; literal share; index MiB`, {
          medians: { off: ratio(arm), fingerprint: ratio(arm, 'fingerprint') },
          minimums: { off: Math.round((least(arm) / least('off')) * 1_000) / 1_000, fingerprint: Math.round((least(arm) / least('fingerprint')) * 1_000) / 1_000 },
          literalShare: Math.round((own.bytes.literal / total) * 1_000) / 1_000,
          indexMiB: mib(total),
        });
      }
      report('top functions by self time in one on read (share of samples)', await profiled(() => readThrough(path, 'on', gc)));
      // what each arm was: the same events read by all, an index built in one alone
      expect(new Set(ARMS.flatMap((arm) => readings[arm].map((r) => r.events))).size).toBe(1);
      for (const arm of INDEXED) for (const r of readings[arm]) expect(r.index).toMatchObject({ lost: 0 });
      // the CRC stub reaches the follower: the off arm's rows carry 0, the others' a real fingerprint
      for (const r of readings.off) expect(r.fingerprint).toBe(0);
      for (const r of ARMS.filter((arm) => arm !== 'off').flatMap((arm) => readings[arm])) {
        expect(r.fingerprint).toEqual(expect.any(Number));
        expect(r.fingerprint).not.toBe(0);
      }
    } finally {
      fingerprints.on = true;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it(`${MB_SET ?? MB} MiB of the scene's generator: an event-delivering follow's first read with the index and its pin, against master's, the ratio printed (M5)`, { timeout: 15 * 60_000 }, async () => {
    if (!Number.isFinite(MB)) throw new Error(`MAWS_INDEX_BENCH_MB must be a whole number of MiB above 0, not ${JSON.stringify(MB_SET)}`);
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const dir = await mkdtemp(join(tmpdir(), 'maws-index-bench-events-'));
    try {
      const path = join(dir, `${SESSION}.jsonl`);
      writeLoadTranscript(path, { sessionId: SESSION, cwd: '/work/index-bench', bytes: MB * MIB });
      await eventReadThrough(path, 'off', gc); // unrecorded: the file into the page cache, the code paths warm
      const readings: Record<'on' | 'off', EventReading[]> = { on: [], off: [] };
      for (let round = 0; round < EVENT_ROUNDS; round += 1) for (const arm of ['off', 'on'] as const) readings[arm].push(await eventReadThrough(path, arm, gc));
      const times = (arm: 'on' | 'off') => readings[arm].map((r) => r.ms);
      const ratio = (a: number, b: number) => Math.round((a / b) * 1_000) / 1_000;
      report('event follow: off (master, log, no index) ms', times('off'));
      report('event follow: on (index, pin, cache) ms', times('on'));
      report('event follow: on/off, medians and minimums; pin peak MiB; refused', {
        medians: ratio(median(times('on')), median(times('off'))),
        minimums: ratio(Math.min(...times('on')), Math.min(...times('off'))),
        pinPeakMiB: readings.on.map((r) => r.pinPeakMiB),
        refused: readings.on.map((r) => r.refused),
      });
      // where each arm's first read spends its time, as the history arm's profile (the off arm's beside it, to read the on
      // arm's against)
      report('event follow: top functions by self time in one on read (share of samples)', await profiled(() => eventReadThrough(path, 'on', gc)));
      report('event follow: top functions by self time in one off read (share of samples)', await profiled(() => eventReadThrough(path, 'off', gc)));
      // what each arm was: the same first window sent by both, of the same events
      expect(new Set([...readings.on, ...readings.off].map((r) => r.sent)).size).toBe(1);
      expect(readings.on[0]!.sent).toBeGreaterThan(0);
    } finally {
      fingerprints.on = true;
      await rm(dir, { recursive: true, force: true });
    }
  });
});
