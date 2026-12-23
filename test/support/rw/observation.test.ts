import { expect, test } from 'vitest';
import example from './example.json';
import { roster } from './scenarios';
import { Observation } from './observation';

const { collection, key, index, trial } = example;
const cell = roster.find(row => row.key === key)!;
const { probe, executor } = trial;

function send() {
  let time = 500;
  const o = new Observation(collection, cell, index, () => time);
  o.start();
  time += 14;
  o.mark('feedback');
  time += 56;
  o.mark('receipt');
  return { o, advance: (delta:number) => { time += delta; } };
}

test('sender keeps its own origin across reconnect and joins an independently tagged X1 effect', () => {
  const { o, advance } = send();
  advance(24.5);
  o.mark('displayed');
  o.effect('entered', 0);
  advance(5.5);
  expect(o.finish(executor, probe, 'real')).toEqual({...trial,end:95});
  expect(() => o.finish({...executor, barrier:'old'}, probe, 'real')).toThrow(/barrier/);
  expect(() => o.finish(executor, {...probe, barrier:'old'}, 'real')).toThrow(/barrier/);
});

test('missing host evidence cannot become a completed action even with a painted result', () => {
  const { o } = send();
  o.mark('displayed');
  o.effect('entered', 0);
  const pending = {...executor, result:'unknown', marks:executor.marks.slice(0,2)};
  const failed = o.finish(pending, probe, 'real');
  expect(failed.outcome).not.toBe('ok');
  expect(failed.sender.marks.at(-1)?.[0]).toBe('receipt');
  expect(failed.violations).toContain('false-state');
});
