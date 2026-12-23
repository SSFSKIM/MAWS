// node --test scripts/load-compare.test.mjs. scripts/load-compare.mjs (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md,
// M1; Design §1's stop rule): the verdict with each of its three tolerances in turn the greatest, and the rows compared
// from a summary of the contract in Interfaces §B: flagged, void, missing and unavailable ones, and CPU under the probe.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, lines, verdict } from './load-compare.mjs';

const lower = (o) => verdict({ better: 'lower', baselineSpread: 0, floor: 0.3, ...o });

test('the tolerance is the greatest of the baseline spread, the base arms gap and the floor', () => {
  assert.deepEqual(lower({ a1: 10, a2: 10, b: 9, baselineSpread: 0.5 }), { verdict: 'win', tolerance: 0.5 });
  assert.deepEqual(lower({ a1: 10, a2: 10.75, b: 9.9, baselineSpread: 0.5 }), { verdict: 'same', tolerance: 0.75 }); // the gap rules
  assert.deepEqual(lower({ a1: 10, a2: 10.1, b: 9.8 }), { verdict: 'same', tolerance: 0.3 }); // the floor rules
  assert.equal(lower({ a1: 10, a2: 10.1, b: 9.7 }).verdict, 'win'); // 10.05 - 9.7 = 0.35 > 0.3
});

test('a win is better than both base arms and than their mean by more than the tolerance; a flag the same the other way', () => {
  assert.equal(lower({ a1: 10, a2: 12, b: 10.5 }).verdict, 'same'); // between the arms
  assert.equal(lower({ a1: 10, a2: 12, b: 9.5 }).verdict, 'same'); // better than both, but 11 - 9.5 is under the gap 2
  assert.equal(lower({ a1: 10, a2: 12, b: 8.9 }).verdict, 'win');
  assert.equal(lower({ a1: 10, a2: 12, b: 13.1 }).verdict, 'flagged');
  assert.equal(lower({ a1: 10, a2: 12, b: 12.5 }).verdict, 'same');
  // higher is better (none of the primary metrics today, but the rule is symmetric)
  assert.equal(verdict({ a1: 10, a2: 10, b: 11, better: 'higher', baselineSpread: 0, floor: 0.3 }).verdict, 'win');
  assert.equal(verdict({ a1: 10, a2: 10, b: 9, better: 'higher', baselineSpread: 0, floor: 0.3 }).verdict, 'flagged');
});

const window = (metrics, extra = {}) => ({ valid: true, void: [], metrics: Object.fromEntries(Object.entries(metrics).map(([k, [value, unit]]) => [k, { value, unit }])), ...extra });
const arm = (build, order, windows, extra = {}) => ({ build, product: build === 'base' ? 'b'.repeat(40) : 'c'.repeat(40), driver: 'd'.repeat(40), order, probe: false, validity: [], windows, ...extra });
const summaryOf = (arms, extra = {}) => ({ variant: { sessions: 10, tabs: 5, profile: 1, build: 'harness' }, arms, host: [], ...extra });

