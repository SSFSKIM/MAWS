// test/support/load.ts (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1, Interfaces §B): the
// windows, the summary's arithmetic, the machine rule, the probe's counters per window, the counted readings and their
// budget (a pending count asserting nothing), each validity check failing on a fixture that breaks it, an arm made void
// by a failed check, the baseline's spreads, the refusal of a comparison whose product differs from the pinned commit,
// and what an arm does about the machine's other work in bursts: its waits for quiet, its retakes and their bounds (DL-65),
// and the rows read after `cool`'s collection pass (DL-67).
import { describe, expect, test } from 'vitest';
import { PRIMARY } from '../../scripts/load-compare.mjs';
import {
  COUNTED_WINDOWS,
  LOAD_BASELINE,
  LOAD_HEAD_PRODUCT,
  LOAD_COUNT_BUDGET,
  MEASURED_WINDOWS,
  armWindows,
  baselineSpreads,
  collectedMetrics,
  COLLECTED,
  NO_V8_ROLES,
  budgetCheck,
  burstCheck,
  paintedInTake,
  countReadings,
  countEdge,
  gitPassCheck,
  gitStatusCheck,
  MISSED_STATUS_PERIOD_S,
  SHOWN_STATUS_PERIOD_S,
  h0Unmatched,
  longTasksIn,
  loadConfig,
  samplesIn,
  unheldOwners,
  checksPanelHolds,
  cpuVoid,
  outsideCores,
  OUTSIDE_LIMIT_CORES,
  BURST_WAIT_MS,
  loadVoid,
  quietCores,
  retakeOf,
  spareMs,
  testMinutes,
  waitBoundMs,
  waitForQuiet,
  waitsForQuiet,
  peakLoad,
  probeDelta,
  probeCheck,
  probeGaps,
  probeRolesOf,
  probeOffReason,
  productRefusal,
  drainedCounts,
  promptAskCheck,
  shownCheck,
  unanswered,
  surfacesCheck,
  transcriptCheck,
  verdict,
  windowMetrics,
  windowPlan,
  windowStreamCheck,
  type ProbeLine,
  type Sample,
  type StubCounts,
  type StubDirective,
} from './load';

describe('windows', () => {
  test('the measured scene runs every window of Design §1 for its length, in order; the counted scene its own', () => {
    expect(MEASURED_WINDOWS.map((w) => `${w.name} ${w.seconds}`)).toEqual(['floor 180', 'settle 120', 'idle 240', 'idle.panel-hidden 60', 'stream 360', 'stream.burst 60', 'stream.board 120', 'stream.window-hidden 60', 'cool 300']);
    expect(COUNTED_WINDOWS.map((w) => `${w.name} ${w.seconds}`)).toEqual(['settle 120', 'idle 60', 'idle.panel-hidden 60', 'stream 60', 'stream.burst 60', 'stream.board 60', 'stream.window-hidden 60']);
  });
  test('MAWS_LOAD_WINDOWS records the windows it names, and plays every window of the built scene before the last of them, so a repeat keeps their aging; an unknown one is refused', () => {
    const plan = (only: string) => windowPlan('measured', only).map((w) => `${w.name}${w.record ? '' : ' (played)'}`);
    expect(plan('stream,settle,stream.burst')).toEqual(['settle', 'idle (played)', 'idle.panel-hidden (played)', 'stream', 'stream.burst']);
    expect(plan('settle,stream,stream.burst,stream.board,stream.window-hidden')).toEqual(['settle', 'idle (played)', 'idle.panel-hidden (played)', 'stream', 'stream.burst', 'stream.board', 'stream.window-hidden']);
    expect(plan('settle,idle,idle.panel-hidden')).toEqual(['settle', 'idle', 'idle.panel-hidden']);
    expect(plan('floor,settle')).toEqual(['floor', 'settle']); // the floor runs before the build: only when named
    expect(windowPlan('measured').every((w) => w.record)).toBe(true);
    expect(windowPlan('measured').length).toBe(9);
    expect(windowPlan('counted', '').length).toBe(7);
    expect(() => windowPlan('measured', 'settle,stream.fast')).toThrow(/stream\.fast/);
    expect(() => windowPlan('counted', 'cool')).toThrow(/cool/); // not a window of the counted scene
  });
});

