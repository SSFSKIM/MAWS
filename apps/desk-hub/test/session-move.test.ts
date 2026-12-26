// A session's binding handed to another machine (docs/doperpowers/plans/2026-12-27-session-transfer.md): a `moved` from
// the machine the session is bound to binds it to the machine it names, from the event's place in the batch on; no other
// `moved` changes anything, and nothing else moves a binding.
import { createHash } from 'node:crypto';
import { canonicalize } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listing } from '../fake-machine/org';
import type { LogEvent } from '../src/protocol/log';
import { startLocalHub, type LocalHub } from './support/local';
import { AUDIENCE, joined, lastHave, moved, newSession, reachOrg, say, unlisted, upload, type ReachOrg } from './support/reach';
import type { Rl1Machine } from './support/rl1';

let hub: LocalHub;
let o: ReachOrg;
let mA: Rl1Machine;
let mB: Rl1Machine;
let mC: Rl1Machine;

beforeAll(async () => {
  hub = await startLocalHub();
  o = await reachOrg(hub);
  // A's two machines, and one of B's.
  mA = await o.org.machine('move-a', { capabilities: AUDIENCE });
  mB = await o.org.machine('move-b', { capabilities: AUDIENCE });
  mC = await o.org.machine('move-c', { capabilities: AUDIENCE, owners: [o.B] });
});
afterAll(async () => {
  for (const m of [mA, mB, mC]) m?.close();
  await hub?.close();
});

let projects = 0;
async function opened(): Promise<string> {
  const project = `7d2e0b9f-4c3a-4d6f-8a82-${(++projects).toString(16).padStart(12, '0')}`;
  for (const m of [mA, mB, mC]) await m.sync(project);
  return project;
}

type Row = { audience: string[] | null; policyRev: number; created: string } | null;
async function row(session: string): Promise<Row> {
  const answer = await hub.registryRpc<{ ok: true; value: { rows: Record<string, Row> } }>('policies', { snapshots: [], sessions: [session] });
  return answer.value.rows[session];
}

const reasons = (refusals: Array<{ reason: string; seq?: number }>) => refusals.map((r) => `${r.reason}@${r.seq}`);
/** A `state` snapshot: `joined`'s shape under its own kind. */
const state = (...args: Parameters<typeof joined>) => joined(args[0], args[1], args[2], args[3], args[4], args[5], { kind: 'state', state: 'idle', ...args[6] });

it('says it takes `moved` in its welcome', () => {
  expect(mA.endpoint.frames.find((f) => f.t === 'welcome')).toMatchObject({ capabilities: expect.arrayContaining(['audience', 'moved']) });
});