test('a row shows the baseline’s spread beside its tolerance, and a spread over the base arms’ gap and the floor sets the tolerance', () => {
  const at = (cpu, mem) => ({ stream: window({ 'cpu.renderer': [cpu, 's/min'] }), cool: window({ 'mem.maws.collected': [mem, 'MiB'] }) });
  const at3 = (a, h, b, spreads) => summaryOf([arm('base', 0, at(a, 100)), arm('head', 1, at(h, 100)), arm('base', 2, at(b, 100))], { baseline: { commit: 'e'.repeat(40), spreads } });
  // a gap of 0.1 and a floor of 0.3: a spread of 1.5 is the tolerance, so a gain of 1.0 over the base mean is not a win
  const wide = at3(10, 9, 10.1, { 'stream/cpu.renderer': 1.5, 'cool/mem.maws.collected': 0 });
  const [stream, cool] = compare(wide);
  assert.deepEqual([stream.spread, stream.tolerance, stream.verdict], [1.5, 1.5, 'same']);
  assert.deepEqual([cool.spread, cool.tolerance], [0, 5]); // a recorded spread of 0 is not an absent one: the floor rules
  assert.match(lines(wide)[1], /renderer +s\/min +10\.00 +10\.10 +9\.00 {2}tol 1\.50 {2}spread 1\.50 {2}same$/);
  assert.match(lines(wide)[2], /maws +MiB +100 +100 +100 {2}tol 5 {5}spread 0 {5}same$/);
  // the same readings against a baseline with no spread for the metric: the floor rules, the gain clears it, and the column says n/a
  const none = at3(10, 9, 10.1, {});
  assert.deepEqual([compare(none)[0].spread, compare(none)[0].tolerance, compare(none)[0].verdict], [null, 0.3, 'win']);
  assert.match(lines(none)[1], /tol 0\.30 {2}spread n\/a {3}win$/);
});

test('a flagged row names the group that repeats it; a void window says why; an unavailable reading is not compared', () => {
  const at = (cpu, extra) => ({ stream: window({ 'cpu.renderer': [cpu, 's/min'] }), cool: window({ 'mem.maws.collected': [100, 'MiB'] }, extra) });
  const summary = summaryOf([arm('base', 0, at(5)), arm('head', 1, { stream: window({ 'cpu.renderer': [9, 's/min'] }), cool: window({ 'mem.maws.collected': [100, 'MiB'] }, { valid: false, void: ['load 6.1 (30 s pair 5.2)'] }) }), arm('base', 2, at(5))]);
  const rows = compare(summary);
  assert.deepEqual(rows.map((r) => [r.id, r.window, r.process, r.verdict, r.repeat ?? null, r.reasons ?? null]), [
    ['P-stream', 'stream', 'renderer', 'flagged', 'e2e:load-ab-stream', null],
    ['P-mem', 'cool', 'maws', 'void', null, ['head: load 6.1 (30 s pair 5.2)']],
  ]);
  assert.match(lines(summary)[1], /flagged {2}repeat e2e:load-ab-stream$/);
  assert.match(lines(summary)[2], /void {2}head: load 6\.1 \(30 s pair 5\.2\)$/);
  const unavailable = summaryOf([arm('base', 0, { cool: window({ 'heap.renderer.collected': [null, 'MiB'] }) }), arm('head', 1, { cool: window({ 'heap.renderer.collected': [70, 'MiB'] }) }), arm('base', 2, { cool: window({ 'heap.renderer.collected': [null, 'MiB'] }) })]);
  assert.deepEqual(compare(unavailable).map((r) => r.verdict), ['unavailable']);
  assert.match(lines(unavailable)[1], /n\/a +n\/a +70 .*unavailable$/);
});

