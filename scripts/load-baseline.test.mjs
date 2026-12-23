// node --test scripts/load-baseline.test.mjs. scripts/load-baseline.mjs (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md,
// DL-66, DL-67): exploring kept apart from certifying. Only DL-67's run (three probe-off arms, base, head, base, of one
// source tree, `cool` valid) gives LOAD_BASELINE's `.collected` entries, each naming its run, and the 30 MiB bar over every
// `cool/mem.*.collected` row whatever `--metrics` names; a single run, a cross-build A/B/A, a probe-on arm or a void
// `cool` prints its readings with no entries and no verdict, and why.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { BAR_MIB, EXPECTED_COLLECTED, baselineEntries, baselineLines } from './load-baseline.mjs';

const TREE = 't'.repeat(40);
const window = (metrics, extra = {}) => ({ valid: true, void: [], metrics: Object.fromEntries(Object.entries(metrics).map(([k, [value, unit]]) => [k, { value, unit }])), ...extra });
const arm = (build, order, windows, extra = {}) => ({ build, product: build === 'base' ? 'a'.repeat(40) : 'f'.repeat(40), tree: TREE, driver: 'f'.repeat(40), order, probe: false, validity: [], windows, ...extra });
const summaryOf = (arms) => ({ variant: { sessions: 10, tabs: 5, profile: 1, build: 'harness' }, arms, host: [], baseline: null });
// every other row LOAD_BASELINE expects, alike in every arm, so the bar sees its whole set
const NAMED = ['mem.engine-host.collected', 'mem.maws.collected', 'heap.renderer.collected'];
const OTHERS = EXPECTED_COLLECTED.map((key) => key.slice('cool/'.length)).filter((metric) => !NAMED.includes(metric));
const EXTRA = Object.fromEntries(OTHERS.map((metric) => [metric, [40, 'MiB']]));
const cool = (host, maws, heap, extra = {}) => ({
  stream: window({ 'mem.engine-host.collected': [999, 'MiB'] }), // not a key the default reads: `cool`'s alone
  cool: window({ ...EXTRA, 'cpu.main': [0.4, 's/min'], 'mem.engine-host': [host + 200, 'MiB'], 'mem.engine-host.collected': [host, 'MiB'], 'mem.maws.collected': [maws, 'MiB'], 'heap.renderer.collected': [heap, 'MiB'], ...extra }),
});
// DL-67's run: the head's product is the gate's own commit over the tested one, its tree the same
const selfAba = (over = {}) => summaryOf([arm('base', 0, cool(150.25, 700, 117), over[0]), arm('head', 1, cool(162.5, 712, 118), over[1]), arm('base', 2, cool(155, 690, 117.5), over[2])]);

