// The board's service, as the page server reaches it (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P4,
// §9): the spine's `taskBoard`, in process, as sheets.ts reaches the sheets' service. On the daemon's run path, so it
// imports types and the spine seam's refusal and nothing else: the service is the spine's, loaded with it. A spine that
// cannot be had, or a root with no board's service, is sheets.ts's `SheetsUnavailable`, which a request for the board's
// data answers 503 with its reason, as a sheet's.
import type { TaskBoardFiles, TaskBoardService } from '../../services/task-board/service';
import { SpineUnavailable, type LazySpine } from '../spine-seam';
import { SheetsUnavailable } from './sheets';

export interface BoardAccess {
  service(): Promise<TaskBoardService & TaskBoardFiles>; // rejects with SheetsUnavailable; B7's file routes use its files
}

// The stand-in a page with no spine is given: every request for the board's data is unavailable.
export const NO_BOARD: BoardAccess = { service: () => Promise.reject(new SheetsUnavailable('no-service')) };

// `ensure('command')` loads a cold spine and answers its root; the root's `taskBoard` is absent in a run refused the spine.
export function boardOf(spine: Pick<LazySpine, 'ensure'>): BoardAccess {
  return {
    async service() {
      let root;
      try {
        root = await spine.ensure('command');
      } catch (error) {
        throw new SheetsUnavailable(error instanceof SpineUnavailable ? error.why : 'no-service');
      }
      if (root.taskBoard === undefined) throw new SheetsUnavailable('no-service');
      return root.taskBoard;
    },
  };
}
