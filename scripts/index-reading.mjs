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
//   the step, while the launch was built and so contended), the step's own (`stepReadThrough`, absent when the step's
//   follow woke rather than read through; `stepReady` says how it was ready)
//   each switch back (`switchBack.perSwitch[]`): until the follow was ready (`readThroughMs`), how (`hit`, `caught-up`,
//   `rebuild`) and its cause, the bytes it read, whether a serving read waited for the wake, and why it is invalid if it is
//   the head's cold read (`coldRead`, IX-24): the eviction cycle's switch back, after the dormant index was dropped
//   through the eviction seam and a quiet: until ready (`readThroughMs`, the fresh read) and the click to live, how and
//   its cause, the bytes read, the bytes the eviction freed, the quiet, and why it is invalid if it is
//   the event follow's first read (`eventFollow`, IX-31 as amended, the figure a head and master are compared by): sessions
//   read from disk and never started, each opened in turn and timed in the page from the click to its first `following`;
//   the median and its ms per MiB, and each open with its time to `backfilling` and the probe's `backfills.ms`; an open
//   whose first attempt restarted is said so, with the states it went through, and is out of the medians; from the stored
//   index's M4 (a file with the `store` section), each open's checkpoint encode beside it, or `encode: absent`
//   each release's kept index report (releases[].kept)
//   the stored index's Acceptance 5 (docs/doperpowers/specs/2026-12-19-stored-index-design.md, M4; the file's `store`
//   section, which only e2e:load-diag's follow-release launch writes, under load-diag.ts `storeReadings`), each reading
//   with the evidence it rests on, or REFUSED with why when that evidence is absent or does not hold (storeReading):
//     checked load      the eviction cycle after a controlled append: a `load` caused `checked` whose suffix is exactly
//                       the bytes appended and whose check read the whole stored prefix; the check, the suffix, the
//                       prefix row reads and the first usable result each apart
//     store off         the same eviction cycle with the store switched off: still a rebuild caused by eviction
//     fast load         a disk session reopened after its follow was let go: a `load` caused `fast` that read no check
//                       bytes, no forward bytes and began no tail-first read, timed to its window's commit
//     CPU per open      the engine host's CPU over that reopen (a load, by its entry) and over the same reopen with the
//                       store switched off (a read from nothing), each from its request to its window's commit
//     write cost        each checkpoint written: its encode on the queue and its write off it
//   A refused reading is never a figure. When any is refused the command exits 1, after printing everything; a file
//   without the section prints exactly what it printed before M4.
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
  const opened = followRelease.eventFollow ?? null;
  // the stored index's M4: IX-31's opens run with the store on, so each first read encodes its checkpoint. Beside each
  // open, its events checkpoint's encode (the first `store.writes` entry of `disk-<n>`, the label load-scene.ts gives the
  // n-th open's session); null, printed `encode: absent`, when there is none. Never a refusal: these are the parent's
  // readings. A file without the store section carries no such field, and prints as before
  const writes = followRelease.store?.writes ?? null;
  const encodeOf = (i) => writes.find((w) => w.session === `disk-${i + 1}` && w.role === 'events')?.encodeMs ?? null;
  const eventFollow = opened === null || writes === null ? opened : { ...opened, opens: opened.opens.map((o, i) => ({ ...o, encodeMs: encodeOf(i) })) };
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
  out.push(`firstReadThrough.ms: ${first === null ? 'unread' : `${first.ms} (pid ${first.pid}${when})`}`);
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
    event.opens.forEach((o, i) => out.push(`  open ${i + 1}: ${o.clickToFollowingMs} ms to following, ${perMiB(o.msPerMiB)}; ${o.clickToBackfillingMs} ms to backfilling; backfills.ms ${o.backfill === null ? 'unread' : `${o.backfill.ms} (pid ${o.backfill.pid})`}${o.restarted ? `; restarted: ${o.restarted.join(', ')}` : ''}${!('encodeMs' in o) ? '' : o.encodeMs === null ? '; encode: absent' : `; encode ${(Math.round(o.encodeMs * 10) / 10).toFixed(1)} ms`}`));
  }
  for (const { cycle, kept } of reading.kept) out.push(`  release, cycle ${cycle}: ${kept === null ? 'no index' : `kept ${size(indexBytes(kept.bytes))} (${kept.rows} rows, ${kept.occurrences} occurrences, ${kept.lost} lost), ${kept.dormant ? 'dormant' : 'stopped'}`}`);
  for (const note of reading.notes) out.push(`note: ${note}`);
  return out;
}

