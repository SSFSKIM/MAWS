import { describe, expect, it } from 'vitest';
import { catalog, paths, roster } from './scenarios.ts';

describe('X1 workload', () => {
  it('requires unopened and focused work independently on each host, carrier and session owner', () => {
    expect(new Set(roster.map(row => row.key)).size).toBe(roster.length);
    for (const os of ['linux', 'macos']) for (const route of ['direct', 'relay']) {
      for (const lane of ['A', 'B']) for (const profile of ['quick', 'impaired']) {
        const keys = roster.filter(row => row.path === [os, route, profile].join('/')).map(row => row.scene.id);
        expect(keys).toEqual(expect.arrayContaining(['notice', 'cold-long', 'send', 'send-bulk', 'reopen', 'short-drop'].map(id => lane + '/' + id)));
      }
    }
    expect(roster.some(row => row.path === 'signed-out' && row.scene.id === 'B/cold-small')).toBe(true);
    expect(roster.some(row => row.path === 'signed-out' && row.scene.id === 'peer/spawn')).toBe(false);
  });

  it('has a matching quiet path for every protected interaction and a local control for every remote cell', () => {
    for (const scene of catalog) {
      const cells = roster.filter(row => row.scene === scene);
      expect(cells.filter(row => row.path === 'local')).toHaveLength(1);
      if (scene.quiet) {
        expect(cells.length).toBeGreaterThanOrEqual(paths.length - 1);
        const control = catalog.find(other => other.id === scene.quiet);
        expect(control?.bytes).toBe(scene.bytes);
        expect(control?.marks).toEqual(scene.marks);
      }
    }
  });
});

import { readAttempt as readWitness } from './evidence.ts';
import type { Cell } from './scenarios.ts';

const collection = '1'.repeat(32);
const nextCollection = '2'.repeat(32);
const readAttempt = (row: Cell, i: number, item: unknown) => readWitness(row, i, item, collection);
const cell = (key: string) => roster.find(row => row.key === key)!;
const send = cell('A/send:linux/direct/quick');
const cold = cell('B/cold-long:macos/relay/quick');

function trial(row: Cell, i = 0, end = row.path.endsWith('impaired') ? 260 : 90, run = collection) {
  const barrier = run + ':' + row.key + '#' + i;
  const remote = row.path.includes('/');
  const transit = !remote ? 0 : row.path.endsWith('impaired') ? 200 : 40;
  const bridge = row.protocol === 'terminal-session' || row.scene.owner === 'peer';
  const peer = row.scene.owner === 'peer' && row.scene.id !== 'peer/open';
  const action = row.scene.effect !== 'observed' && row.scene.effect !== 'pending';
  const audit = ['not-sent', 'refused', 'preserved', 'held'].includes(row.scene.effect);
  const offline = row.scene.effect === 'not-sent';
  const inbox = ['peer/deliver', 'peer/wake', 'peer/lost-reply'].includes(row.scene.id);
  return {
    ...(row.scene.id.endsWith('/stream') ? { marker: 1000 + i % 10 * 360 } : {}),
    outcome: 'ok', end, violations: [] as string[],
    sender: {
      barrier, clock: peer ? 'peer' : 'mac', start: row.scene.start,
      marks: row.scene.marks.map((mark, idx) => [mark, idx === row.scene.marks.length - 1 ? end
        : mark === 'receipt' ? transit + 15 : ['submitted', 'entered', 'current'].includes(mark) ? transit + 20 + 5 * idx : 10 + 5 * idx]),
      bytes: row.scene.bytes, result: row.scene.effect, confirmation: null as number[] | null,
      interventions: { retries: 0, stalls: 0, flaps: 0, disruptions: 0, retypes: 0, clicks: 0 },
      hops: { window: peer ? 'na' : 'real', route: remote ? 'real' : 'na' },
    },
    executor: {
      barrier, clock: 'host', owner: row.scene.owner, result: row.scene.effect,
      marks: audit ? [['audit', 900], ['verified', 920]] : action ? [['receive', 900], ['admit', 910], ['effect', 920]] : [['receive', 900], ['snapshot', 920]],
      reads: 1, repeated: 0, wireBytes: row.scene.bytes + 50,
      hops: { endpoint: remote && !offline ? 'real' : 'na', daemon: bridge && (remote || peer) && !offline ? 'real' : 'na',
        bridge: bridge && !audit && !peer ? 'real' : 'na', inbox: inbox ? 'real' : 'na',
        uplink: bridge && remote && !offline ? 'real' : 'na' },
    },
    probe: { barrier, path: row.path, ageMs: 0, rtt: row.path.endsWith('impaired') ? [200, 199, 201, 200, 202] : remote ? [40, 39, 41, 40, 42] : [] },
  };
}

