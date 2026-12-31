// The board's kind taking a press that brings no file (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T7 to
// T9; M4: what a double can show of clauses 4 and 8, and the kind's side of 13). First the kind by itself, over the
// scripted source (task-source.ts) and the endpoint's records as Fleet View's suites script them: `admit`, the door's step
// and each row of T9's table. Then through the engine as the endpoint builds it (store-press-rig.ts), its press check over
// the signer's org, against the hub's double: "the lines the door was handed" are the scripted door's, "the answer" is the
// press's fate at the hub. Every id, session and text here is invented.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Press, PressFate } from 'org-protocol';
import type { TaskHanded } from '@shared/task-store/source';
import type { DoorAnswer, KindAdmit, StoreKind } from '../../src/endpoint/store/kind';
import { doorText, taskKind } from '../../src/endpoint/tasks/kind';
import { boardStep, doorSteps } from '../support/task-board-records';
import { FakeRecords, member, OWNER, sid } from './fleet-support';
import { answered, pressWorld, SIGNER_OWNER } from './store-press-rig';
import { scratch, until } from './store-rig';
import { FakeTaskSource, gate, named, printed } from './task-source';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const RECORDED = '2026-12-05T10:00:00.000Z';
let lineKeys = 0;
/** A line's key: a UUID of the pin's family, counted. */
const lineKey = () => `5eed0000-0000-4000-8000-${(0xd000 + ++lineKeys).toString(16).padStart(12, '0')}`;
type Line = { v: 1; key: string; act: string; task: string; [field: string]: unknown };
/** One line for the board's door: `act` on `task`, with `fields` laid over it. */
const lineOf = (act: string, task = 't1', fields: Record<string, unknown> = {}): Line => ({ v: 1, key: lineKey(), act, task, ...(act === 'done' || act === 'decline' || act === 'reopen' || act === 'defer' ? { revision: 1 } : {}), ...fields });
/** The door's verdict for `line`, as the pinned set prints one: applied unless `fields` say otherwise. */
const verdictFor = (line: Line, fields: Record<string, unknown> = {}): Record<string, unknown> => ({ v: 1, key: line.key, act: line.act, verdict: 'applied', task: line.task, revision: 2, state: 'done', outcome: `${line.task}.1`, told: 'next-start', ...fields });
/** A door that answers each line it is handed with `verdictFor`, the fields laid over it. */
const answering =
  (fields: Record<string, unknown> = {}) =>
  (text: string): TaskHanded => ({ ran: true, code: 0, printed: [verdictFor(JSON.parse(text) as Line, fields)] });

/** A kind over a scripted source and the endpoint's records, linked: sid(1) listed, sid(2) private; t1 the listed one's, t2 the private one's, t3 one's not held. */
function kindWorld(options: { now?: () => number } = {}) {
  const source = new FakeTaskSource();
  const records = new FakeRecords();
  /** The org's head the owners are read under (a new one is a number more) and the read-only setting. */
  const authority = { head: 0, readOnly: false };
  const dir = scratch(cleanups as Array<() => void>, 'maws-task-press-');
  const kind = taskKind({ source, on: true, timing: { linkWaitMs: 50 }, records, machineOwners: () => {
      const head = authority.head;
      return { owners: Promise.resolve([OWNER]), stands: () => authority.head === head };
    },
    readOnly: () => authority.readOnly,
    scratch: () => dir, now: options.now ?? Date.now, log: () => {}, hubReads: () => true });
  cleanups.push(() => kind.stop());
  kind.start();
  records.put(member(1));
  records.put(member(2, { access: 'private' }));
  records.link();
  source.tasks = [printed(1, { asker: sid(1) }), printed(2, { asker: sid(2) }), printed(3, { asker: sid(9) })];
  source.handAnswer = answering();
  return { source, records, kind, authority };
}
type KindWorld = ReturnType<typeof kindWorld>;

/** A press of kind `task` with `line` as its one line, on the line's task; `fields` laid over it. Its signature is not read here. */
const pressOf = (line: Record<string, unknown>, fields: Partial<Press> = {}): Press =>
  ({ v: 1, key: `press-${String(line.key)}`, org: 'org-store', machine: 'mref-store-0000001', member: OWNER, device: 'dev-mac', kind: 'task', record: line.task, bound: null, lines: [line], bytes: [], signed: RECORDED, sig: {}, ...fields }) as unknown as Press;
