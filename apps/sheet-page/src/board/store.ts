// The board's store (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §12; P8, P17, P21), in the terms of
// the sheet's (../store.ts). The tab is the reader's clock: it reads the snapshot when its place becomes the board, at
// each `board` message while it is there, and every BOARD_EVERY_MS while it is there; never on another place. The
// closed tasks are read while their tab shows, at its showing and at each `board` message. One task is read for the
// task the path names when the snapshot shown does not hold it, and after an act on a task was answered, so a card
// draws what the store has. Each of those reads keeps one in flight and one queued, an answer is applied only when no
// read started after it has been, and whether a read may go is asked again when a queued one would start.
//
// A hidden tab reads nothing on any trigger, and reads once when it is shown again with the board on screen. `on` is
// false from a connection's `paired` until that connection sends a `board` message, and while it is false nothing of
// the board is read. Nothing is read either while the connection is not open (from any end of it until its next
// `paired`, or its return from `unavailable`), so no board request leaves a tab whose connection is not proven.
//
// Current (P21) belongs to the card drawn, not to the task's id: `cardOf` picks the one read a card draws a task from
// (the later `seq`, and of two at one `seq` the later started), and that same read says whether it is current: it was
// started and applied in this generation while the connection was open. Each `paired`, each end of the connection,
// each return from `unavailable` and each reset starts a generation, published to subscribers, so every end of the
// connection makes every task not current at once, the board staying on screen, and a card older than its connection
// offers no new act. A pairing that ends or changes (`reset`) lets go of everything read under it, the board's memory
// with it, and no read still out is applied.
//
// The memory (R/task-board's BoardMemory) is kept here, outside the components, for the page's life: it is never
// stored in the browser (P11).
import type { BoardRead, BoardTask, TaskRead } from '@shared/task-board/model';
import { EMPTY_BOARD_MEMORY, type BoardMemory } from '../../../../src/renderer/src/task-board';
import type { BoardAnswer, BoardApi, TaskAnswer } from '../api';

export const BOARD_EVERY_MS = 4_000; // P8: within X3's five seconds seen on the page, a read's own time included

// What the store knows of an applied read: when it was started, in one order that only grows and that every kind of
// read shares (never the order answers arrive in, which a held request can reverse), and the generation it was
// started and applied in with the connection open, null where it was not
export interface ReadMark {
  at: number;
  fresh: number | null;
}

export interface BoardState {
  on: boolean; // this connection said the board is on (its first `board` message)
  board: BoardRead | null; // the last snapshot read applied under this pairing, the service's own word where it could not read
  trouble: 'unavailable' | 'failed' | null; // the last snapshot read was not had (the spine away, or no answer); `board` stays
  closed: BoardRead | null; // the closed tasks, once their tab has shown
  closedTrouble: 'unavailable' | 'failed' | null; // the last read of the closed tasks was not had; `closed` stays, and it is read again at the interval while its tab shows
  tasks: Readonly<Record<string, TaskRead>>; // one task's reads, by the id asked
  taskTrouble: Readonly<Record<string, 'unavailable' | 'failed'>>; // a task's last read not had (the spine away, or no answer), until one is
  memory: BoardMemory;
  live: number | null; // the generation of the open connection, null while it is not open
  marks: { board: ReadMark | null; closed: ReadMark | null; tasks: Readonly<Record<string, ReadMark>> };
}

export interface BoardStore {
  state(): BoardState;
  subscribe(listener: () => void): () => void;
  opened(): void; // a connection reached `paired`: a new generation, and `on` false until its first `board` message
  board(stamp: string): void; // a `board` message: the board is on, and is read where it shows
  ended(): void; // any end of the connection: `unavailable`, a loss, a refusal, the tab let go
  resumed(): void; // the connection is back from `unavailable` with no new `paired`
  reset(): void; // the pairing ended or changed
  pairing(): number; // moves at each reset: what is kept under one pairing is not another's
  show(place: { task: string | null } | null): void; // the board's place and the task it names, or another place
  showClosed(shown: boolean): void; // the Closed tab
  acted(task: string): void; // an act on the task was answered: its card draws the store's account of it
  current(task: string): boolean; // P21: the read the task's card draws from is current
  remember(update: (memory: BoardMemory) => BoardMemory): void;
}

export interface BoardStoreDeps {
  api: Pick<BoardApi, 'board' | 'closed' | 'task'>;
  visible?(): boolean; // the document is visible; the browser's own by default
  watchVisibility?(listener: () => void): () => void; // the document's visibility changed; the browser's own by default
}

