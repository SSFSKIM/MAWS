// MAWS #974: the reader of sminos's held listing (held-reader.ts) on the board waker's fakes: the index, the session
// service's `acquire`, the engine host's `want` and the tests' clock, with the listing and its watch scripted.
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { fakeClock, fakeSessions } from '../../../test/support/board-waker';
import type { HeldEntry } from '../sheet/held';
import { START_RETRIES_MS } from '../sheet/owed';
import { Work } from '../work';
import { startHeldReader, type HeldReader } from './held-reader';

const S1 = '5eed0000-0000-4000-8000-0000000000c1';
const S2 = '5eed0000-0000-4000-8000-0000000000c2';
const A = 'app-held-a' as AppSessionId;
const B = 'app-held-b' as AppSessionId;

const entry = (session: string, seq: number, over: Partial<HeldEntry> = {}): HeldEntry => ({ session, project: 'p', key: `host/w:${seq}`, kind: 'say', owed: `2026-12-04T09:15:0${seq}.000Z`, ...over });

function harness() {
  const calls: string[] = [];
  const { fake, sessions, host } = fakeSessions(calls);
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
    sessions: { byEngineId: sessions.byEngineId, onChange: sessions.onChange, acquire: sessions.acquire },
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
    fake, calls, clock, logs, reader, settle,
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

  it('brings a session up once per held event in this load: the same keys listed again launch nothing, a new one does', async () => {
    const h = harness();
    h.fake.add(A, S1);
    await h.publish([entry(S1, 1)]);
    expect(h.acquired()).toEqual([A]);
    h.fake.set(S1, { holder: { kind: 'none' } as SessionRecord['holder'] }); // released again, the event still listed
    await h.publish([entry(S1, 1)]);
    expect(h.acquired()).toEqual([A]);
    await h.publish([entry(S1, 1), entry(S1, 2)]);
    expect(h.acquired()).toEqual([A, A]);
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
});