describe('the X1 join', () => {
  it('keeps independently based clocks, callback, partial, and proof of paint separate', () => {
    const t = trial(cold, 0, 325);
    t.sender.marks.unshift(['callback', 5], ['partial', 7]);
    expect(readAttempt(cold, 0, t).elapsed).toMatchObject({ cold: 325, partial: 7 });
    expect(readAttempt(cold, 0, t).host).toEqual({ snapshot: 20 });
    t.sender.marks.pop();
    expect(() => readAttempt(cold, 0, t)).toThrow();
    t.outcome = 'partial';
    expect(readAttempt(cold, 0, t).elapsed.cold).toBe(60_000);
  });

  it('prices launch separately from window-ready and only excludes witnessed required confirmation from receipt', () => {
    const row = cell('B/reopen:macos/direct/quick');
    const t = trial(row, 0, 900);
    t.sender.marks = [['window', 700], ['recent', 795], ['current', 900]];
    expect(readAttempt(row, 0, t).elapsed).toMatchObject({ recent: 95, launchContent: 795, current: 900 });
    const answer = cell('A/answer:linux/direct/quick');
    const a = trial(answer, 0, 900);
    a.sender.marks = [['feedback', 10], ['receipt', 800], ['displayed', 900]];
    a.sender.confirmation = [50, 750];
    expect(readAttempt(answer, 0, a).elapsed).toMatchObject({ feedback: 10, receipt: 100, displayed: 900 });
    a.sender.confirmation = [10, 820];
    expect(() => readAttempt(answer, 0, a)).toThrow();
  });

  it('rejects mismatched trials, clocks, routes, missing marks, invented success and identifying fields', () => {
    for (const mutate of [
      (t: ReturnType<typeof trial>) => { t.sender.barrier = 'other#0'; },
      (t: ReturnType<typeof trial>) => { t.executor.clock = 'mac'; },
      (t: ReturnType<typeof trial>) => { t.executor.owner = 'B'; },
      (t: ReturnType<typeof trial>) => { t.executor.barrier = send.key + '#1'; },
      (t: ReturnType<typeof trial>) => { t.sender.marks.reverse(); },
      (t: ReturnType<typeof trial>) => { t.executor.marks[2][1] = 903; },
      (t: ReturnType<typeof trial>) => { t.executor.result = 'submitted'; },
      (t: ReturnType<typeof trial>) => { t.executor.marks.pop(); },
      (t: ReturnType<typeof trial>) => { t.sender.marks[1][1] = -1; },
      (t: ReturnType<typeof trial>) => { t.probe.path = cold.path; },
      (t: ReturnType<typeof trial>) => { t.probe.rtt.pop(); },
      (t: ReturnType<typeof trial>) => { t.sender.confirmation = [10, 14]; },
      (t: ReturnType<typeof trial>) => { Object.assign(t.executor, { body: 'synthetic' }); },
      (t: ReturnType<typeof trial>) => { t.executor.hops.bridge = 'skipped'; },
    ]) {
      const t = trial(send);
      mutate(t);
      expect(() => readAttempt(send, 0, t)).toThrow();
    }
    const short = trial(cold);
    short.sender.bytes--;
    expect(() => readAttempt(cold, 0, short)).toThrow();
  });

  it('keeps withheld effects and late results as failures, never charges a missing paint as zero', () => {
    const t = trial(send);
    t.outcome = 'withheld';
    t.sender.result = 'unknown';
    t.sender.marks.pop();
    expect(readAttempt(send, 0, t)).toMatchObject({ outcome: 'withheld', elapsed: { feedback: 10, displayed: 60_000 } });
    const late = trial(send, 0, 61_000);
    expect(readAttempt(send, 0, late)).toMatchObject({ outcome: 'timeout', elapsed: { displayed: 61_000 } });
    const timeout = trial(send, 0, 60_000);
    timeout.outcome = 'timeout';
    timeout.sender.marks = [];
    timeout.sender.result = 'unknown';
    timeout.executor.marks = [];
    timeout.executor.result = 'unknown';
    timeout.executor.hops.bridge = 'failed';
    expect(readAttempt(send, 0, timeout).elapsed.receipt).toBe(60_000);
  });
});

