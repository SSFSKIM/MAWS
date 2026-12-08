// The list's view (the Task Board's B6, M4; docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §27,
// W15 to W18, K20 to K25): each tab's filters and sort, with the search typed over them, as one pure function beside the
// board's order, so the app and the local page filter and sort alike. A filter takes one value: a project by the name a
// row draws (B2's P16), so a task whose project has no name is found only with that filter clear; a class; a tag. The
// search is cut into words at white space and a task matches when each word is found, whatever its case, in its id, its
// title or its body. The sort orders the rows within each class on the Open tab, the class headings standing, and the
// whole list on the Closed tab; "Newest" and "Oldest" are the id's number, the order of creation. Nothing here decides
// what a surface keeps: the app keeps the whole view (`BoardViewSchema`) and the page each tab's class and sort alone
// (`pageKept`), since the page stores nothing the board sent (W17).
//
// The Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §42, L18): the deferred open tasks are
// the Open tab's other half, Later, drawn by the same rule under the same class headings with the Open tab's filters and
// sort; under the board's own order a class's rows stand by their day, the soonest first, those with no date last. No
// view is added, so what a surface keeps does not change.
//
// The rules are also given one task at a time (`taskFilter`) and as orders of two (`openCompare`, `laterCompare`,
// `closedCompare`), so a list of several machines' tasks (the hosted store's H7) keys its own rows and draws them by the
// same rules; the rows functions below are those rules over one board's tasks.
import * as z from 'zod';
import { isDeferred, setTakesReopen, type BoardTask } from './model';
import { boardCompare, byNumber, closedCompare as byClosing } from './order';

export const OPEN_SORTS = ['board', 'updated', 'newest', 'oldest', 'due'] as const;
export const CLOSED_SORTS = ['closed', 'newest', 'oldest'] as const;
export type OpenSort = (typeof OPEN_SORTS)[number];
export type ClosedSort = (typeof CLOSED_SORTS)[number];

export const BOARD_CLASSES = ['blocking', 'needed', 'optional'] as const;
export type BoardClass = (typeof BOARD_CLASSES)[number];

export interface BoardFilters {
  project: string | null; // the name a row draws
  class: BoardClass | null;
  tag: string | null;
}

export interface BoardView {
  open: { filters: BoardFilters; sort: OpenSort };
  closed: { filters: BoardFilters; sort: ClosedSort };
}

const NO_FILTER: BoardFilters = { project: null, class: null, tag: null };
export const DEFAULT_BOARD_VIEW: BoardView = { open: { filters: NO_FILTER, sort: 'board' }, closed: { filters: NO_FILTER, sort: 'closed' } };

const Class = z.enum(BOARD_CLASSES).nullable();
const FiltersSchema = z.strictObject({ project: z.string().min(1).nullable(), class: Class, tag: z.string().regex(/^[a-z0-9-]{1,32}$/).nullable() });

/** The whole view as the app keeps it (the layout key `taskBoard.view`): a version, and each tab's filters and sort. */
export const BoardViewSchema = z.strictObject({
  version: z.literal(1),
  open: z.strictObject({ filters: FiltersSchema, sort: z.enum(OPEN_SORTS) }),
  closed: z.strictObject({ filters: FiltersSchema, sort: z.enum(CLOSED_SORTS) }),
});

/** A kept view, or the default view for anything that is not the schema's, a value an older or a newer build wrote among them. */
export function readBoardView(value: unknown): BoardView {
  const read = BoardViewSchema.safeParse(value);
  return read.success ? { open: read.data.open, closed: read.data.closed } : DEFAULT_BOARD_VIEW;
}

// What the page keeps of a view: each tab's class and sort, which name nothing the board sent (W17)
const PageKeptSchema = z.strictObject({
  version: z.literal(1),
  open: z.strictObject({ class: Class, sort: z.enum(OPEN_SORTS) }),
  closed: z.strictObject({ class: Class, sort: z.enum(CLOSED_SORTS) }),
});
export type PageKeptView = z.infer<typeof PageKeptSchema>;

/** What the page stores of a view: a version and each tab's class and sort, and no project or tag. */
export const pageKept = (view: BoardView): PageKeptView => ({
  version: 1,
  open: { class: view.open.filters.class, sort: view.open.sort },
  closed: { class: view.closed.filters.class, sort: view.closed.sort },
});

/** A view read back from what the page stored, its project and tag filters empty; the default view for anything else. */
export function readPageView(value: unknown): BoardView {
  const read = PageKeptSchema.safeParse(value);
  if (!read.success) return DEFAULT_BOARD_VIEW;
  const { open, closed } = read.data;
  return { open: { filters: { ...NO_FILTER, class: open.class }, sort: open.sort }, closed: { filters: { ...NO_FILTER, class: closed.class }, sort: closed.sort } };
}

/**
 * When the task last changed, for a row to say (K22): its `updatedAt` where the read it came from carries `set` at the
 * set's version 6 or more and the task changed after it was created; else null. Never from the field's presence (W18).
 */
export function changedAt(task: Pick<BoardTask, 'createdAt' | 'updatedAt'>, set: number | undefined): string | null {
  return setTakesReopen(set) && task.updatedAt !== undefined && task.updatedAt > task.createdAt ? task.updatedAt : null;
}

/** Whether a task stands under a tab's filters and the search: each filter's value, and every word of the search. */
export function taskFilter(filters: BoardFilters, search: string): (task: BoardTask) => boolean {
  const words = search.toLowerCase().split(/\s+/).filter((word) => word !== '');
  return (task) =>
    (filters.project === null || (task.project_name ?? null) === filters.project) &&
    (filters.class === null || task.class === filters.class) &&
    (filters.tag === null || task.tags.includes(filters.tag)) &&
    words.every((word) => task.id.toLowerCase().includes(word) || task.title.toLowerCase().includes(word) || task.body.toLowerCase().includes(word));
}

