// LOAD_BASELINE's `.collected` entries and DL-67's bar from one A/B/A of a build against itself
// (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-66, DL-67):
// `node scripts/load-baseline.mjs <summary.json> --run <run id> [--metrics <regex>]`.
//
// Two parts, kept apart. Exploring: the readings of every metric whose `<window>/<metric>` key the pattern matches (by
// default DL-67's `cool` rows read after its collection), one value per arm in run order with the spread, and no
// verdict, for any summary. Certifying: only a summary that is DL-67's run, three arms in base, head, base order, every
// one without the probe, all of one source tree (each arm's recorded `tree`, so the gate's own commit over the tested one
// counts as the same), and `cool` valid in each, gives the entries LOAD_BASELINE holds for every `.collected` row (median,
// min and max over the arms, the unit, and `from`, the run), ready to paste, and the bar: identical arms agree within
// BAR_MIB on every `cool/mem.*.collected` row the arms read, whatever `--metrics` names. Any other summary prints why it
// is not that run, no entries and no verdict, and exits 1. A key an arm read none of is pending, never a spread of the
// rest, and so is a row LOAD_BASELINE holds that no arm read at all (EXPECTED_COLLECTED): the bar counts both as missed.
// An unreadable summary or a missing `--run` is a usage error (exit 2).
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

export const COLLECTED_KEYS = /^cool\/(mem\..+|heap\.renderer)\.collected$/;
export const BAR_KEYS = /^cool\/mem\..+\.collected$/;
export const BAR_MIB = 30;
// The `.collected` rows LOAD_BASELINE holds (test/support/load.ts; load-baseline.test.mjs keeps the two alike): a role the
// collection's last listing missed in every arm emits no row, so the bar would otherwise pass without it
export const EXPECTED_COLLECTED = ['cool/heap.renderer.collected', ...['engine-host', 'gpu', 'main', 'maws', 'mawsd', 'pty-host', 'renderer', 'session-host', 'tab', 'tabs', 'utility'].map((role) => `cool/mem.${role}.collected`)].sort();

