// The follow-release diagnostic's arithmetic (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M12's Mac
// diagnostic; e2e/support/load-diag.ts `followRelease`): the engine host's probe entries for its history reads, its
// releases and its follows' read-throughs (src/engine-host/fs/service.ts), the switch back to a released session
// summarised, the engine host's physical footprint around a release, and the follow classes' rows of the heap owners.
// The transcript index (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, §10): each live index's report on
// the engine host's line (`indexes`), and the report of the index a release let go (`releases[].kept`).
// Only names, session tags of the test launch, times and sizes: nothing a transcript holds (DL-12).
import { renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HeapOwner } from '../../scripts/heap-owners.mjs';
import type { Sample } from './load';

export interface ReadEntry {
  read: 'historySeam' | 'eventsSnapshot';
  page: 'first' | 'older'; // the page it was read for: a first page (a switch's) or one before a cursor (a scroll's)
  session: string;
  at: number; // ms since epoch, when the read began
  ms: number;
  outcome: string; // historySeam: cursor, none or reading; eventsSnapshot: complete or reading
  // the transcript index (§10; absent on a host that predates it): the bytes read from the file to answer, what answered
  // it, and whether it waited for a wake
  bytesRead?: number;
  from?: 'log' | 'index' | 'cache';
  waited?: boolean;
  // under the shadow switch (Design §9): whether its index answer was compared and matched the log's, differed, or was
  // not compared (absent outside the shadow)
  shadow?: 'match' | 'mismatch' | 'skip';
}
/** An index's bytes by the memory model's five terms (the transcript index's spec, §8; B-16). */
export interface IndexBytes {
  rows: number;
  occurrences: number;
  literal: number;
  dictionaries: number;
  resolver: number;
}
/** An index's report (src/engine-host/fs/transcript-index.ts `IndexReport`, as the probe writes it). */
export interface IndexReportEntry {
  rows: number;
  occurrences: number;
  lost: number;
  bytes: IndexBytes;
}
/** One live index on the engine host's `indexes` line field (src/engine-host/fs/service.ts `IndexEntry`). */
export interface IndexEntry extends IndexReportEntry {
  session: string;
  role: 'history' | 'events' | 'agent' | 'tail';
  state: string;
}
export interface ReleaseEntry {
  session: string;
  quiet: boolean;
  at: number;
  // the transcript index (§10, from M2): `unshown`, the release after the grace (the follow put to sleep, or stopped);
  // `left-interest`, a dormant follow stopped because its session left interest, which is no switch's release. Absent
  // on a host that predates it, where every release is the grace's
  cause?: 'unshown' | 'left-interest';
  // the report of the index the release let go, taken before the stop; `dormant`, whether the index stayed (from M2 on).
  // Null for a follow that held none; absent on a host that predates it
  kept?: (IndexReportEntry & { dormant: boolean }) | null;
}
export interface BackfillEntry {
  session: string;
  quiet: boolean;
  at: number; // when the follow began reading
  ms: number; // until it had read the transcript through
  bytesRead?: number; // the bytes that read took (the transcript index's spec, §10; absent on a host that predates it)
}
/**
 * A load's own figures (the stored index's spec, §8; src/engine-host/fs/fold-checkpoint.ts `LoadReport`, listed by
 * stored-index.ts `usable`): its cause, what its first usable result was (`window`, a sent window's commit; `answer`, a
 * quiet follow's first complete answer; `prime`, its first prime when no page was asked), and the check's, the suffix's
 * and the prefix row reads' parts, each apart.
 */
export interface LoadFigures {
  cause: 'fast' | 'checked';
  usable: 'window' | 'answer' | 'prime';
  checkMs: number;
  checkBytes: number;
  suffixMs: number;
  suffixBytes: number; // the bytes past the checkpoint's end folded forward
  prefixRowBytes: number;
}
/** A dormant follow's wake, a reload outside one, or a read again (the transcript index's spec, §10; IX-18). */
export interface WakeEntry {
  session: string;
  // the follow's role: a history follow's, the session's own event follow's, an agent's (M4; absent on a host that
  // predates it, where every entry is a history follow's)
  role?: 'history' | 'events' | 'agent';
  at: number; // when it began
  ms: number; // until it was through (a load's: until its first usable result)
  // `absent` and `failed` are not ready (readyAfter); `load`, a first read from a stored checkpoint (the stored index's
  // spec, §8), carries its LoadFigures beside these, its `cause` theirs
  kind: 'hit' | 'caught-up' | 'rebuild' | 'absent' | 'failed' | 'load';
  // `store`: a load that drifted or failed its check, read again from nothing (the stored index's SB-18)
  cause: 'replaced' | 'shrunk' | 'changed' | 'interrupted' | 'refold' | 'index-error' | 'store' | LoadFigures['cause'] | null;
  bytesRead: number;
}
/** A load's `wakes` entry. */
export type LoadEntry = WakeEntry & LoadFigures & { kind: 'load' };
/** A checkpoint the store wrote (the stored index's spec, §8; stored-index.ts `checkpoint`). */
export interface StoreWriteEntry {
  session: string;
  role: 'history' | 'events';
  at: number; // when its rename was through
  encodeMs: number; // on the follower's queue
  writeMs: number; // off it
  bytes: number;
}
/** The store's runtime seam acknowledged, once its queued writes settled (stored-index.ts `switch`). */
export interface StoreSwitchEntry {
  at: number;
  enabled: boolean;
}
/**
 * The per-open CPU hook (src/engine-host/fs/service.ts openCpuSeamOf): the engine host's CPU from the request that opened a
 * session's own event follow to its first window's commit, and whether that follow was a load.
 */
