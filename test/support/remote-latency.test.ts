// Rule B's verdict on a measured run's load (test/support/remote-latency.ts), which the remote benches and the RW rig
// void their runs by.
import { expect, it } from 'vitest';
import { loadVerdict } from './remote-latency';

it('voids the run on load by Rule B: a peak of 5 with a 30 s pair of 4.7, never a burst under it', () => {
  expect(loadVerdict([2, 2.2, 2.4])).toMatchObject({ peak: 2.4, void: false });
  const burst = [1, 5.2, 3.2, 2]; // one interval's spike: the pair stays low
  expect(loadVerdict(burst).void).toBe(false);
  const sustained = [5, 6, 6.5, 6.8];
  expect(loadVerdict(sustained)).toMatchObject({ void: true });
});

it('keeps the terminal reading out of the 30 s pair, which assumes the spacing, and in the peak', () => {
  const regular = [1, 1.2, 1.1, 1.3];
  // the run ended 4 s after the last sample: read as a 30 s interval, its rise would rebuild a sustained load
  const verdict = loadVerdict(regular, 6.5);
  expect(verdict.pair).toBe(loadVerdict(regular).pair);
  expect(verdict.pair!).toBeLessThan(4.7);
  expect(verdict).toMatchObject({ peak: 6.5, void: false });
  expect(loadVerdict([...regular, 6.5]).pair!).toBeGreaterThan(loadVerdict(regular).pair!); // what folding it in would read
});
