// The page's kept view (the Task Board's B6; docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §27,
// W17): one value in the browser's storage, of no session's data, as the outline's is (`maws.sheet.outline`), which the
// page's holder accepted on conditions. It holds each tab's class filter and sort (`pageKept`) and nothing the board
// sent: no task's id, title or text, and no project's or tag's name, so a project or a tag filter lasts for the tab's
// life alone, in the board's store. It is versioned, and a value that cannot be read is the default view, with no
// error. It is outside the memory's kinds, so the memory's reconcile and its sweep never touch it; the person's Unpair
// deletes it with every key of the page's prefix.
import { DEFAULT_BOARD_VIEW, pageKept, readPageView, type BoardView } from '@shared/task-board/view';

export const BOARD_VIEW_KEY = 'maws.sheet.board-view';

/** The storage the view is kept in: the browser's, or a test's own. */
export type ViewStorage = Pick<Storage, 'getItem' | 'setItem'>;

// The storage named, else the browser's, or none where there is no browser's. Called inside the callers' guard: a
// browser that denies storage throws on `localStorage` itself, not only on its reads and writes.
const storageOf = (storage: ViewStorage | null | undefined): ViewStorage | null => (storage === undefined ? (globalThis.localStorage ?? null) : storage);

/** The view kept, its project and tag filters empty; the default view where none is kept or it cannot be read. */
export function readKeptView(storage?: ViewStorage | null): BoardView {
  try {
    const text = storageOf(storage)?.getItem(BOARD_VIEW_KEY) ?? null;
    return text === null ? DEFAULT_BOARD_VIEW : readPageView(JSON.parse(text));
  } catch {
    return DEFAULT_BOARD_VIEW; // not JSON, or a storage denied or refusing to be read
  }
}

/** Keeps what the page may of a view: each tab's class and sort. A storage that refuses it keeps the view for the tab alone. */
export function keepView(view: BoardView, storage?: ViewStorage | null): void {
  try {
    storageOf(storage)?.setItem(BOARD_VIEW_KEY, JSON.stringify(pageKept(view)));
  } catch {
    // a full or refusing store: the view stands for the tab's life, and is not kept
  }
}