export interface OpenCpuEntry {
  session: string;
  role: 'events';
  at: number;
  ms: number;
  userMs: number;
  systemMs: number;
  load: boolean;
}
/** A dormant index the budget let go (the transcript index's spec, §8, §10). */
export interface EvictionEntry {
  session: string;
  at: number;
  bytes: number; // its report's total when it went
}
/** The fields of a probe line this diagnostic reads (the engine host's line adds them; other roles' lines are skipped). */
export interface ReleaseLine {
  role: string;
  pid: number; // the process that wrote the line: a release, a read and a read-through are that host's
  at: number;
  reads?: ReadEntry[];
  releases?: ReleaseEntry[];
  backfills?: BackfillEntry[];
  wakes?: WakeEntry[];
  evictions?: EvictionEntry[];
  indexes?: IndexEntry[]; // every live index, on every line of a host that carries it (an empty list when none is alive)
  pinned?: number; // IX-30: the bytes the first windows' pins held at the line (absent on a host that predates it)
  storeWrites?: StoreWriteEntry[]; // the stored index (its spec, §8; absent on a host that predates it)
  storeSwitches?: StoreSwitchEntry[];
  openCpu?: OpenCpuEntry[];
  counters?: Record<string, { n: number }>; // the probe's counters since it was armed
}

// The engine host's entries of one kind, oldest first, each with the pid of the host whose line carried it
const hostEntries = <K extends 'reads' | 'releases' | 'backfills' | 'wakes' | 'evictions' | 'storeWrites' | 'storeSwitches' | 'openCpu'>(lines: readonly ReleaseLine[], field: K): { entry: NonNullable<ReleaseLine[K]>[number]; pid: number }[] =>
  lines
    .filter((l) => l.role === 'engine-host')
    .flatMap((l) => ((l[field] ?? []) as NonNullable<ReleaseLine[K]>[number][]).map((entry) => ({ entry, pid: l.pid })))
    .sort((a, b) => a.entry.at - b.entry.at);

/**
 * When the engine host let `session`'s quiet follow go after the grace, at or after `since`, which host it was, and the
 * report of the index it let go (`kept`, null when it held none or the host wrote none); null when it has not. A dormant
 * follow stopped because its session left interest (`cause: 'left-interest'`) is not that release.
 */
export function releasedAfter(lines: readonly ReleaseLine[], session: string, since: number): { at: number; pid: number; kept: NonNullable<ReleaseEntry['kept']> | null } | null {
  const found = hostEntries(lines, 'releases').find(({ entry: r }) => r.session === session && r.quiet && r.at >= since && r.cause !== 'left-interest');
  return found === undefined ? null : { at: found.entry.at, pid: found.pid, kept: found.entry.kept ?? null };
}

/**
 * The session's read-throughs a reading of the first read needs told apart (the transcript index's spec, U-2): `first`,
 * the earliest in the launch, which `beforeStep` says began before `stepSince` (while the launch was built, many
 * sessions resuming at once, so a contended read); and `step`, the first that began at or after `stepSince`, the read
 * the step itself waited on with nothing else asked of the host. Each null when the lines hold none.
 */
export function readThroughs(lines: readonly ReleaseLine[], session: string, stepSince: number) {
  const first = readThroughAfter(lines, session, -Infinity);
  const step = readThroughAfter(lines, session, stepSince);
  return {
    first: first === null ? null : { at: first.at, ms: first.ms, pid: first.pid, beforeStep: first.at < stepSince },
    step: step === null ? null : { at: step.at, ms: step.ms, pid: step.pid },
  };
}

/**
 * The live indexes at a heap snapshot requested at `at`: the `indexes` field of the engine host's first line at or after
 * `at` (of host `pid`, when given). The probe writes its line and then serves the requests it finds
 * (src/shared/perf/load-probe.ts `tick`), so with no other request holding it that is the line written just before the
 * snapshot was taken. Null when there is no such line or it carries no field (a host that predates it, or a report that
 * failed): a later line is another moment, so none stands in for it.
 */
export function indexReports(lines: readonly ReleaseLine[], at: number, pid: number | null = null): { at: number; pid: number; entries: IndexEntry[] } | null {
  const found = lines
    .filter((l) => l.role === 'engine-host' && l.at >= at && (pid === null || l.pid === pid))
    .reduce<ReleaseLine | null>((first, l) => (first === null || l.at < first.at ? l : first), null);
  return found?.indexes === undefined ? null : { at: found.at, pid: found.pid, entries: found.indexes };
}

/**
 * IX-30: the first windows' pins over a launch, by the engine host's lines: `peak`, the most they held together
 * (`fs.index.pin.peak`, counted by each rise, so its count is the peak since the probe was armed); `refused`, the first
 * reads refused a pin (`fs.index.pin.refused`); and `heldMost`, the most any line found held (`pinned`). Each the most of
 * any host's lines (a host's counters only grow while it is armed). Null when no line carries the field (a host that
 * predates it).
 */
export function pinReading(lines: readonly ReleaseLine[]): { peak: number; refused: number; heldMost: number } | null {
  const host = lines.filter((l) => l.role === 'engine-host' && l.pinned !== undefined);
  if (host.length === 0) return null;
  const most = (read: (l: ReleaseLine) => number) => Math.max(...host.map(read));
  return { peak: most((l) => l.counters?.['fs.index.pin.peak']?.n ?? 0), refused: most((l) => l.counters?.['fs.index.pin.refused']?.n ?? 0), heldMost: most((l) => l.pinned ?? 0) };
}

