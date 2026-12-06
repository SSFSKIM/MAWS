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
// started and applied in this generation while the connection was open. That rule and the reader that queues the reads
// are the app's store's too, stated once in @shared/task-board/reads (B6's §26). Each `paired`, each end of the connection,
// each return from `unavailable` and each reset starts a generation, published to subscribers, so every end of the
// connection makes every task not current at once, the board staying on screen, and a card older than its connection
// offers no new act. A pairing that ends or changes (`reset`) lets go of everything read under it, the board's memory
// with it, and no read still out is applied.
//
// The memory (R/task-board's BoardMemory) is kept here, outside the components, for the page's life: it is never
// stored in the browser (P11). So is the list's view, each tab's filters and sort (the Task Board's B6, W17): the whole
// view for the tab's life, and of it only each tab's class and sort kept in the browser (./view.ts), read again at a
// pairing's end, so a project or a tag chosen under one pairing goes with it.
import type { BoardRead, TaskRead } from '@shared/task-board/model';
import { cardOf as cardOfReads, chosenOf as chosenOfReads, createReader, takesDeferOf as takesDeferOfReads, takesDismissOf as takesDismissOfReads, takesFilesOf as takesFilesOfReads, takesReopenOf as takesReopenOfReads, type ReadMark, type Serial } from '@shared/task-board/reads';
import type { BoardView } from '@shared/task-board/view';
import { EMPTY_BOARD_MEMORY, type BoardMemory } from '../../../../src/renderer/src/task-board';
import type { BoardAnswer, BoardApi, TaskAnswer } from '../api';
import { keepView, readKeptView, type ViewStorage } from './view';

export type { ReadMark } from '@shared/task-board/reads';

export const BOARD_EVERY_MS = 4_000; // P8: within X3's five seconds seen on the page, a read's own time included

export interface BoardState {
  on: boolean; // this connection said the board is on (its first `board` message)
  board: BoardRead | null; // the last snapshot read applied under this pairing, the service's own word where it could not read
  trouble: 'unavailable' | 'failed' | null; // the last snapshot read was not had (the spine away, or no answer); `board` stays
  closed: BoardRead | null; // the closed tasks, once their tab has shown
  closedTrouble: 'unavailable' | 'failed' | null; // the last read of the closed tasks was not had; `closed` stays, and it is read again at the interval while its tab shows
  tasks: Readonly<Record<string, TaskRead>>; // one task's reads, by the id asked
  taskTrouble: Readonly<Record<string, 'unavailable' | 'failed'>>; // a task's last read not had (the spine away, or no answer), until one is
  memory: BoardMemory;
  view: BoardView; // the list's view for the tab's life (B6's W17)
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
  takesReopen(): boolean; // B6's W19: a snapshot read of this connection's present generation says the door takes a reopen
  takesFiles(): boolean; // B7's Y23: a snapshot read of this connection's present generation says the door and the service take files
  takesDefer(): boolean; // B8's L16: a snapshot read of this connection's present generation says the door and the service take a deferral
  takesDismiss(): boolean; // B8's L36: a snapshot read of this connection's present generation says the door and the service take a dismissal
  remember(update: (memory: BoardMemory) => BoardMemory): void;
  setView(view: BoardView): void; // the person changed the view: the tab's, and its class and sort kept in the browser
}

export interface BoardStoreDeps {
  api: Pick<BoardApi, 'board' | 'closed' | 'task'>;
  visible?(): boolean; // the document is visible; the browser's own by default
  watchVisibility?(listener: () => void): () => void; // the document's visibility changed; the browser's own by default
  storage?: ViewStorage | null; // where the view is kept; the browser's own by default
}

/** The task a card draws, over this store's state: @shared/task-board/reads' `cardOf`. */
export const cardOf: (state: BoardState, id: string) => ReturnType<typeof cardOfReads> = cardOfReads;

/** What a card is handed, over this store's state: @shared/task-board/reads' `chosenOf`. */
export const chosenOf: (state: BoardState, id: string) => ReturnType<typeof chosenOfReads> = chosenOfReads;

/** B6's W19: the door takes a reopen, as a snapshot read of the open connection's present generation said (@shared/task-board/reads). */
export const takesReopenOf: (state: BoardState) => boolean = takesReopenOfReads;

