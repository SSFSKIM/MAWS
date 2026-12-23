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
import { z } from 'zod';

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
  const store = followRelease.store ?? null;
  const writes = store === null ? null : Array.isArray(store.writes) ? store.writes : [];
  const encodeOf = (i) => {
    const w = writes.find((x) => x !== null && typeof x === 'object' && x.session === `disk-${i + 1}` && x.role === 'events');
    return w !== undefined && typeof w.encodeMs === 'number' && Number.isFinite(w.encodeMs) && w.encodeMs >= 0 ? w.encodeMs : null;
  };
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
//
// One strict schema for the whole `store` section, checked before any reading's rules run: each reading parses its own
// part, and a part that fails refuses that reading, naming the path that failed. Every witness a reading uses is
// required (null only where the rule expects an absence, and then the rule refuses its presence); every pid is a positive
// integer, every `at` a finite timestamp, every count an explicit integer, every byte count a nonnegative integer,
// every measurement a finite nonnegative number. The rules below then assume the shapes.

const SLACK_MS = 50; // two processes' clocks, as load-release.ts reads them
const pid = z.number().int().positive();
const at = z.number().int().positive(); // ms since the epoch
const msOf = z.number().finite().nonnegative();
const bytesOf = z.number().int().nonnegative();
const countOf = z.number().int().nonnegative();
const writeEntry = z.object({ at, encodeMs: msOf, writeMs: msOf, bytes: bytesOf, pid }).strip();
const ack = z.object({ at, pid }).strip();
const evicted = z.object({ at, bytes: bytesOf, quietMs: msOf, pid }).strip();
const loadFigures = z.object({ cause: z.enum(['fast', 'checked']), usable: z.enum(['window', 'answer', 'prime']), checkMs: msOf, checkBytes: bytesOf, suffixMs: msOf, suffixBytes: bytesOf, prefixRowBytes: bytesOf }).strip();
const loadWake = loadFigures.extend({ at, ms: msOf, bytesRead: bytesOf, pid }).strip();
const opened = z.object({ clickAt: at, followingAt: at, clickToFollowingMs: msOf, restarted: z.array(z.string()).nullable() }).strip();
const cpuEntry = z.object({ at, ms: msOf, userMs: msOf, systemMs: msOf, load: z.boolean(), pid }).strip();
const readThrough = z.object({ at, ms: msOf, bytesRead: bytesOf, pid }).strip();
const counts = { loads: countOf, backfills: countOf, cpus: countOf };
const SCHEMA = {
  checkedLoad: z.object({
    cycle: countOf, invalid: z.string().nullable(), write: writeEntry, settled: ack,
    append: z.object({ at, bytes: bytesOf, sizeBefore: bytesOf, sizeAfter: bytesOf }).strip(), eviction: evicted,
    clickAt: at, clickToLiveMs: msOf,
    back: z.object({ how: z.string(), cause: z.string().nullable(), at, ms: msOf, bytesRead: bytesOf, pid, load: loadFigures.optional() }).strip(),
    releasedPid: pid,
  }).strip(),
  storeOff: z.object({
    cycle: countOf, invalid: z.string().nullable(), switched: ack, eviction: evicted, clickAt: at,
    back: z.object({ how: z.string(), cause: z.string().nullable(), ms: msOf, bytesRead: bytesOf, pid }).strip(), releasedPid: pid,
  }).strip(),
  fastLoad: z.object({ write: writeEntry, settled: ack, open: opened, wake: loadWake, backfill: readThrough.nullable(), ...counts, tails: countOf, tailsPid: pid, cpu: cpuEntry.nullable() }).strip(),
  // the CPU reading's two sides: the store-on reopen's witnesses (its write and settle too), the store-off one's
  cpu: z.object({
    on: z.object({ write: writeEntry, settled: ack, open: opened, wake: loadWake, backfill: readThrough.nullable(), cpu: cpuEntry, ...counts }).strip(),
    off: z.object({ switched: ack, open: opened, wake: loadWake.nullable(), backfill: readThrough, cpu: cpuEntry, ...counts }).strip(),
  }).strip(),
  writes: z.array(z.object({ session: z.string(), role: z.enum(['history', 'events']), at, encodeMs: msOf, writeMs: msOf, bytes: bytesOf, pid }).strip()).min(1),
};