import { score } from './score.ts';

const series = (row: Cell, end: number | ((i: number) => number)) =>
  Array.from({ length: 40 }, (_, i) => readAttempt(row, i, trial(row, i, typeof end === 'number' ? end : end(i))));
const localFor = (row: Cell) => cell(row.scene.id + ':local');

describe('predeclared reference and tails', () => {
  const local = series(localFor(cold), 20);
  it('prices only a single minimum result, not repeated reads, extra trips or observed frame sizes', () => {
    const before = series(cold, 561);
    for (const t of before) { t.reads = 8; t.wireBytes = 1_000_000; }
    const baseline = score(cold, before, { local });
    // 20 local + 40 RTT + ceil(8192*8 / 100000) ms = 61.
    expect(baseline.metrics.cold).toMatchObject({ p95: 561, excess95: 500, slow: true });
    expect(baseline.misses).toContain('cold:target');
    const atBound = score(cold, series(cold, 111), { local, before });
    expect(atBound.misses).toEqual([]);
    expect(score(cold, series(cold, 112), { local, before }).misses).toContain('cold:10x');
    const padded = series(cold, 400);
    for (const t of padded) t.rtt = 300;
    const bad = score(cold, padded, { local, before });
    expect(bad.misses).toContain('cold:target');
    expect(bad.gaps).toContain('route-drift');
  });

  it('keeps a timeout below p95 and a tail of failed attempts in the denominator', () => {
    const before = series(cold, 95);
    const after = series(cold, 80);
    after[0] = readAttempt(cold, 0, { ...trial(cold, 0, 60_000), outcome: 'timeout' });
    const one = score(cold, after, { local, before });
    expect(one.metrics.cold).toMatchObject({ p50: 80, p95: 80, worst: 60_000 });
    expect(one.failures).toMatchObject({ timeout: 1 });
    expect(one.misses).toContain('reliability');
    for (const i of [1, 2]) after[i] = readAttempt(cold, i, { ...trial(cold, i), outcome: 'withheld' });
    expect(score(cold, after, { local, before }).metrics.cold.p95).toBe(60_000);
    expect(() => score(cold, after.slice(1), { local, before })).toThrow();
  });

  it('does not call a small or unrepeatable excess a reproducible slow path', () => {
    const small = series(cold, 130);
    expect(score(cold, small, { local }).metrics.cold.slow).toBe(false);
    expect(score(cold, series(cold, 151), { local, before: small }).misses).toContain('cold:regression');
    const noisy = series(cold, i => i < 20 ? 80 : 800);
    expect(score(cold, noisy, { local }).gaps).toContain('cold:unstable');
    expect(score(cold, small, {}).gaps).toContain('local');
  });

  it('uses the matched idle p95, with an equal ceiling for terminal echo and controls', () => {
    for (const name of ['folder/terminal', 'B/stop']) {
      const row = cell(name + '-bulk:macos/relay/quick');
      const quiet = series(cell(name + ':macos/relay/quick'), 90);
      const controls = { local: series(localFor(row), 20), quiet };
      expect(score(row, series(row, 190), controls).misses).toEqual([]);
      expect(score(row, series(row, 191), controls).misses).toContain(row.scene.marks.at(-1) + ':bulk');
      expect(score(row, series(row, 100), { local: controls.local }).gaps).toContain('quiet');
    }
  });

  it('counts intervention rates per attempt, not per surviving user, and never trades correctness for speed', () => {
    const before = series(send, 120);
    for (const t of before) t.interventions.stalls++;
    const after = series(send, 80);
    const controls = { local: series(localFor(send), 20), before };
    for (const t of after.slice(0, 4)) t.interventions.stalls++;
    expect(score(send, after, controls).misses).toEqual([]);
    after[4].interventions.stalls++;
    after[5].violations.push('duplicate');
    const result = score(send, after, controls);
    expect(result.misses).toEqual(expect.arrayContaining(['interventions', 'duplicate']));
    expect(result.polish).toMatchObject({ rate: 5 / 40, localRate: 0, beforeRate: 1, bad: true });
  });
});

