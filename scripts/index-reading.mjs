// The transcript index's reading from a measured run (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, M1c;
// §8's packing rule, U-2): `node scripts/index-reading.mjs <followRelease.json>` prints, from the file `e2e:load-diag`'s
// followRelease step writes (e2e/support/load-diag.ts), what M1c's Observable result reads:
//
//   Q      the `QuietFollow` row's retained size in the owners reading before the second cycle's release (owners.before)
//   S      the sum of the `indexes` reports' bytes, all five terms, for the history follows alive at that snapshot
//   ratio  S ÷ (Q − S): what the indexes hold against what the logs beside them hold, at a head where a history follow
//          still holds both
//   each index alive at that snapshot, with its five terms; the `TranscriptIndex` owners row beside them
//   the session's read-throughs, U-2's absolute time: the launch's first (`firstReadThrough`, said when it began before
//   the step, while the launch was built and so contended, and when its tab's read from disk began it and the resume
//   handed it over, ticket 1176), the step's own (`stepReadThrough`, absent when the step's
//   follow woke rather than read through; `stepReady` says how it was ready)
//   each switch back (`switchBack.perSwitch[]`): until the follow was ready (`readThroughMs`), how (`hit`, `caught-up`,
//   `rebuild`) and its cause, the bytes it read, whether a serving read waited for the wake, and why it is invalid if it is
//   the head's cold read (`coldRead`, IX-24): the eviction cycle's switch back, after the dormant index was dropped
//   through the eviction seam and a quiet: until ready (`readThroughMs`, the fresh read) and the click to live, how and
//   its cause, the bytes read, the bytes the eviction freed, the quiet, and why it is invalid if it is
//   the event follow's first read (`eventFollow`, IX-31 as amended, the figure a head and master are compared by): sessions
//   read from disk and never started, each opened in turn and timed in the page from the click to its first `following`;
//   the median and its ms per MiB, and each open with its time to `backfilling` and the probe's `backfills.ms`; an open
//   whose first attempt restarted is said so, with the states it went through, and is out of the medians
//   each release's kept index report (releases[].kept)
//   the session's newest-window reads outside the seam before the step (`newestWindowReads[]`: its tab opened while it was
//   disk-only, as the launch was built), each with its time; one `complete` from the index or the cache is placement over
//   the whole index, the newest window with the cron history before it
//
// It reads nothing but that file, prints names and sizes only, and asserts nothing: the readings are the spec author's.
// A file that is not followRelease.json is a usage error (exit 2).
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import process from 'node:process';

const MIB = 1_048_576;
const TERMS = ['rows', 'occurrences', 'literal', 'dictionaries', 'resolver'];

/** An index's bytes, the model's five terms summed (B-16). */
export const indexBytes = (bytes) => TERMS.reduce((sum, term) => sum + bytes[term], 0);

/** Bytes as MiB to two places, or KiB to one below a MiB. */
export const size = (bytes) => (bytes >= MIB ? `${(bytes / MIB).toFixed(2)} MiB` : `${(bytes / 1_024).toFixed(1)} KiB`);

/**
 * The reading, from a parsed followRelease.json: Q in MiB (null when the row is not listed), S in bytes over the history
 * indexes at owners.before's snapshot (null when that side carries no indexes), the ratio (null without both, or when Q
 * is not above S, which says the reports overstate what the heap holds), each index at that snapshot, the TranscriptIndex
 * row, firstReadThrough and the releases' kept reports; `notes` says why any of them is missing or in doubt.
 */
