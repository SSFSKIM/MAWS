// What Fleet View's kinds send, decided in one look (src/endpoint/fleet/select.ts; docs/doperpowers/plans/
// 2026-12-04-fleet-view-fv2-threads-kind.md, F3, F4, F5): which rows are sent, which sessions are open, what is counted
// private, the store's rule for a spawner, the cut applied again to a kept copy, and the steadied ages.
import { describe, expect, it } from 'vitest';
import { STORE_PRIVATE_MAX } from 'org-protocol';
import { cutChannel, fleetRow } from '@shared/fleet/records';
import { EVERY_THREAD, fromThread, recut, resolveOwners, rowDigest, seenOnThreads, select, steady, type HeldSession, type ThreadSeen } from '../../src/endpoint/fleet/select';
import { cid, HERE, OTHER, OWNER, row, shown, sid, THIRD, tid } from './fleet-support';

const MACHINE_OWNERS = [OWNER, OTHER];

const held = (n: number, fields: Partial<HeldSession> = {}): HeldSession => ({
  session: sid(n), lane: 'A', access: undefined, owners: ['@machine'], project: 'work', appSessionId: null, channels: [], state: 'idle', alias: `seat-${n}`, title: null, ...fields,
});
const heldMap = (...sessions: HeldSession[]) => new Map(sessions.map((s) => [s.session, s]));

describe('select (F4)', () => {
  it('sends a local row of a held session that has not ended and is not private, and only that', () => {
    const rows = [
      row(1),
      row(2, { local: false, machine: 'mac-b.test' }), // another machine's (acceptance 9)
      row(3, { state: 'retired' }),
      row(4, { state: 'gone' }),
      row(5), // not held by the endpoint: its privacy cannot be read
      row(6), // private
    ];
    const sel = select(rows, heldMap(held(1), held(2), held(3), held(4), held(6, { access: 'private' })), MACHINE_OWNERS);
    expect(sel.sent.map((s) => s.row.session)).toEqual([sid(1)]);
    expect(sel.private).toEqual([{ owners: [OWNER, OTHER].sort(), count: 1, notices: [] }]);
  });

  it('takes, of two local rows of one session, the first that has not ended', () => {
    const sel = select([row(1, { state: 'gone', alias: 'old' }), row(1, { alias: 'first' }), row(1, { alias: 'second' })], heldMap(held(1)), MACHINE_OWNERS);
    expect(sel.sent.map((s) => s.row.alias)).toEqual(['first']);
  });

  it('resolves owners as authorization does, and sends no record whose owners resolve to none', () => {
    expect(resolveOwners(['@machine', THIRD, 'not-a-member'], [OTHER, OWNER])).toEqual([OWNER, OTHER, THIRD].sort());
    const sel = select([row(1), row(2), row(3)], heldMap(held(1, { owners: [THIRD] }), held(2, { owners: ['@machine'] }), held(3, { owners: ['nobody'] })), MACHINE_OWNERS);
    expect(sel.sent.map((s) => [s.row.session, s.owners])).toEqual([[sid(1), [THIRD]], [sid(2), [OWNER, OTHER].sort()]]);
  });

  it('opens only a sent session whose own owners name @machine, and lists its channels alone', () => {
    const sel = select(
      [row(1, { channels: [cid(1)] }), row(2, { channels: [cid(2)] }), row(3, { channels: [cid(3)] })],
      heldMap(held(1), held(2, { owners: [OWNER, OTHER] }), held(3, { access: 'private' })),
      MACHINE_OWNERS,
    );
    expect([...sel.openThreads]).toEqual([tid(1)]);
    expect(sel.channels).toEqual([cid(1)]);
  });

  it('counts private sessions by owner set, the largest first, at most STORE_PRIVATE_MAX sets', () => {
    const sessions: HeldSession[] = [];
    const rows: unknown[] = [];
    for (let n = 1; n <= STORE_PRIVATE_MAX + 3; n++) {
      const owner = n.toString(16).padStart(32, '0');
      sessions.push(held(n, { access: 'private', owners: [owner] }));
      rows.push(row(n));
    }
    sessions.push(held(100, { access: 'private', owners: [OWNER] }), held(101, { access: 'private', owners: [OWNER] }));
    rows.push(row(100), row(101));
    const sel = select(rows, heldMap(...sessions), MACHINE_OWNERS);
    expect(sel.private).toHaveLength(STORE_PRIVATE_MAX);
    expect(sel.private[0]).toEqual({ owners: [OWNER], count: 2, notices: [] });
  });

  it('names a held session that would be sent and has no row, and a lane A row whose channels are not its record’s', () => {
    const sel = select([row(1, { channels: [cid(1)] }), row(2, { channels: [cid(1)] })], heldMap(held(1, { channels: [cid(1)] }), held(2), held(3), held(4, { access: 'private' })), MACHINE_OWNERS);
    expect(sel.unrowed).toEqual([sid(3)]);
    expect(sel.drifted).toEqual([sid(2)]);
  });

  it('moves its basis with an open session’s thread or channels, and not with a state', () => {
    const base = select([row(1, { channels: [cid(1)] })], heldMap(held(1)), MACHINE_OWNERS).basis;
    expect(select([row(1, { channels: [cid(1)], state: 'working', state_age: 1 })], heldMap(held(1)), MACHINE_OWNERS).basis).toBe(base);
    expect(select([row(1, { channels: [cid(2)] })], heldMap(held(1)), MACHINE_OWNERS).basis).not.toBe(base);
    expect(select([row(1, { channels: [cid(1)] })], heldMap(held(1, { owners: [OWNER] })), MACHINE_OWNERS).basis).not.toBe(base);
  });
});

