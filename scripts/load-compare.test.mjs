// node --test scripts/load-compare.test.mjs. scripts/load-compare.mjs (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md,
// M1; Design §1's stop rule): the verdict with each of its three tolerances in turn the greatest, the group that repeats
// a flag in each window, and the table it prints from a summary of the contract in Interfaces §B, void and unavailable
// windows included, with what the arms did about the machine's other work under it (DL-65), and P-mem and P-heap on the
// rows read after `cool`'s collection pass, the rows before it printed as information, with what the pass missed (DL-67).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { compare, floorOf, lines, repeatGroupOf, uncollected, verdict } from './load-compare.mjs';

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

test('each metric has its floor', () => {
  assert.equal(floorOf('cpu.renderer'), 0.3);
  assert.equal(floorOf('mem.maws'), 5);
  assert.equal(floorOf('heap.renderer'), 5);
  assert.equal(floorOf('frame.p95'), 2);
  assert.equal(floorOf('longtasks.ms'), 50);
  assert.equal(floorOf('longtasks.count'), 1);
  assert.equal(floorOf('switch.median'), 20);
  assert.throws(() => floorOf('something.else'), /no floor/);
});

test('a flag is repeated over its window, or over the whole scene when its reading depends on what ran before it', () => {
  assert.equal(repeatGroupOf('idle', 'cpu.main'), 'e2e:load-ab-idle');
  assert.equal(repeatGroupOf('idle.panel-hidden', 'cpu.main'), 'e2e:load-ab-idle');
  assert.equal(repeatGroupOf('stream', 'cpu.renderer'), 'e2e:load-ab-stream');
  assert.equal(repeatGroupOf('stream.burst', 'frame.p95'), 'e2e:load-ab-stream');
  assert.equal(repeatGroupOf('stream.window-hidden', 'cpu.main'), 'e2e:load-ab-stream');
  assert.equal(repeatGroupOf('cool', 'cpu.main'), 'e2e:load-ab');
  assert.equal(repeatGroupOf('stream', 'mem.maws'), 'e2e:load-ab'); // read at the scene's end
  assert.equal(repeatGroupOf('idle', 'heap.renderer'), 'e2e:load-ab');
  assert.equal(repeatGroupOf('floor', 'cpu.main'), 'e2e:load-ab'); // no partial scene holds the floor
});

const window = (metrics, extra = {}) => ({ valid: true, void: [], metrics: Object.fromEntries(Object.entries(metrics).map(([k, [value, unit]]) => [k, { value, unit }])), ...extra });
const arm = (build, order, windows, extra = {}) => ({ build, product: build === 'base' ? 'b'.repeat(40) : 'c'.repeat(40), driver: 'd'.repeat(40), order, probe: false, validity: [], windows, ...extra });
const summaryOf = (arms, extra = {}) => ({ variant: { sessions: 10, tabs: 5, profile: 1, build: 'harness' }, arms, host: [], ...extra });

test('the table: one line per primary metric, window and process, and nothing else on a clean run', () => {
  const base = (cpu, mem) => ({
    stream: window({ 'cpu.renderer': [cpu, 's/min'], 'cpu.mawsd': [2.1, 's/min'], 'longtasks.count': [3, 'count'], 'longtasks.ms': [400, 'ms'], 'switch.median': [120, 'ms'], 'frames.in': [999, 'count'] }),
    cool: window({ 'cpu.renderer': [0.5, 's/min'], 'mem.tabs.collected': [mem, 'MiB'], 'heap.renderer.collected': [80, 'MiB'] }),
  });
  const head = {
    stream: window({ 'cpu.renderer': [7.9, 's/min'], 'cpu.mawsd': [2.07, 's/min'], 'longtasks.count': [3, 'count'], 'longtasks.ms': [380, 'ms'], 'switch.median': [118, 'ms'], 'frames.in': [999, 'count'] }),
    cool: window({ 'cpu.renderer': [0.5, 's/min'], 'mem.tabs.collected': [118, 'MiB'], 'heap.renderer.collected': [79, 'MiB'] }),
  };
  const summary = summaryOf([arm('base', 0, base(11.2, 690)), arm('head', 1, head), arm('base', 2, base(11.6, 684))], { baseline: { commit: 'e'.repeat(40), spreads: { 'stream/cpu.renderer': 0.55 } } });
  const out = lines(summary);
  assert.equal(out[0], `load-compare  base ${'b'.repeat(8)} (A1, A2)  head ${'c'.repeat(8)} (B)  variant 10x5 profile 1 harness`);
  assert.deepEqual(out.slice(1), [
    'P-idle    cool                  renderer      s/min      0.50     0.50     0.50  tol 0.30  spread n/a   same',
    'P-stream  stream                renderer      s/min     11.20    11.60     7.90  tol 0.55  spread 0.55  win',
    'P-stream  stream                mawsd         s/min      2.10     2.10     2.07  tol 0.30  spread n/a   same',
    'P-mem     cool                  tabs          MiB         690      684      118  tol 6     spread n/a   win',
    'P-heap    cool                  renderer      MiB          80       80       79  tol 5     spread n/a   same',
    'P-jank    stream                renderer      count         3        3        3  tol 1     spread n/a   same',
    'P-jank    stream                renderer      ms          400      400      380  tol 50    spread n/a   same',
    'P-switch  stream                renderer      ms          120      120      118  tol 20    spread n/a   same',
  ]);
});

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