/** `value` parsed against `schema`, or the refusal naming the first path that failed (under `store.<root>`). */
function parsed(schema, value, root) {
  const result = schema.safeParse(value);
  if (result.success) return { data: result.data, refusal: null, issues: [] };
  const issues = result.error.issues.map((issue) => `${['store', ...root, ...issue.path].join('.')}: ${issue.message.replace('received undefined', 'absent')}`);
  return { data: null, refusal: `incomplete evidence at ${issues[0]}`, issues };
}
const reading = (name, refusals, figures, evidence) => ({ name, refused: refusals.length === 0 ? null : refusals[0], figures: refusals.length === 0 ? figures : null, evidence });
const incomplete = (name, p) => reading(name, [p.refusal], null, p.issues.slice(0, 5).map((issue) => `incomplete: ${issue}`));
const within = (t, open) => t >= open.clickAt - SLACK_MS && t <= open.followingAt;
const ms1 = (v) => `${(Math.round(v * 10) / 10).toFixed(1)} ms`;
const secs = (v) => `${(v / 1_000).toFixed(1)} s`;
/** Every witness a reading rests on from one engine host (each present, the schema has seen to that). */
function oneHost(pids) {
  const distinct = [...new Set(pids)];
  return distinct.length > 1 ? `its entries come from more than one engine host (pids ${distinct.join(', ')})` : null;
}
/** The witnesses' moments in the order the step makes them, each a [name, at]; a refusal for the first out of order. */
function inOrder(moments) {
  for (let i = 1; i < moments.length; i += 1) {
    const [before, a] = moments[i - 1];
    const [after, b] = moments[i];
    if (b < a) return `the ${after} (at ${b}) comes before the ${before} (at ${a})`;
  }
  return null;
}

function checkedLoad(raw) {
  const p = parsed(SCHEMA.checkedLoad, raw, ['checkedLoad']);
  if (p.data === null) return incomplete('checked load', p);
  const c = p.data;
  const { write, settled, append, eviction, back } = c;
  const load = back.load ?? null;
  const why = [];
  if (c.invalid !== null) why.push(`the cycle is invalid: ${c.invalid}`);
  const order = inOrder([['checkpoint write', write.at], ['settle acknowledgement', settled.at], ['append', append.at], ['click', c.clickAt]]) ?? (eviction.at > append.at ? `the append (at ${append.at}) comes before the eviction (at ${eviction.at})` : null);
  if (order !== null) why.push(order);
  if (append.bytes === 0) why.push('the append was empty');
  else if (append.sizeAfter - append.sizeBefore !== append.bytes) why.push(`the file grew by ${append.sizeAfter - append.sizeBefore} bytes, not the ${append.bytes} appended`);
  if (back.how !== 'load') why.push(`the switch back was ${back.how} (cause ${back.cause ?? 'none named'}), not a load`);
  else if (back.cause !== 'checked') why.push(`the switch back was a load caused ${back.cause}, not checked: the prefix was not checked against the grown file`);
  else if (load === null) why.push('incomplete evidence at store.checkedLoad.back.load: the load entry carries none of its figures');
  else {
    if (back.at < c.clickAt - SLACK_MS) why.push(`the load (at ${back.at}) began before the click (at ${c.clickAt})`);
    if (load.usable !== 'answer' && load.usable !== 'prime') why.push(`the history follow's first usable result was a ${load.usable}, not its first complete answer`);
    if (load.suffixBytes !== append.bytes) why.push(`the load parsed ${load.suffixBytes} bytes past its checkpoint, not exactly the ${append.bytes} appended`);
    if (load.checkBytes !== append.sizeBefore) why.push(`the check read ${load.checkBytes} bytes, not the whole stored prefix (${append.sizeBefore} before the append)`);
    if (back.bytesRead !== load.checkBytes + load.suffixBytes) why.push(`the follower read ${back.bytesRead} bytes, not its check and suffix (${load.checkBytes + load.suffixBytes})`);
  }
  const host = oneHost([write.pid, settled.pid, eviction.pid, back.pid, c.releasedPid]);
  if (host !== null) why.push(host);
  const evidence = [
    `checkpoint: history, written (encode ${ms1(write.encodeMs)}, write ${ms1(write.writeMs)}, ${size(write.bytes)}), writes settled ${secs(settled.at - write.at)} after`,
    `append: ${size(append.bytes)} onto ${size(append.sizeBefore)}, ${secs(append.at - settled.at)} after the writes settled`,
    `eviction: ${size(eviction.bytes)} freed, then ${secs(eviction.quietMs)} of quiet`,
    `switch back: ${back.how}${back.cause === null ? '' : ` (${back.cause})`}, ${size(back.bytesRead)} read, pid ${back.pid}${load === null ? '' : `, usable as its first ${load.usable}`}`,
  ];
  const figures = load === null ? null : { checkMs: load.checkMs, checkBytes: load.checkBytes, suffixMs: load.suffixMs, suffixBytes: load.suffixBytes, prefixRowBytes: load.prefixRowBytes, usableMs: back.ms, usable: load.usable, clickToLiveMs: c.clickToLiveMs };
  return reading(`checked load (cycle ${c.cycle})`, why, figures, evidence);
}

