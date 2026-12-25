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
// nothing but the state is read, unless a session's surface watches (below).
// The state, the snapshot and the closed tasks each keep one read in flight and one queued. The task reads share one
// lane for the window, one in flight, since each is its own `task show`; behind it wait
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
// a read of the new generation has landed. That rule and the reader that queues the reads are the local page's store's
// too, stated once in @shared/task-board/reads (B6's §26).
//
// The list's view, each tab's filters and sort (the Task Board's B6, W16, W17), is the window's too, kept across launches
// under the layout key `taskBoard.view`: read once, when the page first opens, an absent or unreadable value read as the
// default view, and written whole at each change; a change made before the read answered wins over what it reads.
//
// With the page closed, a session's surfaces (its open tasks on its cards, the task numbers in its messages) watch the
// board (`taskBoard.watch`), with far fewer reads than the page's: the snapshot only where it is stale (a new link, or a
// change heard since it was asked for), never on an interval and never while the window is hidden; and the closed tasks,
// which only the numbers need, at a new link or after a change nobody watched. They draw from `open` and `titles`,
// which a read that was not answered leaves as they were.
//
// Its client is a parameter, as `stores/sheet.ts`'s is: the store imports no IPC client of its own.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { BoardState } from '@shared/ipc/schema/task-board';
import type { BoardRead, BoardTask, TaskRead } from '@shared/task-board/model';
import { cardOf as cardOfReads, chosenOf as chosenOfReads, createReader, takesDeferOf as takesDeferOfReads, takesDismissOf as takesDismissOfReads, takesFilesOf as takesFilesOfReads, takesReopenOf as takesReopenOfReads, type ReadMark, type ReadTrouble } from '@shared/task-board/reads';
import { DEFAULT_BOARD_VIEW, readBoardView, type BoardView } from '@shared/task-board/view';
import { EMPTY_BOARD_MEMORY, type BoardMemory } from '../task-board';
import { sameValue } from './same'; // perf-under-load M7

export type { ReadMark, ReadTrouble } from '@shared/task-board/reads';

export const AGAIN_MS = [5_000, 15_000, 60_000] as const; // with no page of the board open, a read that failed goes again, ever later
export const BOARD_SHOWN_MS = 4_000; // B2's P8: a window showing the board reads it this often while visible
export const BOARD_VIEW_KEY = 'taskBoard.view'; // the layout key the window keeps its view under (B6's W17)

export interface TaskBoardState {
  state: BoardState | null; // the board's state as last heard (`taskBoard.state` or `taskBoard.changed`); null before either
  stateTrouble: ReadTrouble | null; // the last state read was not had, and none was heard since
  live: number | null; // the generation of main's link to this machine's daemon, null while it is not ready
  board: BoardRead | null; // the last snapshot read applied, sminos's own word where it could not read
  trouble: ReadTrouble | null; // the last snapshot read was not had; `board` stays
  closed: BoardRead | null; // the closed tasks, once their tab has shown
  closedTrouble: ReadTrouble | null;
  open: readonly BoardTask[]; // the tasks of the last snapshot that was answered, kept through one that was not
  titles: ReadonlyMap<string, string>; // the title of every task a snapshot or a closed list has held, by its id: a closed task stays known
  tasks: Readonly<Record<string, TaskRead>>; // one task's reads, by the id asked
  taskTrouble: Readonly<Record<string, ReadTrouble>>; // a task's last read not had, until one is
  memory: BoardMemory; // the board's memory for the window's life (B2's §13), never stored
  view: BoardView; // the list's view, kept under BOARD_VIEW_KEY (B6's W17)
  marks: { board: ReadMark | null; closed: ReadMark | null; tasks: Readonly<Record<string, ReadMark>> };
}

const NO_MARKS: TaskBoardState['marks'] = { board: null, closed: null, tasks: {} };
const empty = (): TaskBoardState => ({ state: null, stateTrouble: null, live: null, board: null, trouble: null, closed: null, closedTrouble: null, open: [], titles: new Map(), tasks: {}, taskTrouble: {}, memory: EMPTY_BOARD_MEMORY, view: DEFAULT_BOARD_VIEW, marks: NO_MARKS });

export const useTaskBoard = create<TaskBoardState>(() => empty());

/** The task a card draws, over the window's store: @shared/task-board/reads' `cardOf`. */
export const cardOf: (state: TaskBoardState, id: string) => ReturnType<typeof cardOfReads> = cardOfReads;

