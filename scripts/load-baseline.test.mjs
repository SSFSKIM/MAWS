// node --test scripts/load-baseline.test.mjs. scripts/load-baseline.mjs (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md,
// DL-66, DL-67): LOAD_BASELINE's entries from the three arms of one A/B/A of DL-67's change against itself, the
// `.collected` rows by default, each naming its run; a key an arm read none of pending; a void window refused; and DL-67's
// 30 MiB bar over the `cool/mem.*.collected` rows, met or missed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { BAR_MIB, baselineEntries, baselineLines } from './load-baseline.mjs';

const window = (metrics, extra = {}) => ({ valid: true, void: [], metrics: Object.fromEntries(Object.entries(metrics).map(([k, [value, unit]]) => [k, { value, unit }])), ...extra });
const arm = (build, order, windows, product = 'a'.repeat(40)) => ({ build, product, driver: 'd'.repeat(40), order, probe: false, validity: [], windows });
const summaryOf = (arms) => ({ variant: { sessions: 10, tabs: 5, profile: 1, build: 'harness' }, arms, host: [], baseline: null });
const cool = (host, maws, heap, extra = {}) => ({
  stream: window({ 'mem.engine-host.collected': [999, 'MiB'] }), // not a key the default reads: `cool`'s alone
  cool: window({ 'cpu.main': [0.4, 's/min'], 'mem.engine-host': [host + 200, 'MiB'], 'mem.engine-host.collected': [host, 'MiB'], 'mem.maws.collected': [maws, 'MiB'], 'heap.renderer.collected': [heap, 'MiB'], ...extra }),
});

test('every arm of a self-A/B/A gives one reading of each .collected row of cool: median, min, max and unit, from that run', () => {
  const summary = summaryOf([arm('base', 0, cool(150.25, 700, 117)), arm('head', 1, cool(162.5, 712, 118), 'f'.repeat(40)), arm('base', 2, cool(155, 690, 117.5))]);
  const { from, products, refusals, entries } = baselineEntries(summary, { run: 'abc123-20261217T010000Z' });
  assert.deepEqual(refusals, []);
  assert.deepEqual(products, ['a'.repeat(40), 'f'.repeat(40)]);
  assert.deepEqual(from, { commit: 'a'.repeat(40), runs: ['abc123-20261217T010000Z#arm0', 'abc123-20261217T010000Z#arm1', 'abc123-20261217T010000Z#arm2'] }); // the base arms' product: the head's is the gate's commit over it
  assert.deepEqual(entries, [
    { key: 'cool/heap.renderer.collected', entry: { median: 117.5, min: 117, max: 118, unit: 'MiB' }, spread: 1 },
    { key: 'cool/mem.engine-host.collected', entry: { median: 155, min: 150.25, max: 162.5, unit: 'MiB' }, spread: 12.25 },
    { key: 'cool/mem.maws.collected', entry: { median: 700, min: 690, max: 712, unit: 'MiB' }, spread: 22 },
  ]);
  const { status, lines } = baselineLines(summary, { run: 'abc123-20261217T010000Z' });
  assert.equal(status, 0);
  assert.deepEqual(lines, [
    `// from abc123-20261217T010000Z#arm0, abc123-20261217T010000Z#arm1, abc123-20261217T010000Z#arm2; products ${'a'.repeat(40)}, ${'f'.repeat(40)}, the base arms' named`,
    `const COLLECTED_FROM = { commit: '${'a'.repeat(40)}', runs: ['abc123-20261217T010000Z#arm0', 'abc123-20261217T010000Z#arm1', 'abc123-20261217T010000Z#arm2'] };`,
    "    'cool/heap.renderer.collected': { median: 117.5, min: 117, max: 118, unit: 'MiB', from: COLLECTED_FROM }, // spread 1",
    "    'cool/mem.engine-host.collected': { median: 155, min: 150.25, max: 162.5, unit: 'MiB', from: COLLECTED_FROM }, // spread 12.25",
    "    'cool/mem.maws.collected': { median: 700, min: 690, max: 712, unit: 'MiB', from: COLLECTED_FROM }, // spread 22",
    `// DL-67's bar, identical arms within ${BAR_MIB} MiB on every cool/mem.*.collected row: met on all 2`,
  ]);
});

