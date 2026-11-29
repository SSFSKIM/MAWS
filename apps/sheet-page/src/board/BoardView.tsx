// What the frame holds on the board's place (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §12): the
// board's store, the task the path names and the page's board host, for the board's components to draw (M4). Until
// then it draws nothing; the store reads the board for the place all the same.
import type { TaskBoardHost } from '../../../../src/renderer/src/task-board';
import type { BoardStore } from './store';

export interface BoardViewProps {
  board: BoardStore;
  task: string | null; // the task the path names
  host: TaskBoardHost;
}

export function BoardView(props: BoardViewProps) {
  void props; // M4 draws the look from them
  return null;
}
