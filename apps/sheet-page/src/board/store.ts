// The board's store (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §12; P8, P17, P21), in the terms of
// the sheet's (../store.ts). The tab is the reader's clock: it reads the snapshot when its place becomes the board, at
// each `board` message while it is there, and every BOARD_EVERY_MS while it is there and the document is visible;
// never on another place. The closed tasks are read while their tab shows, at its showing and at each `board` message.
// One task is read for the task the path names when the snapshot shown does not hold it, and after an act on a task
// was answered, so a card draws what the store has. Each of those reads keeps one in flight and one queued, and an
// answer is applied only when no read started after it has been.
//
// `on` is false from a connection's `paired` until that connection sends a `board` message, and while it is false
// nothing of the board is read. Nothing is read either while the connection is not open (from any end of it until its
// next `paired`, or its return from `unavailable`), so no board request leaves a tab whose connection is not proven.
//
// Current (P21): each `paired`, each end of the connection and each return from `unavailable` starts a generation; a
// task is current once a read that carries it (the snapshot, or its own), started in a generation while the connection
// was open, has been applied in that same generation. So every end of the connection makes every task not current, the
// board staying on screen, and a card older than its connection offers no new act. A pairing that ends or changes
// (`reset`) lets go of everything read under it, the board's memory with it, and no read still out is applied.
//
// The memory (R/task-board's BoardMemory) is kept here, outside the components, for the page's life: it is never
// stored in the browser (P11).
import type { BoardRead, BoardTask, TaskRead } from '@shared/task-board/model';
import { EMPTY_BOARD_MEMORY, type BoardMemory } from '../../../../src/renderer/src/task-board';
import type { BoardAnswer, BoardApi, TaskAnswer } from '../api';

export const BOARD_EVERY_MS = 4_000; // P8: within X3's five seconds seen on the page, a read's own time included

export interface BoardState {
  on: boolean; // this connection said the board is on (its first `board` message)
  board: BoardRead | null; // the last snapshot read applied under this pairing, the service's own word where it could not read
  trouble: 'unavailable' | 'failed' | null; // the last snapshot read was not had (the spine away, or no answer); `board` stays
  closed: BoardRead | null; // the closed tasks, once their tab has shown
  tasks: Readonly<Record<string, TaskRead>>; // one task's reads, by the id asked
  memory: BoardMemory;
}

export interface BoardStore {
  state(): BoardState;
  subscribe(listener: () => void): () => void;
  opened(): void; // a connection reached `paired`: a new generation, and `on` false until its first `board` message
  board(stamp: string): void; // a `board` message: the board is on, and is read where it shows
  ended(): void; // any end of the connection: `unavailable`, a loss, a refusal, the tab let go
  resumed(): void; // the connection is back from `unavailable` with no new `paired`
  reset(): void; // the pairing ended or changed
  show(place: { task: string | null } | null): void; // the board's place and the task it names, or another place
  showClosed(shown: boolean): void; // the Closed tab
  acted(task: string): void; // an act on the task was answered: its card draws the store's account of it
  current(task: string): boolean; // P21
  remember(update: (memory: BoardMemory) => BoardMemory): void;
}

export interface BoardStoreDeps {
  api: Pick<BoardApi, 'board' | 'closed' | 'task'>;
  visible?(): boolean; // the document is visible; the browser's own by default
}