describe('the spawner (F3)', () => {
  const spawned = (spawner: number, fields: Record<string, unknown> = {}) => row(2, { origin: { kind: 'sminos-spawn', spawnerSession: sid(spawner) }, ...fields });
  const spawnerOf = (sel: ReturnType<typeof select>) => sel.sent.find((s) => s.row.session === sid(2))!.row.origin?.spawnerSession;

  it('keeps a spawner of this machine that is sent and owns every owner of the spawned session', () => {
    expect(spawnerOf(select([row(1), spawned(1)], heldMap(held(1), held(2)), MACHINE_OWNERS))).toBe(sid(1));
    expect(spawnerOf(select([row(1), spawned(1)], heldMap(held(1), held(2, { owners: [OWNER] })), MACHINE_OWNERS))).toBe(sid(1));
  });

  it('nulls one that is private, not listed here, or owned by another member than the spawned session’s', () => {
    expect(spawnerOf(select([row(1), spawned(1)], heldMap(held(1, { access: 'private' }), held(2)), MACHINE_OWNERS))).toBeNull();
    expect(spawnerOf(select([spawned(1)], heldMap(held(2)), MACHINE_OWNERS))).toBeNull();
    expect(spawnerOf(select([row(1), spawned(1)], heldMap(held(1, { owners: [OTHER] }), held(2, { owners: [OWNER] })), MACHINE_OWNERS))).toBeNull();
    expect(spawnerOf(select([row(1), spawned(1)], heldMap(held(1, { owners: [OWNER] }), held(2)), MACHINE_OWNERS))).toBeNull();
  });

  it('sends one on another machine as sminos gave it', () => {
    const sel = select([spawned(9, { by_machine: 'vm-b.test' })], heldMap(held(2)), MACHINE_OWNERS);
    expect(spawnerOf(sel)).toBe(sid(9));
    expect(sel.sent[0]!.row.by_machine).toBe('vm-b.test');
  });
});

describe('recut (F5)', () => {
  it('cuts a kept copy as cutChannel cuts what was shown, for any set of open threads', () => {
    const show = shown(cid(1), 'work', [tid(1), tid(2)], { pool: [{ machine: 'vm-b.test', vm: { adopted: true, owner: { thread: tid(2), session: 'x', alias: 'y' } } }] });
    const kept = cutChannel(show, EVERY_THREAD)!;
    for (const open of [new Set<string>(), new Set([tid(1)]), new Set([tid(2)]), new Set([tid(1), tid(2)])]) {
      expect(recut(kept, open)).toEqual(cutChannel(show, open));
    }
    expect(recut(kept, new Set()).lead).toEqual({ thread: null, cut: true, ts: '2026-12-04T10:00:00Z', seq: 1 });
    expect(JSON.stringify(kept)).not.toContain('member-0');
    expect(JSON.stringify(kept)).not.toContain(HERE + '/human"'); // no writer is kept, a person's names only its machine
  });
});