import { evaluate, readCell } from './run.ts';
import { createHash } from 'node:crypto';

const pin = 'a'.repeat(40);
const header = {
  collection, version: 'rw-x1.1', kind: 'fixture', topology: 'one-mac', session: 'synthetic', provider: 'replay', maws: pin, mawsd: pin, sminos: pin, hub: pin, oldMaws: pin,
  oldSminos: pin, rig: pin, harness: pin, load: 'valid', baseline: null as string | null,
};
const packet = (row: Cell, run = collection) => ({ key: row.key, trials: Array.from({ length: row.count }, (_, i) => trial(row, i, undefined, run)) });

async function* lines(rows: unknown[]) {
  for (const row of rows) yield JSON.stringify(row);
}

describe('complete runs only', () => {
  it('does not accept empty, truncated, reordered, duplicated, noisy or incompatible evidence', async () => {
    const first = packet(roster[0]);
    for (const data of [[], [header], [header, first], [header, first, first], [header, packet(roster[1])],
      [{ ...header, load: 'invalid' }], [{ ...header, version: 'rw-x1.2' }]]) {
      await expect(evaluate(lines(data))).rejects.toThrow();
    }
    await expect(evaluate(lines([header]), lines([{ ...header, rig: 'b'.repeat(40), baseline: pin }]))).rejects.toThrow(/header|rig/);
    const swapped = packet(send);
    swapped.trials.reverse();
    expect(() => readCell(send, swapped, header)).toThrow();
    const standin = packet(send);
    standin.trials[0].executor.hops.bridge = 'standin';
    expect(() => readCell(send, standin, { ...header, kind: 'hardware' })).toThrow();
  });

  it('admits explicit old absence only for new capabilities before, never as a skipped trial', () => {
    const folder = cell('folder/save:linux/direct/quick');
    const unsupported = { key: folder.key, absent: 'capability-missing' };
    expect(readCell(folder, unsupported, header)).toBeNull();
    expect(() => readCell(folder, unsupported, { ...header, baseline: 'b'.repeat(64) })).toThrow();
    expect(() => readCell(send, { ...unsupported, key: send.key }, header)).toThrow();
    expect(() => readCell(folder, { ...unsupported, absent: 'not-run' }, header)).toThrow();
  });

  it('replays a complete synthetic reference and candidate without turning either into hardware proof', async () => {
    const hash = createHash('sha256');
    async function* example(run = collection) {
      for (const row of roster) {
        const record = packet(row, run);
        if (row.scene.effect === 'answered') {
          for (const t of record.trials) t.executor.marks.splice(2, 0, ['submitted', 910], ['entered', 914]);
        }
        yield JSON.stringify(record);
      }
    }
    async function* base() {
      yield JSON.stringify(header);
      yield* example();
    }
    for await (const line of base()) hash.update(line + '\n');
    const digest = hash.digest('hex');
    async function* candidate() {
      yield JSON.stringify({ ...header, collection: nextCollection, baseline: digest });
      yield* example(nextCollection);
    }
    const result = await evaluate(base(), candidate());
    expect(result.digest).toBe(digest);
    expect(result.cells).toHaveLength(roster.length);
    expect(result.verdict).toBe('fixture');
    async function* proof() {
      yield JSON.stringify({ ...header, collection: nextCollection, baseline: digest });
      for (const row of roster.filter(c => c.proof)) yield JSON.stringify(packet(row, nextCollection));
    }
    const subset = await evaluate(base(), proof(), 'rw8');
    expect(subset.scope).toBe('rw8');
    expect(subset.cells.length).toBeLessThan(result.cells.length);
    expect(subset.cells.map(c => c.key)).toContain('A/notice:linux/relay/quick');
    expect(subset.cells.some(c => c.key.startsWith('folder/'))).toBe(false);
    await expect(evaluate(base(), proof())).rejects.toThrow();
    expect(result.cells.filter(c => c.gaps.length || c.misses.length).map(c => c.key)).toEqual([]);
  }, 30_000);
});