// ---- the stored index's Acceptance 5 ---------------------------------------------------------------------------------

const SLACK_MS = 50; // two processes' clocks, as load-release.ts reads them
const reading = (name, refusals, figures, evidence) => ({ name, refused: refusals.length === 0 ? null : refusals[0], figures: refusals.length === 0 ? figures : null, evidence });
const within = (at, open) => at >= open.clickAt - SLACK_MS && at <= open.followingAt;
// A published measurement is a finite nonnegative number, a byte count an integer too; anything else is no reading. The
// evidence prints such a value as `unread`, never as NaN
const measured = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const counted = (v) => measured(v) && Number.isInteger(v);
const ms1 = (v) => (measured(v) ? `${(Math.round(v * 10) / 10).toFixed(1)} ms` : 'unread');
const bytes = (v) => (counted(v) ? size(v) : 'unread');
const secs = (v) => (typeof v === 'number' && Number.isFinite(v) ? `${(v / 1_000).toFixed(1)} s` : 'unread');
const nil = (v) => v ?? null; // an omitted object reads as an absent one
/** The first of `fields` of `record` that is no measurement (of `ints`, no byte count), as a refusal; null when all are. */
function invalidField(record, what, fields, ints = []) {
  const field = [...fields.filter((f) => !measured(record[f])), ...ints.filter((f) => !counted(record[f]))][0];
  return field === undefined ? null : `${what} has no valid ${field}`;
}
const firstOf = (...checks) => checks.find((c) => c !== null) ?? null;
/** Every entry a reading rests on must come from one engine host; a refusal when not, or when one names none. */
function oneHost(entries) {
  const present = entries.filter(([, e]) => e !== null);
  const unnamed = present.find(([, e]) => typeof e.pid !== 'number');
  if (unnamed !== undefined) return `the ${unnamed[0]} names no engine host`;
  const pids = [...new Set(present.map(([, e]) => e.pid))];
  return pids.length > 1 ? `its entries come from more than one engine host (pids ${pids.join(', ')})` : null;
}

