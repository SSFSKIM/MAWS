// What the frame holds on the board's place (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §12, "The
// look", K1): the board's components (src/renderer/src/task-board) over the board's store, the task the path names and
// the page's board host. The chosen task is the address: a row a person chooses is a navigation to `/tasks/<id>`, and
// each row is a real anchor to it. A card draws its task from the one read the store's `cardOf` picks, an address the
// store has read as naming no task says so, and a task read that failed says why. The list's view is the store's
// (B6's W17), which keeps of it in the browser what the page may. Until this connection said the board
// is on (its first `board` message) nothing is drawn (§12's `on`). The host is handed on with the store's word on
// deferrals (B8's L16; ./host.ts's `withDefers`) and on dismissals (B8's L36; `withDismisses`), so the page's own file
// makes it as it did.
import { useMemo, useSyncExternalStore } from 'react';
import { TaskBoard, type TaskBoardHost } from '../../../../src/renderer/src/task-board';
import { pathOf, type Place } from '../route';
import { withDefers, withDismisses } from './host';
import { chosenOf, type BoardStore } from './store';

export interface BoardViewProps {
  board: BoardStore;
  task: string | null; // the task the path names
  host: TaskBoardHost;
  navigate(place: Place): void;
}

export function BoardView({ board, task, host, navigate }: BoardViewProps) {
  const state = useSyncExternalStore(board.subscribe, board.state);
  const deferring = useMemo(() => withDismisses(withDefers(host, board.takesDefer), board.takesDismiss), [host, board]);
  if (!state.on) return null;
  return (
    <TaskBoard
      board={state.board}
      trouble={state.trouble}
      closed={state.closed}
      closedTrouble={state.closedTrouble}
      card={(id) => chosenOf(state, id)}
      chosen={task}
      onChoose={(chosen) => navigate({ at: 'board', task: chosen })}
      view={state.view}
      onView={board.setView}
      hrefOf={(id) => pathOf({ at: 'board', task: id })}
      host={deferring}
      memory={state.memory}
      onMemory={board.remember}
      onClosedShown={board.showClosed}
      onActed={board.acted}
      pairing={board.pairing}
    />
  );
}