it('uses actual peer carriers and distinguishes an audit of no execution from a host admission', () => {
  expect(roster.some(row => row.protocol === 'peer-rpc' && row.path.includes('/direct/'))).toBe(false);
  expect(cell('peer/spawn:linux/relay/quick').protocol).toBe('peer-rpc');
  expect(cell('peer/deliver:linux/relay/quick').protocol).toBe('project-log');
  const cut = cell('A/cut-before:linux/direct/quick');
  expect(readAttempt(cut, 0, trial(cut)).host).toEqual({ verified: 20 });
  const missing = trial(send);
  missing.executor.hops.uplink = 'na';
  expect(() => readAttempt(send, 0, missing)).toThrow();
});

it('keeps bridge and uplink stalls distinct and rejects pre-origin host stages', () => {
  const row = cell('A/cold-long:macos/relay/quick');
  const t = trial(row);
  t.executor.marks.splice(1, 0, ['socketRead', 901], ['dispatch', 908], ['bridgeConnect', 909],
    ['firstSnapshot', 912], ['build', 914], ['emit', 918]);
  expect(readAttempt(row, 0, t).host).toMatchObject({ dispatch: 8, firstSnapshot: 12, emit: 18 });
  t.executor.marks.unshift(['queued', 899]);
  expect(() => readAttempt(row, 0, t)).toThrow();
});

it('does not credit a human bridge with peer inbox delivery or one profile with two-host proof', async () => {
  const row = cell('peer/wake:linux/relay/quick');
  const t = trial(row);
  expect(readAttempt(row, 0, t).hops.inbox).toBe('real');
  t.executor.hops.bridge = 'real';
  t.executor.hops.inbox = 'na';
  expect(() => readAttempt(row, 0, t)).toThrow();
  await expect(evaluate(lines([{ ...header, kind: 'hardware' }]))).rejects.toThrow(/topology/);
});

it('does not let a repeated local read, or fake hop replacing real evidence, buy a candidate a pass', () => {
  const local = series(localFor(cold), 20);
  local[0].reads = 2;
  local[0].repeated = 1;
  const before = series(cold, 650);
  const after = series(cold, 110);
  after[0].hops.window = 'standin';
  expect(score(cold, after, { before, local }).gaps).toEqual(expect.arrayContaining(['local', 'fidelity']));
});

it('gates owner p95 targets on healthy paired routes, not impairment or a local analogue', () => {
  const impaired = cell('B/cold-long:macos/relay/impaired');
  const local = series(localFor(cold), 450);
  expect(score(cold, series(cold, 450), { local }).misses).toContain('cold:target');
  expect(score(impaired, series(impaired, 450), { local }).misses).not.toContain('cold:target');
  expect(score(localFor(cold), local, {}).misses).not.toContain('cold:target');
});

import { spawnSync } from 'node:child_process';