describe('the run’s switches', () => {
  const env = (o: Record<string, string> = {}) => ({ MAWS_LOAD_PERF: '1', ...o });
  test('the tested arm is the checkout itself unless MAWS_LOAD_HEAD_PRODUCT pins a product', () => {
    expect(loadConfig(env()).headProduct).toBeNull();
    expect(loadConfig(env({ MAWS_LOAD_AB: '1' })).headProduct).toBeNull();
    expect(loadConfig(env({ MAWS_LOAD_HEAD_PRODUCT: '' })).headProduct).toBeNull();
    expect(loadConfig(env({ MAWS_LOAD_AB: '1', MAWS_LOAD_HEAD_PRODUCT: 'a'.repeat(40) })).headProduct).toBe('a'.repeat(40));
  });
  test('one mode a run: switches that ask for two are refused, whatever else is set; none asks for no run', () => {
    // `MAWS_LOAD_COUNTS=1 pnpm e2e:load-ab` would otherwise run measured and be judged counted
    expect(() => loadConfig({ MAWS_LOAD_COUNTS: '1', MAWS_LOAD_PERF: '1', MAWS_LOAD_AB: '1' })).toThrow(/MAWS_LOAD_COUNTS=1 and MAWS_LOAD_PERF=1/);
    expect(() => loadConfig({ MAWS_LOAD_COUNTS: '1', MAWS_LOAD_PERF: '1' })).toThrow(/one load mode/);
    expect(() => loadConfig({ MAWS_LOAD_PERF: '1', MAWS_LOAD_DIAG: '1' })).toThrow(/MAWS_LOAD_PERF=1 and MAWS_LOAD_DIAG=1/);
    expect(loadConfig({ MAWS_LOAD_COUNTS: '1' }).mode).toBe('counted');
    expect(loadConfig({ MAWS_LOAD_PERF: '1' }).mode).toBe('measured');
    expect(loadConfig({ MAWS_LOAD_DIAG: '1' }).mode).toBe('diag');
    expect(loadConfig({})).toMatchObject({ mode: null, windows: [] }); // the spec file loads in every e2e group, and skips
  });
  test('MAWS_LOAD_DIAG_ONLY takes one diagnostic of a diag run: refused in any other run, and when it names none that runs alone', () => {
    expect(loadConfig({ MAWS_LOAD_DIAG: '1' }).diagOnly).toBeNull();
    expect(loadConfig({ MAWS_LOAD_DIAG: '1', MAWS_LOAD_DIAG_ONLY: 'terminals' }).diagOnly).toBe('terminals');
    expect(() => loadConfig({ MAWS_LOAD_DIAG: '1', MAWS_LOAD_DIAG_ONLY: 'cadence' })).toThrow(/names cadence/);
    expect(() => loadConfig(env({ MAWS_LOAD_DIAG_ONLY: 'terminals' }))).toThrow(/needs MAWS_LOAD_DIAG=1/);
  });
  test('a counted run is the tested build alone: with an A/B/A it is refused', () => {
    expect(() => loadConfig({ MAWS_LOAD_COUNTS: '1', MAWS_LOAD_AB: '1' })).toThrow(/counted scene .* A\/B\/A/);
    expect(loadConfig({ MAWS_LOAD_COUNTS: '1' }).ab).toBe(false);
    expect(loadConfig(env({ MAWS_LOAD_AB: '1' })).ab).toBe(true);
  });
  test('the scene takes only a mix it can build: four tabs or more, and at least one session without a tab', () => {
    const variant = (sessions: number, tabs: number) => loadConfig(env({ MAWS_LOAD_SESSIONS: String(sessions), MAWS_LOAD_TABS: String(tabs) }));
    for (const [sessions, tabs] of [[10, 5], [20, 10], [5, 4], [10, 9]] as const) expect(variant(sessions, tabs)).toMatchObject({ sessions, tabs });
    expect(() => variant(10, 3)).toThrow(/10 sessions, 3 tabs/); // the background streamer would have no tab
    expect(() => variant(10, 10)).toThrow(/10 sessions, 10 tabs/); // no untabbed streamer
    expect(() => variant(4, 4)).toThrow(/4 sessions, 4 tabs/);
    expect(() => variant(10, 0)).toThrow(/MAWS_LOAD_TABS is not a count/);
  });
});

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
  test('each role’s footprint at the sample after the pass, summed as a window sums it; the stubs, the scene’s, have no row', () => {
    const m = collectedMetrics(sample, new Set([1, 2, 4, 5, 7, 8]));
    expect(COLLECTED).toBe('.collected');
    expect(m).toEqual({
      'mem.engine-host.collected': { value: 150, unit: 'MiB' },
      'mem.gpu.collected': { value: 80, unit: 'MiB' }, // runs no V8: read as it stands
      'mem.main.collected': { value: 90, unit: 'MiB' },
      'mem.mawsd.collected': { value: 60, unit: 'MiB' },
      'mem.renderer.collected': { value: 200, unit: 'MiB' },
      'mem.session-host.collected': { value: 50, unit: 'MiB' }, // Go: read as it stands
      'mem.tab.collected': { value: 38, unit: 'MiB' },
      'mem.maws.collected': { value: 90 + 200 + 80 + 60 + 150 + 50, unit: 'MiB' },
      'mem.tabs.collected': { value: 38, unit: 'MiB' },
    });
    expect([...NO_V8_ROLES].sort()).toEqual(['gpu', 'session-host', 'utility']);
  });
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
  test('the window’s CPU and wakeup rows are its regular samples’: the sample after the pass falls past its clock', () => {
    const regular: Sample[] = [
      { at: 0, window: 'cool', procs: [{ pid: 1, role: 'main', footprintKiB: 100 * 1024, cpuMs: 0, wakeups: 0 }] },
      { at: 300_000, window: 'cool', procs: [{ pid: 1, role: 'main', footprintKiB: 120 * 1024, cpuMs: 3_000, wakeups: 500 }] },
    ];
    const after: Sample = { at: 330_000, window: 'cool.collected', procs: [{ pid: 1, role: 'main', footprintKiB: 95 * 1024, cpuMs: 4_500, wakeups: 900 }] };
    const m = windowMetrics(samplesIn([...regular, after], 0, 300_000));
    expect([m['cpu.main'], m['wakeups.main'], m['mem.main']]).toEqual([{ value: 0.6, unit: 's/min' }, { value: 100, unit: '/min' }, { value: 120, unit: 'MiB' }]);
    expect(collectedMetrics(after, new Set([1]))['mem.main.collected']).toEqual({ value: 95, unit: 'MiB' });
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
  test('other work is the machine’s busy cores less the scene’s own tree, averaged over the window', () => {
    expect(outsideCores(series([3, 3, 3], [1, 1, 1]))).toBe(2);
    expect(outsideCores(series([2, 6, 2], [0, 0, 0]))).toBe(3.33);
  });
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
  test('the 1-minute load is a column: the peak inside, the reading just before included', () => {
    const host = [3, 6, 2, 2].map((load1, i) => ({ at: i * 30_000, load1 }));
    expect(peakLoad(host, 15_000, 90_000)).toBe(6);
    expect(peakLoad(host, 45_000, 90_000)).toBe(6);
    expect(peakLoad([], 0, 60_000)).toBeNull();
  });
});

