// The records both kinds send and FV4 reads, and the cut of a channel's record (docs/doperpowers/plans/
// 2026-12-04-fleet-view-fv2-threads-kind.md, F3 and F5; M1's "What it proves"). Rows are the ones a real sminos printed
// for Peers (src/shared/peers/fixtures/) and hand-written ones for what those cannot show (a summary, channels, a
// released mark). The `channel show` object is written from what sminos's `show(channel, as_json=True)` prints, with one
// session named in every place a session can be named.
import { describe, expect, it } from 'vitest';
import { SminosRowSchema } from '@shared/peers/model';
import { RECORDED } from '@shared/peers/fixtures';
import { ChannelBodySchema, cutChannel, FLEET_ROW_FIELDS, fleetRow, FleetRowSchema, SessionBodySchema, type ChannelBody } from './records';

const ROW = {
  project: 'work', project_id: '43be5452-1b93-4734-ad77-afa0a691339c', project_kind: 'hub',
  alias: 'helper', session: '6d000000-0000-4000-8000-000000000002', short: '6d000000', name_source: 'derived',
  kind: 'seat', machine: 'testhost.test', local: true, state: 'idle', state_age: 12.5, active_age: 3.0,
  charge: 'the parser', charge_source: 'set', charge_age: 40.25, by: '', status: 'reading', cwd: '/scratch/work',
  repo: 'work', branch: 'main', worktree: '', seat: { created: '2026-12-04T10:00:00Z', brief: 'do the thing', options: {} },
  former: ['6d000000-0000-4000-8000-0000000000ff'], thread: 'a1b2c3d4-0000-4000-8000-000000000002', opened: 'spawned',
  owners: ['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'], origin: { kind: 'sminos-spawn', spawnerSession: '6d000000-0000-4000-8000-000000000001', requester: 'x' },
  by_machine: null, first_joined: '2026-12-04T10:00:01.000Z', summary: { doing: 'reading', made: 'a test', next: 'more' }, summary_age: 60.0,
  ownersProof: null, principal: null, engine: { kind: 'claude', status: 'running' }, released: true, channels: ['c0ffee00-0000-4000-8000-000000000001'],
};

describe('fleetRow (F3)', () => {
  it('names every field SminosRowSchema reads but `local`, and its schema is the list', () => {
    const peers = Object.keys(SminosRowSchema.shape).filter((key) => key !== 'local');
    for (const key of peers) expect(FLEET_ROW_FIELDS).toContain(key);
    expect(Object.keys(FleetRowSchema.shape).sort()).toEqual([...FLEET_ROW_FIELDS].sort());
  });

  it('keeps the list alone, under sminos’s names, from a row with every field', () => {
    const row = fleetRow(ROW)!;
    expect(Object.keys(row).sort()).toEqual([...FLEET_ROW_FIELDS].sort());
    expect(row).not.toHaveProperty('local');
    expect(row).not.toHaveProperty('cwd');
    expect(row).not.toHaveProperty('engine');
    expect(row.origin).toEqual({ kind: 'sminos-spawn', spawnerSession: '6d000000-0000-4000-8000-000000000001' });
    expect(row.seat).toEqual({ created: '2026-12-04T10:00:00Z' });
    expect(row.summary).toEqual({ doing: 'reading', made: 'a test', next: 'more' });
    expect(row.channels).toEqual(['c0ffee00-0000-4000-8000-000000000001']);
    expect(FleetRowSchema.parse(row)).toEqual(row);
  });

  it('reads every row a real sminos printed, and drops what is not on the list', () => {
    for (const raw of [...RECORDED.live, ...RECORDED.private] as Array<Record<string, unknown>>) {
      const row = fleetRow(raw)!;
      expect(row).not.toBeNull();
      expect(FleetRowSchema.parse(row)).toEqual(row);
      for (const key of Object.keys(raw)) {
        if (!(FLEET_ROW_FIELDS as readonly string[]).includes(key)) expect(row).not.toHaveProperty(key);
        else if (key !== 'origin' && key !== 'seat') expect((row as Record<string, unknown>)[key]).toEqual(raw[key]);
      }
    }
  });

  it('is no record where session, machine, state or local is not of its type', () => {
    expect(fleetRow({ ...ROW, session: null })).toBeNull();
    expect(fleetRow({ ...ROW, session: '' })).toBeNull();
    expect(fleetRow({ ...ROW, machine: 3 })).toBeNull();
    expect(fleetRow({ ...ROW, state: undefined })).toBeNull();
    expect(fleetRow({ ...ROW, local: 'yes' })).toBeNull();
    expect(fleetRow([ROW])).toBeNull();
    expect(fleetRow(null)).toBeNull();
  });

  it('leaves out a listed field that is not of its type, and keeps the rest', () => {
    const row = fleetRow({ ...ROW, alias: 7, state_age: 'old', summary: { doing: 3 }, channels: ['c', 4], owners: 'me', origin: { kind: 5 }, seat: 'x', released: 'yes', former: [1] })!;
    for (const key of ['alias', 'state_age', 'summary', 'channels', 'owners', 'origin', 'seat', 'released', 'former']) expect(row).not.toHaveProperty(key);
    expect(row.charge).toBe('the parser');
    expect(FleetRowSchema.parse(row)).toEqual(row);
  });

  it('keeps a null where sminos prints one, and an origin with no spawner as it was given', () => {
    const row = fleetRow({ ...ROW, summary: null, summary_age: null, seat: null, thread: null, owners: null, origin: { kind: 'terminal' } })!;
    expect(row).toMatchObject({ summary: null, summary_age: null, seat: null, thread: null, owners: null, origin: { kind: 'terminal' } });
    expect(row.origin).not.toHaveProperty('spawnerSession');
  });

  it('a session body holds the row and the three things that are not sminos’s, closed', () => {
    const body = { v: 1, read_at: '2026-12-04T10:00:00.000Z', lane: 'B', appSessionId: 'app-1', row: fleetRow(ROW)! };
    expect(SessionBodySchema.parse(body)).toEqual(body);
    expect(() => SessionBodySchema.parse({ ...body, cwd: '/x' })).toThrow();
    expect(() => SessionBodySchema.parse({ ...body, row: { ...body.row, cwd: '/x' } })).toThrow();
  });
});