/** What B2's `TaskBoard` is handed for a card, over the window's store: @shared/task-board/reads' `chosenOf`. */
export const chosenOf: (state: TaskBoardState, id: string) => ReturnType<typeof chosenOfReads> = chosenOfReads;

/** B6's W19: the door takes a reopen, as a snapshot read of the link's present generation said (@shared/task-board/reads). */
export const takesReopenOf: (state: TaskBoardState) => boolean = takesReopenOfReads;

/** B7's Y23: the door and the service take files, as a snapshot read of the link's present generation said (@shared/task-board/reads). */
export const takesFilesOf: (state: TaskBoardState) => boolean = takesFilesOfReads;

/** B8's L16: the door and the service take a deferral, as a snapshot read of the link's present generation said (@shared/task-board/reads). */
export const takesDeferOf: (state: TaskBoardState) => boolean = takesDeferOfReads;

/** B8's L36: the door and the service take a dismissal, as a snapshot read of the link's present generation said (@shared/task-board/reads). */
export const takesDismissOf: (state: TaskBoardState) => boolean = takesDismissOfReads;

/** Q7: MAWS on this machine starts a MAWS-run session an act asked to wake, as the board's state last said; false while off or unknown. */
export const wakesMawsOf = (state: Pick<TaskBoardState, 'state'>): boolean => state.state?.on === true && state.state.wakesMaws;

/** The board is on, as its state last said (Q2). */
export const boardOnOf = (state: Pick<TaskBoardState, 'state'>): boolean => state.state?.on === true;

export interface TaskBoardDeps {
  visible?(): boolean; // the window is visible; the document's own by default
  watchVisibility?(listener: () => void): () => void; // the window's visibility changed; the document's own by default
}

interface Controller {
  watched(): void;
  show(place: { task: string | null } | null): void;
  showClosed(shown: boolean): void;
  acted(task: string): void;
  setView(view: BoardView): void;
}

let controller: Controller | null = null;

// The session surfaces that watch, whether or not the store is connected yet (a child's effect runs before the app's)
const watches = new Set<{ closed: boolean }>();

/** What the page and its host ask of the store; nothing is read before `connectTaskBoard`. */
export const taskBoard = {
  /** The board's page and the task it shows, or null when it is closed. */
  show: (place: { task: string | null } | null): void => controller?.show(place),
  /** A session's surface draws from `open`, and with `closed` from `titles`: both are kept read until the release. */
  watch: ({ closed = false }: { closed?: boolean } = {}): (() => void) => {
    const held = { closed };
    watches.add(held);
    controller?.watched();
    return () => void watches.delete(held);
  },
  /** The Closed tab shows, or no longer does. */
  showClosed: (shown: boolean): void => controller?.showClosed(shown),
  /** An act on the task was answered: its card draws the store's account of it. */
  acted: (task: string): void => controller?.acted(task),
  /** Q5: the read the task's card draws from is current. */
  current: (task: string): boolean => cardOf(useTaskBoard.getState(), task)?.current ?? false,
  /** B6's W19: a snapshot read of the link's present generation says the door takes a reopen. */
  takesReopen: (): boolean => takesReopenOf(useTaskBoard.getState()),
  /** B7's Y23: a snapshot read of the link's present generation says the door and the service take files. */
  takesFiles: (): boolean => takesFilesOf(useTaskBoard.getState()),
  /** B8's L16: a snapshot read of the link's present generation says the door and the service take a deferral. */
  takesDefer: (): boolean => takesDeferOf(useTaskBoard.getState()),
  /** B8's L36: a snapshot read of the link's present generation says the door and the service take a dismissal. */
  takesDismiss: (): boolean => takesDismissOf(useTaskBoard.getState()),
  /** The person changed the list's view: the window's at once, and kept (B6's W17). */
  setView: (view: BoardView): void => (controller === null ? useTaskBoard.setState({ view }) : controller.setView(view)),
  /** Applies an update to the board's memory as it stands now (B2's `onMemory`). */
  remember: (update: (memory: BoardMemory) => BoardMemory): void => {
    const { memory } = useTaskBoard.getState();
    const next = update(memory);
    if (next !== memory) useTaskBoard.setState({ memory: next });
  },
};

