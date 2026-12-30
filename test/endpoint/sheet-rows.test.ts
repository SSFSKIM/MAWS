// A session's question sheet across machines (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md,
// M2): test devices on sealed channels read a session's view, its lookups and a body, list the sheets they view, and
// append lines under an act, for a terminal session and for a MAWS-run session, each held to its rank through the one
// resolver at the decision and again at every hand-over (the standing check: sheet-standing.ts). The machine is the real
// sheet service behind the stand-in door and the services' real ledger (test/endpoint/sheet-world.ts); sminos's records
// and the index's bindings are the suite's own, which it moves while a request is held to show what each hand-over reads.
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { SheetLine } from '@shared/sheet/model';
import type { SessionRecord } from '../../src/endpoint/sources';
import { rewriteState, seedRecord } from '../support/sheet-records';
import { sheetWorld, stopSheetWorlds, type SheetWorld } from './sheet-world';

afterEach(() => stopSheetWorlds());

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const session = (n: number) => `5eed0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const README = '636f2a98b78bdd9c206c1a6c89856a968446fcdc89ceaeb78b1e52379d9c7586'; // the references fixture's README, open on q1
const answer = (key: string, by: SheetLine['by'] = 'desk', id = 'q1'): SheetLine => ({ v: 1, key, kind: 'answer', id, revision: 1, picks: ['Yes'], by });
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
  it('the right to put is the right to upload, checked for every part, even with a keeper supplied by the caller', async () => {
    const w = await sheetWorld();
    const { A, B, b1 } = w.org;
    const S = session(0x119);
    seed(w, S);
    const access = (grade: 'view' | 'converse') => place(w, S, { owners: [A], shares: [{ member: B, grade }] });
    access('view');
    const b = await w.open(b1, B);
    const bytes = Buffer.from('iVBORw0KGgo=', 'base64');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const args = { session: S, mediaType: 'image/png', judged: { keeper: session(0x121), keeperGen: 3 },
      part: { id: 'example-picture-10', offset: 0, bytes: bytes.length, data: bytes.toString('base64'), sha256 } };
    const upload = () => b.act(b.device.action({ machine: b.machine, action: 'sheet.uploadPart', args }));
    expect((await upload()).ack).toEqual({ state: 'refused', reason: 'grade' });
    access('converse');
    const sent = await upload();
    expect(sent.ack).toEqual({ state: 'accepted' });
    const path = `uploads/store-${sha256}.png`;
    expect(await sent.done).toEqual({ state: 'done', result: { ok: true, path } });
    const line = { ...answer('maws-picture-0001'), images: [path] };
    expect((await b.put(S, [line])).outcome).toMatchObject({ state: 'done', result: { ok: true } });
    expect(w.inbox(S)).toMatchObject([{ images: [path] }]);
    access('view');
    expect((await upload()).ack).toEqual({ state: 'refused', reason: 'grade' });
  });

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
});

describe('a hand-over whose reads fail', () => {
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
    const ran = await a.act(once);
    expect(ran.ack).toEqual({ state: 'accepted' });
    expect((await a.act(once)).ack).toEqual({ state: 'refused', reason: 'replayed' });
    await ran.done; // at the door before the next put: on a busy machine the two could arrive in either order
    // the same operation id with other lines: the ledger's conflict
    const other = await a.act(a.putAction(S, [answer('desk-00000052')], { opId: first.action.opId, opCreated: first.action.opCreated }));
    expect(other.ack).toEqual({ state: 'accepted' });
    expect(await other.done).toEqual({ state: 'refused', reason: 'op-conflict' });
    // the same lines under a new operation id reach the door again, with the same keys (the step applies them once: M4)
    expect((await a.put(S, lines)).outcome).toMatchObject({ state: 'done', result: { ok: true } });
    await sleep(200);
    expect(w.inbox(S).map((line) => [line.key, line.kind])).toEqual([['desk-00000050', 'answer'], ['desk-00000051', 'answer'], ['desk-00000050', 'answer']]);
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
    // C8 (M4's fix round): a record read while its seed was being written is unreadable, and withheld, until read again
    await until(() => [T1, R1, T2, R2].every((id) => w.service.summary(id)?.unreadable === false), 'every record read whole');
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
