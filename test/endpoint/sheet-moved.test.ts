// A moved conversation's sheet through the endpoint (the question sheet's C8, M4;
// docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N21, N28, §T7, H15): a terminal session X
// moved to Y keeps one record under X's directory, which names Y its keeper. Test devices on sealed channels read and
// answer it under either address, each judged on the keeper and no other: a grant on X alone admits nothing once Y keeps
// the record, by a read or by a put, a put admitted and a read judged just before the keeper change included; a grant
// on Y admits under either address what it did. The machine is the real sheet service behind the stand-in door and the
// services' real ledger (test/endpoint/sheet-world.ts); sminos's records are the suite's own.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SheetLine } from '@shared/sheet/model';
import { movedOpId } from '../../src/endpoint/actions';
import { rewriteState, seedRecord, withdrawn } from '../support/sheet-records';
import { sheetWorld, stopSheetWorlds, type SheetWorld } from './sheet-world';

afterEach(() => stopSheetWorlds());

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const session = (n: number) => `5eed0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const AT = '2026-11-23T10:00:00.000Z';
const README = '636f2a98b78bdd9c206c1a6c89856a968446fcdc89ceaeb78b1e52379d9c7586'; // the references fixture's README, open on q1
const answer = (key: string, id = 'q1'): SheetLine => ({ v: 1, key, kind: 'answer', id, revision: 1, picks: ['Yes'], by: 'desk' });
async function until(check: () => boolean, what: string, ms = 10_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (check()) return;
  throw new Error(`never: ${what}`);
}
const machineOps = (w: SheetWorld) => w.asked.filter((asked) => asked === 'machine machine.op').length;
/** A query's answer once it is no longer in progress: the door's line lands in the inbox before the ledger records the act done. */
async function settled(query: () => Promise<unknown>, ms = 10_000): Promise<unknown> {
  for (const end = Date.now() + ms; ; await sleep(10)) {
    const answer = await query();
    if ((answer as { state?: unknown }).state !== 'in-progress' || Date.now() >= end) return answer;
  }
}

/** X's record kept by `keeper` at `keeperGen` (the keepers before it named), as sminos's adoption writes it. */
const keptBy = (w: SheetWorld, storage: string, keeper: string, keeperGen: number, formerKeepers?: string[]) =>
  rewriteState(w.home, storage, (state) => ({ ...state, keeper, keeperGen, ...(formerKeepers === undefined ? {} : { formerKeepers }) }));
/** The service holds the record `storage` as kept by `keeper` (its file watch read it). */
const heldAs = (w: SheetWorld, storage: string, keeper: string) => until(() => w.service.resolve(keeper)?.storage === storage, `the service holds ${storage.slice(-4)} as kept by ${keeper.slice(-4)}`);

describe('a moved conversation’s sheet, judged on its keeper (H15)', () => {
  it('admits a grant on X alone nothing once Y keeps the record, under either address; a grant on Y reads and puts under either', async () => {
    const w = await sheetWorld();
    const { A, B, C, b1, c1 } = w.org;
    const [X, Y] = [session(0xc801), session(0xc802)];
    seedRecord(w.home, 'references', 'before', X);
    // X's terminal stays up after ← (parked), and sminos still lists it; B views X alone, C converses on Y alone
    w.records.set({ lane: 'A', session: X, owners: [A], shares: [{ member: B, grade: 'converse' }] });
    w.records.set({ lane: 'A', session: Y, owners: [A], shares: [{ member: C, grade: 'converse' }] });
    const b = await w.open(b1, B);
    expect(await b.view(X)).toMatchObject({ ok: true }); // before the move, X's grant reads X's sheet
    keptBy(w, X, Y, 1);
    await heldAs(w, X, Y);

    for (const address of [X, Y]) {
      expect(await b.view(address), address).toEqual({ ok: false, code: 'grade' });
      expect(await b.lookup(address, ['desk-0000c800'], ['q1']), address).toEqual({ ok: false, code: 'grade' });
      expect(await b.body(address, { ref: README }), address).toEqual({ ok: false, code: 'grade' });
      expect((await b.put(address, [answer(`desk-0000b${address.slice(-3)}`)])).ack, address).toEqual({ state: 'refused', reason: 'grade' });
    }
    const c = await w.open(c1, C);
    for (const address of [X, Y]) {
      const view = await c.whole(address);
      expect(view, address).toMatchObject({ ok: true, whole: { session: address, exists: true, items: [{ part: 'open', question: { id: 'q1' } }, { part: 'open', question: { id: 'q2' } }] } });
      expect(JSON.stringify(view), 'the pair is the endpoint’s, never the caller’s').not.toContain('keeperGen');
      expect(await c.lookup(address, [], ['q1']), address).toEqual({ ok: true, output: { seq: expect.any(Number), sent: [], closed: {}, tooLarge: { keys: [], ids: [] } } });
      expect(await c.body(address, { ref: README }), address).toEqual({ ok: true, output: { kind: 'text', text: expect.any(String) } });
    }
    for (const address of [X, Y]) {
      // after the reads, as a put's line shows on the sheet both addresses read
      const put = await c.put(address, [answer(`desk-0000c${address.slice(-3)}`)]);
      expect(put.outcome, address).toMatchObject({ state: 'done', result: { ok: true, results: [{ state: 'queued' }] } });
    }
    // the one record took both lines, by their own keys; Y has no record of its own
    expect(w.inbox(X).map((line) => line.key)).toEqual([`desk-0000c${X.slice(-3)}`, `desk-0000c${Y.slice(-3)}`]);
    expect(w.inbox(Y)).toEqual([]);
  });

  it('judges a read on the keeper it read from, when the inventory has not yet seen the keeper change on disk', async () => {
    const w = await sheetWorld();
    const { A, B, C, b1, c1 } = w.org;
    const [X, Y] = [session(0xc811), session(0xc812)];
    seedRecord(w.home, 'references', 'before', X);
    w.records.set({ lane: 'A', session: X, owners: [A], shares: [{ member: B, grade: 'view' }] });
    w.records.set({ lane: 'A', session: Y, owners: [A], shares: [{ member: C, grade: 'view' }] });
    const b = await w.open(b1, B);
    const c = await w.open(c1, C);
    expect(await b.body(X, { ref: README })).toMatchObject({ ok: true });
    // what the endpoint and `sheet.session` read of the record held back at X keeping its own; the file names Y
    w.index.holdRecords([X, Y]);
    keptBy(w, X, Y, 1);
    await heldAs(w, X, Y); // the service's own reads see the file: its answers name Y
    expect(await b.view(X)).toEqual({ ok: false, code: 'grade' });
    expect(await b.body(X, { ref: README })).toEqual({ ok: false, code: 'grade' });
    // the caller who stands on Y is handed what was read under Y
    expect(await c.whole(Y)).toMatchObject({ ok: true, whole: { exists: true } });
    expect(await c.body(Y, { ref: README })).toMatchObject({ ok: true, output: { kind: 'text' } });
    w.index.releaseRecords();
    expect(await b.view(X)).toEqual({ ok: false, code: 'grade' });
    expect(await c.whole(X)).toMatchObject({ ok: true, whole: { session: X, exists: true } });
  });
});

describe('a put the keeper change overtook (N28)', () => {
  /** A put on X, admitted while X keeps the record, the door held until the record's keeper changed under it. */
  async function overtaken(w: SheetWorld, device: Awaited<ReturnType<SheetWorld['open']>>, X: string, key: string, under: () => void) {
    w.door.hold();
    const before = machineOps(w);
    const { action } = { action: device.putAction(X, [answer(key)]) };
    const { ack, done } = await device.act(action);
    expect(ack).toEqual({ state: 'accepted' });
    await until(() => machineOps(w) > before, 'the put handed on');
    under();
    w.door.release();
    return { action, done: await done, ops: () => machineOps(w) - before };
  }

  it('refuses a caller granted on X alone what one who lost its standing hears, appending nothing and sending nothing again', async () => {
    const w = await sheetWorld();
    const { A, B, b1 } = w.org;
    const [X, Y] = [session(0xc821), session(0xc822)];
    seedRecord(w.home, 'two-surfaces', 'before', X);
    w.records.set({ lane: 'A', session: X, owners: [A], shares: [{ member: B, grade: 'converse' }] });
    w.records.set({ lane: 'A', session: Y, owners: [A] });
    const b = await w.open(b1, B);
    const put = await overtaken(w, b, X, 'desk-0000c821', () => keptBy(w, X, Y, 1));
    expect(put.done).toEqual({ state: 'unknown', reason: 'grade' });
    expect(put.ops()).toBe(1);
    await sleep(200);
    expect(w.inbox(X)).toEqual([]);
    // the ledger kept the door's refusal; the caller is told nothing of it
    expect(await w.ledger(put.action.opId, put.action.opCreated)).toMatchObject({ state: 'done', outcome: { ok: true, value: { ok: false, why: 'busy', moved: { keeper: Y, keeperGen: 1 } } } });
    expect(await b.query(put.action)).toEqual({ state: 'refused', reason: 'grade' });
  });

  it('sends it once more, on the keeper the door named, for a caller who stands there; it lands once, and nobody hears `moved`', async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const [X, Y] = [session(0xc831), session(0xc832)];
    seedRecord(w.home, 'two-surfaces', 'before', X);
    w.records.set({ lane: 'A', session: X, owners: [A] });
    w.records.set({ lane: 'A', session: Y, owners: [A] });
    const a = await w.open(a1, A);
    const put = await overtaken(w, a, X, 'desk-0000c831', () => keptBy(w, X, Y, 1));
    expect(put.done).toMatchObject({ state: 'done', result: { ok: true, results: [{ key: 'desk-0000c831', state: 'queued' }] } });
    expect(put.ops()).toBe(2);
    expect(w.inbox(X).map((line) => line.key)).toEqual(['desk-0000c831']);
    // the second send went as an operation of its own, judged on Y
    expect(await w.ledger(movedOpId(put.action.opId), put.action.opCreated)).toMatchObject({ state: 'done', outcome: { ok: true, value: { ok: true } } });
    // M4's fix round: its query recovers the second send's outcome under the act's own id
    const asked = await a.query(put.action);
    expect(asked).toMatchObject({ state: 'done', outcome: { state: 'done', result: { ok: true, results: [{ key: 'desk-0000c831', state: 'queued' }] } } });
    expect(JSON.stringify(asked)).not.toContain('moved');
  });

  // The branch review: a copy the ledger answers from the first entry takes the second send's result, the door not asked
  it('answers a reseal after the second send landed with that send’s result, sending nothing again', async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const [X, Y] = [session(0xc8f1), session(0xc8f2)];
    seedRecord(w.home, 'two-surfaces', 'before', X);
    for (const s of [X, Y]) w.records.set({ lane: 'A', session: s, owners: [A] });
    const a = await w.open(a1, A);
    const put = await overtaken(w, a, X, 'desk-0000c8f1', () => keptBy(w, X, Y, 1));
    expect(put.done).toMatchObject({ state: 'done', result: { ok: true, results: [{ key: 'desk-0000c8f1', state: 'queued' }] } });
    await heldAs(w, X, Y);
    const before = machineOps(w);
    const resealed = await a.act(a.device.reseal(put.action));
    expect(resealed.ack).toEqual({ state: 'accepted' });
    expect(await resealed.done).toEqual(put.done);
    expect(machineOps(w) - before).toBe(1); // the reseal's own, which the ledger answered
    expect(w.inbox(X).map((line) => line.key)).toEqual(['desk-0000c8f1']);
  });

  // The branch review: while the act still runs, its standing judged again before the second send, it is in flight
  it('tells a query asked while the second send waits on its standing that the put is in flight, not its first refusal', async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const [X, Y] = [session(0xc8f3), session(0xc8f4)];
    seedRecord(w.home, 'two-surfaces', 'before', X);
    for (const s of [X, Y]) w.records.set({ lane: 'A', session: s, owners: [A] });
    const a = await w.open(a1, A);
    w.door.hold();
    const before = machineOps(w);
    const action = a.putAction(X, [answer('desk-0000c8f3')]);
    const { ack, done } = await a.act(action);
    expect(ack).toEqual({ state: 'accepted' });
    await until(() => machineOps(w) > before, 'the put handed on');
    const judgedAgain = w.hold('sheet.session');
    keptBy(w, X, Y, 1);
    await heldAs(w, X, Y);
    w.door.release();
    await judgedAgain.reached; // the first answered `moved`; the second send waits on the standing judged again
    expect(await a.query(action)).toEqual({ state: 'in-progress' });
    judgedAgain.release();
    expect(await done).toMatchObject({ state: 'done', result: { ok: true, results: [{ key: 'desk-0000c8f3', state: 'queued' }] } });
    expect(await settled(() => a.query(action))).toMatchObject({ state: 'done', outcome: { state: 'done', result: { ok: true } } });
  });

  // The branch review's re-review: a reseal whose retry has not run yet, while the original can still send it, is in flight
  it('tells a reseal that arrives while the original still waits to send again that the put is in flight, not its first refusal', async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const [X, Y] = [session(0xc8f5), session(0xc8f6)];
    seedRecord(w.home, 'two-surfaces', 'before', X);
    for (const s of [X, Y]) w.records.set({ lane: 'A', session: s, owners: [A] });
    const a = await w.open(a1, A);
    w.door.hold();
    const before = machineOps(w);
    const action = a.putAction(X, [answer('desk-0000c8f5')]);
    const { done } = await a.act(action);
    await until(() => machineOps(w) > before, 'the put handed on');
    keptBy(w, X, Y, 1);
    await heldAs(w, X, Y);
    const judgedAgain = w.hold('sheet.session');
    w.door.release();
    await judgedAgain.reached; // the original's first send answered `moved`; its second waits on the standing
    const resealed = await a.act(a.device.reseal(action));
    expect(resealed.ack).toEqual({ state: 'accepted' });
    expect(await resealed.done).toEqual({ state: 'in-progress' });
    void done; // the reseal shares the op id: the device's `done` of the original reads the first one either sends
    judgedAgain.release();
    await until(() => w.inbox(X).some((line) => line.key === 'desk-0000c8f5'), 'the second send landed');
    expect(await settled(() => a.query(action))).toMatchObject({ state: 'done', outcome: { state: 'done', result: { ok: true, results: [{ key: 'desk-0000c8f5', state: 'queued' }] } } });
    expect(w.inbox(X).map((line) => line.key)).toEqual(['desk-0000c8f5']);
  });

  // The branch review's re-review: a reseal that ends while the original still runs leaves the original counted running
  it('tells a query that the put is in flight after a reseal ended while the original still runs', async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const [X, Y] = [session(0xc8f7), session(0xc8f8)];
    seedRecord(w.home, 'two-surfaces', 'before', X);
    for (const s of [X, Y]) w.records.set({ lane: 'A', session: s, owners: [A] });
    const a = await w.open(a1, A);
    w.door.hold();
    const before = machineOps(w);
    const action = a.putAction(X, [answer('desk-0000c8f7')]);
    const { done } = await a.act(action);
    await until(() => machineOps(w) > before, 'the put handed on');
    // a reseal while the first door call runs: the ledger answers it in progress, and it ends
    const resealed = await a.act(a.device.reseal(action));
    expect(await resealed.done).toEqual({ state: 'in-progress' });
    keptBy(w, X, Y, 1);
    await heldAs(w, X, Y);
    const judgedAgain = w.hold('sheet.session');
    w.door.release();
    await judgedAgain.reached;
    expect(await a.query(action)).toEqual({ state: 'in-progress' });
    void done; // as above: the original's `done` is read by its query
    judgedAgain.release();
    await until(() => w.inbox(X).some((line) => line.key === 'desk-0000c8f7'), 'the second send landed');
    expect(await settled(() => a.query(action))).toMatchObject({ state: 'done', outcome: { state: 'done', result: { ok: true } } });
  });

  // The branch review's re-review: a fate that cannot be known is told only past the hand-over's check
  it('refuses a query whose second send’s fate cannot be read when the keeper moved to one the caller does not stand on by the hand-over', async () => {
    const w = await sheetWorld();
    const { A, B, a1 } = w.org;
    const [X, Y, Z] = [session(0xc8f9), session(0xc8fa), session(0xc8fb)];
    seedRecord(w.home, 'two-surfaces', 'before', X);
    for (const s of [X, Y]) w.records.set({ lane: 'A', session: s, owners: [A] });
    w.records.set({ lane: 'A', session: Z, owners: [B] });
    const a = await w.open(a1, A);
    const put = await overtaken(w, a, X, 'desk-0000c8f9', () => keptBy(w, X, Y, 1));
    expect(put.done).toMatchObject({ state: 'done', result: { ok: true } });
    await heldAs(w, X, Y);
    // the query's second ledger read (the second send's) fails; its standing is prepared, and Z keeps the record before the hand-over
    const derivedRead = w.hold('machine.opQuery', 2);
    const prepared = w.hold('sheet.session', 3);
    const asked = a.query(put.action);
    await derivedRead.reached;
    w.rejects.add('machine.opQuery');
    derivedRead.release();
    await Promise.race([prepared.reached, asked]);
    keptBy(w, X, Z, 2, [Y]);
    prepared.release();
    expect(await asked).toEqual({ state: 'refused', reason: 'grade' });
  });

  it('sends it at most once more: a second keeper change answers `busy`, with nothing appended and no third send', async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const [X, Y, Z] = [session(0xc841), session(0xc842), session(0xc843)];
    seedRecord(w.home, 'two-surfaces', 'before', X);
    for (const s of [X, Y, Z]) w.records.set({ lane: 'A', session: s, owners: [A] });
    const a = await w.open(a1, A);
    w.door.hold();
    const before = machineOps(w);
    const action = a.putAction(X, [answer('desk-0000c841')]);
    const { ack, done } = await a.act(action);
    expect(ack).toEqual({ state: 'accepted' });
    await until(() => machineOps(w) > before, 'the put handed on');
    // the first door run meets Y keeping the record; the second is held at the door again until Z keeps it
    const judgedAgain = w.hold('sheet.session');
    keptBy(w, X, Y, 1);
    w.door.release();
    await judgedAgain.reached;
    w.door.hold();
    judgedAgain.release();
    await until(() => machineOps(w) - before === 2, 'the put sent again');
    keptBy(w, X, Z, 2, [Y]);
    w.door.release();
    const told = await done;
    expect(told).toEqual({ state: 'done', result: { ok: false, why: 'busy', message: expect.any(String) } });
    await sleep(300);
    expect(machineOps(w) - before).toBe(2);
    expect(w.inbox(X)).toEqual([]);
    // M4's fix round: its query tells the second send's fate, judged on Z, which the caller owns
    const asked = await a.query(action);
    expect(asked).toMatchObject({ state: 'done', outcome: { state: 'done', result: { ok: false, why: 'busy' } } });
    expect(JSON.stringify(asked)).not.toContain('moved');
  });

  // M4's fix round: the second `moved` is the latest evidence of the keeper, judged through authorization and the step,
  // the inventory behind it
  it('judges a second `moved` on the keeper it names: a caller who does not stand there hears what one who lost its standing hears, and its query alike', async () => {
    const w = await sheetWorld();
    const { A, B, a1 } = w.org;
    const [X, Y, Z] = [session(0xc861), session(0xc862), session(0xc863)];
    seedRecord(w.home, 'two-surfaces', 'before', X);
    for (const s of [X, Y]) w.records.set({ lane: 'A', session: s, owners: [A] });
    w.records.set({ lane: 'A', session: Z, owners: [B] });
    const a = await w.open(a1, A);
    w.door.hold();
    const before = machineOps(w);
    const action = a.putAction(X, [answer('desk-0000c861')]);
    const { ack, done } = await a.act(action);
    expect(ack).toEqual({ state: 'accepted' });
    await until(() => machineOps(w) > before, 'the put handed on');
    const judgedAgain = w.hold('sheet.session');
    keptBy(w, X, Y, 1);
    w.door.release();
    await judgedAgain.reached;
    w.door.hold();
    judgedAgain.release();
    await until(() => machineOps(w) - before === 2, 'the put sent again');
    await heldAs(w, X, Y);
    w.index.holdRecords([X, Y, Z]); // what the endpoint reads of the record stays at Y keeping it
    keptBy(w, X, Z, 2, [Y]);
    w.door.release();
    expect(await done).toEqual({ state: 'unknown', reason: 'grade' });
    await sleep(300);
    expect(machineOps(w) - before).toBe(2);
    expect(w.inbox(X)).toEqual([]);
    expect(await a.query(action)).toEqual({ state: 'refused', reason: 'grade' });
  });

  // M4's fix round 2: the derived id has a caller's id's form, and the ledger's query checks no claim
  it('tells a query nothing of another operation found under the second send’s id: its own put’s fate is what the door said', async () => {
    const w = await sheetWorld();
    const { A, B, a1, b1 } = w.org;
    const [X, Y, W] = [session(0xc8c1), session(0xc8c2), session(0xc8c3)];
    seedRecord(w.home, 'two-surfaces', 'before', X);
    seedRecord(w.home, 'two-surfaces', 'before', W);
    for (const s of [X, Y]) w.records.set({ lane: 'A', session: s, owners: [A] });
    w.records.set({ lane: 'A', session: W, owners: [B] });
    const [a, b] = [await w.open(a1, A), await w.open(b1, B)];
    w.door.hold();
    const before = machineOps(w);
    const action = a.putAction(X, [answer('desk-0000c8c1')]);
    const { ack, done } = await a.act(action);
    expect(ack).toEqual({ state: 'accepted' });
    await until(() => machineOps(w) > before, 'the put handed on');
    keptBy(w, X, Y, 1);
    await heldAs(w, X, Y);
    // B's own put, on its own sheet, claimed under the id A's second send would take before A's door run answers `moved`
    const planted = b.putAction(W, [answer('desk-0000c8c3')], { opId: movedOpId(action.opId), opCreated: action.opCreated });
    const theirs = await b.act(planted);
    expect(theirs.ack).toEqual({ state: 'accepted' });
    for (const end = Date.now() + 10_000; ; await sleep(10)) {
      if (((await w.ledger(planted.opId, planted.opCreated)) as { state?: string }).state === 'in-progress') break;
      if (Date.now() > end) throw new Error('never: B’s put claimed');
    }
    w.door.release();
    expect(await theirs.done).toMatchObject({ state: 'done', result: { ok: true, results: [{ key: 'desk-0000c8c3', state: 'queued' }] } });
    expect(JSON.stringify(await done)).not.toContain('desk-0000c8c3');
    const asked = await a.query(action);
    expect(JSON.stringify(asked)).not.toContain('desk-0000c8c3');
    expect(asked).toMatchObject({ state: 'done', outcome: { state: 'done', result: { ok: false, why: 'busy' } } });
  });
});

// M4's fix round: an answer rests on its own provenance, the record verified on the disk at its hand-over
describe('an answer at its hand-over (M4’s fix round)', () => {
  /** A pending outcome of q1, as a surface's answer accepted and not yet delivered. */
  const pending = (key: string) => ({
    key, id: 'q9', revision: 1, by: 'page', at: AT, acceptedAt: AT, recipient: 'main', taken: false, acrossStop: false, kind: 'answer', images: [], picks: [], text: 'later',
    question: { askedAt: AT, asker: 'main', header: 'Old', multiSelect: false, options: ['Yes', 'No'], question: 'An earlier question?' },
  });
  type Outcome = ReturnType<typeof pending> & { notDelivered?: Record<string, unknown> };
  const pendingOf = (answer: unknown): Outcome[] =>
    ((answer as { output?: { items?: Array<{ part: string; outcome?: Outcome }> } }).output?.items ?? []).flatMap((item) => (item.part === 'pending' && item.outcome !== undefined ? [item.outcome] : []));
  /** X fell back to Y, its pending outcome marked not delivered, as sminos's fallback writes it. */
  const fellBack = (w: SheetWorld, X: string, Y: string) =>
    rewriteState(w.home, X, (state) => ({ ...state, fallback: { successor: Y, at: AT, why: 'asked' }, pending: (state as unknown as { pending: Outcome[] }).pending.map((o) => ({ ...o, notDelivered: { at: AT, successor: Y } })) }) as never);

  it('refuses a caller granted on X alone a view or a body read before the keeper change and handed over after it, the inventory not caught up', async () => {
    const w = await sheetWorld();
    const { A, B, b1 } = w.org;
    const [X, Y] = [session(0xc871), session(0xc872)];
    seedRecord(w.home, 'references', 'before', X);
    w.records.set({ lane: 'A', session: X, owners: [A], shares: [{ member: B, grade: 'view' }] });
    w.records.set({ lane: 'A', session: Y, owners: [A] });
    const b = await w.open(b1, B);
    expect(await b.view(X)).toMatchObject({ ok: true });
    w.index.holdRecords([X, Y]); // the endpoint's inventory stays at X keeping its own
    for (const [name, ask, gen] of [['sheet.body', () => b.body(X, { ref: README }), 1], ['sheet.view', () => b.view(X), 2]] as const) {
      const held = w.hold(name);
      const answer = ask();
      await held.reached; // read under the keeper before, its answer on its way
      keptBy(w, X, Y, gen);
      held.release();
      expect(await answer, name).toEqual({ ok: false, code: 'grade' });
    }
  });

  // M4's fix round 2: an ordinary put's outcome as well
  it('tells a put the door took, its record moved on the disk before the outcome went, to a caller granted on X alone as one who lost its standing, and its query alike', async () => {
    const w = await sheetWorld();
    const { A, B, b1 } = w.org;
    const [X, Y] = [session(0xc8d1), session(0xc8d2)];
    seedRecord(w.home, 'two-surfaces', 'before', X);
    w.records.set({ lane: 'A', session: X, owners: [A], shares: [{ member: B, grade: 'converse' }] });
    w.records.set({ lane: 'A', session: Y, owners: [A] });
    const b = await w.open(b1, B);
    const held = w.hold('machine.op');
    const action = b.putAction(X, [answer('desk-0000c8d1')]);
    const { ack, done } = await b.act(action);
    expect(ack).toEqual({ state: 'accepted' });
    await held.reached; // the door took it under X
    w.index.holdRecords([X, Y]); // the endpoint's inventory stays at X keeping its own
    keptBy(w, X, Y, 1);
    held.release();
    expect(await done).toEqual({ state: 'unknown', reason: 'grade' });
    expect(w.inbox(X).map((line) => line.key)).toEqual(['desk-0000c8d1']);
    expect(await b.query(action)).toEqual({ state: 'refused', reason: 'grade' });
  });

  // M4's fix round 3: nothing older stands in for the disk
  it('tells a put the door took, its record unverifiable on the disk when the outcome goes, as unavailable, and its query alike', async () => {
    const w = await sheetWorld();
    const { A, B, b1 } = w.org;
    const [X, Y] = [session(0xc8e1), session(0xc8e2)];
    seedRecord(w.home, 'two-surfaces', 'before', X);
    w.records.set({ lane: 'A', session: X, owners: [A], shares: [{ member: B, grade: 'converse' }] });
    w.records.set({ lane: 'A', session: Y, owners: [A] });
    const b = await w.open(b1, B);
    const held = w.hold('machine.op');
    const action = b.putAction(X, [answer('desk-0000c8e1')]);
    const { ack, done } = await b.act(action);
    expect(ack).toEqual({ state: 'accepted' });
    await held.reached; // the door took it under X
    w.index.holdRecords([X, Y]); // the endpoint's inventory stays at X keeping its own
    writeFileSync(join(w.home, 'sheet', X, 'state.json'), '{ not json'); // as an adoption the disk cannot pair yet
    held.release();
    expect(await done).toEqual({ state: 'unknown', reason: 'unavailable' });
    expect(w.inbox(X).map((line) => line.key)).toEqual(['desk-0000c8e1']);
    expect(await b.query(action)).toEqual({ state: 'unavailable' });
    expect(w.asked.filter((asked) => asked === 'machine machine.op')).toHaveLength(1); // never sent again
  });

  it('reads again a view the fallback overtook, so its outcome says it was not delivered', async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const [X, Y] = [session(0xc881), session(0xc882)];
    seedRecord(w.home, 'two-surfaces', 'before', X, (state) => ({ ...state, pending: [pending('page-0000c881')] }) as never);
    for (const s of [X, Y]) w.records.set({ lane: 'A', session: s, owners: [A] });
    const a = await w.open(a1, A);
    expect(pendingOf(await a.view(X))).toMatchObject([{ key: 'page-0000c881' }]);
    const held = w.hold('sheet.view');
    const answer = a.view(X);
    await held.reached;
    fellBack(w, X, Y);
    held.release();
    expect(pendingOf(await answer)).toMatchObject([{ key: 'page-0000c881', notDelivered: { at: AT, successor: Y } }]);
  });

  it('names the successor of an outcome not delivered only to a caller who views its sheet, and a refused put names nobody', async () => {
    const w = await sheetWorld();
    const { A, B, a1, b1 } = w.org;
    const [X, Y] = [session(0xc891), session(0xc892)];
    seedRecord(w.home, 'two-surfaces', 'before', X, (state) => ({ ...state, pending: [pending('page-0000c891')] }) as never);
    fellBack(w, X, Y);
    w.records.set({ lane: 'A', session: X, owners: [A], shares: [{ member: B, grade: 'converse' }] });
    w.records.set({ lane: 'A', session: Y, owners: [A] });
    await until(() => w.service.summary(X)?.movedTo === Y, 'the service holds the fallback');
    expect(pendingOf(await (await w.open(a1, A)).view(X))).toMatchObject([{ notDelivered: { at: AT, successor: Y } }]);
    const b = await w.open(b1, B);
    const seen = await b.view(X);
    expect(pendingOf(seen)).toMatchObject([{ key: 'page-0000c891', notDelivered: { at: AT } }]);
    expect(JSON.stringify(seen)).not.toContain(Y);
    const put = await b.put(X, [answer('desk-0000c891')]);
    expect(put.outcome).toMatchObject({ state: 'done', result: { ok: false, why: 'refused' } });
    expect(JSON.stringify(put.outcome)).not.toContain(Y);
  });

  it('judges nobody on a record it cannot read: its view is unavailable, and the list leaves it out', async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const X = session(0xc8b1);
    seedRecord(w.home, 'two-surfaces', 'before', X);
    w.records.set({ lane: 'A', session: X, owners: [A] });
    writeFileSync(join(w.home, 'sheet', X, 'state.json'), '{ not json');
    await until(() => w.service.summary(X)?.unreadable === true, 'the service holds the record unreadable');
    const a = await w.open(a1, A);
    expect(await a.view(X)).toEqual({ ok: false, code: 'unavailable' });
    const list = (await a.list()) as { ok: boolean; output?: { sessions: Array<{ session: string }> } };
    expect(list.ok).toBe(true);
    expect(list.output!.sessions.map((summary) => summary.session)).not.toContain(X);
  });
});

// The C6 recomposition (A-F1): a record a newer sminos wrote still names its keeper in its state. The app on another Mac
// reads such a sheet from its summary, as C6.2 built it ("This sheet was written by a newer sminos."), on the keeper's
// standing; a view answers the no-sheet page, and nothing else of the record is handed over.
describe('a record a newer sminos wrote, on another Mac', () => {
  it('is listed and sent unreadable to a caller granted on its keeper, under either address, and to one granted on X alone not at all', async () => {
    const w = await sheetWorld();
    const { A, B, C, b1, c1 } = w.org;
    const [X, Y] = [session(0xc8a8), session(0xc8a9)];
    seedRecord(w.home, 'two-surfaces', 'before', X);
    w.records.set({ lane: 'A', session: X, owners: [A], shares: [{ member: B, grade: 'view' }] });
    w.records.set({ lane: 'A', session: Y, owners: [A], shares: [{ member: C, grade: 'view' }] });
    // moved to Y, then rewritten with a closing of a kind this build does not read
    rewriteState(w.home, X, (state) => ({ ...state, keeper: Y, keeperGen: 1, closed: { ...state.closed, q9: { how: 'expired', at: AT, revision: 1, asker: 'main' } } }));
    await until(() => w.service.summary(X)?.unreadable === true, 'the service holds the record unreadable');
    const sessions = (answer: unknown) => (answer as { output?: { sessions?: unknown[] } }).output?.sessions;
    const c = await w.open(c1, C, ['rl2.sheet']);
    expect(sessions(await c.list())).toEqual([expect.objectContaining({ session: X, unreadable: true, open: 0, keeper: Y })]);
    expect(await c.subscribe()).toMatchObject({ t: 'subbed' });
    await until(() => c.snapshots().length > 0, 'the feed’s snapshot');
    expect(c.snapshots().at(-1)!.sessions).toEqual([expect.objectContaining({ session: X, unreadable: true })]);
    for (const address of [X, Y]) expect(await c.view(address), address).toEqual({ ok: true, output: expect.objectContaining({ session: address, exists: false, items: [] }) });
    const b = await w.open(b1, B, ['rl2.sheet']);
    expect(sessions(await b.list())).toEqual([]);
    expect(await b.view(X)).toEqual({ ok: false, code: 'grade' });
  });
});

// The C6 recomposition (A-F3): a surface mints its own keys, and the key grammar admits a bare UUID, which is shaped like a
// session id. A put's outcome keeps its keys, or the app could not read it and would send the Send again forever.
describe('a put whose keys are bare UUIDs', () => {
  it('tells its caller the keys, in its outcome and in its query', async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    const X = session(0xc8aa);
    seedRecord(w.home, 'two-surfaces', 'before', X);
    w.records.set({ lane: 'A', session: X, owners: [A] });
    const a = await w.open(a1, A);
    const key = session(0xc8ab); // a bare UUID, as a session id is
    const put = await a.put(X, [answer(key)]);
    expect(put.outcome).toMatchObject({ state: 'done', result: { ok: true, results: [{ key, state: 'queued' }] } });
    expect(await settled(() => a.query(put.action))).toMatchObject({ state: 'done', outcome: { state: 'done', result: { ok: true, results: [{ key, state: 'queued' }] } } });
  });
});

// The dispatcher's ruling (M4): a record that fell back names the session the conversation moved to only to a caller
// whose standing admits that session's sheet; to any other it says the conversation moved and names nobody
describe('a record that fell back, in the machine’s list', () => {
  it('is listed for its life; its successor is named to a caller granted on it, and to one granted on X alone it says moved', async () => {
    const w = await sheetWorld();
    const { A, B, a1, b1 } = w.org;
    const [X, Y] = [session(0xc851), session(0xc852)];
    seedRecord(w.home, 'two-surfaces', 'before', X);
    seedRecord(w.home, 'two-surfaces', 'before', Y); // Y asked a question of its own: the fallback
    rewriteState(w.home, X, (state) => ({ ...withdrawn('q1', AT)(state), fallback: { successor: Y, at: AT, why: 'asked' } }));
    w.records.set({ lane: 'A', session: X, owners: [A], shares: [{ member: B, grade: 'view' }] });
    w.records.set({ lane: 'A', session: Y, owners: [A] });
    await until(() => w.service.summary(X)?.movedTo === Y, 'the service holds the fallback');
    const listed = async (device: Awaited<ReturnType<SheetWorld['open']>>) => {
      const list = await device.list();
      expect(list).toMatchObject({ ok: true });
      return ((list as { output: { sessions: Array<Record<string, unknown>> } }).output.sessions ?? []).find((summary) => summary.session === X);
    };
    const owner = await listed(await w.open(a1, A));
    expect(owner).toMatchObject({ session: X, open: 0, movedTo: Y });
    expect(owner).not.toHaveProperty('moved');
    const xAlone = await listed(await w.open(b1, B));
    expect(xAlone).toMatchObject({ session: X, open: 0, moved: true });
    expect(xAlone).not.toHaveProperty('movedTo');
    expect(JSON.stringify(xAlone)).not.toContain(Y);
  });
});