describe('a session moved', () => {
  it("is the new machine's to write from then on, no longer the old one's; and goes on to a third machine and back", async () => {
    const project = await opened();
    const S = newSession();
    expect(await upload(mA, project, [joined(mA, project, S, 1)])).toEqual([]);
    expect(reasons(await upload(mB, project, [joined(mB, project, S, 1)]))).toEqual(['not-reachable@1']);
    expect(await upload(mA, project, [moved(mA, project, S, 2, mB, 1)])).toEqual([]);
    expect(lastHave(mA, project).have[`move-a/${S}`]).toBe(2);
    expect(await upload(mB, project, [joined(mB, project, S, 2, undefined, undefined, { home: 1 }), state(mB, project, S, 3, undefined, undefined, { home: 1 })])).toEqual([]);
    // The old machine's snapshots are a foreign machine's; what rests on no binding (its `retired`) still passes.
    expect(reasons(await upload(mA, project, [state(mA, project, S, 3), say(mA, project, S, 4, [S])]))).toEqual(['not-reachable@3']);
    // On to a third machine, then back to the first, which goes on in its own writer.
    expect(await upload(mB, project, [moved(mB, project, S, 4, mC, 2)])).toEqual([]);
    expect(reasons(await upload(mB, project, [state(mB, project, S, 5)]))).toEqual(['not-reachable@5']);
    expect(await upload(mC, project, [joined(mC, project, S, 1, undefined, undefined, { home: 2 }), moved(mC, project, S, 2, mA, 3)])).toEqual([]);
    expect(await upload(mA, project, [joined(mA, project, S, 5, undefined, undefined, { home: 3 })])).toEqual([]);
    expect(reasons(await upload(mC, project, [state(mC, project, S, 3)]))).toEqual(['not-reachable@3']);
  });

  it('is bound anew for every project: the event stands in one log, the snapshot in another', async () => {
    const [p, q] = [await opened(), await opened()];
    const S = newSession();
    expect(await upload(mA, p, [joined(mA, p, S, 1), moved(mA, p, S, 2, mB, 1)])).toEqual([]);
    expect(await upload(mB, q, [joined(mB, q, S, 1)])).toEqual([]);
    expect(reasons(await upload(mA, q, [joined(mA, q, S, 1)]))).toEqual(['not-reachable@1']);
  });

  it("keeps its audience and policyRev, whatever the `moved` states; the new machine's next revision, and its notice, are taken", async () => {
    const project = await opened();
    const S = newSession();
    const { A, B } = o;
    expect(await upload(mA, project, [joined(mA, project, S, 1, [A, B], 3)])).toEqual([]);
    const held = await row(S);
    // Under a plain writer, at a higher revision, as if the session were listed again: the binding moves, the policy does not.
    expect(await upload(mA, project, [moved(mA, project, S, 1, mB, 1, undefined, { policyRev: 9 })])).toEqual([]);
    expect(await row(S)).toEqual(held);
    expect(reasons(await upload(mC, project, [say(mC, project, newSession(), 1, [S])]))).toEqual(['not-reachable@1']);
    expect(await upload(mB, project, [joined(mB, project, S, 1, [A, B], 3), unlisted(mB, project, S, 1, 4, [B]), joined(mB, project, S, 1, [A], 4)])).toEqual([]);
    expect(await row(S)).toMatchObject({ audience: [A], policyRev: 4 });
  });
});

describe("the event's place in its batch", () => {
  it('takes what the old machine wrote before it and withholds what it wrote after, snapshots and notices alike', async () => {
    const project = await opened();
    const S = newSession();
    const { A, B } = o;
    expect(await upload(mA, project, [joined(mA, project, S, 1, [A, B], 1)])).toEqual([]);
    const batch = [
      unlisted(mA, project, S, 1, 2, [B]),
      joined(mA, project, S, 1, [A], 2),
      moved(mA, project, S, 2, mB, 1, [A]),
      state(mA, project, S, 3, [A], 3),
      unlisted(mA, project, S, 4, 4, [A]),
    ];
    const refused = await upload(mA, project, batch);
    // The last two: a snapshot, and a notice whose session is no longer the machine's.
    expect(refused.map((r) => ('writer' in r ? `${r.writer}:${r.seq}` : ''))).toEqual([`${batch[3].writer}:3`, `${batch[4].writer}:4`]);
    expect(await row(S)).toMatchObject({ audience: [A], policyRev: 2 });
  });

  it('lets one batch bind, move and be answered by the next machine at once', async () => {
    const project = await opened();
    const S = newSession();
    expect(await upload(mA, project, [joined(mA, project, S, 1), state(mA, project, S, 2), moved(mA, project, S, 3, mB, 1)])).toEqual([]);
    expect(await upload(mB, project, [joined(mB, project, S, 1)])).toEqual([]);
  });
});

