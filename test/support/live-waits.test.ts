// The live runs' waits and the stop fence (test/support/live-waits.ts): a step's waits and starts stop once the run
// does; the teardown's own waits run to their end after it, bounded, as the first live run's teardown needed when its
// terminals' wait threw on the latched stop.
import { afterEach, expect, it } from 'vitest';
import { end, sweep, type ProcessOps } from './board-live-lifecycle';
import { haltWaitsWhen, refuseOnceHalted, settle, until } from './live-waits';

afterEach(() => haltWaitsWhen(() => null));

it('lets every wait and start run while the run is not stopping', async () => {
  let n = 0;
  expect(await until('a count', 2_000, () => ++n >= 2 && n)).toBe(2);
  expect(() => refuseOnceHalted('the daemon')).not.toThrow();
});

it('stops a step’s wait and refuses a start once the run is stopping', async () => {
  haltWaitsWhen(() => 'the run is ending');
  await expect(until('the session idle', 60_000, () => false)).rejects.toThrow('stopped waiting for the session idle: the run is ending');
  expect(() => refuseOnceHalted('the daemon')).toThrow('the daemon not started: the run is ending');
});

it('runs the teardown after a stop: its waits settle, bounded, whatever the fence says', async () => {
  haltWaitsWhen(() => 'the run is ending');
  let engines = 2;
  setTimeout(() => (engines = 0), 300);
  expect(await settle('the terminals’ engines ended', 5_000, () => engines === 0)).toBe(true);
  await expect(settle('an engine that never ends', 300, () => false)).rejects.toThrow('timed out waiting for an engine that never ends');
  // the lifecycle's own waits (the woken session's end, the sweep) read only their clock, never the fence
  let clock = 0;
  const gone = new Set<number>();
  const ops: ProcessOps = {
    scan: () => [{ pid: 7, line: 'claude SMINOS_HOME=/tmp/b2l.x/s' }].filter((p) => !gone.has(p.pid)),
    line: (pid) => (gone.has(pid) ? null : 'claude SMINOS_HOME=/tmp/b2l.x/s'),
    alive: (pid) => !gone.has(pid),
    identity: (pid) => (gone.has(pid) ? null : 'Mon 10:00'),
    signal: (pid) => void gone.add(pid),
    sleep: async (ms) => void (clock += ms),
    now: () => clock,
  };
  expect(await sweep(ops, ['SMINOS_HOME=/tmp/b2l.x/s'])).toEqual({ scanned: true, ended: ['7 claude'], left: [] });
  expect(await end(ops, { pid: 7, identity: 'Mon 10:00', command: 'claude' })).toBe('exited');
});
