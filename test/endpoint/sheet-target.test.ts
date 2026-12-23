// The sheet's one resolver and its standing check (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md
// §P4), on fakes: `sheetPlacement` row by row of §P4's table, the `sheet` rule's refusals at a decision, and the
// standing step's verdicts in the order it reads them (the ranks, the bindings' readiness, then the session), with §P4's
// rule 2 (`moved` prepared again once). The channel's half is test/endpoint/sheet-rows.test.ts.
import { generateSigningKey, NO_CERTIFICATES } from 'org-protocol';
import { beforeAll, describe, expect, it } from 'vitest';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { SHEET_BINDING_UNREAD } from '@shared/sheet/model';
import { Authorizer, type AuthorizeContext, type SessionRanks } from '../../src/endpoint/authorize';
import { judgedOnce } from '../../src/endpoint/judged-once';
import { classFloor, lostAs, NO_SESSION, prepareSheetStanding, type SheetStanding } from '../../src/endpoint/sheet-standing';
import type { SessionRecord, SessionTarget } from '../../src/endpoint/sources';
import { resolveTarget, sheetPlacement, SheetUnavailable, type SheetIndexed, type SheetRecordOf } from '../../src/endpoint/targets';
import { genesis, memberId, newDevice, successor, type TestDevice } from './org-fixtures';

