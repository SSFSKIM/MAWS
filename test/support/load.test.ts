// test/support/load.ts (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1, Interfaces §B),
// where a wrong answer would let a measurement or a counted bound pass on something it did not read: a window's rates and
// its unread readings, the machine rule, the probe's counters per window, the counted readings and their budget, the git
// passes and the git status rate, the long tasks, the validity checks, and the refusal of a comparison whose product
// differs from the pinned commit.
import { describe, expect, test } from 'vitest';
import {
  MISSED_STATUS_PERIOD_S,
  OUTSIDE_LIMIT_CORES,
  SHOWN_STATUS_PERIOD_S,
  armWindows,
  budgetCheck,
  collectedMetrics,
  countEdge,
  countReadings,
  statusLine,
  cpuVoid,
  gitPassCheck,
  gitStatusCheck,
  longTasksIn,
  outsideCores,
  probeDelta,
  probeGaps,
  productRefusal,
  promptAskCheck,
  samplesIn,
  windowMetrics,
  windowStreamCheck,
  type ProbeLine,
  type StatusSent,
  type Sample,
  type StubCounts,
  type StubDirective,
} from './load';

describe('the sampled metrics of a window', () => {
  const proc = (pid: number, role: string, footprintKiB: number, cpuMs: number, wakeups = 0) => ({ pid, role, footprintKiB, cpuMs, wakeups });
  const samples: Sample[] = [
    { at: 0, window: 'idle', procs: [proc(1, 'main', 100 * 1024, 1_000, 10), proc(2, 'renderer', 200 * 1024, 5_000), proc(3, 'tab', 50 * 1024, 0), proc(4, 'stub', 30 * 1024, 0)] },
    { at: 30_000, window: 'idle', procs: [proc(1, 'main', 101 * 1024, 1_600, 40), proc(2, 'renderer', 210 * 1024, 6_000), proc(3, 'tab', 50 * 1024, 300), proc(4, 'stub', 30 * 1024, 900), proc(5, 'mawsd', 40 * 1024, 100)] },
    { at: 60_000, window: 'idle', procs: [proc(1, 'main', 102 * 1024, 2_200, 70), proc(2, 'renderer', 220 * 1024, 7_000), proc(3, 'tab', 50 * 1024, 600), proc(4, 'stub', 30 * 1024, 1_800), proc(5, 'mawsd', 42 * 1024, 400)] },
  ];
  test('CPU seconds per minute per role over the window’s span, a process seen part of it counted for what it used; footprint at the last sample', () => {
    const m = windowMetrics(samples);
    expect(m['cpu.main']).toEqual({ value: 1.2, unit: 's/min' });
    expect(m['cpu.renderer']).toEqual({ value: 2, unit: 's/min' });
    expect(m['cpu.mawsd']).toEqual({ value: 0.3, unit: 's/min' }); // 300 ms over the one-minute span
    expect(m['cpu.maws']).toEqual({ value: 3.5, unit: 's/min' }); // MAWS's processes summed, tabs and stubs apart
    expect(m['cpu.tabs']).toEqual({ value: 0.6, unit: 's/min' });
    expect(m['cpu.stubs']).toEqual({ value: 1.8, unit: 's/min' });
    expect(m['mem.main']).toEqual({ value: 102, unit: 'MiB' });
    expect(m['mem.maws']).toEqual({ value: 102 + 220 + 42, unit: 'MiB' });
    expect(m['mem.tabs']).toEqual({ value: 50, unit: 'MiB' });
    expect(m['wakeups.main']).toEqual({ value: 60, unit: '/min' });
  });
  test('a window reads only the samples inside its clock: a sample labelled with it but taken before or after does not count, nor give the footprint', () => {
    // the label is set before the window's own state is set up and cleared after its end reads and its directives drain
    const setup: Sample = { at: -20_000, window: 'idle', procs: [proc(1, 'main', 90 * 1024, 0), proc(2, 'renderer', 150 * 1024, 0)] };
    const drain: Sample = { at: 90_000, window: 'idle', procs: [proc(1, 'main', 300 * 1024, 2_200), proc(2, 'renderer', 400 * 1024, 7_000)] };
    const inside = samplesIn([setup, ...samples, drain], 0, 60_000);
    expect(inside).toEqual(samples);
    expect(windowMetrics(inside)['cpu.main']).toEqual({ value: 1.2, unit: 's/min' }); // the quiet drain would have diluted it to 0.8
    expect(windowMetrics(inside)['mem.main']).toEqual({ value: 102, unit: 'MiB' }); // the drain's 300 is after the clock
    expect(samplesIn([{ ...samples[0]!, window: null }], 0, 60_000)).toHaveLength(1); // the time decides, not the label
  });
  test('a reading the reader could not take is unavailable, never zero; one sample gives no rate', () => {
    const gone = samples.map((s) => ({ ...s, procs: s.procs.map((p) => (p.role === 'main' ? { ...p, cpuMs: null, footprintKiB: null } : p)) }));
    expect(windowMetrics(gone)['cpu.main']).toEqual({ value: null, unit: 's/min' });
    expect(windowMetrics(gone)['mem.main']).toEqual({ value: null, unit: 'MiB' });
    expect(windowMetrics(samples.slice(0, 1))['cpu.main']).toEqual({ value: null, unit: 's/min' });
  });
});

