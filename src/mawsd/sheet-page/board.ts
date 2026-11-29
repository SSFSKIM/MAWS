// The board's address on the page (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P2, §9, X4): the board
// is a place of the sheet's page, at `/tasks`, a task at `/tasks/<id>`. On the daemon's run path and pure; the board's
// switch is the service's (`src/services/task-board/on.ts`, §11), read by serve.ts once the page listens.
import { pageOrigin } from './headers';

export const BOARD_PATH = '/tasks';

/** The board's complete address, X4's `url`: the page's origin and the board's path, no trailing slash. */
export const boardUrl = (port: number): string => `${pageOrigin(port)}${BOARD_PATH}`;