// ---- the cut (F5) ----

const S = '5eed0000-0000-4000-8000-00000000c0de'; // the session named everywhere
const SHORT = S.slice(0, 8);
const T = 'f742cbd0-c08f-4197-be74-0543a3fac713'; // its thread
const ALIAS = 'secret-alias';
const OTHER_T = '0a0a0a0a-0000-4000-8000-000000000009';
const REQ = (n: number) => `${String(n).padStart(2, '0')}${'a'.repeat(30)}`;
const ACCOUNT = 'owner-account@example.test';

function shownNaming(): Record<string, unknown> {
  return {
    id: 'c0ffee00-0000-4000-8000-000000000001',
    name: 'parser-work',
    lead: T,
    members: [{ alias: ALIAS, session: S, short: SHORT, thread: T, machine: 'mac-a.test', owners: ['bbbb'], summary: { doing: 'x' }, channels: ['c0ffee00-0000-4000-8000-000000000001'] }],
    requests: [
      { id: REQ(1), op: 'add', thread: T, session: S, target: `${ALIAS}#${SHORT}`, by: `${ALIAS} (mac-a.test)`, ts: '2026-12-04T10:00:00Z', state: 'refused', reason: 'not-owner', machine: 'mac-a.test', mine: true },
      { id: REQ(2), op: 'remove', thread: OTHER_T, session: '0a0a0a0a-0000-4000-8000-0000000000aa', target: 'someone', by: 'the person at mac-a.test', ts: null, state: 'pending', reason: null, machine: 'mac-b.test', mine: true },
      { id: REQ(3), op: 'add', thread: T, session: S, target: ALIAS, by: ALIAS, ts: '2026-12-04T10:00:00Z', state: 'applied', reason: null, machine: null, mine: false },
      { id: REQ(4), op: 'add', thread: T, session: S, target: ALIAS, by: ALIAS, ts: '2026-12-04T10:00:00Z', state: 'refused', reason: `held by ${ALIAS}`, machine: null, mine: true },
    ],
    pool: [
      { machine: 'mac-a.test', live: 3, stopped: 1, by_hand: false },
      { machine: 'vm-b.test', live: 1, stopped: 0, by_hand: true, vm: { adopted: true, account: ACCOUNT, provider: 'gcp', owner: { creator: `@${SHORT}`, thread: T, session: S, alias: ALIAS }, created: 1764849600, spent: 1.25, currency: 'USD' } },
    ],
    devcloud: { state: 'asked', why: '', coverage: 'whole', unknown: [{ account: ACCOUNT, failed: 'time' }], unused: [ACCOUNT], ambiguous: [] },
    lead_event: { thread: T, writer: `mac-a.test/${S}`, seq: 7, ts: '2026-12-04T10:00:05Z' },
    pins: [
      { machine: 'mac-a.test', op: 'add', writer: 'mac-a.test/human', seq: 3, ts: '2026-12-04T09:00:00Z', id: REQ(9) },
      { machine: 'vm-b.test', op: 'remove', writer: `mac-a.test/${S}`, seq: 4, ts: '2026-12-04T09:30:00Z' },
      { machine: 'vm-c.test', op: 'add', writer: 'hub/human', seq: 5, ts: '2026-12-04T09:40:00Z' },
    ],
  };
}