/** `admit`, then the step's `stands()` and the door in that same step, as the road hands a press over. */
async function admitted(w: KindWorld, press: Press): Promise<Extract<KindAdmit, { ok: true }>> {
  const admit = await w.kind.admit(press);
  expect(admit).toMatchObject({ ok: true, target: { of: 'machine' } });
  return admit as Extract<KindAdmit, { ok: true }>;
}
async function through(w: KindWorld, press: Press): Promise<DoorAnswer> {
  const admit = await admitted(w, press);
  expect(admit.stands()).toBe(true);
  return w.kind.door(press, { recorded: RECORDED, files: new Map(), holds: () => true });
}

describe('admit (T7)', () => {
  it('takes each act from the version of the door that first takes it: a reopen at 5 and a defer at 11 are old-door, a done there is taken', async () => {
    const w = kindWorld();
    w.source.door = 5;
    expect(await w.kind.admit(pressOf(lineOf('reopen')))).toEqual({ ok: false, refusal: 'old-door', detail: 'set-6' });
    await admitted(w, pressOf(lineOf('done')));
    w.source.door = 11; // it takes a defer, and none that names its deferral (H8)
    expect(await w.kind.admit(pressOf(lineOf('defer', 't1', { until: '2027-01-05', deferral: null })))).toEqual({ ok: false, refusal: 'old-door', detail: 'set-12' });
    await admitted(w, pressOf(lineOf('reopen')));
    w.source.door = 12;
    await admitted(w, pressOf(lineOf('defer', 't1', { until: '2027-01-05', deferral: null })));
    await admitted(w, pressOf(lineOf('undefer', 't1', { deferral: 't1.2' })));
    expect(await w.kind.admit(pressOf(lineOf('undefer')))).toEqual({ ok: false, refusal: 'malformed' });
  });

  it('takes a line with files only when the door can look up a key before staging', async () => {
    const w = kindWorld();
    const picture = named('screen.png', 'a picture').named.id;
    for (const door of [1, 7, 8, 11, 12, 99]) {
      w.source.door = door;
      const press = pressOf(lineOf('done', 't1', { files: [{ id: picture, name: 'screen.png' }] }), { bytes: [picture as never] });
      if (door >= 12) await admitted(w, press);
      else expect(await w.kind.admit(press)).toEqual({ ok: false, refusal: 'old-door', detail: 'files' });
    }
  });

  it('waits while the door’s version cannot be read, and while the board cannot be read', async () => {
    const w = kindWorld();
    w.source.failing.add('doorSet');
    expect(await w.kind.admit(pressOf(lineOf('done')))).toEqual({ ok: false, wait: 'door-unknown' });
    w.source.failing.delete('doorSet');
    w.source.failing.add('whole');
    expect(await w.kind.admit(pressOf(lineOf('done')))).toEqual({ ok: false, wait: 'board-unread' });
    w.source.failing.delete('whole');
    w.records.tell('ended');
    expect(await w.kind.admit(pressOf(lineOf('done')))).toEqual({ ok: false, wait: 'board-unread' });
  });

  it('reads the board for a press that arrives before any read, and not again while nothing it was read under moved', async () => {
    const w = kindWorld();
    expect(w.source.calls.whole).toBe(0);
    expect(await through(w, pressOf(lineOf('done')))).toMatchObject({ is: 'receipt' });
    expect(w.source.calls.whole).toBe(1);
    await through(w, pressOf(lineOf('comment')));
    w.source.today = '2026-12-06'; // the date moves the engine's stamp, and not which tasks are sent
    await through(w, pressOf(lineOf('comment')));
    expect(w.source.calls.whole).toBe(1);
    w.source.replace();
    await through(w, pressOf(lineOf('comment')));
    expect(w.source.calls.whole).toBe(2);
    expect(w.source.handed).toHaveLength(4);
  });

  it('stands while nothing it read moved, and not once the door’s version, the store’s file, the enrollment or the head moved; no session moves it', async () => {
    const moves: Array<[string, (w: KindWorld) => Promise<void> | void]> = [
      [
        'the door’s version, read by a later press',
        async (w) => {
          w.source.door = 8;
          await admitted(w, pressOf(lineOf('comment')));
        },
      ],
      ['the store’s file replaced', (w) => w.source.replace()],
      ['the kind stopped', (w) => w.kind.stop()],
      ['the enrollment changed, nothing else moving', (w) => w.kind.enrollmentChanged()],
      ['a new head, the owners the same', (w) => void (w.authority.head += 1)],
    ];
    for (const [what, move] of moves) {
      const w = kindWorld();
      const admit = await admitted(w, pressOf(lineOf('done')));
      w.records.put(member(1, { state: 'working', access: 'private' }));
      w.records.put(member(3)); // a session arrived
      w.records.tell('ended'); // sminos's link: whose a task is turns on no session
      expect(admit.stands(), what).toBe(true);
      await move(w);
      expect(admit.stands(), what).toBe(false);
    }
  });
});