function checkedLoad(c) {
  const why = [];
  if (c === undefined || c === null) return reading('checked load', ['the file holds no checked-load cycle'], null, []);
  const write = nil(c.write);
  const settled = nil(c.settled);
  const append = nil(c.append);
  const eviction = nil(c.eviction);
  const back = nil(c.back);
  const load = nil(back?.load);
  const releasedPid = nil(c.releasedPid);
  if (c.invalid) why.push(`the cycle is invalid: ${c.invalid}`);
  if (write === null) why.push('no history checkpoint of the session was reported written before the append');
  else if (settled === null || append === null || settled.at > append.at) why.push("the store's writes were not confirmed settled after the checkpoint and before the append");
  else {
    const field = invalidField(write, 'the write entry', ['encodeMs', 'writeMs'], ['bytes']);
    if (field !== null) why.push(field);
  }
  if (append === null) why.push('no controlled append was made');
  else {
    const field = invalidField(append, 'the append', [], ['bytes', 'sizeBefore', 'sizeAfter']);
    if (field !== null) why.push(field);
    else if (append.bytes === 0) why.push('the append was empty');
    else if (append.sizeAfter - append.sizeBefore !== append.bytes) why.push(`the file grew by ${append.sizeAfter - append.sizeBefore} bytes, not the ${append.bytes} appended`);
  }
  if (eviction === null) why.push('the eviction seam dropped nothing, so the switch back had no stored checkpoint to load in its place');
  else {
    const field = invalidField(eviction, 'the eviction', ['quietMs'], ['bytes']);
    if (field !== null) why.push(field);
  }
  if (back === null) why.push('the switch back was never ready');
  else if (back.how !== 'load') why.push(`the switch back was ${back.how} (cause ${back.cause ?? 'none named'}), not a load`);
  else if (back.cause !== 'checked') why.push(`the switch back was a load caused ${back.cause}, not checked: the prefix was not checked against the grown file`);
  else if (load === null) why.push('the load entry carries none of its figures');
  else {
    const field = firstOf(invalidField(load, 'the load entry', ['checkMs', 'suffixMs'], ['checkBytes', 'suffixBytes', 'prefixRowBytes']), invalidField(back, 'the switch back', ['ms'], ['bytesRead']), invalidField(c, 'the cycle', ['clickToLiveMs']));
    if (field !== null) why.push(field);
    else {
      if (load.usable !== 'answer' && load.usable !== 'prime') why.push(`the history follow's first usable result was a ${load.usable}, not its first complete answer`);
      if (append !== null && load.suffixBytes !== append.bytes) why.push(`the load parsed ${load.suffixBytes} bytes past its checkpoint, not exactly the ${append.bytes} appended`);
      if (append !== null && load.checkBytes !== append.sizeBefore) why.push(`the check read ${load.checkBytes} bytes, not the whole stored prefix (${append.sizeBefore} before the append)`);
      if (back.bytesRead !== load.checkBytes + load.suffixBytes) why.push(`the follower read ${back.bytesRead} bytes, not its check and suffix (${load.checkBytes + load.suffixBytes})`);
    }
  }
  const host = oneHost([['write entry', write], ['settle acknowledgement', settled], ['eviction', eviction], ['switch back', back], ['release', releasedPid === null ? null : { pid: releasedPid }]]);
  if (host !== null) why.push(host);
  const evidence = [
    write === null ? 'checkpoint: none written' : `checkpoint: history, written (encode ${ms1(write.encodeMs)}, write ${ms1(write.writeMs)}, ${bytes(write.bytes)})${settled === null ? ', writes never confirmed settled' : `, writes settled ${secs(settled.at - write.at)} after`}`,
    append === null ? 'append: none' : `append: ${bytes(append.bytes)} onto ${bytes(append.sizeBefore)}${settled !== null ? `, ${secs(append.at - settled.at)} after the writes settled` : ''}`,
    eviction === null ? 'eviction: none' : `eviction: ${bytes(eviction.bytes)} freed, then ${secs(eviction.quietMs)} of quiet`,
    back === null ? 'switch back: never ready' : `switch back: ${back.how}${nil(back.cause) === null ? '' : ` (${back.cause})`}, ${nil(back.bytesRead) === null ? 'bytes read unread' : `${bytes(back.bytesRead)} read`}, pid ${back.pid}${load === null ? '' : `, usable as its first ${load.usable}`}`,
  ];
  const figures = load === null ? null : { checkMs: load.checkMs, checkBytes: load.checkBytes, suffixMs: load.suffixMs, suffixBytes: load.suffixBytes, prefixRowBytes: load.prefixRowBytes, usableMs: back.ms, usable: load.usable, clickToLiveMs: c.clickToLiveMs };
  return { ...reading(`checked load (cycle ${c.cycle})`, why, figures, evidence) };
}

function storeOff(c) {
  if (c === undefined || c === null) return reading('store off', ['the file holds no store-off eviction cycle'], null, []);
  const why = [];
  const switched = nil(c.switched);
  const back = nil(c.back);
  const releasedPid = nil(c.releasedPid);
  if (c.invalid) why.push(`the cycle is invalid: ${c.invalid}`);
  if (switched === null) why.push('the store was never confirmed switched off');
  else if (nil(c.clickAt) !== null && switched.at > c.clickAt) why.push('the store was confirmed off only after the switch back began');
  if (back === null) why.push('the switch back was never ready');
  else if (back.how !== 'rebuild' || back.cause !== 'eviction') why.push(`the switch back was ${back.how} (cause ${back.cause ?? 'none named'}), not a rebuild caused by eviction`);
  else {
    const field = invalidField(back, 'the switch back', ['ms'], ['bytesRead']);
    if (field !== null) why.push(field);
  }
  const host = oneHost([['switch acknowledgement', switched], ['eviction', nil(c.eviction)], ['switch back', back], ['release', releasedPid === null ? null : { pid: releasedPid }]]);
  if (host !== null) why.push(host);
  const evidence = [switched === null ? 'switch: never acknowledged off' : 'switch: acknowledged off before the click', back === null ? 'switch back: never ready' : `switch back: ${back.how}${nil(back.cause) === null ? '' : ` (${back.cause})`}, ${nil(back.bytesRead) === null ? 'bytes read unread' : `${bytes(back.bytesRead)} read`}`];
  return reading(`store off (cycle ${c.cycle})`, why, back === null ? null : { readThroughMs: back.ms, bytesRead: back.bytesRead }, evidence);
}

