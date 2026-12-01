// The window's store of this machine's Task Board (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18; Q4,
// Q5), over the wire's `taskBoard.*` (§16): the board's state, which the sidebar's Tasks row draws from; and, while the
// board's page is open, the snapshot, the closed tasks, one task's reads and the board's memory, which the page hands
// B2's components. It is the local page's store (apps/sheet-page/src/board/store.ts) in the app's terms: its connection
// is the window's link to its own machine, and its clock while the page shows.
//
// The state is read once the link is ready and taken from every `taskBoard.changed`, which carries it whole. While the
// page is open the snapshot is read at its opening, at each change, and every BOARD_SHOWN_MS while the window is visible;
// the closed tasks while their tab shows, at its showing, at each change, and at the interval while they were not listed;
// one task for the page's task where the snapshot does not hold it (a closed task's card, or a snapshot that could not
// be read), after each snapshot read, and after an act on a task was answered.
// A change whose `seq` is the one already applied reads nothing: every write moves the `seq` (a `shown`, a `seen` and a
// comment among them), and such a change is a read failing or recovering, or the wake's word. With the page closed
// nothing but the state is read. The state, the snapshot and the closed tasks each keep one read in flight and one
// queued. The task reads share one lane for the window, one in flight, since each is its own `task show`; behind it wait
// at most an act's read back and the latest choice of the page's task. When the read out lands the act's goes first,
// then the choice, only while its task is still the page's and the snapshot does not hold it. An answer is applied only where no read of the same kind (of the same task) started
// after it has been. A hidden window lets the interval pass and reads once when shown again; what a change asks for it
// reads at once, since a window behind another is still on screen.
//
// Current (Q5; B2's P21) belongs to the card drawn, not to the task's id: `cardOf` picks the one read a card draws a task
// from (the later `seq`, and of two at one `seq` the later started), and that same read says whether it is current: it
// was started and applied in this generation of the link. The link is the one the `taskBoard.*` commands ride: main's to
// this machine's `mawsd`, which the window hears as the local machine's state in `machines.changed` (its `capabilities`,
// present while a daemon is welcomed on it and absent while none is; src/main/machines/project-acts-peer.ts), not the
// engine host's state `host.status` says. Each time the link is ready a generation starts; a link that leaves ready
// makes every task not current at once, the board staying on screen, and a card read before it offers no new act until
// a read of the new generation has landed.
//
// Its client is a parameter, as `stores/sheet.ts`'s is: the store imports no IPC client of its own.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { BoardState } from '@shared/ipc/schema/task-board';
import type { BoardRead, BoardTask, TaskRead } from '@shared/task-board/model';
import { EMPTY_BOARD_MEMORY, type BoardMemory } from '../task-board';

export const BOARD_SHOWN_MS = 4_000; // B2's P8: a window showing the board reads it this often while visible

export type ReadTrouble = 'unavailable' | 'failed'; // a read the wire did not answer: the services away, or anything else

// What the store knows of an applied read: when it was started, in one order every kind of read shares (never the order
// answers arrive in), and the generation of the link it was started and applied in, null where it was not
export interface ReadMark {
  at: number;
  fresh: number | null;
}

export interface TaskBoardState {
  state: BoardState | null; // the board's state as last heard (`taskBoard.state` or `taskBoard.changed`); null before either
  stateTrouble: ReadTrouble | null; // the last state read was not had, and none was heard since
  live: number | null; // the generation of main's link to this machine's daemon, null while it is not ready
  board: BoardRead | null; // the last snapshot read applied, sminos's own word where it could not read
  trouble: ReadTrouble | null; // the last snapshot read was not had; `board` stays
  closed: BoardRead | null; // the closed tasks, once their tab has shown
  closedTrouble: ReadTrouble | null;
  tasks: Readonly<Record<string, TaskRead>>; // one task's reads, by the id asked
  taskTrouble: Readonly<Record<string, ReadTrouble>>; // a task's last read not had, until one is
  memory: BoardMemory; // the board's memory for the window's life (B2's §13), never stored
  marks: { board: ReadMark | null; closed: ReadMark | null; tasks: Readonly<Record<string, ReadMark>> };
}

