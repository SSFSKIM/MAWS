// MAWS #974: the reader of sminos's held listing (held-reader.ts) on the board waker's fakes: the index, the session
// service's `acquire`, the engine host's `want` and the tests' clock, with the listing, its watch and the kept record of
// what the reader took scripted.
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { fakeClock, fakeSessions, ready } from '../../../test/support/board-waker';
import { heldKey, type HeldEntry, type HeldTaken } from '../sheet/held';
import { START_RETRIES_MS } from '../sheet/owed';
import { PENDING_MESSAGE_REFUSAL } from './start-guards';
import { Work } from '../work';
import { startHeldReader, type HeldReader } from './held-reader';

const S1 = '5eed0000-0000-4000-8000-0000000000c1';
const S2 = '5eed0000-0000-4000-8000-0000000000c2';
const A = 'app-held-a' as AppSessionId;
const B = 'app-held-b' as AppSessionId;

const entry = (session: string, seq: number, over: Partial<HeldEntry> = {}): HeldEntry => ({ session, project: 'p', key: `host/w:${seq}`, kind: 'say', owed: `2026-12-04T09:15:0${seq}.000Z`, ...over });

function harness(disk: { taken: HeldTaken } = { taken: { started: {}, passed: [] } }) {
  const calls: string[] = [];
  const { fake, sessions, host } = fakeSessions(calls);
  const bound: (string | undefined)[] = [];
  const launches: number[] = []; // the processes each acquisition launches, scripted; else one for a `ready` that launched
  let writes = 0;
  const clock = fakeClock();
  let listing: HeldEntry[] | null = [];
  let change: (() => void) | null = null;
  let watched = 0;
  let closed = 0;
  const logs: string[] = [];
  const work = new Work();
  const reader: HeldReader = startHeldReader({
    home: Promise.resolve('/tmp/maws-held-home'),
    watch: (_home, onChange) => {
      watched += 1;
      change = onChange;
      return { close: () => void (closed += 1) };
    },
    read: async () => (calls.push('read'), listing),
    sessions: {
      byEngineId: sessions.byEngineId,
      onChange: sessions.onChange,
      onMessageCleared: sessions.onMessageCleared,
      acquire: async (appSessionId, reason, options, to) => {
        bound.push(to.engineSessionId);
        const scripted = launches.shift();
        const launched = (n: number) => Array.from({ length: n }, () => to.onLaunched());
        try {
          const outcome = await sessions.acquire(appSessionId, reason, options);
          launched(scripted ?? (outcome.status === 'ready' && outcome.launched ? 1 : 0));
          return outcome;
        } catch (error) {
          launched(scripted ?? 0);
          throw error;
        }
      },
    },
    taken: { read: async () => disk.taken, write: async (taken) => void ((writes += 1), (disk.taken = taken)) },
    host: { want: async () => host.want!('board') },
    work,
    clock,
    log: (line) => void logs.push(line),
  });
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) {
      await reader.idle();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return {
    fake, calls, clock, logs, reader, settle, disk, bound, launches,
    writes: () => writes,
    publish: async (next: HeldEntry[] | null) => {
      listing = next;
      change?.();
      await settle();
    },
    rewrite: (next: HeldEntry[] | null) => {
      listing = next;
      change?.();
    },
    watched: () => watched,
    closed: () => closed,
    acquired: () => fake.acquired.map((a) => a.appSessionId),
  };
}

