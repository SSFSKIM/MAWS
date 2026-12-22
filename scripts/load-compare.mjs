// The landing comparison's reader (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1's stop rule;
// Concrete Steps): `node scripts/load-compare.mjs <summary.json>` prints, for each primary sampled metric, window and
// process, the two base arms, the tested arm, the tolerance, the baseline's spread (`n/a` where it holds none) and the
// verdict, then the readings before `cool`'s collection with no verdict (DL-67), and nothing else. It exits 0 whatever the verdicts are: a sampled bound tight enough to mean something would flake on a shared machine, so the landing's reviewer
// reads them, and what fails a commit automatically is a count (M2's gate, the counted scene). An unreadable summary is a
// usage error (exit 2).
//
// The stop rule. For each metric in each window the tolerance is the greatest of the baseline's spread for it (the
// summary carries it from test/support/load.ts's LOAD_BASELINE; 0 for a metric that is pending there), the gap between the job's two
// base arms, and a floor below which the instrument cannot tell. `win`: the tested arm is better than both base arms and
// better than their mean by more than the tolerance. `flagged`: worse than both and worse than their mean by more than
// the tolerance; only the flagged window is run again (`e2e:load-ab-idle` or `e2e:load-ab-stream`) unless its reading
// depends on what ran before it (a flag in `cool` or the `floor`, or on a reading taken at the scene's end, P-mem and
// P-heap), which repeats the whole scene (`e2e:load-ab`). `same`: anything else. `void`: an arm's window failed a validity
// check or the machine's other work passed the limit in it, so it is run again and says nothing meanwhile. `unavailable`:
// an arm could not read the metric (a base without the probe reads only what the outside can see). `missing`: the base
// arms read a metric the tested arm did not, so the comparison has no tested reading for it. `probe`: a CPU row where any
// arm ran with the probe on, whose own cost (its loop histogram's 10 ms timer, its counters) lands in that arm's CPU even
// when every arm carries it (DL-54): the row prints its readings and why, and gives no verdict. An A/B/A runs every arm
// without the probe (probeOffReason), so only an older summary prints one.
//
// Under the table, only when an arm did any, what each arm did about the machine's other work (DL-65): each wait for
// quiet (before its launch, its build or a take of `stream.burst`) and each take set aside for a retake. The verdicts are
// the kept takes' and do not change; the lines say where an arm's history differs from another's.
//
// P-mem and P-heap compare the rows read after `cool`'s collection pass (DL-67: `mem.<process>.collected`,
// `heap.renderer.collected`), where a process's footprint follows what it still holds rather than whether V8 happened to
// release pages before the end. The rows read before it (`mem.<process>` at `cool`'s last regular sample,
// `heap.renderer` at its end edge) print after them as information, `mem.last` and `heap.last`, with no verdict. Under
// the table, only when the pass collected less than it read, each process whose `.collected` row is null, and why.
//
// The verdict is exported for test/support/load.ts, which re-exports it (Interfaces §B); the summary's shape is that
// file's LoadSummary, with `baseline.spreads` keyed `<window>/<metric>`.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import process from 'node:process';

// The floors, by metric family: CPU seconds per minute, MiB, ms of frame p95, ms of long-task total, ms of tab switch;
// one long task for their count, the smallest step a count can move.
const FLOORS = [
  [/^cpu\./, 0.3],
  [/^mem\./, 5],
  [/^heap\./, 5],
  [/^frame\.p95$/, 2],
  [/^longtasks\.ms$/, 50],
  [/^longtasks\.count$/, 1],
  [/^switch\.median$/, 20],
];

export function floorOf(metric) {
  const found = FLOORS.find(([pattern]) => pattern.test(metric));
  if (!found) throw new Error(`no floor for ${metric}`);
  return found[1];
}

