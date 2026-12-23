// The board's page (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18, N3; Q1, Q6): B2's TaskBoard over
// the window's store (../stores/task-board.ts) and the window's host, beside the sidebar under Back and "Tasks". The
// chosen task is the page's own field: a row the person chooses opens the page at it, which keeps the page mounted, and
// an Open elsewhere is the same address. The page calls neither `viewing` nor `opened`: the board does, for the person's
// own press (B2's P13), so arriving at a task writes nothing. No `hrefOf`, the app having no address for a task, and no
// `pairing`: what a lost link moves is the store's generation (Q5). While the board's switch is off the page says so.
// The list's view is the store's, kept across launches under the layout key `taskBoard.view` (B6's W17).
import { useCallback, useEffect, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { usePlaced } from '../app/shown';
import { ipc } from '../ipc/client';
import { usePagePlace } from '../pages/place';
import { useSessions } from '../stores/sessions';
import { cardOf, chosenOf, takesDeferOf, takesDismissOf, takesFilesOf, takesReopenOf, taskBoard, useTaskBoard, wakesMawsOf } from '../stores/task-board';
import { TaskBoard, type TaskBoardHost } from '../task-board';
import { TASKS } from './copy';
import { sessionOfEngine, windowTaskBoardHost } from './host';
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

export function TaskBoardPage({ task }: { task: string | null }) {
  // perf-under-load M7 (board 951): each value the page draws, apart, so a read that changes none of them (the read
  // marks move with every read) commits nothing; the chosen task's card by its parts, which an equal board keeps
  const on = useTaskBoard((s) => s.state?.on);
  const board = useTaskBoard((s) => s.board);
  const trouble = useTaskBoard((s) => s.trouble ?? (s.board === null ? s.stateTrouble : null));
  const closed = useTaskBoard((s) => s.closed);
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

  if (on === false) {
    return (
      <div data-task-board-off="" className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-ui text-fg-muted">
        <p className="m-0">{TASKS.off}</p>
      </div>
    );
  }
  return (
    <TaskBoard
      board={board}
      trouble={trouble}
      closed={closed}
      closedTrouble={closedTrouble}
      card={(id) => (id === task ? chosenCard : chosenOf(useTaskBoard.getState(), id))}
      chosen={task}
      onChoose={(chosen) => place.go({ kind: 'taskBoard', task: chosen })}
      view={place.tab === null ? view : tabView}
      onView={place.tab === null ? taskBoard.setView : ownView.setState}
      left={left}
      host={host}
      memory={memory}
      onMemory={taskBoard.remember}
      onClosedShown={taskBoard.showClosed}
      onActed={taskBoard.acted}
    />
  );
}