/**
 * The task a card draws, from the one read it draws from: whichever read carries it at the later `seq` (the snapshot,
 * its own or the closed tasks'), and of two at one `seq` the one started later: a task's `seq` does not move when its
 * asker stops, so equal `seq`s are the rule, and a read held from before must not win by arriving last. `seq` is that read's, which a `seen`
 * names; `current` is that same read's (P21): started and applied in the open connection's generation. A closed task
 * drawn from the closed list is never current: it offers no act.
 */
export function cardOf(state: BoardState, id: string): { task: BoardTask; seq: number; current: boolean } | null {
  const reads: { seq: number; task: BoardTask | undefined; mark: ReadMark | null; acts: boolean }[] = [];
  if (state.board?.ok) reads.push({ seq: state.board.board.seq, task: state.board.board.tasks.find((task) => task.id === id), mark: state.marks.board, acts: true });
  const own = state.tasks[id];
  if (own?.ok && own.task !== null) reads.push({ seq: own.seq, task: own.task, mark: state.marks.tasks[id] ?? null, acts: true });
  if (state.closed?.ok) reads.push({ seq: state.closed.board.seq, task: state.closed.board.tasks.find((task) => task.id === id), mark: state.marks.closed, acts: false });
  let best: (typeof reads)[number] | null = null;
  for (const read of reads) {
    if (read.task === undefined) continue;
    if (best === null || read.seq > best.seq || (read.seq === best.seq && (read.mark?.at ?? 0) > (best.mark?.at ?? 0))) best = read;
  }
  if (best === null) return null;
  return { task: best.task!, seq: best.seq, current: best.acts && state.live !== null && best.mark?.fresh === state.live };
}

/** P12: MAWS on this machine starts a MAWS-run session an act asked to wake, as the last snapshot read said; false where absent. */
export const wakesMawsOf = (state: BoardState): boolean => state.board?.ok === true && state.board.wakesMaws === true;

// One kind of read: one in flight (`out`, its count) and one queued; an answer applied only where no read started
// after it has been
interface Serial {
  asked: number;
  applied: number;
  out: number | null;
  queued: boolean;
}
const serial = (): Serial => ({ asked: 0, applied: 0, out: null, queued: false });

const browserVisibility = (listener: () => void) => {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
};
const NO_MARKS: BoardState['marks'] = { board: null, closed: null, tasks: {} };