describe('the door’s step (T7)', () => {
  it('hands over a press for a private session’s task and for one of a session it holds no record of, and refuses one for a task never held switched-off (no-record)', async () => {
    const w = kindWorld();
    for (const task of ['t2', 't3']) expect(await through(w, pressOf(lineOf('done', task)))).toMatchObject({ is: 'receipt' });
    expect(w.source.handed).toHaveLength(2);
    expect(await through(w, pressOf(lineOf('done', 't40')))).toEqual({ is: 'refusal', refusal: 'switched-off', detail: 'no-record' });
    expect(w.source.handed).toHaveLength(2);
  });

  it('hands over a dismissal as it was signed, with the hub’s time alone beside it', async () => {
    const w = kindWorld();
    w.source.door = 12;
    const line = lineOf('dismiss', 't1', { revision: 1, text: 'merged already' });
    expect(await through(w, pressOf(line))).toMatchObject({ is: 'receipt', receipt: { act: 'dismiss' } });
    expect(w.source.handed.map((text) => JSON.parse(text) as unknown)).toEqual([{ ...line, press: { at: RECORDED } }]);
  });

  it('waits board-moved where the store’s file moved after the press was admitted, handing nothing; admitted again, the new read answers', async () => {
    const w = kindWorld();
    const press = pressOf(lineOf('done'));
    await admitted(w, press);
    w.source.replace();
    expect(await w.kind.door(press, { recorded: RECORDED, files: new Map(), holds: () => true })).toEqual({ is: 'wait', why: 'board-moved' });
    expect(w.source.calls.hand).toBe(0);
    expect(await through(w, press)).toMatchObject({ is: 'receipt' });
  });

  it('launches nothing where the store’s file, the enrollment, the head or the read-only setting moves during the hand-over’s own awaits, and waits board-moved', async () => {
    // the endpoint tells of a new enrollment before RL10's teardown moves the link: nothing else has moved at that call; a
    // head adopted meanwhile may have revoked the signer or the member's ownership, which the engine judged before the door
    const moves = [
      (w: KindWorld) => w.source.replace(),
      (w: KindWorld) => w.kind.enrollmentChanged(),
      (w: KindWorld) => void (w.authority.head += 1),
      (w: KindWorld) => void (w.authority.readOnly = true),
    ];
    for (const move of moves) {
      const w = kindWorld();
      const press = pressOf(lineOf('done'));
      const held = gate();
      w.source.handGate = held.promise;
      const answer = through(w, press);
      await until(() => w.source.calls.hand === 1, 'the hand-over begun');
      move(w);
      held.open();
      expect(await answer).toEqual({ is: 'wait', why: 'board-moved' });
      expect(w.source.handed).toEqual([]);
    }
  });

  it('launches nothing where the engine’s judgment of the press no longer holds at the launch, and waits board-moved (MAWS #1074)', async () => {
    const w = kindWorld();
    const press = pressOf(lineOf('done'));
    const held = gate();
    w.source.handGate = held.promise;
    expect((await admitted(w, press)).stands()).toBe(true);
    let judged = true; // the link's `sites` or the press's age, which only the engine holds
    const answer = w.kind.door(press, { recorded: RECORDED, files: new Map(), holds: () => judged });
    await until(() => w.source.calls.hand === 1, 'the hand-over begun');
    judged = false;
    held.open();
    expect(await answer).toEqual({ is: 'wait', why: 'board-moved' });
    expect(w.source.handed).toEqual([]);
  });
});

describe('the owners’ head (T7, the branch review)', () => {
  it('reads the board again for the next admission once the head moved, and hands its press over under the new head', async () => {
    const w = kindWorld();
    await through(w, pressOf(lineOf('done')));
    w.authority.head += 1;
    const press = pressOf(lineOf('comment'));
    expect(await through(w, press)).toMatchObject({ is: 'receipt' });
    expect(w.source.calls.whole).toBe(2);
  });
});

