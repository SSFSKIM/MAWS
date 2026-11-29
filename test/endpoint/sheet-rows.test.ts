// A session's question sheet across machines (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md,
// M2): test devices on sealed channels read a session's view, its lookups and a body, list the sheets they view, and
// append lines under an act, for a terminal session and for a MAWS-run session, each held to its rank through the one
// resolver at the decision and again at every hand-over (the standing check: sheet-standing.ts). The machine is the real
// sheet service behind the stand-in door and the services' real ledger (test/endpoint/sheet-world.ts); sminos's records
// and the index's bindings are the suite's own, which it moves while a request is held to show what each hand-over reads.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SheetLine } from '@shared/sheet/model';
import type { SessionRecord } from '../../src/endpoint/sources';
import { rewriteState, seedRecord } from '../support/sheet-records';
import { sheetWorld, stopSheetWorlds, type SheetWorld } from './sheet-world';

afterEach(() => stopSheetWorlds());

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const session = (n: number) => `5eed0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const AT = '2026-11-23T10:00:00.000Z';
const README = '636f2a98b78bdd9c206c1a6c89856a968446fcdc89ceaeb78b1e52379d9c7586'; // the references fixture's README, open on q1
const PNG = '36c907715b80d7cdad0e196256966a3353b771387aefb1116d8769dacc81b675'; // and its image
const answer = (key: string, by: SheetLine['by'] = 'desk', id = 'q1'): SheetLine => ({ v: 1, key, kind: 'answer', id, revision: 1, picks: ['Yes'], by });
const outcome = (n: number, extra: Record<string, unknown> = {}) => ({
  key: `page-pend${String(n).padStart(4, '0')}`, id: `q${100 + n}`, revision: 1, by: 'page', at: AT, acceptedAt: AT, recipient: 'main', taken: false, acrossStop: false, kind: 'answer', images: [], picks: [], text: 'later',
  question: { askedAt: AT, asker: 'main', header: 'Old', multiSelect: false, options: ['Yes', 'No'], question: 'An earlier question?' },
  ...extra,
});
type Fields = Omit<SessionRecord, 'lane' | 'session'>;

/** A session's record of the fixture `fixture` (two-surfaces: q1 open), seeded as `id`. */
const seed = (w: SheetWorld, id: string, fixture = 'two-surfaces') => seedRecord(w.home, fixture, 'before', id);
/** Waits until `check` holds, within `ms`. */
async function until(check: () => boolean, what: string, ms = 10_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (check()) return;
  throw new Error(`never: ${what}`);
}

// The two kinds of session, placed alike: a terminal session by sminos's lane A record; a MAWS-run one by sminos's lane B
// record of the engine session and the index's binding of it to an app session.
const KINDS = [
  { kind: 'terminal', place: (w: SheetWorld, id: string, fields: Fields) => w.records.set({ lane: 'A', session: id, ...fields }) },
  {
    kind: 'MAWS-run',
    place: (w: SheetWorld, id: string, fields: Fields) => {
      w.index.bind(id, `app-${id.slice(-6)}`);
      w.records.set({ lane: 'B', session: id, ...fields });
    },
  },
];

describe.each(KINDS)('a $kind session’s sheet, held to the caller’s rank (A1, A9)', ({ place }) => {
  it('reads the view, a lookup and a body for `view` and refuses its put; puts for `converse`; refuses each below `view`', async () => {
    const w = await sheetWorld();
    const { A, B, C, a1, b1, c1 } = w.org;
    const S = session(0x101);
    seed(w, S, 'references');
    place(w, S, { owners: [A], shares: [{ member: B, grade: 'view' }] }); // C holds `list` (listed)

    const b = await w.open(b1, B);
    const view = await b.whole(S);
    expect(view).toMatchObject({ ok: true, whole: { session: S, exists: true, items: [{ part: 'open', question: { id: 'q1' } }, { part: 'open', question: { id: 'q2' } }] } });
    expect(await b.lookup(S, ['desk-00000001'], ['q1'])).toEqual({ ok: true, output: { seq: expect.any(Number), sent: [], closed: {}, tooLarge: { keys: [], ids: [] } } });
    expect(await b.body(S, { ref: README })).toMatchObject({ ok: true, output: { kind: 'text', text: expect.any(String) } });
    expect((await b.put(S, [answer('desk-00000001')])).ack).toEqual({ state: 'refused', reason: 'grade' });
    expect(await b.call('sheet.put', { session: S, lines: [answer('desk-00000002')] })).toEqual({ ok: false, code: 'act-required' });

    // the owner holds `converse`: the line arrives, stamped by the device's class over the line's own word (A9)
    const a = await w.open(a1, A);
    const put = await a.put(S, [answer('desk-00000003')]);
    expect(put.ack).toEqual({ state: 'accepted' });
    expect(put.outcome).toMatchObject({ state: 'done', result: { ok: true, results: [{ key: 'desk-00000003', state: 'queued' }] } });
    expect(w.inbox(S).map((line) => [line.key, line.by])).toEqual([['desk-00000003', 'maws']]);
    expect(await w.ledger(put.action.opId, put.action.opCreated)).toMatchObject({ state: 'done', target: `sheet:${S}`, name: 'sheet.put' });

    // `list`, then nothing: refused each, and nothing of the sheet read for them
    const c = await w.open(c1, C);
    for (const access of ['listed', 'private'] as const) {
      place(w, S, { owners: [A], shares: [{ member: B, grade: 'view' }], access });
      expect(await c.view(S), access).toEqual({ ok: false, code: 'grade' });
      expect(await c.lookup(S, ['desk-00000003']), access).toEqual({ ok: false, code: 'grade' });
      expect(await c.body(S, { ref: README }), access).toEqual({ ok: false, code: 'grade' });
      expect((await c.put(S, [answer(`desk-0000c${access}`)])).ack, access).toEqual({ state: 'refused', reason: 'grade' });
    }
    expect(w.inbox(S)).toHaveLength(1);
    expect(w.asked.filter((asked) => asked.startsWith('engine-host'))).toEqual([]); // no sheet request reads the engine host
  });

  it('sends no body to a caller whose share was removed while it was on its way (A5, by a share)', async () => {
    const w = await sheetWorld();
    const { A, B, b1 } = w.org;
    const S = session(0x102);
    seed(w, S, 'references');
    place(w, S, { owners: [A], shares: [{ member: B, grade: 'view' }] });
    const b = await w.open(b1, B);
    expect(await b.body(S, { ref: README })).toMatchObject({ ok: true, output: { kind: 'text' } });
    const held = w.hold('sheet.body');
    const asked = b.body(S, { ref: README });
    await held.reached;
    place(w, S, { owners: [A], access: 'private' });
    held.release();
    expect(await asked).toEqual({ ok: false, code: 'grade' });
  });

  it('tells a put’s outcome to a sender who views the session as it is sent, and nothing of the sheet to one who does not (A8, N22)', async () => {
    const w = await sheetWorld();
    const { A, B, b1 } = w.org;
    const S = session(0x103);
    seed(w, S);
    const share = (grade: 'converse' | 'view' | null) => place(w, S, { owners: [A], ...(grade === null ? { access: 'private' as const } : { shares: [{ member: B, grade }] }) });
    share('converse');
    const b = await w.open(b1, B);
    const inFlight = async (key: string, meanwhile: () => void) => {
      w.door.hold();
      const ops = w.asked.filter((asked) => asked === 'machine machine.op').length;
      const { ack, done } = await b.act(b.putAction(S, [answer(key)]));
      expect(ack, key).toEqual({ state: 'accepted' });
      await until(() => w.asked.filter((asked) => asked === 'machine machine.op').length > ops, 'the op handed on');
      meanwhile();
      w.door.release();
      return done;
    };
    // moved down to `view` while the door ran: still told what the door said
    expect(await inFlight('desk-0000000a', () => share('view'))).toMatchObject({ state: 'done', result: { ok: true, results: [{ key: 'desk-0000000a', state: 'queued' }] } });
    // moved below `view`: told the outcome is unknown, for the grade, and the door is not run again
    share('converse');
    expect(await inFlight('desk-0000000b', () => share(null))).toEqual({ state: 'unknown', reason: 'grade' });
    // the bindings not readable as the door answers
    share('converse');
    expect(await inFlight('desk-0000000c', () => void (w.index.ready = false))).toEqual({ state: 'unknown', reason: 'unavailable' });
    w.index.ready = true;
    await sleep(200);
    expect(w.inbox(S).map((line) => line.key)).toEqual(['desk-0000000a', 'desk-0000000b', 'desk-0000000c']);
  });

  it('answers a put’s query to its sender while they view the session, and refuses it after (A8)', async () => {
    const w = await sheetWorld();
    const { A, B, C, b1, c1 } = w.org;
    const S = session(0x104);
    seed(w, S);
    place(w, S, { owners: [A], shares: [{ member: B, grade: 'converse' }] });
    const b = await w.open(b1, B);
    const put = await b.put(S, [answer('desk-00000010')]);
    expect(await b.query(put.action)).toEqual({ state: 'done', outcome: put.outcome });
    const c = await w.open(c1, C);
    expect(await c.query(put.action)).toEqual({ state: 'refused', reason: 'grade' });
    w.index.ready = false;
    expect(await b.query(put.action)).toEqual({ state: 'unavailable' });
    w.index.ready = true;
    // the query's second `sheet.session` (its standing check's, after the decision) held, the share removed meanwhile
    const held = w.hold('sheet.session', 2);
    const asked = b.query(put.action);
    await held.reached;
    place(w, S, { owners: [A], access: 'private' });
    held.release();
    expect(await asked).toEqual({ state: 'refused', reason: 'grade' });
    expect(await b.query(put.action)).toEqual({ state: 'refused', reason: 'grade' });
  });
});

describe('the resolver over the channel (A4, §P4’s table)', () => {
  it('ranks an id an app session named before a /clear on its own record alone, never through that app session', async () => {
    const w = await sheetWorld();
    const { A, C, a1, c1 } = w.org;
    const [OLD, NOW] = [session(0x201), session(0x202)];
    seed(w, OLD);
    seed(w, NOW);
    w.records.set({ lane: 'B', session: OLD, owners: [A], access: 'private' });
    w.records.set({ lane: 'B', session: NOW, owners: [C], access: 'private' });
    w.index.bind(NOW, 'app-cleared'); // the app session moved on to NOW; no record names OLD
    const [a, c] = [await w.open(a1, A), await w.open(c1, C)];
    expect(await a.view(OLD)).toEqual({ ok: false, code: 'grade' });
    expect(await c.view(OLD)).toEqual({ ok: false, code: 'grade' });
    expect((await c.whole(NOW)).ok).toBe(true);
    w.index.bind(OLD, 'app-discovered'); // the index discovered the old transcript as a record of its own
    expect((await a.whole(OLD)).ok).toBe(true);
    expect(await c.view(OLD)).toEqual({ ok: false, code: 'grade' });
  });

  it('admits the spawner before hand-off and not after; by the record once one is', async () => {
    const w = await sheetWorld();
    const { A, C, a1, c1 } = w.org;
    const SP = session(0x203);
    seed(w, SP);
    w.index.bind(SP, 'app-spawned', C); // spawned from another machine by C, before sminos's record arrives
    const [a, c] = [await w.open(a1, A), await w.open(c1, C)];
    expect((await c.whole(SP)).ok).toBe(true);
    expect((await c.put(SP, [answer('desk-00000020')])).outcome).toMatchObject({ state: 'done', result: { ok: true } });
    expect(await a.view(SP)).toEqual({ ok: false, code: 'grade' }); // the bridge is the spawner's alone, the machine's owner's not
    w.records.handed.add('app-spawned');
    expect(await c.view(SP)).toEqual({ ok: false, code: 'grade' });
    expect((await c.put(SP, [answer('desk-00000021')])).ack).toEqual({ state: 'refused', reason: 'grade' });
    w.records.set({ lane: 'B', session: SP, owners: [C] });
    expect((await c.whole(SP)).ok).toBe(true);
    expect(w.inbox(SP).map((line) => line.key)).toEqual(['desk-00000020']);
  });

  it('places nobody on a terminal session the endpoint holds no record of, nor on an id nothing knows; and says unavailable alike while the index cannot answer', async () => {
    const w = await sheetWorld();
    const { A, C, a1, c1 } = w.org;
    const [UNRELAYED, KNOWN, NOBODY] = [session(0x204), session(0x205), session(0x2ff)];
    seed(w, UNRELAYED);
    seed(w, KNOWN);
    w.index.bind(UNRELAYED, 'app-unrelayed'); // discovered by the index, no spawner, no record of sminos's
    w.records.set({ lane: 'A', session: KNOWN, owners: [A] });
    const [a, c] = [await w.open(a1, A), await w.open(c1, C)];
    expect(await a.view(UNRELAYED)).toEqual({ ok: false, code: 'grade' });
    expect(await a.view(NOBODY)).toEqual({ ok: false, code: 'grade' });
    expect((await a.whole(KNOWN)).ok).toBe(true);
    w.index.ready = false;
    for (const id of [KNOWN, UNRELAYED, NOBODY]) {
      expect(await a.view(id), `the owner, ${id}`).toEqual({ ok: false, code: 'unavailable' });
      expect(await c.view(id), `nobody, ${id}`).toEqual({ ok: false, code: 'unavailable' });
    }
    expect(await a.list()).toEqual({ ok: false, code: 'unavailable' });
  });

  it('answers a caller holding nothing `grade` for an id that exists and one that does not, asking the index once each and reading no binding (N4)', async () => {
    const w = await sheetWorld();
    const { A, C, c1 } = w.org;
    const [HIDDEN, NOBODY] = [session(0x206), session(0x2fe)];
    seed(w, HIDDEN);
    w.records.set({ lane: 'A', session: HIDDEN, owners: [A], access: 'private' });
    const c = await w.open(c1, C);
    const reads = w.index.endpointReads;
    for (const id of [HIDDEN, NOBODY]) {
      const from = w.asked.length;
      expect(await c.view(id), id).toEqual({ ok: false, code: 'grade' });
      expect(w.asked.slice(from), id).toEqual(['machine sheet.session']);
    }
    expect(w.index.endpointReads).toBe(reads);
  });
});

describe('a hand-over judged as it is made (A5)', () => {
  it('sends no body to the spawner once the binding moved while it was on its way, its shares unchanged and no event said', async () => {
    const w = await sheetWorld();
    const { C, c1 } = w.org;
    const SP = session(0x301);
    seed(w, SP, 'references');
    w.index.bind(SP, 'app-spawned', C);
    const c = await w.open(c1, C);
    expect(await c.body(SP, { ref: README })).toMatchObject({ ok: true, output: { kind: 'text' } });
    // the machine's answer held: the app session rebound, so no record names SP
    const held = w.hold('sheet.body');
    const asked = c.body(SP, { ref: README });
    await held.reached;
    w.index.rows.delete(SP);
    held.release();
    expect(await asked).toEqual({ ok: false, code: 'grade' });
    // the check's own `sheet.session` held (the decision's is the first), which answered the old binding
    w.index.bind(SP, 'app-spawned', C);
    const check = w.hold('sheet.session', 2);
    const again = c.body(SP, { ref: README });
    await check.reached;
    w.index.rows.delete(SP);
    check.release();
    expect(await again).toEqual({ ok: false, code: 'grade' });
  });

  it('sends no body once a terminal session’s record of another member arrives for an id placed as MAWS-run', async () => {
    const w = await sheetWorld();
    const { A, C, a1 } = w.org;
    const R = session(0x302);
    seed(w, R, 'references');
    w.index.bind(R, 'app-run');
    w.records.set({ lane: 'B', session: R, owners: [A] });
    const a = await w.open(a1, A);
    const held = w.hold('sheet.body');
    const asked = a.body(R, { ref: README });
    await held.reached;
    w.records.set({ lane: 'A', session: R, owners: [C], access: 'private' });
    held.release();
    expect(await asked).toEqual({ ok: false, code: 'grade' });
  });

  it('refuses a put whose binding or kind moved during its admission, the door never run', async () => {
    const w = await sheetWorld();
    const { A, C, a1, c1 } = w.org;
    const [SP, R] = [session(0x303), session(0x304)];
    seed(w, SP);
    seed(w, R);
    w.index.bind(SP, 'app-spawned', C);
    w.index.bind(R, 'app-run');
    w.records.set({ lane: 'B', session: R, owners: [A] });
    const [a, c] = [await w.open(a1, A), await w.open(c1, C)];
    // the decision's `sheet.session` answered the app session; the admission's held while the binding goes
    const admission = w.hold('sheet.session', 2);
    const spawned = c.act(c.putAction(SP, [answer('desk-00000030')]));
    await admission.reached;
    w.index.rows.delete(SP);
    admission.release();
    expect((await spawned).ack).toEqual({ state: 'refused', reason: 'grade' });
    // a terminal session's record of another member arrives during the admission
    const kind = w.hold('sheet.session', 2);
    const run = a.act(a.putAction(R, [answer('desk-00000031')]));
    await kind.reached;
    w.records.set({ lane: 'A', session: R, owners: [C], access: 'private' });
    kind.release();
    expect((await run).ack).toEqual({ state: 'refused', reason: 'grade' });
    await sleep(200);
    expect(w.inbox(SP)).toEqual([]);
    expect(w.inbox(R)).toEqual([]);
    expect(w.asked).not.toContain('machine machine.op');
  });

  it('refuses a put sealed with a context, naming another session than its args, or carrying a request digest', async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const S = session(0x305);
    seed(w, S);
    w.records.set({ lane: 'A', session: S, owners: [A] });
    const a = await w.open(a1, A);
    // an action's `session` comes with its `context` or the wire refuses it (isAction): both are the rule's `malformed`
    const other = session(0x306);
    expect((await a.act(a.putAction(S, [answer('desk-00000040')], { session: S, context: { lane: 'A', session: S, launch: 'L1' } }))).ack).toEqual({ state: 'refused', reason: 'malformed' });
    expect((await a.act(a.putAction(S, [answer('desk-00000041')], { session: other, context: { lane: 'A', session: other, launch: 'L1' } }))).ack).toEqual({ state: 'refused', reason: 'malformed' });
    const requestDigest = { session: S, request: 'r1', tool: 'AskUserQuestion', input_sha256: '0'.repeat(64) };
    expect((await a.act(a.putAction(S, [answer('desk-00000042')], { requestDigest }))).ack).toEqual({ state: 'refused', reason: 'malformed' });
    expect(w.asked).not.toContain('machine machine.op');
    expect((await a.act(a.putAction(S, [answer('desk-00000043')]))).ack).toEqual({ state: 'accepted' });
  });
});

describe('a hand-over whose reads fail', () => {
  it('answers unavailable when the index’s binding read fails after it said it was ready: a read, the list, an admission and a put’s completion', async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const S = session(0x381);
    seed(w, S);
    w.records.set({ lane: 'A', session: S, owners: [A] });
    const a = await w.open(a1, A);
    w.index.endpointFails = true;
    expect(await a.view(S)).toEqual({ ok: false, code: 'unavailable' });
    // the list fails closed: the row whose binding cannot be read is withheld, as one not viewed
    expect(await a.list()).toEqual({ ok: true, output: { sessions: [], door: { known: false } } });
    expect((await a.act(a.putAction(S, [answer('desk-00000060')]))).ack).toEqual({ state: 'refused', reason: 'unavailable' });
    w.index.endpointFails = false;
    w.door.hold();
    const ops = w.asked.filter((asked) => asked === 'machine machine.op').length;
    const { ack, done } = await a.act(a.putAction(S, [answer('desk-00000061')]));
    expect(ack).toEqual({ state: 'accepted' });
    await until(() => w.asked.filter((asked) => asked === 'machine machine.op').length > ops, 'the op handed on');
    w.index.endpointFails = true; // the door answers into a read that fails
    w.door.release();
    expect(await done).toEqual({ state: 'unknown', reason: 'unavailable' });
    w.index.endpointFails = false;
    expect(w.inbox(S).map((line) => line.key)).toEqual(['desk-00000061']);
    expect(await a.view(S)).toMatchObject({ ok: true });
  });

  it('answers a caller who views nothing alike from an empty machine and from one with a sheet they cannot view, a binding read failing (N23)', async () => {
    const reply = async (seeded: boolean) => {
      const w = await sheetWorld();
      const { A, C, a1, c1 } = w.org;
      const S = session(0x383);
      if (seeded) {
        seed(w, S);
        w.records.set({ lane: 'A', session: S, owners: [A], access: 'private' });
        // the machine lists the sheet before the caller asks: its owner sees it on the list
        const a = await w.open(a1, A);
        for (const end = Date.now() + 10_000; ; await sleep(20)) {
          const listed = await a.list();
          if (listed.ok && (listed.output as { sessions: { session: string }[] }).sessions.some((s) => s.session === S)) break;
          if (Date.now() > end) throw new Error('the machine never listed the sheet');
        }
      }
      const c = await w.open(c1, C);
      w.index.endpointFails = true;
      const from = w.asked.length;
      const answer = await c.list();
      return { answer, asked: w.asked.slice(from) };
    };
    const empty = await reply(false);
    expect(empty).toEqual({ answer: { ok: true, output: { sessions: [], door: { known: false } } }, asked: ['machine sheet.list', 'machine sheet.session'] });
    expect(await reply(true)).toEqual(empty);
  });

  it('tells a read the machine never answered only to a caller who still views the session, and a list that failed in an index outage unavailable (N23)', async () => {
    const w = await sheetWorld();
    const { A, B, b1 } = w.org;
    const S = session(0x382);
    seed(w, S);
    w.records.set({ lane: 'A', session: S, owners: [A], shares: [{ member: B, grade: 'view' }] });
    const b = await w.open(b1, B);
    w.rejects.add('sheet.view');
    expect(await b.view(S)).toEqual({ ok: false, code: 'unavailable' });
    // the share removed while the read was on its way, and the read then rejected: what a caller below `view` is told
    w.rejects.add('sheet.view');
    const held = w.hold('sheet.view');
    const asked = b.view(S);
    await held.reached;
    w.records.set({ lane: 'A', session: S, owners: [A], access: 'private' });
    held.release();
    expect(await asked).toEqual({ ok: false, code: 'grade' });
    // the list: its machine's failure is told after the bindings' readiness, as its answer would be
    w.rejects.add('sheet.list');
    w.index.ready = false;
    expect(await b.list()).toEqual({ ok: false, code: 'unavailable' });
    w.index.ready = true;
    w.rejects.add('sheet.list');
    expect(await b.list()).toEqual({ ok: false, code: 'unavailable' });
    expect(await b.list()).toEqual({ ok: true, output: { sessions: [], door: { known: false } } });
  });
});

describe('a put sent again (A7)', () => {
  it('answers a reseal under its operation id from the ledger, refuses the same bytes twice, and runs the same lines under a new operation id again', async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const S = session(0x401);
    seed(w, S);
    w.records.set({ lane: 'A', session: S, owners: [A] });
    const a = await w.open(a1, A);
    const lines = [answer('desk-00000050')];
    const first = await a.put(S, lines);
    expect(first.outcome).toMatchObject({ state: 'done', result: { ok: true } });
    // what a device sends after a lost acknowledgement: the operation sealed again, a new nonce, the same args
    const resealed = await a.act(a.device.reseal(first.action));
    expect(resealed.ack).toEqual({ state: 'accepted' });
    expect(await resealed.done).toEqual(first.outcome);
    expect(w.inbox(S).map((line) => line.key)).toEqual(['desk-00000050']);
    // the same sealed bytes twice: refused by freshness before anything is read
    const once = a.putAction(S, [answer('desk-00000051')]);
    expect((await a.act(once)).ack).toEqual({ state: 'accepted' });
    expect((await a.act(once)).ack).toEqual({ state: 'refused', reason: 'replayed' });
    // the same operation id with other lines: the ledger's conflict
    const other = await a.act(a.putAction(S, [answer('desk-00000052')], { opId: first.action.opId, opCreated: first.action.opCreated }));
    expect(other.ack).toEqual({ state: 'accepted' });
    expect(await other.done).toEqual({ state: 'refused', reason: 'op-conflict' });
    // the same lines under a new operation id reach the door again, with the same keys (the step applies them once: M4)
    expect((await a.put(S, lines)).outcome).toMatchObject({ state: 'done', result: { ok: true } });
    await sleep(200);
    expect(w.inbox(S).map((line) => [line.key, line.kind])).toEqual([['desk-00000050', 'answer'], ['desk-00000051', 'answer'], ['desk-00000050', 'answer']]);
  });

  it('waits out a door held for 12 seconds and still answers done', { timeout: 45_000 }, async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const S = session(0x402);
    seed(w, S);
    w.records.set({ lane: 'A', session: S, owners: [A] });
    const a = await w.open(a1, A);
    w.door.hold();
    const { ack, done } = await a.act(a.putAction(S, [answer('desk-00000060')]));
    expect(ack).toEqual({ state: 'accepted' });
    await sleep(12_000);
    w.door.release();
    expect(await done).toMatchObject({ state: 'done', result: { ok: true, results: [{ key: 'desk-00000060', state: 'queued' }] } });
  });
});

describe('the phone’s class (A15, for the names)', () => {
  it('is refused each of the five names as the kind its row is, and a query of a sheet act; the model and an upload are offered to nobody', async () => {
    const w = await sheetWorld();
    const { A, B, b1, bw } = w.org;
    const S = session(0x501);
    seed(w, S, 'references');
    w.records.set({ lane: 'A', session: S, owners: [B], shares: [{ member: A, grade: 'view' }] });
    const phone = await w.open(bw, B);
    expect(await phone.view(S)).toEqual({ ok: false, code: 'class' });
    expect(await phone.lookup(S, ['desk-00000070'])).toEqual({ ok: false, code: 'class' });
    expect(await phone.body(S, { ref: README })).toEqual({ ok: false, code: 'class' });
    expect(await phone.list()).toEqual({ ok: false, code: 'class' });
    expect((await phone.act(phone.putAction(S, [answer('desk-00000071')]))).ack).toEqual({ state: 'refused', reason: 'class' });
    expect(await phone.call('sheet.read', { session: S })).toEqual({ ok: false, code: 'not-offered' });
    expect(await phone.call('sheet.upload', { session: S, mediaType: 'image/png', data: 'iVBORw0KGgo=' })).toEqual({ ok: false, code: 'not-offered' });
    const mac = await w.open(b1, B);
    const put = await mac.put(S, [answer('desk-00000072')]);
    expect(put.outcome).toMatchObject({ state: 'done' });
    expect(await phone.query(put.action)).toEqual({ state: 'refused', reason: 'class' });
    expect(await mac.call('sheet.read', { session: S })).toEqual({ ok: false, code: 'not-offered' });
    expect(w.inbox(S).map((line) => line.key)).toEqual(['desk-00000072']);
  });
});

describe('sheet.list (A2, N18, N23)', () => {
  it('lists the sheets a member views that have something on them, says the neutral door, and judges each at the hand-over', async () => {
    const w = await sheetWorld();
    const { A, B, a1, b1 } = w.org;
    const [T1, R1, T2, R2, DRAINED] = [session(0x601), session(0x602), session(0x603), session(0x604), session(0x605)];
    for (const id of [T1, R1, T2, R2, DRAINED]) seed(w, id);
    rewriteState(w.home, DRAINED, (state) => ({ ...state, questions: [] }));
    const viewed = { owners: [A], shares: [{ member: B, grade: 'view' as const }] };
    w.records.set({ lane: 'A', session: T1, ...viewed });
    w.records.set({ lane: 'B', session: R1, ...viewed });
    w.index.bind(R1, 'app-r1');
    w.records.set({ lane: 'A', session: T2, owners: [A], access: 'private' });
    w.records.set({ lane: 'B', session: R2, owners: [A], access: 'private' });
    w.index.bind(R2, 'app-r2');
    w.records.set({ lane: 'A', session: DRAINED, ...viewed });
    const [a, b] = [await w.open(a1, A), await w.open(b1, B)];
    await a.whole(T1); // a read of an answerable sheet locates the door, the machine's state
    await until(() => w.service.door().known, 'the door located');
    const listed = (answer: Awaited<ReturnType<typeof b.list>>) => {
      if (!answer.ok) return answer;
      const output = answer.output as { sessions: { session: string }[]; door: unknown };
      return { sessions: output.sessions.map((s) => s.session).sort(), door: output.door };
    };
    expect(listed(await b.list())).toEqual({ sessions: [T1, R1].sort(), door: { known: false } });
    expect(listed(await a.list())).toEqual({ sessions: [T1, R1, T2, R2].sort(), door: { known: false } });
    // a binding that moves between the machine's list and the hand-over takes its sheet out, the others judged in that step
    const held = w.hold('sheet.session');
    const asked = b.list();
    await held.reached;
    w.index.rows.delete(R1);
    held.release();
    expect(listed(await asked)).toEqual({ sessions: [T1], door: { known: false } });
  });

  it('says nothing below the floor: no sheet and a sheet the caller cannot view read alike, outage or not', async () => {
    const w = await sheetWorld();
    const { A, C, c1 } = w.org;
    const c = await w.open(c1, C);
    const read = async () => {
      const from = w.asked.length;
      return { answer: await c.list(), asked: w.asked.slice(from) };
    };
    w.index.ready = false;
    const outageNone = await read();
    w.index.ready = true;
    const none = await read();
    const HIDDEN = session(0x606);
    seed(w, HIDDEN);
    w.records.set({ lane: 'A', session: HIDDEN, owners: [A], access: 'private' });
    w.index.ready = false;
    const outageOne = await read();
    w.index.ready = true;
    const one = await read();
    expect(outageNone).toEqual({ answer: { ok: false, code: 'unavailable' }, asked: ['machine sheet.list', 'machine sheet.session'] });
    expect(outageOne).toEqual(outageNone);
    expect(none).toEqual({ answer: { ok: true, output: { sessions: [], door: { known: false } } }, asked: ['machine sheet.list', 'machine sheet.session'] });
    expect(one).toEqual(none);
  });
});

describe('the view (A10, A12, N23)', () => {
  it('answers a sheet with nothing answerable alike, whatever another member’s read did to the door', async () => {
    const w = await sheetWorld();
    const { A, B, a1, b1 } = w.org;
    const [PENDING, PRIVATE] = [session(0x701), session(0x702)];
    seed(w, PENDING);
    rewriteState(w.home, PENDING, (state) => ({ ...state, questions: [], pending: [outcome(1)] }));
    seed(w, PRIVATE);
    w.records.set({ lane: 'A', session: PENDING, owners: [A], shares: [{ member: B, grade: 'view' }] });
    w.records.set({ lane: 'A', session: PRIVATE, owners: [A], access: 'private' });
    const b = await w.open(b1, B);
    const before = await b.whole(PENDING);
    expect(before).toMatchObject({ ok: true, whole: { items: [{ part: 'pending', outcome: { id: 'q101' } }], door: { known: false } } });
    expect(w.service.door().known).toBe(false);
    await (await w.open(a1, A)).whole(PRIVATE);
    await until(() => w.service.door().known, 'the door located by another member’s read');
    expect(await b.whole(PENDING)).toEqual(before);
  });

  it('answers a body over the channel’s bound as too large, and a smaller one whole (A12)', async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const S = session(0x703);
    seed(w, S, 'references');
    w.records.set({ lane: 'A', session: S, owners: [A] });
    const a = await w.open(a1, A);
    const png = (bytes: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(bytes - 8, 7)]);
    const image = join(w.home, 'sheet', S, 'refs', PNG);
    writeFileSync(image, png(3.5 * 1024 * 1024));
    expect(await a.body(S, { ref: PNG })).toEqual({ ok: true, output: { kind: 'too-large' } });
    writeFileSync(image, png(100 * 1024));
    expect(await a.body(S, { ref: PNG })).toEqual({ ok: true, output: { kind: 'image', mediaType: 'image/png', data: png(100 * 1024).toString('base64') } });
  });

  it('reads a record past the bound whole, page by page, and answers its small question (A10)', { timeout: 60_000 }, async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const [CLOSED, PENDING, IMPORTED, WIDE] = [session(0x704), session(0x705), session(0x706), session(0x707)];
    for (const id of [CLOSED, PENDING, IMPORTED, WIDE]) {
      seed(w, id);
      w.records.set({ lane: 'A', session: id, owners: [A] });
    }
    const closed = Object.fromEntries(Array.from({ length: 300 }, (_, n) => [`q${1000 + n}`, { how: 'answered', at: AT, revision: 1, asker: 'main', header: 'Old', receipt: 'r'.repeat(15_000), places: [1] }]));
    rewriteState(w.home, CLOSED, (state) => ({ ...state, closed }));
    rewriteState(w.home, PENDING, (state) => ({ ...state, pending: Array.from({ length: 40 }, (_, n) => outcome(n, { text: 't'.repeat(20_000) })) }));
    rewriteState(w.home, IMPORTED, (state) => {
      const q1 = state.questions.find((q) => q.id === 'q1')!;
      return { ...state, nextId: 3, questions: [{ ...q1, id: 'q2', question: 'i'.repeat(600 * 1024), callId: 'toolu_01Imported', importedFrom: { callId: 'toolu_01Imported', index: 0 } }, q1] };
    });
    // M1's pending outcome whose question has 4,000 options: a stub in its place, the cards after it whole
    const options = Array.from({ length: 4000 }, (_, n) => `option ${n} ${'o'.repeat(190)}`);
    const wide = outcome(1, { question: { askedAt: AT, asker: { agentId: 'agent-1', name: 'Reviewer' }, header: 'Wide', multiSelect: true, options, question: 'Pick?' }, picks: [options[0]!] });
    rewriteState(w.home, WIDE, (state) => ({ ...state, pending: [wide, outcome(2)] }));
    const a = await w.open(a1, A);
    const parts = (items: { part: string; of?: string; id?: string; question?: { id: string }; outcome?: { id: string } }[]) =>
      items.map((item) => (item.part === 'stub' ? `stub:${item.of}:${item.id}` : item.part === 'open' ? `open:${item.question!.id}` : item.part === 'pending' ? `pending:${item.outcome!.id}` : item.part));
    const read = async (id: string) => {
      const view = await a.whole(id);
      if (!view.ok) throw new Error(`${id}: ${view.code}`);
      return { parts: parts(view.whole.items as never), reads: view.reads };
    };
    expect(await read(CLOSED)).toEqual({ parts: ['open:q1'], reads: 1 });
    const pending = await read(PENDING);
    expect(pending.parts).toEqual([...Array.from({ length: 40 }, (_, n) => `pending:q${100 + n}`), 'open:q1']);
    expect(pending.reads).toBeGreaterThan(1);
    expect((await read(IMPORTED)).parts).toEqual(['stub:open:q2', 'open:q1']);
    const wideView = await a.whole(WIDE);
    if (!wideView.ok) throw new Error(`${WIDE}: ${wideView.code}`);
    expect(parts(wideView.whole.items as never)).toEqual(['stub:pending:q101', 'pending:q102', 'open:q1']);
    expect(Buffer.byteLength(JSON.stringify(wideView.whole.items[0]))).toBeLessThan(4096);
    expect(wideView.whole.items[0]).toMatchObject({ part: 'stub', of: 'pending', id: 'q101', header: 'Wide', multiSelect: true });
    expect(wideView.whole.items[1]).toMatchObject({ part: 'pending', outcome: { id: 'q102', key: 'page-pend0002' } });
    expect(wideView.whole.items[2]).toMatchObject({ part: 'open', question: { id: 'q1' } });
    for (const [n, id] of [CLOSED, PENDING, IMPORTED, WIDE].entries()) {
      expect((await a.put(id, [answer(`desk-a10-0000${n}`)])).outcome, id).toMatchObject({ state: 'done', result: { ok: true, results: [{ key: `desk-a10-0000${n}`, state: 'queued' }] } });
    }
  });
});

describe('what a caller below the floor can tell, at each hand-over (the branch review)', () => {
  it('refuses the phone’s query of its member’s sheet put `class` whatever the session’s binding is now, asking the index nothing for it (§P5)', async () => {
    const w = await sheetWorld();
    const { B, b1, bw } = w.org;
    const S = session(0x601);
    seed(w, S);
    w.index.bind(S, 'app-601');
    w.records.set({ lane: 'B', session: S, owners: [B] });
    const [mac, phone] = [await w.open(b1, B), await w.open(bw, B)];
    const put = await mac.put(S, [answer('desk-00000080')]);
    expect(put.outcome).toMatchObject({ state: 'done' });
    const moves: Array<[string, () => void]> = [
      ['bound', () => {}],
      ['the index unable to answer', () => void (w.index.ready = false)],
      ['bound to nothing', () => ((w.index.ready = true), void w.index.rows.delete(S))],
    ];
    for (const [what, move] of moves) {
      move();
      const from = w.asked.length;
      expect(await phone.query(put.action), what).toEqual({ state: 'refused', reason: 'class' });
      expect(w.asked.slice(from), what).toEqual(['machine machine.opQuery']);
    }
    expect(await mac.query(put.action)).toEqual({ state: 'refused', reason: 'grade' }); // the Mac's: no record names it now
  });

  it('refuses a put past the floor (`read-only`) as `grade` once the binding its decision read moved, its shares unchanged, as for no binding', async () => {
    const w = await sheetWorld();
    const { C, c1 } = w.org;
    const [SP, NONE] = [session(0x602), session(0x6fe)];
    seed(w, SP);
    w.index.bind(SP, 'app-spawned', C);
    expect((await w.endpoint.cli('policy', ['--read-only', 'on'])).code).toBe(0);
    const c = await w.open(c1, C);
    expect((await c.put(SP, [answer('desk-00000081')])).ack).toEqual({ state: 'refused', reason: 'read-only' });
    expect((await c.put(NONE, [answer('desk-00000082')])).ack).toEqual({ state: 'refused', reason: 'grade' });
    // the decision's `sheet.session` answered the binding; the app session rebinds before the refusal is sent
    const decision = w.hold('sheet.session');
    const moved = c.act(c.putAction(SP, [answer('desk-00000083')]));
    await decision.reached;
    w.index.rows.delete(SP);
    decision.release();
    expect((await moved).ack).toEqual({ state: 'refused', reason: 'grade' });
    expect(w.asked).not.toContain('machine machine.op');
  });

  it('starts no read of a record for a caller below `view` by the time the read would go (the binding moved while the call was decided)', async () => {
    const w = await sheetWorld();
    const { C, c1 } = w.org;
    const SP = session(0x603);
    seed(w, SP, 'references');
    const c = await w.open(c1, C);
    const reads: Array<[string, () => Promise<unknown>]> = [
      ['sheet.view', () => c.view(SP)],
      ['sheet.lookup', () => c.lookup(SP, ['desk-00000086'], ['q1'])],
      ['sheet.body', () => c.body(SP, { ref: README })],
    ];
    for (const [name, read] of reads) {
      w.index.bind(SP, 'app-spawned', C);
      const decision = w.hold('sheet.session');
      const from = w.asked.length;
      const asked = read();
      await decision.reached;
      w.index.rows.delete(SP);
      decision.release();
      expect(await asked, name).toEqual({ ok: false, code: 'grade' });
      expect(w.asked.slice(from), name).not.toContain(`machine ${name}`);
    }
  });

  it('holds a put whose dispatch rejected after the door ran to its completion’s check: the outcome unknown, and for the grade to a sender who lost `view`', async () => {
    const w = await sheetWorld();
    const { A, B, b1 } = w.org;
    const S = session(0x604);
    seed(w, S);
    w.records.set({ lane: 'A', session: S, owners: [A], shares: [{ member: B, grade: 'converse' }] });
    const b = await w.open(b1, B);
    // a sender who still views the session is told the machine never answered
    w.rejects.add('machine.op');
    expect((await b.put(S, [answer('desk-00000084')])).outcome).toEqual({ state: 'unknown', reason: 'internal' });
    // one who lost `view` while the door ran is told nothing of why
    const held = w.hold('machine.op');
    w.rejects.add('machine.op');
    const { ack, done } = await b.act(b.putAction(S, [answer('desk-00000085')]));
    expect(ack).toEqual({ state: 'accepted' });
    await held.reached;
    w.records.set({ lane: 'A', session: S, owners: [A], access: 'private' });
    held.release();
    expect(await done).toEqual({ state: 'unknown', reason: 'grade' });
    await sleep(200);
    expect(w.inbox(S).map((line) => line.key)).toEqual(['desk-00000084', 'desk-00000085']);
  });
});