test('a single run prints its readings with no verdict, and a void window with its reason', () => {
  const summary = summaryOf([arm('head', 0, { stream: window({ 'cpu.renderer': [7.9, 's/min'] }) })]);
  assert.deepEqual(lines(summary), [`load-compare  single run  head ${'c'.repeat(8)}  variant 10x5 profile 1 harness`, 'P-stream  stream                renderer      s/min     7.90']);
  const voided = summaryOf([arm('head', 0, { stream: { ...window({ 'cpu.renderer': [7.9, 's/min'] }), valid: false, void: ['load 6.1 (30 s pair 5.2)'] } })]);
  assert.equal(lines(voided)[1], 'P-stream  stream                renderer      s/min     7.90  void  load 6.1 (30 s pair 5.2)');
});

test('what the arms did about the machine’s other work prints under the table, in run order, and changes no verdict; a run where nothing happened prints nothing more (DL-65)', () => {
  const at = (cpu) => ({ stream: window({ 'cpu.renderer': [cpu, 's/min'] }), 'stream.burst': window({ 'frame.p95': [17, 'ms'] }), cool: window({ 'mem.maws': [400, 'MiB'] }) });
  const arms = [arm('base', 0, at(5)), arm('head', 1, at(5.1)), arm('base', 2, at(5))];
  const clean = summaryOf(arms);
  const waits = [
    { before: 'launch', at: 1_000, ms: 390_000, boundMs: 1_140_000, cores: 5.12, after: 2.9, quiet: true },
    { before: 'stream.burst', take: 2, at: 9_000, ms: 40_000, boundMs: 120_000, cores: 3.6, after: 3.1, quiet: true },
  ];
  const retakes = [{ window: 'stream.burst', take: 1, from: 5_000, to: 65_000, cores: 5.2, streams: { check: 'streams', ok: false, detail: 's1 in stream.burst: text_delta 2800 of 2940 between the edges' } }];
  const stuck = [{ before: 'build', at: 2_000, ms: 240_000, boundMs: 240_000, cores: 6.1, after: 5.8, quiet: false }];
  const busy = summaryOf([{ ...arms[0], waits }, { ...arms[1], retakes, waits: [waits[1]] }, { ...arms[2], waits: stuck }]);
  assert.deepEqual(compare(busy), compare(clean));
  const table = lines(clean);
  assert.deepEqual(lines(busy).slice(0, table.length), table);
  assert.deepEqual(lines(busy).slice(table.length), [
    'waits and retakes for the machine’s other work (DL-65)',
    'A1    before launch                 waited 6.5 min: other work 5.1 cores, then 2.9 cores',
    'A1    before stream.burst (retake)  waited 40 s: other work 3.6 cores, then 3.1 cores',
    'head  stream.burst                  retaken: other work 5.2 cores in the take set aside (its streams: s1 in stream.burst: text_delta 2800 of 2940 between the edges); its kept take read with that take’s large row still mounted, and this arm’s cool follows one more burst turn: weigh a flag in its cool (P-idle, P-mem, P-heap) with that',
    'head  before stream.burst (retake)  waited 40 s: other work 3.6 cores, then 3.1 cores',
    'A2    before build                  waited 4.0 min: other work 6.1 cores, then 5.8 cores; it ran out at its bound',
  ]);
  const unread = summaryOf([arm('head', 0, at(5), { waits: [{ before: 'launch', at: 0, ms: 60_000, boundMs: 60_000, cores: null, after: null, quiet: false }] })]);
  assert.deepEqual(lines(unread).slice(-2), ['waits and retakes for the machine’s other work (DL-65)', 'arm   before launch                 waited 60 s: other work no reading, then no reading; it ran out at its bound']);
});

