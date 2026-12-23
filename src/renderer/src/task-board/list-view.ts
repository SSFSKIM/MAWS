// What the list draws of its parts, tab by tab, computed once (the hosted store's H7, S2, S6, S8, S13: docs/doperpowers/
// plans/2026-12-06-hosted-store-h7-components.md): each task a row keyed by its task's key (`taskKey`), so two machines'
// equal ids are two rows; the rows of each tab under the shared view's filter and order (`taskFilter`, the compares); the
// Mac filter; the stubs; and every number a tab, a heading and the line that says what a view hides draw.
//
// One predicate says what needs the owner: a task the owner's done or decline already closed by a press (`awaiting`) is
// a row like another, drawn as waiting, and counts in no tab, no heading and no tally of hidden blocking tasks. What a
// view shows and hides (`shown`, `total`) counts rows, every one drawn. A stub stands on Open where it is open or carries
// a notice (only a blocking task does), under Blocking where it carries one and after the headings where not; any other
// on Closed. A board of one with no machine is one part, keyed by its ids alone, and draws as before.
import type { StoreMachine } from '@shared/store-host/host';
import { isDeferred, showsLater, type BoardRead, type BoardTask } from '@shared/task-board/model';
import { taskKey } from '@shared/task-board/presses';
import { BOARD_CLASSES, closedCompare, laterCompare, openCompare, taskFilter, type BoardClass, type BoardFilters, type BoardView } from '@shared/task-board/view';
import { keyRef, type BoardStub } from './parts';

/** What the view reads of a part. */
export interface ViewPart {
  machine: StoreMachine | null;
  home?: true; // `BoardPart.home`: its tasks are keyed by their ids alone
  board: BoardRead | null;
  closed: BoardRead | null;
  stubs: readonly BoardStub[];
  awaiting: ReadonlyMap<string, 'waiting' | 'handed' | 'applied'>; // by task id (S6)
}

/** A task's row. `part`: the index of its part. */
export type TaskRow = { key: string; task: BoardTask; part: number; awaiting: 'waiting' | 'handed' | 'applied' | null };
/** A stub's row. */
export type StubRow = { key: string; stub: BoardStub; part: number };
/** A class heading of Open or Later: its rows, its stubs and its count. */
export type Heading = { class: BoardClass; rows: TaskRow[]; stubs: StubRow[]; count: number };

/** One tab as the list draws it. */
export interface TabView {
  read: boolean; // a part's read of the tab's tasks was had
  set: number | undefined; // the lowest `set` of those reads, which the sort and the toolbar read (W18)
  options: BoardTask[]; // the tab's tasks under the Mac filter, before the view's: what the toolbar offers
  headings: Heading[]; // Open and Later: the class headings with a row under them
  rows: TaskRow[]; // Closed: its rows in order
  loose: StubRow[]; // Open: the stubs after the headings; Closed: its stubs, after its rows
  shown: number; // rows and stubs the view shows
  total: number; // rows and stubs of the tab, every Mac's
  blockingHidden: number; // Open and Later: blocking rows and stubs the view hides that need the owner
  count: number; // Open and Later: what needs the owner there, every Mac's
}

export interface ListView {
  later: boolean; // the third tab, where a part's read drawn carries deferrals (B8's L16)
  open: TabView;
  laterTab: TabView;
  closed: TabView;
}

const stubOpen = (stub: BoardStub) => stub.blocking || stub.state === 'open';

// The class filter keeps a blocking stub under Blocking and no other; a project or a tag, which a stub has none of,
// keeps none; the search reads its id and its title
function stubFilter(filters: BoardFilters, search: string): (stub: BoardStub) => boolean {
  const words = search.toLowerCase().split(/\s+/).filter((word) => word !== '');
  return (stub) =>
    filters.project === null &&
    filters.tag === null &&
    (filters.class === null || (filters.class === 'blocking' && stub.blocking)) &&
    words.every((word) => stub.id.toLowerCase().includes(word) || stub.title.toLowerCase().includes(word));
}

