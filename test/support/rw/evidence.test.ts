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

describe('joining the sender, the host and the calibration', () => {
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

it('will not accept locally timed receipts on a shaped remote route', () => {
  const row = cell('A/send:macos/relay/impaired');
  const t = trial(row, 0, 300);
  t.sender.marks = [['feedback', 10], ['receipt', 70], ['displayed', 280]];
  expect(() => readAttempt(row, 0, t)).toThrow();
  t.sender.marks[1][1] = 210;
  expect(readAttempt(row, 0, t).elapsed.receipt).toBe(210);
});