/** The stop rule's verdict for one metric in one window (Design §1). */
export function verdict({ a1, a2, b, better, baselineSpread, floor }) {
  const tolerance = Math.max(baselineSpread, Math.abs(a1 - a2), floor);
  const mean = (a1 + a2) / 2;
  const gain = better === 'lower' ? mean - b : b - mean; // positive: the tested arm is better
  const beatsBoth = better === 'lower' ? b < Math.min(a1, a2) : b > Math.max(a1, a2);
  const losesBoth = better === 'lower' ? b > Math.max(a1, a2) : b < Math.min(a1, a2);
  const v = beatsBoth && gain > tolerance ? 'win' : losesBoth && -gain > tolerance ? 'flagged' : 'same';
  return { verdict: v, tolerance };
}

const IDLE_WINDOWS = new Set(['settle', 'idle', 'idle.panel-hidden']);
const STREAM_WINDOWS = new Set(['stream', 'stream.burst', 'stream.board', 'stream.window-hidden']);
const AT_THE_END = /^(mem|heap)\./; // read at the scene's end: what ran before decides them

/** The group that repeats a flag in `window` on `metric`. */
export function repeatGroupOf(window, metric) {
  if (AT_THE_END.test(metric)) return 'e2e:load-ab';
  if (IDLE_WINDOWS.has(window)) return 'e2e:load-ab-idle';
  if (STREAM_WINDOWS.has(window)) return 'e2e:load-ab-stream';
  return 'e2e:load-ab'; // `cool`, and the `floor`, which no partial scene holds
}

// The primary sampled metrics (Design §1's table), in the order they print, each with its windows and the metrics of a
// window it reads; every one is better lower.
export const PRIMARY = [
  { id: 'P-idle', windows: ['idle', 'cool'], metric: /^cpu\./ },
  { id: 'P-stream', windows: ['stream'], metric: /^cpu\./ },
  { id: 'P-mem', windows: ['cool'], metric: /^mem\..+\.collected$/ },
  { id: 'P-heap', windows: ['cool'], metric: /^heap\.renderer\.collected$/ },
  { id: 'P-jank', windows: ['stream'], metric: /^longtasks\.(count|ms)$/ },
  { id: 'P-jank', windows: ['stream.burst'], metric: /^frame\.p95$/ },
  { id: 'P-switch', windows: ['stream'], metric: /^switch\.median$/ },
];

// The rows read before `cool`'s collection pass (DL-67), printed after the primary ones as information, with no verdict:
// they still show a large change in what the processes hold before any collection, which a person's machine does see.
export const INFORMATION = [
  { id: 'mem.last', windows: ['cool'], metric: /^mem\.(?!.+\.collected$)/ },
  { id: 'heap.last', windows: ['cool'], metric: /^heap\.renderer$/ },
];

// The metrics the probe's own work lands in: an arm that ran it reads its cost there (DL-54)
const PROBE_COSTS = /^cpu\./;

// The process a metric names: what follows its family for CPU and memory, less the `.collected` its id already says; the
// renderer for the renderer's own readings.
const processOf = (metric) => (/^(cpu|mem)\./.test(metric) ? metric.slice(metric.indexOf('.') + 1).replace(/\.collected$/, '') : 'renderer');

/**
 * The comparison's rows: for an A/B/A (arms base, head, base in run order) each primary metric's three readings, its
 * tolerance and verdict; for a single run its readings alone. Every metric any arm read in the window has its row, so a
 * metric the tested arm lacks prints as `missing` rather than dropping out; a void window keeps its reasons even when
 * it holds no reading of the metric at all (a window with no CPU reading has no CPU metrics).
 */