test('a row over the bar, and one an arm read none of, miss it; the unread one is pending, never a spread of the rest', () => {
  const summary = summaryOf([arm('base', 0, cool(150, 700, 117, { 'mem.mawsd.collected': [60, 'MiB'] })), arm('head', 1, cool(190, 712, 118, { 'mem.mawsd.collected': [null, 'MiB'] })), arm('base', 2, cool(155, 690, 117, { 'mem.mawsd.collected': [61, 'MiB'] }))]);
  const { lines } = baselineLines(summary, { run: 'r' });
  assert.ok(lines.includes("    'cool/mem.mawsd.collected': { pending: 'arm 1 read none (DL-67)' },"));
  assert.equal(lines.at(-1), `// DL-67's bar, identical arms within ${BAR_MIB} MiB on every cool/mem.*.collected row: missed on 2 of 3: cool/mem.engine-host.collected 40 MiB, cool/mem.mawsd.collected pending`);
});

test('a run with a matched window void in any arm is refused, and another pattern reads other rows', () => {
  const voided = summaryOf([arm('base', 0, cool(150, 700, 117)), arm('head', 1, { cool: { ...cool(160, 710, 118).cool, valid: false, void: ['other work used 4.1 cores (limit 3.4)'] } }), arm('base', 2, cool(155, 690, 117))]);
  assert.deepEqual(baselineLines(voided, { run: 'r' }), { status: 1, lines: ['load-baseline: refused, a matched window is void or missing in an arm:', '  arm 1 (head): cool void: other work used 4.1 cores (limit 3.4)'] });
  const summary = summaryOf([arm('base', 0, cool(150, 700, 117)), arm('head', 1, cool(160, 710, 118)), arm('base', 2, cool(155, 690, 117))]);
  assert.deepEqual(baselineEntries(summary, { run: 'r', pattern: /^cool\/mem\.engine-host$/ }).entries, [{ key: 'cool/mem.engine-host', entry: { median: 355, min: 350, max: 360, unit: 'MiB' }, spread: 10 }]);
});

test('the command prints the entries, exits 1 on a refusal, and 2 without a summary or a run id', () => {
  const dir = mkdtempSync(join(tmpdir(), 'load-baseline-'));
  const script = join(import.meta.dirname, 'load-baseline.mjs');
  try {
    const file = join(dir, 'summary.json');
    writeFileSync(file, JSON.stringify(summaryOf([arm('base', 0, cool(150, 700, 117)), arm('head', 1, cool(160, 710, 118)), arm('base', 2, cool(155, 690, 117))])));
    const out = execFileSync(process.execPath, [script, file, '--run', 'r1'], { encoding: 'utf8' });
    assert.match(out, /^\/\/ from r1#arm0, r1#arm1, r1#arm2\n/);
    assert.match(out, /met on all 2\n$/);
    assert.throws(() => execFileSync(process.execPath, [script, file], { stdio: 'pipe' }), (error) => error.status === 2);
    writeFileSync(file, JSON.stringify(summaryOf([arm('base', 0, cool(150, 700, 117)), arm('head', 1, { cool: { ...cool(160, 710, 118).cool, valid: false, void: ['no CPU reading'] } }), arm('base', 2, cool(155, 690, 117))])));
    assert.throws(() => execFileSync(process.execPath, [script, file, '--run', 'r1'], { stdio: 'pipe' }), (error) => error.status === 1 && /arm 1 \(head\): cool void: no CPU reading/.test(String(error.stderr)));
    assert.throws(() => execFileSync(process.execPath, [script, join(dir, 'missing.json'), '--run', 'r1'], { stdio: 'pipe' }), (error) => error.status === 2);
    writeFileSync(file, JSON.stringify(summaryOf([arm('head', 0, { stream: window({}) })])));
    assert.equal(execFileSync(process.execPath, [script, file, '--run', 'r1'], { encoding: 'utf8' }), '// from r1#arm0\n' + `const COLLECTED_FROM = { commit: '${'a'.repeat(40)}', runs: ['r1#arm0'] };\n`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
