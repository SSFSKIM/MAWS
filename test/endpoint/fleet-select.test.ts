// What Fleet View's kinds send, decided in one look (src/endpoint/fleet/select.ts; docs/doperpowers/plans/
// 2026-12-04-fleet-view-fv2-threads-kind.md, F3, F4, F5): which rows are sent, which sessions are open, what is counted
// private, the store's rule for a spawner, the cut applied again to a kept copy, and the steadied ages.
import { describe, expect, it } from 'vitest';
import { STORE_PRIVATE_MAX } from 'org-protocol';
import { cutChannel, fleetRow } from '@shared/fleet/records';
import { EVERY_THREAD, recut, resolveOwners, rowDigest, select, steady, type HeldSession } from '../../src/endpoint/fleet/select';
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

// F3, what sminos may draw from a thread's other sessions (summary_of, charge_of, the status read across the thread's
// rows): sent, each with its age, only where its writer (sminos 1.89.0's `*_session`, doperpowers #765) is the row's own
// session or a session sent in the same read whose owners cover this record's; a threaded row's first join stays null.
describe('fields drawn from the thread’s other sessions (F3)', () => {
  const DRAWN = { summary: { doing: 'written now' }, summary_age: 0, charge: 'a line set now', charge_age: 0, status: 'reading' };
  const by = (writer: string | null) => ({ summary_session: writer, charge_session: writer, status_session: writer });
  const drawn = (r: { summary?: unknown; summary_age?: unknown; charge?: unknown; charge_age?: unknown; status?: unknown }) => [r.summary, r.summary_age, r.charge, r.charge_age, r.status];
  const sentOf = (rows: unknown[], ...sessions: HeldSession[]) => new Map(select(rows, heldMap(...sessions), MACHINE_OWNERS).sent.map((s) => [s.row.session, s.row]));

  it('sends each, with its age, where the row’s own session wrote it', () => {
    const sent = sentOf([row(1, { ...DRAWN, ...by(sid(1)) })], held(1)).get(sid(1))!;
    expect(drawn(sent)).toEqual(drawn(DRAWN));
  });

  it('sends each where a session sent in the same read, whose owners cover this record’s, wrote it', () => {
    const sent = sentOf([row(1), row(2, { ...DRAWN, ...by(sid(1)) })], held(1, { owners: [OWNER, OTHER] }), held(2, { owners: [OWNER] })).get(sid(2))!;
    expect(drawn(sent)).toEqual(drawn(DRAWN));
  });

  it('withholds each where its writer is private, owned by another, not sent, null or not named', () => {
    const none = [null, null, null, null, null];
    // private
    expect(drawn(sentOf([row(1), row(2, { ...DRAWN, ...by(sid(1)) })], held(1, { access: 'private' }), held(2)).get(sid(2))!)).toEqual(none);
    // its owners do not cover this record's
    expect(drawn(sentOf([row(1), row(2, { ...DRAWN, ...by(sid(1)) })], held(1, { owners: [OWNER] }), held(2)).get(sid(2))!)).toEqual(none);
    // not sent in this read (no row of its own here, or not held)
    expect(drawn(sentOf([row(2, { ...DRAWN, ...by(sid(9)) })], held(2)).get(sid(2))!)).toEqual(none);
    expect(drawn(sentOf([row(9), row(2, { ...DRAWN, ...by(sid(9)) })], held(2)).get(sid(2))!)).toEqual(none);
    // null, and a sminos below 1.89.0 that names none
    expect(drawn(sentOf([row(2, { ...DRAWN, ...by(null) })], held(2)).get(sid(2))!)).toEqual(none);
    const unnamed = Object.fromEntries(Object.entries(row(2, DRAWN)).filter(([k]) => !k.endsWith('_session')));
    expect(drawn(sentOf([unnamed], held(2)).get(sid(2))!)).toEqual(none);
    // a whole id only: a short one is another string
    expect(drawn(sentOf([row(2, { ...DRAWN, ...by(sid(2).slice(0, 8)) })], held(2)).get(sid(2))!)).toEqual(none);
  });

  it('withholds a status whose writer is null (a seat record’s `now`), and sends the fields whose writer qualifies', () => {
    const sent = sentOf([row(1, { ...DRAWN, summary_session: sid(1), charge_session: sid(1), status_session: null })], held(1)).get(sid(1))!;
    expect(drawn(sent)).toEqual([DRAWN.summary, DRAWN.summary_age, DRAWN.charge, DRAWN.charge_age, null]);
  });

  it('never carries the writers themselves', () => {
    const sent = sentOf([row(1), row(2, { ...DRAWN, ...by(sid(1)) })], held(1), held(2));
    expect(JSON.stringify([...sent.values()])).not.toMatch(/_session/);
  });

  it('sends a threaded row’s first join null, and a threadless row’s as sminos gave it', () => {
    const sentRow = (fields: Record<string, unknown>) => sentOf([row(1, fields)], held(1)).get(sid(1))!;
    expect(sentRow({ first_joined: '2026-12-04T09:00:00Z' }).first_joined).toBeNull();
    expect(sentRow({ thread: null, first_joined: '2026-12-04T09:00:00Z' }).first_joined).toBe('2026-12-04T09:00:00Z');
  });

  it('leaves out what sminos did not print', () => {
    const sent = select([Object.fromEntries(Object.entries(row(1)).filter(([k]) => !['summary', 'summary_age', 'status', 'charge', 'charge_age'].includes(k)))], heldMap(held(1)), MACHINE_OWNERS).sent[0]!.row;
    expect(['summary', 'summary_age', 'status', 'charge', 'charge_age'].filter((k) => k in sent)).toEqual([]);
  });
});