describe('the machine’s other work in bursts (DL-65)', () => {
  const MIN = 60_000;
  // a reading every 5 s: `busy` the machine's busy cores over each 5 s step, the scene's own tree using `tree` cores throughout
  const every5s = (busy: number[], tree = 0, from = 0): Sample[] => {
    let busyMs = 0;
    return [0, ...busy].map((_, i) => {
      if (i > 0) busyMs += busy[i - 1]! * 5_000;
      return { at: from + i * 5_000, window: null, procs: [{ pid: 1, role: 'main', footprintKiB: 1, cpuMs: tree * 5_000 * i, wakeups: 0 }], machine: { user: busyMs, nice: 0, sys: 0, idle: 10 * 5_000 * i - busyMs, irq: 0 } };
    });
  };

  test('quiet is other work over the last minute alone, the tree left out; a stretch the readings do not cover gives none yet', () => {
    const burstThenCalm = every5s([...Array<number>(12).fill(8), ...Array<number>(12).fill(2)]); // two minutes: loud, then calm
    expect(quietCores(burstThenCalm, 120_000)).toBe(2); // the burst is over a minute ago
    expect(quietCores(burstThenCalm, 60_000)).toBe(8);
    expect(quietCores(every5s(Array<number>(12).fill(5), 3), 60_000)).toBe(2); // busy, but the scene's own
    expect(quietCores(every5s([9, 9, 9]), 15_000)).toBeNull(); // 15 s of readings: not yet a minute
    expect(quietCores(every5s(Array<number>(12).fill(2)).map((s) => ({ at: s.at, window: s.window, procs: s.procs })), 60_000)).toBeNull(); // no machine reading
  });

  test('before a launch, the reading starts after the instrument’s own work: the last arm’s close, the checkout reset, a pinned build', () => {
    const ownThenCalm = every5s([...Array<number>(12).fill(7), ...Array<number>(24).fill(2)]); // a minute of the instrument's own work, then calm
    expect(quietCores(ownThenCalm, 90_000)).toBe(4.5); // read over it, the calm looks loud
    expect(quietCores(ownThenCalm, 90_000, 60_000)).toBeNull(); // from `since`: not yet a minute
    expect(quietCores(ownThenCalm, 120_000, 60_000)).toBe(2);
  });

  const clock = () => {
    let t = 0;
    const slept: number[] = [];
    return { now: () => t, slept, sleep: async (ms: number) => void (slept.push(ms), (t += ms)) };
  };

  test('a wait for quiet ends the moment the last minute is under the limit, or at its bound, and says whether other work was over it', async () => {
    const at = clock();
    expect(await waitForQuiet(() => 2.1, { boundMs: 10 * MIN, ...at })).toEqual({ ms: 0, cores: 2.1, after: 2.1, quiet: true, loud: false });
    expect(at.slept).toEqual([]);

    const calming = clock();
    const readings = [6.2, 5.0, 4.1, 3.2];
    expect(await waitForQuiet(() => readings.shift()!, { boundMs: 10 * MIN, ...calming })).toEqual({ ms: 15_000, cores: 6.2, after: 3.2, quiet: true, loud: true });

    const stuck = clock();
    expect(await waitForQuiet(() => 7, { boundMs: 12_000, ...stuck })).toEqual({ ms: 12_000, cores: 7, after: 7, quiet: false, loud: true });
    expect(stuck.slept).toEqual([5_000, 5_000, 2_000]); // never past the bound

    const warming = clock(); // the meter has not yet a minute of readings, then finds it quiet
    const warm = [null, null, 2.0];
    expect(await waitForQuiet(() => warm.shift()!, { boundMs: 10 * MIN, ...warming })).toEqual({ ms: 10_000, cores: null, after: 2.0, quiet: true, loud: false });

    const none = clock();
    expect(await waitForQuiet(() => 7, { boundMs: 0, ...none })).toEqual({ ms: 0, cores: 7, after: 7, quiet: false, loud: true });
    expect(none.slept).toEqual([]);
  });

  test('an A/B/A’s timeout carries the 20 minutes its job holds for a pinned product’s build, pinned or not; a single run’s is as it was', () => {
    const env = (extra: Record<string, string>) => loadConfig({ MAWS_LOAD_PERF: '1', ...extra });
    expect(testMinutes(env({}))).toBe(43); // 25 minutes of windows, 8 of setup, 10 more
    expect(testMinutes(env({ MAWS_LOAD_AB: '1' }))).toBe(129);
    expect(testMinutes(env({ MAWS_LOAD_AB: '1', MAWS_LOAD_HEAD_PRODUCT: 'a'.repeat(40) }))).toBe(129); // E2E_MINUTES load-ab=170 holds this already
    expect(testMinutes(env({ MAWS_LOAD_AB: '1', MAWS_LOAD_WINDOWS: 'settle,idle,idle.panel-hidden' }))).toBe(75);
    expect(testMinutes(env({ MAWS_LOAD_AB: '1', MAWS_LOAD_WINDOWS: 'settle,stream,stream.burst,stream.board,stream.window-hidden' }))).toBe(105);
    expect(testMinutes(loadConfig({ MAWS_LOAD_COUNTS: '1' }))).toBe(26);
  });

  test('the spare is what the deadline leaves past every arm’s planned length and the margin: an unpinned A/B/A starts with its 20 minutes, a pinned build spends them, a single run has none', () => {
    const arm = 33 * MIN;
    const ab = { deadline: 129 * MIN, armMs: arm };
    expect(spareMs({ ...ab, armStart: 1 * MIN, spentMs: 0, armsAfter: 2 })).toBe(19 * MIN);
    expect(spareMs({ ...ab, armStart: 1 * MIN, spentMs: 15 * MIN, armsAfter: 2 })).toBe(4 * MIN);
    expect(spareMs({ ...ab, armStart: 1 * MIN, spentMs: 25 * MIN, armsAfter: 2 })).toBe(0); // never below nothing
    expect(spareMs({ ...ab, armStart: 19 * MIN, spentMs: 0, armsAfter: 2 })).toBe(1 * MIN); // after an 18-minute pinned build
    expect(spareMs({ ...ab, armStart: 40 * MIN, spentMs: 0, armsAfter: 1 })).toBe(13 * MIN); // the second arm, after a first that ran 31 minutes and waited 8
    expect(spareMs({ deadline: 43 * MIN, armMs: arm, armStart: 20_000, spentMs: 0, armsAfter: 0 })).toBe(0);
  });

  test('only an A/B/A’s arms wait for quiet or retake: a single run (#1050’s baseline among them) reads as it did, and the counted scene reads no CPU', () => {
    const asks = (env: Record<string, string>) => waitsForQuiet(loadConfig(env));
    expect(asks({ MAWS_LOAD_PERF: '1', MAWS_LOAD_AB: '1' })).toBe(true);
    expect(asks({ MAWS_LOAD_PERF: '1', MAWS_LOAD_AB: '1', MAWS_LOAD_WINDOWS: 'settle,stream,stream.burst' })).toBe(true);
    expect(asks({ MAWS_LOAD_PERF: '1' })).toBe(false);
    expect(asks({ MAWS_LOAD_PERF: '1', MAWS_LOAD_SESSIONS: '20', MAWS_LOAD_TABS: '10' })).toBe(false);
    expect(asks({ MAWS_LOAD_COUNTS: '1' })).toBe(false);
    expect(asks({ MAWS_LOAD_DIAG: '1' })).toBe(false);
  });

  test('the arm waits before it launches and before its build for as long as the spare allows, before stream.burst for 2 minutes at most, and nowhere else', () => {
    expect(waitBoundMs('launch', 19 * MIN)).toBe(19 * MIN);
    expect(waitBoundMs('build', 4 * MIN)).toBe(4 * MIN);
    expect(waitBoundMs('stream.burst', 19 * MIN)).toBe(BURST_WAIT_MS);
    expect(BURST_WAIT_MS).toBe(2 * MIN);
    expect(waitBoundMs('stream.burst', 30_000)).toBe(30_000);
    for (const name of ['floor', 'settle', 'idle', 'idle.panel-hidden', 'stream', 'stream.board', 'stream.window-hidden', 'cool']) expect(waitBoundMs(name, 19 * MIN), name).toBe(0);
  });

  test('a loud stream.burst is retaken once, after its directives closed, when the spare covers the retake; every other window says why it is not', () => {
    const burst = { window: 'stream.burst', seconds: 60, takes: 1, cores: 5.2, closed: true, spareMs: 10 * MIN };
    expect(retakeOf(burst)).toEqual({ retake: true, waitMs: BURST_WAIT_MS });
    expect(retakeOf({ ...burst, spareMs: 2 * MIN })).toEqual({ retake: true, waitMs: 30_000 }); // the minute, 30 s of its edges, and what is left to wait
    expect(retakeOf({ ...burst, spareMs: 80_000 })).toEqual({ retake: false, why: 'the run has no spare time left for a retake' });
    expect(retakeOf({ ...burst, takes: 2 })).toEqual({ retake: false, why: 'it was retaken once already' });
    expect(retakeOf({ ...burst, closed: false })).toEqual({ retake: false, why: 'its directives had not closed' });
    expect(retakeOf({ ...burst, cores: OUTSIDE_LIMIT_CORES })).toEqual({ retake: false, why: null }); // at the limit is not over it
    expect(retakeOf({ ...burst, cores: null })).toEqual({ retake: false, why: null }); // no reading is not other work
    const why = (window: string) => {
      const decision = retakeOf({ ...burst, window, seconds: MEASURED_WINDOWS.find((w) => w.name === window)!.seconds });
      return decision.retake ? 'retaken' : decision.why;
    };
    for (const name of ['settle', 'idle', 'idle.panel-hidden', 'stream']) expect(why(name), name).toBe('it reads the scene at its place after the build, where the hidden tabs suspend during stream');
    for (const name of ['floor', 'stream.board', 'stream.window-hidden']) expect(why(name), name).toBe('it enters no comparison');
    expect(why('cool')).toBe('it reads the scene from the moment the streams end');
  });

  test('a window still loud says what the arm did about it: its retake’s reading after the take set aside, or why it was not retaken', () => {
    expect(loadVoid(3.1, { setAside: [5.2], why: null })).toBeNull(); // retaken, and quiet: valid
    expect(loadVoid(6.1, { setAside: [5.2], why: null })).toBe(`other work used 6.1 cores (limit ${OUTSIDE_LIMIT_CORES}) in its retake, after 5.2 in the take set aside (DL-65)`);
    expect(loadVoid(5.9, { setAside: [], why: 'it enters no comparison' })).toBe(`other work used 5.9 cores (limit ${OUTSIDE_LIMIT_CORES}); not retaken: it enters no comparison (DL-65)`);
    expect(loadVoid(5.9, { setAside: [], why: null })).toBe(`other work used 5.9 cores (limit ${OUTSIDE_LIMIT_CORES})`);
    expect(loadVoid(null, { setAside: [], why: 'it enters no comparison' })).toBe('no CPU reading'); // not other work: no retake to speak of
    expect(loadVoid(2.0, { setAside: [], why: null })).toBeNull();
  });

  test('the spare is spent only on windows the comparison reads', () => {
    const read = new Set(PRIMARY.flatMap((p) => p.windows));
    const retaken = MEASURED_WINDOWS.filter((w) => retakeOf({ window: w.name, seconds: w.seconds, takes: 1, cores: 9, closed: true, spareMs: 60 * MIN }).retake).map((w) => w.name);
    expect(retaken).toEqual(['stream.burst']);
    for (const name of retaken) expect(read.has(name), name).toBe(true);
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
  test('the bytes a counter carries are kept beside its count', () => {
    const withBytes = (at: number, n: number, bytes: number): ProbeLine => ({ ...line('mawsd', 11, 'b:1', at, {}), counters: { 'socket.out.session.eventBatch#s1': { n, bytes } } });
    const delta = probeDelta([withBytes(0, 10, 1_000), withBytes(60_000, 70, 9_000)], 0, 60_000);
    expect(delta.counters['mawsd:socket.out.session.eventBatch#s1']).toBe(60);
    expect(delta.bytes['mawsd:socket.out.session.eventBatch#s1']).toBe(8_000);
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
  test('the roles a window needs: the floor runs before any session, so only main', () => {
    expect(probeRolesOf('floor')).toEqual(['main']);
    expect(probeRolesOf('stream')).toEqual(['main', 'mawsd', 'engine-host']);
  });
  test('a build that has the probe proves it in every window: each role’s lines, and the page’s counters', () => {
    expect(probeCheck([{ name: 'idle', gaps: [] }], true).ok).toBe(true);
    expect(probeCheck([{ name: 'idle', gaps: ['mawsd'] }, { name: 'stream', gaps: [] }], false)).toMatchObject({ ok: false, detail: 'no mawsd line in idle; the page has no probe' });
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
  test('each hop by session per second, the unshown share of the shown session’s batches, and spawns per minute', () => {
    const r = countReadings({ counters, bytes: { 'engine-host:socket.out.session.eventBatch#s1': 120_000, 'mawsd:socket.out.session.eventBatch#s2': 30_000 }, renderer: { 'ipc.in.session.eventBatch': 1800, 'ipc.validate.session.eventBatch': 1800, 'ipc.listener.session.eventBatch': 14400 }, seconds: 60, sessions, idle: ['s4'], gaps: [], roots: 1 });
    expect(r.metrics['h0.frames#s1']).toEqual({ value: 2.0167, unit: '/s' }); // to four places
    expect(r.metrics['h1.batches#s3']).toEqual({ value: 2.5, unit: '/s' });
    expect(r.metrics['h1.bytes#s1']).toEqual({ value: 2_000, unit: 'B/s' });
    expect(r.metrics['h2.bytes#s2']).toEqual({ value: 500, unit: 'B/s' });
    expect(r.metrics['h2.bytes#s1']).toEqual({ value: 0, unit: 'B/s' });
    expect(r.metrics['h4.listeners']).toEqual({ value: 240, unit: '/s' });
    expect(r.readings['h1.unshown-share']).toBeCloseTo((590 / 600) * 100);
    expect(r.readings['h2.unshown-share']).toBe(50);
    expect(r.readings['h3.unshown-share']).toBe(0);
    expect(r.readings['status.out.unchanged']).toBe(2);
    expect(r.readings['spawn.git.status']).toBe(24);
    expect(r.readings['spawn.git.other']).toBe(6);
    expect(r.readings['spawn.git.rev-parse']).toBe(4); // each git form apart, per minute per root
    expect(r.readings['spawn.git.remote']).toBe(2);
    expect(r.readings).not.toHaveProperty('git.time-share'); // dropped (DL-47): a pass's status and stash overlap, so summed wall time counts twice
    expect(r.readings.seconds).toBe(60); // the span the window's counts cover: gitPassCheck turns rates back into counts
    expect(r.readings['files.list']).toBe(6);
    expect(r.readings['git.missed']).toBe(0); // perf-under-load M19: no missed file event counted
    expect(countReadings({ counters: { ...counters, 'mawsd:git.missed': 2 }, bytes: {}, renderer: null, seconds: 60, sessions, idle: [], gaps: [], roots: 1 }).readings['git.missed']).toBe(2); // a count, not a rate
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
  // perf-under-load M7, review round 2 (board 951): an older build has no holds gauges, so the check must not run there
  test('checksPanelHolds: only a counted run of the head build, where the gauges must exist', () => {
    expect(checksPanelHolds('counted', 'head')).toBe(true);
    expect(checksPanelHolds('counted', 'base')).toBe(false);
    expect(checksPanelHolds('measured', 'head')).toBe(false);
    expect(checksPanelHolds('measured', 'base')).toBe(false);
  });
  test('unheldOwners: the owners named that hold nothing by the gauges, before the side column is hidden', () => {
    expect(unheldOwners({ 'files.holds.files': 3, 'git.holds.files': 1, 'files.holds.viewer': 1, 'git.holds.review': 1 }, ['files', 'viewer', 'review'])).toEqual([]);
    expect(unheldOwners({ 'files.holds.files': 3, 'git.holds.review': 0 }, ['files', 'viewer', 'review'])).toEqual(['viewer', 'review']);
    expect(unheldOwners(null, ['files'])).toEqual(['files']);
  });
  test('the idle set is every session idle in the window, a streamer while it is idle among them', () => {
    const idle = countReadings({ counters: { 'engine-host:status.out#s1': 3, 'engine-host:status.out#s4': 2 }, bytes: {}, renderer: {}, seconds: 60, sessions, idle: sessions.live, gaps: [], roots: 1 });
    expect(idle.readings['status.out.unchanged']).toBe(5);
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
  test('H0 over the run, the host drained: a streaming session whose rows reached the host other than exactly as its stub wrote them', () => {
    expect(h0Unmatched({ s1: 1_005, s2: 1_000, s3: 0 }, { s1: 1_005, s2: 1_000, s3: 0 }, ['s1', 's2', 's3'])).toBe(0);
    expect(h0Unmatched({ s1: 1_004, s2: 1_000, s3: 0 }, { s1: 1_005, s2: 1_000, s3: 0 }, ['s1', 's2', 's3'])).toBe(1); // one row short
    expect(h0Unmatched({ s1: 1_005 }, { s1: 1_005, s2: 1 }, ['s1', 's2'])).toBe(1); // a session the host never counted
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
  test('a timer-driven count passes one tick of window phase over its ceiling, the ceiling staying the count read; nothing else has an allowance', () => {
    const budget = { listed: { window: 'idle', target: 0, max: 30, since: 'abc1234', allowance: 1 }, plain: { window: 'idle', target: 0, max: 30, since: 'abc1234' } } as const;
    expect(budgetCheck({ idle: { listed: 31, plain: 30 } }, budget).misses).toEqual([]);
    expect(budgetCheck({ idle: { listed: 31.02, plain: 30.02 } }, budget).misses).toEqual([
      'listed in idle: 31.02 over its ceiling 30 and its tick of window phase (1) (read at abc1234)',
      'plain in idle: 30.02 over its ceiling 30 (read at abc1234)',
    ]);
    // the timer-driven entries: the 2 s listing, and the git pass's three commands other than status; one tick each
    const allowed = Object.fromEntries(Object.entries(LOAD_COUNT_BUDGET).flatMap(([key, entry]) => ('allowance' in entry ? [[key, entry.allowance]] : [])));
    expect(allowed).toEqual({ 'files.list': 1 });
  });
  test('the budget holds the counted run that first read the H4 counts and the holds gauges (8a2b626b1) as read: no miss, nothing left to record, nothing pending', () => {
    // that run's readings in the windows the budget names (e2e:load-counts, counts.json); files.list carries the release
    // grace's tail that DL-48 moved outside the clock, still under M1's ceiling
    const read = {
      idle: { 'status.out.unchanged': 0 },
      stream: { 'h0.unmatched': 0, 'h1.unshown-share': 100, 'h2.unshown-share': 100, 'h3.unshown-share': 100, 'h4.unwanted.validations': 0, 'h4.unwanted.listeners': 0, 'h4.asks.not-once': 0, 'h4.unscanned': 0 },
      'idle.panel-hidden': { 'holds.panel': 0, 'files.list': 8.1262, 'spawn.git.status': 5.0789, 'spawn.git.other': 15.2367 },
    };
    const check = budgetCheck(read);
    expect(check.misses).toEqual([]);
    expect(check.pending).toEqual([]);
    expect(check.reached).toEqual([]);
    expect(check.reported).toEqual(['h1.unshown-share in stream: 100 (reported, not bounded: DL-50)', 'h2.unshown-share in stream: 100 (reported, not bounded: DL-50)', 'h3.unshown-share in stream: 100 (reported, not bounded: DL-50)']);
    // the first counted run (037356305) read no H4 count and no gauge: against the budget now, those are misses
    const first = budgetCheck({ ...read, stream: { ...read.stream, 'h4.unwanted.validations': null }, 'idle.panel-hidden': { ...read['idle.panel-hidden'], 'holds.panel': null } });
    expect(first.misses).toEqual(['h4.unwanted.validations in stream: not read', 'holds.panel in idle.panel-hidden: not read']);
  });
  test('H1 to H3 are reported, not bounded (Acceptance 4, DL-50): a share over 100% or unread fails nothing and is said', () => {
    for (const key of ['h1.unshown-share', 'h2.unshown-share', 'h3.unshown-share']) expect(LOAD_COUNT_BUDGET[key], key).toBeUndefined();
    const check = budgetCheck({ stream: { 'h1.unshown-share': 103.4, 'h2.unshown-share': null } }, {});
    expect(check.misses).toEqual([]);
    expect(check.reported).toEqual(['h1.unshown-share in stream: 103.4 (reported, not bounded: DL-50)', 'h2.unshown-share in stream: not read (reported, not bounded: DL-50)', 'h3.unshown-share in stream: not read (reported, not bounded: DL-50)']);
  });
  test('neither git rate has a budget entry: the passes are held by gitPassCheck (DL-49), git status by gitStatusCheck (DL-53)', () => {
    expect(LOAD_COUNT_BUDGET['spawn.git.other']).toBeUndefined();
    expect(LOAD_COUNT_BUDGET['spawn.git.status']).toBeUndefined();
  });
  test('the budget names a window and a target for every counted bound, and records no ceiling it has not read', () => {
    for (const [key, entry] of Object.entries(LOAD_COUNT_BUDGET)) {
      expect(COUNTED_WINDOWS.map((w) => w.name), key).toContain(entry.window);
      expect(Number.isFinite(entry.target), key).toBe(true);
      expect('pending' in entry || ('max' in entry && /^[0-9a-f]{7,40}$/.test(entry.since)), key).toBe(true);
    }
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
  // the counted runs' per-minute readings, typed from their counts.json: 037356305 (M1's first) and 7a984b41a (Landing 2).
  // Those files predate the `seconds` reading, so each span here is assumed: a minute and a little probe phase
  const firstIdle = { 'spawn.git.status': 3.99, 'spawn.git.other': 11.97, seconds: 60.15 };
  const landing2Idle = { 'spawn.git.status': 7.99, 'spawn.git.other': 23.97, seconds: 60.075 };
  // stash and config one a pass, as status; the other forms as read (their sum is the 47 a minute the budget failed on)
  const landing2Hidden = { 'spawn.git.status': 10.99, 'spawn.git.rev-parse': 18.98, 'spawn.git.stash': 10.99, 'spawn.git.config': 10.99, 'spawn.git.ls-files': 4, 'spawn.git.check-ignore': 2, 'spawn.git.other': 46.96, seconds: 60.055 };
  test('a pass is rev-parse, status, stash and config: the clean runs pass at any pass rate', () => {
    expect(gitPassCheck({ idle: firstIdle }, ['idle'])).toEqual([]);
    expect(gitPassCheck({ idle: firstIdle, 'idle.panel-hidden': { 'spawn.git.status': 4.9942, 'spawn.git.other': 16.9802, seconds: 60.07 } })).toEqual([]); // 037356305's, its sum alone: 17 against 15, within the tick
    expect(gitPassCheck({ idle: landing2Idle }, ['idle'])).toEqual([]); // twice the passes of 037356305, the same composition
    expect(gitPassCheck({ idle: landing2Idle, 'idle.panel-hidden': { ...landing2Hidden, 'spawn.git.rev-parse': 10.99, 'spawn.git.ls-files': 0, 'spawn.git.check-ignore': 0, 'spawn.git.other': 32.97 } })).toEqual([]);
  });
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
  test('the hidden panel’s zero is judged from the window’s own start: a command Files ran before the side column hid is not the window’s, one after it is', () => {
    // review round 4: the probe writes a line each second; the last line before the hide is at 5.0 s, a visible Files'
    // ls-files ends at 5.25 s, another started at 5.4 s ends at 5.7 s, and the side column hides at 5.5 s
    const roles = ['main', 'mawsd', 'engine-host'] as const;
    const passes = Array.from({ length: 14 }, (_, i) => 2_100 + i * 5_000); // a status pass every 5 s
    const lines = (lsFiles: readonly number[]): ProbeLine[] =>
      roles.flatMap((role) =>
        Array.from({ length: 80 }, (_, i) => {
          const at = i * 1_000;
          const by = (ends: readonly number[]) => ends.filter((t) => t <= at).length;
          const git = role === 'mawsd' ? { 'spawn.git.status': by(passes), 'spawn.git.rev-parse': by(passes), 'spawn.git.stash': by(passes), 'spawn.git.config': by(passes), 'spawn.git.ls-files': by(lsFiles) } : {};
          return { at, role, pid: roles.indexOf(role) + 1, run: `${role}:1`, counters: Object.fromEntries(Object.entries(git).map(([k, n]) => [k, { n, bytes: null }])), gauges: {}, mem: { rss: 0, heapTotal: 0, heapUsed: 0, external: 0, arrayBuffers: 0 }, loop: { p50: 0, p99: 0, max: 0 } };
        }),
      );
    const judged = (all: ProbeLine[], from: number) => {
      const delta = probeDelta(all, from, from + 60_000);
      const gaps = probeGaps(all, from, from + 60_000, roles, 1_000);
      return gitPassCheck({ 'idle.panel-hidden': countReadings({ counters: delta.counters, bytes: {}, renderer: {}, seconds: delta.seconds, sessions: { shown: 's1', unshown: [], streaming: [], live: [] }, idle: [], gaps, roots: 1 }).readings }, ['idle.panel-hidden']);
    };
    const hiddenAt = 5_500;
    const setup = lines([5_250, 5_700]);
    // counted from the last line before the hide, the setup's two listings are the window's
    expect(judged(setup, hiddenAt)).toEqual(['git in idle.panel-hidden: ls-files 2 in 60 s, not a status pass’s command']);
    // counted from the window's own edge, the first line every role wrote after the hide, they are not
    const from = countEdge(setup, hiddenAt, roles);
    expect(from).toBe(6_000);
    expect(judged(setup, from!)).toEqual([]);
    // a listing that starts once the column is hidden is the window's, and fails it
    expect(judged(lines([5_250, 5_700, 20_300]), from!)).toEqual(['git in idle.panel-hidden: ls-files 1 in 60 s, not a status pass’s command']);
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
  // board 951, Landing 3's counted run at 21592cd9a: the final counts were read a fixed while after the drain, so an ask
  // that fired in that while (an unshown session's, open the host's 4 s until refused) was read open. Each session's
  // asks start at its attach, so the unshown sessions' run in step and all were read open at once (16 of 17, nine times).
  // The counts the check reads are the ones read once every ask they hold is answered, or the last read at the bound.
  test('the final counts are read once their asks are drained, an ask that fired after a first drained read waited for', async () => {
    const reads = [counts({ prompts: { asked: 17, answered: 16 } }), counts({ prompts: { asked: 17, answered: 17 } })];
    let at = 0;
    const read = async () => [reads[Math.min(at++, reads.length - 1)]!];
    const drained = (list: StubCounts[]) => list.every((c) => c.prompts.asked === c.prompts.answered);
    const sleep = async () => {};
    expect(await drainedCounts(read, drained, { byMs: 15_000, pauseMs: 500, sleep, now: () => 0 })).toEqual([reads[1]]);
    // never drained: the last read at the bound, which the check then judges
    let clock = 0;
    const open = async () => [reads[0]!];
    expect(await drainedCounts(open, drained, { byMs: 15_000, pauseMs: 500, sleep: async (ms) => void (clock += ms), now: () => clock })).toEqual([reads[0]]);
    expect(clock).toBe(15_000);
  });
  test('prompt asks: a process ended with an ask in flight leaves that one unanswered, and only that one', () => {
    // the idle release ends a session 15 minutes after its last turn, which lands within the host's 4 s answer of its 30th
    // ask (30 s apart): the release, not a missed answer, leaves it open; a live process answers every ask
    const ended = (asked: number, answered: number) => counts({ prompts: { asked, answered }, exited: true });
    expect(promptAskCheck([{ id: 's1', counts: [ended(30, 29)], liveSeconds: 905 }]).ok).toBe(true);
    expect(promptAskCheck([{ id: 's1', counts: [ended(30, 28)], liveSeconds: 905 }])).toMatchObject({ ok: false, detail: 's1 answered 28 of 30' });
    expect(promptAskCheck([{ id: 's1', counts: [counts({ prompts: { asked: 30, answered: 29 } })], liveSeconds: 905 }])).toMatchObject({ ok: false, detail: 's1 answered 29 of 30' });
    // a resumed session's processes: each ended one may leave its own in flight, the live one none
    expect(promptAskCheck([{ id: 's1', counts: [ended(4, 3), counts({ prompts: { asked: 4, answered: 4 } })], liveSeconds: 245 }]).ok).toBe(true);
  });
  test('the transcripts: each streaming session’s file grew and the index reached its size', () => {
    expect(transcriptCheck([{ id: 's1', before: 10, after: 900, indexed: 900 }]).ok).toBe(true);
    expect(transcriptCheck([{ id: 's1', before: 10, after: 10, indexed: 10 }])).toMatchObject({ ok: false, detail: 's1 did not grow (10 bytes)' });
    expect(transcriptCheck([{ id: 's1', before: 10, after: 900, indexed: 500 }])).toMatchObject({ ok: false, detail: 's1 indexed at 500 of 900 bytes' });
  });
  test('shown: the shown session throughout but for the planned switches; the unshown ones never', () => {
    const plan = { shown: 's1', unshown: ['s2', 's3'], from: 0, to: 60_000, switches: [{ from: 20_000, to: 22_000 }] };
    const at = (t: number, shown: string[]) => ({ at: t, shown });
    expect(shownCheck([at(0, ['s1']), at(21_000, ['s4']), at(40_000, ['s1'])], plan).ok).toBe(true);
    expect(shownCheck([at(0, ['s1']), at(30_000, ['s4'])], plan)).toMatchObject({ ok: false, detail: expect.stringMatching(/s1 not shown at 30 s/) });
    expect(shownCheck([at(0, ['s1', 's2'])], plan)).toMatchObject({ ok: false, detail: expect.stringMatching(/s2 shown at 0 s/) });
    expect(shownCheck([], plan)).toMatchObject({ ok: false, detail: 'no reading of what was shown' });
  });
  test('the surfaces loaded at setup', () => {
    const facts = { expandedDirectories: 3, fileTabs: 2, reviewFiles: 4, sideThread: true, channelRows: 12, boardTasks: 50, browserTabs: 6, placedBrowserTabs: 1, placedIntended: true };
    expect(surfacesCheck(facts).ok).toBe(true);
    expect(surfacesCheck({ ...facts, reviewFiles: 0, boardTasks: 49 })).toMatchObject({ ok: false, detail: 'Review shows no diff; the board shows 49 tasks of 50' });
    expect(surfacesCheck({ ...facts, placedBrowserTabs: 0, placedIntended: false })).toMatchObject({ ok: false, detail: '0 browser tabs placed of 1' });
    expect(surfacesCheck({ ...facts, placedIntended: false })).toMatchObject({ ok: false, detail: 'the placed browser tab is not the page placed at setup' });
  });
  test('the burst painted', () => {
    expect(burstCheck({ painted: true, written: true }).ok).toBe(true);
    expect(burstCheck({ painted: false, written: true })).toMatchObject({ ok: false, detail: 'the fence’s last line is not in the shown session’s transcript view' });
    expect(burstCheck({ painted: true, written: false })).toMatchObject({ ok: false, detail: 'the fence’s last line is not in the shown session’s transcript file' });
  });
  test('the burst painted in its own take: a row mounted when the take began, the take set aside before it among them, does not count (DL-65)', () => {
    const before = ['r40', 'r41', 'r42']; // r41 holds the set-aside take's fence, still mounted
    expect(paintedInTake({ withLine: ['r41'] }, before)).toBe(false);
    expect(paintedInTake({ withLine: ['r41', 'r45'] }, before)).toBe(true);
    expect(paintedInTake({ withLine: ['r45'] }, [])).toBe(true); // a first take: nothing mounted held it
    expect(paintedInTake({ withLine: [] }, before)).toBe(false);
  });
  test('an arm that fails a check is void in every window; a window past the machine limit is void alone', () => {
    const windows = { idle: { metrics: {}, load: null }, stream: { metrics: {}, load: 'other work used 4.2 cores (limit 3.4)' } };
    expect(armWindows(windows, [{ check: 'frame mix', ok: true, detail: '' }])).toEqual({ idle: { valid: true, void: [], metrics: {} }, stream: { valid: false, void: ['other work used 4.2 cores (limit 3.4)'], metrics: {} } });
    expect(armWindows(windows, [{ check: 'frame mix', ok: false, detail: 's1 delta 300 of 340' }]).idle).toEqual({ valid: false, void: ['frame mix: s1 delta 300 of 340'], metrics: {} });
  });
});

const base: StubCounts = { sessionId: 's1', pid: 0, launch: '', at: 0, frames: {}, directives: [], prompts: { asked: 0, answered: 0 }, transcriptBytes: 0, toolWrites: 0, images: 0, ack: null, exited: false };

describe('asking the stubs for their counts', () => {
  test('a launch has answered when its own counts acknowledge the request or say it exited; a reused pid or an earlier write is not an answer', () => {
    const starts = [{ launch: 'L1' }, { launch: 'L2' }, { launch: 'L3' }, { launch: 'L4' }];
    const counts: StubCounts[] = [
      { ...base, pid: 10, launch: 'L1', ack: 'r-7' }, // answered
      { ...base, pid: 11, launch: 'L2', ack: 'r-6', exited: true }, // released before the request: its exit write is final
      { ...base, pid: 12, launch: 'L3', ack: 'r-6' }, // an earlier answer
      { ...base, pid: 10, launch: 'L9', ack: 'r-7' }, // pid 10 again, another launch: not L4's
    ];
    expect(unanswered(starts, counts, 'r-7')).toEqual(['L3', 'L4']);
  });
});

describe('the baseline and the stop rule', () => {
  test('the verdict is the stop rule’s', () => {
    expect(verdict({ a1: 10, a2: 10, b: 8, better: 'lower', baselineSpread: 0, floor: 0.3 })).toEqual({ verdict: 'win', tolerance: 0.3 });
  });
  test('baselineSpreads gives max minus min for the filled entries and leaves the pending ones out; a baseline still pending gives none', () => {
    expect(baselineSpreads({ pending: 'not read yet' })).toEqual({});
    const read = {
      commit: 'abc1234',
      runs: ['1', '2', '3'],
      variant: { sessions: 10, tabs: 5, profile: 1, build: 'harness' as const },
      metrics: {
        'stream/cpu.renderer': { median: 8, min: 7.5, max: 8.75, unit: 's/min' },
        'cool/mem.maws': { median: 852.6251, min: 763.9532, max: 1057.4067, unit: 'MiB' },
        'stream/longtasks.ms': { median: 0, min: 0, max: 0, unit: 'ms' },
        'stream/h4.prescans': { pending: 'M3' },
      },
    };
    expect(baselineSpreads(read)).toEqual({ 'stream/cpu.renderer': 1.25, 'cool/mem.maws': 293.4535, 'stream/longtasks.ms': 0 });
  });
  test('the recorded baseline names its commit, three runs and variant; every filled entry is ordered and has the spread it reports', () => {
    if ('pending' in LOAD_BASELINE) throw new Error('LOAD_BASELINE is still pending');
    expect(LOAD_BASELINE.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(LOAD_BASELINE.runs).toHaveLength(3);
    expect(LOAD_BASELINE.variant).toEqual({ sessions: 10, tabs: 5, profile: 1, build: 'harness' });
    const spreads = baselineSpreads(LOAD_BASELINE);
    const filled = Object.entries(LOAD_BASELINE.metrics).flatMap(([key, m]) => ('pending' in m ? [] : [[key, m] as const]));
    expect(filled.length).toBeGreaterThan(0);
    for (const [key, m] of filled) {
      expect(m.min, key).toBeLessThanOrEqual(m.median);
      expect(m.median, key).toBeLessThanOrEqual(m.max);
      expect(spreads[key], key).toBe(Math.round((m.max - m.min) * 1e4) / 1e4);
    }
    expect(Object.keys(spreads).sort()).toEqual(filled.map(([key]) => key).sort());
    // the metrics the stop rule compares, bar the CPU rows whose cost the probe carries (DL-54) and the rows read after
    // cool's collection (DL-67), each have a spread
    for (const key of ['stream/longtasks.count', 'stream/longtasks.ms', 'stream.burst/frame.p95', 'stream/switch.median']) expect(spreads, key).toHaveProperty([key]);
    expect(LOAD_BASELINE.metrics['stream/cpu.renderer']).toHaveProperty('pending');
    // DL-67: P-mem and P-heap compare the `.collected` rows, each pending until the A/B/A of that change against itself
    // fills it (naming that run in `from`); the rows before the collection keep their readings, as information
    const compared = Object.keys(LOAD_BASELINE.metrics).filter((key) => key.endsWith(COLLECTED));
    expect(compared.sort()).toEqual(['cool/heap.renderer.collected', ...['engine-host', 'gpu', 'main', 'maws', 'mawsd', 'pty-host', 'renderer', 'session-host', 'tab', 'tabs', 'utility'].map((role) => `cool/mem.${role}.collected`)].sort());
    for (const key of compared) {
      const entry = LOAD_BASELINE.metrics[key]!;
      if ('pending' in entry) expect(entry.pending, key).toMatch(/DL-67/);
      else expect(entry.from, key).toEqual({ commit: expect.stringMatching(/^[0-9a-f]{40}$/), runs: expect.any(Array) });
    }
    expect(spreads).toHaveProperty(['cool/mem.engine-host']);
  });
  test('an entry from another run than the record’s names it, and gives its spread like any other', () => {
    const from = { commit: 'f'.repeat(40), runs: ['r#arm0', 'r#arm1', 'r#arm2'] };
    expect(baselineSpreads({ commit: 'a'.repeat(40), runs: ['1', '2', '3'], variant: { sessions: 10, tabs: 5, profile: 1, build: 'harness' }, metrics: { 'cool/mem.maws.collected': { median: 700, min: 690, max: 712, unit: 'MiB', from } } })).toEqual({ 'cool/mem.maws.collected': 22 });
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
  test('Landing 1’s product, which its look-back pins through MAWS_LOAD_HEAD_PRODUCT, is a full commit id, as the mini’s job reads it', () => {
    expect(LOAD_HEAD_PRODUCT).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('the A/B’s probe (DL-54)', () => {
  test('every arm of an A/B/A launches with the probe off, and says why: its readings are the outside ones, alike in every arm', () => {
    expect(probeOffReason({ ab: true })).toMatch(/A\/B\/A.*outside readings/);
  });
  test('a single run (counts, measured, stress) keeps the probe on: the bounds that need it are judged there', () => {
    expect(probeOffReason({ ab: false })).toBeNull();
  });
});
