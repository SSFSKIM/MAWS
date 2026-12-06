// The spine's watch of the board (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §17, Q2, Q4; M1's
// Proves): it follows the store's stamp by a poll on the tests' clock whatever read is under way, reads the board through
// B2's real service over the board's stand-in (test/support/fake-sminos-board.mjs) when the stamp moves and at each idle
// interval, keeps the last snapshot, and tells the windows once for every state that differs from the last it told, the
// store's `seq` included. No file event is waited on: nothing moves here but the clock this suite advances.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BoardState } from '@shared/ipc/schema/task-board';
import type { BoardRead, BoardSnapshot } from '@shared/task-board/model';
import { FAKE_SMINOS_BOARD, TASK_BOARD_FIXTURES, boardStep, heardCalls, seedStore, stageStep } from '../../../test/support/task-board-records';
import { createTaskBoardService, type TaskBoardService } from './service';
import { BOARD_WATCH, watchBoard, type BoardWatch } from './watch';

const ASKER = '5eed0000-0000-4000-8000-0000000000a1'; // the asker of every task in the pin's steps used here
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const scratch: string[] = [];
const watches: BoardWatch[] = [];
const services: TaskBoardService[] = [];
afterEach(() => {
  for (const watch of watches.splice(0)) watch.stop();
  for (const service of services.splice(0)) service.stop();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** The tests' clock: each `every` is a timer that fires only as `advance` moves the time past it. */
function manualClock() {
  let now = 0;
  const timers = new Set<{ ms: number; run: () => void; next: number }>();
  return {
    now: () => now,
    every(ms: number, run: () => void) {
      const timer = { ms, run, next: now + ms };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
    advance(ms: number) {
      const until = now + ms;
      for (;;) {
        const due = [...timers].filter((timer) => timer.next <= until).sort((a, b) => a.next - b.next)[0];
        if (due === undefined) break;
        now = due.next;
        due.next += due.ms;
        due.run();
      }
      now = until;
    },
    timers: () => timers.size,
  };
}

interface Scene {
  home: string;
  heard: string;
  targets: string;
  service: ReturnType<typeof createTaskBoardService>;
  watch: BoardWatch;
  clock: ReturnType<typeof manualClock>;
  emitted: BoardState[];
  reads: (BoardSnapshot | null)[];
  stamps: number;
}

// A watch over the real service, the stand-in named in MAWS_SMINOS_CLI, a scratch sminos home seeded by `seed`
function scene({ seed, on = true, wakes = () => false, targets = {} }: { seed?: (home: string) => void; on?: boolean; wakes?: () => boolean; targets?: Record<string, unknown> } = {}): Scene {
  const dir = mkdtempSync(join(tmpdir(), 'maws-board-watch-'));
  scratch.push(dir);
  const home = join(dir, 'sminos');
  mkdirSync(home);
  const heard = join(dir, 'heard.jsonl');
  const targetsFile = join(dir, 'targets.json');
  writeFileSync(targetsFile, JSON.stringify(targets));
  seed?.(home);
  const service = createTaskBoardService({
    home: Promise.resolve(home),
    shell: Promise.resolve({ PATH: process.env.PATH ?? '', MAWS_SMINOS_CLI: FAKE_SMINOS_BOARD, FAKE_SMINOS_BOARD_HEARD: heard, FAKE_SMINOS_TARGETS: targetsFile }),
    env: {},
    configHome: Promise.resolve(join(dir, 'no-config')),
    copies: join(dir, 'copies'),
    locate: { underTest: true },
  });
  services.push(service);
  const clock = manualClock();
  const emitted: BoardState[] = [];
  const at = { home, heard, targets: targetsFile, service, clock, emitted, reads: [] as (BoardSnapshot | null)[], stamps: 0 } as Scene;
  const watch = watchBoard({ service, home: Promise.resolve(home), on: Promise.resolve(on), wakes, emit: (state) => void emitted.push(state), clock });
  watch.onRead((snapshot) => void at.reads.push(snapshot));
  watch.onStamp(() => void (at.stamps += 1));
  watches.push(watch);
  at.watch = watch;
  return at;
}

const boardRuns = (at: Scene) => heardCalls(at.heard).filter((call) => call.argv[0] === 'task');
const readsReach = (at: Scene, n: number) => vi.waitFor(() => expect(at.reads).toHaveLength(n), { timeout: 10_000, interval: 5 });
/** The store replaced whole, as the door writes it, by a step's side. */
const replaceStore = (at: Scene, step: string, side: 'before' | 'after' = 'after') => {
  const next = join(at.home, 'tasks', 'state.json.next');
  mkdirSync(join(at.home, 'tasks'), { recursive: true });
  copyFileSync(join(TASK_BOARD_FIXTURES, step, side, 'tasks', 'state.json'), next);
  renameSync(next, join(at.home, 'tasks', 'state.json'));
};
const state = (seq: number | null, counts: { open: number; blocking: number } | null, why: string | null = null, wakesMaws = false): BoardState => ({ on: true, seq, counts, why, wakesMaws }) as BoardState;
/** What the windows are told once the switch answers on, before any read: on, no `seq`, no counts. */
const ON = state(null, null);
/** What the stand-in prints for `task list --json` over the home as it stands. */
const printed = (at: Scene): unknown => {
  const ran = spawnSync(process.execPath, [FAKE_SMINOS_BOARD, 'task', 'list', '--json'], { env: { PATH: process.env.PATH ?? '', SMINOS_HOME: at.home, FAKE_SMINOS_TARGETS: at.targets }, encoding: 'utf8' });
  return JSON.parse(ran.stdout) as unknown;
};

describe('the watch’s timing', () => {
  it('polls the stamp every 500 ms and reads again every 30 s', () => {
    expect(BOARD_WATCH).toEqual({ stampMs: 500, idleMs: 30_000 });
  });
});

describe('the watch, on', { timeout: 30_000 }, () => {
  it('reads at its start and keeps the snapshot the command prints; the state’s counts are its open and open blocking tasks, a task whose target has ended among them', async () => {
    const at = scene({ seed: (home) => seedStore(home, 'done-current', 'before'), targets: { [ASKER]: { state: 'ended' } } }); // t1 open blocking, t2 open needed
    expect(at.watch.state()).toEqual({ on: false }); // before the switch's answer is read
    await readsReach(at, 1);
    expect(at.watch.snapshot()).toEqual(printed(at));
    expect(at.watch.snapshot()?.tasks.map((task) => task.target.state)).toEqual(['ended', 'ended']);
    expect(at.watch.state()).toEqual(state(3, { open: 2, blocking: 1 }));
    expect(at.emitted).toEqual([ON, state(3, { open: 2, blocking: 1 })]);
    expect(boardRuns(at).map((call) => call.argv.join(' '))).toEqual(['task list --json']);
  });

  it('tells the windows it is on as soon as the switch answers, while its first read is still held: a window that read `{ on: false }` before is not left there', async () => {
    const at = scene({ seed: (home) => seedStore(home, 'done-current', 'before') });
    let release: (read: BoardRead) => void = () => {};
    let asked = 0;
    const emitted: BoardState[] = [];
    const board = (): Promise<BoardRead> => {
      asked += 1;
      return new Promise<BoardRead>((resolve) => (release = resolve));
    };
    const watch = watchBoard({ service: { board }, home: Promise.resolve(at.home), on: Promise.resolve(true), wakes: () => false, emit: (s) => void emitted.push(s), clock: manualClock() });
    watches.push(watch);
    expect(watch.state()).toEqual({ on: false });
    await vi.waitFor(() => expect(emitted).toEqual([ON]), { timeout: 10_000 });
    expect(watch.state()).toEqual(ON);
    // ON is told before the store's stat and the first read begin: the read is released only once it is asked
    await vi.waitFor(() => expect(asked).toBe(1), { timeout: 10_000 });
    const read = await at.service.board();
    release(read);
    await vi.waitFor(() => expect(emitted).toEqual([ON, state(3, { open: 2, blocking: 1 })]), { timeout: 10_000 });
  });

  it('answers the windows’ state only once the switch has answered, however late: before, the answer waits rather than say off; then it is on with nothing read', async () => {
    const at = scene({ seed: (home) => seedStore(home, 'done-current', 'before') });
    let answer: (isOn: boolean) => void = () => {};
    const on = new Promise<boolean>((resolve) => (answer = resolve)); // a login read that takes its time
    const board = (): Promise<BoardRead> => new Promise<BoardRead>(() => {}); // the first read held throughout
    const watch = watchBoard({ service: { board }, home: Promise.resolve(at.home), on, wakes: () => false, emit: () => {}, clock: manualClock() });
    watches.push(watch);
    const answered: BoardState[] = [];
    void watch.answer().then((s) => void answered.push(s));
    await sleep(300);
    expect(answered, 'no answer before the switch’s').toEqual([]);
    expect(watch.state()).toEqual({ on: false });
    answer(true);
    await vi.waitFor(() => expect(answered).toEqual([ON]), { timeout: 10_000 });
    expect(await watch.answer(), 'a later ask answers the state as it stands').toEqual(ON);
  });

  it('answers on only once the home has settled too: while it is pending no off slips through, and the answer comes when it settles', async () => {
    const at = scene({ seed: (home) => seedStore(home, 'done-current', 'before') });
    let settle: (home: string) => void = () => {};
    const home = new Promise<string>((resolve) => (settle = resolve)); // the sminos home, read from a slow login
    const watch = watchBoard({ service: { board: () => new Promise<BoardRead>(() => {}) }, home, on: Promise.resolve(true), wakes: () => false, emit: () => {}, clock: manualClock() });
    watches.push(watch);
    const answered: BoardState[] = [];
    void watch.answer().then((s) => void answered.push(s));
    await sleep(300);
    expect(answered, 'no answer while the home is pending').toEqual([]);
    settle(at.home);
    await vi.waitFor(() => expect(answered).toEqual([ON]), { timeout: 10_000 });
  });

  it('tells of a replace of the store within a second on the tests’ clock, by the poll alone, as one event with the new counts', async () => {
    const at = scene({ seed: (home) => seedStore(home, 'done-current', 'before') });
    await readsReach(at, 1);
    replaceStore(at, 'done-current'); // t1 done
    await sleep(300);
    expect(at.reads).toHaveLength(1); // nothing moves but the clock
    at.clock.advance(BOARD_WATCH.stampMs);
    await readsReach(at, 2);
    expect(at.emitted).toEqual([ON, state(3, { open: 2, blocking: 1 }), state(4, { open: 1, blocking: 0 })]);
  });

  it('tells of two replaces between two polls as one event', async () => {
    const at = scene({ seed: (home) => seedStore(home, 'done-current', 'before') });
    await readsReach(at, 1);
    replaceStore(at, 'assign-a-second'); // seq 2
    replaceStore(at, 'done-current'); // seq 4
    at.clock.advance(BOARD_WATCH.stampMs);
    await readsReach(at, 2);
    at.clock.advance(BOARD_WATCH.stampMs);
    await sleep(200);
    expect(at.reads).toHaveLength(2);
    expect(at.emitted).toEqual([ON, state(3, { open: 2, blocking: 1 }), state(4, { open: 1, blocking: 0 })]);
    expect(boardRuns(at)).toHaveLength(2);
  });

  it('tells of a write that moves no count, a `seen` the door applies and a `shown` a deliverer makes, as one event each with the new `seq` and the old counts', async () => {
    const at = scene({ seed: (home) => seedStore(home, 'done-current', 'before') }); // seq 3, t1 and t2 open
    await readsReach(at, 1);
    expect(await at.service.act([boardStep('seen-older').stdin!.trimEnd()])).toMatchObject({ ok: true, verdicts: [{ act: 'seen', verdict: 'applied' }] }); // nothing staged: the stand-in applies it
    at.clock.advance(BOARD_WATCH.stampMs);
    await readsReach(at, 2);
    expect(at.emitted).toEqual([ON, state(3, { open: 2, blocking: 1 }), state(4, { open: 2, blocking: 1 })]);

    const shown = scene({ seed: (home) => seedStore(home, 'shown-by-a-deliverer', 'before') }); // seq 6, t1 done
    await readsReach(shown, 1);
    stageStep(shown.home, 'shown-by-a-deliverer');
    const deliverer = spawnSync(process.execPath, [FAKE_SMINOS_BOARD, 'task', 'act'], { input: boardStep('shown-by-a-deliverer').stdin!, env: { PATH: process.env.PATH ?? '', SMINOS_HOME: shown.home }, encoding: 'utf8' });
    expect(deliverer.status, deliverer.stderr).toBe(0);
    shown.clock.advance(BOARD_WATCH.stampMs);
    await readsReach(shown, 2);
    expect(shown.emitted).toEqual([ON, state(6, { open: 0, blocking: 0 }), state(7, { open: 0, blocking: 0 })]);
  });

  it('reads every 30 s with nothing written and tells nothing; a target that moves with no write is in the snapshot after the next interval', async () => {
    const at = scene({ seed: (home) => seedStore(home, 'done-current', 'before'), targets: { [ASKER]: { state: 'stopped' } } });
    await readsReach(at, 1);
    at.clock.advance(BOARD_WATCH.idleMs - BOARD_WATCH.stampMs);
    await sleep(200);
    expect(at.reads).toHaveLength(1); // the stamp did not move: no read
    at.clock.advance(BOARD_WATCH.stampMs);
    await readsReach(at, 2);
    expect(at.emitted).toHaveLength(2);
    writeFileSync(at.targets, JSON.stringify({ [ASKER]: { state: 'running' } }));
    at.clock.advance(BOARD_WATCH.idleMs);
    await readsReach(at, 3);
    expect(at.watch.snapshot()?.tasks.map((task) => task.target.state)).toEqual(['running', 'running']);
    expect(at.emitted).toEqual([ON, state(3, { open: 2, blocking: 1 })]); // nothing of the state moved
    expect(boardRuns(at)).toHaveLength(3);
  });

  it('with no store: an empty board, `seq` 0 and no count, and the command never runs, at the start or at an interval', async () => {
    const at = scene();
    await readsReach(at, 1);
    expect(at.reads).toEqual([{ v: 1, seq: 0, tasks: [] }]);
    expect(at.watch.state()).toEqual(state(0, { open: 0, blocking: 0 }));
    expect(at.emitted).toEqual([ON, state(0, { open: 0, blocking: 0 })]);
    at.clock.advance(2 * BOARD_WATCH.idleMs);
    await sleep(200);
    expect(heardCalls(at.heard)).toEqual([]);
    seedStore(at.home, 'done-current', 'before'); // a store appears
    at.clock.advance(BOARD_WATCH.stampMs);
    await readsReach(at, 2);
    expect(at.emitted.at(-1)).toEqual(state(3, { open: 2, blocking: 1 }));
  });

  it('a read that fails: no snapshot, no counts and its why; read again at the next stamp that moves or the next interval, never at a tick that saw nothing move', async () => {
    const at = scene({
      seed: (home) => {
        mkdirSync(join(home, 'tasks'));
        writeFileSync(join(home, 'tasks', 'state.json'), 'not a store');
      },
    });
    await readsReach(at, 1);
    expect(at.reads).toEqual([null]);
    expect(at.watch.snapshot()).toBeNull();
    expect(at.watch.state()).toEqual(state(null, null, 'unreadable'));
    expect(at.emitted).toEqual([ON, state(null, null, 'unreadable')]);
    at.clock.advance(4 * BOARD_WATCH.stampMs);
    await sleep(200);
    expect(boardRuns(at)).toHaveLength(1);
    replaceStore(at, 'done-current', 'before');
    at.clock.advance(BOARD_WATCH.stampMs);
    await readsReach(at, 2);
    expect(at.emitted.at(-1)).toEqual(state(3, { open: 2, blocking: 1 }));

    writeFileSync(join(at.home, 'tasks', 'state.json.next'), 'not a store');
    renameSync(join(at.home, 'tasks', 'state.json.next'), join(at.home, 'tasks', 'state.json'));
    at.clock.advance(BOARD_WATCH.stampMs);
    await readsReach(at, 3);
    expect(at.watch.state()).toEqual(state(3, null, 'unreadable')); // the `seq` of the last snapshot read stands
    expect(at.watch.snapshot()).toBeNull();
    at.clock.advance(BOARD_WATCH.idleMs);
    await readsReach(at, 4); // the interval reads it again
    expect(boardRuns(at)).toHaveLength(4);
  });

  it('takes a read a caller of the service made as its own: the snapshot, the state, the listeners and one event', async () => {
    const at = scene({ seed: (home) => seedStore(home, 'done-current', 'before') });
    await readsReach(at, 1);
    replaceStore(at, 'done-current');
    const read = await at.service.board();
    at.watch.feed(read);
    expect(at.reads).toHaveLength(2);
    expect(at.watch.snapshot()).toEqual((read as Extract<BoardRead, { ok: true }>).board);
    expect(at.emitted).toEqual([ON, state(3, { open: 2, blocking: 1 }), state(4, { open: 1, blocking: 0 })]);
    at.watch.feed(read); // the same again changes nothing a window reads
    expect(at.emitted).toHaveLength(3);
  });

  it('says whether MAWS wakes a MAWS-run session as `wakes` answers at each read', async () => {
    let wakes = false;
    const at = scene({ seed: (home) => seedStore(home, 'done-current', 'before'), wakes: () => wakes });
    await readsReach(at, 1);
    expect(at.watch.state()).toEqual(state(3, { open: 2, blocking: 1 }, null, false));
    wakes = true;
    at.clock.advance(BOARD_WATCH.idleMs);
    await readsReach(at, 2);
    expect(at.emitted.at(-1)).toEqual(state(3, { open: 2, blocking: 1 }, null, true));
  });

  it('calls its stamp listeners when the stamp moves, and not at an interval with nothing written', async () => {
    const at = scene({ seed: (home) => seedStore(home, 'done-current', 'before') });
    await readsReach(at, 1);
    expect(at.stamps).toBe(1); // its first stamp
    at.clock.advance(BOARD_WATCH.idleMs);
    await readsReach(at, 2);
    expect(at.stamps).toBe(1);
    replaceStore(at, 'done-current');
    at.clock.advance(BOARD_WATCH.stampMs);
    await readsReach(at, 3);
    expect(at.stamps).toBe(2);
  });

  it('reads the stamp on its clock while a read is held: a move calls the stamp listeners at once and owes one read after the one under way', async () => {
    // A service whose second read is held until the test lets it answer
    const at = scene({ seed: (home) => seedStore(home, 'done-current', 'before') });
    await readsReach(at, 1);
    const clock = manualClock();
    let release: (read: BoardRead) => void = () => {};
    let asked = 0;
    const board = (): Promise<BoardRead> => {
      asked += 1;
      if (asked === 2) return new Promise<BoardRead>((resolve) => (release = resolve));
      return at.service.board();
    };
    const reads: (BoardSnapshot | null)[] = [];
    let stamps = 0;
    const watch = watchBoard({ service: { board }, home: Promise.resolve(at.home), on: Promise.resolve(true), wakes: () => false, emit: () => {}, clock });
    watches.push(watch);
    watch.onRead((snapshot) => void reads.push(snapshot));
    watch.onStamp(() => void (stamps += 1));
    await vi.waitFor(() => expect(reads).toHaveLength(1), { timeout: 10_000 });
    expect(stamps).toBe(1);

    replaceStore(at, 'done-current'); // seq 4
    clock.advance(BOARD_WATCH.stampMs);
    await vi.waitFor(() => expect(asked).toBe(2)); // the second read, held
    expect(stamps).toBe(2);
    replaceStore(at, 'assign-a-second'); // seq 2
    clock.advance(BOARD_WATCH.stampMs);
    await vi.waitFor(() => expect(stamps).toBe(3)); // seen while the read is held
    replaceStore(at, 'done-current'); // seq 4 again: a second write during the same read
    clock.advance(BOARD_WATCH.stampMs);
    await vi.waitFor(() => expect(stamps).toBe(4));
    await sleep(100);
    expect(asked).toBe(2); // no read beside the held one
    expect(reads).toHaveLength(1);

    release({ ok: true, board: { v: 1, seq: 4, tasks: [] } });
    await vi.waitFor(() => expect(reads).toHaveLength(3), { timeout: 10_000 }); // the held read, then the one owed
    expect(asked).toBe(3); // two writes during it are one read more
    expect(watch.state()).toEqual(state(4, { open: 1, blocking: 0 })); // the owed read is of the store as the last stamp found it
  });

  it('stops: no timer is left, and a read that answers after the stop tells nothing', async () => {
    // A service whose second read is held until the test lets it answer, so the stop lands while it is under way
    const at = scene({ seed: (home) => seedStore(home, 'done-current', 'before') });
    await readsReach(at, 1);
    const clock = manualClock();
    let release: (read: BoardRead) => void = () => {};
    const asked: number[] = [];
    const held: (BoardSnapshot | null)[] = [];
    const board = (): Promise<BoardRead> => {
      asked.push(asked.length);
      if (asked.length === 1) return at.service.board();
      return new Promise<BoardRead>((resolve) => (release = resolve));
    };
    const emitted: BoardState[] = [];
    const watch = watchBoard({ service: { board }, home: Promise.resolve(at.home), on: Promise.resolve(true), wakes: () => false, emit: (s) => void emitted.push(s), clock });
    watches.push(watch);
    watch.onRead((snapshot) => void held.push(snapshot));
    await vi.waitFor(() => expect(held).toHaveLength(1), { timeout: 10_000 });
    expect(clock.timers()).toBe(2);
    replaceStore(at, 'done-current');
    clock.advance(BOARD_WATCH.stampMs);
    await vi.waitFor(() => expect(asked).toHaveLength(2)); // the second read under way
    watch.stop();
    expect(clock.timers()).toBe(0);
    const late = await at.service.board();
    release(late);
    await sleep(100);
    expect(held).toHaveLength(1);
    expect(emitted).toEqual([ON, state(3, { open: 2, blocking: 1 })]);
    watch.feed(await at.service.board());
    expect(emitted).toHaveLength(2);
  });
});

describe('the watch, off', () => {
  it('answers `{ on: false }`, arms no timer, runs no command and takes no read it is fed', async () => {
    const at = scene({ seed: (home) => seedStore(home, 'done-current', 'before'), on: false });
    await sleep(300);
    at.clock.advance(2 * BOARD_WATCH.idleMs);
    await sleep(100);
    expect(at.watch.state()).toEqual({ on: false });
    expect(at.watch.snapshot()).toBeNull();
    expect(at.clock.timers()).toBe(0);
    expect(heardCalls(at.heard)).toEqual([]);
    at.watch.feed({ ok: true, board: { v: 1, seq: 9, tasks: [] } });
    expect(at.watch.state()).toEqual({ on: false });
    expect(at.reads).toEqual([]);
    expect(at.emitted).toEqual([]);
  });

  it('answers `{ on: false }` as soon as the switch says off, the home still pending', async () => {
    const watch = watchBoard({ service: { board: () => new Promise<BoardRead>(() => {}) }, home: new Promise<string>(() => {}), on: Promise.resolve(false), wakes: () => false, emit: () => {}, clock: manualClock() });
    watches.push(watch);
    const answered: BoardState[] = [];
    void watch.answer().then((s) => void answered.push(s));
    await vi.waitFor(() => expect(answered).toEqual([{ on: false }]), { timeout: 1_000 });
  });

  it('answers the windows `{ on: false }` once the switch says off, and not before', async () => {
    let answer: (isOn: boolean) => void = () => {};
    const on = new Promise<boolean>((resolve) => (answer = resolve));
    const watch = watchBoard({ service: { board: () => new Promise<BoardRead>(() => {}) }, home: Promise.resolve('/nowhere'), on, wakes: () => false, emit: () => {}, clock: manualClock() });
    watches.push(watch);
    const answered: BoardState[] = [];
    void watch.answer().then((s) => void answered.push(s));
    await sleep(100);
    expect(answered).toEqual([]);
    answer(false);
    await vi.waitFor(() => expect(answered).toEqual([{ on: false }]));
  });
});
