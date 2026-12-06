// The board's list (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md, "The look", K2 to K6, K15, K16; the
// Task Board's B6, docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md, "The look", K19 to K25): its
// head (the Open tab with the count of every open task, the Closed tab), the toolbar under it (the search, Project,
// Priority, Tag and the sort, each the shown tab's), the line that says what a view hides, the notes of an act that came
// second, then the open tasks under their class, or the closed ones, as the view orders them. A row is two lines: the
// id, the title, and "Updated" or when the task last changed; then the project's name, the asker, the subagent that
// asked, the asker's state in one word, and at the line's end when the task was created and its due date, or for a
// closed one when it was created and closed. The ages follow the board's minute clock (`now`), and when a task last
// changed is drawn only from a read whose `set` says the reader keeps it (W18). A row is an anchor where the surface has
// addresses; a plain click chooses it through `onRow`, any other click is the browser's.
//
// The Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §42, K43, K47, L16, L18): where the
// board read drawn carries deferrals (`showsLater`), the tabs are Open, Later and Closed, Open and Later each with its
// count; Later lists the deferred open tasks as Open lists the others, under the Open tab's toolbar, each row's second
// line ending with its day. Elsewhere the tabs are the two they were, and every open task is under Open.
// B8's M6 (§47, K54): a Closed row says who closed a done task, by the words a closed card's head says.
import { DropdownMenu, Tabs } from 'radix-ui';
import type { MouseEvent, ReactNode } from 'react';
import { boardCounts, TASK_MARK } from '@shared/task-board/counts';
import { isDeferred, setTakesReopen, showsLater, type BoardRead, type BoardTask } from '@shared/task-board/model';
import { BOARD_CLASSES, changedAt, CLOSED_SORTS, closedRows, laterRows, OPEN_SORTS, openRows, openSortOf, optionsOf, type BoardFilters, type BoardView, type ClosedSort, type OpenSort } from '@shared/task-board/view';
import { NamedGlyph } from '../ui/glyph';
import { BOARD_WORDS as W } from './copy';
import type { BoardMemory } from './memory';
import { ageOf, askerName, closedHowOf, closerOf, dueOf, laterDay, projectOf, stateWord, subagentOf } from './words';

export type BoardTab = 'open' | 'later' | 'closed';

export interface TaskListProps {
  board: BoardRead | null; // the open tasks as last read, or why they could not be; null before the first read
  trouble?: 'unavailable' | 'failed' | null; // the last read was not had (the surface's services, or no answer); the board as it was stays
  closed: BoardRead | null; // the closed tasks, once their tab has shown
  closedTrouble?: 'unavailable' | 'failed' | null; // the last read of the closed tasks was not had; the closed tasks as they were stay
  tab: BoardTab;
  onTab(tab: BoardTab): void;
  view: BoardView; // each tab's filters and sort: the surface's to keep (W16)
  onView(view: BoardView): void;
  search: string; // the search typed over the view, which no surface keeps
  onSearch(search: string): void;
  chosen: string | null;
  onRow(task: BoardTask): void; // a row chosen by the person
  hrefOf?: (task: string) => string;
  second: BoardMemory['second']; // K15's notes
  onCloseNote(task: string): void;
  now: number;
}

const ROW = 'flex w-full min-w-0 flex-col rounded-sm px-2 py-[7px] text-left leading-[18px] text-fg no-underline outline-accent hover:bg-bg-hover focus-visible:outline-2 aria-[current=true]:bg-bg-active';
const TAB = 'flex h-7 items-center gap-1.5 rounded-sm px-2 text-ui text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 aria-selected:bg-bg-active aria-selected:text-fg';
const PANEL = 'flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-3 outline-accent focus-visible:outline-2';
const HEADING = 'm-0 flex h-[22px] items-center gap-1.5 px-2 text-ui-sm font-semibold tracking-[0.08em] text-fg-muted uppercase';
const CLOSE = 'inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2';
const CONTROL = 'flex h-6 min-w-0 shrink items-center truncate rounded-sm px-1.5 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 data-[chosen]:text-fg data-[state=open]:bg-bg-active';
const MENU = 'z-50 max-h-[60vh] min-w-40 overflow-y-auto rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-float';
const ITEM = 'flex h-7 cursor-default items-center gap-2 rounded-sm px-2 outline-none select-none data-highlighted:bg-bg-hover';
const QUIET = 'rounded-sm text-ui-sm text-fg-muted underline-offset-2 outline-accent hover:text-fg hover:underline focus-visible:outline-2';