describe('a closed task past its lapse (T7)', () => {
  // t4 closed at the scripted reader's time; the reader stops listing it thirty days after, with no write of the store
  const CLOSED = '2026-12-01T10:00:00.000Z';
  const LAPSE = Date.parse(CLOSED) + 30 * 86_400_000;
  function lapseWorld() {
    const clock = { now: LAPSE - 60_000 };
    const w = kindWorld({ now: () => clock.now });
    w.source.tasks.push(printed(4, { asker: sid(1), state: 'done', closedAt: CLOSED }));
    return { ...w, clock };
  }

  it('does not leave the person waiting if the machine cannot keep a file', async () => {
    const w = kindWorld();
    w.source.door = w.source.set = 12;
    const id = 'c'.repeat(64);
    const line = lineOf('comment', 't1', { files: [{ id, name: 'picture.png' }] });
    const press = pressOf(line, { bytes: [id as never] });
    await admitted(w, press);
    w.source.stage = async () => ({ ok: false, why: 'full' });
    expect(await w.kind.stage!(press, new Map([[id as never, 'photo']]), () => true)).toEqual({ ok: false, refusal: 'file-missing', detail: 'full' });
  });

  it('an unkept press with a file is refused after lapse before fetching or staging; a kept verdict still stands', async () => {
    const w = lapseWorld();
    w.source.door = w.source.set = 12;
    const id = 'c'.repeat(64);
    const line = lineOf('comment', 't4', { files: [{ id, name: 'picture.png' }] });
    const press = pressOf(line, { bytes: [id as never] });
    await admitted(w, press);
    expect(await w.kind.known!(press, {})).toBeNull();
    w.clock.now = LAPSE;
    expect(await w.kind.stage!(press, new Map(), () => true)).toEqual({ ok: false, refusal: 'switched-off', detail: 'no-record' });
    expect(await w.kind.known!(press, {})).toEqual({ is: 'refusal', refusal: 'switched-off', detail: 'no-record' });
    w.source.keptAnswer = answering()(JSON.stringify(line));
    expect(await w.kind.known!(press, {})).toMatchObject({ is: 'receipt', receipt: { verdict: 'applied' } });
    expect(w.source.staged).toEqual([]);
  });

  it('hands a reopen of it to the door before its lapse, and refuses one at or after it switched-off (no-record), the store’s file unchanged', async () => {
    const w = lapseWorld();
    expect(await through(w, pressOf(lineOf('reopen', 't4')))).toMatchObject({ is: 'receipt' });
    const file = w.source.statNow();
    w.clock.now = LAPSE;
    expect(await through(w, pressOf(lineOf('reopen', 't4')))).toEqual({ is: 'refusal', refusal: 'switched-off', detail: 'no-record' });
    expect(w.source.statNow()).toBe(file);
    expect(w.source.handed).toHaveLength(1);
    expect(await through(w, pressOf(lineOf('done', 't1')))).toMatchObject({ is: 'receipt' }); // an open task has no lapse
  });

  it('launches nothing where its lapse passes during the hand-over’s own awaits; admitted again, it is refused', async () => {
    const w = lapseWorld();
    const press = pressOf(lineOf('reopen', 't4'));
    const held = gate();
    w.source.handGate = held.promise;
    const answer = through(w, press);
    await until(() => w.source.calls.hand === 1, 'the hand-over begun');
    w.clock.now = LAPSE;
    held.open();
    expect(await answer).toEqual({ is: 'wait', why: 'board-moved' });
    w.source.handGate = null;
    expect(await through(w, press)).toEqual({ is: 'refusal', refusal: 'switched-off', detail: 'no-record' });
    expect(w.source.handed).toEqual([]);
  });
});