/** The task a card draws: from whichever read carries it at the later `seq`, the snapshot, its own or the closed tasks'. */
export function boardTaskOf(state: BoardState, id: string): BoardTask | null {
  const reads: { seq: number; task: BoardTask | undefined }[] = [];
  if (state.board?.ok) reads.push({ seq: state.board.board.seq, task: state.board.board.tasks.find((task) => task.id === id) });
  const own = state.tasks[id];
  if (own?.ok && own.task !== null) reads.push({ seq: own.seq, task: own.task });
  if (state.closed?.ok) reads.push({ seq: state.closed.board.seq, task: state.closed.board.tasks.find((task) => task.id === id) });
  let best: { seq: number; task: BoardTask } | null = null;
  for (const { seq, task } of reads) if (task !== undefined && (best === null || seq > best.seq)) best = { seq, task };
  return best?.task ?? null;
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

export function createBoardStore(deps: BoardStoreDeps): BoardStore {
  const visible = deps.visible ?? (() => document.visibilityState === 'visible');
  const listeners = new Set<() => void>();
  let state: BoardState = { on: false, board: null, trouble: null, closed: null, tasks: {}, memory: EMPTY_BOARD_MEMORY };
  let place: { task: string | null } | null = null;
  let closedShown = false;
  let open = false; // the connection is paired, or back from `unavailable`, and has not ended since
  let generation = 0;
  let pairing = 0; // moved on by each reset: a read started under an earlier pairing is applied nowhere
  const currentAt = new Map<string, number>(); // each task's generation of the last read applied that carried it
  const reads = { board: serial(), closed: serial(), tasks: new Map<string, Serial>() };
  let timer: ReturnType<typeof setInterval> | null = null;

  const set = (next: Partial<BoardState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const reading = () => open && state.on && place !== null;

  // The interval runs while the board is read at all; each tick reads only while the document is visible
  function tick(): void {
    if (reading() && timer === null) {
      timer = setInterval(() => {
        if (visible()) readBoard();
      }, BOARD_EVERY_MS);
    } else if (!reading() && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  // A read of one kind, run now or queued behind the one in flight. `apply` is handed the answer, whether the read was
  // started in this generation while the connection was open (so what it carries is current), and whether a later one
  // has been applied since.
  function run<T>(reader: Serial, ask: () => Promise<T>, apply: (answer: T, fresh: boolean) => void): void {
    if (!reading()) return;
    if (reader.out !== null) return void (reader.queued = true);
    reader.asked += 1;
    const count = reader.asked;
    reader.out = count;
    const at = { generation, pairing };
    void ask().then((answer) => {
      if (at.pairing !== pairing) return;
      if (count > reader.applied) {
        reader.applied = count;
        apply(answer, at.generation === generation && open);
      }
      if (reader.out !== count) return; // let go of at a connection's start: a later read is the one in flight
      reader.out = null;
      if (reader.queued) {
        reader.queued = false;
        run(reader, ask, apply);
      }
    });
  }

  const carried = (tasks: readonly BoardTask[], fresh: boolean) => {
    if (fresh) for (const task of tasks) currentAt.set(task.id, generation);
  };

  function readBoard(): void {
    run(reads.board, deps.api.board, (answer: BoardAnswer, fresh) => {
      if (!answer.ok) {
        if (answer.why !== 'unproven') set({ trouble: answer.why });
        return;
      }
      if (answer.read.ok) carried(answer.read.board.tasks, fresh);
      set({ board: answer.read, trouble: null });
      readPlaced();
    });
  }

  function readClosed(): void {
    if (!closedShown) return;
    run(reads.closed, deps.api.closed, (answer: BoardAnswer) => {
      if (answer.ok) set({ closed: answer.read });
    });
  }

  function readTask(id: string): void {
    let reader = reads.tasks.get(id);
    if (reader === undefined) reads.tasks.set(id, (reader = serial()));
    run(reader, () => deps.api.task(id), (answer: TaskAnswer, fresh) => {
      if (!answer.ok) return;
      if (answer.read.ok && answer.read.task !== null) carried([answer.read.task], fresh);
      set({ tasks: { ...state.tasks, [id]: answer.read } });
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

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    opened() {
      generation += 1;
      open = true;
      freshReads();
      set({ on: false });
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
      open = false;
      tick();
    },
    resumed() {
      if (open) return;
      generation += 1;
      open = true;
      freshReads();
      tick();
      readBoard();
      readClosed();
    },
    reset() {
      pairing += 1;
      generation += 1;
      currentAt.clear();
      freshReads();
      set({ on: false, board: null, trouble: null, closed: null, tasks: {}, memory: EMPTY_BOARD_MEMORY });
      tick();
    },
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
    current: (task) => open && currentAt.get(task) === generation,
    remember(update) {
      set({ memory: update(state.memory) });
    },
  };
}
