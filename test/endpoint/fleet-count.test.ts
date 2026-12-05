// F7's count (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, F7, "How it is measured"; acceptance 8 on
// H2's double): on an injected clock, the store's engine as the endpoint builds it, given Fleet View's two kinds over one
// reader at their real timings, against the hub's double. Once a first read has settled, an hour in which twenty sessions
// in eight channels change state every ten seconds causes at most 13 runs of the listing; what trails its last change
// (the read that lets it through and its trailing read, within twice `churnMs`) at most two more, and each channel is
// shown at most once in all of it; the hour after that, with nothing moving, causes no command and loads no spine (a call
// of the source is a load of the spine on a machine: mawsd's seam loads it for each).
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHANNEL_KIND, SESSION_KIND } from '@shared/fleet/records';
import { FLEET_TIMING } from '@shared/fleet/timing';
import { keptIn } from '../../src/endpoint/fleet/kept';
import { fleetKinds } from '../../src/endpoint/fleet/kinds';
import { FleetReader } from '../../src/endpoint/fleet/reader';
import { STORE_TIMING } from '../../src/endpoint/store/timing';
import { StoreHub } from './store-hub';
import { daemon, ENROLLED, enrolledState, scratch } from './store-rig';
import { cid, FakeRecords, FakeSource, member, OWNER, row, shown, tid } from './fleet-support';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.useRealTimers();
});

const SESSIONS = 20;
const CHANNELS = 8;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** What this count measured, written under the document's Interfaces ("The count (M2)"). */
const COUNTED = { inHour: 12, trailing: 2, shows: 8 };

const STATES = ['idle', 'working', 'reading', 'writing', 'waiting', 'thinking', 'compacting'];

/** The machine, its first read settled, an hour of churn through `states`, and what trails it; the counts and the quiet hour after. */
async function churn(states: readonly string[]) {
  const stateDir = join(scratch(cleanups as Array<() => void>), 'endpoint');
  await enrolledState(stateDir, ENROLLED);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: Date.parse('2026-12-04T10:00:00Z') });
  const hub = new StoreHub();
  const records = new FakeRecords();
  const source = new FakeSource();
  const channelOf = (n: number) => cid((n % CHANNELS) + 1);
  // each session moves through seven states, each from its own place, so the machine's mark of them seldom comes back
  let tick = 0;
  const stateOf = (n: number) => states[(tick + n) % states.length]!;
  const put = () => {
    source.rows = Array.from({ length: SESSIONS }, (_, i) => row(i + 1, { state: stateOf(i + 1), state_age: 0, channels: [channelOf(i + 1)] }));
    for (let n = 1; n <= SESSIONS; n++) records.put(member(n, { state: stateOf(n), channels: [channelOf(n)] }));
  };
  for (let c = 1; c <= CHANNELS; c++) source.shows.set(cid(c), shown(cid(c), `channel-${c}`, Array.from({ length: SESSIONS }, (_, i) => i + 1).filter((n) => channelOf(n) === cid(c)).map(tid)));
  put();
  let d: ReturnType<typeof daemon> | null = null;
  const reader = new FleetReader({
    source,
    records,
    machineOwners: () => ({ owners: Promise.resolve([OWNER]), stands: () => true }),
    kept: keptIn(() => d?.state.current ?? null),
    now: () => Date.now(),
    log: () => {},
  });
  reader.start();
  d = daemon(stateDir, hub, fleetKinds(reader), { timing: STORE_TIMING });
  cleanups.push(async () => {
    reader.stop();
    await d!.stop();
  });
  records.link();
  d.connect();
  await vi.advanceTimersByTimeAsync(MINUTE); // the first read, settled
  expect(hub.records(SESSION_KIND)).toHaveLength(SESSIONS);
  expect(hub.records(CHANNEL_KIND)).toHaveLength(CHANNELS);

  // the hour of churn: every session changes state every ten seconds
  const listings = source.freshCalls;
  const shows = source.channelCalls.length;
  for (let t = 0; t < HOUR; t += 10_000) {
    tick += 1;
    put();
    await vi.advanceTimersByTimeAsync(10_000);
  }
  const inHour = source.freshCalls - listings;
  // what trails its last change: at most two reads, within twice `churnMs`
  await vi.advanceTimersByTimeAsync(2 * FLEET_TIMING.churnMs + MINUTE);
  const trailing = source.freshCalls - listings - inHour;
  const shownIds = source.channelCalls.slice(shows);
  expect(inHour).toBeLessThanOrEqual(13);
  expect(trailing).toBeLessThanOrEqual(2);
  for (let c = 1; c <= CHANNELS; c++) expect(shownIds.filter((id) => id === cid(c)).length).toBeLessThanOrEqual(1);
  expect(hub.records(SESSION_KIND).map((r) => (r.record.body as { row: { state: string } }).row.state)).toEqual(Array.from({ length: SESSIONS }, (_, i) => stateOf(i + 1)));

  // the quiet hour after: no command, no spine
  const quiet = { fresh: source.freshCalls, shows: source.channelCalls.length, door: source.doorCalls };
  await vi.advanceTimersByTimeAsync(HOUR);
  expect({ fresh: source.freshCalls, shows: source.channelCalls.length, door: source.doorCalls }).toEqual(quiet);
  return { inHour, trailing, shows: shownIds.length };
}

describe('F7’s count', () => {
  it('an hour of continuous state changes runs the listing at most 13 times and shows each channel at most once; once its trailing reads are done, a quiet hour runs nothing', async () => {
    expect(await churn(STATES)).toEqual(COUNTED);
  });

  it('holds where the machine’s states come back to the mark last let through just as its trailing read is due', async () => {
    // two states, every session in step: after each `churnMs` the mark is the one let through, and the next change
    // must wait out a gap counted from the trailing read, not be let through at once
    const counted = await churn(['idle', 'working']);
    expect(counted.inHour).toBeLessThanOrEqual(13);
    expect(counted.trailing).toBeLessThanOrEqual(2);
  });
});