/** The first read-through of `session`'s quiet follow that began at or after `since`, with its host's pid; null when none has finished. */
export function readThroughAfter(lines: readonly ReleaseLine[], session: string, since: number): (BackfillEntry & { pid: number }) | null {
  const found = hostEntries(lines, 'backfills').find(({ entry: b }) => b.session === session && b.quiet && b.at >= since);
  return found === undefined ? null : { ...found.entry, pid: found.pid };
}

/** A ⌘-click on a session's sidebar row, recorded in the page (load-scene.ts eventFollowStep): its row's address and time. */
export interface RowClick {
  address: string;
  at: number;
}
/** An `fs.followState` the page received, with the time it received it. */
export interface StateSeen {
  appSessionId: string;
  agentId: string | null;
  state: string;
  at: number;
}

/**
 * IX-31 (as amended): one open of a session read from disk, timed in the page, the same on a head and on master (both send
 * the first window before the `following` that says so, K-19). From the click that opened it (the step clicks once, so
 * the one click of its row at or after `since` and before its first `backfilling`) to that `backfilling` and to its
 * first `following`; the session's own follow only (`agentId` null). `restarted`, null when the first attempt went
 * straight from `backfilling` to `following`; else every state from that `backfilling` to the `following` (a first read
 * abandoned and begun again, the panel's scalpel-5#2): its times are what the person waited, but it is not one attempt,
 * so no figure reads it. Null until it is following; throws when its read began with no click of its row before it,
 * which is no open's, or after more than one, which leaves which opened it unknown.
 */
export function openTiming(clicks: readonly RowClick[], states: readonly StateSeen[], address: string, appSessionId: string, since: number): { clickAt: number; clickToBackfillingMs: number; clickToFollowingMs: number; backfillingAt: number; followingAt: number; restarted: string[] | null } | null {
  const own = states.filter((s) => s.appSessionId === appSessionId && s.agentId === null && s.at >= since);
  const first = own.findIndex((s) => s.state === 'backfilling');
  if (first === -1) return null;
  const backfilling = own[first]!;
  const last = own.findIndex((s, i) => i > first && s.state === 'following');
  if (last === -1) return null;
  const following = own[last]!;
  const before = clicks.filter((c) => c.address === address && c.at >= since && c.at <= backfilling.at);
  if (before.length === 0) throw new Error(`IX-31: the read of ${appSessionId} began before its tab was opened`);
  if (before.length > 1) throw new Error(`IX-31: the row of ${appSessionId} was clicked ${before.length} times before its read began, so which click opened it is unknown`);
  const click = before[0]!;
  const restarted = last === first + 1 ? null : own.slice(first, last + 1).map((s) => s.state);
  return { clickAt: click.at, clickToBackfillingMs: backfilling.at - click.at, clickToFollowingMs: following.at - click.at, backfillingAt: backfilling.at, followingAt: following.at, restarted };
}

/**
 * IX-31: the probe's read-through of an open's accepted attempt (openTiming's, `restarted` null): the session's one
 * event-delivering read-through (`quiet: false`) that began from the click (`from`, less `slackMs` for two processes'
 * clocks) to the `following` (`to`), with its host's pid. Null when there is none, or more than one, which is no one
 * attempt's.
 */
export function attemptReadThrough(lines: readonly ReleaseLine[], session: string, from: number, to: number, slackMs = 50): (BackfillEntry & { pid: number }) | null {
  const found = hostEntries(lines, 'backfills').filter(({ entry: b }) => b.session === session && !b.quiet && b.at >= from - slackMs && b.at <= to);
  return found.length === 1 ? { ...found[0]!.entry, pid: found[0]!.pid } : null;
}

/**
 * IX-31: when an open's follow ended after its tab was closed (`since`), so the next open is read with no earlier one's
 * follow alive beside it (the panel's scalpel-5#1): the engine host's release of the session's event follow (`releases`,
 * `quiet: false`), or the page told its own follow `stopped`, whichever came first. Null while neither has.
 */
export function followEnded(lines: readonly ReleaseLine[], states: readonly StateSeen[], session: string, since: number): { how: 'released' | 'stopped'; at: number } | null {
  const released = hostEntries(lines, 'releases').find(({ entry: r }) => r.session === session && !r.quiet && r.at >= since)?.entry.at;
  const stopped = states.find((s) => s.appSessionId === session && s.agentId === null && s.state === 'stopped' && s.at >= since)?.at;
  if (released === undefined && stopped === undefined) return null;
  return stopped === undefined || (released !== undefined && released < stopped) ? { how: 'released', at: released! } : { how: 'stopped', at: stopped };
}

const MIB_BYTES = 1_048_576;

/**
 * IX-31's figures over the opens: each open's time to `following` per MiB of its transcript (the bytes written, the same
 * file on both builds), and the medians of the time, of that rate and of the probe's read-through (`backfills.ms`, a
 * diagnostic: on a head whose first window is read from its rows it ends before that read, so it is no figure). A
 * restarted open (openTiming's `restarted`) is kept among the opens and counted in `restarted`, and left out of the
 * medians, which read one attempt each.
 */