describe('a `moved` that hands nothing over', () => {
  /** Uploads `event` from `m` and shows it withheld, S still `mA`'s. */
  async function changesNothing(project: string, S: string, m: Rl1Machine, event: LogEvent, next: number) {
    expect(reasons(await upload(m, project, [event]))).toEqual([`not-reachable@${event.seq}`]);
    const ranges = (lastHave(m, project).withheld?.[event.writer] ?? []) as Array<number | [number, number]>;
    expect(ranges.some((r) => (typeof r === 'number' ? r === event.seq : r[0] <= event.seq && event.seq <= r[1]))).toBe(true);
    expect(await upload(mA, project, [state(mA, project, S, next)])).toEqual([]);
  }

  it('is one from a machine the session is not bound to: to itself, to another, or after it gave the session away', async () => {
    const project = await opened();
    const S = newSession();
    expect(await upload(mA, project, [joined(mA, project, S, 1)])).toEqual([]);
    await changesNothing(project, S, mB, moved(mB, project, S, 1, mB, 1), 2);
    await changesNothing(project, S, mB, moved(mB, project, S, 2, mC, 7), 3);
    // Its forged snapshot in the same batch gains nothing either.
    expect(reasons(await upload(mB, project, [moved(mB, project, S, 3, mB, 8), joined(mB, project, S, 4, undefined, 9)]))).toEqual(['not-reachable@3', 'not-reachable@4']);
    expect(await upload(mA, project, [moved(mA, project, S, 4, mB, 1)])).toEqual([]);
    expect(reasons(await upload(mA, project, [moved(mA, project, S, 5, mC, 2)]))).toEqual(['not-reachable@5']);
    expect(await upload(mB, project, [joined(mB, project, S, 5)])).toEqual([]);
  });

  it('is one that names no active machine, its own, no session of its writer, or a home not above the last', async () => {
    const project = await opened();
    const S = newSession();
    expect(await upload(mA, project, [joined(mA, project, S, 1)])).toEqual([]);
    const a = { name: 'move-a', ref: mA.machine.ref };
    const cases: Array<[number, LogEvent]> = [
      [2, moved(mA, project, S, 2, { name: 'nowhere', ref: 'n4Hc2Wv9Kp0Lm8Tr1Xy7Zn' }, 1)],
      [4, moved(mA, project, S, 4, a, 1)],
      [6, moved(mA, project, S, 6, mB, 0)],
      [8, moved(mA, project, S, 8, mB, 1, undefined, { to: 'move-b' })],
    ];
    for (const [seq, event] of cases) await changesNothing(project, S, mA, event, seq + 1);
    // Another session's, written under this one's writer.
    const T = newSession();
    expect(await upload(mA, project, [joined(mA, project, T, 1)])).toEqual([]);
    expect(reasons(await upload(mA, project, [moved(mA, project, S, 10, mB, 1, undefined, { session: T })]))).toEqual(['not-reachable@10']);
    expect(await upload(mA, project, [state(mA, project, T, 2)])).toEqual([]);
    // There and back, then a home already counted.
    expect(await upload(mA, project, [moved(mA, project, S, 11, mB, 1)])).toEqual([]);
    expect(await upload(mB, project, [moved(mB, project, S, 1, mA, 2)])).toEqual([]);
    await changesNothing(project, S, mA, moved(mA, project, S, 12, mB, 2), 13);
    expect(await upload(mA, project, [moved(mA, project, S, 14, mB, 3)])).toEqual([]);
  });

  it('is one that would tell a private session it names, or be sent by no one of its audience; its home stays free', async () => {
    const project = await opened();
    const { A, B } = o;
    const [S, spawner] = [newSession(), newSession()];
    expect(await upload(mA, project, [joined(mA, project, S, 1), joined(mA, project, spawner, 1, [A], 1)])).toEqual([]);
    // A listed session's `moved` that names its private spawner, as an endpoint that has not heard would attest it.
    await changesNothing(project, S, mA, moved(mA, project, S, 2, mB, 1, undefined, { origin: { spawnerSession: spawner } }), 3);
    // One whose first private snapshot comes after the move in its own batch.
    const later = newSession();
    expect(reasons(await upload(mA, project, [moved(mA, project, S, 4, mB, 1, undefined, { origin: { spawnerSession: later } }), joined(mA, project, later, 1, [A], 1)]))).toEqual(['not-reachable@4']);
    // The batch's own snapshot of it counts where that machine may write it, and only there: one refused after the
    // spawner moved away hides nothing.
    const gone = newSession();
    const batch = [moved(mA, project, S, 5, mB, 1, undefined, { origin: { spawnerSession: gone } }), joined(mA, project, gone, 1, [A], 1), moved(mA, project, gone, 2, mB, 1, [A]), state(mA, project, gone, 1, undefined, 9)];
    expect((await upload(mA, project, batch)).map((r) => ('writer' in r ? `${r.writer}@${r.seq}` : ''))).toEqual([`${batch[0].writer}@5`, `${batch[3].writer}@1`]);
    const theirs = newSession();
    expect(await upload(mB, project, [joined(mB, project, theirs, 1)])).toEqual([]);
    const U = newSession();
    expect(reasons(await upload(mA, project, [joined(mA, project, U, 1), joined(mA, project, theirs, 1, [A], 9), moved(mA, project, U, 2, mB, 1, undefined, { origin: { spawnerSession: theirs } })]))).toEqual(['not-reachable@1']);
    const T = newSession();
    expect(await upload(mA, project, [joined(mA, project, T, 1, [A, B], 1)])).toEqual([]);
    // A's machine, to an audience of B alone.
    expect(reasons(await upload(mA, project, [moved(mA, project, T, 1, mB, 1, [B])]))).toEqual(['not-reachable@1']);
    expect(await upload(mA, project, [moved(mA, project, T, 2, mB, 1, [A, B])])).toEqual([]);
    expect(await upload(mA, project, [moved(mA, project, S, 6, mB, 1)])).toEqual([]);
    expect(await upload(mB, project, [joined(mB, project, S, 1), joined(mB, project, T, 1, [A, B], 1)])).toEqual([]);
  });

  it('is one of a session the hub never bound; a listing alone binds it', async () => {
    const project = await opened();
    const S = newSession();
    expect(reasons(await upload(mA, project, [moved(mA, project, S, 1, mB, 1)]))).toEqual(['not-reachable@1']);
    const listed = await listing(mA.machine, S, 1, { owners: [o.A], project, lane: 'A', state: 'idle', title: 'x' });
    expect(await hub.registryRpc('storeListing', listed)).toMatchObject({ ok: true });
    expect(await upload(mA, project, [moved(mA, project, S, 2, mB, 1)])).toEqual([]);
    expect(await upload(mB, project, [joined(mB, project, S, 1)])).toEqual([]);
  });
});

