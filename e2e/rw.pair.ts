// One attempt of RW8's two-Mac check, under test/support/rw/two-macs-run.ts, which scripts/rw-two-macs.sh starts. It is
// a journey of the one-Mac rig (rig.ts) with B on the other Mac; its record is two-macs.ts's.
import { test } from '@playwright/test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { phases } from '../test/support/rw/collection';
import { readAttempt } from '../test/support/rw/evidence';
import { exercise } from './support/rw/night';
import { shortRehearsal, faultAt, nightSlots, ATTEMPT_MINUTES, attemptFile, pairCells, runFile, type PairAttempt } from '../test/support/rw/two-macs';
import { journeys } from './support/rw/journeys';
import { runNative } from './support/rw/rig';
import { beginLoad, NotQuiet } from './support/rw/route';
import { otherMac } from './support/rw/two-macs';

test('two-Mac attempt', async () => {
  test.setTimeout((ATTEMPT_MINUTES - 2) * 60_000);
  const { RW_PAIR, RW_OUTPUT, RW_KEY, RW_ORDINAL } = process.env;
  const run = runFile.parse(JSON.parse(readFileSync(RW_PAIR!, 'utf8')));
  const ordinal = Number(RW_ORDINAL);
  const slotNight = nightSlots().find(s => s.key === RW_KEY);
  if (slotNight) {
    test.setTimeout(((shortRehearsal(run.rehearsal) ? ATTEMPT_MINUTES : slotNight.minutes) - 2) * 60_000);
    return exercise(slotNight, run, RW_OUTPUT!);
  }
  const found = pairCells().find((c) => c.key === RW_KEY);
  if (!found || !Number.isInteger(ordinal) || ordinal < 0 || ordinal >= found.count) throw new Error('not an attempt of this check');
  const cell = { ...found, unshaped: true as const };
  const file = attemptFile(RW_OUTPUT!, cell.key, ordinal);
  if (existsSync(file)) throw new Error('attempt already recorded');
  const record: PairAttempt = { key: cell.key, ordinal, started: false, quiet: null, route: null, attempt: null, load: null, hostLoad: [], phases: {} };
  const write = () => writeFileSync(file, JSON.stringify(record), { mode: 0o600 });
  write(); // an attempt whose process dies still says it was made
  const slot = { key: cell.key, ordinal, collection: run.collection };
  const alone = process.env.RW_PAIR_ALONE === '1'; // a rehearsal's control: the same cell on the one-Mac rig, its network simulated
  const other = alone ? undefined : otherMac(run, slot);
  const timing = phases();
  let window: (() => { valid: boolean }) | undefined;
  const ended = () => { record.load ??= window?.() ?? null; };
  try {
    await runNative({
      cell, ordinal, collection: run.collection, other, timing,
      diagnostics(fact) {
        if (fact.reader) record.reader = fact.reader;
        if (fact.refused) record.refused = 'command refused';
      },
      async admit() {
        // This Mac has to be quiet, as in the simulated runs. The other one's load is what it is there, and written down.
        record.quiet = false;
        window = run.rehearsal ? () => ({ valid: true }) : await beginLoad();
        record.quiet = true;
        if (other) record.hostLoad.push(await other.load());
      },
      endLoad: ended,
      started() { record.started = true; write(); },
      witnessed([trial], route) {
        record.route = route;
        const { outcome, elapsed, host, rtt, violations } = readAttempt(cell, ordinal, trial, run.collection);
        record.attempt = { outcome, elapsed, host, rtt, violations };
        write();
      },
    }, { ...journeys, async run(n) {
      try { return await journeys.run(n); } catch (error) {
        // A route that failed too becomes the attempt's outcome, and the driver's own words would be lost with it.
        record.error = faultAt(error);
        throw error;
      }
    } });
  } catch (error) {
    record.error = faultAt(error);
    if (!(error instanceof NotQuiet) && !record.attempt) throw error; // the runner reads a fault from it
  } finally {
    ended();
    record.phases = timing.finish();
    write();
  }
});