describe('the held reader', () => {
  it('acquires a listed session MAWS runs and released, once, sending nothing', async () => {
    const h = harness();
    h.fake.add(A, S1);
    await h.settle();
    await h.publish([entry(S1, 1), entry(S1, 2)]);
    expect(h.fake.acquired).toEqual([{ appSessionId: A, reason: 'resume', options: { requireEmptyMessage: true } }]);
    expect(h.bound, 'bound to the engine session sminos holds for').toEqual([S1]);
    expect(h.calls.slice(0, 5)).toEqual(['read', 'read', 'want', 'read', 'acquire']); // the first read at start, then the change's: read, want, read again, acquire
    expect(h.fake.sends).toBe(0);
  });

  it('gives a session already running nothing, and acquires it once its process has gone while it is still listed', async () => {
    const h = harness();
    h.fake.add(A, S1, { holder: { kind: 'self' } as SessionRecord['holder'] });
    await h.publish([entry(S1, 1)]);
    expect(h.acquired()).toEqual([]);
    h.fake.set(S1, { holder: { kind: 'none' } as SessionRecord['holder'] });
    await h.settle();
    expect(h.acquired()).toEqual([A]);
  });

  it('launches nothing for a session MAWS will not run: archived, not in its index (another machine’s), or never launched by MAWS', async () => {
    const h = harness();
    h.fake.add(A, S1, { archived: true });
    h.fake.add(B, S2, { launched: false });
    await h.publish([entry(S1, 1), entry(S2, 2), entry('5eed0000-0000-4000-8000-0000000000c9', 3)]);
    expect(h.acquired()).toEqual([]);
    expect(h.calls.filter((call) => call === 'want')).toEqual([]);
  });

  it('brings a session up for a held event once, and once more if its process ended before sminos delivered; never a third time', async () => {
    const h = harness();
    h.fake.add(A, S1);
    await h.publish([entry(S1, 1)]);
    expect(h.acquired()).toEqual([A]);
    h.fake.set(S1, { holder: { kind: 'none' } as SessionRecord['holder'] }); // it crashed at start, the event still listed
    await h.settle();
    expect(h.acquired()).toEqual([A, A]);
    h.fake.set(S1, { holder: { kind: 'none' } as SessionRecord['holder'] }); // and again: a session that always crashes
    await h.settle();
    await h.publish([entry(S1, 1)]);
    expect(h.acquired()).toEqual([A, A]);
    await h.publish([entry(S1, 1), entry(S1, 2)]); // a new event: a start of its own
    expect(h.acquired()).toEqual([A, A, A]);
  });

  it('tells held events apart by session, project and key: one say to two released sessions starts both; a key reused in another project is another event', async () => {
    const h = harness();
    h.fake.add(A, S1);
    h.fake.add(B, S2);
    await h.publish([entry(S1, 1), entry(S2, 1)]);
    expect(h.acquired().sort()).toEqual([A, B]);
    expect(Object.keys(h.disk.taken.started)).toHaveLength(2);
    const other = harness({ taken: { started: { [heldKey(entry(S1, 1))]: 2 }, passed: [] } });
    other.fake.add(A, S1);
    other.rewrite([entry(S1, 1)]);
    await other.settle();
    await other.publish([entry(S1, 1), entry(S1, 1, { project: 'q' })]);
    expect(other.acquired(), 'the other project’s event').toEqual([A]);
  });

  it('starts nothing for an engine session the record has moved on from (a /clear, a continuation the index resolves it to)', async () => {
    const h = harness();
    h.fake.records.set(S1, { ...h.fake.records.get(S1) ?? {}, appId: A, engineSessionId: S2, archived: false, holder: { kind: 'none' }, gateway: { routed: false, baseUrl: null, autoModeServer: 'unknown' } } as unknown as SessionRecord);
    await h.publish([entry(S1, 1)]);
    expect(h.acquired()).toEqual([]);
    expect(h.disk.taken.passed).toEqual([heldKey(entry(S1, 1))]);
  });

  it('keeps what it took for mawsd’s watch, only for events still listed, and goes on from it in the next load', async () => {
    const h = harness();
    h.fake.add(A, S1);
    h.fake.add(B, S2, { archived: true });
    await h.publish([entry(S1, 1), entry(S2, 2)]);
    expect(h.disk.taken).toEqual({ started: { [heldKey(entry(S1, 1))]: 1 }, passed: [heldKey(entry(S2, 2))] });
    await h.publish([entry(S1, 1)]);
    expect(h.disk.taken).toEqual({ started: { [heldKey(entry(S1, 1))]: 1 }, passed: [] });
    h.reader.stop();
    const next = harness({ taken: { started: { [heldKey(entry(S1, 1))]: 2 }, passed: [] } }); // started twice in an earlier load
    next.fake.add(A, S1);
    next.rewrite([entry(S1, 1)]); // still listed when it loads
    await next.settle();
    await next.publish([entry(S1, 1)]);
    expect(next.acquired()).toEqual([]);
  });

  it('reads the listing again after the host’s wait: an event delivered meanwhile launches nothing', async () => {
    const h = harness();
    h.fake.add(A, S1);
    let hold!: () => void;
    h.fake.want = () => new Promise<void>((resolve) => (hold = resolve));
    const reading = h.publish([entry(S1, 1)]);
    await new Promise((resolve) => setImmediate(resolve));
    h.rewrite([]); // a terminal's resume took it meanwhile
    hold();
    await reading;
    await h.settle();
    expect(h.acquired()).toEqual([]);
  });

  it('tries a failed start again on the ladder, and not after a refusal the person must act on', async () => {
    const h = harness();
    h.fake.add(A, S1);
    h.fake.add(B, S2);
    h.fake.outcomes.push({ status: 'failed', message: 'no' } as never, { status: 'needs_trust' } as never);
    await h.publish([entry(S1, 1), entry(S2, 2)]);
    expect(h.acquired()).toEqual([A, B]);
    expect(h.clock.armed()).toEqual([START_RETRIES_MS[0]]);
    h.clock.advance(START_RETRIES_MS[0]);
    await h.settle();
    expect(h.acquired()).toEqual([A, B, A]);
    h.fake.change(B); // the person acted: judged again
    await h.settle();
    expect(h.acquired()).toEqual([A, B, A, B]);
  });

  // the L4 panel's scalpel-1#3: "Back to editing" lets a retained message go without changing the session's record, so
  // the session service's clear signal is what tells the reader a refusal for it may be tried again
  it('tries a start refused for a message the person left waiting again once that message is let go', async () => {
    const h = harness();
    h.fake.add(A, S1);
    h.fake.outcomes.push({ status: 'refused', appSessionId: A, reason: 'busy', message: PENDING_MESSAGE_REFUSAL } as never);
    await h.publish([entry(S1, 1)]);
    expect(h.acquired()).toEqual([A]);
    await h.publish([entry(S1, 1)]);
    expect(h.acquired(), 'refused until the person acts').toEqual([A]);
    h.fake.messageCleared(A);
    await h.settle();
    expect(h.acquired()).toEqual([A, A]);
  });

  it('acts on nothing in a listing it cannot read', async () => {
    const h = harness();
    h.fake.add(A, S1);
    await h.publish(null);
    expect(h.acquired()).toEqual([]);
  });

  it('goes quiet on the release: a start waiting on the host acquires nothing, and no change is heard after', async () => {
    const h = harness();
    h.fake.add(A, S1);
    let hold!: () => void;
    h.fake.want = () => new Promise<void>((resolve) => (hold = resolve));
    const reading = h.publish([entry(S1, 1)]);
    await new Promise((resolve) => setImmediate(resolve));
    h.reader.quiesce();
    hold();
    await reading;
    h.rewrite([entry(S1, 1), entry(S1, 2)]);
    await h.settle();
    expect(h.acquired()).toEqual([]);
    h.reader.stop();
    expect(h.closed()).toBe(1);
  });

  it('cancels a retry armed for a session that became one it will not run (archived)', async () => {
    const h = harness();
    h.fake.add(A, S1);
    h.fake.outcomes.push({ status: 'failed', message: 'no' } as never);
    await h.publish([entry(S1, 1)]);
    expect(h.clock.armed()).toEqual([START_RETRIES_MS[0]]);
    h.fake.set(S1, { archived: true });
    await h.settle();
    expect(h.clock.armed()).toEqual([]);
    expect(h.disk.taken.passed).toEqual([heldKey(entry(S1, 1))]);
  });

  it('passes an event whose start failed down the whole ladder, so mawsd’s watch stops asking for it', async () => {
    const h = harness();
    h.fake.add(A, S1);
    h.fake.outcomes.push(...START_RETRIES_MS.map(() => ({ status: 'failed', message: 'no' }) as never), { status: 'failed', message: 'no' } as never);
    await h.publish([entry(S1, 1)]);
    for (const ms of START_RETRIES_MS) {
      expect(h.disk.taken.passed).toEqual([]);
      h.clock.advance(ms);
      await h.settle();
    }
    expect(h.clock.armed()).toEqual([]);
    expect(h.disk.taken.passed).toEqual([heldKey(entry(S1, 1))]);
  });

  const crashed = (h: ReturnType<typeof harness>) => h.fake.set(S1, { holder: { kind: 'none' } as SessionRecord['holder'] });

  it('counts the processes a start launched: one that joined another start or found the session up counts none, a no-output retry counts', async () => {
    const h = harness();
    h.fake.add(A, S1);
    h.fake.outcomes.push(ready(A, { launched: false, joined: true }));
    await h.publish([entry(S1, 1)]);
    expect(h.disk.taken.started, 'a join launched nothing').toEqual({});
    crashed(h);
    await h.settle();
    crashed(h);
    await h.settle();
    crashed(h);
    await h.settle();
    expect(h.acquired()).toEqual([A, A, A]);
    const retried = harness();
    retried.fake.add(A, S1);
    retried.launches.push(2); // its first process gave no output, and the start launched another
    await retried.publish([entry(S1, 1)]);
    expect(retried.disk.taken.started).toEqual({ [heldKey(entry(S1, 1))]: 2 });
    crashed(retried);
    await retried.settle();
    expect(retried.acquired()).toEqual([A]);
  });

  it('counts a failed start that launched a process, and puts only a start that launched nothing on the failure ladder', async () => {
    const h = harness();
    h.fake.add(A, S1);
    h.fake.outcomes.push({ status: 'failed', message: 'exited before ready' } as never, new Error('it crashed'), { status: 'failed', message: 'no' } as never);
    h.launches.push(1, 1);
    await h.publish([entry(S1, 1)]);
    expect(h.clock.armed(), 'a process it launched crashed: no retry of the ladder').toEqual([]);
    expect(h.disk.taken.started).toEqual({ [heldKey(entry(S1, 1))]: 1 });
    h.fake.change(A); // its process gone
    await h.settle();
    expect(h.acquired()).toEqual([A, A]);
    expect(h.disk.taken).toEqual({ started: { [heldKey(entry(S1, 1))]: 2 }, passed: [] });
    h.fake.change(A);
    await h.settle();
    expect(h.acquired(), 'never a third process').toEqual([A, A]);
    expect(h.clock.armed()).toEqual([]);
  });

  it('forgets an event sminos no longer lists, in memory as in what it keeps, and writes what it keeps only when it changed', async () => {
    const h = harness();
    h.fake.add(A, S1);
    await h.publish([entry(S1, 1)]);
    crashed(h);
    await h.settle();
    expect(h.acquired()).toEqual([A, A]);
    await h.publish([]); // delivered
    expect(h.disk.taken).toEqual({ started: {}, passed: [] });
    crashed(h);
    const writes = h.writes();
    await h.publish([]);
    await h.publish([]);
    expect(h.writes(), 'nothing changed').toBe(writes);
    await h.publish([entry(S1, 1)]); // the same key again, listed anew: nothing of it is remembered
    expect(h.acquired()).toEqual([A, A, A]);
  });

  // the L4 panel's scalpel-2#10: what it keeps is written through an fsync, so a load that finds nothing to change (an
  // empty listing over an empty record, as on every empty spine load) writes nothing
  it('writes nothing on a load whose listing and kept record are both empty', async () => {
    const h = harness();
    await h.settle();
    await h.publish([]);
    await h.publish([]);
    expect(h.writes()).toBe(0);
  });

  it('arms no retry for a failed start whose session became one it will not run during the call', async () => {
    const h = harness();
    h.fake.add(A, S1);
    let answer!: (outcome: never) => void;
    h.fake.outcomes.push(new Promise((resolve) => (answer = resolve)));
    const reading = h.publish([entry(S1, 1)]);
    for (let i = 0; i < 6 && answer === undefined; i += 1) await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    h.fake.set(S1, { archived: true });
    answer({ status: 'failed', message: 'no' } as never);
    await reading;
    await h.settle();
    expect(h.clock.armed()).toEqual([]);
    expect(h.disk.taken.passed).toEqual([heldKey(entry(S1, 1))]);
  });
});
