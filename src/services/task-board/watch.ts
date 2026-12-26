// The board's watch on the spine (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §17; Q2, Q4): it follows
// the store's stamp while the board is on and keeps the last snapshot read, for the windows (`taskBoard.state`,
// `taskBoard.changed`), the marks of the sessions (M3) and the waker (M4).
//
// The stamp is B2's `boardStamp`, a `stat` every BOARD_WATCH.stampMs, never a file watch: no bound rests on a file
// event (MAWS #891). The stamp is read on that clock whatever else runs: a read under way never delays it, so a write
// is seen, and `onStamp` called, within one tick of it. A stamp that moved asks for one `sminos task list --json`
// through B2's service; a stamp that says there is no store is the empty board, and no command runs for it. Every
// idleMs the board is read again whatever the stamp says, for what changes with no write (a session stopping, a thread
// ending). The reads are what is coalesced: one is out at a time, and whatever asks for one while it runs (a move of the
// stamp, the interval) owes one more after it, so two writes during a read are one read more. A read the service could
// not answer keeps no snapshot and says why, and is tried again at the next stamp that moves or the next interval:
// never at a tick that saw nothing move, so a sminos that cannot answer is not started twice a second.
//
// Every read the watch takes, its own and one a window made (`feed`), sets the snapshot and the state, calls the read
// listeners, and tells the windows only a state that differs from the last told, its `seq` included: every write to the
// store is one event, whether or not a count moved, and a read that finds nothing written is none. The switch's answer
// is told too, as on with nothing read, before the first read: a window that asked before it (a daemon just started)
// must not read the board as off for as long as that read takes. And `taskBoard.state` is answered only once the switch
// has: a window that asked before it is not told an off nobody knows yet, which would draw the board off for a moment and
// drop the tab its person had picked (a daemon restarted, or a spine loaded again). Off (the board's switch, B2's
// `boardOn`, answered false), it answers `{ on: false }`, arms no timer and runs nothing.
import type { BoardState } from '@shared/ipc/schema/task-board';
import { boardCounts } from '@shared/task-board/counts';
import type { BoardRead, BoardSnapshot } from '@shared/task-board/model';
import type { TaskBoardService } from './service';
import { boardStamp } from './stamp';

export const BOARD_WATCH = { stampMs: 500, idleMs: 30_000 } as const;

export interface BoardWatchDeps {
  service: Pick<TaskBoardService, 'board'>;
  home: Promise<string>; // the sminos home, as the service gets it
  on: Promise<boolean>; // the board's switch, asked once (Q2)
  wakes(): boolean; // false until M4 gives the waker's answer
  emit(state: BoardState): void;
  onShellAnswer?(listener: () => void): () => void; // the login shell said its environment (ShellSource): what could not be read without it is read again
  clock?: { now(): number; every(ms: number, run: () => void): () => void }; // the tests' clock
}

export interface BoardWatch {
  state(): BoardState; // the state as it stands: { on: false } while off or before `on` resolved
  answer(): Promise<BoardState>; // what taskBoard.state answers: the state once the switch has answered, never an off it does not know
  snapshot(): BoardSnapshot | null; // the last one read; null before the first and while unreadable
  onRead(listener: (snapshot: BoardSnapshot | null) => void): () => void; // after every read the watch took; the feed (§19)
  onStamp(listener: () => void): () => void; // the stamp moved; the waker (§20)
  feed(read: BoardRead): void; // a read a caller of the service made (a window's taskBoard.board), taken as the watch's own
  stop(): void;
}

const NO_STORE = '-'; // boardStamp's word for a home with no store
const NO_HOME = '?'; // the sminos home could not be had: no stamp to take, so the service is asked, and says why
const EMPTY: BoardSnapshot = { v: 1, seq: 0, tasks: [] };

const REAL_CLOCK: Required<BoardWatchDeps>['clock'] = {
  now: () => Date.now(),
  every(ms, run) {
    const timer = setInterval(run, ms);
    timer.unref();
    return () => clearInterval(timer);
  },
};