const ORG = 'org-sheet-target';
const session = (n: number) => `5eed0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const A = memberId(); // owns the machine
const B = memberId();
const C = memberId();
let a1: TestDevice;
beforeAll(async () => {
  a1 = await newDevice('a1');
});

/** sminos's records as the suite sets them, no app session handed off. */
function recordsOf(list: SessionRecord[]) {
  const held = new Map(list.map((r) => [`${r.lane}:${r.session}`, r]));
  return {
    record: (t: SessionTarget) => held.get(`${t.lane}:${t.session}`) ?? null,
    onChange: () => () => {},
    handedOff: () => false,
  };
}

/**
 * The index's `sheet.session` over a table, as the spine answers it; `ready` false fails it; `unread` fails a named
 * session's read after the readiness held, marked as the spine marks it; each ask is logged.
 */
function spineOf(table: Map<string, SheetIndexed>, state: { ready: boolean; asked: string[]; unread?: boolean }): AuthorizeContext['dispatch'] {
  return async (owner, name, input): Promise<HostResponse> => {
    state.asked.push(`${owner} ${name}`);
    if (owner !== 'machine' || name !== 'sheet.session') return { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: name } };
    if (!state.ready) return { t: 'res', id: '0', ok: false, error: { code: 'internal', message: 'The index is unavailable: no session is placed.' } };
    const named = (input as { session?: string }).session;
    if (state.unread === true && named !== undefined) return { t: 'res', id: '0', ok: false, error: { code: 'internal', message: "The session's binding could not be read: SQLITE_IOERR", issues: SHEET_BINDING_UNREAD } };
    const bound = named === undefined ? null : (table.get(named) ?? null);
    return { t: 'res', id: '0', ok: true, value: { placement: bound } };
  };
}

/** A real authorizer over a head in which A owns the machine and B and C are members; `seen` counts reads of its certificates. */
async function authorizer(records: ReturnType<typeof recordsOf>, dispatch: AuthorizeContext['dispatch'], seen: { certificates: number }): Promise<Authorizer> {
  const ref = 'R'.repeat(22);
  const key = await generateSigningKey();
  const s1 = await genesis(ORG, A, a1, await generateSigningKey());
  const s2 = await successor(s1, [a1], (s) => {
    s.members.push({ id: B, email: 'b@example.com', role: 'member', devices: [] });
    s.members.push({ id: C, email: 'c@example.com', role: 'member', devices: [] });
    s.machines.push({ name: 'mini', ref, pub: key.pub, owners: [A] });
    s.machineNames.push({ name: 'mini', ref });
  });
  const head = s2.state;
  const ctx: AuthorizeContext = {
    ref: () => ref,
    org: () => ({
      head,
      get certificates() {
        seen.certificates += 1;
        return NO_CERTIFICATES;
      },
      tooOld: false,
    }),
    rights: async (member) => (member === A ? ['spawn', 'shell', 'machine-admin'] : []),
    policy: () => ({ read_only: false, ceiling: 'settings' }),
    settingsMode: () => 'default',
    records,
    checkouts: { known: () => false },
    dispatch,
    log: () => {},
    webauthn: { origin: () => null, counter: () => 0, setCounter: () => {} },
  };
  return new Authorizer(ctx);
}

describe('sheetPlacement, §P4’s table row by row', () => {
  const [TERMINAL, UNRELAYED, RUN, SPAWNED, OLD, UNKNOWN] = [1, 2, 3, 4, 5, 6].map((n) => session(0x100 + n));
  const records = recordsOf([
    { lane: 'A', session: TERMINAL, owners: [A], shares: [{ member: B, grade: 'view' }] },
    { lane: 'B', session: RUN, owners: [B] },
    { lane: 'B', session: OLD, owners: [C], access: 'private' },
  ]);

  it('places each id where the rule says, and nowhere for none', () => {
    // a terminal session's, whatever the index says of it
    expect(sheetPlacement(TERMINAL, null, records)).toEqual({ target: { lane: 'A', session: TERMINAL } });
    expect(sheetPlacement(TERMINAL, { appSessionId: 'app-x' }, records)).toEqual({ target: { lane: 'A', session: TERMINAL } });
    // a terminal session in a project the endpoint does not relay: its discovered record, no spawner, no record of sminos's
    expect(sheetPlacement(UNRELAYED, { appSessionId: 'app-unrelayed' }, records)).toEqual({ target: { lane: 'B', session: UNRELAYED, appSessionId: 'app-unrelayed' } });
    // a MAWS-run session's: the app session that runs it
    expect(sheetPlacement(RUN, { appSessionId: 'app-run' }, records)).toEqual({ target: { lane: 'B', session: RUN, appSessionId: 'app-run' } });
    // spawned from another machine, before sminos's record: with its spawner
    expect(sheetPlacement(SPAWNED, { appSessionId: 'app-spawned', launchedBy: { member: C } }, records)).toEqual({ target: { lane: 'B', session: SPAWNED, appSessionId: 'app-spawned' }, launchedBy: { member: C } });
    // the id an app session named before a /clear: nowhere while no record names it; on itself once the index holds it
    expect(sheetPlacement(OLD, null, records)).toBeNull();
    expect(sheetPlacement(OLD, { appSessionId: 'app-fresh' }, records)).toEqual({ target: { lane: 'B', session: OLD, appSessionId: 'app-fresh' } });
    // not an engine session id, or one nothing knows
    for (const id of ['', 'app-run', 'not-a-session', TERMINAL.toUpperCase()]) expect(sheetPlacement(id, { appSessionId: 'app-run' }, records), id).toBeNull();
    expect(sheetPlacement(UNKNOWN, null, records)).toBeNull();
  });
});

describe('the `sheet` rule at a decision', () => {
  const S = session(0x201);
  const table = new Map<string, SheetIndexed>([[S, { appSessionId: 'app-s' }]]);
  const placing = (state: { ready: boolean; asked: string[]; unread?: boolean }, records = recordsOf([])) => ({ dispatch: spineOf(table, state), log: () => {}, records });

  it('reads the input’s session, refuses one that names none or another, and an act sealed with a context', async () => {
    const state = { ready: true, asked: [] as string[] };
    expect(await resolveTarget('sheet', {}, undefined, placing(state))).toEqual({ kind: 'refused', reason: 'no-target' });
    expect(await resolveTarget('sheet', { session: 'app-s' }, undefined, placing(state))).toEqual({ kind: 'refused', reason: 'no-target' });
    expect(await resolveTarget('sheet', { session: S }, { session: session(0x202) } as never, placing(state))).toEqual({ kind: 'refused', reason: 'malformed' });
    expect(await resolveTarget('sheet', { session: S }, { context: { lane: 'A', session: S, launch: 'L1' } } as never, placing(state))).toEqual({ kind: 'refused', reason: 'malformed' });
    expect(await resolveTarget('sheet', { session: S }, { requestDigest: 'x' } as never, placing(state))).toEqual({ kind: 'refused', reason: 'malformed' });
    expect(state.asked).toEqual([]); // nothing asked of a request refused by its own shape
    expect(await resolveTarget('sheet', { session: S }, { session: S } as never, placing(state))).toEqual({ kind: 'session', target: { lane: 'B', session: S, appSessionId: 'app-s' } });
  });

  it('asks the index for every id it places, and answers `unknown` for one no record names and `unavailable` while it cannot answer', async () => {
    const state: { ready: boolean; asked: string[]; unread?: boolean } = { ready: true, asked: [] };
    expect(await resolveTarget('sheet', { session: session(0x2ff) }, undefined, placing(state))).toEqual({ kind: 'unknown' });
    const terminal = recordsOf([{ lane: 'A', session: session(0x203), owners: [A] }]);
    expect(await resolveTarget('sheet', { session: session(0x203) }, undefined, placing(state, terminal))).toEqual({ kind: 'session', target: { lane: 'A', session: session(0x203) } });
    expect(state.asked).toEqual(['machine sheet.session', 'machine sheet.session']);
    // C6.3 (V1): the spine's mark, in the one request, tells a named session's own binding unread from the machine's condition
    state.unread = true;
    expect(await resolveTarget('sheet', { session: session(0x203) }, undefined, placing(state, terminal))).toEqual({ kind: 'refused', reason: 'unavailable', named: true });
    expect(await resolveTarget('sheet', { session: S }, undefined, placing(state))).toEqual({ kind: 'refused', reason: 'unavailable', named: true });
    state.ready = false;
    expect(await resolveTarget('sheet', { session: session(0x203) }, undefined, placing(state, terminal))).toEqual({ kind: 'refused', reason: 'unavailable' });
    expect(await resolveTarget('sheet', { session: S }, undefined, placing(state))).toEqual({ kind: 'refused', reason: 'unavailable' });
    expect(state.asked).toHaveLength(6); // one request each, nothing asked after it
  });

  it('reads the floor’s inputs (the machine’s owners) for an id it places nowhere as for a private one, so a caller below the floor cannot time the two apart (N23)', async () => {
    const PRIVATE = session(0x206);
    const seen = { certificates: 0 };
    const auth = await authorizer(recordsOf([{ lane: 'A', session: PRIVATE, owners: [A], access: 'private' }]), spineOf(new Map(), { ready: true, asked: [] }), seen);
    const reads: number[] = [];
    for (const id of [PRIVATE, session(0x2fd)]) {
      const before = seen.certificates;
      expect(await auth.authorize({ kind: 'call', name: 'sheet.view', input: { session: id } }, { member: C, device: 'd1', clientClass: 'native-mac' }, Date.now()), id).toEqual({ ok: false, reason: 'grade' });
      reads.push(seen.certificates - before);
    }
    expect(reads[1]).toBe(reads[0]);
  });
});

describe('the standing check', () => {
  const S = session(0x301);
  const fixed = (current: () => boolean, holds: (member: string) => boolean): SessionRanks => ({ current, holds: (p) => p !== null && holds(p.target.session), ownsMachine: () => false, holdsRight: () => false });

  it('answers moved for stale ranks, unavailable for unready bindings before any session is read, then holds with the lane or lost', async () => {
    let current = true;
    let ready = true;
    let reads = 0;
    const rows = new Map<string, SheetIndexed>([[S, { appSessionId: 'app-s' }]]);
    const records = recordsOf([{ lane: 'A', session: session(0x302), owners: [B] }]);
    const step = await prepareSheetStanding(B, {
      ranks: async () => fixed(() => current, (s) => s === S || s === session(0x302)),
      dispatch: spineOf(new Map(), { ready: true, asked: [] }),
      bindings: { ready: () => ready, of: (s) => (reads++, rows.get(s) ?? null) },
      records,
    });
    expect(step(S, 'view')).toEqual({ is: 'holds', lane: 'B', appSessionId: 'app-s', keeper: S, keeperGen: 0 }); // C6.3: the app session it placed it on; C8: the keeper judged
    expect(step(session(0x302), 'view')).toEqual({ is: 'holds', lane: 'A', keeper: session(0x302), keeperGen: 0 });
    expect(step(session(0x3ff), 'view')).toEqual({ is: 'lost' });
    rows.delete(S); // read afresh at each call: nothing captured from before
    expect(step(S, 'view')).toEqual({ is: 'lost' });
    const unread = reads;
    expect(step(NO_SESSION, 'view')).toEqual({ is: 'lost' });
    expect(reads).toBe(unread); // the readiness alone: no binding read for no session
    const before = reads;
    ready = false;
    expect([step(S, 'view'), step(NO_SESSION, 'view')]).toEqual([{ is: 'unavailable' }, { is: 'unavailable' }]);
    current = false;
    expect([step(S, 'view'), step(NO_SESSION, 'view')]).toEqual([{ is: 'moved' }, { is: 'moved' }]);
    expect(reads).toBe(before); // no binding read while it could not stand
  });

  it('answers unavailable when a binding read fails after the bindings said they were ready', async () => {
    let fails = false;
    const step = await prepareSheetStanding(B, {
      ranks: async () => fixed(() => true, () => true),
      dispatch: spineOf(new Map(), { ready: true, asked: [] }),
      bindings: {
        ready: () => true,
        of: () => {
          if (fails) throw new Error('SQLITE_IOERR: disk I/O error');
          return { appSessionId: 'app-s' };
        },
      },
      records: recordsOf([]),
    });
    expect(step(S, 'view')).toEqual({ is: 'holds', lane: 'B', appSessionId: 'app-s', keeper: S, keeperGen: 0 }); // C6.3: the app session it placed it on
    fails = true;
    expect(step(S, 'view')).toEqual({ is: 'unavailable', unread: true }); // C6.3 (V1): this session's binding, not the bindings
    expect(step(NO_SESSION, 'view')).toEqual({ is: 'lost' }); // reads no binding, so meets no failure
  });

  // the question sheet's C6.3 (V2): ownership, not a rank, is the phone's floor; a ranks object without `owns` owns nothing
  it('judges the floor `own` by the ranks’ ownership, and holds nothing at it for ranks that cannot say', async () => {
    const owner = new Set([S]);
    const ranks = (withOwns: boolean): SessionRanks => ({ ...fixed(() => true, () => true), ...(withOwns ? { owns: (p) => p !== null && owner.has(p.target.session) } : {}) });
    const ctx = { dispatch: spineOf(new Map(), { ready: true, asked: [] }), bindings: { ready: () => true, of: () => ({ appSessionId: 'app-s' }) }, records: recordsOf([]) };
    const step = await prepareSheetStanding(B, { ...ctx, ranks: async () => ranks(true) });
    expect(step(S, 'own')).toEqual({ is: 'holds', lane: 'B', appSessionId: 'app-s', keeper: S, keeperGen: 0 });
    expect(step(session(0x303), 'own')).toEqual({ is: 'lost' });
    expect(step(session(0x303), 'manage')).toEqual({ is: 'holds', lane: 'B', appSessionId: 'app-s', keeper: session(0x303), keeperGen: 0 }); // a rank is not ownership
    expect((await prepareSheetStanding(B, { ...ctx, ranks: async () => ranks(false) }))(S, 'own')).toEqual({ is: 'lost' });
    expect([classFloor('web-cards', 'view'), classFloor('native-mac', 'converse'), lostAs('web-cards'), lostAs('native-mac')]).toEqual(['own', 'converse', 'class', 'grade']);
  });

  it('prepares again once for a hand-over judged `moved`, and answers unavailable for a second', async () => {
    const verdicts: Array<'moved' | 'holds'> = [];
    const stepOf = (): SheetStanding => () => (verdicts.shift() === 'moved' ? { is: 'moved' } : { is: 'holds', lane: 'A', keeper: S, keeperGen: 0 });
    const judge = (step: SheetStanding): string | null => (step(S, 'view').is === 'moved' ? null : 'sent');
    let prepared = 0;
    const prepare = async () => (prepared++, stepOf());
    const settle = async (made: string | Promise<() => string>) => (typeof made === 'string' ? made : (await made)());

    verdicts.push('holds');
    expect(await settle(judgedOnce(stepOf(), prepare, judge, () => 'unavailable', SheetUnavailable)())).toBe('sent');
    expect(prepared).toBe(0);
    verdicts.push('moved', 'holds');
    expect(await settle(judgedOnce(stepOf(), prepare, judge, () => 'unavailable', SheetUnavailable)())).toBe('sent');
    expect(prepared).toBe(1);
    verdicts.push('moved', 'moved');
    expect(await settle(judgedOnce(stepOf(), prepare, judge, () => 'unavailable', SheetUnavailable)())).toBe('unavailable');
    expect(prepared).toBe(2);
    const failing = async (): Promise<SheetStanding> => {
      throw new SheetUnavailable('gone');
    };
    verdicts.push('moved');
    expect(await settle(judgedOnce(stepOf(), failing, judge, () => 'unavailable', SheetUnavailable)())).toBe('unavailable');
    const broken = async (): Promise<SheetStanding> => {
      throw new Error('not a standing that is unavailable');
    };
    verdicts.push('moved');
    await expect(settle(judgedOnce(stepOf(), broken, judge, () => 'unavailable', SheetUnavailable)())).rejects.toThrow('not a standing that is unavailable');
  });

  // The question sheet's C8 (M4, N21): a sheet is judged on its record's keeper, and on the newer of that and an answer's
  it('judges the record’s keeper for its storage session and a former keeper, and the newer of it and an answer’s pair', async () => {
    const [X, Y, Z] = [session(0xc81), session(0xc82), session(0xc83)];
    const held = new Set([X]); // the member holds X alone
    let record: SheetRecordOf | null = { storage: X, keeper: Y, keeperGen: 1 };
    let fails = false;
    const step = await prepareSheetStanding(B, {
      ranks: async () => fixed(() => true, (s) => held.has(s)),
      dispatch: spineOf(new Map(), { ready: true, asked: [] }),
      bindings: {
        ready: () => true,
        of: () => null,
        record: (s) => {
          if (fails) throw new Error('the inventory could not be read');
          return s === X || s === Y || s === Z ? record : null;
        },
      },
      records: recordsOf([X, Y, Z].map((s) => ({ lane: 'A' as const, session: s, owners: [] }))),
    });
    // a grant on the storage session alone admits nothing once another session keeps the record, under either address
    expect([step(X, 'view'), step(Y, 'view')]).toEqual([{ is: 'lost' }, { is: 'lost' }]);
    held.add(Y);
    expect([step(X, 'view'), step(Y, 'view')]).toEqual([0, 1].map(() => ({ is: 'holds', lane: 'A', keeper: Y, keeperGen: 1 })));
    // an answer read under a later keeper than the inventory holds is judged on that keeper; one read under an earlier, on the record's
    expect(step(X, 'view', { keeper: Z, keeperGen: 2 })).toEqual({ is: 'lost' });
    held.add(Z);
    expect(step(X, 'view', { keeper: Z, keeperGen: 2 })).toEqual({ is: 'holds', lane: 'A', keeper: Z, keeperGen: 2 });
    record = { storage: X, keeper: Z, keeperGen: 2 };
    expect(step(X, 'view', { keeper: Y, keeperGen: 1 })).toEqual({ is: 'holds', lane: 'A', keeper: Z, keeperGen: 2 });
    // one generation, two keepers: neither is known to be the newer
    expect(step(X, 'view', { keeper: Y, keeperGen: 2 })).toEqual({ is: 'moved' });
    // a session with no record keeps its own, at generation 0
    expect(step(session(0xc84), 'view')).toEqual({ is: 'lost' });
    // the inventory's read failing after the bindings said they were ready is this session's own failure
    fails = true;
    expect(step(X, 'view')).toEqual({ is: 'unavailable', unread: true });
  });
});