const openLine = (o) => (nil(o.open) === null ? 'open: none' : `open: ${measured(o.open.clickToFollowingMs) ? o.open.clickToFollowingMs : 'unread'} ms from the click to following${o.open.restarted ? `, restarted (${o.open.restarted.join(', ')})` : ''}`);
const wakeLine = (w) => (w === null ? 'load entry: none' : `load entry: ${w.cause}, usable as its ${w.usable}, check ${bytes(w.checkBytes)}, suffix ${bytes(w.suffixBytes)}, ${bytes(w.bytesRead)} read by the follower`);
const tailsLine = (t) => `tail-first reads begun: ${t === null ? 'unread' : t}`;
const cpuLine = (c) => (c === null ? 'none' : `user ${ms1(c.userMs)}, system ${ms1(c.systemMs)} over ${ms1(c.ms)}, a ${c.load ? 'load' : 'read from nothing'}`);
const LOAD_FIELDS = [['ms', 'checkMs', 'suffixMs'], ['bytesRead', 'checkBytes', 'suffixBytes', 'prefixRowBytes']];
const CPU_FIELDS = ['userMs', 'systemMs', 'ms'];

function fastLoad(f) {
  if (f === undefined || f === null) return reading('fast load', ['the file holds no reopen of a disk session'], null, []);
  const why = [];
  const write = nil(f.write);
  const settled = nil(f.settled);
  const open = nil(f.open);
  const wake = nil(f.wake);
  const tails = nil(f.tails);
  if (open === null) why.push('the session was never reopened');
  else if (open.restarted) why.push(`the reopen's first attempt restarted (${open.restarted.join(', ')})`);
  else {
    const field = invalidField(open, 'the reopen', ['clickToFollowingMs']);
    if (field !== null) why.push(field);
  }
  if (write === null) why.push("no events checkpoint of the session was reported written before the reopen");
  else if (settled === null || (open !== null && settled.at > open.clickAt)) why.push("the store's writes were not confirmed settled before the reopen");
  if (wake === null) why.push('the reopen wrote no load entry: it was no load');
  else {
    const field = invalidField(wake, 'the load entry', ...LOAD_FIELDS);
    if (field !== null) why.push(field);
    else {
      if (open !== null && !within(wake.at, open)) why.push("the load entry falls outside the reopen's span");
      if (wake.cause !== 'fast') why.push(`the reopen was a load caused ${wake.cause}, not fast`);
      if (wake.usable !== 'window') why.push(`the load was timed to its ${wake.usable}, not its window's commit`);
      if (wake.checkBytes !== 0) why.push(`the load read ${wake.checkBytes} bytes to check its prefix`);
      if (wake.bytesRead !== wake.checkBytes + wake.suffixBytes) why.push(`the follower read ${wake.bytesRead - wake.checkBytes - wake.suffixBytes} bytes beyond its check and suffix: a forward read of the prefix`);
    }
  }
  if ((f.loads ?? 0) > 1) why.push(`the reopen has ${f.loads} load entries in its span, not exactly one`);
  if ((f.backfills ?? 0) > 0) why.push(`the reopen also read from nothing (${f.backfills} read-through${f.backfills === 1 ? '' : 's'} in its span)`);
  if (tails === null) why.push('whether a tail-first read began is unread (no engine host line on each side of the reopen)');
  else if (tails !== 0) why.push(`${tails} tail-first read${tails === 1 ? '' : 's'} began over the reopen`);
  const host = oneHost([['write entry', write], ['settle acknowledgement', settled], ['load entry', wake], ['tail counter', nil(f.tailsPid) === null ? null : { pid: f.tailsPid }]]);
  if (host !== null) why.push(host);
  const evidence = [write === null ? 'checkpoint: none written' : `checkpoint: events, written (encode ${ms1(write.encodeMs)}, write ${ms1(write.writeMs)}, ${bytes(write.bytes)})${settled === null ? ', writes never confirmed settled' : ', writes settled before the reopen'}`, openLine(f), wakeLine(wake), tailsLine(tails)];
  return reading('fast load', why, wake === null ? null : { usableMs: wake.ms, prefixRowBytes: wake.prefixRowBytes, checkBytes: wake.checkBytes, suffixBytes: wake.suffixBytes, clickToFollowingMs: open?.clickToFollowingMs ?? null }, evidence);
}