export function eventFollowFigures<O extends { transcriptBytes: number; clickToFollowingMs: number; backfill: { ms: number } | null; restarted?: readonly string[] | null }>(opens: readonly O[]) {
  const each = opens.map((o) => ({ ...o, msPerMiB: Math.round((o.clickToFollowingMs / (o.transcriptBytes / MIB_BYTES)) * 1_000) / 1_000 }));
  const accepted = each.filter((o) => (o.restarted ?? null) === null);
  return {
    opens: each,
    restarted: each.length - accepted.length,
    median: {
      clickToFollowingMs: median(accepted.map((o) => o.clickToFollowingMs)),
      msPerMiB: median(accepted.map((o) => o.msPerMiB)),
      backfillMs: median(accepted.flatMap((o) => (o.backfill === null ? [] : [o.backfill.ms]))),
    },
  };
}

/** How a history follow was ready after a moment (readyAfter). */
export interface Ready {
  // `load`: a fresh follow whose first read started from a stored checkpoint (the stored index's spec), never a rebuild
  how: 'hit' | 'caught-up' | 'rebuild' | 'load';
  // a wake's or reload's cause; for a fresh follow's read-through, `eviction` or `release` (what let the one before go),
  // or null when there was none before it; a load's, `fast` or `checked`
  cause: WakeEntry['cause'] | 'eviction' | 'release';
  at: number;
  ms: number;
  bytesRead: number | null; // null for a read-through on a host that predates the field
  pid: number;
  load?: LoadFigures; // a load's own figures, present only for one
}

const loadFigures = ({ cause, usable, checkMs, checkBytes, suffixMs, suffixBytes, prefixRowBytes }: LoadEntry): LoadFigures => ({ cause, usable, checkMs, checkBytes, suffixMs, suffixBytes, prefixRowBytes });

/**
 * The first moment `session`'s history follow was ready after `since` (the transcript index's spec, §10; K-13): a wake of
 * its dormant index or a reload, as the `wakes` entry names it; a load of a stored checkpoint (the stored index's spec,
 * §8: `how: 'load'`, its cause `fast` or `checked` and its figures, which writes no read-through, so it is never taken for
 * a backfill); or a fresh follow's read-through (`backfills`), a rebuild
 * whose cause is what let the follow before it go: the budget's eviction, or a release that stopped it. Only the history
 * follow's entries: an event or agent follow's rebuild of the same session is not its readiness. A read again
 * after the index threw (IX-18) writes both, and the wake, which names the cause, is the one read. A wake that found no
 * file (`absent`) or whose sync failed (`failed`) read nothing to be ready from, and is passed over. Null when neither has
 * finished.
 */
export function readyAfter(lines: readonly ReleaseLine[], session: string, since: number): Ready | null {
  const wakes = hostEntries(lines, 'wakes').filter((found): found is { entry: WakeEntry & { kind: Ready['how'] }; pid: number } => found.entry.session === session && (found.entry.role ?? 'history') === 'history' && found.entry.at >= since && found.entry.kind !== 'absent' && found.entry.kind !== 'failed');
  const backfills = hostEntries(lines, 'backfills').filter(({ entry: b }) => b.session === session && b.quiet && b.at >= since && !wakes.some(({ entry: w }) => w.cause === 'index-error' && w.at === b.at));
  const wake = wakes[0];
  const backfill = backfills[0];
  if (wake !== undefined && (backfill === undefined || wake.entry.at <= backfill.entry.at)) {
    const { kind, cause, at, ms, bytesRead } = wake.entry;
    return { how: kind, cause, at, ms, bytesRead, pid: wake.pid, ...(kind === 'load' && { load: loadFigures(wake.entry as LoadEntry) }) };
  }
  if (backfill === undefined) return null;
  const { at, ms, bytesRead } = backfill.entry;
  const before = <T extends { at: number }>(entries: { entry: T }[]) => entries.filter(({ entry }) => entry.at <= at).at(-1)?.entry.at ?? -Infinity;
  const evicted = before(hostEntries(lines, 'evictions').filter(({ entry: e }) => e.session === session));
  const released = before(hostEntries(lines, 'releases').filter(({ entry: r }) => r.session === session && r.quiet && r.kept?.dormant !== true));
  const cause = evicted === -Infinity && released === -Infinity ? null : evicted >= released ? 'eviction' : 'release';
  return { how: 'rebuild', cause, at, ms, bytesRead: bytesRead ?? null, pid: backfill.pid };
}

/**
 * Whether `session`'s history follow was awake and through (`following`) on the engine host's latest line written at or
 * after `since` that carries the `indexes` field: a follow that needed no wake or read when its tab was shown, which
 * readyAfter has no entry for. Null when it was not, or no such line exists yet.
 */
export function followingAfter(lines: readonly ReleaseLine[], session: string, since: number): true | null {
  const line = lines.filter((l) => l.role === 'engine-host' && l.at >= since && l.indexes !== undefined).reduce<ReleaseLine | null>((last, l) => (last === null || l.at > last.at ? l : last), null);
  return line?.indexes?.some((e) => e.session === session && e.role === 'history' && e.state === 'following') ? true : null;
}

/**
 * The reads of `session` in a switch from `from` (its click) to `to` (its live moment), oldest first: `serving`, its
 * first-page reads that began after the click and ended by the live moment (`slackMs` for the rounding of two processes'
 * clocks), which are what the switch waited on; `other`, the session's other reads in the span (an older page a scroll
 * asked for, a read still running at live), reported apart and never counted as the switch's.
 */
export function servingReads(lines: readonly ReleaseLine[], session: string, from: number, to: number, slackMs = 50): { serving: ReadEntry[]; other: ReadEntry[] } {
  const inSpan = hostEntries(lines, 'reads').map(({ entry }) => entry).filter((r) => r.session === session && r.at >= from && r.at <= to);
  const serves = (r: ReadEntry) => r.page === 'first' && r.at + r.ms <= to + slackMs;
  return { serving: inSpan.filter(serves), other: inSpan.filter((r) => !serves(r)) };
}