test('DL-67’s run gives each .collected row of cool its entry from the three arms, naming the run, and the bar over every memory row', () => {
  const { reasons, from, entries, bar } = baselineEntries(selfAba(), { run: 'abc123-20261217T010000Z' });
  assert.deepEqual(reasons, []);
  assert.deepEqual(from, { commit: 'a'.repeat(40), runs: ['abc123-20261217T010000Z#arm0', 'abc123-20261217T010000Z#arm1', 'abc123-20261217T010000Z#arm2'] }); // the base arms' product
  const alike = OTHERS.map((metric) => ({ key: `cool/${metric}`, entry: { median: 40, min: 40, max: 40, unit: 'MiB' }, spread: 0 }));
  assert.deepEqual(entries, [
    { key: 'cool/heap.renderer.collected', entry: { median: 117.5, min: 117, max: 118, unit: 'MiB' }, spread: 1 },
    { key: 'cool/mem.engine-host.collected', entry: { median: 155, min: 150.25, max: 162.5, unit: 'MiB' }, spread: 12.25 },
    { key: 'cool/mem.maws.collected', entry: { median: 700, min: 690, max: 712, unit: 'MiB' }, spread: 22 },
    ...alike,
  ].sort((x, y) => (x.key < y.key ? -1 : 1)));
  assert.deepEqual(bar, { rows: 11, over: [] });
  const { status, lines } = baselineLines(selfAba(), { run: 'abc123-20261217T010000Z' });
  assert.equal(status, 0);
  for (const line of [
    '// readings by arm in run order, no verdict:',
    '//   cool/heap.renderer.collected: 117, 118, 117.5 MiB (spread 1)',
    '//   cool/mem.engine-host.collected: 150.25, 162.5, 155 MiB (spread 12.25)',
    '//   cool/mem.maws.collected: 700, 712, 690 MiB (spread 22)',
    "// DL-67's run: abc123-20261217T010000Z#arm0, abc123-20261217T010000Z#arm1, abc123-20261217T010000Z#arm2, one source tree, every arm without the probe",
    `const COLLECTED_FROM = { commit: '${'a'.repeat(40)}', runs: ['abc123-20261217T010000Z#arm0', 'abc123-20261217T010000Z#arm1', 'abc123-20261217T010000Z#arm2'] };`,
    "    'cool/heap.renderer.collected': { median: 117.5, min: 117, max: 118, unit: 'MiB', from: COLLECTED_FROM }, // spread 1",
    "    'cool/mem.engine-host.collected': { median: 155, min: 150.25, max: 162.5, unit: 'MiB', from: COLLECTED_FROM }, // spread 12.25",
    "    'cool/mem.maws.collected': { median: 700, min: 690, max: 712, unit: 'MiB', from: COLLECTED_FROM }, // spread 22",
  ]) assert.ok(lines.includes(line), line);
  assert.equal(lines.filter((line) => line.includes('from: COLLECTED_FROM')).length, EXPECTED_COLLECTED.length);
  assert.equal(lines.at(-1), `// DL-67's bar, identical arms within ${BAR_MIB} MiB on every cool/mem.*.collected row: met on all 11`);
});

test('a row over the bar, and one an arm read none of, miss it; the unread one is pending, never a spread of the rest', () => {
  const summary = summaryOf([arm('base', 0, cool(150, 700, 117, { 'mem.mawsd.collected': [60, 'MiB'] })), arm('head', 1, cool(190, 712, 118, { 'mem.mawsd.collected': [null, 'MiB'] })), arm('base', 2, cool(155, 690, 117, { 'mem.mawsd.collected': [61, 'MiB'] }))]);
  const { lines } = baselineLines(summary, { run: 'r' });
  assert.ok(lines.includes('//   cool/mem.mawsd.collected: 60, none, 61 MiB'));
  assert.ok(lines.includes("    'cool/mem.mawsd.collected': { pending: 'arm 1 read none (DL-67)' },"));
  assert.equal(lines.at(-1), `// DL-67's bar, identical arms within ${BAR_MIB} MiB on every cool/mem.*.collected row: missed on 2 of 11: cool/mem.engine-host.collected 40 MiB, cool/mem.mawsd.collected pending`);
});

test('--metrics narrows only the readings explored: the entries and the bar still cover every .collected row', () => {
  const over = summaryOf([arm('base', 0, cool(150, 700, 117)), arm('head', 1, cool(190, 712, 118)), arm('base', 2, cool(155, 690, 117))]);
  const { status, lines } = baselineLines(over, { run: 'r', pattern: /^cool\/mem\.maws\.collected$/ });
  assert.equal(status, 0);
  assert.deepEqual(lines.slice(0, 2), ['// readings by arm in run order, no verdict:', '//   cool/mem.maws.collected: 700, 712, 690 MiB (spread 22)']);
  assert.ok(lines.some((line) => line.startsWith("    'cool/mem.engine-host.collected': ")));
  assert.equal(lines.at(-1), `// DL-67's bar, identical arms within ${BAR_MIB} MiB on every cool/mem.*.collected row: missed on 1 of 11: cool/mem.engine-host.collected 40 MiB`);
});

test('a row LOAD_BASELINE expects that no arm read is pending and misses the bar, never left out of it', () => {
  const without = (arm) => ({ ...arm, windows: { ...arm.windows, cool: { ...arm.windows.cool, metrics: Object.fromEntries(Object.entries(arm.windows.cool.metrics).filter(([metric]) => metric !== 'mem.pty-host.collected')) } } });
  const summary = selfAba();
  summary.arms = summary.arms.map(without);
  const { status, lines } = baselineLines(summary, { run: 'r' });
  assert.equal(status, 0);
  assert.ok(lines.includes("    'cool/mem.pty-host.collected': { pending: 'no arm read it (DL-67)' },"));
  assert.equal(lines.at(-1), `// DL-67's bar, identical arms within ${BAR_MIB} MiB on every cool/mem.*.collected row: missed on 1 of 11: cool/mem.pty-host.collected pending`);
});