export function indexReading(followRelease) {
  const notes = [];
  const owners = followRelease.owners;
  if (owners === undefined || owners.before === undefined) throw new Error('no owners reading: not a followRelease.json');
  if (owners.invalid) notes.push(`the owners cycle is invalid: ${owners.invalid}`);
  const row = (name) => owners.before.follows.find((f) => f.name === name) ?? null;
  const quiet = row('QuietFollow');
  const Q = quiet !== null && quiet.listed ? quiet.retainedMiB : null;
  if (Q === null) notes.push(quiet === null ? 'owners.before has no QuietFollow row' : `QuietFollow is not among the listed owners (below ${quiet.belowMiB} MiB)`);
  const at = owners.before.indexes ?? null;
  if (at === null) notes.push('owners.before carries no indexes: the engine host wrote no indexes line field at the snapshot');
  const indexes = (at?.entries ?? []).map((e) => ({ ...e, total: indexBytes(e.bytes), summed: e.role === 'history' }));
  const history = indexes.filter((e) => e.summed);
  const S = at === null ? null : history.reduce((sum, e) => sum + e.total, 0);
  if (at !== null && history.length === 0) notes.push('no history follow had an index at the snapshot');
  let ratio = null;
  if (Q !== null && S !== null) {
    const logs = Q - S / MIB;
    if (logs > 0) ratio = S / MIB / logs;
    else notes.push(`Q (${Q} MiB) is not above S (${size(S)}): the reports overstate what the follows hold (B-16)`);
  }
  const transcriptIndex = row('TranscriptIndex');
  const first = followRelease.firstReadThrough ?? null;
  if (first === null) notes.push('firstReadThrough is absent: no read-through of the session was on the engine host\'s lines');
  const step = followRelease.stepReadThrough ?? null;
  const stepReady = followRelease.stepReady ?? null;
  if (step === null) notes.push(stepReady !== null && stepReady.how !== 'rebuild' ? `stepReadThrough is absent: the step's follow was ready without a read-through (${stepReady.how})` : 'stepReadThrough is absent: the step\'s own read-through is not in the file');
  // a file written before M2 carries no how, cause, bytesRead or waited: each reads null
  // a file written before the index's lookups carries no newestWindowReads: null, said apart from none
  const newestWindowReads = followRelease.newestWindowReads ?? null;
  // a file written before the eviction cycle carries no coldRead: null, said as unread
  const coldRead = followRelease.coldRead ?? null;
  // a file written before IX-31 carries no eventFollow: null, said as unread
  const eventFollow = followRelease.eventFollow ?? null;
  const switches = (followRelease.switchBack?.perSwitch ?? []).map((s) => ({ cycle: s.cycle, kind: s.kind, readThroughMs: s.readThroughMs, how: s.how ?? null, cause: s.cause ?? null, bytesRead: s.bytesRead ?? null, waited: s.waited ?? null, invalid: s.invalid ?? null }));
  return {
    Q,
    S,
    ratio,
    snapshot: at === null ? null : { requestedAt: at.requestedAt, lineAt: at.at, pid: at.pid },
    indexes,
    transcriptIndex,
    firstReadThrough: first,
    stepReadThrough: step,
    stepReady,
    newestWindowReads,
    coldRead,
    eventFollow,
    switches,
    kept: (followRelease.releases ?? []).map((r) => ({ cycle: r.cycle, kept: r.kept ?? null })),
    notes,
  };
}