/** `session`'s complete eventsSnapshot reads for `page` that began at or after `since`, oldest first. */
export function completeReadsSince(lines: readonly ReleaseLine[], session: string, since: number, page: ReadEntry['page']): ReadEntry[] {
  return hostEntries(lines, 'reads').map(({ entry }) => entry).filter((r) => r.session === session && r.read === 'eventsSnapshot' && r.page === page && r.outcome === 'complete' && r.at >= since);
}

/**
 * The offsets a list goes through to reach its top by a real scroll: `room` is how far it can scroll, `view` its height.
 * One already at its top goes away first (a view's height, or half of a shorter room, so never its end), since setting
 * the offset it has fires no scroll event. Null when it has no room to go away and back.
 */
export function movesToTop(at: { top: number; room: number; view: number }): number[] | null {
  if (at.room < 2) return null;
  return at.top > 0 ? [0] : [Math.min(at.view, Math.floor(at.room / 2)), 0];
}

/**
 * The session's newest-window reads outside a seam that began before `before`: `eventsSnapshot`'s first pages, which the
 * engine host serves a session with no live process (its tab opened while it was disk-only, as a launch is built). One
 * answered `complete` from the index or the cache is placement over the whole index (the newest window and the cron
 * history before it); one still `reading` was answered before the read-through, as an empty page or the transcript's end.
 */
export function newestWindowReads(lines: readonly ReleaseLine[], session: string, before: number): ReadEntry[] {
  return hostEntries(lines, 'reads').map(({ entry }) => entry).filter((r) => r.session === session && r.read === 'eventsSnapshot' && r.page === 'first' && r.at < before);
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
 * milliseconds; how long the quiet follow took to be ready again (`readThroughMs`, its wake or read-through; null where
 * none finished); and, from the transcript index on (readyAfter), how each was ready and the bytes it read (null where
 * the host wrote none).
 */
export function switchBackSummary(switches: readonly { clickToLiveMs: number; reads: readonly ReadEntry[]; readThroughMs: number | null; how?: Ready['how'] | null; bytesRead?: number | null }[]) {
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
    how: switches.map((s) => s.how ?? null),
    bytesRead: { median: median(switches.flatMap((s) => (s.bytesRead == null ? [] : [s.bytesRead]))), each: switches.map((s) => s.bytesRead ?? null) },
  };
}

/**
 * The switches back, summarised by the kind of cycle each closed (switchBackSummary for each), never pooled: what was
 * done to the engine host between its release and the click (a wait for the footprint, a heap snapshot's forced GC) can
 * change what the switch finds, so each kind is its own figure. An invalid cycle (its `invalid` says why) is left out of
 * its kind's figure and counted in `invalid`, and a kind left with none reads no median rather than borrowing another's.
 */
export function switchBackByKind(switches: readonly (Parameters<typeof switchBackSummary>[0][number] & { kind: string; invalid: string | null })[]): Record<string, ReturnType<typeof switchBackSummary> & { invalid: number }> {
  const kinds = [...new Set(switches.map((s) => s.kind))];
  return Object.fromEntries(
    kinds.map((kind) => {
      const own = switches.filter((s) => s.kind === kind);
      return [kind, { ...switchBackSummary(own.filter((s) => s.invalid === null)), invalid: own.filter((s) => s.invalid !== null).length }];
    }),
  );
}

/** The pid in a probe artifact's name (`<role>-<pid>-<n>.<extension>`, src/shared/perf/load-probe.ts), or null. */
export function snapshotPid(path: string): number | null {
  const found = /-(\d+)-\d+\.[a-z]+$/.exec(path);
  return found === null ? null : Number(found[1]);
}

/**
 * Why the owners cycle reads no release, or null: both heap snapshots around it must come from the engine host that
 * released (`releasedPid`), or the before and after are two hosts, a restart's fresh heap read as a release's saving.
 */
export function ownersHostChange(releasedPid: number, beforePid: number | null, afterPid: number | null): string | null {
  const others = ([['before', beforePid], ['after', afterPid]] as const).filter(([, pid]) => pid !== releasedPid);
  return others.length === 0 ? null : `the engine host that released (pid ${releasedPid}) is not the one snapshotted ${others.map(([side, pid]) => `${side} it (pid ${pid ?? 'unknown'})`).join(' or ')}: a restarted host, so the cycle reads no release`;
}

const mib = (kib: number) => Math.round((kib / 1_024) * 10) / 10;

/**
 * `role`'s physical footprint around a release at `releaseAt`, from the sampler's readings: the last before it (within
 * `beforeWithinMs` of it, so a stale reading is never taken for "just before"), the first at least `afterMs` after it,
 * their change, and every reading from `spanMs` before the release to the one after. A side with no reading is null,
 * never zero. Given the `pid` of the host that released, both sides must read that process: a host that restarted in the
 * wait would let a smaller replacement read as a saving, so such a cycle is `invalid`, says why, and has no change. A
 * point's `pid` is null where the sample held more than one process of the role.
 */