const NEVER = [S, SHORT, ALIAS, ACCOUNT, 'bbbb', 'held by']; // never in a cut, open or not

describe('cutChannel (F5)', () => {
  it('names nothing of a session whose thread is not open: no id, short, alias, thread, member, count, non-person writer or account', () => {
    const cut = cutChannel(shownNaming(), new Set())!;
    const text = JSON.stringify(cut);
    for (const word of [...NEVER, T, 'hub/human', `mac-a.test/${S}`, 'coverage', '"live"', '"stopped"']) expect(text).not.toContain(word);
    expect(ChannelBodySchema.parse(cut)).toEqual(cut);
  });

  it('keeps the thread’s id, and nothing else of its session, where the thread is open', () => {
    const cut = cutChannel(shownNaming(), new Set([T]))!;
    const text = JSON.stringify(cut);
    for (const word of NEVER) expect(text).not.toContain(word);
    expect(cut.lead).toEqual({ thread: T, cut: false, ts: '2026-12-04T10:00:05Z', seq: 7 });
    expect(cut.requests.map((r) => r.thread)).toEqual([T, null, T]);
    expect(cut.hosts).toEqual([{ machine: 'vm-b.test', adopted: true, provider: 'gcp', created: 1764849600, spent: 1.25, currency: 'USD', owner: T }]);
  });

  it('carries the id, the name, the requests this machine wrote, the pins and the hosts devcloud answered for', () => {
    expect(cutChannel(shownNaming(), new Set())).toEqual<ChannelBody>({
      v: 1,
      id: 'c0ffee00-0000-4000-8000-000000000001',
      name: 'parser-work',
      lead: { thread: null, cut: true, ts: '2026-12-04T10:00:05Z', seq: 7 },
      pins: [
        { machine: 'mac-a.test', op: 'add', id: REQ(9), person: 'mac-a.test', ts: '2026-12-04T09:00:00Z', seq: 3 },
        { machine: 'vm-b.test', op: 'remove', id: null, person: null, ts: '2026-12-04T09:30:00Z', seq: 4 },
        { machine: 'vm-c.test', op: 'add', id: null, person: null, ts: '2026-12-04T09:40:00Z', seq: 5 },
      ],
      requests: [ // the one this machine did not write left out; a reason that is not a plain word nulled
        { id: REQ(1), op: 'add', thread: null, ts: '2026-12-04T10:00:00Z', state: 'refused', reason: 'not-owner' },
        { id: REQ(2), op: 'remove', thread: null, ts: null, state: 'pending', reason: null },
        { id: REQ(4), op: 'add', thread: null, ts: '2026-12-04T10:00:00Z', state: 'refused', reason: null },
      ],
      hosts: [{ machine: 'vm-b.test', adopted: true, provider: 'gcp', created: 1764849600, spent: 1.25, currency: 'USD', owner: null }],
    });
  });

  it('carries no time that is not one: a withheld session id put in a timestamp does not leave', () => {
    const shown = shownNaming();
    const cut = cutChannel({
      ...shown,
      lead_event: { thread: T, writer: 'mac-a.test/human', seq: 7, ts: S },
      pins: [{ machine: 'mac-a.test', op: 'add', writer: 'mac-a.test/human', seq: 3, ts: `2026-12-04T09:00:00Z ${S}` }, { machine: 'vm-b.test', op: 'add', writer: 'mac-a.test/human', seq: 4, ts: '2026-12-04T09:00:00.123Z' }],
      requests: [{ id: REQ(1), op: 'add', thread: T, session: S, ts: S, state: 'pending', reason: null, mine: true }],
    }, new Set([T]))!;
    expect(JSON.stringify(cut)).not.toContain(SHORT);
    expect(cut.lead).toBeNull(); // a lead event with no time of its form: this copy cannot say
    expect(cut.pins).toEqual([{ machine: 'vm-b.test', op: 'add', id: null, person: 'mac-a.test', ts: '2026-12-04T09:00:00.123Z', seq: 4 }]);
    expect(cut.requests).toEqual([{ id: REQ(1), op: 'add', thread: T, ts: null, state: 'pending', reason: null }]);
  });

  it('carries nothing of a bound request’s session (set 3’s form: its session in `bound`), and keeps a plain reason such as `superseded`', () => {
    const shown = shownNaming();
    const cut = cutChannel({
      ...shown,
      requests: [
        { id: REQ(5), op: 'add', thread: T, bound: S, target: SHORT, by: 'the person at mac-a.test', ts: '2026-12-04T10:00:00Z', state: 'pending', reason: null, machine: 'mac-a.test', mine: true },
        { id: REQ(6), op: 'add', thread: OTHER_T, session: S, bound: true, ts: '2026-12-04T10:00:00Z', state: 'refused', reason: 'superseded', machine: null, mine: true },
        { id: REQ(7), op: 'remove', thread: T, bound: { session: S }, ts: '2026-12-04T10:00:00Z', state: 'refused', reason: 'bound', machine: null, mine: true },
      ],
    }, new Set([T]))!;
    for (const word of [S, SHORT, '"bound":', '"session"']) expect(JSON.stringify(cut.requests)).not.toContain(word);
    expect(cut.requests).toEqual([
      { id: REQ(5), op: 'add', thread: T, ts: '2026-12-04T10:00:00Z', state: 'pending', reason: null },
      { id: REQ(6), op: 'add', thread: null, ts: '2026-12-04T10:00:00Z', state: 'refused', reason: 'superseded' },
      { id: REQ(7), op: 'remove', thread: T, ts: '2026-12-04T10:00:00Z', state: 'refused', reason: 'bound' },
    ]);
  });

  it('tells a cut lead from a cleared one, and from a copy that cannot say', () => {
    const shown = shownNaming();
    expect(cutChannel({ ...shown, lead_event: { thread: null, writer: 'mac-a.test/human', seq: 8, ts: '2026-12-04T11:00:00Z' } }, new Set())!.lead).toEqual({ thread: null, cut: false, ts: '2026-12-04T11:00:00Z', seq: 8 });
    expect(cutChannel(shown, new Set())!.lead).toEqual({ thread: null, cut: true, ts: '2026-12-04T10:00:05Z', seq: 7 });
    const noEvent = { ...shown };
    delete noEvent.lead_event;
    expect(cutChannel(noEvent, new Set([T]))!.lead).toBeNull(); // `lead` alone is not read: absent is "this copy cannot say"
    expect(cutChannel({ ...shown, lead_event: { thread: T, seq: '7', ts: '2026-12-04T10:00:05Z' } }, new Set([T]))!.lead).toBeNull();
  });

  it('is null for an id or a name not of its type, and reads every other field openly', () => {
    expect(cutChannel({ ...shownNaming(), id: 4 }, new Set())).toBeNull();
    expect(cutChannel({ ...shownNaming(), id: '' }, new Set())).toBeNull();
    expect(cutChannel({ ...shownNaming(), name: null }, new Set())).toBeNull();
    expect(cutChannel('x', new Set())).toBeNull();
    expect(cutChannel({ id: 'c1', name: 'n' }, new Set())).toEqual({ v: 1, id: 'c1', name: 'n', lead: null, pins: [], requests: [], hosts: [] });
    const odd = cutChannel({ id: 'c1', name: 'n', pins: [{ machine: 'm', op: 'flip', writer: 'm/human', seq: 1, ts: 't' }, 'x'], requests: [{ id: REQ(1), op: 'add', state: 'odd', mine: true }, { id: 5, op: 'add', state: 'pending', mine: true }], pool: [{ machine: 'm', vm: { adopted: 'yes', provider: 3, created: 'then', spent: null, currency: null } }], future: { anything: S } }, new Set())!;
    expect(odd).toEqual({ v: 1, id: 'c1', name: 'n', lead: null, pins: [], requests: [], hosts: [{ machine: 'm', adopted: false, provider: null, created: null, spent: null, currency: null, owner: null }] });
  });

  it('takes a pin’s person only from a person’s writer, and its id only of a pin’s shape', () => {
    const pins = (writer: string, id?: unknown) => cutChannel({ id: 'c1', name: 'n', pins: [{ machine: 'm', op: 'add', writer, seq: 1, ts: '2026-12-04T09:00:00.000Z', ...(id === undefined ? {} : { id }) }] }, new Set())!.pins[0]!;
    expect(pins('mac-a.test/human')).toMatchObject({ person: 'mac-a.test', id: null });
    expect(pins('mac-a.test/human', REQ(1))).toMatchObject({ person: 'mac-a.test', id: REQ(1) });
    expect(pins('mac-a.test/human', S)).toMatchObject({ id: null });
    for (const writer of ['legacy/human', 'HUB/human', '-x/human', 'mac-a.test/human~d1', `mac-a.test/${S}`, 'human']) expect(pins(writer)).toMatchObject({ person: null });
  });
});
