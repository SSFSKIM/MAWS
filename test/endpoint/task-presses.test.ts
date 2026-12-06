// The board's kind taking a press that brings no file (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T7 to
// T9; M4: what a double can show of clauses 4 to 8, and the kind's side of 13). First the kind by itself, over the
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
import { TASK_KIND } from '@shared/task-store/records';
import { doorText, taskKind, type TaskKind } from '../../src/endpoint/tasks/kind';
import { FakeRecords, member, OWNER, sid } from './fleet-support';
import { answered, pressWorld, SIGNER_OWNER } from './store-press-rig';
import { scratch, until } from './store-rig';
import { FakeTaskSource, gate, named, printed } from './task-source';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const KEY = new Uint8Array(32).fill(7);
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

/** A kind over a scripted source and the endpoint's records, linked: sid(1) listed, sid(2) private; t1 sent, t2 private, t3 unheld. */
function kindWorld(options: { on?: boolean; now?: () => number } = {}) {
  const source = new FakeTaskSource();
  const records = new FakeRecords();
  const lines: string[] = [];
  /** The org's head the owners are read under (a new one is a number more) and the read-only setting. */
  const authority = { head: 0, readOnly: false };
  const dir = scratch(cleanups as Array<() => void>, 'maws-task-press-');
  const kind = taskKind({ source, on: options.on ?? true, timing: { linkWaitMs: 50 }, records, machineOwners: () => {
      const head = authority.head;
      return { owners: Promise.resolve([OWNER]), stands: () => authority.head === head };
    },
    readOnly: () => authority.readOnly,
    scratch: () => dir, noticeKey: () => KEY, now: options.now ?? Date.now, log: (line) => void lines.push(line), hubReads: () => true });
  cleanups.push(() => kind.stop());
  kind.start();
  records.put(member(1));
  records.put(member(2, { access: 'private' }));
  records.link();
  source.tasks = [printed(1, { asker: sid(1) }), printed(2, { asker: sid(2) }), printed(3, { asker: sid(9) })];
  source.handAnswer = answering();
  return { source, records, kind, lines, authority };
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
  it('refuses a kind that is off switched-off, asking its source for nothing', async () => {
    const w = kindWorld({ on: false });
    expect(await w.kind.admit(pressOf(lineOf('done')))).toEqual({ ok: false, refusal: 'switched-off' });
    expect(Object.values(w.source.calls).every((n) => n === 0)).toBe(true);
  });

  it('refuses malformed a press of two lines, with a bound, with no record, for another task, of a `tell`, and whose files are not its bytes', async () => {
    const w = kindWorld();
    const picture = named('screen.png', 'a picture').named.id;
    const cases: Press[] = [
      pressOf(lineOf('done'), { lines: [lineOf('done'), lineOf('comment')] }),
      pressOf(lineOf('done'), { bound: { revision: 1 } }),
      pressOf(lineOf('done'), { record: null }),
      pressOf(lineOf('done', 't2'), { record: 't1' }),
      pressOf(lineOf('tell', 't1', { keys: [], session: sid(1) })),
      pressOf(lineOf('shown', 't1', { keys: [], session: sid(1) })),
      pressOf(lineOf('done', 't1', { key: 'not-a-uuid' })),
      pressOf(lineOf('done', 't1', { files: [{ id: picture, name: 'screen.png' }] })),
      pressOf(lineOf('done'), { bytes: [picture as never] }),
    ];
    for (const press of cases) expect(await w.kind.admit(press)).toEqual({ ok: false, refusal: 'malformed' });
    expect(w.source.calls.doorSet).toBe(0);
  });

  it('takes each act from the version of the door that first takes it: a reopen at 5 and a defer at 7 are old-door, a done there is taken', async () => {
    const w = kindWorld();
    w.source.door = 5;
    expect(await w.kind.admit(pressOf(lineOf('reopen')))).toEqual({ ok: false, refusal: 'old-door', detail: 'set-6' });
    await admitted(w, pressOf(lineOf('done')));
    w.source.door = 7;
    expect(await w.kind.admit(pressOf(lineOf('defer', 't1', { until: '2027-01-05' })))).toEqual({ ok: false, refusal: 'old-door', detail: 'set-8' });
    await admitted(w, pressOf(lineOf('reopen')));
    w.source.door = 8;
    await admitted(w, pressOf(lineOf('defer', 't1', { until: '2027-01-05' })));
    await admitted(w, pressOf(lineOf('undefer')));
  });

  it('refuses a line that names files old-door (files) at every version of the door', async () => {
    const w = kindWorld();
    const picture = named('screen.png', 'a picture').named.id;
    for (const door of [1, 7, 8, 99, null]) {
      w.source.door = door;
      const press = pressOf(lineOf('done', 't1', { files: [{ id: picture, name: 'screen.png' }] }), { bytes: [picture as never] });
      expect(await w.kind.admit(press)).toEqual({ ok: false, refusal: 'old-door', detail: 'files' });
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

  it('answers alike whether or not the board holds the task: a sent one, a private one, an unheld one and one never held', async () => {
    const w = kindWorld();
    for (const task of ['t1', 't2', 't3', 't40']) await admitted(w, pressOf(lineOf('done', task)));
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

  it('stands while nothing it read moved, and not once the door’s version, a session, the store’s file or the link moved', async () => {
    const moves: Array<[string, (w: KindWorld) => Promise<void> | void]> = [
      [
        'the door’s version, read by a later press',
        async (w) => {
          w.source.door = 8;
          await admitted(w, pressOf(lineOf('comment')));
        },
      ],
      ['a session turned private', (w) => w.records.put(member(1, { access: 'private' }))],
      ['a session arrived', (w) => w.records.put(member(3))],
      ['the store’s file replaced', (w) => w.source.replace()],
      ['the link ended', (w) => w.records.tell('ended')],
      ['the kind stopped', (w) => w.kind.stop()],
      ['the enrollment changed, nothing else moving', (w) => w.kind.enrollmentChanged()],
      ['a new head, the owners the same', (w) => void (w.authority.head += 1)],
    ];
    for (const [what, move] of moves) {
      const w = kindWorld();
      const admit = await admitted(w, pressOf(lineOf('done')));
      w.records.put(member(1, { state: 'working' })); // work and waiting move nothing
      expect(admit.stands(), what).toBe(true);
      await move(w);
      expect(admit.stands(), what).toBe(false);
    }
  });
});

describe('the door’s step (T7)', () => {
  it('hands the line to the door once, as the press’s line written as one line, and answers the door’s verdict as it printed it', async () => {
    const w = kindWorld();
    const line = lineOf('done', 't1', { text: 'logged in with account B\nand out again', wake: null });
    const press = pressOf(line);
    const answer = await through(w, press);
    expect(answer).toEqual({ is: 'receipt', receipt: verdictFor(line) });
    expect(w.source.handed).toEqual([JSON.stringify(line)]);
    expect(w.source.handed[0]).not.toContain('\n');
  });

  it('refuses switched-off (no-record) a press for a private task, one of a session it holds no record of, and one for a task never held, handing nothing', async () => {
    const w = kindWorld();
    for (const task of ['t2', 't3', 't40']) expect(await through(w, pressOf(lineOf('done', task)))).toEqual({ is: 'refusal', refusal: 'switched-off', detail: 'no-record' });
    expect(w.source.handed).toEqual([]);
    expect(w.source.calls.hand).toBe(0);
  });

  it('waits board-moved where a session, the store’s file or the link moved after the press was admitted, handing nothing; admitted again, the new read answers', async () => {
    const moves: Array<[string, (w: KindWorld) => void]> = [
      ['a session turned private', (w) => w.records.put(member(1, { access: 'private' }))],
      ['the store’s file replaced', (w) => w.source.replace()],
      ['the link ended and came back', (w) => (w.records.tell('ended'), w.records.link())],
    ];
    for (const [what, move] of moves) {
      const w = kindWorld();
      const press = pressOf(lineOf('done'));
      await admitted(w, press);
      move(w);
      expect(await w.kind.door(press, { recorded: RECORDED, files: new Map(), holds: () => true }), what).toEqual({ is: 'wait', why: 'board-moved' });
      expect(w.source.calls.hand, what).toBe(0);
      const again = await through(w, press);
      if (what === 'a session turned private') expect(again).toEqual({ is: 'refusal', refusal: 'switched-off', detail: 'no-record' });
      else expect(again, what).toMatchObject({ is: 'receipt' });
    }
  });

  it('launches nothing where a session, the store’s file, the enrollment, the head or the read-only setting moves during the hand-over’s own awaits, and waits board-moved', async () => {
    // the endpoint tells of a new enrollment before RL10's teardown moves the link: nothing else has moved at that call; a
    // head adopted meanwhile may have revoked the signer or the member's ownership, which the engine judged before the door
    const moves = [
      (w: KindWorld) => w.records.put(member(1, { access: 'private' })),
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

  it('waits board-moved at the door’s step where the head moved after the press was admitted', async () => {
    const w = kindWorld();
    const press = pressOf(lineOf('done'));
    await admitted(w, press);
    w.authority.head += 1;
    expect(await w.kind.door(press, { recorded: RECORDED, files: new Map(), holds: () => true })).toEqual({ is: 'wait', why: 'board-moved' });
    expect(w.source.calls.hand).toBe(0);
  });
});

describe('every author (T4)', () => {
  it('refuses an owner’s press switched-off (no-record) for a task a private session commented on, handing nothing', async () => {
    const w = kindWorld();
    const by = { agent: null, alias: null, session: sid(2) };
    w.source.tasks.push(printed(4, { asker: sid(1), comments: [{ n: 1, seq: 11, by, at: RECORDED, text: 'a private session’s words', outcome: null, files: [] }] }));
    expect(await through(w, pressOf(lineOf('done', 't4')))).toEqual({ is: 'refusal', refusal: 'switched-off', detail: 'no-record' });
    expect(w.source.calls.hand).toBe(0);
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
  const rows: Array<[string, TaskHanded | ((line: Line) => TaskHanded), DoorAnswer]> = [
    ['exit 0 and one object under the line’s key: a receipt, that object', (line) => ({ ran: true, code: 0, printed: [verdictFor(line, { verdict: 'stale', revision: 3, state: 'open' })] }), { is: 'receipt', receipt: {} }],
    ['exit 0 and nothing printed', { ran: true, code: 0, printed: [] }, { is: 'wait', why: 'door-unread' }],
    ['exit 0 and an object under another key', (line) => ({ ran: true, code: 0, printed: [verdictFor({ ...line, key: lineKey() })] }), { is: 'wait', why: 'door-unread' }],
    ['exit 0 and two objects', (line) => ({ ran: true, code: 0, printed: [verdictFor(line), verdictFor(line)] }), { is: 'wait', why: 'door-unread' }],
    ['exit 2', { ran: true, code: 2, printed: [] }, { is: 'refusal', refusal: 'malformed', detail: 'door-shape' }],
    ['exit 75', { ran: true, code: 75, printed: [] }, { is: 'wait', why: 'door-failed' }],
    ['no answer in time', { ran: true, code: null, printed: [] }, { is: 'wait', why: 'door-failed' }],
    ['exit 1', { ran: true, code: 1, printed: [] }, { is: 'wait', why: 'door-failed' }],
    ['exit 3', { ran: true, code: 3, printed: [] }, { is: 'wait', why: 'door-failed' }],
    ['exit 9', { ran: true, code: 9, printed: [] }, { is: 'wait', why: 'door-failed' }],
    ['the command could not be found or started', { ran: false, why: 'failed' }, { is: 'wait', why: 'door-unavailable' }],
    ['not started: the look failed, or another sminos home', { ran: false, why: 'moved' }, { is: 'wait', why: 'board-moved' }],
  ];
  for (const [what, run, expected] of rows) {
    it(`${what}: ${expected.is === 'wait' ? expected.why : expected.is}`, async () => {
      const w = kindWorld();
      const line = lineOf('done');
      w.source.handAnswer = typeof run === 'function' ? () => run(line) : run;
      const answer = await through(w, pressOf(line));
      if (expected.is === 'receipt') expect(answer).toEqual({ is: 'receipt', receipt: verdictFor(line, { verdict: 'stale', revision: 3, state: 'open' }) });
      else expect(answer).toEqual(expected);
    });
  }

  it('logs exit 3 once a press, with its key and nothing of the line', async () => {
    const w = kindWorld();
    w.source.handAnswer = { ran: true, code: 3, printed: [] };
    const line = lineOf('done', 't1', { text: 'words of the owner' });
    const press = pressOf(line);
    await through(w, press);
    await through(w, press);
    const logged = w.lines.filter((l) => l.includes('exit 3'));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain(press.key);
    expect(w.lines.join('\n')).not.toContain('words of the owner');
  });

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
  it('is the line as JSON, one line, whatever it carries; the recorded time and the door’s version are not used before M7', () => {
    const line = lineOf('comment', 't1', { text: 'two\nlines\r ', wake: false });
    expect(doorText(line, RECORDED, 7)).toBe(JSON.stringify(line));
    expect(doorText(line, '2027-01-01T00:00:00.000Z', 99)).toBe(doorText(line, RECORDED, 1));
    expect(doorText(line, RECORDED, 7)).not.toMatch(/[\r\n]/);
  });
});

// ── through the engine ────────────────────────────────────────────────────────────────────────────────────────────

const receipt = (fate: PressFate | undefined) => (fate !== undefined && 'receipt' in fate ? fate.receipt : undefined);
const refusal = (fate: PressFate | undefined) => (fate !== undefined && 'refusal' in fate ? { refusal: fate.refusal, ...(fate.detail === undefined ? {} : { detail: fate.detail }) } : fate);

/** The machine of store-press-rig.ts given the board's kind over a scripted source: t1 sent (sid 1), t2 private (sid 2), t3 unheld. */
async function taskWorld() {
  const source = new FakeTaskSource();
  const records = new FakeRecords();
  const logs: string[] = [];
  let made: () => TaskKind = () => {
    throw new Error('no world yet');
  };
  /** The kind the engine holds now; `restart` replaces it with a new one, as a daemon's restart makes one. */
  let current: TaskKind | null = null;
  const of = (): TaskKind => current!;
  const w = await pressWorld(cleanups, {
    make: (root): StoreKind => {
      const dir = join(root, 'task-files');
      fs.mkdirSync(dir, { recursive: true });
      made = () => taskKind({ source, on: true, timing: { linkWaitMs: 100 }, records, machineOwners: () => ({ owners: Promise.resolve([SIGNER_OWNER]), stands: () => true }), readOnly: () => false, scratch: () => dir, noticeKey: () => KEY, now: Date.now, log: (line) => void logs.push(line), hubReads: () => true });
      return { name: TASK_KIND, form: 'whole', stamp: () => of().stamp(), watch: (changed) => of().watch(changed), read: () => of().read(), stub: (record) => of().stub(record), open: (sha256) => of().open(sha256), admit: (p) => of().admit(p), door: (p, ctx) => of().door(p, ctx) };
    },
  });
  const restart = () => {
    current?.stop();
    current = made();
    current.start();
  };
  restart();
  cleanups.push(() => current?.stop());
  records.put(member(1));
  records.put(member(2, { access: 'private' }));
  records.link();
  source.tasks = [printed(1, { asker: sid(1) }), printed(2, { asker: sid(2) }), printed(3, { asker: sid(9) })];
  source.handAnswer = answering();
  /** A press of the owner's Mac of `line`, on its task. */
  const press = (line: Line) => w.press({ record: line.task, lines: [line] });
  /** The same, from the other member's Mac: listed, and no owner of the machine. */
  const byOther = (line: Line) => w.byOther({ record: line.task, lines: [line] });
  return { ...w, source, records, logs, restart, pressLine: press, otherLine: byOther };
}

describe('through the engine: clauses 4 to 7', () => {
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

  it('hands the same press again, after its answer was lost, as the same text, and answers it with the second verdict (clause 5)', async () => {
    const w = await taskWorld();
    const line = lineOf('done', 't1', { text: 'logged in' });
    let runs = 0;
    w.source.handAnswer = (text) => ({ ran: true, code: 0, printed: [verdictFor(JSON.parse(text) as Line, { run: ++runs })] });
    const { key } = await w.pressLine(line);
    const d = w.start({ answeredFaults: { writes: 1 }, timing: { pressRetry: { firstMs: 60_000, capMs: 60_000 } } });
    d.connect();
    await until(() => w.source.handed.length === 1, 'the door run');
    await d.idle();
    expect(w.fate(key)).toEqual({ key, state: 'handed' }); // its answer not recorded, so not sent
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(w.source.handed).toEqual([JSON.stringify(line), JSON.stringify(line)]);
    expect(receipt(w.fate(key))).toEqual(verdictFor(line, { run: 2 }));
  });

  it('answers a stale done with the door’s stale verdict, as the receipt it is (clause 6)', async () => {
    const w = await taskWorld();
    w.source.handAnswer = answering({ verdict: 'stale', revision: 3, state: 'open', outcome: undefined, told: undefined });
    const line = lineOf('done');
    const { key } = await w.pressLine(line);
    w.start().connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual(JSON.parse(JSON.stringify(verdictFor(line, { verdict: 'stale', revision: 3, state: 'open', outcome: undefined, told: undefined }))));
  });

  it('hands a reopen of a closed task to the door and answers its verdict (clause 7)', async () => {
    const w = await taskWorld();
    w.source.tasks[0] = printed(1, { asker: sid(1), state: 'done' });
    w.source.handAnswer = answering({ state: 'open', outcome: undefined, told: undefined });
    const line = lineOf('reopen', 't1', { text: 'the console still asks for a login' });
    const { key } = await w.pressLine(line);
    w.start().connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toMatchObject({ act: 'reopen', verdict: 'applied', state: 'open' });
    expect(w.source.handed).toEqual([JSON.stringify(line)]);
  });

  it('answers a defer whose day is past with the door’s refused until-past, as the receipt it is (13, the kind’s side)', async () => {
    // the line and the refusal as the board's door at version 8 writes them (the Task Board's B8, §38)
    const w = await taskWorld();
    w.source.door = 8;
    const line = lineOf('defer', 't1', { text: 'after the release', until: '2026-12-01', wake: null });
    const refused = { v: 1, key: line.key, act: 'defer', verdict: 'refused', reason: 'until-past' };
    w.source.handAnswer = { ran: true, code: 0, printed: [refused] };
    const { key } = await w.pressLine(line);
    w.start().connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(w.source.handed).toEqual([`{"v":1,"key":"${line.key}","act":"defer","task":"t1","revision":1,"text":"after the release","until":"2026-12-01","wake":null}`]);
    expect(receipt(w.fate(key))).toEqual(refused);
  });
});

describe('through the engine: a restart', () => {
  it('answers a press arriving at an engine restarted over its kept list, the new kind holding no ids, from a read made for it', async () => {
    const w = await taskWorld();
    const first = w.start();
    first.connect();
    await until(() => w.hub.records(TASK_KIND).length === 1, 'the list held');
    await first.idle();
    first.drop();
    await first.stop();
    w.restart();
    w.records.link(); // sminos restates its sessions to the new daemon
    const [reads, lists] = [w.source.calls.whole, w.hub.calls('list').length];
    const line = lineOf('done');
    const { key } = await w.pressLine(line);
    const second = w.start();
    second.connect();
    await until(() => answered(w.fate(key)) && w.hub.calls('list').length > lists, 'the press answered and the kept list sent');
    await second.idle();
    expect(receipt(w.fate(key))).toEqual(verdictFor(line));
    expect(w.source.handed).toEqual([JSON.stringify(line)]);
    // the engine sent its kept list and read nothing: the one read is the one admit made for the press
    expect(w.source.calls.whole).toBe(reads + 1);
  });
});

describe('through the engine: clause 8, private and whose', () => {
  it('answers an owner’s press for a private task, an unheld one and one never held switched-off (no-record), handing the door nothing', async () => {
    const w = await taskWorld();
    const keys = await Promise.all(['t2', 't3', 't40'].map(async (task) => (await w.pressLine(lineOf('done', task))).key));
    w.start().connect();
    await until(() => keys.every((key) => answered(w.fate(key))), 'the presses answered');
    for (const key of keys) expect(refusal(w.fate(key))).toEqual({ refusal: 'switched-off', detail: 'no-record' });
    expect(w.source.calls.hand).toBe(0);
  });

  it('answers another member’s press not-theirs alike for a sent task, a private one, an unheld one and one never held', async () => {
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

  for (const move of ['private', 'replaced'] as const) {
    it(`waits a press whose ${move === 'private' ? 'session turns private' : 'store’s file is replaced'} during the hand-over, admits it again, and answers it by the new read`, async () => {
      const w = await taskWorld();
      const held = gate();
      w.source.handGate = held.promise;
      const { key } = await w.pressLine(lineOf('done'));
      w.start().connect();
      await until(() => w.source.calls.hand === 1, 'the hand-over begun');
      if (move === 'private') w.records.put(member(1, { access: 'private' }));
      else w.source.replace();
      w.source.handGate = null;
      held.open();
      await until(() => answered(w.fate(key)), 'the press answered');
      if (move === 'private') expect(refusal(w.fate(key))).toEqual({ refusal: 'switched-off', detail: 'no-record' });
      else expect(receipt(w.fate(key))).toMatchObject({ verdict: 'applied' });
      // the first hand-over launched nothing; the second, made on the new read, ran where the task is still sent
      expect([w.source.calls.hand, w.source.handed.length]).toEqual(move === 'private' ? [1, 0] : [2, 1]);
    });
  }

  it('answers a press applied while its task was sent with its receipt, after the session turned private before the hub confirmed it', async () => {
    const w = await taskWorld();
    const line = lineOf('done');
    const { key } = await w.pressLine(line);
    w.hub.fault('answers', 'drop');
    const d = w.start({ timing: { answerRetry: { firstMs: 60_000, capMs: 60_000 } } });
    d.connect();
    await until(() => w.source.handed.length === 1 && w.hub.calls('answers').length === 1, 'the door run and its answer lost');
    await d.idle();
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    w.records.put(member(1, { access: 'private' }));
    d.drop();
    d.connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual(verdictFor(line));
    expect(w.source.handed).toHaveLength(1);
  });
});