describe('the rows read after cool’s collection (DL-67)', () => {
  const proc = (pid: number, role: string, footprintKiB: number | null) => ({ pid, role, footprintKiB, cpuMs: 0, wakeups: 0 });
  const sample: Sample = {
    at: 400_000,
    window: 'cool.collected',
    procs: [proc(1, 'main', 90 * 1024), proc(2, 'renderer', 200 * 1024), proc(3, 'gpu', 80 * 1024), proc(4, 'mawsd', 60 * 1024), proc(5, 'engine-host', 150 * 1024), proc(6, 'session-host', 50 * 1024), proc(7, 'tab', 18 * 1024), proc(8, 'tab', 20 * 1024), proc(9, 'stub', 30 * 1024)],
  };
  test('a process that runs V8 and was not collected reads null, never a reading taken without a collection, and so does its sum', () => {
    const m = collectedMetrics(sample, new Set([1, 2, 4, 7, 8])); // the engine host stated no trigger
    expect(m['mem.engine-host.collected']).toEqual({ value: null, unit: 'MiB' });
    expect(m['mem.maws.collected']).toEqual({ value: null, unit: 'MiB' });
    expect(m['mem.mawsd.collected']).toEqual({ value: 60, unit: 'MiB' });
    // one of a role's processes uncollected (a renderer with no web contents, a tab that loaded after the listing)
    expect(collectedMetrics(sample, new Set([1, 2, 4, 5, 7]))['mem.tab.collected']).toEqual({ value: null, unit: 'MiB' });
    expect(collectedMetrics(sample, new Set([1, 2, 4, 5, 7]))['mem.tabs.collected']).toEqual({ value: null, unit: 'MiB' });
    // a footprint the reader could not take is unavailable whether or not the process was collected
    const unread = { ...sample, procs: sample.procs.map((p) => (p.role === 'gpu' ? { ...p, footprintKiB: null } : p)) };
    expect(collectedMetrics(unread, new Set([1, 2, 4, 5, 7, 8]))['mem.gpu.collected']).toEqual({ value: null, unit: 'MiB' });
  });
});