function storeOff(raw) {
  const p = parsed(SCHEMA.storeOff, raw, ['storeOff']);
  if (p.data === null) return incomplete('store off', p);
  const c = p.data;
  const why = [];
  if (c.invalid !== null) why.push(`the cycle is invalid: ${c.invalid}`);
  const order = inOrder([['switch acknowledgement', c.switched.at], ['eviction', c.eviction.at], ['click', c.clickAt]]);
  if (order !== null) why.push(order);
  if (c.back.how !== 'rebuild' || c.back.cause !== 'eviction') why.push(`the switch back was ${c.back.how} (cause ${c.back.cause ?? 'none named'}), not a rebuild caused by eviction`);
  const host = oneHost([c.switched.pid, c.eviction.pid, c.back.pid, c.releasedPid]);
  if (host !== null) why.push(host);
  const evidence = ['switch: acknowledged off before the click', `switch back: ${c.back.how}${c.back.cause === null ? '' : ` (${c.back.cause})`}, ${size(c.back.bytesRead)} read`];
  return reading(`store off (cycle ${c.cycle})`, why, { readThroughMs: c.back.ms, bytesRead: c.back.bytesRead }, evidence);
}

const openLine = (o) => `open: ${o.open.clickToFollowingMs} ms from the click to following${o.open.restarted ? `, restarted (${o.open.restarted.join(', ')})` : ''}`;
const wakeLine = (w) => (w === null ? 'load entry: none' : `load entry: ${w.cause}, usable as its ${w.usable}, check ${size(w.checkBytes)}, suffix ${size(w.suffixBytes)}, ${size(w.bytesRead)} read by the follower`);
const cpuLine = (c) => `user ${ms1(c.userMs)}, system ${ms1(c.systemMs)} over ${ms1(c.ms)}, a ${c.load ? 'load' : 'read from nothing'}`;
/** A reopen's attempts: exactly `loads` load entries and `backfills` read-throughs in its span, and one CPU entry. */
function attempts(o, name, expected) {
  const why = [];
  if (o.loads !== expected.loads) why.push(`the ${name} has ${o.loads} load entr${o.loads === 1 ? 'y' : 'ies'} in its span, not ${expected.loads === 1 ? 'exactly one' : 'none'}`);
  if (o.backfills !== expected.backfills) why.push(expected.backfills === 0 ? `the ${name} also read from nothing (${o.backfills} read-through${o.backfills === 1 ? '' : 's'} in its span)` : `the ${name} has ${o.backfills} read-throughs in its span, not exactly one`);
  // the entry and the count come from the same list, so an entry beside a count of none contradicts itself
  if (expected.backfills === 0 && o.backfill != null) why.push(`the ${name} carries a read-through entry beside a count of none`);
  if (expected.cpus !== undefined && o.cpus !== expected.cpus) why.push(`the ${name} has ${o.cpus} CPU entries in its span, not exactly one`);
  return why;
}

function fastLoad(raw) {
  const p = parsed(SCHEMA.fastLoad, raw, ['fastLoad']);
  if (p.data === null) return incomplete('fast load', p);
  const f = p.data;
  const { write, settled, open, wake } = f;
  const why = [];
  if (open.restarted) why.push(`the reopen's first attempt restarted (${open.restarted.join(', ')})`);
  const order = inOrder([['checkpoint write', write.at], ['settle acknowledgement', settled.at], ['reopen click', open.clickAt], ['following', open.followingAt]]);
  if (order !== null) why.push(order);
  why.push(...attempts(f, 'reopen', { loads: 1, backfills: 0 }));
  if (!within(wake.at, open)) why.push("the load entry falls outside the reopen's span");
  if (wake.cause !== 'fast') why.push(`the reopen was a load caused ${wake.cause}, not fast`);
  if (wake.usable !== 'window') why.push(`the load was timed to its ${wake.usable}, not its window's commit`);
  if (wake.checkBytes !== 0) why.push(`the load read ${wake.checkBytes} bytes to check its prefix`);
  if (wake.bytesRead !== wake.checkBytes + wake.suffixBytes) why.push(`the follower read ${wake.bytesRead - wake.checkBytes - wake.suffixBytes} bytes beyond its check and suffix: a forward read of the prefix`);
  if (f.tails !== 0) why.push(`${f.tails} tail-first read${f.tails === 1 ? '' : 's'} began over the reopen`);
  const host = oneHost([write.pid, settled.pid, wake.pid, f.tailsPid]);
  if (host !== null) why.push(host);
  const evidence = [`checkpoint: events, written (encode ${ms1(write.encodeMs)}, write ${ms1(write.writeMs)}, ${size(write.bytes)}), writes settled before the reopen`, openLine(f), wakeLine(wake), `tail-first reads begun: ${f.tails}`];
  return reading('fast load', why, { usableMs: wake.ms, prefixRowBytes: wake.prefixRowBytes, checkBytes: wake.checkBytes, suffixBytes: wake.suffixBytes, clickToFollowingMs: open.clickToFollowingMs }, evidence);
}

