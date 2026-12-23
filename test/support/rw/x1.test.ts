import { describe, expect, it } from 'vitest';
import { roster } from './scenarios.ts';
import { readAttempt as readWitness } from './evidence.ts';
import type { Cell } from './scenarios.ts';

const collection = '1'.repeat(32);
const readAttempt = (row: Cell, i: number, item: unknown) => readWitness(row, i, item, collection);
const cell = (key: string) => roster.find(row => row.key === key)!;
const send = cell('A/send:linux/direct/quick');
const cold = cell('B/cold-long:macos/relay/quick');

function trial(row: Cell, i = 0, end = row.path.endsWith('impaired') ? 260 : 90) {
  const barrier = collection + ':' + row.key + '#' + i;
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

const pin = 'a'.repeat(40);
const header = {
  collection, version: 'rw-x1.1', kind: 'fixture', topology: 'one-mac', session: 'synthetic', provider: 'replay', maws: pin, mawsd: pin, sminos: pin, hub: pin, oldMaws: pin,
  oldSminos: pin, rig: pin, harness: pin, load: 'valid', baseline: null as string | null,
};
const packet = (row: Cell) => ({ key: row.key, trials: Array.from({ length: row.count }, (_, i) => trial(row, i)) });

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
});

it('will not accept locally timed receipts on a shaped remote route', () => {
  const row = cell('A/send:macos/relay/impaired');
  const t = trial(row, 0, 300);
  t.sender.marks = [['feedback', 10], ['receipt', 70], ['displayed', 280]];
  expect(() => readAttempt(row, 0, t)).toThrow();
  t.sender.marks[1][1] = 210;
  expect(readAttempt(row, 0, t).elapsed.receipt).toBe(210);
});