const round = (value) => Math.round(value * 1e4) / 1e4;
const medianOf = (values) => {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const armsOf = (summary) => [...summary.arms].sort((x, y) => x.order - y.order);
const splitKey = (key) => [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];

/** The keys any arm read that `pattern` matches, in order, each with its arms' values (null: unread) and its unit. */
export function readingsOf(summary, pattern) {
  const arms = armsOf(summary);
  const keys = new Set();
  for (const arm of arms) for (const [window, w] of Object.entries(arm.windows)) for (const metric of Object.keys(w.metrics)) if (pattern.test(`${window}/${metric}`)) keys.add(`${window}/${metric}`);
  return [...keys].sort().map((key) => {
    const [window, metric] = splitKey(key);
    const read = arms.map((arm) => arm.windows[window]?.metrics[metric] ?? null);
    return { key, values: read.map((m) => (m === null || m.value === null || m.value === undefined ? null : m.value)), unit: read.find((m) => m !== null)?.unit ?? '' };
  });
}

/** Why `summary` is not DL-67's run, an A/B/A of one source tree with no probe and `cool` valid; none when it is. */
export function notCertified(summary) {
  const arms = armsOf(summary);
  const why = [];
  const builds = arms.map((arm) => arm.build).join(', ');
  if (arms.length !== 3 || builds !== 'base, head, base') why.push(`not an A/B/A: ${arms.length} arm${arms.length === 1 ? '' : 's'} (${builds})`);
  const probed = arms.filter((arm) => arm.probe !== false);
  if (probed.length > 0) why.push(`arm ${probed.map((arm) => arm.order).join(', ')} ran with the probe on`);
  const trees = arms.map((arm) => arm.tree);
  if (trees.some((tree) => typeof tree !== 'string')) why.push('an arm records no source tree, so the arms cannot be shown to run one build');
  else if (new Set(trees).size > 1) why.push(`the arms ran different source trees (${[...new Set(trees)].map((tree) => tree.slice(0, 8)).join(', ')}), not a build against itself`);
  for (const arm of arms) {
    const cool = arm.windows.cool;
    if (cool === undefined) why.push(`arm ${arm.order} (${arm.build}) has no cool window`);
    else if (cool.valid === false) why.push(`arm ${arm.order} (${arm.build}): cool void: ${(cool.void ?? []).join('; ') || 'invalid'}`);
  }
  return why;
}

/**
 * What the tool prints from: the pattern's readings; why the summary is not DL-67's run; and, only when it is, the
 * `.collected` entries (`{ key, entry, spread }`, or `{ key, pending }` when an arm read none), the run they came from,
 * and the bar over every `cool/mem.*.collected` row.
 */
export function baselineEntries(summary, { run, pattern = COLLECTED_KEYS }) {
  const explored = readingsOf(summary, pattern);
  const reasons = notCertified(summary);
  if (reasons.length > 0) return { explored, reasons, from: null, entries: [], bar: null };
  const arms = armsOf(summary);
  const from = { commit: arms[0].product, runs: arms.map((arm) => `${run}#arm${arm.order}`) }; // a base arm's: the head's may be the gate's commit over it
  const read = readingsOf(summary, COLLECTED_KEYS);
  const unread = EXPECTED_COLLECTED.filter((key) => !read.some((r) => r.key === key)).map((key) => ({ key, pending: 'no arm read it (DL-67)' }));
  const entries = [
    ...read.map(({ key, values, unit }) => {
      const none = values.indexOf(null);
      if (none !== -1) return { key, pending: `arm ${arms[none].order} read none (DL-67)` };
      const entry = { median: round(medianOf(values)), min: round(Math.min(...values)), max: round(Math.max(...values)), unit };
      return { key, entry, spread: round(entry.max - entry.min) };
    }),
    ...unread,
  ].sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
  const barred = entries.filter((e) => BAR_KEYS.test(e.key));
  return { explored, reasons, from, entries, bar: { rows: barred.length, over: barred.filter((e) => 'pending' in e || e.spread > BAR_MIB) } };
}

const cell = (value) => (value === null ? 'none' : String(value));

/** The printed lines and the exit status: 0 for DL-67's run (its bar met or missed), 1 for any other summary. */
export function baselineLines(summary, options) {
  const { explored, reasons, from, entries, bar } = baselineEntries(summary, options);
  const out = ['// readings by arm in run order, no verdict:'];
  for (const { key, values, unit } of explored) {
    const read = values.filter((v) => v !== null);
    out.push(`//   ${key}: ${values.map(cell).join(', ')} ${unit}${read.length === values.length && read.length > 1 ? ` (spread ${round(Math.max(...read) - Math.min(...read))})` : ''}`);
  }
  if (reasons.length > 0) return { status: 1, lines: [...out, `// not DL-67's run, so no LOAD_BASELINE entries and no bar verdict: ${reasons.join('; ')}`] };
  out.push(`// DL-67's run: ${from.runs.join(', ')}, one source tree, every arm without the probe`);
  out.push(`const COLLECTED_FROM = { commit: '${from.commit}', runs: [${from.runs.map((id) => `'${id}'`).join(', ')}] };`);
  for (const e of entries) {
    if ('pending' in e) out.push(`    '${e.key}': { pending: '${e.pending}' },`);
    else out.push(`    '${e.key}': { median: ${e.entry.median}, min: ${e.entry.min}, max: ${e.entry.max}, unit: '${e.entry.unit}', from: COLLECTED_FROM }, // spread ${e.spread}`);
  }
  if (bar.rows === 0) out.push("// DL-67's bar: not met, the arms read no cool/mem.*.collected row");
  else out.push(`// DL-67's bar, identical arms within ${BAR_MIB} MiB on every cool/mem.*.collected row: ${bar.over.length === 0 ? `met on all ${bar.rows}` : `missed on ${bar.over.length} of ${bar.rows}: ${bar.over.map((e) => `${e.key} ${'pending' in e ? 'pending' : `${e.spread} MiB`}`).join(', ')}`}`);
  return { status: 0, lines: out };
}

if (process.argv[1] !== undefined && basename(process.argv[1]) === 'load-baseline.mjs') {
  let summary;
  let options;
  try {
    const { values, positionals } = parseArgs({ options: { run: { type: 'string' }, metrics: { type: 'string' } }, allowPositionals: true });
    if (positionals.length !== 1 || !values.run) throw new Error('usage: node scripts/load-baseline.mjs <summary.json> --run <run id> [--metrics <regex>]');
    options = { run: values.run, ...(values.metrics && { pattern: new RegExp(values.metrics) }) };
    summary = JSON.parse(readFileSync(positionals[0], 'utf8'));
  } catch (error) {
    process.stderr.write(`load-baseline: ${error.message}\n`);
    process.exit(2);
  }
  const { status, lines } = baselineLines(summary, options);
  for (const line of lines) process.stdout.write(`${line}\n`);
  process.exitCode = status; // not process.exit: a pipe's reader would lose what is still queued, the refusal line last
}