export function watchBoard(deps: BoardWatchDeps): BoardWatch {
  const clock = deps.clock ?? REAL_CLOCK;
  const readListeners = new Set<(snapshot: BoardSnapshot | null) => void>();
  const stampListeners = new Set<() => void>();
  const timers: (() => void)[] = [];
  let on = false;
  let stopped = false;
  let home: string | null = null;
  let state: BoardState = { on: false };
  let told = JSON.stringify(state); // the state the windows were last told; they read `{ on: false }` before the switch answers
  let snapshot: BoardSnapshot | null = null;
  let stamp: string | null = null; // the stamp last seen
  let statting = false; // a stamp's stat under way: a tick meanwhile has nothing to add
  let reading = false; // a read under way
  let owed = false; // a read asked for while one was under way

  function take(answer: BoardRead): void {
    if (!on || stopped) return;
    const wakesMaws = deps.wakes();
    if (answer.ok) {
      snapshot = answer.board;
      state = { on: true, seq: answer.board.seq, counts: boardCounts(answer.board.tasks), why: null, wakesMaws };
    } else {
      snapshot = null;
      state = { on: true, seq: state.on ? state.seq : null, counts: null, why: answer.why, wakesMaws }; // the `seq` of the last snapshot read stands
    }
    for (const listener of [...readListeners]) listener(snapshot);
    tell();
  }

  // The windows are told the state only where it differs from the last they were told
  function tell(): void {
    const now = JSON.stringify(state);
    if (now === told) return;
    told = now;
    deps.emit(state);
  }

  // A tick of the stamp's clock: the stat, and at a move the stamp listeners and a read, never waiting on a read
  async function check(): Promise<void> {
    if (!on || stopped || statting) return;
    statting = true;
    try {
      const now = home === null ? NO_HOME : await boardStamp(home);
      if (stopped || now === stamp) return;
      stamp = now;
      for (const listener of [...stampListeners]) listener();
      refresh();
    } finally {
      statting = false;
    }
  }

  // A tick of the interval: a read, but for no store, which has nothing to read
  function interval(): void {
    if (!on || stopped || stamp === null || stamp === NO_STORE) return;
    refresh();
  }

  function refresh(): void {
    if (reading) {
      owed = true;
      return;
    }
    void read();
  }

  // The reads, one at a time, each of the store as the last stamp found it
  async function read(): Promise<void> {
    reading = true;
    try {
      do {
        owed = false;
        if (stamp === NO_STORE) take({ ok: true, board: EMPTY });
        else {
          const answer = await deps.service.board();
          if (stopped) return;
          take(answer);
        }
      } while (owed && !stopped);
    } finally {
      reading = false;
    }
  }

  // the switch's answer, and the home beside it: both always settle (a failed switch is off, a refused home null). An off
  // is answered at once; an on once the home is had too, when the watch starts
  const switched = deps.on.catch(() => false);
  const started = Promise.all([switched, deps.home.then((path) => path, () => null)]).then(([isOn, path]) => {
    if (!isOn || stopped) return;
    on = true;
    home = path;
    state = { on: true, seq: null, counts: null, why: null, wakesMaws: deps.wakes() };
    tell(); // a window that read `{ on: false }` before the switch answered would stay off until the first read lands
    timers.push(clock.every(BOARD_WATCH.stampMs, () => void check()), clock.every(BOARD_WATCH.idleMs, interval));
    void check(); // the first stamp, and so the first read, at the start
  });

  const offShell = deps.onShellAnswer?.(() => {
    if (on && !stopped && snapshot === null) refresh();
  });

  return {
    state: () => state,
    answer: () => switched.then((isOn) => (isOn ? started : undefined)).then(() => state),
    snapshot: () => snapshot,
    onRead(listener) {
      readListeners.add(listener);
      return () => void readListeners.delete(listener);
    },
    onStamp(listener) {
      stampListeners.add(listener);
      return () => void stampListeners.delete(listener);
    },
    feed: take,
    stop() {
      stopped = true;
      offShell?.();
      for (const cancel of timers.splice(0)) cancel();
      readListeners.clear();
      stampListeners.clear();
    },
  };
}