function cpuPerOpen(onSide, offSide) {
  if (onSide === undefined || onSide === null || offSide === undefined || offSide === null) return reading('CPU per open', ['the file holds no pair of reopens'], null, []);
  const why = [];
  const sideOf = (o) => ({ open: nil(o.open), cpu: nil(o.cpu), wake: nil(o.wake), backfill: nil(o.backfill), cpus: o.cpus ?? 0, loads: o.loads ?? 0, backfills: o.backfills ?? 0 });
  const on = { ...sideOf(onSide), write: nil(onSide.write), settled: nil(onSide.settled) };
  const off = { ...sideOf(offSide), switched: nil(offSide.switched) };
  const side = (o, name) => {
    if (o.open === null) why.push(`the store-${name} reopen was never made`);
    else if (o.open.restarted) why.push(`the store-${name} reopen restarted`);
    if (o.cpu === null) why.push(`the store-${name} reopen has no CPU entry`);
    else {
      const field = invalidField(o.cpu, `the store-${name} CPU entry`, CPU_FIELDS);
      if (field !== null) why.push(field);
      else if (o.cpus !== 1) why.push(`the store-${name} reopen has ${o.cpus} CPU entries in its span, not exactly one`);
      else if (o.open !== null && !within(o.cpu.at, o.open)) why.push(`the store-${name} CPU entry falls outside its reopen's span`);
    }
  };
  side(on, 'on');
  if (on.write === null || on.settled === null || (on.open !== null && on.settled.at > on.open.clickAt)) why.push("the store's writes were not confirmed settled before the store-on reopen");
  if (on.wake === null) why.push('the store-on reopen wrote no load entry: it is no load');
  else if (on.loads !== 1) why.push(`the store-on reopen has ${on.loads} load entries in its span, not exactly one`);
  else if (on.cpu !== null && on.cpu.load !== true) why.push('the store-on CPU entry is not a load');
  if (on.backfills > 0) why.push(`the store-on reopen also read from nothing (${on.backfills} read-through${on.backfills === 1 ? '' : 's'} in its span)`);
  side(off, 'off');
  if (off.switched === null) why.push('the store was never confirmed switched off');
  else if (off.open !== null && off.switched.at > off.open.clickAt) why.push('the store was confirmed off only after the store-off reopen began');
  if (off.wake !== null || off.loads > 0) why.push('the store-off reopen loaded a checkpoint');
  if (off.cpu !== null && off.cpu.load !== false) why.push('the store-off CPU entry is a load');
  if (off.backfill === null) why.push('the store-off reopen wrote no read-through: it read nothing from the start');
  else if (off.backfills !== 1) why.push(`the store-off reopen has ${off.backfills} read-throughs in its span, not exactly one`);
  else {
    const field = invalidField(off.backfill, 'the store-off read-through', ['ms']);
    if (field !== null) why.push(field);
  }
  // the switch and both opens on one host: a restart between them makes the pair two hosts' figures
  const host = oneHost([['store-on settle acknowledgement', on.settled], ['store-on load entry', on.wake], ['store-on CPU entry', on.cpu], ['store-off switch acknowledgement', off.switched], ['store-off read-through', off.backfill], ['store-off CPU entry', off.cpu]]);
  if (host !== null) why.push(host);
  const cpuMs = (c) => Math.round((c.userMs + c.systemMs) * 10) / 10;
  const evidence = [`store on: ${openLine(on)}; ${wakeLine(on.wake)}; CPU ${cpuLine(on.cpu)}`, `store off: ${openLine(off)}; ${off.wake === null ? 'no load entry' : 'a load entry'}; read-through ${off.backfill === null ? 'none' : `${measured(off.backfill.ms) ? off.backfill.ms : 'unread'} ms`}; CPU ${cpuLine(off.cpu)}`];
  const figures = why.length > 0 ? null : { onCpuMs: cpuMs(on.cpu), offCpuMs: cpuMs(off.cpu), ratio: cpuMs(on.cpu) > 0 ? Math.round((cpuMs(off.cpu) / cpuMs(on.cpu)) * 1_000) / 1_000 : null, onMs: on.cpu.ms, offMs: off.cpu.ms };
  return reading('CPU per open', why, figures, evidence);
}