export function compare(summary) {
  const arms = [...summary.arms].sort((x, y) => x.order - y.order);
  const single = arms.length === 1;
  if (!single && (arms.length !== 3 || arms[0].build !== 'base' || arms[1].build !== 'head' || arms[2].build !== 'base')) throw new Error(`an A/B/A has arms base, head, base in run order; this summary has ${arms.map((a) => a.build).join(', ')}`);
  const [first, head, last] = single ? [null, arms[0], null] : arms;
  const spreads = summary.baseline?.spreads ?? {};
  const rows = [];
  const voids = new Map(); // window: the first primary metric naming it, and why it is void
  for (const { id, windows, metric: pattern, info } of [...PRIMARY, ...INFORMATION.map((entry) => ({ ...entry, info: true }))]) {
    for (const name of windows) {
      if (!arms.some((arm) => arm.windows[name])) continue;
      const reasons = arms.flatMap((arm, i) => {
        const w = arm.windows[name];
        const label = single ? '' : `${ARM_LABELS[i]}: `;
        return w?.valid === false ? (w.void.length > 0 ? w.void : ['invalid']).map((why) => `${label}${why}`) : [];
      });
      if (reasons.length > 0 && !voids.has(name)) voids.set(name, { id, reasons });
      const units = new Map();
      for (const arm of arms) for (const [metric, { unit }] of Object.entries(arm.windows[name]?.metrics ?? {})) if (pattern.test(metric) && !units.has(metric)) units.set(metric, unit);
      for (const [metric, unit] of units) {
        const read = (arm) => arm?.windows[name]?.metrics[metric]?.value ?? null;
        const row = { id, window: name, metric, process: processOf(metric), unit, a1: read(first), a2: read(last), b: read(head) };
        if (single) {
          rows.push(reasons.length > 0 ? { ...row, reasons } : row);
          continue;
        }
        if (reasons.length > 0) {
          rows.push({ ...row, verdict: 'void', reasons });
          continue;
        }
        if (!(metric in (head.windows[name]?.metrics ?? {}))) {
          rows.push({ ...row, verdict: 'missing' });
          continue;
        }
        if (row.a1 === null || row.a2 === null || row.b === null) {
          rows.push({ ...row, verdict: 'unavailable' });
          continue;
        }
        if (info) {
          rows.push({ ...row, verdict: 'info' });
          continue;
        }
        const probed = arms.flatMap((arm, i) => (arm.probe ? [ARM_LABELS[i]] : []));
        if (PROBE_COSTS.test(metric) && probed.length > 0) {
          rows.push({ ...row, verdict: 'probe', reasons: [`${probed.join(', ')} ran with the probe on, whose own cost is in ${probed.length === 1 ? 'its' : 'their'} CPU (DL-54)`] });
          continue;
        }
        const spread = spreads[`${name}/${metric}`] ?? null; // null: the baseline has none for it (pending), which the rule reads as 0
        const judged = verdict({ a1: row.a1, a2: row.a2, b: row.b, better: 'lower', baselineSpread: spread ?? 0, floor: floorOf(metric) });
        rows.push({ ...row, ...judged, spread, ...(judged.verdict === 'flagged' && { repeat: repeatGroupOf(name, metric) }) });
      }
    }
  }
  // a void window no row printed (no arm read a primary metric there, as in a window with no CPU reading): one row for
  // its reasons, so they are not lost
  for (const [name, { id, reasons }] of voids) if (!rows.some((r) => r.window === name)) rows.push({ id, window: name, metric: null, process: '-', unit: '', a1: null, a2: null, b: null, ...(single ? {} : { verdict: 'void' }), reasons });
  return rows;
}

const ARM_LABELS = ['A1', 'head', 'A2'];
const number = (value, unit) => (value === null || value === undefined ? 'n/a' : unit === 's/min' ? value.toFixed(2) : String(Math.round(value)));
const short = (sha) => (sha ? sha.slice(0, 8) : 'unknown');

/** The printed table: a header line, then one line per row. */
export function lines(summary) {
  const arms = [...summary.arms].sort((x, y) => x.order - y.order);
  const { sessions, tabs, profile, build } = summary.variant;
  const variant = `variant ${sessions}x${tabs} profile ${profile} ${build}`;
  const header = arms.length === 1 ? `load-compare  single run  head ${short(arms[0].product)}  ${variant}` : `load-compare  base ${short(arms[0].product)} (A1, A2)  head ${short(arms[1].product)} (B)  ${variant}`;
  const out = [header];
  for (const row of compare(summary)) {
    const lead = `${row.id.padEnd(10)}${row.window.padEnd(22)}${row.process.padEnd(14)}${row.unit.padEnd(6)}`;
    if (!('verdict' in row)) {
      out.push(`${lead}${number(row.b, row.unit).padStart(8)}${row.reasons ? `  void  ${row.reasons.join('; ')}` : ''}`);
      continue;
    }
    const cells = [row.a1, row.a2, row.b].map((v) => number(v, row.unit).padStart(9)).join('');
    const tail = row.verdict === 'void' ? `void  ${row.reasons.join('; ')}` : row.verdict === 'info' ? 'info  read before the collection: no verdict (DL-67)' : row.verdict === 'probe' ? `no verdict  ${row.reasons.join('; ')}` : row.verdict === 'unavailable' ? 'unavailable' : row.verdict === 'missing' ? 'missing  head did not read it' : `${`tol ${number(row.tolerance, row.unit)}`.padEnd(10)}${`spread ${number(row.spread, row.unit)}`.padEnd(13)}${row.verdict}${row.repeat ? `  repeat ${row.repeat}` : ''}`;
    out.push(`${lead}${cells}  ${tail}`);
  }
  return [...out, ...events(summary), ...uncollected(summary)];
}