test('P-mem and P-heap compare the rows read after cool’s collection; the rows read before it print after them as information, with no verdict (DL-67)', () => {
  // the engine host's footprint at cool's last sample swung with one large release (461 against 168 MiB in identical
  // arms); after the collection the arms agree, and a 40 MiB regression there is flagged
  const at = (last, collected, heap) => ({ cool: window({ 'mem.engine-host': [last, 'MiB'], 'mem.engine-host.collected': [collected, 'MiB'], 'mem.maws': [last + 500, 'MiB'], 'mem.maws.collected': [collected + 400, 'MiB'], 'heap.renderer': [heap, 'MiB'], 'heap.renderer.collected': [heap - 1, 'MiB'] }) });
  const summary = summaryOf([arm('base', 0, at(461, 150, 118)), arm('head', 1, at(300, 192, 119)), arm('base', 2, at(168, 152, 118))]);
  assert.deepEqual(compare(summary).map((r) => [r.id, r.metric, r.process, r.verdict, r.repeat ?? null]), [
    ['P-mem', 'mem.engine-host.collected', 'engine-host', 'flagged', 'e2e:load-ab'],
    ['P-mem', 'mem.maws.collected', 'maws', 'flagged', 'e2e:load-ab'],
    ['P-heap', 'heap.renderer.collected', 'renderer', 'same', null],
    ['mem.last', 'mem.engine-host', 'engine-host', 'info', null],
    ['mem.last', 'mem.maws', 'maws', 'info', null],
    ['heap.last', 'heap.renderer', 'renderer', 'info', null],
  ]);
  assert.deepEqual(lines(summary).slice(1), [
    'P-mem     cool                  engine-host   MiB         150      152      192  tol 5     spread n/a   flagged  repeat e2e:load-ab',
    'P-mem     cool                  maws          MiB         550      552      592  tol 5     spread n/a   flagged  repeat e2e:load-ab',
    'P-heap    cool                  renderer      MiB         117      117      118  tol 5     spread n/a   same',
    'mem.last  cool                  engine-host   MiB         461      168      300  info  read before the collection: no verdict (DL-67)',
    'mem.last  cool                  maws          MiB         961      668      800  info  read before the collection: no verdict (DL-67)',
    'heap.last cool                  renderer      MiB         118      118      119  info  read before the collection: no verdict (DL-67)',
  ]);
  // a single run prints both, neither with a verdict
  assert.deepEqual(compare(summaryOf([arm('head', 0, at(300, 192, 119))])).map((r) => [r.id, r.metric, r.verdict ?? null]), [
    ['P-mem', 'mem.engine-host.collected', null],
    ['P-mem', 'mem.maws.collected', null],
    ['P-heap', 'heap.renderer.collected', null],
    ['mem.last', 'mem.engine-host', null],
    ['mem.last', 'mem.maws', null],
    ['heap.last', 'heap.renderer', null],
  ]);
});

test('a process cool’s collection did not reach reads null, is not compared, and is named under the table with why (DL-67)', () => {
  const at = (host) => ({ cool: window({ 'mem.engine-host.collected': [host, 'MiB'], 'mem.main.collected': [90, 'MiB'] }) });
  const missed = [{ role: 'engine-host', pid: 4321, why: 'its build states no collection trigger' }];
  // a base build from before the trigger: its hosts are never signalled and read null; main is collected from outside
  const summary = summaryOf([arm('base', 0, at(null), { collection: { at: 1, settleMs: 10_000, missed } }), arm('head', 1, at(150), { collection: { at: 2, settleMs: 10_000, missed: [] } }), arm('base', 2, at(null), { collection: { at: 3, settleMs: 10_000, missed: [{ ...missed[0], pid: 4400 }] } })]);
  assert.deepEqual(compare(summary).map((r) => [r.process, r.verdict]), [['engine-host', 'unavailable'], ['main', 'same']]);
  assert.deepEqual(uncollected(summary), [
    'processes cool’s collection did not reach, whose .collected rows read null (DL-67)',
    'A1    engine-host 4321              its build states no collection trigger',
    'A2    engine-host 4400              its build states no collection trigger',
  ]);
  assert.deepEqual(lines(summary).slice(-3), uncollected(summary));
  assert.deepEqual(uncollected(summaryOf([arm('head', 0, at(150), { collection: { at: 1, settleMs: 10_000, missed: [] } })])), []);
});

test('the command prints the table and exits 0 whatever the verdicts; an unreadable summary exits 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'load-compare-'));
  try {
    const file = join(dir, 'summary.json');
    const at = (cpu) => ({ stream: window({ 'cpu.renderer': [cpu, 's/min'] }) });
    writeFileSync(file, JSON.stringify(summaryOf([arm('base', 0, at(5)), arm('head', 1, at(9)), arm('base', 2, at(5))])));
    const out = execFileSync(process.execPath, [join(import.meta.dirname, 'load-compare.mjs'), file], { encoding: 'utf8' });
    assert.match(out, /flagged {2}repeat e2e:load-ab-stream\n$/);
    assert.throws(() => execFileSync(process.execPath, [join(import.meta.dirname, 'load-compare.mjs'), join(dir, 'missing.json')], { stdio: 'pipe' }), (error) => error.status === 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