test('a metric the base arms read and the tested arm lacks prints as a row that says so; a void window keeps its reason', () => {
  const base = { cool: window({ 'cpu.renderer': [0.5, 's/min'], 'heap.renderer.collected': [80, 'MiB'] }) };
  const missing = summaryOf([arm('base', 0, base), arm('head', 1, { cool: window({}) }), arm('base', 2, base)]);
  assert.deepEqual(compare(missing).map((r) => [r.id, r.metric, r.verdict]), [
    ['P-idle', 'cpu.renderer', 'missing'],
    ['P-heap', 'heap.renderer.collected', 'missing'],
  ]);
  assert.deepEqual(lines(missing).slice(1), [
    'P-idle    cool                  renderer      s/min      0.50     0.50      n/a  missing  head did not read it',
    'P-heap    cool                  renderer      MiB          80       80      n/a  missing  head did not read it',
  ]);
  // the tested arm's CPU window void for want of a CPU reading, and none of its CPU rows: the reason is still printed
  const voided = summaryOf([arm('base', 0, base), arm('head', 1, { cool: window({}, { valid: false, void: ['no CPU reading'] }) }), arm('base', 2, base)]);
  assert.deepEqual(compare(voided).map((r) => [r.metric, r.verdict, r.reasons]), [
    ['cpu.renderer', 'void', ['head: no CPU reading']],
    ['heap.renderer.collected', 'void', ['head: no CPU reading']],
  ]);
  assert.match(lines(voided)[1], /n\/a {2}void {2}head: no CPU reading$/);
  // a void window where no arm read a primary metric: one row for it, with its reason
  const bare = summaryOf([arm('base', 0, base), arm('head', 1, { ...base, stream: window({}, { valid: false, void: ['no CPU reading'] }) }), arm('base', 2, base)]);
  assert.deepEqual(compare(bare).filter((r) => r.window === 'stream').map((r) => [r.id, r.metric, r.verdict, r.reasons]), [['P-stream', null, 'void', ['head: no CPU reading']]]);
  assert.equal(lines(bare).at(-1), 'P-stream  stream                -                         n/a      n/a      n/a  void  head: no CPU reading');
  const singleBare = summaryOf([arm('head', 0, { cool: window({}, { valid: false, void: ['no CPU reading'] }) })]);
  assert.deepEqual(lines(singleBare).slice(1), ['P-idle    cool                  -                        n/a  void  no CPU reading']);
  // a window the tested arm never recorded says so too
  const absent = summaryOf([arm('base', 0, base), arm('head', 1, {}), arm('base', 2, base)]);
  assert.deepEqual(compare(absent).map((r) => r.verdict), ['missing', 'missing']);
  // a metric only one base arm read is unavailable, as before: the tested arm has it
  const oneBase = summaryOf([arm('base', 0, base), arm('head', 1, base), arm('base', 2, { cool: window({ 'cpu.renderer': [0.5, 's/min'] }) })]);
  assert.deepEqual(compare(oneBase).map((r) => [r.metric, r.verdict]), [['cpu.renderer', 'same'], ['heap.renderer.collected', 'unavailable']]);
});

test('a CPU row gets no verdict when any arm ran with the probe on, which costs CPU itself; it prints its readings and why (DL-54)', () => {
  const at = (cpu) => ({ stream: window({ 'cpu.main': [cpu, 's/min'], 'longtasks.count': [3, 'count'] }), cool: window({ 'cpu.main': [cpu, 's/min'], 'mem.main.collected': [100, 'MiB'] }) });
  // Landing 1's look-back: the head with the probe, the base arms without
  const headOn = summaryOf([arm('base', 0, at(1)), arm('head', 1, at(1.7), { probe: true }), arm('base', 2, at(1))]);
  assert.deepEqual(compare(headOn).map((r) => [r.window, r.metric, r.verdict, r.reasons ?? null]), [
    ['cool', 'cpu.main', 'probe', ['head ran with the probe on, whose own cost is in its CPU (DL-54)']],
    ['stream', 'cpu.main', 'probe', ['head ran with the probe on, whose own cost is in its CPU (DL-54)']],
    ['cool', 'mem.main.collected', 'same', null],
    ['stream', 'longtasks.count', 'same', null],
  ]);
  assert.equal(lines(headOn)[1], 'P-idle    cool                  main          s/min      1.00     1.00     1.70  no verdict  head ran with the probe on, whose own cost is in its CPU (DL-54)');
  // instrumented alike is no better: every arm's CPU carries the probe's cost
  const allOn = summaryOf([arm('base', 0, at(1.7), { probe: true }), arm('head', 1, at(1.7), { probe: true }), arm('base', 2, at(1.7), { probe: true })]);
  assert.deepEqual(compare(allOn).filter((r) => r.metric === 'cpu.main').map((r) => [r.verdict, r.reasons]), [
    ['probe', ['A1, head, A2 ran with the probe on, whose own cost is in their CPU (DL-54)']],
    ['probe', ['A1, head, A2 ran with the probe on, whose own cost is in their CPU (DL-54)']],
  ]);
});