describe('steady (F3)', () => {
  const r = (fields: Record<string, unknown>) => fleetRow(row(1, fields))!;
  const last = { read_at: '2026-12-04T10:00:00.000Z', state_age: 10, charge_age: 20, summary_age: 30 };

  it('sends the last moment and ages again where the row is the same and each implied moment moved under steadyMs', () => {
    expect(steady(r({ state_age: 70, charge_age: 80, summary_age: 90 }), '2026-12-04T10:01:00.000Z', last, true, 90_000)).toEqual(last);
    expect(steady(r({ state_age: 10, charge_age: 80, summary_age: 90 }), '2026-12-04T10:01:00.000Z', last, true, 50_000)).toEqual({ read_at: '2026-12-04T10:01:00.000Z', state_age: 10, charge_age: 80, summary_age: 90 });
  });

  it('sends this read’s where the row differs, an age appears, or nothing was sent', () => {
    const now = { read_at: '2026-12-04T10:01:00.000Z', state_age: 70, charge_age: 80, summary_age: 90 };
    expect(steady(r({ state_age: 70, charge_age: 80, summary_age: 90 }), now.read_at, last, false, 90_000)).toEqual(now);
    expect(steady(r({ state_age: 70, charge_age: 80, summary_age: 90 }), now.read_at, { ...last, summary_age: null }, true, 90_000)).toEqual(now);
    expect(steady(r({ state_age: 70, charge_age: 80, summary_age: 90 }), now.read_at, undefined, true, 90_000)).toEqual(now);
  });

  it('compares rows less their ages', () => {
    expect(rowDigest(r({ state_age: 1 }), 'A')).toBe(rowDigest(r({ state_age: 2 }), 'A'));
    expect(rowDigest(r({ state: 'working' }), 'A')).not.toBe(rowDigest(r({}), 'A'));
    expect(rowDigest(r({}), 'B')).not.toBe(rowDigest(r({}), 'A'));
  });
});