/** The reading as the lines the CLI prints. */
export function readingLines(reading) {
  const out = [];
  out.push(`Q  QuietFollow at owners.before: ${reading.Q === null ? 'unread' : `${reading.Q.toFixed(1)} MiB`}`);
  const history = reading.indexes.filter((e) => e.summed);
  const lag = reading.snapshot === null ? '' : `, from the engine host's line ${((reading.snapshot.lineAt - reading.snapshot.requestedAt) / 1_000).toFixed(1)} s after the snapshot was asked for`;
  out.push(`S  history indexes at that snapshot: ${reading.S === null ? 'unread' : `${size(reading.S)} over ${history.length}${lag}`}`);
  out.push(`ratio S ÷ (Q − S): ${reading.ratio === null ? 'unread' : reading.ratio.toFixed(3)}`);
  for (const e of reading.indexes) {
    const terms = TERMS.map((term) => `${term} ${size(e.bytes[term])}`).join(', ');
    out.push(`  index ${e.session} (${e.role}, ${e.state}${e.summed ? '' : ', not in S'}): ${e.rows} rows, ${e.occurrences} occurrences, ${e.lost} lost; ${terms}; total ${size(e.total)}`);
  }
  const t = reading.transcriptIndex;
  out.push(`TranscriptIndex owners row: ${t === null ? 'absent' : t.listed ? `${t.retainedMiB.toFixed(1)} MiB, ${t.objects} objects` : `not listed (below ${t.belowMiB} MiB)`}`);
  out.push('  (not a check of S: the rows term is the follower\'s rows, held by ChainFollower, outside this row)');
  const first = reading.firstReadThrough;
  const when = first === null || first.beforeStep === undefined ? '' : first.beforeStep ? ', begun before the step, while the launch was built: contended' : ', the step\'s own';
  // ticket 1176: a read the session's event follow began (its tab read from disk) and its history follow went on with at the resume
  const handed = first?.handedOver === true ? ', begun by its tab\'s read from disk and handed over at its resume' : '';
  out.push(`firstReadThrough.ms: ${first === null ? 'unread' : `${first.ms} (pid ${first.pid}${when}${handed})`}`);
  const step = reading.stepReadThrough;
  out.push(`stepReadThrough.ms: ${step === null ? 'unread' : `${step.ms} (pid ${step.pid})`}`);
  const ready = reading.stepReady;
  if (ready !== null) out.push(ready.how === 'following' ? 'stepReady: following, already through when its tab was shown' : `stepReady: ${ready.how}${ready.cause === null ? '' : ` (${ready.cause})`}, ${ready.ms} ms, ${ready.bytesRead === null ? 'bytes read unread' : `${size(ready.bytesRead)} read`}`);
  const newest = reading.newestWindowReads;
  if (newest === null) out.push('newestWindowReads[]: unread');
  else if (newest.length === 0) out.push('newestWindowReads[]: none before the step');
  for (const r of newest ?? []) {
    const from = r.from === null ? 'from unread' : `from ${r.from}`;
    const read = r.bytesRead === null ? 'bytes read unread' : `${size(r.bytesRead)} read`;
    out.push(`newestWindowReads[] (before the step, outside the seam): ${r.ms} ms, ${r.outcome}, ${from}, ${read}${r.waited ? ', waited for a wake' : ''}`);
  }
  if (reading.switches.length === 0) out.push('switchBack.perSwitch[]: unread');
  for (const s of reading.switches) {
    const how = s.how === null ? 'how unread' : `${s.how}${s.cause === null ? '' : ` (${s.cause})`}`;
    const read = s.bytesRead === null ? 'bytes read unread' : `${size(s.bytesRead)} read`;
    const waited = s.waited === null ? 'waited unread' : s.waited ? 'a serving read waited' : 'no serving read waited';
    out.push(`switchBack.perSwitch[] cycle ${s.cycle} (${s.kind}): readThroughMs ${s.readThroughMs}, ${how}, ${read}, ${waited}${s.invalid === null ? '' : `; invalid: ${s.invalid}`}`);
  }
  const cold = reading.coldRead;
  if (cold === null) out.push("coldRead (IX-24, the head's cold read): unread");
  else {
    const how = cold.how === null ? 'how unread' : `${cold.how}${cold.cause === null ? '' : ` (${cold.cause})`}`;
    const read = cold.bytesRead === null ? 'bytes read unread' : `${size(cold.bytesRead)} read`;
    const freed = cold.evictedBytes === null ? 'no eviction' : `the eviction freed ${size(cold.evictedBytes)} after which ${(cold.quietMs / 1_000).toFixed(1)} s of quiet`;
    out.push(`coldRead (IX-24, the head's cold read, cycle ${cold.cycle}): readThroughMs ${cold.readThroughMs}, clickToLiveMs ${cold.clickToLiveMs}, ${how}, ${read}; ${freed}${cold.invalid === null ? '' : `; invalid: ${cold.invalid}`}`);
  }
  const event = reading.eventFollow;
  if (event === null) out.push('eventFollow (IX-31): unread');
  else {
    const ms = (v) => (v === null ? 'unread' : `${v} ms`);
    const perMiB = (v) => (v === null ? 'unread per MiB' : `${v.toFixed(3)} ms per MiB`);
    const { median } = event;
    out.push(`eventFollow (IX-31, ${event.count} sessions read from disk, ${event.transcriptMiB} MiB each): from the click to following, median ${ms(median.clickToFollowingMs)}, ${perMiB(median.msPerMiB)} (backfills.ms median ${median.backfillMs ?? 'unread'})${event.restarted ? `; ${event.restarted} restarted open${event.restarted === 1 ? '' : 's'} left out of the medians` : ''}`);
    event.opens.forEach((o, i) => out.push(`  open ${i + 1}: ${o.clickToFollowingMs} ms to following, ${perMiB(o.msPerMiB)}; ${o.clickToBackfillingMs} ms to backfilling; backfills.ms ${o.backfill === null ? 'unread' : `${o.backfill.ms} (pid ${o.backfill.pid})`}${o.restarted ? `; restarted: ${o.restarted.join(', ')}` : ''}`));
  }
  for (const { cycle, kept } of reading.kept) out.push(`  release, cycle ${cycle}: ${kept === null ? 'no index' : `kept ${size(indexBytes(kept.bytes))} (${kept.rows} rows, ${kept.occurrences} occurrences, ${kept.lost} lost), ${kept.dormant ? 'dormant' : 'stopped'}`}`);
  for (const note of reading.notes) out.push(`note: ${note}`);
  return out;
}

// The e2e spec imports nothing here; the guard keeps an import from running the CLI, as scripts/load-compare.mjs's does.
if (process.argv[1] !== undefined && basename(process.argv[1]) === 'index-reading.mjs') {
  const file = process.argv[2];
  let reading;
  try {
    if (file === undefined) throw new Error('usage: node scripts/index-reading.mjs <followRelease.json>');
    reading = indexReading(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    process.stderr.write(`index-reading: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  }
  for (const line of readingLines(reading)) process.stdout.write(`${line}\n`);
}
