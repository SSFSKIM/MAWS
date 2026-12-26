// The board's page (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18, N3; Q1, Q6): B2's TaskBoard over
// the window's store (../stores/task-board.ts) and the window's host. It was a page of its own until the Inbox took it in
// (docs/doperpowers/specs/2026-12-25-inbox-design.md), whose list it is with Tasks chosen. The
// chosen task is the page's own field: a row the person chooses opens the page at it, which keeps the page mounted, and
// an Open elsewhere is the same address. The page calls neither `viewing` nor `opened`: the board does, for the person's
// own press (B2's P13), so arriving at a task writes nothing. No `hrefOf`, the app having no address for a task, and no
// `pairing`: what a lost link moves is the store's generation (Q5). While the board's switch is off the page says so.
// The list's view is the store's, kept across launches under the layout key `taskBoard.view` (B6's W17).
//
// The hosted store's H8 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, sections 3 to 5): where another Mac
// has a part (./other-macs.ts), the board is handed its parts, this Mac's as ever and one for each other Mac, whose
// tasks are read from the copy at the hub and pressed through it. Whether such a Mac can be reached is this app's own
// link's word, with when that link dropped as how old its tasks are. With no other Mac's part the board is this Mac's
// alone, as before there were others, but for one line where the hub cannot be used and other Macs send their tasks.
import { useCallback, useEffect, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { formatClock, formatDayTime } from '@shared/app/date-format';
import type { BoardRead, BoardTask } from '@shared/task-board/model';
import type { MachineState } from '@shared/ipc/schema/machines';
import { phaseOf, showsOffline } from '@shared/machine/link-phase';
import type { MachineRef } from '@shared/machine/ref';
import type { StoreConnection } from '@shared/store-client/window';
import { unreadSince } from '@shared/store-host/host';
import { usePhaseClock } from '../app/machine-mark';
import { usePlaced } from '../app/shown';
import { ipc } from '../ipc/client';
import { useKept, usePagePlace } from '../pages/place';
import { useMachines } from '../stores/machines';
import { machineName } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { cardOf, chosenOf, takesDeferOf, takesDismissOf, takesFilesOf, takesReopenOf, taskBoard, useTaskBoard, wakesMawsOf } from '../stores/task-board';
import { BOARD_WORDS, TaskBoard, type BoardPart, type BoardPartsProps, type OneBoardProps, type PartCopy, type TaskBoardHost, type TaskRef } from '../task-board';
import { TASKS } from './copy';
import { sessionOfEngine, windowTaskBoardHost } from './host';
import { otherMacs, TASK, useOtherMacs, type OtherMac } from './other-macs';
import { shownHost } from './other-macs-host';
import { ANEW, useListLeftHere, useTabView, useTabViewHere } from './tab-view';

// The window's host, answering what the board draws from the store with what the page read and subscribed to: whether
// the chosen card's read is current, whether MAWS wakes its sessions, and whether the door takes a reopen, files, a
// deferral and a dismissal (B8). A
// new host when any of them moves, so the board draws again for it. The window host's B7 capabilities (a file's bytes,
// a sealed frame and its links, a staging and its admission) and B7c's path opener are handed on as they are, the same
// functions each time, so a host made again for a read moves no file and no frame. B7c's `writerHere` is the page's.
// B9's linked copy's read and its save (§52) are handed on the same way.
function withRead(base: TaskBoardHost, task: string | null, current: boolean, wakes: boolean, takesReopen: boolean, takesFiles: boolean, takesDefer: boolean, takesDismiss: boolean, writerHere: (session: string) => boolean): TaskBoardHost {
  return {
    newKey: () => base.newKey(),
    act: (line) => base.act(line),
    current: (id) => (id === task ? current : base.current(id)),
    wakesMawsSessions: wakes,
    takesReopen,
    takesFiles,
    takesDefer,
    takesDismiss,
    openLink: (url) => base.openLink(url),
    openPath: base.openPath,
    writerHere,
    file: base.file,
    frame: base.frame,
    open: base.open,
    admit: base.admit,
    stage: base.stage,
    linked: base.linked,
    save: base.save,
  };
}

/** Whether a Mac can be reached, by this app's link to it; absent where it has none, and the copy's own time decides.
 *  Offline since its link dropped, or, where no link has stood since the app began, since the Mac last called the hub; its
 *  tasks as of before that where it could not read them itself by then (`unread`). */
function reachableOf(entry: MachineState | undefined, now: number, copy: PartCopy): Pick<PartCopy, 'reachable'> {
  if (entry === undefined) return {};
  if (!showsOffline(phaseOf(entry, now))) return { reachable: true };
  return { reachable: { since: copy.unread !== undefined ? unreadSince(copy) : entry.generation > 0 ? entry.since : copy.heard } };
}

const WIDE_FROM = 680; // beside the Inbox's projects: where the board alone had room for the card beside the list, it still has
const asOf = (since: string, now: number) => (new Date(since).toDateString() === new Date(now).toDateString() ? formatClock(Date.parse(since)) : formatDayTime(Date.parse(since)));

/** What the page says while the hub cannot be used: how old other Macs' tasks are, or, where none is shown and some Mac
 *  sends its tasks, that they are missing. */
function hubOf(connection: StoreConnection, others: boolean): BoardPartsProps['hub'] {
  if (connection.state !== 'down') return null;
  const W = BOARD_WORDS;
  const why = W.hubWhy[connection.cause];
  const acts = W.hubDownActs[connection.cause];
  if (!others) return connection.kinds?.includes(TASK) === true ? { list: W.hubDownAtStart(why), card: why, acts } : null;
  if (connection.since === null) return { list: why, card: why, acts };
  const at = asOf(connection.since, Date.now());
  return { list: W.hubDown(why, at), card: W.hubDownCard(why, at), acts };
}

/** Whether the lists hold a task of a Mac's; null, one whose words did not come here, which names no project. */
type Only = (task: BoardTask | null, on: MachineRef) => boolean;

/** A list of the board with the tasks of one project alone; the same object while neither it nor the project changed. */
function onlyOf(read: BoardRead | null, only: Only | null, on: MachineRef): BoardRead | null {
  return only === null || read === null || !read.ok ? read : { ...read, board: { ...read.board, tasks: read.board.tasks.filter((task) => only(task, on)) } };
}

/** `only`: the tasks the lists hold, where the Inbox shows one project's (../inbox/InboxPage.tsx); a card is any task's. */
export function TaskBoardPage({ task: named, machine: ref, only = null }: { task: string | null; machine?: MachineRef; only?: Only | null }) {
  const elsewhere = ref !== undefined && ref !== ipc.localMachine;
  const task = elsewhere ? null : named; // this Mac's task: its board is never asked for another's
  // perf-under-load M7 (board 951): each value the page draws, apart, so a read that changes none of them (the read
  // marks move with every read) commits nothing; the chosen task's card by its parts, which an equal board keeps
  const on = useTaskBoard((s) => s.state?.on);
  const whole = useTaskBoard((s) => s.board);
  const board = useMemo(() => onlyOf(whole, only, ipc.localMachine), [whole, only]);
  const trouble = useTaskBoard((s) => s.trouble ?? (s.board === null ? s.stateTrouble : null));
  const wholeClosed = useTaskBoard((s) => s.closed);
  const closed = useMemo(() => onlyOf(wholeClosed, only, ipc.localMachine), [wholeClosed, only]);
  const closedTrouble = useTaskBoard((s) => s.closedTrouble);
  const memory = useTaskBoard((s) => s.memory);
  const chosenCard = useTaskBoard(useShallow((s) => (task === null ? null : chosenOf(s, task))));
  // the card asks the host whether its read is current (Q5) and whether MAWS wakes its sessions (Q7). The page subscribes
  // to both and hands the board a host that gives them, so the board draws again when either moves.
  const chosenCurrent = useTaskBoard((s) => task !== null && (cardOf(s, task)?.current ?? false));
  const wakes = useTaskBoard(wakesMawsOf);
  const takesReopen = useTaskBoard(takesReopenOf);
  const takesFiles = useTaskBoard(takesFilesOf);
  const takesDefer = useTaskBoard(takesDeferOf);
  const takesDismiss = useTaskBoard(takesDismissOf);
  const view = useTaskBoard((s) => s.view);
  // as a tab of a session, the board goes and is left by itself (`tab-view.ts`)
  const place = usePagePlace();
  const tabView = useTabView();
  const ownView = useTabViewHere();
  const left = useListLeftHere();
  const { tab } = place;
  useEffect(() => (tab === null ? () => left.setState(ANEW) : undefined), [tab, left]);
  // B7c: whether a card's writer is a session of this machine, from the window's sessions; a new host when they move, so
  // a relative path link is drawn open once its writer's session is here
  const records = useSessions((s) => s.records);
  const writerHere = useCallback((session: string) => sessionOfEngine(session, records, ipc.localMachine) !== null, [records]);
  const host = useMemo(() => withRead(windowTaskBoardHost(), task, chosenCurrent, wakes, takesReopen, takesFiles, takesDefer, takesDismiss, writerHere), [task, chosenCurrent, wakes, takesReopen, takesFiles, takesDefer, takesDismiss, writerHere]);
  const placed = usePlaced(); // a tab in a hidden sidebar, or under a page, reads nothing
  useEffect(() => taskBoard.show(placed ? { task } : null), [task, placed]);
  useEffect(() => () => taskBoard.show(null), []);

  const connection = useOtherMacs((s) => s.connection);
  const macs = useOtherMacs((s) => s.macs);
  const machines = useMachines((s) => s.machines);
  const phaseAt = usePhaseClock();
  const hub = useMemo(() => hubOf(connection, macs.length > 0), [connection, macs]);
  const others = useMemo(
    () =>
      macs.map((mac): BoardPart => {
        const entry = machines.get(mac.ref as MachineRef);
        const here = (session: string) => sessionOfEngine(session, records, mac.ref as MachineRef) !== null;
        const part = otherPart(mac, entry, phaseAt, here);
        return only === null ? part : { ...part, board: onlyOf(part.board, only, mac.ref as MachineRef), closed: onlyOf(part.closed, only, mac.ref as MachineRef), stubs: only(null, mac.ref as MachineRef) ? part.stubs : [] };
      }),
    [macs, machines, phaseAt, records, only],
  );
  const [filter, setFilter] = useKept<string | null>('machine', null);
  // the card this page shows of another Mac's task, whose refused act needs no notice while it stands
  const shownCard = elsewhere && named !== null ? macs.find((mac) => mac.ref === ref)?.read.card(named) : undefined;
  const shownRef = elsewhere && shownCard !== undefined && shownCard !== 'none' && 'task' in shownCard ? ref : null;
  useEffect(() => {
    if (shownRef === null || named === null || !placed) return;
    otherMacs.shown({ machine: shownRef, task: named });
    return () => otherMacs.shown(null);
  }, [shownRef, named, placed]);

  if (on === false && others.length === 0) {
    return (
      <div data-task-board-off="" className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-ui text-fg-muted">
        <p className="m-0">{TASKS.off}</p>
      </div>
    );
  }
  const own: Pick<OneBoardProps, 'board' | 'trouble' | 'closed' | 'closedTrouble' | 'card' | 'host'> = {
    board,
    trouble,
    closed,
    closedTrouble,
    card: (id) => (id === task ? chosenCard : chosenOf(useTaskBoard.getState(), id)),
    host,
  };
  const kept = { view: tab === null ? view : tabView, onView: tab === null ? taskBoard.setView : ownView.setState, left, memory, onMemory: taskBoard.remember, onClosedShown: taskBoard.showClosed, wideFrom: WIDE_FROM };
  if (others.length === 0 && hub === null) return <TaskBoard {...own} {...kept} chosen={task} onChoose={(chosen) => place.go({ kind: 'taskBoard', task: chosen })} onActed={taskBoard.acted} />;

  const local = ipc.localMachine;
  // a board switched off has no part, beside others as alone
  const parts: BoardPart[] = on === false ? others : [{ machine: { ref: local, name: machineName(machines, local, local) }, home: true, ...own, stubs: [], presses: [], copy: null }, ...others];
  // an address whose Mac has no part opens the list
  const at: TaskRef | null = named === null ? null : { machine: elsewhere ? ref : local, task: named };
  return (
    <TaskBoard
      parts={parts}
      hub={hub}
      tellsRefusals
      {...kept}
      chosen={at !== null && parts.some((part) => part.machine.ref === at.machine) ? at : null}
      onChoose={(chosen) => place.go(chosen === null || chosen.machine === local ? { kind: 'taskBoard', task: chosen?.task ?? null } : { kind: 'taskBoard', task: chosen.task, machine: chosen.machine as MachineRef })}
      machine={parts.length > 1 && parts.some((part) => part.machine.ref === filter) ? filter : null}
      onMachine={setFilter}
      onActed={(acted) => acted.machine === local && taskBoard.acted(acted.task)}
    />
  );
}

/** Another Mac's part. While its records are being read it has no board, and a task it does not hold yet is not said to
 *  be gone. */
function otherPart(mac: OtherMac, entry: MachineState | undefined, now: number, writerHere: (session: string) => boolean): BoardPart {
  const { read, loading } = mac;
  return {
    machine: { ref: mac.ref, name: mac.name },
    board: loading ? null : read.board,
    closed: loading ? null : read.closed,
    card: (id) => {
      const card = read.card(id);
      return card === 'none' && loading ? null : card;
    },
    stubs: loading ? [] : read.stubs,
    unread: loading ? 0 : read.unread,
    host: shownHost(mac, entry?.state === 'up', writerHere),
    presses: mac.presses,
    copy: { ...mac.copy, ...reachableOf(entry, now, mac.copy) },
    pairing: otherMacs.generation,
  };
}