test('EXPECTED_COLLECTED names the .collected rows LOAD_BASELINE holds', () => {
  const source = readFileSync(join(import.meta.dirname, '../test/support/load.ts'), 'utf8');
  const held = [...new Set([...source.matchAll(/^\s+'(cool\/[^']+\.collected)':/gm)].map((m) => m[1]))].sort();
  assert.deepEqual(held, EXPECTED_COLLECTED);
});

test('any other summary prints its readings with no entries and no verdict, and why it is not DL-67’s run', () => {
  const notIt = (summary, why) => {
    const { status, lines } = baselineLines(summary, { run: 'r' });
    assert.equal(status, 1, why);
    assert.equal(lines[0], '// readings by arm in run order, no verdict:');
    assert.ok(!lines.some((line) => line.includes('COLLECTED_FROM') || line.includes("DL-67's bar")), why);
    assert.match(lines.at(-1), new RegExp(`^// not DL-67's run, so no LOAD_BASELINE entries and no bar verdict: .*${why}`));
    return lines;
  };
  // an ordinary e2e:load: one arm, the probe on; its readings still print
  const single = notIt(summaryOf([arm('head', 0, cool(150, 700, 117), { probe: true })]), 'not an A/B/A: 1 arm \\(head\\); arm 0 ran with the probe on');
  assert.ok(single.includes('//   cool/mem.engine-host.collected: 150 MiB'));
  // a landing's A/B/A: the base another build
  notIt(selfAba({ 0: { tree: 'b'.repeat(40) }, 2: { tree: 'b'.repeat(40) } }), 'the arms ran different source trees \\(bbbbbbbb, tttttttt\\), not a build against itself');
  // a driver from before the trees were recorded
  notIt(selfAba({ 1: { tree: undefined } }), 'an arm records no source tree');
  notIt(selfAba({ 1: { probe: true } }), 'arm 1 ran with the probe on');
  notIt(summaryOf([arm('base', 0, cool(150, 700, 117)), arm('head', 1, { cool: { ...cool(160, 710, 118).cool, valid: false, void: ['other work used 4.1 cores (limit 3.4)'] } }), arm('base', 2, cool(155, 690, 117))]), 'arm 1 \\(head\\): cool void: other work used 4\\.1 cores \\(limit 3\\.4\\)');
  notIt(summaryOf([arm('head', 0, cool(150, 700, 117)), arm('base', 1, cool(150, 700, 117)), arm('head', 2, cool(150, 700, 117))]), 'not an A/B/A: 3 arms \\(head, base, head\\)');
});

test('the command prints the entries for DL-67’s run, exits 1 for any other summary, and 2 without a summary or a run id', () => {
  const dir = mkdtempSync(join(tmpdir(), 'load-baseline-'));
  const script = join(import.meta.dirname, 'load-baseline.mjs');
  try {
    const file = join(dir, 'summary.json');
    writeFileSync(file, JSON.stringify(selfAba()));
    const out = execFileSync(process.execPath, [script, file, '--run', 'r1'], { encoding: 'utf8' });
    assert.match(out, /^const COLLECTED_FROM = \{ commit: 'a{40}', runs: \['r1#arm0', 'r1#arm1', 'r1#arm2'\] \};$/m);
    assert.match(out, /met on all 11\n$/);
    assert.throws(() => execFileSync(process.execPath, [script, file], { stdio: 'pipe' }), (error) => error.status === 2);
    assert.throws(() => execFileSync(process.execPath, [script, join(dir, 'missing.json'), '--run', 'r1'], { stdio: 'pipe' }), (error) => error.status === 2);
    writeFileSync(file, JSON.stringify(summaryOf([arm('head', 0, cool(150, 700, 117), { probe: true })])));
    assert.throws(() => execFileSync(process.execPath, [script, file, '--run', 'r1'], { stdio: 'pipe' }), (error) => error.status === 1 && /not DL-67's run/.test(String(error.stdout)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