function writeCost(writes) {
  const list = (writes ?? []).filter((w) => w !== null && typeof w === 'object');
  const evidence = list.map((w) => `${w.session} ${w.role}: encode ${ms1(w.encodeMs)} on the queue, write ${ms1(w.writeMs)} off it, ${bytes(w.bytes)}`);
  const field = list.map((w) => invalidField(w, 'a write entry', ['encodeMs', 'writeMs'], ['bytes'])).find((f) => f !== null) ?? null;
  return reading('write cost', list.length === 0 ? ['no checkpoint was reported written'] : field !== null ? [field] : [], { writes: list.length }, evidence);
}

/**
 * Acceptance 5's readings from a parsed followRelease.json, or null for a file with no `store` section (one written before
 * M4, or by a launch without the option). Each is `{ name, refused, figures, evidence }`: `refused` the first reason its
 * evidence does not hold, and then no figures; `evidence` the lines it rests on, printed either way.
 */
export function storeReading(followRelease) {
  const store = followRelease.store;
  if (store === undefined || store === null) return null;
  const readings = [checkedLoad(store.checkedLoad), storeOff(store.storeOff), fastLoad(store.fastLoad), cpuPerOpen(store.fastLoad, store.storeOffOpen), writeCost(store.writes)];
  return { error: store.error ?? null, readings, refused: readings.filter((r) => r.refused !== null).length };
}

const figureText = (r) => {
  const f = r.figures;
  if (r.name.startsWith('checked load')) return `check ${ms1(f.checkMs)} over ${size(f.checkBytes)}; suffix ${ms1(f.suffixMs)} over ${size(f.suffixBytes)}, exactly the bytes appended; prefix row reads ${size(f.prefixRowBytes)}; first usable result ${ms1(f.usableMs)} (its first ${f.usable}); click to live ${f.clickToLiveMs === null ? 'unread' : ms1(f.clickToLiveMs)}`;
  if (r.name.startsWith('store off')) return `a rebuild caused by eviction, ${f.readThroughMs} ms to read through, ${f.bytesRead === null ? 'bytes read unread' : `${size(f.bytesRead)} read`}`;
  if (r.name === 'fast load') return `no check, no forward read, no tail; prefix row reads ${size(f.prefixRowBytes)}; ${ms1(f.usableMs)} to its window's commit; ${f.clickToFollowingMs} ms from the click to following`;
  if (r.name === 'CPU per open') return `store on (a load) ${ms1(f.onCpuMs)} of CPU over ${ms1(f.onMs)}; store off (a read from nothing) ${ms1(f.offCpuMs)} over ${ms1(f.offMs)}; off ÷ on ${f.ratio === null ? 'unread' : f.ratio.toFixed(3)}`;
  return `${f.writes} checkpoint${f.writes === 1 ? '' : 's'} written`;
};

/** Acceptance 5's readings as the lines the CLI prints. */
export function storeLines(store) {
  if (store === null) return ['stored index (Acceptance 5): unread, the file has no store section'];
  const out = [];
  if (store.error !== null) out.push(`stored index (Acceptance 5): the step failed: ${store.error}`);
  for (const r of store.readings) {
    out.push(`stored index, ${r.name}: ${r.refused === null ? figureText(r) : `REFUSED: ${r.refused}`}`);
    for (const e of r.evidence) out.push(`  evidence: ${e}`);
  }
  out.push(`stored index (Acceptance 5): ${store.refused} of ${store.readings.length} readings refused`);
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
  // a file without the store section (written without the option, or before M4) prints as it did before
  const stored = storeReading(JSON.parse(readFileSync(file, 'utf8')));
  if (stored !== null) for (const line of storeLines(stored)) process.stdout.write(`${line}\n`);
  if (stored !== null && stored.refused > 0) process.exitCode = 1; // a refused reading is never a pass
}