// F3, what sminos draws from a thread's other sessions (summary_of, charge_of, the status read across the thread's rows):
// sent only where the reader can tell it is this session's own, and no other session of the thread is cut or owned wider.
describe('fields drawn from the thread’s other sessions (F3)', () => {
  const T = tid(1);
  const at = (s: number) => new Date(Date.parse('2026-12-04T10:00:00.000Z') + s * 1000).toISOString();
  /** One read at `t` seconds: the rule applied to what select sends, the seen map carried from `kept`. */
  const read = (rows: Array<Record<string, unknown>>, heldIn: Map<string, HeldSession>, kept: Record<string, ThreadSeen>, t: number) => {
    const sel = select(rows, heldIn, MACHINE_OWNERS);
    const seen = seenOnThreads(rows, kept, at(t));
    fromThread(sel.sent, seen, at(t));
    return { sent: new Map(sel.sent.map((s) => [s.row.session, s.row])), seen };
  };
  const drawn = (r: Record<string, unknown> | undefined) => ({ summary: r?.summary, summary_age: r?.summary_age, charge: r?.charge, charge_age: r?.charge_age, status: r?.status });
  const NONE = { summary: null, summary_age: null, charge: null, charge_age: null, status: null };

  it('a seat refilled after a private occupant sends nothing of the occupant’s, then the new occupant’s summary once it writes', () => {
    // the predecessor, private on the thread: not sent, first seen at 0
    const first = read([row(1, { thread: T, summary: { doing: 'private work' }, summary_age: 5, charge: 'private line', charge_age: 5, status: 'private status' })], heldMap(held(1, { access: 'private' })), {}, 0);
    expect(first.sent.size).toBe(0);
    // refilled at 100: the predecessor's row ended, and sminos draws its summary, line and status into the new occupant's
    const refill = { thread: T, summary: { doing: 'private work' }, summary_age: 105, charge: 'private line', charge_age: 105, status: 'private status' };
    const rows2 = [row(1, { thread: T, state: 'retired' }), row(5, refill)];
    const second = read(rows2, heldMap(held(1, { access: 'private' }), held(5)), first.seen, 100);
    expect(drawn(second.sent.get(sid(5)))).toEqual(NONE);
    // read again at 160 with nothing new written: still none
    const again = read([row(1, { thread: T, state: 'retired' }), row(5, { ...refill, summary_age: 165, charge_age: 165 })], heldMap(held(1, { access: 'private' }), held(5)), second.seen, 160);
    expect(drawn(again.sent.get(sid(5)))).toEqual(NONE);
    // the new occupant writes its summary at 190 and a status of its own: both are sent; the predecessor's line is not
    const wrote = read(
      [row(1, { thread: T, state: 'retired' }), row(5, { ...refill, summary: { doing: 'its own work' }, summary_age: 10, charge_age: 200, status: 'its own status' })],
      heldMap(held(1, { access: 'private' }), held(5)),
      again.seen,
      200,
    );
    expect(drawn(wrote.sent.get(sid(5)))).toEqual({ summary: { doing: 'its own work' }, summary_age: 10, charge: null, charge_age: null, status: 'its own status' });
  });

  it('a session of the thread beside it that is private, or owned by fewer, nulls them; one sent with the same owners does not', () => {
    const fresh = { thread: T, summary: { doing: 'mine' }, summary_age: 0, charge: 'my line', charge_age: 0, status: 'mine' };
    const kept = { [sid(1)]: { thread: T, at: at(0), status: 'before', live: at(0), past: {} } };
    const beside = (h: HeldSession) => read([row(1, fresh), row(6, { thread: T })], heldMap(held(1), h), kept, 50).sent.get(sid(1));
    expect(drawn(beside(held(6, { access: 'private' })))).toEqual(NONE);
    expect(drawn(beside(held(6, { owners: [OWNER] })))).toEqual(NONE); // sent, but its owners hold not every owner of session 1
    expect(drawn(beside(held(6)))).toEqual({ summary: { doing: 'mine' }, summary_age: 0, charge: 'my line', charge_age: 0, status: 'mine' });
    // an ended session of the thread seen there since session 1 was first seen counts as beside it
    const overlapped = { ...kept, [sid(6)]: { thread: T, at: at(0), status: null, live: at(20), past: {} } };
    expect(drawn(read([row(1, fresh), row(6, { thread: T, state: 'retired' })], heldMap(held(1)), overlapped, 50).sent.get(sid(1)))).toEqual(NONE);
  });

  it('a private session seen beside it on the thread still nulls them once it moved to another thread, or left the listing', () => {
    const fresh = (t: number) => row(1, { thread: T, summary: { doing: 'mine' }, summary_age: 0, charge: 'my line', charge_age: 0, status: `mine at ${t}` });
    const heldIn = heldMap(held(1), held(6, { access: 'private' }));
    const beside = read([fresh(0), row(6, { thread: T })], heldIn, {}, 0);
    expect(drawn(beside.sent.get(sid(1)))).toEqual(NONE);
    // session 6 runs on under another thread: sminos still draws its writes into session 1's row through the thread
    const moved = read([fresh(30), row(6, { thread: tid(2) })], heldIn, beside.seen, 30);
    expect(moved.seen[sid(6)]).toMatchObject({ thread: tid(2), past: { [T]: at(0) } });
    expect(drawn(moved.sent.get(sid(1)))).toEqual(NONE);
    // and once it is listed no more, while session 1's thread is
    const gone = read([fresh(60)], heldIn, moved.seen, 60);
    expect(drawn(gone.sent.get(sid(1)))).toEqual(NONE);
    // a session that came to the thread after session 1's first sight and is sent with the same owners does not
    const after = read([fresh(90), row(7, { thread: T })], heldMap(held(1), held(7)), { [sid(1)]: gone.seen[sid(1)]! }, 90);
    expect(drawn(after.sent.get(sid(1)))).toEqual({ summary: { doing: 'mine' }, summary_age: 0, charge: 'my line', charge_age: 0, status: 'mine at 90' });
  });

  it('keeps the first sight while the thread stays, and starts it again where the thread changes', () => {
    const one = seenOnThreads([row(1, { thread: T, status: 'a' })], {}, at(0));
    expect(one[sid(1)]).toEqual({ thread: T, at: at(0), status: 'a', live: at(0), past: {} });
    const two = seenOnThreads([row(1, { thread: T, status: 'b' })], one, at(10));
    expect(two[sid(1)]).toEqual({ thread: T, at: at(0), status: 'a', live: at(10), past: {} });
    // moved: started again on the new thread, the old one kept only while a listed row is on it
    expect(seenOnThreads([row(1, { thread: tid(2), status: 'b' })], two, at(20))[sid(1)]).toEqual({ thread: tid(2), at: at(20), status: 'b', live: at(20), past: {} });
    expect(seenOnThreads([row(1, { thread: tid(2), status: 'b' }), row(5, { thread: T })], two, at(20))[sid(1)]).toEqual({ thread: tid(2), at: at(20), status: 'b', live: at(20), past: { [T]: at(10) } });
    expect(seenOnThreads([], two, at(20))).toEqual({});
  });
});
