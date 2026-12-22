// The stored index's per-open CPU hook (2026-12-19-stored-index-design.md, Acceptance 5; M4): with the hook armed
// (service.ts openCpuSeamOf, read under MAWS_E2E=1 only), each open of a session's own event follow lists the engine
// host's CPU from the request that opened it to its first window's commit, and whether that follow loaded a checkpoint.
// Real files and real follows, as service-store.test.ts.
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { holdProbe, readProbe } from '@shared/perf/counters';
import { StoreFixture } from '../../../test/support/store-fixture';
import { IndexStore, indexStoreDir } from '../store/index-store';
import { FsService, openCpuSeamOf } from './service';
import { reportStore } from './stored-index';

const ID = '11111111-1111-4111-8111-111111111111' as SessionId;
const APP = 'app-one' as AppSessionId;
const row = (uuid: string, parentUuid: string | null) => JSON.stringify({ type: 'user', uuid, parentUuid, cwd: '/work', timestamp: '2026-11-01T00:00:00.000Z', message: { role: 'user', content: uuid } });
type Emitted = { [N in EventName]: { name: N; payload: EventPayload<N> } }[EventName];

describe('the per-open CPU hook', () => {
  let fixture: StoreFixture;
  let service: FsService | undefined;
  let store: IndexStore | undefined;
  let said: Emitted[];
  let probe: () => void;
  const opens = () => readProbe()!.fields.openCpu as { session: string; role: string; at: number; ms: number; userMs: number; systemMs: number; load: boolean }[] | undefined;
  const states = () => said.filter((e) => e.name === 'fs.followState').map((e) => (e.payload as EventPayload<'fs.followState'>).state);
  const start = async (openCpu: boolean) => {
    store = new IndexStore({ dir: indexStoreDir(fixture.configHome), buildId: 'build', platform: 'linux', floorBytes: 0, report: reportStore });
    service = new FsService({
      paths: fixture.paths, indexStore: store, storeMinBytes: 1, ...(openCpu && { openCpu: true }),
      log: () => {}, watch: () => Object.assign(new EventEmitter(), { close: vi.fn() }),
      emit: (name, payload) => { said.push({ name, payload } as Emitted); return true; },
      holders: { ownPids: () => new Set() }, reconcileMs: 60_000, followStatMs: 60_000,
    });
    await service.start();
    await service.bind([{ appSessionId: APP, sessionId: ID }]);
    await store.settled();
  };
  const open = async () => {
    said.length = 0;
    await service!.eventsSnapshot(APP, null, { provisional: true });
    await expect.poll(() => states().at(-1)).toBe('following');
    await store!.settled();
  };
  beforeEach(async () => {
    fixture = await StoreFixture.create();
    await fixture.addTranscript('/work', ID, [row('u1', null), row('u2', 'u1')]);
    said = [];
    store = undefined;
    probe = holdProbe('ordinal');
  });
  afterEach(async () => {
    service?.stop();
    service = undefined;
    await store?.settled();
    probe();
    await fixture.dispose();
  });

  it('is armed by its test switch under MAWS_E2E=1 only', () => {
    expect(openCpuSeamOf({ MAWS_E2E: '1', MAWS_E2E_OPEN_CPU: '1' })).toBe(true);
    expect(openCpuSeamOf({ MAWS_E2E_OPEN_CPU: '1' })).toBe(false);
    expect(openCpuSeamOf({ MAWS_E2E: '1' })).toBe(false);
  });

  it('lists a cold open, a load and a cold open with the store off, each from its request to its window commit', async () => {
    await start(true);
    const before = Date.now();
    await open(); // cold: writes the checkpoint
    const listed = opens(); // a read of the probe takes its entries
    expect(listed).toEqual([{ session: expect.any(String), role: 'events', at: expect.any(Number), ms: expect.any(Number), userMs: expect.any(Number), systemMs: expect.any(Number), load: false }]);
    const [cold] = listed!;
    expect(cold!.at).toBeGreaterThanOrEqual(before);
    expect(cold!.ms).toBeGreaterThanOrEqual(0);
    expect(cold!.userMs + cold!.systemMs).toBeGreaterThan(0);
    await service!.unfollow(APP, null);
    await open(); // the checkpoint loaded
    const loaded = readProbe()!.fields;
    expect(loaded.openCpu).toMatchObject([{ role: 'events', load: true }]);
    expect(loaded.wakes).toMatchObject([{ role: 'events', kind: 'load', cause: 'fast', usable: 'window' }]);
    await service!.unfollow(APP, null);
    service!.switchStore(false);
    await store!.settled();
    await open(); // the store off: read whole again
    expect(opens()).toMatchObject([{ role: 'events', load: false }]);
    // only an open: a page asked of a session already followed lists nothing
    await service!.eventsSnapshot(APP, null, {});
    expect(opens()).toBeUndefined();
  });

  it('lists nothing while unarmed', async () => {
    await start(false);
    await open();
    expect(opens()).toBeUndefined();
  });
});