export function footprintAround(samples: readonly Sample[], role: string, releaseAt: number, afterMs: number, { spanMs = 60_000, beforeWithinMs = Infinity, pid = null }: { spanMs?: number; beforeWithinMs?: number; pid?: number | null } = {}) {
  const readings = samples.flatMap((s) => {
    const own = s.procs.filter((p) => p.role === role && p.footprintKiB !== null);
    return own.length === 0 ? [] : [{ at: s.at, pid: own.length === 1 ? own[0]!.pid : null, kib: own.reduce((sum, p) => sum + p.footprintKiB!, 0) }];
  });
  const before = readings.filter((r) => r.at <= releaseAt && r.at >= releaseAt - beforeWithinMs).at(-1) ?? null;
  const after = readings.find((r) => r.at >= releaseAt + afterMs) ?? null;
  const end = after?.at ?? releaseAt + afterMs;
  const point = (r: { at: number; pid: number | null; kib: number } | null) => (r === null ? null : { at: r.at, pid: r.pid, footprintMiB: mib(r.kib) });
  const others = pid === null ? [] : ([['before', before], ['after', after]] as const).filter(([, r]) => r !== null && r.pid !== pid);
  const invalid = others.length === 0 ? null : `the engine host that released (pid ${pid}) is not the one read ${others.map(([side, r]) => `${side} it (pid ${r!.pid ?? 'several'})`).join(' or ')}: a restarted host, so the cycle reads no release`;
  return {
    before: point(before),
    after: point(after),
    changeMiB: before === null || after === null || invalid !== null ? null : mib(after.kib - before.kib),
    pid,
    invalid,
    series: readings.filter((r) => r.at >= releaseAt - spanMs && r.at <= end).map((r) => ({ sFromRelease: Math.round((r.at - releaseAt) / 1_000), footprintMiB: mib(r.kib) })),
  };
}

export const FOLLOW_CLASSES = ['QuietFollow', 'Follow', 'TranscriptIndex', 'PageCache'] as const;

/**
 * The follow classes' rows of a heap's owners: a quiet follow (`QuietFollow`, released two minutes unshown) apart from one
 * that sends events (`Follow`), the transcript index (`TranscriptIndex`), whose row nests inside its follow's, and the
 * engine host's one page cache (`PageCache`, the transcript index's spec, §5). A
 * class not among the listed owners is said so, under the smallest listed size.
 */
export function followRows(owners: readonly HeapOwner[]) {
  const floor = owners.length === 0 ? null : mib(Math.min(...owners.map((o) => o.retainedKiB)));
  return FOLLOW_CLASSES.map((name) => {
    const owner = owners.find((o) => o.name === name);
    return owner === undefined ? { name, listed: false, objects: null, retainedMiB: null, belowMiB: floor } : { name, listed: true, objects: owner.count, retainedMiB: mib(owner.retainedKiB) };
  });
}

/**
 * One side of followRelease's owners cycle as followRelease.json holds it: the snapshot's host, the heap, the follow
 * classes' rows, and beside them the indexes alive at the snapshot's moment (indexReports at `requestedAt`, the moment
 * the snapshot was asked for), which the packing rule's S is summed from (the transcript index's spec, §8); null when
 * the host wrote none.
 */
export function ownersReading(summary: { totalKiB: number; owners: readonly HeapOwner[] }, pid: number | null, requestedAt: number, indexes: ReturnType<typeof indexReports>) {
  return { pid, totalMiB: Math.round((summary.totalKiB / 1_024) * 10) / 10, follows: followRows(summary.owners), indexes: indexes === null ? null : { requestedAt, ...indexes } };
}

/**
 * The launch environment for a release grace: the test switch (read under MAWS_E2E=1, src/engine-host/fs/service.ts
 * followReleaseMsOf) only in the launch the follow-release step runs in; any other launch sets nothing and keeps the
 * product's two minutes, so its readings compare with runs before the switch existed.
 */
export function followReleaseEnv(graceMs: number | undefined): Record<string, string> {
  return graceMs === undefined ? {} : { MAWS_E2E_FOLLOW_RELEASE_MS: String(graceMs) };
}

/**
 * The transcript index's eviction seam (its spec, IX-24; src/engine-host/fs/service.ts indexEvictSeamOf): the launch
 * environment that arms it, set only in the follow-release step's own launch, and the request file that asks the engine
 * host's probe for it (service.ts INDEX_EVICT_REQUEST, `<name>-request-<role>`), whose text is the app session id.
 */
export function indexEvictEnv(on: boolean | undefined): Record<string, string> {
  return on === true ? { MAWS_E2E_INDEX_EVICT: '1' } : {};
}
export const INDEX_EVICT_REQUEST_FILE = 'index-evict-request-engine-host';
/**
 * A probe request file put in place whole: written beside it under a name no probe reads, then renamed onto its own, so a
 * probe period never reads it between its open and its write (an empty request).
 */
export function writeRequest(dir: string, name: string, text: string): void {
  const partial = join(dir, `.${name}.partial`);
  writeFileSync(partial, text);
  renameSync(partial, join(dir, name));
}

/** The session's eviction at or after a moment (`evictions`, the engine host's only), with the host's pid; null for none. */
export function evictedAfter(lines: readonly ReleaseLine[], session: string, since: number): { at: number; bytes: number; pid: number } | null {
  const found = hostEntries(lines, 'evictions').find(({ entry: e }) => e.session === session && e.at >= since);
  return found === undefined ? null : { at: found.entry.at, bytes: found.entry.bytes, pid: found.pid };
}

// ---- the stored index (docs/doperpowers/specs/2026-12-19-stored-index-design.md, Acceptance 5; M4) -----------------------

/**
 * The store's runtime seam and the per-open CPU hook (src/engine-host/fs/register.ts, service.ts openCpuSeamOf), each read
 * under MAWS_E2E=1 only: the launch environment that arms both, set only in e2e:load-diag's follow-release launch
 * (load-scene.ts `storeReadings`); any other launch sets nothing. The seam's request file, whose text is `on` or `off`.
 */
