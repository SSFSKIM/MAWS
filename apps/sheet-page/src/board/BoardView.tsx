// What the frame holds on the board's place (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §12, "The
// look", K1): the board's components (src/renderer/src/task-board) over the board's store, the task the path names and
// the page's board host. The chosen task is the address: a row a person chooses is a navigation to `/tasks/<id>`, and
// each row is a real anchor to it. A card draws its task from the one read the store's `cardOf` picks, and an address
// the store has read as naming no task says so. Until this connection said the board is on (its first `board`
// message) nothing is drawn (§12's `on`).
import { useSyncExternalStore } from 'react';
import { TaskBoard, type TaskBoardHost } from '../../../../src/renderer/src/task-board';
import { pathOf, type Place } from '../route';
import { cardOf, type BoardState, type BoardStore } from './store';

export interface BoardViewProps {
  board: BoardStore;
  task: string | null; // the task the path names
  host: TaskBoardHost;
  navigate(place: Place): void;
}

/** The task a card draws, 'none' where the store read that it holds no such task, null while it is not read. */
export function chosenOf(state: BoardState, id: string): { task: NonNullable<ReturnType<typeof cardOf>>['task']; seq: number } | 'none' | null {
  const card = cardOf(state, id);
  if (card !== null) return { task: card.task, seq: card.seq };
  const own = state.tasks[id];
  return own?.ok && own.task === null ? 'none' : null;
}

export function BoardView({ board, task, host, navigate }: BoardViewProps) {
  const state = useSyncExternalStore(board.subscribe, board.state);
  if (!state.on) return null;
  return (
    <TaskBoard
      board={state.board}
      trouble={state.trouble}
      closed={state.closed}
      card={(id) => chosenOf(state, id)}
      chosen={task}
      onChoose={(chosen) => navigate({ at: 'board', task: chosen })}
      hrefOf={(id) => pathOf({ at: 'board', task: id })}
      host={host}
      memory={state.memory}
      onMemory={board.remember}
      onClosedShown={board.showClosed}
      onActed={board.acted}
    />
  );
}