it('exports the same schema to non-TS collectors and labels the standalone example as diagnostic', () => {
  const cli = (...args: string[]) => spawnSync(process.execPath,
    ['--experimental-strip-types', 'test/support/rw/cli.ts', ...args], { encoding: 'utf8', maxBuffer: 4_000_000 });
  const list = cli('catalog');
  expect(list.status, list.stderr).toBe(0);
  expect(JSON.parse(list.stdout).roster.map((row: Cell) => row.key)).toEqual(roster.map(r => r.key));
  const example = cli('inspect', 'test/support/rw/example.json');
  expect(example.status, example.stderr).toBe(0);
  expect(JSON.parse(example.stdout)).toMatchObject({
    verdict: 'diagnostic', elapsed: { receipt: 70, displayed: 95 }, host: { admit: 3, effect: 9 },
  });
  const invalid = cli('freeze', 'test/support/rw/example.json');
  expect(invalid.status).toBe(2);
  expect(invalid.stderr).not.toContain('A/send');
});

it('requires the correct clustered stream marker and a fresh calibration at each barrier', () => {
  const row = cell('A/stream:linux/direct/quick');
  const sample = trial(row, 9);
  expect(() => readAttempt(row, 9, { ...sample, marker: 1000 })).toThrow();
  expect(readAttempt(row, 9, { ...sample, marker: 4240 }).elapsed.latest).toBe(90);
  expect(readAttempt(row, 10, { ...trial(row, 10), marker: 1000 }).elapsed.latest).toBe(90);
  const stale = trial(send);
  Object.assign(stale.probe, { ageMs: 60_001 });
  expect(() => readAttempt(send, 0, stale)).toThrow();
});

it('allows proven absence for terminal lifecycle operations, but not supported peer RPC', () => {
  for (const name of ['A/release', 'A/resume-send', 'B/resume-send']) {
    const row = cell(name + ':linux/relay/quick');
    expect(readCell(row, { key: row.key, absent: 'capability-missing' }, header)).toBeNull();
  }
  const local = cell('B/resume-send:local');
  expect(readCell(local, { key: local.key, absent: 'capability-missing' }, header)).toBeNull();
  const retire = cell('peer/retire:linux/relay/quick');
  expect(() => readCell(retire, { key: retire.key, absent: 'capability-missing' }, header)).toThrow();
});

it('requires host evidence through the last credited peer milestone, even if an answer is withheld', () => {
  const row = cell('peer/deliver:linux/relay/quick');
  const t = trial(row);
  t.outcome = 'withheld';
  t.sender.marks = [['submitted', 55], ['entered', 65]];
  t.executor.marks = [['receive', 500], ['admit', 504], ['submitted', 510], ['entered', 515]];
  t.sender.result = t.executor.result = 'entered';
  expect(readAttempt(row, 0, t).elapsed).toEqual({ submitted: 55, entered: 65, answered: 60_000 });
  t.executor.marks.pop();
  t.executor.result = 'submitted';
  expect(() => readAttempt(row, 0, t)).toThrow();
});

it('rejects impossible causal durations without comparing clock origins', () => {
  const t = trial(send);
  t.executor.marks[2][1] = 68_900;
  expect(() => readAttempt(send, 0, t)).toThrow();
  t.executor.marks = [['receive', 500_000], ['admit', 500_030], ['effect', 500_040]];
  expect(() => readAttempt(send, 0, t)).toThrow();
  t.sender.marks[1][1] = 70;
  expect(readAttempt(send, 0, t).elapsed.displayed).toBe(90);
});

it('rejects a stale witness or collection identity reused by a fresh build', async () => {
  const stale = packet(send);
  const candidate = { ...header, collection: 'b'.repeat(32), baseline: 'a'.repeat(64) };
  expect(() => readCell(send, stale, candidate)).toThrow(/barrier/);
  await expect(evaluate(lines([header]), lines([{ ...header, baseline: candidate.baseline }]))).rejects.toThrow(/collection/);
});

it('does not credit incomplete early paints or implausible route calibrations', () => {
  const row = cell('B/switch:macos/relay/impaired');
  const t = trial(row);
  t.outcome = 'partial';
  t.sender.marks.pop();
  t.sender.bytes = 1;
  expect(() => readAttempt(row, 0, t)).toThrow();
  t.sender.marks = [['partial', 10]];
  expect(readAttempt(row, 0, t).elapsed.warm).toBe(60_000);
  t.probe.rtt = [40, 40, 40, 40, 40];
  expect(() => readAttempt(row, 0, t)).toThrow();
});