export function storeReadingsEnv(on: boolean | undefined): Record<string, string> {
  return on === true ? { MAWS_E2E_INDEX_STORE: '1', MAWS_E2E_OPEN_CPU: '1' } : {};
}
export const INDEX_STORE_REQUEST_FILE = 'index-store-request-engine-host';

/** The first load of `session`'s follow in `role` at or after a moment, with its host's pid; null for none. */
export function loadAfter(lines: readonly ReleaseLine[], session: string, role: 'history' | 'events', since: number): (LoadEntry & { pid: number }) | null {
  const found = hostEntries(lines, 'wakes').find(({ entry: w }) => w.session === session && (w.role ?? 'history') === role && w.kind === 'load' && w.at >= since);
  return found === undefined ? null : { ...(found.entry as LoadEntry), pid: found.pid };
}

/** Every checkpoint the store reported written at or after a moment, oldest first, each with its host's pid. */
export function storeWritesOf(lines: readonly ReleaseLine[], since = -Infinity): (StoreWriteEntry & { pid: number })[] {
  return hostEntries(lines, 'storeWrites').filter(({ entry }) => entry.at >= since).map(({ entry, pid }) => ({ ...entry, pid }));
}

/** The last checkpoint of `session` in `role` the store reported written at or before `until`: the one a load then reads. */
export function storeWriteBefore(lines: readonly ReleaseLine[], session: string, role: 'history' | 'events', until: number): (StoreWriteEntry & { pid: number }) | null {
  return storeWritesOf(lines).filter((w) => w.session === session && w.role === role && w.at <= until).at(-1) ?? null;
}

/** The first acknowledgement at or after a moment that the store was switched to `enabled`, with its host's pid. */
export function storeSwitchedAfter(lines: readonly ReleaseLine[], enabled: boolean, since: number): (StoreSwitchEntry & { pid: number }) | null {
  const found = hostEntries(lines, 'storeSwitches').find(({ entry }) => entry.enabled === enabled && entry.at >= since);
  return found === undefined ? null : { ...found.entry, pid: found.pid };
}

/** The first open of `session` whose CPU the hook listed at or after a moment, with its host's pid. */
export function openCpuAfter(lines: readonly ReleaseLine[], session: string, since: number): (OpenCpuEntry & { pid: number }) | null {
  const found = hostEntries(lines, 'openCpu').find(({ entry }) => entry.session === session && entry.at >= since);
  return found === undefined ? null : { ...found.entry, pid: found.pid };
}

/**
 * How much the engine host's counter `name` moved from `from` to `to`: from its last line at or before `from` to its first
 * at or after `to`, both of one host and both carrying counters (a counter never moved is absent from them, so zero).
 * Null, never zero, when either side has no such line or the two are different hosts: what was counted is then unknown.
 */
export function counterBetween(lines: readonly ReleaseLine[], name: string, from: number, to: number): number | null {
  return counterSpan(lines, name, from, to)?.moved ?? null;
}

/** counterBetween's move with the pid of the one host both its lines came from; null when unread. */
export function counterSpan(lines: readonly ReleaseLine[], name: string, from: number, to: number): { moved: number; pid: number } | null {
  const host = lines.filter((l) => l.role === 'engine-host' && l.counters !== undefined).sort((a, b) => a.at - b.at);
  const before = host.filter((l) => l.at <= from).at(-1);
  const after = host.find((l) => l.at >= to);
  if (before === undefined || after === undefined || before.pid !== after.pid) return null;
  return { moved: (after.counters![name]?.n ?? 0) - (before.counters![name]?.n ?? 0), pid: after.pid };
}

// What followRelease.json's `store` section holds (load-diag.ts, under `storeReadings`): each Acceptance 5 reading's
// evidence, with no session id and no path, which scripts/index-reading.mjs judges and prints (a reading whose evidence
// is absent or invalid is refused there). Built here from the engine host's lines, so the writer and the reader share one
// shape (test/support/index-reading.test.ts builds its files through these).
export const loadFigure = ({ at, ms, bytesRead, cause, usable, checkMs, checkBytes, suffixMs, suffixBytes, prefixRowBytes }: LoadEntry) => ({ at, ms, bytesRead, cause, usable, checkMs, checkBytes, suffixMs, suffixBytes, prefixRowBytes });
export const writeFigure = ({ at, encodeMs, writeMs, bytes }: StoreWriteEntry) => ({ at, encodeMs, writeMs, bytes });
export const cpuFigure = ({ at, ms, userMs, systemMs, load }: OpenCpuEntry) => ({ at, ms, userMs, systemMs, load });

/** Every checkpoint written in the launch, its session named by the label the step gives it (`other` for the rest). */
export function storeWritesFigure(lines: readonly ReleaseLine[], labels: ReadonlyMap<string, string>) {
  return storeWritesOf(lines).map((w) => ({ session: labels.get(w.session) ?? 'other', role: w.role, ...writeFigure(w), pid: w.pid }));
}

/**
 * The checked load's evidence (Acceptance 5's first reading): the session's last history checkpoint written by the
 * append, the seam's `on` acknowledged after that write (its queued writes settled), the append, the eviction and its
 * quiet, and the switch back as readyAfter read it, with the host that released.
 */
// Every entry an Acceptance 5 reading rests on keeps the pid of the host that wrote it, so the reader can refuse a
// reading pieced together across a restart (the whole-branch review's fix wave)
type Evicted = { at: number; bytes: number; quietMs: number; pid: number };