// The lowest `set` of the reads, where each printed one
function lowestSet(reads: readonly BoardRead[]): number | undefined {
  let lowest: number | undefined;
  for (const read of reads) {
    if (!read.ok || read.board.set === undefined) return undefined;
    lowest = lowest === undefined ? read.board.set : Math.min(lowest, read.board.set);
  }
  return lowest;
}

/** The list's three tabs, from the parts, the view, the search and the Mac filter (a ref, or null for every Mac). */
export function listView(parts: readonly ViewPart[], view: BoardView, search: string, machine: string | null): ListView {
  const keyOf = (index: number, id: string) => taskKey(keyRef(parts[index]!), id);
  const onMac = (index: number) => machine === null || parts[index]!.machine?.ref === machine;
  const rowsOf = (read: (part: ViewPart) => BoardRead | null, open: boolean): TaskRow[] =>
    parts.flatMap((part, index) => {
      const got = read(part);
      if (got === null || !got.ok) return [];
      return got.board.tasks.filter((task) => (task.state === 'open') === open).map((task) => ({ key: keyOf(index, task.id), task, part: index, awaiting: open ? (part.awaiting.get(task.id) ?? null) : null }));
    });
  const stubsOf = (open: boolean): StubRow[] => parts.flatMap((part, index) => part.stubs.filter((stub) => stubOpen(stub) === open).map((stub) => ({ key: keyOf(index, stub.id), stub, part: index })));
  const openReads = parts.flatMap((part) => (part.board?.ok ? [part.board] : []));
  const closedReads = parts.flatMap((part) => (part.closed?.ok ? [part.closed] : []));
  const openSet = lowestSet(openReads);
  const allOpen = rowsOf((part) => part.board, true);

  function tab(rows: TaskRow[], stubs: StubRow[], filters: BoardFilters, compare: (a: BoardTask, b: BoardTask) => number, reads: readonly BoardRead[], grouped: boolean): TabView {
    const keepsTask = taskFilter(filters, search);
    const keepsStub = stubFilter(filters, search);
    const onTab = rows.filter((row) => onMac(row.part));
    const shownRows = onTab.filter((row) => keepsTask(row.task)).sort((a, b) => compare(a.task, b.task));
    const shownStubs = stubs.filter((row) => onMac(row.part) && keepsStub(row.stub));
    const shownKeys = new Set([...shownRows.map((row) => row.key), ...shownStubs.map((row) => row.key)]);
    const needs = (row: TaskRow) => row.awaiting === null;
    const headings = grouped
      ? BOARD_CLASSES.map((name) => {
          const classRows = shownRows.filter((row) => row.task.class === name);
          const classStubs = name === 'blocking' ? shownStubs.filter((row) => row.stub.blocking) : [];
          return { class: name, rows: classRows, stubs: classStubs, count: classRows.filter(needs).length + classStubs.length };
        }).filter((heading) => heading.rows.length > 0 || heading.stubs.length > 0)
      : [];
    return {
      read: reads.length > 0,
      set: lowestSet(reads),
      options: onTab.map((row) => row.task),
      headings,
      rows: grouped ? [] : shownRows,
      loose: grouped ? shownStubs.filter((row) => !row.stub.blocking) : shownStubs,
      shown: shownRows.length + shownStubs.length,
      total: rows.length + stubs.length,
      blockingHidden: !grouped ? 0 : rows.filter((row) => row.task.class === 'blocking' && needs(row) && !shownKeys.has(row.key)).length + stubs.filter((row) => row.stub.blocking && !shownKeys.has(row.key)).length,
      count: rows.filter(needs).length + stubs.length,
    };
  }

  return {
    later: parts.some((part) => showsLater(part.board)),
    open: tab(
      allOpen.filter((row) => !isDeferred(row.task)),
      stubsOf(true),
      view.open.filters,
      openCompare(view.open.sort, openSet),
      openReads,
      true,
    ),
    laterTab: tab(
      allOpen.filter((row) => isDeferred(row.task)),
      [],
      view.open.filters,
      laterCompare(view.open.sort, openSet),
      openReads,
      true,
    ),
    closed: tab(rowsOf((part) => part.closed, false), stubsOf(false), view.closed.filters, closedCompare(view.closed.sort), closedReads, false),
  };
}
