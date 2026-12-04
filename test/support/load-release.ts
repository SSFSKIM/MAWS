// The follow-release diagnostic's arithmetic (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M12's Mac
// diagnostic; e2e/support/load-diag.ts `followRelease`): the engine host's probe entries for its history reads, its
// releases and its follows' read-throughs (src/engine-host/fs/service.ts), the switch back to a released session
// summarised, the engine host's physical footprint around a release, and the follow classes' rows of the heap owners.
// Only names, session tags of the test launch, times and sizes: nothing a transcript holds (DL-12).
import type { HeapOwner } from '../../scripts/heap-owners.mjs';
import type { Sample } from './load';

export interface ReadEntry {
  read: 'historySeam' | 'eventsSnapshot';
  page: 'first' | 'older'; // the page it was read for: a first page (a switch's) or one before a cursor (a scroll's)
  session: string;
  at: number; // ms since epoch, when the read began
  ms: number;
  outcome: string; // historySeam: cursor, none or reading; eventsSnapshot: complete or reading
}
export interface ReleaseEntry {
  session: string;
  quiet: boolean;
  at: number;
}
export interface BackfillEntry {
  session: string;
  quiet: boolean;
  at: number; // when the follow began reading
  ms: number; // until it had read the transcript through
}
/** The fields of a probe line this diagnostic reads (the engine host's line adds them; other roles' lines are skipped). */
export interface ReleaseLine {
  role: string;
  at: number;
  reads?: ReadEntry[];
  releases?: ReleaseEntry[];
  backfills?: BackfillEntry[];
}

const hostEntries = <K extends 'reads' | 'releases' | 'backfills'>(lines: readonly ReleaseLine[], field: K): NonNullable<ReleaseLine[K]>[number][] =>
  lines.filter((l) => l.role === 'engine-host').flatMap((l) => (l[field] ?? []) as NonNullable<ReleaseLine[K]>[number][]).sort((a, b) => a.at - b.at);

/** When the engine host let `session`'s quiet follow go, at or after `since`; null when it has not. */
export function releasedAfter(lines: readonly ReleaseLine[], session: string, since: number): number | null {
  return hostEntries(lines, 'releases').find((r) => r.session === session && r.quiet && r.at >= since)?.at ?? null;
}

/** The first read-through of `session`'s quiet follow that began at or after `since`; null when none has finished. */
export function readThroughAfter(lines: readonly ReleaseLine[], session: string, since: number): BackfillEntry | null {
  return hostEntries(lines, 'backfills').find((b) => b.session === session && b.quiet && b.at >= since) ?? null;
}

/**
 * The reads of `session` in a switch from `from` (its click) to `to` (its live moment), oldest first: `serving`, its
 * first-page reads that began after the click and ended by the live moment (`slackMs` for the rounding of two processes'
 * clocks), which are what the switch waited on; `other`, the session's other reads in the span (an older page a scroll
 * asked for, a read still running at live), reported apart and never counted as the switch's.
 */
export function servingReads(lines: readonly ReleaseLine[], session: string, from: number, to: number, slackMs = 50): { serving: ReadEntry[]; other: ReadEntry[] } {
  const inSpan = hostEntries(lines, 'reads').filter((r) => r.session === session && r.at >= from && r.at <= to);
  const serves = (r: ReadEntry) => r.page === 'first' && r.at + r.ms <= to + slackMs;
  return { serving: inSpan.filter(serves), other: inSpan.filter((r) => !serves(r)) };
}