/**
 * Each process `cool`'s collection pass read and did not collect (DL-67), whose `.collected` row, and its sum's, is null
 * in that arm: a heading, then one line each, arms in run order; nothing when every arm collected all it read.
 */
export function uncollected(summary) {
  const arms = [...summary.arms].sort((x, y) => x.order - y.order);
  const out = [];
  arms.forEach((arm, i) => {
    const label = (arms.length === 1 ? 'arm' : ARM_LABELS[i]).padEnd(6);
    for (const { role, pid, why } of arm.collection?.missed ?? []) out.push(`${label}${`${role} ${pid}`.padEnd(30)}${why}`);
  });
  return out.length === 0 ? [] : ['processes cool’s collection did not reach, whose .collected rows read null (DL-67)', ...out];
}

const duration = (ms) => (ms < 90_000 ? `${Math.round(ms / 1_000)} s` : `${(ms / 60_000).toFixed(1)} min`);
const coresOf = (cores) => (cores === null || cores === undefined ? 'no reading' : `${cores.toFixed(1)} cores`);

/**
 * What each arm did about the machine's other work (DL-65): a heading, then one line a wait or a take set aside, each
 * arm's in the order they happened, arms in run order; nothing when no arm did either. A take set aside stays in the
 * scene: its row stays mounted while the retake reads, and that arm's `cool` (P-idle, P-mem, P-heap) follows one more
 * burst turn than another arm's.
 */
export function events(summary) {
  const arms = [...summary.arms].sort((x, y) => x.order - y.order);
  const out = [];
  arms.forEach((arm, i) => {
    const label = (arms.length === 1 ? 'arm' : ARM_LABELS[i]).padEnd(6);
    const happened = [
      ...(arm.waits ?? []).map((w) => ({ at: w.at, line: `${`before ${w.before}${w.take > 1 ? ' (retake)' : ''}`.padEnd(30)}waited ${duration(w.ms)}: other work ${coresOf(w.cores)}, then ${coresOf(w.after)}${w.quiet ? '' : '; it ran out at its bound'}` })),
      ...(arm.retakes ?? []).map((r) => ({ at: r.from, line: `${r.window.padEnd(30)}retaken: other work ${coresOf(r.cores)} in the take set aside${r.streams && !r.streams.ok ? ` (its streams: ${r.streams.detail})` : ''}; its kept take read with that take’s large row still mounted, and this arm’s cool follows one more burst turn: weigh a flag in its cool (P-idle, P-mem, P-heap) with that` })),
    ].sort((x, y) => x.at - y.at);
    for (const { line } of happened) out.push(`${label}${line}`);
  });
  return out.length === 0 ? [] : ['waits and retakes for the machine’s other work (DL-65)', ...out];
}

// The e2e spec imports this file through Playwright's CommonJS transform, where import.meta is not allowed, so the CLI
// check reads the script's name (as scripts/resume-times.mjs does).
if (process.argv[1] !== undefined && basename(process.argv[1]) === 'load-compare.mjs') {
  const file = process.argv[2];
  let summary;
  try {
    if (!file) throw new Error('usage: node scripts/load-compare.mjs <summary.json>');
    summary = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    process.stderr.write(`load-compare: ${error.message}\n`);
    process.exit(2);
  }
  for (const line of lines(summary)) process.stdout.write(`${line}\n`);
}
