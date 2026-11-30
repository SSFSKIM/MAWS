// The board's watch on the spine (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §17; Q2, Q4): it follows
// the store's stamp while the board is on and keeps the last snapshot read, for the windows (`taskBoard.state`,
// `taskBoard.changed`), the marks of the sessions (M3) and the waker (M4).
//
// The stamp is B2's `boardStamp`, a `stat` every BOARD_WATCH.stampMs, never a file watch: no bound rests on a file
// event (MAWS #891). A stamp that moved is one `sminos task list --json` through B2's service; a stamp that says there
// is no store is the empty board, and no command runs for it. Every idleMs the board is read again whatever the stamp
// says, for what changes with no write (a session stopping, a thread ending). One poll is out at a time, and a tick
// during it owes one more, so two writes between two polls are one read. A read the service could not answer keeps no
// snapshot and says why, and is tried again at the next stamp that moves or the next interval: never at a tick that
// saw nothing move, so a sminos that cannot answer is not started twice a second.
//
// Every read the watch takes, its own and one a window made (`feed`), sets the snapshot and the state, calls the read
// listeners, and tells the windows only a state that differs from the last told, its `seq` included: every write to the
// store is one event, whether or not a count moved, and a read that finds nothing written is none. Off (the board's
// switch, B2's `boardOn`, answered false), it answers `{ on: false }`, arms no timer and runs nothing.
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
  clock?: { now(): number; every(ms: number, run: () => void): () => void }; // the tests' clock
}

export interface BoardWatch {
  state(): BoardState; // what taskBoard.state answers; { on: false } while off or before `on` resolved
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
  let stamp: string | null = null; // the stamp the last read was taken at
  let polling = false;
  let owed: { idle: boolean } | null = null; // a tick during a poll: one more, and whether it was the interval's

  function take(read: BoardRead): void {
    if (!on || stopped) return;
    const wakesMaws = deps.wakes();
    if (read.ok) {
      snapshot = read.board;
      state = { on: true, seq: read.board.seq, counts: boardCounts(read.board.tasks), why: null, wakesMaws };
    } else {
      snapshot = null;
      state = { on: true, seq: state.on ? state.seq : null, counts: null, why: read.why, wakesMaws }; // the `seq` of the last snapshot read stands
    }
    for (const listener of [...readListeners]) listener(snapshot);
    const now = JSON.stringify(state);
    if (now === told) return;
    told = now;
    deps.emit(state);
  }

  async function poll(idle: boolean): Promise<void> {
    if (!on || stopped) return;
    if (polling) {
      owed = { idle: idle || (owed?.idle ?? false) };
      return;
    }
    polling = true;
    try {
      for (let force = idle; ; ) {
        const now = home === null ? NO_HOME : await boardStamp(home);
        if (stopped) return;
        const moved = now !== stamp;
        stamp = now;
        if (moved) for (const listener of [...stampListeners]) listener();
        if (now === NO_STORE) {
          if (moved) take({ ok: true, board: EMPTY });
        } else if (moved || force) {
          const read = await deps.service.board();
          if (stopped) return;
          take(read);
        }
        if (owed === null) return;
        force = owed.idle;
        owed = null;
      }
    } finally {
      polling = false;
    }
  }

  void Promise.all([deps.on.catch(() => false), deps.home.then((path) => path, () => null)]).then(([isOn, path]) => {
    if (!isOn || stopped) return;
    on = true;
    home = path;
    state = { on: true, seq: null, counts: null, why: null, wakesMaws: deps.wakes() };
    timers.push(clock.every(BOARD_WATCH.stampMs, () => void poll(false)), clock.every(BOARD_WATCH.idleMs, () => void poll(true)));
    void poll(false); // the first read, at the start
  });

  return {
    state: () => state,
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
      for (const cancel of timers.splice(0)) cancel();
      readListeners.clear();
      stampListeners.clear();
    },
  };
}