const median = (values: readonly number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/**
 * The switches back to a released session: the median from the tab's click to the transcript store's `phase: 'live'`,
 * and beside it each read that served them, by name (`servedBy`, in the order first seen), with its count and median
 * milliseconds; and how long the quiet follow took to read the transcript through again (null where none finished).
 */
export function switchBackSummary(switches: readonly { clickToLiveMs: number; reads: readonly ReadEntry[]; readThroughMs: number | null }[]) {
  const reads: Record<string, { count: number; medianMs: number | null; each: number[] }> = {};
  for (const s of switches) {
    for (const r of s.reads) {
      const entry = (reads[r.read] ??= { count: 0, medianMs: null, each: [] });
      entry.count += 1;
      entry.each.push(r.ms);
    }
  }
  for (const entry of Object.values(reads)) entry.medianMs = median(entry.each);
  const through = switches.map((s) => s.readThroughMs);
  return {
    switches: switches.length,
    clickToLiveMs: { median: median(switches.map((s) => s.clickToLiveMs)), each: switches.map((s) => s.clickToLiveMs) },
    servedBy: Object.keys(reads),
    reads,
    readThroughMs: { median: median(through.filter((v): v is number => v !== null)), each: through },
  };
}

const mib = (kib: number) => Math.round((kib / 1_024) * 10) / 10;

/**
 * `role`'s physical footprint around a release at `releaseAt`, from the sampler's readings: the last before it (within
 * `beforeWithinMs` of it, so a stale reading is never taken for "just before"), the first at least `afterMs` after it,
 * their change, and every reading from `spanMs` before the release to the one after. A side with no reading is null,
 * never zero.
 */
export function footprintAround(samples: readonly Sample[], role: string, releaseAt: number, afterMs: number, { spanMs = 60_000, beforeWithinMs = Infinity }: { spanMs?: number; beforeWithinMs?: number } = {}) {
  const readings = samples.flatMap((s) => {
    const own = s.procs.filter((p) => p.role === role && p.footprintKiB !== null);
    return own.length === 0 ? [] : [{ at: s.at, kib: own.reduce((sum, p) => sum + p.footprintKiB!, 0) }];
  });
  const before = readings.filter((r) => r.at <= releaseAt && r.at >= releaseAt - beforeWithinMs).at(-1) ?? null;
  const after = readings.find((r) => r.at >= releaseAt + afterMs) ?? null;
  const end = after?.at ?? releaseAt + afterMs;
  const point = (r: { at: number; kib: number } | null) => (r === null ? null : { at: r.at, footprintMiB: mib(r.kib) });
  return {
    before: point(before),
    after: point(after),
    changeMiB: before === null || after === null ? null : mib(after.kib - before.kib),
    series: readings.filter((r) => r.at >= releaseAt - spanMs && r.at <= end).map((r) => ({ sFromRelease: Math.round((r.at - releaseAt) / 1_000), footprintMiB: mib(r.kib) })),
  };
}

export const FOLLOW_CLASSES = ['QuietFollow', 'Follow'] as const;

/**
 * The follow classes' rows of a heap's owners: a quiet follow (`QuietFollow`, released two minutes unshown) apart from one
 * that sends events (`Follow`). A class not among the listed owners is said so, under the smallest listed size.
 */
export function followRows(owners: readonly HeapOwner[]) {
  const floor = owners.length === 0 ? null : mib(Math.min(...owners.map((o) => o.retainedKiB)));
  return FOLLOW_CLASSES.map((name) => {
    const owner = owners.find((o) => o.name === name);
    return owner === undefined ? { name, listed: false, objects: null, retainedMiB: null, belowMiB: floor } : { name, listed: true, objects: owner.count, retainedMiB: mib(owner.retainedKiB) };
  });
}

/**
 * The launch environment for a release grace: the test switch (read under MAWS_E2E=1, src/engine-host/fs/service.ts
 * followReleaseMsOf) only in the launch the follow-release step runs in; any other launch sets nothing and keeps the
 * product's two minutes, so its readings compare with runs before the switch existed.
 */
export function followReleaseEnv(graceMs: number | undefined): Record<string, string> {
  return graceMs === undefined ? {} : { MAWS_E2E_FOLLOW_RELEASE_MS: String(graceMs) };
}