function cpuPerOpen(onSide, offSide) {
  if (onSide === undefined || onSide === null || offSide === undefined || offSide === null) return reading('CPU per open', ['the file holds no pair of reopens'], null, []);
  const p = parsed(SCHEMA.cpu, { on: onSide, off: offSide }, []);
  if (p.data === null) return incomplete('CPU per open', { ...p, refusal: p.refusal.replace('store.on.', 'store.fastLoad.').replace('store.off.', 'store.storeOffOpen.'), issues: p.issues.map((i) => i.replace('store.on.', 'store.fastLoad.').replace('store.off.', 'store.storeOffOpen.')) });
  const { on, off } = p.data;
  const why = [];
  for (const [o, name] of [[on, 'store-on reopen'], [off, 'store-off reopen']]) if (o.open.restarted) why.push(`the ${name} restarted`);
  const order = inOrder([['checkpoint write', on.write.at], ['settle acknowledgement', on.settled.at], ['store-on click', on.open.clickAt], ['store-on following', on.open.followingAt], ['off acknowledgement', off.switched.at], ['store-off click', off.open.clickAt], ['store-off following', off.open.followingAt]]);
  if (order !== null) why.push(order);
  why.push(...attempts(on, 'store-on reopen', { loads: 1, backfills: 0, cpus: 1 }));
  why.push(...attempts(off, 'store-off reopen', { loads: 0, backfills: 1, cpus: 1 }));
  if (off.wake !== null) why.push('the store-off reopen loaded a checkpoint');
  if (!within(on.cpu.at, on.open)) why.push("the store-on CPU entry falls outside its reopen's span");
  if (!within(off.cpu.at, off.open)) why.push("the store-off CPU entry falls outside its reopen's span");
  if (on.cpu.load !== true) why.push('the store-on CPU entry is not a load');
  if (off.cpu.load !== false) why.push('the store-off CPU entry is a load');
  // the checkpoint, the switches and both opens on one host: a restart between them makes the pair two hosts' figures
  const host = oneHost([on.write.pid, on.settled.pid, on.wake.pid, on.cpu.pid, off.switched.pid, off.backfill.pid, off.cpu.pid]);
  if (host !== null) why.push(host);
  const cpuMs = (c) => Math.round((c.userMs + c.systemMs) * 10) / 10;
  const evidence = [`store on: ${openLine(on)}; ${wakeLine(on.wake)}; CPU ${cpuLine(on.cpu)}`, `store off: ${openLine(off)}; ${off.wake === null ? 'no load entry' : 'a load entry'}; read-through ${off.backfill.ms} ms; CPU ${cpuLine(off.cpu)}`];
  const figures = { onCpuMs: cpuMs(on.cpu), offCpuMs: cpuMs(off.cpu), ratio: cpuMs(on.cpu) > 0 ? Math.round((cpuMs(off.cpu) / cpuMs(on.cpu)) * 1_000) / 1_000 : null, onMs: on.cpu.ms, offMs: off.cpu.ms };
  return reading('CPU per open', why, figures, evidence);
}

function writeCost(raw) {
  const p = parsed(SCHEMA.writes, raw, ['writes']);
  if (p.data === null) return incomplete('write cost', p);
  const evidence = p.data.map((w) => `${w.session} ${w.role}: encode ${ms1(w.encodeMs)} on the queue, write ${ms1(w.writeMs)} off it, ${size(w.bytes)}`);
  return reading('write cost', [], { writes: p.data.length }, evidence);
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