describe('what the door’s run comes to (T9)', () => {
  const rows: Array<[string, (line: Line) => TaskHanded, DoorAnswer]> = [
    ['exit 0 and nothing printed', () => ({ ran: true, code: 0, printed: [] }), { is: 'wait', why: 'door-unread' }],
    ['exit 0 and an object under another key', (line) => ({ ran: true, code: 0, printed: [verdictFor({ ...line, key: lineKey() })] }), { is: 'wait', why: 'door-unread' }],
    ['exit 2', () => ({ ran: true, code: 2, printed: [] }), { is: 'refusal', refusal: 'malformed', detail: 'door-shape' }],
    ['exit 75', () => ({ ran: true, code: 75, printed: [] }), { is: 'wait', why: 'door-failed' }],
    ['the command could not be found or started', () => ({ ran: false, why: 'failed' }), { is: 'wait', why: 'door-unavailable' }],
    ['not started: the look failed, or another sminos home', () => ({ ran: false, why: 'moved' }), { is: 'wait', why: 'board-moved' }],
  ];
  for (const [what, run, expected] of rows) {
    it(`${what}: ${expected.is === 'wait' ? expected.why : expected.is}`, async () => {
      const w = kindWorld();
      const line = lineOf('done');
      w.source.handAnswer = () => run(line);
      expect(await through(w, pressOf(line))).toEqual(expected);
    });
  }

  it('tells its own watch after an applied verdict, and not after another', async () => {
    const w = kindWorld();
    let told = 0;
    w.kind.watch(() => (told += 1));
    w.source.handAnswer = answering({ verdict: 'stale' });
    await through(w, pressOf(lineOf('done')));
    expect(told).toBe(0);
    w.source.handAnswer = answering();
    await through(w, pressOf(lineOf('done')));
    expect(told).toBe(1);
  });
});

describe('doorText (T7)', () => {
  it('is the line as JSON, one line, whatever it carries; to a door of before the set’s version 12, nothing beside it', () => {
    const line = lineOf('comment', 't1', { text: 'two\nlines\r ', wake: false });
    for (const set of [1, 7, 11]) expect(doorText(line, RECORDED, set)).toBe(JSON.stringify(line));
    expect(doorText(line, RECORDED, 12)).not.toMatch(/[\r\n]/);
  });

  // H8's T7: the pin's own pressed lines, byte for byte, from the line a page signed and the hub's time
  it('says from the set’s version 12 when the act was pressed, last, as the pin writes it', () => {
    const pressed = doorSteps().flatMap((name) => boardStep(name).stdin!.split('\n').filter((text) => text.includes('"press":')));
    expect(pressed.length).toBeGreaterThan(8);
    for (const text of pressed) {
      const { press, ...line } = JSON.parse(text) as { press: { at: string }; [field: string]: unknown };
      expect(doorText(line as Line, press.at, 12)).toBe(text);
      expect(doorText(line as Line, press.at, 13)).toBe(text);
    }
  });
});

// ── through the engine ────────────────────────────────────────────────────────────────────────────────────────────

const receipt = (fate: PressFate | undefined) => (fate !== undefined && 'receipt' in fate ? fate.receipt : undefined);

/** The machine of store-press-rig.ts given the board's kind over a scripted source: t1 (sid 1, listed), t2 (sid 2, private), t3 (a session not held). */
async function taskWorld() {
  const source = new FakeTaskSource();
  const records = new FakeRecords();
  const w = await pressWorld(cleanups, {
    make: (root): StoreKind => {
      const dir = join(root, 'task-files');
      fs.mkdirSync(dir, { recursive: true });
      const kind = taskKind({ source, on: true, timing: { linkWaitMs: 100 }, records, machineOwners: () => ({ owners: Promise.resolve([SIGNER_OWNER]), stands: () => true }), readOnly: () => false, scratch: () => dir, now: Date.now, log: () => {}, hubReads: () => true });
      cleanups.push(() => kind.stop());
      kind.start();
      return kind;
    },
  });
  records.put(member(1));
  records.put(member(2, { access: 'private' }));
  records.link();
  source.tasks = [printed(1, { asker: sid(1) }), printed(2, { asker: sid(2) }), printed(3, { asker: sid(9) })];
  source.handAnswer = answering();
  /** A press of the owner's Mac of `line`, on its task. */
  const press = (line: Line) => w.press({ record: line.task, lines: [line] });
  /** The same, from the other member's Mac: listed, and no owner of the machine. */
  const byOther = (line: Line) => w.byOther({ record: line.task, lines: [line] });
  return { ...w, source, records, pressLine: press, otherLine: byOther };
}