describe('a batch sent again', () => {
  it('changes nothing once stored: the session stays where a later move took it', async () => {
    const project = await opened();
    const S = newSession();
    const batch = [joined(mA, project, S, 1), moved(mA, project, S, 2, mB, 1)];
    expect(await upload(mA, project, batch)).toEqual([]);
    expect(await upload(mA, project, batch)).toEqual([]);
    expect(await upload(mB, project, [joined(mB, project, S, 1), moved(mB, project, S, 2, mC, 2)])).toEqual([]);
    expect(await upload(mA, project, batch)).toEqual([]);
    expect(await upload(mC, project, [joined(mC, project, S, 1)])).toEqual([]);
  });

  /** The registry's own call for `events` of `mA`, as the Project makes it: what stands where that one was reset before it stored them. */
  async function registryOnly(project: string, S: string, ...events: LogEvent[]): Promise<boolean[]> {
    const snapshots = events.map((e) => {
      const body = createHash('sha256').update(canonicalize(e)).digest('hex');
      const move = e.kind === 'moved' ? { move: { to: mB.machine.ref, home: e.home, refs: [] } } : {};
      return { session: S, audience: e.audience ?? null, policyRev: e.policyRev ?? 0, created: e.created ?? e.ts, at: { project, writer: e.writer, seq: e.seq }, body, ...move };
    });
    return (await hub.registryRpc<{ value: { taken: boolean[] } }>('policies', { machine: 'move-a', sessions: [], snapshots })).value.taken;
  }

  it('is stored whole where the registry took it and the project was reset before it stored it, whole or in parts', async () => {
    for (const parts of [1, 2]) {
      const project = await opened();
      const S = newSession();
      const { A, B } = o;
      expect(await upload(mA, project, [joined(mA, project, S, 1, [A, B], 1)])).toEqual([]);
      // A snapshot in one stream, the next revision's in another, and the move there.
      const batch = [state(mA, project, S, 2, [A, B], 1), state(mA, project, S, 1, [A], 2), moved(mA, project, S, 2, mB, 1, [A])];
      expect(await registryOnly(project, S, ...batch)).toEqual([true, true, true]);
      for (const events of parts === 1 ? [batch] : batch.map((e) => [e])) expect(await upload(mA, project, events)).toEqual([]);
      // The move stands once, and another event at that writer is a foreign one.
      expect(reasons(await upload(mA, project, [state(mA, project, S, 3, [A], 2)]))).toEqual(['not-reachable@3']);
      expect(await upload(mB, project, [joined(mB, project, S, 1, [A], 2)])).toEqual([]);
      expect(await row(S)).toMatchObject({ audience: [A], policyRev: 2 });
    }
  });

  it('takes no other snapshot at the place of one it took before the move', async () => {
    const project = await opened();
    const S = newSession();
    expect(await upload(mA, project, [joined(mA, project, S, 1)])).toEqual([]);
    const [sent, move] = [state(mA, project, S, 2), moved(mA, project, S, 3, mB, 1)];
    expect(await registryOnly(project, S, sent, move)).toEqual([true, true]);
    // The same policy and time, another alias.
    expect(reasons(await upload(mA, project, [{ ...sent, alias: 'another' }, move]))).toEqual(['not-reachable@2']);
    expect(await upload(mB, project, [joined(mB, project, S, 1)])).toEqual([]);
  });

  it('is refused `state-unavailable` whole while the registry is on the code before `moved`, which it changes nothing of, and taken once it is not', async () => {
    const project = await opened();
    const S = newSession();
    expect(await upload(mA, project, [joined(mA, project, S, 1)])).toEqual([]);
    const before = await row(S);
    const batch = [state(mA, project, S, 2, undefined, 1), moved(mA, project, S, 3, mB, 1, undefined, { policyRev: 5 })];
    await hub.registryLacks('moved');
    try {
      expect(reasons(await upload(mA, project, batch))).toEqual(['state-unavailable@2']);
      expect(await row(S)).toEqual(before);
      // A batch with no `moved` is that code's as it always was.
      expect(await upload(mA, project, [say(mA, project, newSession(), 1, [S])])).toEqual([]);
    } finally {
      await hub.registryLacks(null);
    }
    expect(await upload(mA, project, batch)).toEqual([]);
    expect(await upload(mB, project, [joined(mB, project, S, 1)])).toEqual([]);
  });

  it('is not handed to a project on the code before `moved`: the connection ends, and the machine sends it again', async () => {
    const project = await opened();
    const S = newSession();
    const m = await o.org.machine('move-old', { capabilities: AUDIENCE });
    await m.sync(project);
    expect(await upload(m, project, [joined(m, project, S, 1)])).toEqual([]);
    await hub.stateCache(project, { lacksMoves: true });
    const batch = [moved(m, project, S, 2, mB, 1)];
    m.send([{ t: 'events', project, events: batch }]);
    await expect.poll(() => m.endpoint.ends.length).toBe(1);
    await hub.stateCache(project, { lacksMoves: false });
    await m.connect();
    await m.settled(project);
    expect(lastHave(m, project).have[`move-old/${S}`]).toBe(1);
    expect(await upload(m, project, batch)).toEqual([]);
    expect(await upload(mB, project, [joined(mB, project, S, 1)])).toEqual([]);
    m.close();
  });
});
