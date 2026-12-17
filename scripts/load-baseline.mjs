// LOAD_BASELINE's entries from one run's arms (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-66, DL-67):
// `node scripts/load-baseline.mjs <summary.json> --run <run id> [--metrics <regex>]` prints, for each metric of the
// summary's arms whose `<window>/<metric>` key the pattern matches, the entry test/support/load.ts's LOAD_BASELINE holds
// (median, min and max over the arms, the unit, and `from`, the run they came from), ready to paste, with each entry's
// spread. The default pattern is DL-67's: the rows read after `cool`'s collection, which P-mem and P-heap compare, whose
// three readings are the three arms of one A/B/A of that change against itself. Every arm counts, base or head: in such
// a run they measure the same product, which is what a spread is for.
//
// It refuses (exit 1, saying why) a run any of whose arms has a matched window void, and prints a key an arm has no
// reading of as pending, never as a spread of the rest. Under the entries it says whether DL-67's bar is met: identical
// arms agree within BAR_MIB on every `cool/mem.*.collected` row; a row over it says so. An unreadable summary or a missing
// `--run` is a usage error (exit 2).
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

export const COLLECTED_KEYS = /^cool\/(mem\..+|heap\.renderer)\.collected$/;
export const BAR_KEYS = /^cool\/mem\..+\.collected$/;
export const BAR_MIB = 30;

const round = (value) => Math.round(value * 1e4) / 1e4;
const medianOf = (values) => {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/**
 * The entries for `pattern`'s keys over every arm of `summary`, in key order: `{ key, entry }` with the readings, or
 * `{ key, pending }` when an arm read none; `refusals` names each arm whose matched window is void (nothing is entered
 * then). `from` is the run: the commit every arm's product is, or the base arms' when the head's differs (a self-A/B/A's
 * head is the gate's own commit over it), named in `products`.
 */
export function baselineEntries(summary, { run, pattern = COLLECTED_KEYS }) {
  const arms = [...summary.arms].sort((x, y) => x.order - y.order);
  const keys = new Set();
  for (const arm of arms) for (const [window, w] of Object.entries(arm.windows)) for (const metric of Object.keys(w.metrics)) if (pattern.test(`${window}/${metric}`)) keys.add(`${window}/${metric}`);
  const windows = new Set([...keys].map((key) => key.slice(0, key.indexOf('/'))));
  const refusals = arms.flatMap((arm) => [...windows].flatMap((window) => (arm.windows[window]?.valid === false ? [`arm ${arm.order} (${arm.build}): ${window} void: ${(arm.windows[window].void ?? []).join('; ') || 'invalid'}`] : arm.windows[window] === undefined ? [`arm ${arm.order} (${arm.build}): no ${window} window`] : [])));
  const products = [...new Set(arms.map((arm) => arm.product))];
  const base = arms.find((arm) => arm.build === 'base') ?? arms[0];
  const from = { commit: products.length === 1 ? products[0] : base.product, runs: arms.map((arm) => `${run}#arm${arm.order}`) };
  const entries = [...keys].sort().map((key) => {
    const [window, metric] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];
    const read = arms.map((arm) => arm.windows[window]?.metrics[metric] ?? null);
    const none = read.findIndex((m) => m === null || m.value === null || m.value === undefined);
    if (none !== -1) return { key, pending: `arm ${arms[none].order} read none (DL-67)` };
    const values = read.map((m) => m.value);
    const entry = { median: round(medianOf(values)), min: round(Math.min(...values)), max: round(Math.max(...values)), unit: read[0].unit };
    return { key, entry, spread: round(entry.max - entry.min) };
  });
  return { from, products, refusals, entries };
}

/** The printed lines: the run, the entries to paste, and DL-67's bar over the `cool/mem.*.collected` rows. */
export function baselineLines(summary, options) {
  const { from, products, refusals, entries } = baselineEntries(summary, options);
  if (refusals.length > 0) return { status: 1, lines: ['load-baseline: refused, a matched window is void or missing in an arm:', ...refusals.map((why) => `  ${why}`)] };
  const out = [`// from ${from.runs.join(', ')}${products.length > 1 ? `; products ${products.join(', ')}, the base arms' named` : ''}`];
  out.push(`const COLLECTED_FROM = { commit: '${from.commit}', runs: [${from.runs.map((id) => `'${id}'`).join(', ')}] };`);
  for (const e of entries) {
    if ('pending' in e) out.push(`    '${e.key}': { pending: '${e.pending}' },`);
    else out.push(`    '${e.key}': { median: ${e.entry.median}, min: ${e.entry.min}, max: ${e.entry.max}, unit: '${e.entry.unit}', from: COLLECTED_FROM }, // spread ${e.spread}`);
  }
  const barred = entries.filter((e) => BAR_KEYS.test(e.key));
  const over = barred.filter((e) => 'pending' in e || e.spread > BAR_MIB);
  if (barred.length > 0) out.push(`// DL-67's bar, identical arms within ${BAR_MIB} MiB on every cool/mem.*.collected row: ${over.length === 0 ? `met on all ${barred.length}` : `missed on ${over.length} of ${barred.length}: ${over.map((e) => `${e.key} ${'pending' in e ? 'pending' : `${e.spread} MiB`}`).join(', ')}`}`);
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
  for (const line of lines) (status === 0 ? process.stdout : process.stderr).write(`${line}\n`);
  process.exit(status);
}