const NO_MARKS: TaskBoardState['marks'] = { board: null, closed: null, tasks: {} };
const empty = (): TaskBoardState => ({ state: null, stateTrouble: null, live: null, board: null, trouble: null, closed: null, closedTrouble: null, tasks: {}, taskTrouble: {}, memory: EMPTY_BOARD_MEMORY, marks: NO_MARKS });

export const useTaskBoard = create<TaskBoardState>(() => empty());

/**
 * The task a card draws, from the one read it draws from: whichever read carries it at the later `seq` (the snapshot,
 * its own, or the closed tasks'), and of two at one `seq` the one started later, since a task's `seq` does not move
 * when its asker stops. `seq` is that read's, which a `seen` names; `current` is that same read's (Q5): started and
 * applied in the link's present generation. A task drawn from the closed list is never current: it offers no act.
 */
export function cardOf(state: TaskBoardState, id: string): { task: BoardTask; seq: number; current: boolean } | null {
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

/** What B2's `TaskBoard` is handed for a card: the task, 'none' where the store holds no such task, why it could not be read, or null while it is not read. */
export function chosenOf(
  state: TaskBoardState,
  id: string,
): { task: BoardTask; seq: number } | 'none' | Extract<TaskRead, { ok: false }> | { trouble: ReadTrouble } | null {
  const card = cardOf(state, id);
  if (card !== null) return { task: card.task, seq: card.seq };
  const trouble = state.taskTrouble[id];
  if (trouble !== undefined) return { trouble };
  const own = state.tasks[id];
  if (own === undefined) return null;
  if (!own.ok) return own;
  return own.task === null ? 'none' : null;
}

/** Q7: MAWS on this machine starts a MAWS-run session an act asked to wake, as the board's state last said; false while off or unknown. */
export const wakesMawsOf = (state: Pick<TaskBoardState, 'state'>): boolean => state.state?.on === true && state.state.wakesMaws;

/** The board is on, as its state last said (Q2). */
export const boardOnOf = (state: Pick<TaskBoardState, 'state'>): boolean => state.state?.on === true;

export interface TaskBoardDeps {
  visible?(): boolean; // the window is visible; the document's own by default
  watchVisibility?(listener: () => void): () => void; // the window's visibility changed; the document's own by default
}

interface Controller {
  show(place: { task: string | null } | null): void;
  showClosed(shown: boolean): void;
  acted(task: string): void;
}

let controller: Controller | null = null;

/** What the page and its host ask of the store; nothing is read before `connectTaskBoard`. */
export const taskBoard = {
  /** The board's page and the task it shows, or null when it is closed. */
  show: (place: { task: string | null } | null): void => controller?.show(place),
  /** The Closed tab shows, or no longer does. */
  showClosed: (shown: boolean): void => controller?.showClosed(shown),
  /** An act on the task was answered: its card draws the store's account of it. */
  acted: (task: string): void => controller?.acted(task),
  /** Q5: the read the task's card draws from is current. */
  current: (task: string): boolean => cardOf(useTaskBoard.getState(), task)?.current ?? false,
  /** Applies an update to the board's memory as it stands now (B2's `onMemory`). */
  remember: (update: (memory: BoardMemory) => BoardMemory): void => {
    const { memory } = useTaskBoard.getState();
    const next = update(memory);
    if (next !== memory) useTaskBoard.setState({ memory: next });
  },
};

// One kind of read: one in flight (`out`, its count) and one queued; an answer applied only where no read of its kind
// started after it has been
interface Serial {
  asked: number;
  applied: number;
  out: number | null;
  queued: boolean;
}
const serial = (): Serial => ({ asked: 0, applied: 0, out: null, queued: false });

type Answer<T> = { ok: true; value: T } | { ok: false; trouble: ReadTrouble };

const documentVisible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
const documentVisibility = (listener: () => void) => {
  if (typeof document === 'undefined') return () => {};
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
};

// Main's link to this machine's daemon is ready: the local machine's state names capabilities, which main reads from the
// daemon's welcome on that link and drops when it closes
const daemonLinked = (machines: readonly MachineState[]) => machines.find((machine) => machine.local)?.capabilities !== undefined;

// A read in the window's one lane of task reads: a choice of the page's task, or an act's read back
type TaskAsk = { task: string; by: 'choice' | 'act' };

export function connectTaskBoard(client: MawsBridge, deps: TaskBoardDeps = {}): () => void {
  const visible = deps.visible ?? documentVisible;
  const get = useTaskBoard.getState;
  const set = (next: Partial<TaskBoardState>) => useTaskBoard.setState(next);
  let alive = true;
  let place: { task: string | null } | null = null;
  let closedShown = false;
  let generation = 0;
  let started = 0; // each read's place in the order reads were started, shared by every kind
  let heard = 0; // the state changes heard, so a state read answered after one is not applied over it
  let machinesHeard = 0; // likewise for the machines' states, which say the link's
  const reads = { state: serial(), board: serial(), closed: serial() };
  const tasks = { out: null as number | null, act: null as string | null, choice: null as string | null, applied: new Map<string, number>() };
  let timer: ReturnType<typeof setInterval> | null = null;

  // A read the wire did not answer: the machine's services away, or anything else
  const asked = async <T>(run: () => Promise<{ ok: true; value: T } | { ok: false; error: { code: string } }>): Promise<Answer<T>> => {
    try {
      const result = await run();
      return result.ok ? { ok: true, value: result.value } : { ok: false, trouble: result.error.code === 'host_unavailable' ? 'unavailable' : 'failed' };
    } catch {
      return { ok: false, trouble: 'failed' };
    }
  };

  const linked = () => alive && get().live !== null;
  const on = () => boardOnOf(get());
  const onScreen = () => linked() && on() && place !== null; // the page's reads may go

  // The interval runs while the page is open on a linked board; a tick reads only while the window is visible
  function tick(): void {
    if (onScreen() && timer === null)
      timer = setInterval(() => {
        if (!visible()) return;
        readBoard();
        // a Closed list not had (the wire's failure, or sminos's word that it could not list) is tried again while its tab shows
        if (get().closedTrouble !== null || get().closed?.ok === false) readClosed();
      }, BOARD_SHOWN_MS);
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
    const at = { generation, started };
    void ask().then((answer) => {
      if (!alive) return;
      if (count > reader.applied) {
        reader.applied = count;
        apply(answer, { at: at.started, fresh: at.generation === generation && get().live === generation ? generation : null });
      }
      if (reader.out !== count) return; // let go of at the link's return: a later read is the one in flight
      reader.out = null;
      if (reader.queued) {
        reader.queued = false;
        run(reader, may, ask, apply);
      }
    });
  }

  // The board's state, from a read or a change heard. A change of the store's `seq` reads what the page shows again.
  function applyState(next: BoardState): void {
    const before = get().state;
    set({ state: next, stateTrouble: null });
    tick();
    if (!next.on) return;
    if (before !== null && before.on && before.seq === next.seq) return;
    readBoard();
    readClosed();
  }

  function readState(): void {
    const since = heard;
    run(reads.state, linked, () => asked(() => client.invoke('taskBoard.state', {})), (answer) => {
      if (heard !== since) return; // a change heard since it was asked is newer
      if (answer.ok) applyState(answer.value);
      else set({ stateTrouble: answer.trouble });
    });
  }

  function readBoard(): void {
    run(reads.board, onScreen, () => asked(() => client.invoke('taskBoard.board', {})), (answer, mark) => {
      if (!answer.ok) {
        set({ trouble: answer.trouble });
        return readPlaced();
      }
      set({ board: answer.value, trouble: null, marks: { ...get().marks, board: mark } });
      readPlaced();
    });
  }

  function readClosed(): void {
    run(reads.closed, () => closedShown && onScreen(), () => asked(() => client.invoke('taskBoard.closed', {})), (answer, mark) => {
      if (!answer.ok) return set({ closedTrouble: answer.trouble });
      set({ closed: answer.value, closedTrouble: null, marks: { ...get().marks, closed: mark } });
    });
  }

  // One task's read in the window's lane: now, or waiting behind the one out. A newer choice takes a waiting choice's
  // place; the first act's read back waits until it goes, a later one's left to the read the act's write brings
  function readTask(ask: TaskAsk): void {
    if (!onScreen()) return;
    if (tasks.out !== null) {
      if (ask.by === 'choice') tasks.choice = ask.task;
      else tasks.act ??= ask.task;
      return;
    }
    started += 1;
    const at = { generation, started };
    tasks.out = at.started;
    const id = ask.task;
    void asked(() => client.invoke('taskBoard.task', { task: id })).then((answer) => {
      if (!alive) return;
      if (at.started > (tasks.applied.get(id) ?? 0)) {
        tasks.applied.set(id, at.started);
        const mark = { at: at.started, fresh: at.generation === generation && get().live === generation ? generation : null };
        if (!answer.ok) set({ taskTrouble: { ...get().taskTrouble, [id]: answer.trouble } });
        else {
          const taskTrouble = Object.fromEntries(Object.entries(get().taskTrouble).filter(([task]) => task !== id));
          set({ tasks: { ...get().tasks, [id]: answer.value }, taskTrouble, marks: { ...get().marks, tasks: { ...get().marks.tasks, [id]: mark } } });
        }
      }
      if (tasks.out !== at.started) return; // let go of at the link's return: a later read is the one out
      tasks.out = null;
      const act = tasks.act;
      if (act !== null) {
        tasks.act = null;
        readTask({ task: act, by: 'act' }); // the choice waits behind it
      } else {
        const choice = tasks.choice;
        tasks.choice = null;
        if (choice !== null && placedUnread() === choice) readTask({ task: choice, by: 'choice' });
      }
    });
  }

  // The page's task, where the snapshot shown does not hold it. A snapshot that did not read (sminos's own word that it
  // could not, or the wire's failure with none kept) holds no task; before the first one is in, it may
  const placedUnread = (): string | null => {
    const id = place?.task;
    const { board, trouble } = get();
    if (!id || (board === null && trouble === null)) return null;
    return board?.ok && board.board.tasks.some((task) => task.id === id) ? null : id;
  };
  function readPlaced(): void {
    const id = placedUnread();
    if (id !== null) readTask({ task: id, by: 'choice' });
  }

  // The link's reads are its generation's: what was in flight before no longer holds a read back, and is applied only
  // where nothing read since has been
  const freshReads = () => {
    for (const reader of [reads.state, reads.board, reads.closed]) {
      reader.out = null;
      reader.queued = false;
    }
    tasks.out = null;
    tasks.act = tasks.choice = null;
  };

  // Main's link to this machine's daemon: ready starts a generation and reads what is shown; leaving ready ends it,
  // every task not current and the board on screen as it was
  function link(ready: boolean): void {
    if (ready === (get().live !== null)) return;
    generation += 1;
    if (!ready) {
      set({ live: null });
      return tick();
    }
    freshReads();
    set({ live: generation });
    tick();
    readState();
    readBoard();
    readClosed();
  }

  const offs = [
    client.on('taskBoard.changed', (next, { machine }) => {
      if (machine !== client.localMachine) return;
      heard += 1;
      applyState(next);
    }),
    client.on('machines.changed', ({ machines }) => {
      machinesHeard += 1;
      link(daemonLinked(machines));
    }),
    // Shown again: one read of what is on screen, since a hidden window let the interval pass
    (deps.watchVisibility ?? documentVisibility)(() => {
      if (!visible()) return;
      readBoard();
      readClosed();
    }),
  ];
  const machinesAsked = machinesHeard;
  void client.invoke('machines.list', undefined).then(
    (result) => {
      if (alive && result.ok && machinesHeard === machinesAsked) link(daemonLinked(result.value.machines));
    },
    () => {},
  );

  controller = {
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
    acted: (task) => readTask({ task, by: 'act' }),
  };
  const mine = controller;

  return () => {
    alive = false;
    for (const off of offs) off();
    if (timer !== null) clearInterval(timer);
    timer = null;
    if (controller === mine) controller = null;
  };
}

// Tests: the store back to empty, and no connection.
export function resetTaskBoardStore(): void {
  controller = null;
  useTaskBoard.setState(empty());
}