/** B7's Y23: the door and the service take files, as a snapshot read of the open connection's present generation said (@shared/task-board/reads). */
export const takesFilesOf: (state: BoardState) => boolean = takesFilesOfReads;

/** B8's L16: the door and the service take a deferral, as a snapshot read of the open connection's present generation said (@shared/task-board/reads). */
export const takesDeferOf: (state: BoardState) => boolean = takesDeferOfReads;

/** B8's L36: the door and the service take a dismissal, as a snapshot read of the open connection's present generation said (@shared/task-board/reads). */
export const takesDismissOf: (state: BoardState) => boolean = takesDismissOfReads;

/** P12: MAWS on this machine starts a MAWS-run session an act asked to wake, as the last snapshot read said; false where absent. */
export const wakesMawsOf = (state: BoardState): boolean => state.board?.ok === true && state.board.wakesMaws === true;

const browserVisibility = (listener: () => void) => {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
};
const NO_MARKS: BoardState['marks'] = { board: null, closed: null, tasks: {} };

export function createBoardStore(deps: BoardStoreDeps): BoardStore {
  const visible = deps.visible ?? (() => document.visibilityState === 'visible');
  const listeners = new Set<() => void>();
  const kept = () => readKeptView(deps.storage);
  let state: BoardState = { on: false, board: null, trouble: null, closed: null, closedTrouble: null, tasks: {}, taskTrouble: {}, memory: EMPTY_BOARD_MEMORY, view: kept(), live: null, marks: NO_MARKS };
  let place: { task: string | null } | null = null;
  let closedShown = false;
  let pairing = 0; // moved on by each reset, with the reader's forget: a read started under an earlier pairing is applied nowhere
  const reader = createReader(() => state.live);
  const reads = { board: reader.serial(), closed: reader.serial(), tasks: new Map<string, Serial>() };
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

  function readBoard(): void {
    reader.run(reads.board, reading, deps.api.board, (answer: BoardAnswer, mark) => {
      if (!answer.ok) {
        if (answer.why !== 'unproven') set({ trouble: answer.why });
        return;
      }
      set({ board: answer.read, trouble: null, marks: { ...state.marks, board: mark } });
      readPlaced();
    });
  }

  function readClosed(): void {
    reader.run(reads.closed, () => closedShown && reading(), deps.api.closed, (answer: BoardAnswer, mark) => {
      if (!answer.ok) {
        if (answer.why !== 'unproven') set({ closedTrouble: answer.why });
        return;
      }
      set({ closed: answer.read, closedTrouble: null, marks: { ...state.marks, closed: mark } });
    });
  }

  function readTask(id: string): void {
    let serial = reads.tasks.get(id);
    if (serial === undefined) reads.tasks.set(id, (serial = reader.serial()));
    reader.run(serial, reading, () => deps.api.task(id), (answer: TaskAnswer, mark) => {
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
    // A connection's reads are its own: what was in flight on an earlier one no longer holds a read back, and is applied
    // only where nothing read since has been
    opened() {
      const live = reader.next();
      reader.letGo();
      set({ on: false, live });
      tick();
    },
    board() {
      if (!state.on) set({ on: true });
      tick();
      readBoard();
      readClosed();
    },
    ended() {
      reader.next();
      set({ live: null });
      tick();
    },
    resumed() {
      if (state.live !== null) return;
      const live = reader.next();
      reader.letGo();
      set({ live });
      tick();
      readBoard();
      readClosed();
    },
    reset() {
      pairing += 1;
      reader.forget();
      const live = reader.next();
      set({ on: false, board: null, trouble: null, closed: null, closedTrouble: null, tasks: {}, taskTrouble: {}, memory: EMPTY_BOARD_MEMORY, view: kept(), live: state.live === null ? null : live, marks: NO_MARKS });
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
    takesReopen: () => takesReopenOf(state),
    takesFiles: () => takesFilesOf(state),
    takesDefer: () => takesDeferOf(state),
    takesDismiss: () => takesDismissOf(state),
    remember(update) {
      set({ memory: update(state.memory) });
    },
    setView(view) {
      set({ view });
      keepView(view, deps.storage);
    },
  };
}
