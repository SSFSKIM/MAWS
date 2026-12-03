// The board's page (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18, N3; Q1, Q6): B2's TaskBoard over
// the window's store (../stores/task-board.ts) and the window's host, beside the sidebar under Back and "Tasks". The
// chosen task is the page's own field: a row the person chooses opens the page at it, which keeps the page mounted, and
// an Open elsewhere is the same address. The page calls neither `viewing` nor `opened`: the board does, for the person's
// own press (B2's P13), so arriving at a task writes nothing. No `hrefOf`, the app having no address for a task, and no
// `pairing`: what a lost link moves is the store's generation (Q5). While the board's switch is off the page says so.
// The list's view is the store's, kept across launches under the layout key `taskBoard.view` (B6's W17).
import { useEffect } from 'react';
import { useLayout } from '../stores/layout';
import { chosenOf, taskBoard, useTaskBoard } from '../stores/task-board';
import { TaskBoard } from '../task-board';
import { TASKS } from './copy';
import { windowTaskBoardHost } from './host';

export function TaskBoardPage({ task }: { task: string | null }) {
  const state = useTaskBoard();
  const host = windowTaskBoardHost();
  useEffect(() => taskBoard.show({ task }), [task]);
  useEffect(() => () => taskBoard.show(null), []);

  if (state.state?.on === false) {
    return (
      <div data-task-board-off="" className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-ui text-fg-muted">
        <p className="m-0">{TASKS.off}</p>
      </div>
    );
  }
  return (
    <TaskBoard
      board={state.board}
      trouble={state.trouble ?? (state.board === null ? state.stateTrouble : null)}
      closed={state.closed}
      closedTrouble={state.closedTrouble}
      card={(id) => chosenOf(state, id)}
      chosen={task}
      onChoose={(chosen) => useLayout.getState().openDestination({ kind: 'taskBoard', task: chosen })}
      view={state.view}
      onView={taskBoard.setView}
      host={host}
      memory={state.memory}
      onMemory={taskBoard.remember}
      onClosedShown={taskBoard.showClosed}
      onActed={taskBoard.acted}
    />
  );
}