// The titles with a read's tasks among them; the same map where it adds and changes none
function withTitles(titles: ReadonlyMap<string, string>, tasks: readonly BoardTask[]): ReadonlyMap<string, string> {
  const moved = tasks.filter((task) => titles.get(task.id) !== task.title);
  return moved.length === 0 ? titles : new Map([...titles, ...moved.map((task) => [task.id, task.title] as const)]);
}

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
  const stale = { board: true, closed: true }; // for the watchers: a read is owed
  let heard = 0; // the state changes heard, so a state read answered after one is not applied over it
  let machinesHeard = 0; // likewise for the machines' states, which say the link's
  const reader = createReader(() => get().live);
  const reads = { state: reader.serial(), board: reader.serial(), closed: reader.serial() };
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

  const watching = () => linked() && on() && visible() && watches.size > 0;
  const mayBoard = () => onScreen() || watching();
  const watchingClosed = () => watching() && [...watches].some((watch) => watch.closed);
  const mayClosed = () => (closedShown && onScreen()) || (stale.closed && watchingClosed());
  // What the watchers are owed; the page, while it is open, reads the snapshot for them
  const readOwed = () => {
    if (place === null && stale.board) readBoard();
    if (stale.closed) readClosed();
  };

  // A session's surface or the Inbox shows tasks with no page open, whose interval would read again
  let again: { timer: ReturnType<typeof setTimeout> | null; tries: number } = { timer: null, tries: 0 };
  function readAgain(): void {
    if (again.timer !== null || watches.size === 0 || !linked()) return;
    const timer = setTimeout(() => {
      again = { timer: null, tries: again.tries + 1 };
      if (watches.size === 0 || !linked() || !visible()) return; // shown again, the window reads what is owed
      if (get().stateTrouble !== null) readState();
      else readOwed();
    }, AGAIN_MS[Math.min(again.tries, AGAIN_MS.length - 1)]);
    again = { timer, tries: again.tries };
  }

  // The interval runs while the page is open on a linked board; a tick reads only while the window is visible
  function tick(): void {
    if (onScreen() && timer === null)
      timer = setInterval(() => {
        if (!visible()) return;
        readBoard();
        // a Closed list not had (the wire's failure, or sminos's word that it could not list) is tried again while its tab shows
        if (closedShown && (get().closedTrouble !== null || get().closed?.ok === false)) readClosed();
      }, BOARD_SHOWN_MS);
    else if (!onScreen() && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  // The board's state, from a read or a change heard. A change of the store's `seq` reads what the page shows again.
  function applyState(next: BoardState): void {
    const before = get().state;
    set({ state: next, stateTrouble: null });
    tick();
    if (!next.on) return;
    // The same `seq`: the counts moved with no write (a deferral's day, an asker's end), or a read failed or recovered
    if (before !== null && before.on && before.seq === next.seq) return place === null && next.why === null ? readOwed() : undefined;
    readBoard();
    readClosed();
  }

  function readState(): void {
    const since = heard;
    reader.run(reads.state, linked, () => asked(() => client.invoke('taskBoard.state', {})), (answer) => {
      if (heard !== since) return; // a change heard since it was asked is newer
      if (answer.ok) applyState(answer.value);
      else {
        set({ stateTrouble: answer.trouble });
        readAgain();
      }
    });
  }

  function readBoard(): void {
    reader.run(reads.board, mayBoard, () => ((stale.board = false), asked(() => client.invoke('taskBoard.board', {}))), (answer, mark) => {
      if (!answer.ok || !answer.value.ok) {
        stale.board = true;
        readAgain();
      } else again.tries = 0;
      if (!answer.ok) {
        set({ trouble: answer.trouble });
        return readPlaced();
      }
      // perf-under-load M7 (board 951): the same board again keeps the snapshot held, so nothing that reads it re-derives
      const board = sameValue(get().board, answer.value) ? get().board : answer.value;
      set({ board, ...(board?.ok && { open: board.board.tasks, titles: withTitles(get().titles, board.board.tasks) }), trouble: null, marks: { ...get().marks, board: mark } });
      readPlaced();
    });
  }

  function readClosed(): void {
    reader.run(reads.closed, mayClosed, () => ((stale.closed = false), asked(() => client.invoke('taskBoard.closed', {}))), (answer, mark) => {
      if (!answer.ok || !answer.value.ok) stale.closed = true;
      if (!answer.ok) return set({ closedTrouble: answer.trouble });
      const closed = sameValue(get().closed, answer.value) ? get().closed : answer.value; // M7: as the board's
      set({ closed, ...(closed?.ok && { titles: withTitles(get().titles, closed.board.tasks) }), closedTrouble: null, marks: { ...get().marks, closed: mark } });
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
    const read = reader.start();
    tasks.out = read.at;
    const id = ask.task;
    void asked(() => client.invoke('taskBoard.task', { task: id })).then((answer) => {
      if (!read.held()) return;
      if (read.at > (tasks.applied.get(id) ?? 0)) {
        tasks.applied.set(id, read.at);
        const mark = read.mark();
        if (!answer.ok) set({ taskTrouble: { ...get().taskTrouble, [id]: answer.trouble } });
        else {
          const taskTrouble = Object.fromEntries(Object.entries(get().taskTrouble).filter(([task]) => task !== id));
          set({ tasks: { ...get().tasks, [id]: answer.value }, taskTrouble, marks: { ...get().marks, tasks: { ...get().marks.tasks, [id]: mark } } });
        }
      }
      if (tasks.out !== read.at) return; // let go of at the link's return: a later read is the one out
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
    reader.letGo();
    tasks.out = null;
    tasks.act = tasks.choice = null;
  };

  // Main's link to this machine's daemon: ready starts a generation and reads what is shown; leaving ready ends it,
  // every task not current and the board on screen as it was
  function link(ready: boolean): void {
    if (ready === (get().live !== null)) return;
    const live = reader.next();
    if (!ready) {
      set({ live: null });
      return tick();
    }
    freshReads();
    stale.board = stale.closed = true;
    set({ live });
    tick();
    readState();
    readBoard();
    readClosed();
  }

  const offs = [
    client.on('taskBoard.changed', (next, { machine }) => {
      if (machine !== client.localMachine) return;
      heard += 1;
      stale.board = true;
      stale.closed ||= !watchingClosed(); // a watcher's snapshots see every task before it closes; unwatched, one may open and close unread
      applyState(next);
    }),
    client.on('machines.changed', ({ machines }) => {
      machinesHeard += 1;
      link(daemonLinked(machines));
    }),
    // Shown again: one read of what is on screen, since a hidden window let the interval pass
    (deps.watchVisibility ?? documentVisibility)(() => {
      if (!visible()) return;
      if (place === null) return get().stateTrouble !== null ? readState() : readOwed();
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

  // The view kept: read once, at the page's first opening; a change the person made before the read answered stands
  let viewAsked = false;
  let viewChosen = false;
  function readView(): void {
    if (viewAsked) return;
    viewAsked = true;
    void client.invoke('layout.get', { key: BOARD_VIEW_KEY }).then(
      (result) => {
        if (!result.ok) console.error(`[task-board] layout.get ${BOARD_VIEW_KEY} failed; the board at its default view`, result.error);
        else if (alive && !viewChosen) set({ view: readBoardView(result.value.value) });
      },
      (error: unknown) => console.error(`[task-board] layout.get ${BOARD_VIEW_KEY} failed; the board at its default view`, error),
    );
  }

  controller = {
    watched: readOwed,
    show(next) {
      const before = place;
      place = next;
      tick();
      if (next === null) return readOwed();
      readView();
      if (before === null) {
        readBoard();
        if (closedShown && (stale.closed || get().closed === null)) readClosed(); // a list left at its Closed tab
      }
      if (before === null || before.task !== next.task) readPlaced();
    },
    showClosed(shown) {
      const before = closedShown;
      closedShown = shown;
      if (shown && !before) readClosed();
    },
    acted: (task) => readTask({ task, by: 'act' }),
    setView(view) {
      viewChosen = true;
      set({ view });
      const failed = (error: unknown) => console.error(`[task-board] layout.set ${BOARD_VIEW_KEY} failed; the view stands for this window`, error);
      void client.invoke('layout.set', { key: BOARD_VIEW_KEY, value: { version: 1, ...view } }).then((result) => void (!result.ok && failed(result.error)), failed);
    },
  };
  const mine = controller;

  return () => {
    alive = false;
    reader.forget();
    for (const off of offs) off();
    if (timer !== null) clearInterval(timer);
    timer = null;
    if (again.timer !== null) clearTimeout(again.timer);
    if (controller === mine) controller = null;
  };
}

// Tests: the store back to empty, and no connection.
export function resetTaskBoardStore(): void {
  controller = null;
  watches.clear();
  useTaskBoard.setState(empty());
}
