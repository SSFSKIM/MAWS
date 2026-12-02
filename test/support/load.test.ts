// test/support/load.ts (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1, Interfaces §B): the
// windows, the summary's arithmetic, the load rule, the probe's counters per window, the counted readings and their
// budget (a pending count asserting nothing), each validity check failing on a fixture that breaks it, an arm made void
// by a failed check, the baseline's spreads, and the refusal of a comparison whose product differs from the pinned commit.
import { describe, expect, test } from 'vitest';
import {
  COUNTED_WINDOWS,
  LOAD_BASELINE,
  LOAD_COUNT_BUDGET,
  MEASURED_WINDOWS,
  armWindows,
  baselineSpreads,
  budgetCheck,
  burstCheck,
  countReadings,
  frameMixCheck,
  h0Unmatched,
  loadVoid,
  probeDelta,
  productRefusal,
  promptAskCheck,
  shownCheck,
  surfacesCheck,
  transcriptCheck,
  verdict,
  windowMetrics,
  windowPlan,
  type ProbeLine,
  type Sample,
  type StubCounts,
} from './load';

describe('windows', () => {
  test('the measured scene runs every window of Design §1 for its length, in order; the counted scene its own', () => {
    expect(MEASURED_WINDOWS.map((w) => `${w.name} ${w.seconds}`)).toEqual(['floor 180', 'settle 120', 'idle 240', 'idle.panel-hidden 60', 'stream 360', 'stream.burst 60', 'stream.board 120', 'stream.window-hidden 60', 'cool 300']);
    expect(COUNTED_WINDOWS.map((w) => `${w.name} ${w.seconds}`)).toEqual(['settle 120', 'idle 60', 'idle.panel-hidden 60', 'stream 60', 'stream.burst 60', 'stream.board 60', 'stream.window-hidden 60']);
  });
  test('MAWS_LOAD_WINDOWS keeps the windows it names in the scene’s order, and an unknown one is refused', () => {
    expect(windowPlan('measured', 'stream,settle,stream.burst').map((w) => w.name)).toEqual(['settle', 'stream', 'stream.burst']);
    expect(windowPlan('measured').length).toBe(9);
    expect(windowPlan('counted', '').length).toBe(7);
    expect(() => windowPlan('measured', 'settle,stream.fast')).toThrow(/stream\.fast/);
    expect(() => windowPlan('counted', 'cool')).toThrow(/cool/); // not a window of the counted scene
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
  test('a reading the reader could not take is unavailable, never zero; one sample gives no rate', () => {
    const gone = samples.map((s) => ({ ...s, procs: s.procs.map((p) => (p.role === 'main' ? { ...p, cpuMs: null, footprintKiB: null } : p)) }));
    expect(windowMetrics(gone)['cpu.main']).toEqual({ value: null, unit: 's/min' });
    expect(windowMetrics(gone)['mem.main']).toEqual({ value: null, unit: 'MiB' });
    expect(windowMetrics(samples.slice(0, 1))['cpu.main']).toEqual({ value: null, unit: 's/min' });
  });
});

describe('the load rule', () => {
  const series = (loads: number[]) => loads.map((load1, i) => ({ at: i * 30_000, load1 }));
  test('a window under the limit throughout is valid; sustained load voids it; a short burst does not', () => {
    expect(loadVoid(series([2, 2.5, 3, 2]), 0, 90_000)).toBeNull();
    expect(loadVoid(series([4, 5.6, 6.0, 6.2, 6.1]), 0, 120_000)).toMatch(/^load 6\.2 \(30 s pair \d\.\d\)$/);
    expect(loadVoid(series([3, 5.2, 4.4, 3.8]), 0, 90_000)).toBeNull(); // one interval high, the pair under 4.7
  });
  test('a reading just before the window counts toward it; none at all is said', () => {
    expect(loadVoid(series([6, 6, 6, 6]), 15_000, 90_000)).toMatch(/^load 6\.0/);
    expect(loadVoid([], 0, 60_000)).toBe('no load reading');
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
    'mawsd:files.list': 6,
  };
  test('each hop by session per second, the unshown share of the shown session’s batches, and spawns per minute', () => {
    const r = countReadings({ counters, renderer: { 'ipc.in.session.eventBatch': 1800, 'ipc.validate.session.eventBatch': 1800, 'ipc.listener.session.eventBatch': 14400 }, seconds: 60, sessions, roots: 1 });
    expect(r.metrics['h0.frames#s1']).toEqual({ value: 2.0167, unit: '/s' }); // to four places
    expect(r.metrics['h1.batches#s3']).toEqual({ value: 2.5, unit: '/s' });
    expect(r.metrics['h4.listeners']).toEqual({ value: 240, unit: '/s' });
    expect(r.readings['h1.unshown-share']).toBeCloseTo((590 / 600) * 100);
    expect(r.readings['h2.unshown-share']).toBe(50);
    expect(r.readings['h3.unshown-share']).toBe(0);
    expect(r.readings['status.out.unchanged']).toBe(2);
    expect(r.readings['spawn.git.status']).toBe(24);
    expect(r.readings['spawn.git.other']).toBe(6);
    expect(r.readings['files.list']).toBe(6);
  });
  test('H0 over the run: a streaming session whose rows reached the host other than as its stub wrote them', () => {
    expect(h0Unmatched({ s1: 1_000, s2: 980, s3: 0 }, { s1: 1_005, s2: 1_000, s3: 0 }, ['s1', 's2', 's3'])).toBe(1); // s2 off by 2%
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
  test('the budget names a window and a target for every counted bound, and records no ceiling it has not read', () => {
    for (const [key, entry] of Object.entries(LOAD_COUNT_BUDGET)) {
      expect(COUNTED_WINDOWS.map((w) => w.name), key).toContain(entry.window);
      expect(Number.isFinite(entry.target), key).toBe(true);
      expect('pending' in entry || ('max' in entry && /^[0-9a-f]{7,40}$/.test(entry.since)), key).toBe(true);
    }
  });
});

describe('the validity checks', () => {
  const expected = (d: { profile: string; seconds: number; endedAt: number | null; playedSeconds: number }) => {
    const seconds = d.endedAt === null ? d.playedSeconds : d.seconds;
    return d.profile === 'realistic' ? { ping: 66 * seconds, delta: 34 * seconds } : { delta: 49 * seconds };
  };
  const counts = (over: Partial<StubCounts> = {}): StubCounts => ({ sessionId: 's1', pid: 1, at: 0, frames: { ping: 660, delta: 340 }, directives: [{ profile: 'realistic', seconds: 10, startedAt: 0, endedAt: 10_000, playedSeconds: 10 }], prompts: { asked: 4, answered: 4 }, transcriptBytes: 1_000, toolWrites: 3, ...over });
  test('the frame mix: within 5% of the profile for what was played, every directive given completed', () => {
    expect(frameMixCheck([{ id: 's1', counts: [counts()], given: 1 }], expected).ok).toBe(true);
    expect(frameMixCheck([{ id: 's1', counts: [counts({ frames: { ping: 660, delta: 300 } })], given: 1 }], expected)).toMatchObject({ ok: false, detail: expect.stringMatching(/s1 delta 300 of 340/) });
    expect(frameMixCheck([{ id: 's1', counts: [counts()], given: 2 }], expected)).toMatchObject({ ok: false, detail: expect.stringMatching(/s1 completed 1 of 2 directives/) });
    const underWay = counts({ frames: { ping: 330, delta: 170 }, directives: [{ profile: 'realistic', seconds: 10, startedAt: 0, endedAt: null, playedSeconds: 5 }] });
    expect(frameMixCheck([{ id: 's1', counts: [underWay], given: 1 }], expected)).toMatchObject({ ok: false, detail: expect.stringMatching(/completed 0 of 1/) });
    // two processes of one session (a resume) are summed
    const half = counts({ frames: { ping: 330, delta: 170 }, directives: [{ profile: 'realistic', seconds: 5, startedAt: 0, endedAt: 5_000, playedSeconds: 5 }] });
    expect(frameMixCheck([{ id: 's1', counts: [half, { ...half, pid: 2 }], given: 2 }], expected).ok).toBe(true);
  });
  test('the prompt asks: one each 30 s of life, each answered but the one in flight', () => {
    expect(promptAskCheck([{ id: 's1', counts: [counts()], liveSeconds: 125 }]).ok).toBe(true);
    expect(promptAskCheck([{ id: 's1', counts: [counts({ prompts: { asked: 4, answered: 3 } })], liveSeconds: 125 }]).ok).toBe(true);
    expect(promptAskCheck([{ id: 's1', counts: [counts({ prompts: { asked: 4, answered: 2 } })], liveSeconds: 125 }])).toMatchObject({ ok: false, detail: expect.stringMatching(/s1 answered 2 of 4/) });
    expect(promptAskCheck([{ id: 's1', counts: [counts({ prompts: { asked: 1, answered: 1 } })], liveSeconds: 125 }])).toMatchObject({ ok: false, detail: expect.stringMatching(/s1 asked 1 in 125 s/) });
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
    const facts = { expandedDirectories: 3, fileTabs: 2, reviewFiles: 4, sideThread: true, channelRows: 12, boardTasks: 50, browserTabs: 6, placedBrowserTabs: 1 };
    expect(surfacesCheck(facts).ok).toBe(true);
    expect(surfacesCheck({ ...facts, reviewFiles: 0, boardTasks: 49 })).toMatchObject({ ok: false, detail: 'Review shows no diff; the board shows 49 tasks of 50' });
  });
  test('the burst painted', () => {
    expect(burstCheck(true).ok).toBe(true);
    expect(burstCheck(false)).toMatchObject({ ok: false, detail: 'the fence’s last line is not in the shown transcript' });
  });
  test('an arm that fails a check is void in every window; a window past the load limit is void alone', () => {
    const windows = { idle: { metrics: {}, load: null }, stream: { metrics: {}, load: 'load 6.0 (30 s pair 5.1)' } };
    expect(armWindows(windows, [{ check: 'frame mix', ok: true, detail: '' }])).toEqual({ idle: { valid: true, void: [], metrics: {} }, stream: { valid: false, void: ['load 6.0 (30 s pair 5.1)'], metrics: {} } });
    expect(armWindows(windows, [{ check: 'frame mix', ok: false, detail: 's1 delta 300 of 340' }]).idle).toEqual({ valid: false, void: ['frame mix: s1 delta 300 of 340'], metrics: {} });
  });
});

describe('the baseline and the stop rule', () => {
  test('the verdict is the stop rule’s', () => {
    expect(verdict({ a1: 10, a2: 10, b: 8, better: 'lower', baselineSpread: 0, floor: 0.3 })).toEqual({ verdict: 'win', tolerance: 0.3 });
  });
  test('the baseline is pending until the mini reads it, and gives no spread meanwhile', () => {
    expect('pending' in LOAD_BASELINE).toBe(true);
    expect(baselineSpreads(LOAD_BASELINE)).toEqual({});
    const read = { commit: 'abc1234', runs: ['1', '2', '3'], variant: { sessions: 10, tabs: 5, profile: 1, build: 'harness' as const }, metrics: { 'stream/cpu.renderer': { median: 8, min: 7.5, max: 8.75, unit: 's/min' }, 'stream/h4.prescans': { pending: 'M3' } } };
    expect(baselineSpreads(read)).toEqual({ 'stream/cpu.renderer': 1.25 });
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