export function checkedLoadEvidence(lines: readonly ReleaseLine[], session: string, o: { cycle: number; append: { at: number; bytes: number; sizeBefore: number; sizeAfter: number } | null; eviction: Evicted | null; clickAt: number | null; clickToLiveMs: number | null; back: Ready | null; releasedPid: number | null; invalid: string | null }) {
  const until = o.append?.at ?? Infinity;
  const write = storeWriteBefore(lines, session, 'history', until);
  const settled = write === null ? null : storeSwitchedAfter(lines, true, write.at);
  const back = o.back === null ? null : { how: o.back.how, cause: o.back.cause, at: o.back.at, ms: o.back.ms, bytesRead: o.back.bytesRead, pid: o.back.pid, ...(o.back.load && { load: o.back.load }) };
  return { cycle: o.cycle, write: write === null ? null : { ...writeFigure(write), pid: write.pid }, settled: settled === null ? null : { at: settled.at, pid: settled.pid }, append: o.append, eviction: o.eviction, clickAt: o.clickAt, clickToLiveMs: o.clickToLiveMs, back, releasedPid: o.releasedPid, invalid: o.invalid };
}

/**
 * One reopen of a session read from disk (Acceptance 5's fast load and CPU per open), from its page timing: its load
 * entry (null when it loaded nothing), its event follow's read-through (a cold read's; a load writes none), how many
 * tail-first reads the engine host began over it (`fs.store.tail`, null when unread) and its CPU entry, each within the
 * open's span from its click (less `slackMs` for two processes' clocks) to its `following`.
 */
export function reopenEvidence(lines: readonly ReleaseLine[], session: string, open: { clickAt: number; followingAt: number; clickToFollowingMs: number; restarted: string[] | null } | null, slackMs = 50) {
  if (open === null) return { open: null, wake: null, loads: 0, backfill: null, backfills: 0, tails: null, tailsPid: null, cpu: null, cpus: 0 };
  // every entry of the session in the span, so a second attempt beside the first (a load and a cold read, two CPU
  // entries) is counted, never hidden behind the first
  const inSpan = ({ entry }: { entry: { session: string; at: number } }) => entry.session === session && entry.at >= open.clickAt - slackMs && entry.at <= open.followingAt;
  const loads = hostEntries(lines, 'wakes').filter((found) => inSpan(found) && (found.entry.role ?? 'history') === 'events' && found.entry.kind === 'load');
  const backfills = hostEntries(lines, 'backfills').filter((found) => inSpan(found) && !found.entry.quiet);
  const cpus = hostEntries(lines, 'openCpu').filter(inSpan);
  const wake = loads[0];
  const backfill = backfills[0];
  const cpu = cpus[0];
  const tails = counterSpan(lines, 'fs.store.tail', open.clickAt, open.followingAt);
  return {
    open,
    wake: wake === undefined ? null : { ...loadFigure(wake.entry as LoadEntry), pid: wake.pid },
    loads: loads.length,
    backfill: backfill === undefined ? null : { at: backfill.entry.at, ms: backfill.entry.ms, bytesRead: backfill.entry.bytesRead ?? null, pid: backfill.pid },
    backfills: backfills.length,
    tails: tails?.moved ?? null,
    tailsPid: tails?.pid ?? null,
    cpu: cpu === undefined ? null : { ...cpuFigure(cpu.entry), pid: cpu.pid },
    cpus: cpus.length,
  };
}

type Opened = { clickAt: number; followingAt: number; clickToFollowingMs: number; restarted: string[] | null };

/**
 * The reopens' evidence (Acceptance 5's fast load and CPU per open): the store-on reopen beside the session's last events
 * checkpoint before it and the seam's `on` acknowledged after that write (writes settled first); the store-off reopen
 * beside the seam's `off` acknowledged after it was asked (`offAskedAt`).
 */
export function reopensEvidence(lines: readonly ReleaseLine[], session: string, o: { on: Opened | null; off: Opened | null; offAskedAt: number | null }) {
  const write = storeWriteBefore(lines, session, 'events', o.on?.clickAt ?? Infinity);
  const settled = write === null ? null : storeSwitchedAfter(lines, true, write.at);
  const switched = o.offAskedAt === null ? null : storeSwitchedAfter(lines, false, o.offAskedAt);
  return {
    fastLoad: { write: write === null ? null : { ...writeFigure(write), pid: write.pid }, settled: settled === null ? null : { at: settled.at, pid: settled.pid }, ...reopenEvidence(lines, session, o.on) },
    storeOffOpen: { switched: switched === null ? null : { at: switched.at, pid: switched.pid }, ...reopenEvidence(lines, session, o.off) },
  };
}

/**
 * The store-off eviction cycle's evidence: the seam's `off` acknowledged after it was asked, the eviction, the switch
 * back, the host that released, and the cycle's own invalid reason (load-diag.ts), each entry with its host.
 */
export function storeOffCycleEvidence(lines: readonly ReleaseLine[], o: { cycle: number; askedAt: number | null; eviction: Evicted | null; clickAt: number | null; back: Ready | null; releasedPid: number | null; invalid: string | null }) {
  const switched = o.askedAt === null ? null : storeSwitchedAfter(lines, false, o.askedAt);
  return { cycle: o.cycle, switched: switched === null ? null : { at: switched.at, pid: switched.pid }, eviction: o.eviction, clickAt: o.clickAt, back: o.back === null ? null : { how: o.back.how, cause: o.back.cause, ms: o.back.ms, bytesRead: o.back.bytesRead, pid: o.back.pid }, releasedPid: o.releasedPid, invalid: o.invalid };
}