describe('through the engine: clause 4, and 13 on the kind’s side', () => {
  it('asks what the door kept before fetching, then hands it only the bytes its line named; a duplicate needs no file', async () => {
    const w = await taskWorld();
    w.source.door = w.source.set = 12;
    const id = w.hub.upload('the picture');
    const line = lineOf('done', 't1', { files: [{ id, name: 'proof.png' }] });
    const send = () => w.press({ bytes: [id], lines: [line] });
    const first = await send();
    const daemon = w.start();
    daemon.connect();
    await until(() => answered(w.fate(first.key)), 'the picture arrives');
    expect(receipt(w.fate(first.key))).toEqual(verdictFor(line));
    expect(w.source.staged.map(bytes => bytes.toString())).toEqual(['the picture']);
    expect(w.source.handed.map(text => JSON.parse(text))).toMatchObject([{ ...line, press: { at: expect.any(String) } }]);
    w.source.keptAnswer = answering()(JSON.stringify(line));
    await daemon.idle();
    daemon.drop();
    const next = await send();
    daemon.connect();
    await until(() => answered(w.fate(next.key)), 'the door already knew the line');
    expect(receipt(w.fate(next.key))).toEqual(verdictFor(line));
    expect(w.hub.calls('bytes-get')).toHaveLength(1);
    expect(w.source.handed).toHaveLength(1);
    expect(w.source.staged).toHaveLength(1);
  });

  it('does not stage a picture for another member or when the door cannot say if it already ran', async () => {
    const w = await taskWorld();
    w.source.door = w.source.set = 12;
    const id = w.hub.upload('the picture');
    const line = lineOf('done', 't1', { files: [{ id, name: 'proof.png' }] });
    const refused = await w.byOther({ bytes: [id], lines: [line] });
    const daemon = w.start();
    daemon.connect();
    await until(() => answered(w.fate(refused.key)), 'the stranger was refused');
    expect(w.fate(refused.key)).toMatchObject({ refusal: 'not-theirs' });
    w.source.keptAnswer = { ran: false, why: 'unavailable' };
    await daemon.idle();
    daemon.drop();
    const asked = await w.press({ bytes: [id], lines: [line] });
    daemon.connect();
    await until(() => w.source.lookups.length > 0, 'the door was asked');
    expect(answered(w.fate(asked.key))).toBe(false);
    expect(w.hub.calls('bytes-get')).toHaveLength(0);
    expect(w.source.handed).toHaveLength(0);
  });

  it('hands a done with a note to the door once and answers the press with its verdict word for word, told among it (clause 4)', async () => {
    const w = await taskWorld();
    const line = lineOf('done', 't1', { text: 'logged in with account B', wake: null });
    const { key } = await w.pressLine(line);
    w.start().connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual(verdictFor(line));
    expect(receipt(w.fate(key))).toMatchObject({ told: 'next-start' });
    expect(w.source.handed).toEqual([JSON.stringify(line)]);
  });

  it('answers a defer whose day is past with the door’s refused until-past, as the receipt it is (13, the kind’s side), the line given the time the hub recorded it', async () => {
    // the line and the refusal as the board's door at version 12 writes them (the Task Board's B8, §38; H8's T7)
    const w = await taskWorld();
    w.source.door = 12;
    const line = lineOf('defer', 't1', { text: 'after the release', until: '2026-12-01', wake: null, deferral: null });
    const refused = { v: 1, key: line.key, act: 'defer', verdict: 'refused', reason: 'until-past' };
    w.source.handAnswer = { ran: true, code: 0, printed: [refused] };
    const { key } = await w.pressLine(line);
    w.start().connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    const [handed] = w.source.handed.map((text) => JSON.parse(text) as { press: { at: string } });
    expect(w.source.handed).toEqual([`{"v":1,"key":"${line.key}","act":"defer","task":"t1","revision":1,"text":"after the release","until":"2026-12-01","wake":null,"deferral":null,"press":{"at":"${handed!.press.at}"}}`]);
    expect(new Date(handed!.press.at).toISOString()).toBe(handed!.press.at);
    expect(receipt(w.fate(key))).toEqual(refused);
  });
});

describe('through the engine: clause 8, whose', () => {
  it('answers another member’s press not-theirs alike for a listed session’s task, a private one’s, an unheld one’s and one never held', async () => {
    const w = await taskWorld();
    const keys = await Promise.all(['t1', 't2', 't3', 't40'].map(async (task) => (await w.otherLine(lineOf('done', task))).key));
    w.start().connect();
    await until(() => keys.every((key) => answered(w.fate(key))), 'the presses answered');
    const fates = keys.map((key) => {
      const { refusal: refused, detail, state } = w.fate(key) as Extract<PressFate, { refusal: string }>;
      return { state, refusal: refused, detail };
    });
    expect(fates[0]).toEqual({ state: 'answered', refusal: 'not-theirs', detail: 'machine' });
    for (const fate of fates) expect(fate).toEqual(fates[0]);
    expect(w.source.calls.hand).toBe(0);
  });
});