it('counts repeated acquisition of a range separately from fetching a distinct page', () => {
  const row = cell('B/long-drop:linux/relay/quick');
  const local = series(localFor(row), 70);
  local[0].reads = 2;
  expect(score(row, series(row, 100), { local }).gaps).toEqual([]);
  local[0].repeated = 1;
  expect(score(row, series(row, 100), { local }).gaps).toContain('local');
});

it('limits remote capability exceptions by path and keeps the pre-opened pressure control measurable', () => {
  for (const name of ['A/file', 'A/watch', 'A/diff', 'A/search', 'A/draft-race']) {
    const row = cell(name + ':macos/direct/quick');
    const local = localFor(row);
    expect(readCell(row, { key: row.key, absent: 'capability-missing' }, header)).toBeNull();
    expect(() => readCell(local, { key: local.key, absent: 'capability-missing' }, header)).toThrow();
  }
  for (const name of ['A/notice', 'A/answer', 'A/steer', 'A/terminal', 'B/stop', 'peer/open']) {
    const row = cell(name + ':linux/relay/quick');
    expect(() => readCell(row, { key: row.key, absent: 'capability-missing' }, header)).toThrow();
  }
});

it('observes a spawned peer in the native tab, discovery via presence, and a release from idle expiry', () => {
  const open = cell('peer/open:linux/direct/quick');
  expect(open.protocol).toBe('terminal-session');
  const observation = trial(open);
  observation.sender.clock = 'peer';
  expect(() => readAttempt(open, 0, observation)).toThrow();
  expect(cell('peer/discover:macos/relay/quick').protocol).toBe('presence');
  const release = cell('B/release:macos/direct/quick');
  const button = trial(release);
  button.sender.start = 'press';
  expect(() => readAttempt(release, 0, button)).toThrow();
});

it('requires the forwarded service on both lanes separately from controlling the B agent browser', () => {
  for (const lane of ['A', 'B']) for (const name of ['preview', 'preview-input']) {
    const forward = cell(lane + '/' + name + ':linux/direct/quick');
    expect(() => readCell(forward, { key: forward.key, absent: 'capability-missing' }, header)).toThrow();
    expect(forward.protocol).toBe('forward');
  }
  const browser = cell('B/browser-input:linux/direct/quick');
  expect(browser.protocol).toBe('agent-browser');
  expect(roster.some(c => c.scene.id === 'A/browser-input')).toBe(false);
});

it('accepts the actual local bridge without inventing a daemon hop', () => {
  for (const path of ['local', 'signed-out']) {
    const row = cell('A/send:' + path);
    const t = trial(row);
    t.executor.hops.daemon = 'na';
    expect(readAttempt(row, 0, t).hops.bridge).toBe('real');
  }
  const remote = trial(send);
  remote.executor.hops.daemon = 'na';
  expect(() => readAttempt(send, 0, remote)).toThrow();
});

it('requires fresh results, including on a failed suffix, to follow their host synchronization point', () => {
  const slow = trial(cold);
  slow.executor.marks[1][1] = 5900;
  expect(() => readAttempt(cold, 0, slow)).toThrow();
  const row = cell('A/long-drop:linux/relay/quick');
  const t = trial(row);
  t.outcome = 'partial';
  t.executor.result = 'unknown';
  t.executor.marks.pop();
  t.sender.marks.pop();
  expect(() => readAttempt(row, 0, t)).toThrow();
  t.sender.marks.pop();
  expect(readAttempt(row, 0, t).elapsed).toMatchObject({ readable: 10, current: 60_000, page: 60_000 });
});

it('will not accept locally timed receipts on a shaped remote route', () => {
  const row = cell('A/send:macos/relay/impaired');
  const t = trial(row, 0, 300);
  t.sender.marks = [['feedback', 10], ['receipt', 70], ['displayed', 280]];
  expect(() => readAttempt(row, 0, t)).toThrow();
  t.sender.marks[1][1] = 210;
  expect(readAttempt(row, 0, t).elapsed.receipt).toBe(210);
});