export function createBoardStore(deps: BoardStoreDeps): BoardStore {
  const visible = deps.visible ?? (() => document.visibilityState === 'visible');
  const listeners = new Set<() => void>();
  let state: BoardState = { on: false, board: null, trouble: null, closed: null, closedTrouble: null, tasks: {}, taskTrouble: {}, memory: EMPTY_BOARD_MEMORY, live: null, marks: NO_MARKS };
  let place: { task: string | null } | null = null;
  let closedShown = false;
  let generation = 0;
  let pairing = 0; // moved on by each reset: a read started under an earlier pairing is applied nowhere
  let started = 0; // each read's place in the order reads were started, shared by every kind
  const reads = { board: serial(), closed: serial(), tasks: new Map<string, Serial>() };
  let timer: ReturnType<typeof setInterval> | null = null;

  const set = (next: Partial<BoardState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  // the board is read at all: the connection open, the board on, its place on screen
  const onScreen = () => state.live !== null && state.on && place !== null;
  const reading = () => onScreen() && visible();

  // The interval runs while the board is on screen; a tick reads only while the document is visible
  function tick(): void {
    if (onScreen() && timer === null)
      timer = setInterval(() => {
        readBoard();
        if (state.closedTrouble !== null) readClosed(); // a Closed read not had is tried again while its tab shows
      }, BOARD_EVERY_MS);
    else if (!onScreen() && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  // A read of one kind, run now or queued behind the one in flight; `may` is asked when it would start, a queued one
  // included. `apply` is handed the answer and the mark of its application.
  function run<T>(reader: Serial, may: () => boolean, ask: () => Promise<T>, apply: (answer: T, mark: ReadMark) => void): void {
    if (!may()) return;
    if (reader.out !== null) return void (reader.queued = true);
    reader.asked += 1;
    const count = reader.asked;
    reader.out = count;
    started += 1;
    const at = { generation, pairing, started };
    void ask().then((answer) => {
      if (at.pairing !== pairing) return;
      if (count > reader.applied) {
        reader.applied = count;
        apply(answer, { at: at.started, fresh: at.generation === generation && state.live === generation ? generation : null });
      }
      if (reader.out !== count) return; // let go of at a connection's start: a later read is the one in flight
      reader.out = null;
      if (reader.queued) {
        reader.queued = false;
        run(reader, may, ask, apply);
      }
    });
  }

  function readBoard(): void {
    run(reads.board, reading, deps.api.board, (answer: BoardAnswer, mark) => {
      if (!answer.ok) {
        if (answer.why !== 'unproven') set({ trouble: answer.why });
        return;
      }
      set({ board: answer.read, trouble: null, marks: { ...state.marks, board: mark } });
      readPlaced();
    });
  }

  function readClosed(): void {
    run(reads.closed, () => closedShown && reading(), deps.api.closed, (answer: BoardAnswer, mark) => {
      if (!answer.ok) {
        if (answer.why !== 'unproven') set({ closedTrouble: answer.why });
        return;
      }
      set({ closed: answer.read, closedTrouble: null, marks: { ...state.marks, closed: mark } });
    });
  }

  function readTask(id: string): void {
    let reader = reads.tasks.get(id);
    if (reader === undefined) reads.tasks.set(id, (reader = serial()));
    run(reader, reading, () => deps.api.task(id), (answer: TaskAnswer, mark) => {
      if (!answer.ok) {
        if (answer.why !== 'unproven') set({ taskTrouble: { ...state.taskTrouble, [id]: answer.why } });
        return;
      }
      const taskTrouble = Object.fromEntries(Object.entries(state.taskTrouble).filter(([task]) => task !== id));
      set({ tasks: { ...state.tasks, [id]: answer.read }, taskTrouble, marks: { ...state.marks, tasks: { ...state.marks.tasks, [id]: mark } } });
    });
  }

  // The task the path names, where the snapshot shown does not hold it
  function readPlaced(): void {
    const id = place?.task;
    if (!id || !state.board?.ok || state.board.board.tasks.some((task) => task.id === id)) return;
    readTask(id);
  }

  // A connection's reads are its own: what was in flight on an earlier one no longer holds a read back, and is applied
  // only where nothing read since has been
  const freshReads = () => {
    for (const reader of [reads.board, reads.closed, ...reads.tasks.values()]) {
      reader.out = null;
      reader.queued = false;
    }
  };

  // Shown again: one read of what is on screen, since a hidden tab let every trigger pass
  (deps.watchVisibility ?? browserVisibility)(() => {
    if (!visible()) return;
    readBoard();
    readClosed();
  });

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    opened() {
      generation += 1;
      freshReads();
      set({ on: false, live: generation });
      tick();
    },
    board() {
      if (!state.on) set({ on: true });
      tick();
      readBoard();
      readClosed();
    },
    ended() {
      generation += 1;
      set({ live: null });
      tick();
    },
    resumed() {
      if (state.live !== null) return;
      generation += 1;
      freshReads();
      set({ live: generation });
      tick();
      readBoard();
      readClosed();
    },
    reset() {
      pairing += 1;
      generation += 1;
      freshReads();
      set({ on: false, board: null, trouble: null, closed: null, closedTrouble: null, tasks: {}, taskTrouble: {}, memory: EMPTY_BOARD_MEMORY, live: state.live === null ? null : generation, marks: NO_MARKS });
      tick();
    },
    pairing: () => pairing,
    show(next) {
      const before = place;
      place = next;
      tick();
      if (next === null) return;
      if (before === null) readBoard();
      if (before === null || before.task !== next.task) readPlaced();
    },
    showClosed(shown) {
      const before = closedShown;
      closedShown = shown;
      if (shown && !before) readClosed();
    },
    acted(task) {
      readTask(task);
    },
    current: (task) => cardOf(state, task)?.current ?? false,
    remember(update) {
      set({ memory: update(state.memory) });
    },
  };
}

/**
 * The task a card draws, 'none' where the store read that it holds no such task, why it could not be read where the
 * task's own last read was not had (sminos's word, or the request's trouble), null while it is not read.
 */
export function chosenOf(
  state: BoardState,
  id: string,
): { task: BoardTask; seq: number } | 'none' | Extract<TaskRead, { ok: false }> | { trouble: 'unavailable' | 'failed' } | null {
  const card = cardOf(state, id);
  if (card !== null) return { task: card.task, seq: card.seq };
  const trouble = state.taskTrouble[id];
  if (trouble !== undefined) return { trouble };
  const own = state.tasks[id];
  if (own === undefined) return null;
  if (!own.ok) return own;
  return own.task === null ? 'none' : null;
}
