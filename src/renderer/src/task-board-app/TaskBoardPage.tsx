// The board's page (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18, N3; Q1, Q6): B2's TaskBoard over
// the window's store (../stores/task-board.ts) and the window's host, beside the sidebar under Back and "Tasks". The
// chosen task is the page's own field: a row the person chooses opens the page at it, which keeps the page mounted, and
// an Open elsewhere is the same address. The page calls neither `viewing` nor `opened`: the board does, for the person's
// own press (B2's P13), so arriving at a task writes nothing. No `hrefOf`, the app having no address for a task, and no
// `pairing`: what a lost link moves is the store's generation (Q5). While the board's switch is off the page says so.
import { useEffect, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useLayout } from '../stores/layout';
import { cardOf, chosenOf, taskBoard, useTaskBoard } from '../stores/task-board';
import { TaskBoard, type TaskBoardHost } from '../task-board';
import { TASKS } from './copy';
import { windowTaskBoardHost } from './host';

// The window's host, but answering for the chosen card with what the page read from the store.
function withChosenCurrent(base: TaskBoardHost, task: string | null, current: boolean): TaskBoardHost {
  return {
    newKey: () => base.newKey(),
    act: (line) => base.act(line),
    current: (id) => (id === task ? current : base.current(id)),
    get wakesMawsSessions() {
      return base.wakesMawsSessions;
    },
    openLink: (url) => base.openLink(url),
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
  // the card asks the host whether its read is current (Q5). The page subscribes to that answer for the chosen card and
  // hands the board a host that gives it, so the board draws again when it moves.
  const chosenCurrent = useTaskBoard((s) => task !== null && (cardOf(s, task)?.current ?? false));
  const host = useMemo(() => withChosenCurrent(windowTaskBoardHost(), task, chosenCurrent), [task, chosenCurrent]);
  useEffect(() => taskBoard.show({ task }), [task]);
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
      onChoose={(chosen) => useLayout.getState().openDestination({ kind: 'taskBoard', task: chosen })}
      host={host}
      memory={memory}
      onMemory={taskBoard.remember}
      onClosedShown={taskBoard.showClosed}
      onActed={taskBoard.acted}
    />
  );
}