/** The view a tab draws under: Later's is the Open tab's (B8's L18), so no view is added to what a surface keeps. */
export const viewOf = (tab: BoardTab): 'open' | 'closed' => (tab === 'closed' ? 'closed' : 'open');

/** A tab's filters changed, the other tab's view as it was. */
export const withFilters = (view: BoardView, tab: BoardTab, change: Partial<BoardFilters>): BoardView =>
  viewOf(tab) === 'open' ? { ...view, open: { ...view.open, filters: { ...view.open.filters, ...change } } } : { ...view, closed: { ...view.closed, filters: { ...view.closed.filters, ...change } } };
const NO_FILTER: BoardFilters = { project: null, class: null, tag: null };

// A plain click is the surface's to follow; a modified or middle click is the browser's, as on any link
const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export function CloseIcon() {
  return (
    <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true">
      <path d="m3 3 6 6M9 3 3 9" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

// A row: its first line ends "Updated" with the age of the last change where the task reads Updated (K11, K22), and for
// an open task that changed after it was created "updated" and that age; a closed row says when it closed instead
function Row(props: { task: BoardTask; set: number | undefined; now: number; chosen: boolean; onRow: TaskListProps['onRow']; hrefOf?: (task: string) => string; children: ReactNode }) {
  const { task, set, now, chosen, onRow, hrefOf, children } = props;
  const changed = changedAt(task, set);
  const inner = (
    <>
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="w-6 flex-none text-ui-sm text-fg-faint tabular-nums">{task.id}</span>
        <span className={`min-w-0 truncate ${task.state === 'open' ? 'font-medium' : 'text-fg-muted'}`}>{task.title}</span>
        {task.updated ? (
          <span className="transcript-badge ml-auto flex-none">{changed === null ? W.updated : W.updatedBadge(ageOf(changed, now))}</span>
        ) : (
          task.state === 'open' &&
          changed !== null && (
            <span data-task-changed="" className="ml-auto flex-none text-ui-sm whitespace-nowrap text-fg-muted tabular-nums">
              {W.updatedAge(ageOf(changed, now))}
            </span>
          )
        )}
      </span>
      {children}
    </>
  );
  const choose = (event: MouseEvent) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    onRow(task);
  };
  return (
    <li className="min-w-0" data-task-row={task.id}>
      {hrefOf ? (
        <a href={hrefOf(task.id)} aria-current={chosen ? 'true' : undefined} onClick={choose} className={ROW}>
          {inner}
        </a>
      ) : (
        <button type="button" aria-current={chosen ? 'true' : undefined} onClick={() => onRow(task)} className={ROW}>
          {inner}
        </button>
      )}
    </li>
  );
}

const joined = (parts: readonly (string | null)[]) => parts.filter((part): part is string => part !== null).join(' · ');

// The row's second line: who asked, then the times, all one row of parts. Where it is too narrow the age gives way
// first, wholly, then who asked; the due date and a Later row's day (B8's K47, a day of another year written with its
// year) never shrink, so they stay whole on the list's edge
function OpenSecond({ task, now }: { task: BoardTask; now: number }) {
  const due = dueOf(task.due, now);
  const from = subagentOf(task);
  const day = laterDay(task, now); // B8's K47: a deferred task's day, after its due date
  return (
    <span className="flex min-w-0 items-baseline pl-[30px] text-ui-sm whitespace-pre text-fg-muted">
      <span className="mr-2 min-w-0 truncate" data-task-who="">
        {joined([projectOf(task), askerName(task), from === null ? null : W.from(from), W.states[stateWord(task.target)]])}
      </span>
      <span data-task-age="" className="ml-auto min-w-0 shrink-[1000] truncate tabular-nums">
        {W.createdAge(ageOf(task.createdAt, now))}
      </span>
      {due !== null && (
        <span className="flex-none tabular-nums">
          <span aria-hidden="true"> · </span>
          <span data-task-due="" data-over={due.over ? '' : undefined} className={due.over ? 'text-warning' : ''}>
            {due.text}
          </span>
        </span>
      )}
      {day !== null && (
        <span className="flex-none tabular-nums">
          <span aria-hidden="true"> · </span>
          <span data-task-until="">{day.row}</span>
        </span>
      )}
    </span>
  );
}

function ClosedSecond({ task, now }: { task: BoardTask; now: number }) {
  return (
    <span className="flex min-w-0 items-baseline gap-2 pl-[30px] text-ui-sm text-fg-muted">
      <span className="min-w-0 truncate" data-task-who="" data-task-closer={task.closed?.how === 'done' ? closerOf(task.closed).who : undefined}>
        {joined([task.closed === null ? null : closedHowOf(task.closed), projectOf(task), askerName(task)])}
      </span>
      <span data-task-age="" className="ml-auto flex-none whitespace-nowrap tabular-nums">
        {joined([W.createdAge(ageOf(task.createdAt, now)), task.closed === null ? null : W.closedAge(ageOf(task.closed.at, now))])}
      </span>
    </span>
  );
}

// One of the toolbar's menus: its trigger the control's name, or the value chosen in its place, and its items one choice
// each, the chosen one marked. An item's value is its choice written as JSON, so "All" (null) and every name are apart.
function ViewMenu(props: { control: string; name: string; chosen: string | null; label?: string; items: { choice: string | null; label: string }[]; onChoose(choice: string | null): void }) {
  const { control, name, chosen, label, items, onChoose } = props;
  const valueOf = (choice: string | null) => JSON.stringify(choice);
  const shown = label ?? (chosen === null ? name : (items.find((item) => item.choice === chosen)?.label ?? chosen));
  return (
    <DropdownMenu.Root modal={false}>
      {/* a value cut with "…" reads whole on hover, as its title (K19); a control showing its name needs none */}
      <DropdownMenu.Trigger data-task-view={control} data-chosen={chosen === null ? undefined : ''} aria-label={chosen === null || label !== undefined ? undefined : W.chosen(name, shown)} title={chosen === null && label === undefined ? undefined : shown} className={`${CONTROL} ${label === undefined ? 'max-w-24' : 'max-w-36'}`}>
        <span className="min-w-0 truncate">{shown}</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className={MENU}>
          <DropdownMenu.RadioGroup value={valueOf(chosen)} onValueChange={(value) => onChoose(items.find((item) => valueOf(item.choice) === value)?.choice ?? null)}>
            {items.map((item) => (
              <DropdownMenu.RadioItem key={valueOf(item.choice)} value={valueOf(item.choice)} className={ITEM}>
                <span className="flex w-3 flex-none justify-center text-accent">
                  <DropdownMenu.ItemIndicator>
                    <svg viewBox="0 0 12 12" className="size-2.5" aria-hidden="true">
                      <path d="m2.5 6.2 2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </DropdownMenu.ItemIndicator>
                </span>
                <span className="min-w-0 truncate">{item.label}</span>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

// The toolbar (K19 to K21; the owner's ruling of 2026-12-02): two rows, the search alone at full width, then the shown
// tab's three filters, each offering "All" and what the tab's rows show, and its sort, each value cut with "…" where it
// does not fit. A kept filter naming what no row has stays offered.
function Toolbar(props: { tab: BoardTab; tasks: readonly BoardTask[]; set: number | undefined; view: BoardView; onView(view: BoardView): void; search: string; onSearch(search: string): void }) {
  const { tasks, set, view, onView, search, onSearch } = props;
  const tab = viewOf(props.tab);
  const { filters } = view[tab];
  const options = optionsOf(tasks);
  const named = (names: string[], chosen: string | null) => [{ choice: null, label: W.all }, ...[...names, ...(chosen !== null && !names.includes(chosen) ? [chosen] : [])].map((choice) => ({ choice, label: choice }))];
  const sorts: readonly (OpenSort | ClosedSort)[] = tab === 'open' ? OPEN_SORTS.filter((sort) => sort !== 'updated' || setTakesReopen(set)) : CLOSED_SORTS;
  const sort = tab === 'open' ? openSortOf(view.open.sort, set) : view.closed.sort;
  const sorted = (next: string | null) => {
    const chosen = sorts.find((entry) => entry === next);
    if (chosen === undefined) return;
    onView(tab === 'open' ? { ...view, open: { ...view.open, sort: chosen as OpenSort } } : { ...view, closed: { ...view.closed, sort: chosen as ClosedSort } });
  };
  return (
    <div data-task-toolbar="" className="flex flex-none flex-col gap-0.5 px-2 pb-0.5">
      <div data-task-toolbar-row="search" className="flex h-7 items-center">
        <input
          type="search"
          aria-label={W.searchName}
          placeholder={W.search}
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          className="h-6 w-full min-w-0 rounded-sm border border-border-strong bg-bg px-1.5 text-ui-sm text-fg outline-accent placeholder:text-fg-faint focus-visible:outline-2"
        />
      </div>
      <div data-task-toolbar-row="views" className="flex min-w-0 flex-wrap items-center gap-0.5">
        <ViewMenu control="project" name={W.project} chosen={filters.project} items={named(options.projects, filters.project)} onChoose={(project) => onView(withFilters(view, tab, { project }))} />
        <ViewMenu
          control="class"
          name={W.priority}
          chosen={filters.class}
          items={[{ choice: null, label: W.all }, ...BOARD_CLASSES.map((choice) => ({ choice, label: W.classes[choice] }))]}
          onChoose={(choice) => onView(withFilters(view, tab, { class: BOARD_CLASSES.find((name) => name === choice) ?? null }))}
        />
        <ViewMenu control="tag" name={W.tag} chosen={filters.tag} items={named(options.tags, filters.tag)} onChoose={(tag) => onView(withFilters(view, tab, { tag }))} />
        {/* at the row's end, or on a line of its own when the row is full */}
        <span className="ml-auto flex min-w-0 max-w-full">
          <ViewMenu control="sort" name={W.sort('')} chosen={sort} label={W.sort(W.sorts[sort])} items={sorts.map((choice) => ({ choice, label: W.sorts[choice] }))} onChoose={sorted} />
        </span>
      </div>
    </div>
  );
}

// What a view hides (K24), one line under the toolbar while it hides any of the tab's tasks: how many of them it shows,
// on the Open tab how many of the hidden are blocking, in the warning tone with the task's mark, and "Show all", unless
// nothing is shown, when K25's line in the list's place carries it
function Hidden({ shown, total, blocking, onShowAll }: { shown: number; total: number; blocking: number; onShowAll: (() => void) | null }) {
  return (
    <p role="status" data-task-hidden="" className="m-0 flex flex-none flex-wrap items-baseline gap-x-2 px-4 pb-1.5 text-ui-sm text-fg-muted">
      <span className="tabular-nums">{W.shownOf(shown, total)}</span>
      {blocking > 0 && (
        <span data-task-hidden-blocking="" className="font-medium text-warning tabular-nums">
          <span aria-hidden="true">{TASK_MARK}</span>
          {W.blockingHidden(blocking)}
        </span>
      )}
      {onShowAll !== null && (
        <button type="button" onClick={onShowAll} className={`${QUIET} ml-auto`}>
          {W.showAll}
        </button>
      )}
    </p>
  );
}

// Two lines in the list's place: what stands there, and a quieter line under it, or the press that clears the view
function InPlace({ first, second, note, onShowAll }: { first: string; second?: string | null; note: string; onShowAll?: () => void }) {
  return (
    <div data-task-list-note={note} className="flex min-h-[168px] flex-1 flex-col items-center justify-center gap-1 p-6 text-center text-fg-muted">
      <p className="m-0">{first}</p>
      {second && <p className="m-0 text-ui-sm">{second}</p>}
      {onShowAll && (
        <button type="button" onClick={onShowAll} className={QUIET}>
          {W.showAll}
        </button>
      )}
    </div>
  );
}

/** Why a read of the board or of one task could not be had, as sminos's side answered it. */
export type BoardUnreadableRead = Extract<BoardRead, { ok: false }>;

/** Why the board could not be read, in the list's place or a card's: sminos's answer, or the page's services' trouble. */
export function ReadNote(props: { read: BoardUnreadableRead } | { trouble: 'unavailable' | 'failed' }) {
  if ('trouble' in props) return <InPlace note={props.trouble} first={props.trouble === 'unavailable' ? W.servicesDown : W.noAnswer} />;
  const { read } = props;
  return <InPlace note={read.why} first={W.unreadable[read.why]} second={read.why === 'unreadable' || read.why === 'failed' ? read.detail : null} />;
}

export function TaskList(props: TaskListProps) {
  const { board, trouble = null, closed, closedTrouble = null, tab, onTab, view, onView, search, onSearch, chosen, onRow, hrefOf, second, onCloseNote, now } = props;
  const openTasks = board?.ok ? board.board.tasks.filter((task) => task.state === 'open') : [];
  const openSet = board?.ok ? board.board.set : undefined;
  const later = showsLater(board); // B8's K43: the third tab, where the board read drawn carries deferrals (L16)
  const deferredTasks = openTasks.filter(isDeferred);
  const closedTasks = closed?.ok ? closed.board.tasks.filter((task) => task.state !== 'open') : [];
  const opened = openRows(openTasks, view.open, search, openSet);
  const laterOnes = laterRows(openTasks, view.open, search, openSet);
  const listed = closedRows(closedTasks, view.closed, search);
  // "Show all": the shown tab's filters and the search cleared, its sort as it was
  const showAll = () => {
    onView(withFilters(view, tab, NO_FILTER));
    onSearch('');
  };
  // K25 stands wherever a tab's filters or the search leave it no row, its list empty or not: a kept project or
  // tag whose last task has gone must not read as an empty board with nothing to clear it
  const narrowed = (filters: BoardFilters) => Object.values(filters).some((value) => value !== null) || search.trim() !== '';
  const tabRead = tab === 'closed' ? closed : board;
  // the tasks of the tab shown, and what its view hides of them (K24)
  const tabTasks = tab === 'open' ? openTasks.filter((task) => !isDeferred(task)) : tab === 'later' ? deferredTasks : closedTasks;
  const hidden =
    tab === 'open'
      ? { shown: opened.shown, total: tabTasks.length, blocking: opened.hidden.blocking }
      : tab === 'later'
        ? { shown: laterOnes.shown, total: tabTasks.length, blocking: laterOnes.hidden.blocking }
        : { shown: listed.shown, total: closedTasks.length, blocking: 0 };

  const groupsOf = (rows: ReturnType<typeof openRows>) =>
    rows.groups.map((group) => (
      <section key={group.class} className="flex min-w-0 flex-col" data-task-group={group.class}>
        <h3 className={HEADING}>
          {group.class === 'blocking' && (
            <span aria-hidden="true" className="font-normal tracking-normal text-warning">
              {TASK_MARK}
            </span>
          )}
          {W.classes[group.class]}
          <span className="font-normal tracking-normal tabular-nums">{group.rows.length}</span>
        </h3>
        <ul aria-label={W.classes[group.class]} className="m-0 flex list-none flex-col gap-px p-0">
          {group.rows.map((task) => (
            <Row key={task.id} task={task} set={openSet} now={now} chosen={chosen === task.id} onRow={onRow} hrefOf={hrefOf}>
              <OpenSecond task={task} now={now} />
            </Row>
          ))}
        </ul>
      </section>
    ));

  const openList = () => {
    if (board === null) return trouble === null ? null : <ReadNote trouble={trouble} />;
    if (!board.ok) return <ReadNote read={board} />;
    if (opened.shown === 0) return narrowed(view.open.filters) ? <InPlace note="no-match" first={W.noMatch} onShowAll={showAll} /> : <InPlace note="empty" first={W.empty} second={W.emptyNote} />;
    return groupsOf(opened);
  };

  // Later (B8's K43, L18): the deferred open tasks, as Open draws its own
  const laterList = () => {
    if (board === null) return trouble === null ? null : <ReadNote trouble={trouble} />;
    if (!board.ok) return <ReadNote read={board} />;
    if (laterOnes.shown === 0) return narrowed(view.open.filters) ? <InPlace note="no-match" first={W.noMatch} onShowAll={showAll} /> : <InPlace note="none-deferred" first={W.nothingDeferred} />;
    return groupsOf(laterOnes);
  };

  const closedList = () => {
    if (closed === null) return closedTrouble === null ? null : <ReadNote trouble={closedTrouble} />;
    if (!closed.ok) return <ReadNote read={closed} />;
    return (
      <>
        {closedTrouble !== null && (
          <p role="status" data-task-trouble={closedTrouble} className="m-0 mx-1 mb-2 rounded-sm border border-border-strong px-2.5 py-1.5 text-ui-sm text-fg-muted">
            {closedTrouble === 'unavailable' ? W.servicesDown : W.noAnswer}
          </p>
        )}
        {listed.shown === 0 ? (
          narrowed(view.closed.filters) ? (
            <InPlace note="no-match" first={W.noMatch} onShowAll={showAll} />
          ) : (
            <InPlace note="no-closed" first={W.noClosed} />
          )
        ) : (
          <ul aria-label={W.closed} className="m-0 flex list-none flex-col gap-px p-0">
            {listed.rows.map((task) => (
              <Row key={task.id} task={task} set={closed.board.set} now={now} chosen={chosen === task.id} onRow={onRow} hrefOf={hrefOf}>
                <ClosedSecond task={task} now={now} />
              </Row>
            ))}
          </ul>
        )}
        <p className="m-0 px-2 pt-3 text-ui-sm text-fg-muted">{W.keptList}</p>
      </>
    );
  };

  return (
    <Tabs.Root value={tab} onValueChange={(next) => onTab(next as BoardTab)} className="flex min-h-0 min-w-0 flex-1 flex-col text-ui text-fg" data-task-list="">
      <div className="flex h-10 flex-none items-center gap-0.5 px-2">
        <Tabs.List aria-label={W.tabs} className="flex items-center gap-0.5">
          <Tabs.Trigger value="open" className={TAB}>
            {W.open}
            {board?.ok && <span className="text-fg-muted tabular-nums">{boardCounts(board.board.tasks).open}</span>}
          </Tabs.Trigger>
          {later && (
            <Tabs.Trigger value="later" className={TAB}>
              {W.later}
              <span className="text-fg-muted tabular-nums">{deferredTasks.length}</span>
            </Tabs.Trigger>
          )}
          <Tabs.Trigger value="closed" className={TAB}>
            {W.closed}
          </Tabs.Trigger>
        </Tabs.List>
      </div>
      {tabRead?.ok && (
        <>
          <Toolbar tab={tab} tasks={tabTasks} set={tabRead.board.set} view={view} onView={onView} search={search} onSearch={onSearch} />
          {hidden.shown < hidden.total && <Hidden shown={hidden.shown} total={hidden.total} blocking={hidden.blocking} onShowAll={hidden.shown > 0 ? showAll : null} />}
        </>
      )}
      {(second.length > 0 || (trouble !== null && board !== null)) && (
        <div className="flex flex-none flex-col gap-1.5 px-3 pb-1">
          {trouble !== null && board !== null && (
            <p role="status" data-task-trouble={trouble} className="m-0 rounded-sm border border-border-strong px-2.5 py-1.5 text-ui-sm text-fg-muted">
              {trouble === 'unavailable' ? W.servicesDown : W.noAnswer}
            </p>
          )}
          {second.map((note) => (
            <div key={note.task} role="status" data-task-second={note.task} className="flex items-center gap-2 rounded-sm border border-border-strong bg-bg-raised py-1.5 pr-1.5 pl-2.5 text-fg">
              <span className="min-w-0 flex-1">{W.second[note.state](note.task)}</span>
              <NamedGlyph label={W.closeNote} onClick={() => onCloseNote(note.task)} className={CLOSE}>
                <CloseIcon />
              </NamedGlyph>
            </div>
          ))}
        </div>
      )}
      <Tabs.Content value="open" className={PANEL}>
        {openList()}
      </Tabs.Content>
      {later && (
        <Tabs.Content value="later" className={PANEL}>
          {laterList()}
        </Tabs.Content>
      )}
      <Tabs.Content value="closed" className={PANEL}>
        {closedList()}
      </Tabs.Content>
    </Tabs.Root>
  );
}
