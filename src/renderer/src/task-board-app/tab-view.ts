// How the board is left in a tab (`pages/place.ts`): the list's filters and sort, kept across a restart, and which of its
// lists shows and what is searched for, kept while the tab is behind another. The page beside the sidebar keeps its filters
// in the window's store (`stores/task-board.ts`) and starts again at the rest each time it is opened.
import { DEFAULT_BOARD_VIEW, readBoardView, type BoardView } from '@shared/task-board/view';
import { pageState } from '../pages/place';
import { useTaskBoard } from '../stores/task-board';
import type { ListLeft } from '../task-board';

export const [useTabView, useTabViewHere] = pageState<BoardView>('taskBoard', 'view', DEFAULT_BOARD_VIEW, {
  kept: { keep: (view) => ({ version: 1, ...view }), read: readBoardView },
  page: () => useTaskBoard.getState().view,
});
export const ANEW: ListLeft = { picked: null, search: '' };
export const [useListLeft, useListLeftHere] = pageState<ListLeft>('taskBoard', 'list', ANEW);
