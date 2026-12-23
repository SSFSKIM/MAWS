// P2-A M3 (G4; the execution document §6.2 M3, the W7 regression): acquisition keeps W7's single-writer rule. MAWS yields
// once it is idle to a terminal that resumed the conversation, the session is the terminal's (read-only, `foreign_held`)
// until the terminal exits, and only then does a gesture launch again. A terminal found during the trust bootstrap is
// service.test.ts's, and a contested session joined, acquire.test.ts's. That MAWS's branch stays pinned in the transcript
// while contested and refolds at the terminal's exit is the host follower's (`src/engine-host/fs/service.test.ts`, "a
// contested session (W7)"); here main's side of it: the index's holder projection, availability, the yield and every launch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { sessionIdFor, summary } from '../../../test/support/index-fixture';
import { SessionHarness } from '../../../test/support/session-harness';
import { availabilityOf } from './availability';
import { startYield } from './yield';

vi.mock('electron', () => {
  throw new Error('SessionService must not load Electron');
});

const TERMINAL = { kind: 'terminal' as const, pid: 96367 };
let n = 0;

describe('W7 under acquisition: one writer at every point', () => {
  let h: SessionHarness;
  let stopYield: () => void;
  beforeEach(async () => {
    h = await new SessionHarness().start();
    h.trustDirectory(h.work);
    // main's W7 wiring (src/main/index.ts), over the harness's host and index
    stopYield = startYield({ dispatch: h.host.dispatch, onEvent: h.host.onEvent, sessions: h.index.sessions, emit: (() => {}) as never, log: () => {} });
  });
  afterEach(() => {
    stopYield();
    h.dispose();
  });

  const recordAt = (): SessionRecord => h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0x7a000 + ++n), directory: h.work })).record;
  const availability = (id: AppSessionId) => availabilityOf(h.index.sessions.get(id)!, h.host.table.get(id) ?? null, h.memory.get(id) ?? null);
  const launchesOf = (id: AppSessionId) => h.host.launches.filter((spec) => spec.appSessionId === id);
  const fire = <N extends EventName>(name: N, payload: EventPayload<N>) => h.host.emitEvent(name, payload);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  // the registry's view of the terminal, as C4's holder scan reports it: the row for the guards' fresh read, the change for the index
  const terminalStarts = (record: SessionRecord) => {
    h.host.hold(record.engineSessionId!, TERMINAL, record.directory);
    fire('fs.holderChanged', { sessionId: record.engineSessionId as SessionId, appSessionId: record.appId, holder: TERMINAL, registry: null, job: null });
  };
  const terminalExits = (record: SessionRecord) => {
    h.host.disk.registry.length = 0;
    fire('fs.holderChanged', { sessionId: record.engineSessionId as SessionId, appSessionId: record.appId, holder: { kind: 'none' }, registry: null, job: null });
  };
  const status = (id: AppSessionId) => h.host.table.get(id)!;

  it('MAWS idle when the terminal writes: it yields, the session is the terminal’s and refuses every gesture, and only the terminal’s exit lets a gesture launch', async () => {
    const record = recordAt();
    await h.service.acquire(record.appId, 'send');
    await settle();
    terminalStarts(record);
    fire('fs.foreignWrite', { sessionId: record.engineSessionId as SessionId, appSessionId: record.appId, holder: TERMINAL });
    await h.until(() => status(record.appId).process === 'exited');
    expect(h.host.calledWith('session.stop')).toEqual([{ appSessionId: record.appId, reason: 'stop', ifIdle: true }]);
    await settle();
    expect(h.index.sessions.get(record.appId)!.holder).toEqual(TERMINAL);
    expect(availability(record.appId)).toBe('foreign_held');

    // every gesture while the terminal holds it: held, nothing launched (the guards' fresh registry read)
    for (const reason of ['send', 'chip', 'read'] as const) expect(await h.service.acquire(record.appId, reason)).toMatchObject({ status: 'held', holder: TERMINAL });
    expect(launchesOf(record.appId)).toHaveLength(1);

    // the terminal exits: the session folds back to resumable, and the next gesture launches it once, the only writer
    terminalExits(record);
    expect(h.index.sessions.get(record.appId)!.holder).toEqual({ kind: 'none' });
    expect(availability(record.appId)).toBe('resumable');
    expect(await h.service.acquire(record.appId, 'send')).toMatchObject({ status: 'ready', launched: true });
    expect(launchesOf(record.appId)).toHaveLength(2);
    expect(availability(record.appId)).toBe('usable');
  });
});