describe('the machine rule (DL-44)', () => {
  // ten cores; `busy` the machine's busy cores over each 30 s interval, `tree` the scene's own tree's
  const series = (busy: number[], tree: number[]): Sample[] => {
    let busyMs = 0;
    let treeMs = 0;
    return [0, ...busy].map((_, i) => {
      if (i > 0) {
        busyMs += busy[i - 1]! * 30_000;
        treeMs += tree[i - 1]! * 30_000;
      }
      return { at: i * 30_000, window: 'idle', procs: [{ pid: 1, role: 'main', footprintKiB: 1, cpuMs: treeMs, wakeups: 0 }], machine: { user: busyMs, nice: 0, sys: 0, idle: 10 * 30_000 * i - busyMs, irq: 0 } };
    });
  };
  test('the scene’s own work never voids a window; other work over the limit on average does; a short burst does not', () => {
    expect(cpuVoid(series([8, 8, 8], [6, 6, 6]))).toBeNull(); // a stream window: busy, but the tree's own
    expect(cpuVoid(series([4, 4, 4], [0, 0, 0]))).toBe(`other work used 4.0 cores (limit ${OUTSIDE_LIMIT_CORES})`);
    expect(cpuVoid(series([2, 2, 2, 2, 2, 2, 2, 7], [0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull(); // one burst, the average 2.6
  });
  test('a process the window sees part of counts what it used while seen; no machine reading is said', () => {
    const seen = series([3, 3], [1, 1]);
    seen[2]!.procs.push({ pid: 2, role: 'stub', footprintKiB: 1, cpuMs: 30_000, wakeups: 0 });
    expect(outsideCores(seen)).toBe(2);
    expect(cpuVoid(seen.map((s) => ({ at: s.at, window: s.window, procs: s.procs })))).toBe('no CPU reading');
  });
});

describe('the probe’s counters in a window', () => {
  const line = (role: ProbeLine['role'], pid: number, run: string, at: number, counters: Record<string, number>): ProbeLine => ({ at, role, pid, run, counters: Object.fromEntries(Object.entries(counters).map(([k, n]) => [k, { n, bytes: null }])), gauges: {}, mem: { rss: 0, heapTotal: 0, heapUsed: 0, external: 0, arrayBuffers: 0 }, loop: { p50: 0, p99: 0, max: 0 } });
  test('from the last line at or before the start to the last line at or before the end, by role; a run that begins inside counts from zero', () => {
    const lines = [
      line('engine-host', 10, 'a:1', 0, { 'status.out#s1': 4 }),
      line('engine-host', 10, 'a:1', 5_000, { 'status.out#s1': 5 }),
      line('engine-host', 10, 'a:1', 65_000, { 'status.out#s1': 9 }),
      line('engine-host', 10, 'a:1', 70_000, { 'status.out#s1': 99 }), // after the end
      line('mawsd', 11, 'b:1', 5_000, { 'socket.out.session.eventBatch#s1': 100 }),
      line('mawsd', 11, 'b:1', 65_000, { 'socket.out.session.eventBatch#s1': 160 }),
      line('mawsd', 12, 'c:1', 30_000, { 'socket.out.session.eventBatch#s1': 7 }), // a second mawsd process, started inside
      line('mawsd', 12, 'c:1', 60_000, { 'socket.out.session.eventBatch#s1': 20 }),
    ];
    const delta = probeDelta(lines, 6_000, 66_000);
    expect(delta.counters['engine-host:status.out#s1']).toBe(4);
    expect(delta.counters['mawsd:socket.out.session.eventBatch#s1']).toBe(80);
    expect(delta.seconds).toBe(60);
  });
  test('the statuses of a window are those on the lines its counts are read from', () => {
    const sent = (session: string, at: number): StatusSent => ({ session, at, moved: ['memory'], rssKiB: [100, 110], treeRssKiB: [100, 110] });
    const lines = [
      { ...line('engine-host', 10, 'a:1', 5_000, { 'status.out#s1': 1 }), statuses: [sent('s1', 4_500)] }, // counted before the window
      { ...line('engine-host', 10, 'a:1', 10_000, { 'status.out#s1': 2 }), statuses: [sent('s1', 9_000)] },
      line('engine-host', 10, 'a:1', 15_000, { 'status.out#s1': 2 }),
      { ...line('engine-host', 10, 'a:1', 20_000, { 'status.out#s1': 3 }), statuses: [sent('s1', 19_000)] }, // after the end
    ];
    const delta = probeDelta(lines, 6_000, 16_000);
    expect(delta.counters['engine-host:status.out#s1']).toBe(1);
    expect(delta.statuses.map(({ at }) => at)).toEqual([9_000]);
  });
  test('a role a window needs is covered only by lines near both its edges; one that reported once and stopped is a gap, never a low count', () => {
    const every = (role: ProbeLine['role'], pid: number, from: number, to: number) => Array.from({ length: (to - from) / 5_000 + 1 }, (_, i) => line(role, pid, `${role}:1`, from + i * 5_000, {}));
    const lines = [
      ...every('main', 1, 0, 70_000), // throughout
      ...every('mawsd', 2, 0, 20_000), // stopped early
      ...every('engine-host', 3, 40_000, 70_000), // started late
    ];
    expect(probeGaps(lines, 12_000, 62_000, ['main', 'mawsd', 'engine-host'], 5_000)).toEqual(['mawsd', 'engine-host']);
    expect(probeGaps(lines, 12_000, 62_000, ['main'], 5_000)).toEqual([]);
    expect(probeGaps([line('main', 1, 'm:1', 30_000, {})], 12_000, 62_000, ['main'], 5_000)).toEqual(['main']); // one line inside
  });
});

describe('the counted readings and their budget', () => {
  const sessions = { shown: 's1', unshown: ['s2', 's3'], streaming: ['s1', 's2', 's3'], live: ['s1', 's2', 's3', 's4'] };
  const counters = {
    'engine-host:frames.in.stream_event#s1': 120,
    'engine-host:frames.in.result#s1': 1,
    'engine-host:frames.in.stream_event#s2': 118,
    'engine-host:status.out#s4': 2,
    'engine-host:socket.out.session.eventBatch#s1': 600,
    'engine-host:socket.out.session.eventBatch#s2': 590,
    'engine-host:socket.out.session.eventBatch#s3': 150,
    'mawsd:socket.out.session.eventBatch#s1': 600,
    'mawsd:socket.out.session.eventBatch#s2': 300,
    'main:windows.out.session.eventBatch#s1': 600,
    'main:spawn.git': 30,
    'mawsd:spawn.git.status': 24,
    'mawsd:spawn.git.rev-parse': 4,
    'mawsd:spawn.git.remote': 2,
    'mawsd:spawn.git.ms': 1_200,
    'mawsd:files.list': 6,
  };
  // the budget holds both at a ceiling, and a counter not found counts as 0, so a wrong key or session would pass
  test('the two counts the host and mawsd give the budget are read off their counters: the idle sessions’ statuses alone, and the listings a minute', () => {
    const r = countReadings({ counters: { ...counters, 'engine-host:status.out#s1': 7 }, bytes: {}, renderer: null, seconds: 30, sessions, idle: ['s4'], gaps: [], roots: 1 });
    expect(r.readings['status.out.unchanged']).toBe(2); // a count; the shown session, not idle, sent its own seven
    expect(r.readings['files.list']).toBe(12); // six in half a minute
  });
  // DL-68: the figures are e2e:load-counts' own, a hosted Mac's idle window: the two resumed engines' first collection of
  // their garbage, a machine short of memory giving an engine's pages back, and the rise between two samples of one at rest
  test('a status owed to an idle engine’s own memory is counted apart; one for anything else, or for less than the rule’s step, is not owed', () => {
    const memory = (session: string, before: number, after: number, children = [0, 0]): StatusSent => ({ session, at: 0, moved: ['memory'], rssKiB: [before, after], treeRssKiB: [before + children[0]!, after + children[1]!] });
    const read = (statuses: StatusSent[]) => {
      const { readings } = countReadings({ counters: { 'engine-host:status.out#s4': statuses.length, 'engine-host:status.out#s1': 3 }, bytes: {}, statuses: [...statuses, memory('s1', 50_000, 60_000)], renderer: null, seconds: 60, sessions, idle: ['s4'], gaps: [], roots: 1 });
      return [readings['status.out.unchanged'], readings['status.out.memory']];
    };
    expect(read([memory('s4', 55_568, 59_744), memory('s4', 62_000, 46_976), memory('s4', 44_096, 48_672)])).toEqual([0, 3]);
    // every sample published, as before M10: the rise is 32 KiB in ten seconds
    expect(read(Array.from({ length: 6 }, (_, i) => memory('s4', 55_504 + i * 32, 55_536 + i * 32)))).toEqual([6, 0]);
    expect(read([{ ...memory('s4', 55_568, 55_568), moved: ['memory'] }])).toEqual([1, 0]); // its sample's time alone
    expect(read([{ ...memory('s4', 55_568, 55_568), moved: ['lastUsedAt'] }])).toEqual([1, 0]);
    expect(read([{ ...memory('s4', 55_568, 59_744), moved: ['memory', 'lastUsedAt'] }])).toEqual([1, 0]);
    expect(read([memory('s4', 55_568, 55_568, [0, 4_000])])).toEqual([1, 0]); // a process MAWS put under an idle engine
    // an engine's figure that swings at every sample is owed each time it is judged alone; their number is what fails
    const swing = Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? memory('s4', 60_000, 47_000) : memory('s4', 47_000, 60_000)));
    const [unchanged, owed] = read(swing) as [number, number];
    expect([unchanged, owed]).toEqual([0, 60]);
    expect(budgetCheck({ idle: { 'status.out.unchanged': unchanged, 'status.out.memory': owed } }).misses).toContain('status.out.memory in idle: 60 over its ceiling 30 (read at 0bc5402e3)');
    // a count with no entry for it (a line lost, or a host that writes none) is owed to nothing
    expect(countReadings({ counters: { 'engine-host:status.out#s4': 2 }, bytes: {}, renderer: null, seconds: 60, sessions, idle: ['s4'], gaps: [], roots: 1 }).readings['status.out.unchanged']).toBe(2);
    expect(statusLine(memory('s4', 55_568, 59_744))).toBe('s4 moved memory (55568 to 59744 KiB, +7.5%): owed, the engine’s own memory by the 2% rule');
    expect(statusLine({ ...memory('s4', 1, 1), moved: ['lastUsedAt'] })).toBe('s4 moved lastUsedAt: not owed');
  });
  // perf-under-load M3 (Acceptance 4, H4): the page's counts by session and by declared kind
  test('H4: what the unshown streams’ batches of deltas alone cost past their pre-scan, and the prompt asks heard other than once', () => {
    const page = {
      'ipc.in.session.eventBatch': 900, 'ipc.prescan.session.eventBatch': 900,
      'ipc.deltas.prescan#s1': 400, 'ipc.deltas.validate#s1': 400, 'ipc.deltas.listener#s1': 400, // the shown session's reader
      'ipc.deltas.prescan#s2': 300, 'ipc.deltas.prescan#s3': 100, 'ipc.deltas.validate#s3': 2, 'ipc.deltas.listener#s3': 6,
      // one batch missed and one doubled: each is a batch not heard once, and they do not cancel
      'ipc.ask.batches': 20, 'ipc.ask.once': 18, 'ipc.ask.not-once': 2,
    };
    const r = countReadings({ counters, bytes: {}, renderer: page, seconds: 60, sessions, idle: [], gaps: [], roots: 1 });
    expect(r.readings['h4.unwanted.validations']).toBe(2);
    expect(r.readings['h4.unwanted.listeners']).toBe(6);
    expect(r.readings['h4.asks.not-once']).toBe(2);
    expect(r.readings['h4.unscanned']).toBe(0);
    const clean = countReadings({ counters, bytes: {}, renderer: { 'ipc.in.session.eventBatch': 400, 'ipc.prescan.session.eventBatch': 400, 'ipc.deltas.prescan#s2': 300, 'ipc.deltas.prescan#s3': 90, 'ipc.ask.batches': 20, 'ipc.ask.once': 20 }, seconds: 60, sessions, idle: [], gaps: [], roots: 1 });
    expect(['h4.unwanted.validations', 'h4.unwanted.listeners', 'h4.asks.not-once', 'h4.unscanned'].map((k) => clean.readings[k])).toEqual([0, 0, 0, 0]);
    // a batch that arrived and was not pre-scanned
    expect(countReadings({ counters, bytes: {}, renderer: { ...page, 'ipc.prescan.session.eventBatch': 899 }, seconds: 60, sessions, idle: [], gaps: [], roots: 1 }).readings['h4.unscanned']).toBe(1);
    // an ask batch counted at intake but never classified is no reading, not a zero
    const unclassified = Object.fromEntries(Object.entries(page).filter(([name]) => name !== 'ipc.ask.not-once'));
    expect(countReadings({ counters, bytes: {}, renderer: unclassified, seconds: 60, sessions, idle: [], gaps: [], roots: 1 }).readings['h4.asks.not-once']).toBeNull();
    // nothing to read is no reading: an unshown session with no batch of deltas alone, no prompt ask, no batch, no probe
    const none = countReadings({ counters, bytes: {}, renderer: { 'ipc.deltas.prescan#s2': 300 }, seconds: 60, sessions, idle: [], gaps: [], roots: 1 });
    expect(['h4.unwanted.validations', 'h4.unwanted.listeners', 'h4.asks.not-once', 'h4.unscanned'].map((k) => none.readings[k])).toEqual([null, null, null, null]);
    const unprobed = countReadings({ counters, bytes: {}, renderer: null, seconds: 60, sessions, idle: [], gaps: [], roots: 1 });
    expect(unprobed.readings['h4.unwanted.validations']).toBeNull();
  });
  test('holds.panel: the holds the panel’s surfaces have at the window’s end, by the page’s gauges; none read is no reading', () => {
    // perf-under-load M7 (board 951): Files, its file tabs (the side column's), Review and Source control own the panel's
    // holds; the cards and anything else are not the panel's
    const gauges = { 'git.holds.files': 1, 'git.holds.review': 1, 'git.holds.cards': 1, 'files.holds.files': 4, 'files.holds.viewer': 2, 'files.holds.other': 3, 'git.holds.scm': 0, timers: 9 };
    expect(countReadings({ counters, bytes: {}, renderer: {}, gauges, seconds: 60, sessions, idle: [], gaps: [], roots: 1 }).readings['holds.panel']).toBe(8);
    expect(countReadings({ counters, bytes: {}, renderer: null, gauges: null, seconds: 60, sessions, idle: [], gaps: [], roots: 1 }).readings['holds.panel']).toBeNull();
    // perf-under-load M7, review round 1: gauges that name no panel owner were never instrumented for it, so no reading
    expect(countReadings({ counters, bytes: {}, renderer: {}, gauges: { 'git.holds.cards': 1 }, seconds: 60, sessions, idle: [], gaps: [], roots: 1 }).readings['holds.panel']).toBeNull();
    expect(countReadings({ counters, bytes: {}, renderer: {}, gauges: { timers: 3 }, seconds: 60, sessions, idle: [], gaps: [], roots: 1 }).readings['holds.panel']).toBeNull();
    expect(countReadings({ counters, bytes: {}, renderer: {}, gauges: { 'git.holds.review': 0, 'git.holds.cards': 1 }, seconds: 60, sessions, idle: [], gaps: [], roots: 1 }).readings['holds.panel']).toBe(0);
  });
  test('a window whose probe sources are missing reads nothing: every reading and counter metric unavailable; a build without the page probe has no H4', () => {
    const r = countReadings({ counters, bytes: {}, renderer: null, seconds: 60, sessions, idle: ['s4'], gaps: ['mawsd'], roots: 1 });
    expect(Object.values(r.readings).every((v) => v === null)).toBe(true);
    expect(r.metrics['h0.frames#s1']).toEqual({ value: null, unit: '/s' });
    expect(r.metrics['h2.bytes#s1']).toEqual({ value: null, unit: 'B/s' });
    expect(r.metrics['spawn.git.status']).toEqual({ value: null, unit: '/min' });
    expect(r.readings['spawn.git.rev-parse']).toBeNull();
    expect(r.readings.seconds).toBeNull();
    expect(r.metrics['h4.payloads']).toEqual({ value: null, unit: '/s' });
  });
  test('a pending count asserts nothing; a ceiling is held; an unread count under a ceiling is a miss; a reached target is said', () => {
    const budget = {
      a: { window: 'idle', target: 0, pending: 'M3' },
      b: { window: 'idle', target: 0, max: 4, since: 'abc1234' },
      c: { window: 'stream', target: 25, max: 100, since: 'abc1234' },
      d: { window: 'stream', target: 0, max: 3, since: 'abc1234' },
    } as const;
    const check = budgetCheck({ idle: { a: 999, b: 5 }, stream: { c: 20 } }, budget);
    expect(check.misses).toEqual(['b in idle: 5 over its ceiling 4 (read at abc1234)', 'd in stream: not read']);
    expect(check.pending).toEqual(['a in idle: pending until M3']);
    expect(check.reached).toEqual(['c in stream: 20 reaches its target 25; record the target']);
  });
});

// perf-under-load M19 (Acceptance 5, Design §7a, DL-53)
describe('the git status rate follows what is shown and whether a file event was missed', () => {
  // the readings are per minute over the span the probe saw; `count` reads that many over `seconds`
  const idle = (count: number, seconds: number, missed = 0, run = missed) => ({ 'spawn.git.status': Math.round(((count * 60) / seconds) * 10_000) / 10_000, 'git.missed': missed, 'git.missed.run': run, seconds });
  test('with no miss logged, one read per 60 s of the span and one for its phase; a second read in a minute fails', () => {
    expect(SHOWN_STATUS_PERIOD_S).toBe(60);
    const check = gitStatusCheck({ idle: idle(1, 60.15), 'idle.panel-hidden': idle(0, 59.9) });
    expect(check.misses).toEqual([]);
    expect(check.report).toEqual([
      'git status in idle: 1 read in 60.15 s, at most 2 (one per 60 s and one for the window’s phase): no missed file event logged, so the bound is one read a minute per shown root',
      'git status in idle.panel-hidden: 0 reads in 59.9 s, at most 1 (one per 60 s and one for the window’s phase): no missed file event logged, so the bound is one read a minute per shown root',
    ]);
    // #908's rate on a reliable Mac (4 to 8 a minute) fails, and so would a listed root's reads beside the shown one's
    expect(gitStatusCheck({ idle: idle(4, 60) }, ['idle']).misses).toEqual(['git status in idle: 4 reads in 60 s, at most 2 (one per 60 s and one for the window’s phase): no missed file event logged, so the bound is one read a minute per shown root']);
    expect(gitStatusCheck({ idle: idle(2, 59) }, ['idle']).misses).toHaveLength(1);
  });
  test('with a miss logged by the window’s end, #908’s one read per 5 s: twelve well-spaced reads in 59 s pass, a thirteenth fails, and the report says why', () => {
    expect(MISSED_STATUS_PERIOD_S).toBe(5);
    const check = gitStatusCheck({ idle: idle(12, 59, 0, 1) }, ['idle']); // 12.2 a minute as a rate; the miss came in settle
    expect(check.misses).toEqual([]);
    expect(check.report).toEqual(['git status in idle: 12 reads in 59 s, at most 12 (one per 5 s and one for the window’s phase): mawsd logged 1 missed file event by this window’s end (0 in it), so the bound is #908’s, one read per 5 s']);
    expect(gitStatusCheck({ idle: idle(13, 59, 2, 3) }, ['idle']).misses).toEqual(['git status in idle: 13 reads in 59 s, at most 12 (one per 5 s and one for the window’s phase): mawsd logged 3 missed file events by this window’s end (2 in it), so the bound is #908’s, one read per 5 s']);
  });
  test('a window with no git status, no span or no miss count is a miss, never a pass', () => {
    expect(gitStatusCheck({ idle: { 'spawn.git.status': null, 'git.missed.run': 0, seconds: 60 } }, ['idle']).misses).toEqual(['git status in idle: not read']);
    expect(gitStatusCheck({ idle: { 'spawn.git.status': 1, seconds: 60 } }, ['idle']).misses).toEqual(['git status in idle: not read']);
    expect(gitStatusCheck({ idle: { 'spawn.git.status': 1, 'git.missed.run': 0 } }, ['idle']).misses).toEqual(['git status in idle: not read']);
    expect(gitStatusCheck({}, ['idle']).misses).toEqual(['git status in idle: not read']);
  });
});

describe('the git status pass (A-7)', () => {
  // the counted run's per-minute readings, typed from the counts.json of 7a984b41a (Landing 2). That file predates the
  // `seconds` reading, so each span here is assumed: a minute and a little probe phase
  const landing2Idle = { 'spawn.git.status': 7.99, 'spawn.git.other': 23.97, seconds: 60.075 };
  // stash and config one a pass, as status; the other forms as read (their sum is the 47 a minute the budget failed on)
  const landing2Hidden = { 'spawn.git.status': 10.99, 'spawn.git.rev-parse': 18.98, 'spawn.git.stash': 10.99, 'spawn.git.config': 10.99, 'spawn.git.ls-files': 4, 'spawn.git.check-ignore': 2, 'spawn.git.other': 46.96, seconds: 60.055 };
  test('Landing 2’s hidden panel fails on the Files listing’s rev-parse, ls-files and check-ignore, each named', () => {
    expect(gitPassCheck({ idle: landing2Idle, 'idle.panel-hidden': landing2Hidden })).toEqual([
      'git in idle.panel-hidden: 47 commands besides status against 11 status passes in 60.055 s (3 a pass, within 3)',
      'git in idle.panel-hidden: rev-parse 19 against 11 status passes in 60.055 s (1 a pass, within 1)',
      'git in idle.panel-hidden: check-ignore 2 in 60.055 s, not a status pass’s command',
      'git in idle.panel-hidden: ls-files 4 in 60.055 s, not a status pass’s command',
    ]);
  });
  test('one tick of window phase each way: a form within one of status, the rest within three; a window not read is a miss', () => {
    const pass = (status: number, o: Record<string, number>) => ({ 'spawn.git.status': status, 'spawn.git.rev-parse': status, 'spawn.git.stash': status, 'spawn.git.config': status, seconds: 60, ...o });
    expect(gitPassCheck({ idle: pass(10, { 'spawn.git.rev-parse': 11, 'spawn.git.config': 9, 'spawn.git.other': 30 }) }, ['idle'])).toEqual([]);
    expect(gitPassCheck({ idle: pass(10, { 'spawn.git.stash': 11.02, 'spawn.git.other': 31.02 }) }, ['idle'])).toEqual(['git in idle: stash 11.02 against 10 status passes in 60 s (1 a pass, within 1)']);
    expect(gitPassCheck({ idle: pass(10, { 'spawn.git.other': 26.9 }) }, ['idle'])).toEqual(['git in idle: 26.9 commands besides status against 10 status passes in 60 s (3 a pass, within 3)']);
    expect(gitPassCheck({ idle: { 'spawn.git.status': 0, 'spawn.git.other': 0, seconds: 60 } }, ['idle'])).toEqual([]); // no pass, nothing else
    expect(gitPassCheck({ idle: { 'spawn.git.status': null, 'spawn.git.other': null, seconds: null } }, ['idle'])).toEqual(['git in idle: not read']);
    expect(gitPassCheck({ idle: { 'spawn.git.status': 10, 'spawn.git.other': 30 } }, ['idle'])).toEqual(['git in idle: not read']); // no span: the rates cannot be counted
    expect(gitPassCheck({}, ['idle'])).toEqual(['git in idle: not read']);
  });
  test('the tick is one command whatever the span: the readings are rates over the span the probe saw, so they are counted back over it', () => {
    // review round 4: a valid 59.9 s span, ten passes and one more rev-parse. As rates they differ by 1.0017 a minute,
    // past a tick taken in rates; as counts, by the one command a tick allows
    const sessions = { shown: 's1', unshown: ['s2'], streaming: ['s1', 's2'], live: ['s1', 's2'] };
    const window = (revParse: number) => {
      const counters = { 'mawsd:spawn.git.status': 10, 'mawsd:spawn.git.rev-parse': revParse, 'mawsd:spawn.git.stash': 10, 'mawsd:spawn.git.config': 10 };
      return countReadings({ counters, bytes: {}, renderer: {}, seconds: 59.9, sessions, idle: [], gaps: [], roots: 1 }).readings;
    };
    expect(gitPassCheck({ idle: window(11) }, ['idle'])).toEqual([]);
    expect(gitPassCheck({ idle: window(12) }, ['idle'])).toEqual(['git in idle: rev-parse 12 against 10 status passes in 59.9 s (1 a pass, within 1)']);
  });
  test('the window’s count edge is the first line every role wrote after the setup; a role that has written none gives no edge yet', () => {
    const at = (role: ProbeLine['role'], t: number): ProbeLine => ({ at: t, role, pid: 1, run: `${role}:1`, counters: {}, gauges: {}, mem: { rss: 0, heapTotal: 0, heapUsed: 0, external: 0, arrayBuffers: 0 }, loop: { p50: 0, p99: 0, max: 0 } });
    const lines = [at('main', 5_000), at('main', 6_200), at('main', 7_200), at('mawsd', 5_400), at('mawsd', 6_900), at('mawsd', 7_900)];
    expect(countEdge(lines, 5_500, ['main', 'mawsd'])).toBe(6_900); // main's first after 5.5 s is at 6.2 s, mawsd's at 6.9 s: the later
    expect(countEdge(lines, 5_500, ['main'])).toBe(6_200);
    expect(countEdge(lines, 5_000, ['main'])).toBe(5_000); // a line at the setup's end has read everything the setup ended
    expect(countEdge(lines, 5_500, ['main', 'mawsd', 'engine-host'])).toBeNull();
    expect(countEdge(lines, 7_500, ['main', 'mawsd'])).toBeNull(); // main has written nothing after 7.5 s yet
  });
});

describe('the long tasks of a window', () => {
  test('a window counts the tasks that started inside its clock, whenever they were read: one caused by the first streamed batch counts, one in the setup or after the end does not', () => {
    // review round 4: the clock starts at the last stub's start (10 s); a task at 10.1 s, before the driver's next poll,
    // is the window's; one in the window's setup (9.5 s) and one after its end (70.2 s, read with the end's readings) are not
    const entries = [{ at: 9_500, ms: 80 }, { at: 10_100, ms: 120 }, { at: 40_000, ms: 60 }, { at: 70_000, ms: 55 }, { at: 70_200, ms: 300 }];
    expect(longTasksIn({ entries, droppedThrough: null }, 10_000, 70_000)).toEqual({ count: 3, ms: 235 });
    expect(longTasksIn({ entries: [], droppedThrough: null }, 10_000, 70_000)).toEqual({ count: 0, ms: 0 });
  });
  test('a page that dropped a task that could be the window’s gives no reading, never a low one; one dropped before it does not matter', () => {
    expect(longTasksIn({ entries: [{ at: 10_100, ms: 120 }], droppedThrough: 10_050 }, 10_000, 70_000)).toBeNull();
    expect(longTasksIn({ entries: [{ at: 10_100, ms: 120 }], droppedThrough: 9_000 }, 10_000, 70_000)).toEqual({ count: 1, ms: 120 });
  });
});

describe('the validity checks', () => {
  const expected = (d: StubDirective): Record<string, number> => {
    const seconds = d.endedAt === null ? d.playedSeconds : d.seconds;
    return d.profile === 'realistic' ? { ping: 66 * seconds, delta: 34 * seconds } : { delta: 49 * seconds };
  };
  const counts = (over: Partial<StubCounts> = {}): StubCounts => ({ sessionId: 's1', pid: 1, at: 0, frames: { ping: 660, delta: 340 }, directives: [{ profile: 'realistic', seconds: 10, startedAt: 0, endedAt: 10_000, playedSeconds: 10 }], prompts: { asked: 4, answered: 4 }, transcriptBytes: 1_000, toolWrites: 3, images: 0, launch: 'L1', ack: null, exited: false, ...over });
  test('a window’s streams: each session played what it was sent, from the window’s start to its end, the frames between the two edges the profile’s for what it had played, and each closed after', () => {
    const before = counts({ frames: { ping: 132, delta: 68 }, directives: [{ profile: 'realistic', seconds: 2, startedAt: 0, endedAt: 2_000, playedSeconds: 2 }] });
    const w = { name: 'stream', from: 5_500, to: 15_500 };
    const sent = [{ profile: 'realistic', seconds: 10 }];
    const d = (over: Partial<StubDirective> = {}): StubDirective => ({ profile: 'realistic', seconds: 10, startedAt: 5_000, endedAt: null, playedSeconds: 10, ...over });
    const snap = (directive: StubDirective, frames: Record<string, number>) => counts({ frames, directives: [...before.directives, directive] });
    const atEnd = snap(d(), { ping: 792, delta: 408 });
    const closed = snap(d({ endedAt: 16_500 }), { ping: 792, delta: 410 });
    const one = (over: Partial<{ sent: typeof sent; before: StubCounts[]; atEnd: StubCounts[]; closed: StubCounts[] }>) => windowStreamCheck(w, [{ id: 's1', sent, before: [before], atEnd: [atEnd], closed: [closed], ...over }], expected);
    expect(one({}).ok).toBe(true);
    // the frames between the edges, against the profile's for what had played by the end edge
    expect(one({ atEnd: [snap(d(), { ping: 792, delta: 368 })] })).toMatchObject({ ok: false, detail: 's1 in stream: delta 300 of 340 between the edges' });
    // a directive that had not played through the window by its end
    expect(one({ atEnd: [snap(d({ playedSeconds: 4 }), { ping: 396, delta: 204 })] })).toMatchObject({ ok: false, detail: 's1 in stream: load:realistic:10 had played 4 s of 10 at the window’s end' });
    // started well before the window's clock, or ended before its end
    expect(one({ atEnd: [snap(d({ startedAt: 1_000 }), { ping: 792, delta: 408 })], closed: [snap(d({ startedAt: 1_000, endedAt: 16_500 }), { ping: 792, delta: 408 })] })).toMatchObject({ ok: false, detail: 's1 in stream: load:realistic:10 started 4.5 s before the window' });
    expect(one({ closed: [snap(d({ endedAt: 11_000 }), { ping: 792, delta: 408 })] })).toMatchObject({ ok: false, detail: 's1 in stream: load:realistic:10 ended 4.5 s before the window’s end' });
    // not closed, the wrong directive, none, no counts
    expect(one({ closed: [atEnd] })).toMatchObject({ ok: false, detail: 's1 in stream: load:realistic:10 did not close' });
    expect(one({ sent: [{ profile: 'burst', seconds: 10 }] })).toMatchObject({ ok: false, detail: expect.stringMatching(/s1 in stream: played load:realistic:10 for load:burst:10/) });
    expect(one({ atEnd: [before], closed: [before] })).toMatchObject({ ok: false, detail: expect.stringMatching(/s1 in stream: played 0 directives of 1 sent/) });
    expect(one({ before: [], atEnd: [], closed: [] })).toMatchObject({ ok: false, detail: 's1 in stream: no counts' });
    // a resume mid-window: a second launch's counts start from zero and are summed
    const second = counts({ pid: 2, launch: 'L2', frames: { ping: 660, delta: 340 }, directives: [d()] });
    expect(one({ atEnd: [before, second], closed: [before, { ...second, directives: [d({ endedAt: 16_500 })] }] }).ok).toBe(true);
  });
  test('the prompt asks: one each 30 s of life, every ask answered once drained; a session with no counts or no start is said', () => {
    expect(promptAskCheck([{ id: 's1', counts: [counts()], liveSeconds: 125 }]).ok).toBe(true);
    expect(promptAskCheck([{ id: 's1', counts: [counts({ prompts: { asked: 4, answered: 3 } })], liveSeconds: 125 }])).toMatchObject({ ok: false, detail: 's1 answered 3 of 4' });
    expect(promptAskCheck([{ id: 's1', counts: [counts({ prompts: { asked: 1, answered: 1 } })], liveSeconds: 125 }])).toMatchObject({ ok: false, detail: expect.stringMatching(/s1 asked 1 in 125 s/) });
    expect(promptAskCheck([{ id: 's1', counts: [], liveSeconds: 125 }])).toMatchObject({ ok: false, detail: 's1 has no counts' });
    expect(promptAskCheck([{ id: 's1', counts: [counts()], liveSeconds: null }])).toMatchObject({ ok: false, detail: 's1 has no recorded start' });
  });
  test('an arm that fails a check is void in every window; a window past the machine limit is void alone', () => {
    const windows = { idle: { metrics: {}, load: null }, stream: { metrics: {}, load: 'other work used 4.2 cores (limit 3.4)' } };
    expect(armWindows(windows, [{ check: 'frame mix', ok: true, detail: '' }])).toEqual({ idle: { valid: true, void: [], metrics: {} }, stream: { valid: false, void: ['other work used 4.2 cores (limit 3.4)'], metrics: {} } });
    expect(armWindows(windows, [{ check: 'frame mix', ok: false, detail: 's1 delta 300 of 340' }]).idle).toEqual({ valid: false, void: ['frame mix: s1 delta 300 of 340'], metrics: {} });
  });
});

describe('the pinned product', () => {
  const git = (status: number, stderr = '') => (args: readonly string[]) => ({ args, status, stderr });
  test('no pin, no check; a pin whose src/ matches runs; one whose src/ differs, or that git cannot read, is refused', () => {
    expect(productRefusal(undefined, git(1))).toBeNull();
    expect(productRefusal('', git(1))).toBeNull();
    const calls: (readonly string[])[] = [];
    expect(productRefusal('a'.repeat(40), (args) => (calls.push(args), { status: 0, stderr: '' }))).toBeNull();
    expect(calls).toEqual([['diff', '--quiet', 'a'.repeat(40), 'HEAD', '--', 'src/']]);
    expect(productRefusal('a'.repeat(40), git(1))).toBe(`src/ differs from the pinned product ${'a'.repeat(40)} (MAWS_LOAD_HEAD_PRODUCT): this comparison would not measure that product, so it is refused`);
    expect(productRefusal('a'.repeat(40), git(128, 'fatal: bad object'))).toMatch(/cannot compare src\/ with the pinned product .*: fatal: bad object/);
  });
});
