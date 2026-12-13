// U-2 of the transcript index's spec (docs/doperpowers/specs/2026-12-12-transcript-index-design.md): what encoding and
// fingerprinting add to a history follow's first read. The first read-through of a generated 300 MiB transcript (the
// load scene's own generator, test/support/load-transcript.ts, so the density of rows the scene's 300 MiB session has),
// with the index on (the history follow as it is built) and off (`followIndex: false`), alternately on fresh services
// in one job, the file in the page cache. The figure is their ratio, the medians' quotient; the absolute time is the
// scene's own first read-through in `e2e:load-diag` (`followRelease.json`'s `firstReadThrough`). Each read-through is
// the time the engine host's own probe entry gives (`backfills`, the diagnostic's instrument), from the follow's making
// to its transcript read through.
//
// It prints and asserts nothing about time: a timed bound on shared runners is noisy, and a red there would block every
// landing; the spec's author reads the ratio against U-2's bar. macOS only, so the unit:darwin lane runs it
// (scripts/darwin-unit-files.sh, gate-offload §6); MAWS_INDEX_BENCH_MB resizes the file.
import { mkdir } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { holdProbe, readProbe } from '@shared/perf/counters';
import { writeLoadTranscript } from '../../../test/support/load-transcript';
import { StoreFixture } from '../../../test/support/store-fixture';
import { slugOf } from './paths';
import { FsService, type IndexEntry } from './service';
import { DEBOUNCE_MS, SETTLE_MS } from './watcher';

const SESSION = '55555555-5555-4555-8555-555555555555' as SessionId;
const DIR = '/work/index-bench';
const APP = 'app-index-bench' as AppSessionId;
const MB = Number(process.env.MAWS_INDEX_BENCH_MB ?? 300);
const PAIRS = 3; // off then on, three times: each arm's median is of three, and a drift over the job reaches both
const report = (name: string, value: unknown) => console.log(`[index bench] ${name}: ${JSON.stringify(value)} (load ${loadavg()[0]!.toFixed(1)})`);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

interface Reading {
  ms: number; // the probe's backfills entry: from the follow's making to its transcript read through
  events: number; // the newest window's, so both arms are seen to answer the same page
  indexes: IndexEntry[]; // the service's live indexes once read through
}

// The history follow's first read-through, on a fresh service: a first page asked through the quiet follow (the path a
// live session's history takes), asked again until it is complete, then the probe's entry for that read-through.
async function readThrough(fixture: StoreFixture, index: boolean): Promise<Reading> {
  // no summary pass of the store while it reads (the fallback would summarise the transcript beside the read-through)
  const fs = new FsService({ paths: fixture.paths, emit: () => true, log: () => {}, startScanFallbackMs: 60 * 60_000, ...(!index && { followIndex: false as const }) });
  await fs.start();
  await sleep(SETTLE_MS + DEBOUNCE_MS + 50);
  fs.bind([{ sessionId: SESSION, appSessionId: APP }]);
  const release = holdProbe();
  try {
    let page = await fs.eventsSnapshot(APP, null, {}, true);
    while (!page.complete) page = await fs.eventsSnapshot(APP, null, {}, true); // each waits on the read-through, up to SNAPSHOT_WAIT_MS
    const indexes = fs.indexEntries();
    for (let tries = 0; ; tries += 1) {
      const backfills = (readProbe()?.fields.backfills ?? []) as { session: string; quiet: boolean; ms: number }[];
      const own = backfills.find((b) => b.session === APP && b.quiet);
      if (own !== undefined) return { ms: own.ms, events: page.events.length, indexes };
      if (tries === 50) throw new Error('index bench: the read-through left no probe entry');
      await sleep(10);
    }
  } finally {
    fs.stop();
    release();
  }
}

describe.skipIf(process.platform !== 'darwin')("the index's cost to a history follow's first read (U-2)", () => {
  it(`${MB} MiB of the scene's generator: read through with the index on and off, the ratio printed`, { timeout: 10 * 60_000 }, async () => {
    const fixture = await StoreFixture.create();
    try {
      const path = join(fixture.paths.projects, slugOf(DIR), `${SESSION}.jsonl`);
      await mkdir(dirname(path), { recursive: true });
      const written = writeLoadTranscript(path, { sessionId: SESSION, cwd: DIR, bytes: MB * 1_048_576 });
      const off: Reading[] = [];
      const on: Reading[] = [];
      await readThrough(fixture, false); // a first read, unrecorded: the file into the page cache, the code paths warm
      for (let pair = 0; pair < PAIRS; pair += 1) {
        off.push(await readThrough(fixture, false));
        on.push(await readThrough(fixture, true));
      }
      const offMs = median(off.map((r) => r.ms));
      const onMs = median(on.map((r) => r.ms));
      report('transcript', { MiB: Math.round(written.bytes / 1_048_576), records: written.records, turns: written.turns });
      report('off ms', off.map((r) => r.ms));
      report('on ms', on.map((r) => r.ms));
      report('index', { rows: on[0]!.indexes[0]?.rows, occurrences: on[0]!.indexes[0]?.occurrences, bytes: on[0]!.indexes[0]?.bytes });
      report('ratio on/off (medians)', Math.round((onMs / offMs) * 1_000) / 1_000);
      // what each arm was: the index built in one and not the other, the same page answered by both
      for (const r of off) expect(r.indexes).toEqual([]);
      for (const r of on) expect(r.indexes).toEqual([expect.objectContaining({ session: APP, role: 'history', state: 'following', lost: 0 })]);
      expect(new Set([...off, ...on].map((r) => r.events)).size).toBe(1);
    } finally {
      await fixture.dispose();
    }
  });
});