const filtered = (tasks: readonly BoardTask[], filters: BoardFilters, search: string): BoardTask[] => tasks.filter(taskFilter(filters, search));

const UNDATED = '9999-99-99'; // after every date, as the board's own order reads none
const byDue = (a: BoardTask, b: BoardTask) => {
  const x = a.due ?? UNDATED;
  const y = b.due ?? UNDATED;
  return x < y ? -1 : x > y ? 1 : byNumber(a.id, b.id);
};
const changed = (task: BoardTask) => task.updatedAt ?? task.createdAt;

type Compare = (a: BoardTask, b: BoardTask) => number;

function compareOf(sort: OpenSort | ClosedSort): Compare {
  switch (sort) {
    case 'board':
      return boardCompare;
    case 'closed':
      return byClosing;
    case 'updated':
      return (a, b) => (changed(a) > changed(b) ? -1 : changed(a) < changed(b) ? 1 : byNumber(b.id, a.id));
    case 'newest':
      return (a, b) => byNumber(b.id, a.id);
    case 'oldest':
      return (a, b) => byNumber(a.id, b.id);
    case 'due':
      return byDue;
  }
}

const sorted = (tasks: readonly BoardTask[], sort: OpenSort | ClosedSort): BoardTask[] => [...tasks].sort(compareOf(sort));

/** The sort a tab draws: "Recently updated" reads as the board's order over a sminos older than the set's version 6 (W18). */
export const openSortOf = (sort: OpenSort, set: number | undefined): OpenSort => (sort === 'updated' && !setTakesReopen(set) ? 'board' : sort);

type Grouped = { groups: { class: BoardClass; rows: BoardTask[] }[]; shown: number; hidden: { open: number; blocking: number } };

// A tab's open tasks under their class headings, each heading with a row under it, in the class's order; how many are
// shown; and how many of the tab's tasks the filters and the search hide, the blocking ones apart (K24)
function grouped(tab: readonly BoardTask[], view: BoardView['open'], search: string, order: (tasks: readonly BoardTask[]) => BoardTask[]): Grouped {
  const rows = order(filtered(tab, view.filters, search));
  const shown = new Set(rows.map((task) => task.id));
  const groups = BOARD_CLASSES.map((name) => ({ class: name, rows: rows.filter((task) => task.class === name) })).filter((group) => group.rows.length > 0);
  const hidden = tab.filter((task) => !shown.has(task.id));
  return { groups, shown: rows.length, hidden: { open: hidden.length, blocking: hidden.filter((task) => task.class === 'blocking').length } };
}

/**
 * The Open tab's rows under their class headings, each heading with a row under it, in the class's order; how many are
 * shown; and how many open tasks the filters and the search hide, the blocking ones apart (K24). `set` is the read's. A
 * deferred task is Later's, not Open's (B8's L18).
 */
export function openRows(tasks: readonly BoardTask[], view: BoardView['open'], search: string, set: number | undefined): Grouped {
  const open = tasks.filter((task) => task.state === 'open' && !isDeferred(task));
  return grouped(open, view, search, (rows) => [...rows].sort(openCompare(view.sort, set)));
}

/** The Open tab's order of two tasks within a class, under the read's `set`. */
export const openCompare = (sort: OpenSort, set: number | undefined): Compare => compareOf(openSortOf(sort, set));

// Under the board's own order, Later's rows within a class stand by their day, the soonest first, no date last, then by
// the id's number (B8's L18); the day is written YYYY-MM-DD, so its text orders as the calendar does
const byDay = (a: BoardTask, b: BoardTask): number => {
  const x = a.deferred?.until ?? UNDATED;
  const y = b.deferred?.until ?? UNDATED;
  return x < y ? -1 : x > y ? 1 : byNumber(a.id, b.id);
};

/**
 * The Later tab's rows (B8's L18, K43): the deferred open tasks, in the same answer's shape as the Open tab's and under
 * its filters, its search and its sort, but for the board's own order, which stands a class's rows by their day.
 */
export function laterRows(tasks: readonly BoardTask[], view: BoardView['open'], search: string, set: number | undefined): Grouped {
  const later = tasks.filter((task) => task.state === 'open' && isDeferred(task));
  return grouped(later, view, search, (rows) => [...rows].sort(laterCompare(view.sort, set)));
}

/** The Later tab's order of two tasks within a class: by their day under the board's own order, else the Open tab's. */
export function laterCompare(sort: OpenSort, set: number | undefined): Compare {
  const shown = openSortOf(sort, set);
  return shown === 'board' ? byDay : compareOf(shown);
}

/** The Closed tab's order of two tasks. */
export const closedCompare = (sort: ClosedSort): Compare => compareOf(sort);

/** The Closed tab's rows in its sort, how many are shown, and how many closed tasks the filters and the search hide. */
export function closedRows(tasks: readonly BoardTask[], view: BoardView['closed'], search: string): { rows: BoardTask[]; shown: number; hidden: number } {
  const closed = tasks.filter((task) => task.state !== 'open');
  const rows = sorted(filtered(closed, view.filters, search), view.sort);
  return { rows, shown: rows.length, hidden: closed.length - rows.length };
}

/** What the project and tag filters offer (K21): the names the tab's rows draw and their tags, each once and sorted, before any filter. */
export function optionsOf(tasks: readonly BoardTask[]): { projects: string[]; tags: string[] } {
  const projects = new Set<string>();
  const tags = new Set<string>();
  for (const task of tasks) {
    if (task.project_name) projects.add(task.project_name);
    for (const tag of task.tags) tags.add(tag);
  }
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return { projects: [...projects].sort(order), tags: [...tags].sort(order) };
}
