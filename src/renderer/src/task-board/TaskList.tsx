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
//
// The hosted store's H7 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, S2, S6, S8 to S10, S13, S17;
// "The look", KS1 to KS4, KS8 to KS10): the list is drawn from parts, one machine's board each, and a mount of one board
// is one part with no machine, drawn as before. Every part's tasks stand in one list under the class headings. With more
// than one part each row names its Mac (S10) and the toolbar holds a Mac filter (S8), which narrows every tab and is
// counted by the line that says what a view hides. A part says of itself, at the list's head, that its copy is behind
// (S9), that its tasks are switched off or that nothing is kept of it; at its foot, how many records of private sessions
// wait there and how many it could not read. A task the owner's done or decline waits on, or an applied one the copy does
// not show yet, is drawn muted with its words in the place of its age and counts in no tab or heading (S6). A record too
// large to send is a row of its title, under Blocking where it carries a notice (S13).
import { DropdownMenu, Tabs } from 'radix-ui';
import type { MouseEvent, ReactNode } from 'react';
import { copyBehind, type PartCopy, type StoreMachine } from '@shared/store-host/host';
import { boardCounts, TASK_MARK } from '@shared/task-board/counts';
import { isDeferred, setTakesReopen, showsLater, type BoardRead, type BoardTask } from '@shared/task-board/model';
import { refOfKey, taskKey } from '@shared/task-board/presses';
import { BOARD_CLASSES, changedAt, CLOSED_SORTS, closedRows, laterRows, OPEN_SORTS, openRows, openSortOf, optionsOf, type BoardFilters, type BoardView, type ClosedSort, type OpenSort } from '@shared/task-board/view';
import { NamedGlyph } from '../ui/glyph';
import { BOARD_WORDS as W } from './copy';
import type { BoardMemory } from './memory';
import type { BoardStub } from './parts';
import { ageOf, askerName, closedHowOf, closerOf, dueOf, fullOf, laterDay, projectOf, stateWord, subagentOf } from './words';

export type BoardTab = 'open' | 'later' | 'closed';

/** One machine's board as the list draws it (H7's S2); a mount of one board is one part with no machine. */
export interface ListPart {
  machine: StoreMachine | null;
  board: BoardRead | null; // the open tasks as last read, or why they could not be; null before the first read
  trouble: 'unavailable' | 'failed' | null; // the last read was not had (the surface's services, or no answer); the board as it was stays
  closed: BoardRead | null; // the closed tasks, once their tab has shown
  closedTrouble: 'unavailable' | 'failed' | null; // the last read of the closed tasks was not had; the closed tasks as they were stay
  stubs: readonly BoardStub[]; // records too large to send (S13)
  unread: number; // records this build cannot read, left out (KS9)
  copy: PartCopy | null; // what the part's copy says of itself; null: this machine's own board
  awaiting: ReadonlyMap<string, 'waiting' | 'applied'>; // by task id, what the owner already did that keeps a task out of the counts (S6)
}

export interface TaskListProps {
  parts: readonly ListPart[];
  machine?: string | null; // the Mac filter (S8): a part's machine's ref, or null for every Mac; offered where there is more than one part
  onMachine?(machine: string | null): void;
  tab: BoardTab;
  onTab(tab: BoardTab): void;
  view: BoardView; // each tab's filters and sort: the surface's to keep (W16)
  onView(view: BoardView): void;
  search: string; // the search typed over the view, which no surface keeps
  onSearch(search: string): void;
  chosen: string | null; // the chosen task's key (H7's S3)
  onRow(key: string): void; // a row chosen by the person, by its task's key
  hrefOf?: (key: string) => string;
  second: BoardMemory['second']; // K15's notes, by the task's key
  onCloseNote(key: string): void;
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
// an open task that changed after it was created "updated" and that age; a closed row says when it closed instead. A
// task the owner already closed by a press (H7's KS4) is drawn in the muted ink
function Row(props: { task: BoardTask; rowKey: string; machine: string | null; waiting: boolean; set: number | undefined; now: number; chosen: boolean; onRow: TaskListProps['onRow']; hrefOf?: (key: string) => string; children: ReactNode }) {
  const { task, rowKey, machine, waiting, set, now, chosen, onRow, hrefOf, children } = props;
  const changed = changedAt(task, set);
  const inner = (
    <>
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="w-6 flex-none text-ui-sm text-fg-faint tabular-nums">{task.id}</span>
        <span className={`min-w-0 truncate ${task.state === 'open' && !waiting ? 'font-medium' : 'text-fg-muted'}`}>{task.title}</span>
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
  return (
    <li className="min-w-0" data-task-row={task.id} data-task-machine={machine ?? undefined} data-task-waiting={waiting ? '' : undefined}>
      <Chooser rowKey={rowKey} chosen={chosen} onRow={onRow} hrefOf={hrefOf}>
        {inner}
      </Chooser>
    </li>
  );
}

// A row's press: an anchor where the surface has addresses, a plain click choosing it through `onRow` and any other
// click the browser's; a button where it has none
function Chooser({ rowKey, chosen, onRow, hrefOf, children }: { rowKey: string; chosen: boolean; onRow: TaskListProps['onRow']; hrefOf?: (key: string) => string; children: ReactNode }) {
  const choose = (event: MouseEvent) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    onRow(rowKey);
  };
  return hrefOf ? (
    <a href={hrefOf(rowKey)} aria-current={chosen ? 'true' : undefined} onClick={choose} className={ROW}>
      {children}
    </a>
  ) : (
    <button type="button" aria-current={chosen ? 'true' : undefined} onClick={() => onRow(rowKey)} className={ROW}>
      {children}
    </button>
  );
}

// H7's KS1: a row's Mac, where the board has more than one part, first among its second line's parts and the last to
// give way: the age gives way first, then who asked
function MacName({ name }: { name: string | null }) {
  if (name === null) return null;
  return (
    <span className="flex-none" data-task-mac="">
      <span className="text-fg">{name}</span>
      <span aria-hidden="true"> · </span>
    </span>
  );
}

// H7's KS8: a record too large to send, a row of its title, chosen as a task's row is
function StubRow({ stub, rowKey, machine, mac, chosen, onRow, hrefOf }: { stub: BoardStub; rowKey: string; machine: string | null; mac: string | null; chosen: boolean; onRow: TaskListProps['onRow']; hrefOf?: (key: string) => string }) {
  return (
    <li className="min-w-0" data-task-stub={stub.id} data-task-machine={machine ?? undefined}>
      <Chooser rowKey={rowKey} chosen={chosen} onRow={onRow} hrefOf={hrefOf}>
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="w-6 flex-none text-ui-sm text-fg-faint tabular-nums">{stub.id}</span>
          <span className="min-w-0 truncate font-medium">{stub.title}</span>
        </span>
        {mac !== null && (
          <span className="flex min-w-0 items-baseline pl-[30px] text-ui-sm text-fg-muted">
            <MacName name={mac} />
          </span>
        )}
      </Chooser>
    </li>
  );
}

const joined = (parts: readonly (string | null)[]) => parts.filter((part): part is string => part !== null).join(' · ');

// The row's second line: who asked, then the times, all one row of parts. Where it is too narrow the age gives way
// first, wholly, then who asked; the due date and a Later row's day (B8's K47, a day of another year written with its
// year) never shrink, so they stay whole on the list's edge
// (H7's KS1, KS4: a row's Mac first, where the board has more than one part; a task the owner already closed by a press
// says so in its age's place)
function OpenSecond({ task, now, mac = null, waiting = null }: { task: BoardTask; now: number; mac?: string | null; waiting?: string | null }) {
  const due = dueOf(task.due, now);
  const from = subagentOf(task);
  const day = laterDay(task, now); // B8's K47: a deferred task's day, after its due date
  return (
    <span className="flex min-w-0 items-baseline pl-[30px] text-ui-sm whitespace-pre text-fg-muted">
      <MacName name={mac} />
      <span className="mr-2 min-w-0 truncate" data-task-who="">
        {joined([projectOf(task), askerName(task), from === null ? null : W.from(from), W.states[stateWord(task.target)]])}
      </span>
      <span data-task-age="" data-task-awaiting={waiting === null ? undefined : ''} className="ml-auto min-w-0 shrink-[1000] truncate tabular-nums">
        {waiting ?? W.createdAge(ageOf(task.createdAt, now))}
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

function ClosedSecond({ task, now, mac = null }: { task: BoardTask; now: number; mac?: string | null }) {
  return (
    <span className="flex min-w-0 items-baseline gap-2 pl-[30px] text-ui-sm text-fg-muted">
      {mac !== null && (
        <span className="flex-none text-fg" data-task-mac="">
          {mac}
        </span>
      )}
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
// `unchosen`: the control's words while it chooses nothing, where they are not its name (the Mac filter's "All Macs")
function ViewMenu(props: { control: string; name: string; chosen: string | null; label?: string; unchosen?: string; items: { choice: string | null; label: string }[]; onChoose(choice: string | null): void }) {
  const { control, name, chosen, label, unchosen, items, onChoose } = props;
  const valueOf = (choice: string | null) => JSON.stringify(choice);
  const shown = label ?? (chosen === null ? (unchosen ?? name) : (items.find((item) => item.choice === chosen)?.label ?? chosen));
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
// H7's KS2: with more than one part, the Mac filter beside the three, "All Macs" and then each Mac by its name
function Toolbar(props: { tab: BoardTab; tasks: readonly BoardTask[]; set: number | undefined; view: BoardView; onView(view: BoardView): void; search: string; onSearch(search: string): void; macs: readonly StoreMachine[] | null; machine: string | null; onMachine(machine: string | null): void }) {
  const { tasks, set, view, onView, search, onSearch, macs, machine, onMachine } = props;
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
        {macs !== null && <ViewMenu control="machine" name={W.mac} unchosen={W.allMacs} chosen={machine} items={[{ choice: null, label: W.allMacs }, ...macs.map((mac) => ({ choice: mac.ref, label: mac.name }))]} onChoose={onMachine} />}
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

// A part's lines at the list's head (H7's KS3, KS10, S17): nothing is kept of it, or its copy is behind and its tasks
// switched off; and a part whose read failed beside parts that read. Its trouble reading again stays as before
function partLines(part: ListPart, many: boolean, now: number): { ref: string; note: string; text: string; title?: string }[] {
  const { machine, copy } = part;
  if (machine === null) return [];
  const { ref, name } = machine;
  const lines: { ref: string; note: string; text: string; title?: string }[] = [];
  if (copy !== null && copy.gone) lines.push({ ref, note: 'gone', text: W.partGone(name) });
  else if (copy !== null) {
    if (copyBehind(copy, now)) lines.push(copy.listed === null ? { ref, note: 'behind', text: W.noCopy(name) } : { ref, note: 'behind', text: behindOf(name, copy.listed, now), title: fullOf(copy.listed) });
    if (!copy.on) lines.push({ ref, note: 'off', text: W.partOff(name) });
  }
  if (many && part.board !== null && !part.board.ok) lines.push({ ref, note: 'unreadable', text: W.partUnreadable(name) });
  return lines;
}

/** H7's KS3: a copy's time as its line says it, "‹Mac› · copy from 2h ago". */
export const behindOf = (mac: string, listed: string, now: number): string => (now - Date.parse(listed) < 60_000 ? W.copyJustNow(mac) : W.copyFrom(mac, ageOf(listed, now)));

// A stub stands on the tab its state reads: open, or blocking (a notice is kept only while it is), on Open; any other on
// Closed. The class filter keeps a blocking one under Blocking and none other; a project or a tag, which a stub has none
// of, keeps none; the search reads its id and its title
const stubOpen = (stub: BoardStub) => stub.blocking || stub.state === 'open';
function stubShown(stub: BoardStub, filters: BoardFilters, search: string): boolean {
  if (filters.project !== null || filters.tag !== null || (filters.class !== null && (filters.class !== 'blocking' || !stub.blocking))) return false;
  const words = search.toLowerCase().split(/\s+/).filter((word) => word !== '');
  return words.every((word) => stub.id.toLowerCase().includes(word) || stub.title.toLowerCase().includes(word));
}

// The lowest `set` of the parts' reads, where each printed one: what the list's sort may read of every row (W18)
function lowestSet(reads: readonly BoardRead[]): number | undefined {
  let lowest: number | undefined;
  for (const read of reads) {
    if (!read.ok || read.board.set === undefined) return undefined;
    lowest = lowest === undefined ? read.board.set : Math.min(lowest, read.board.set);
  }
  return lowest;
}

export function TaskList(props: TaskListProps) {
  const { parts, machine = null, onMachine = () => {}, tab, onTab, view, onView, search, onSearch, chosen, onRow, hrefOf, second, onCloseNote, now } = props;
  const many = parts.length > 1;
  const macs = many ? parts.flatMap((part) => (part.machine === null ? [] : [part.machine])) : null;
  // Each task drawn as the part it is of, found by the object the view hands back. A task object given by two parts is
  // drawn twice, as two: the second is a copy of its own
  const placed = new Map<BoardTask, ListPart>();
  const tasksOf = (index: number, read: BoardRead | null, open: boolean): BoardTask[] =>
    read?.ok
      ? read.board.tasks
          .filter((task) => (task.state === 'open') === open)
          .map((entry) => {
            const task = placed.has(entry) ? { ...entry } : entry;
            placed.set(task, parts[index]!);
            return task;
          })
      : [];
  const allOpen = parts.flatMap((part, index) => tasksOf(index, part.board, true));
  const allClosed = parts.flatMap((part, index) => tasksOf(index, part.closed, false));
  const partOf = (task: BoardTask) => placed.get(task)!;
  const keyOf = (part: ListPart, id: string) => taskKey(part.machine?.ref ?? null, id);
  // the Mac filter narrows every tab (S8); a part with no machine is the board of one, and none filters it
  const onMac = (part: ListPart) => machine === null || part.machine?.ref === machine;
  const openTasks = allOpen.filter((task) => onMac(partOf(task)));
  const closedTasks = allClosed.filter((task) => onMac(partOf(task)));
  const openReads = parts.flatMap((part) => (part.board?.ok ? [part.board] : []));
  const closedReads = parts.flatMap((part) => (part.closed?.ok ? [part.closed] : []));
  const openSet = lowestSet(openReads);
  const later = parts.some((part) => showsLater(part.board)); // B8's K43: the third tab, where a read drawn carries deferrals (L16)
  const awaitingOf = (task: BoardTask) => partOf(task).awaiting.get(task.id) ?? null;
  const opened = openRows(openTasks, view.open, search, openSet);
  const laterOnes = laterRows(openTasks, view.open, search, openSet);
  const listed = closedRows(closedTasks, view.closed, search);
  // the stubs of each tab, every Mac's and those the filters leave
  const stubs = parts.flatMap((part) => part.stubs.map((stub) => ({ stub, part })));
  const tabStubs = (open: boolean) => stubs.filter((entry) => stubOpen(entry.stub) === open);
  const shownStubs = (open: boolean) => tabStubs(open).filter((entry) => onMac(entry.part) && stubShown(entry.stub, view[open ? 'open' : 'closed'].filters, search));
  const openStubs = shownStubs(true);
  const closedStubs = shownStubs(false);
  // "Show all": the shown tab's filters, the Mac filter and the search cleared, its sort as it was
  const showAll = () => {
    onView(withFilters(view, tab, NO_FILTER));
    onSearch('');
    if (machine !== null) onMachine(null);
  };
  // K25 stands wherever a tab's filters or the search leave it no row, its list empty or not: a kept project or
  // tag whose last task has gone must not read as an empty board with nothing to clear it
  const narrowed = (filters: BoardFilters) => Object.values(filters).some((value) => value !== null) || search.trim() !== '' || machine !== null;
  const tabRead = tab === 'closed' ? closedReads : openReads;
  // the tasks of the tab shown, every Mac's, and what its view hides of them (K24), its stubs among them
  const tabAll = tab === 'open' ? allOpen.filter((task) => !isDeferred(task)) : tab === 'later' ? allOpen.filter(isDeferred) : allClosed;
  const tabShown = new Set(tab === 'open' ? opened.groups.flatMap((group) => group.rows) : tab === 'later' ? laterOnes.groups.flatMap((group) => group.rows) : listed.rows);
  const tabStubsAll = tab === 'later' ? [] : tabStubs(tab === 'open');
  const tabStubsShown = tab === 'later' ? [] : tab === 'open' ? openStubs : closedStubs;
  const hidden = {
    shown: tabShown.size + tabStubsShown.length,
    total: tabAll.length + tabStubsAll.length,
    blocking: tab === 'closed' ? 0 : tabAll.filter((task) => task.class === 'blocking' && !tabShown.has(task)).length + tabStubsAll.filter((entry) => entry.stub.blocking && !tabStubsShown.includes(entry)).length,
  };
  // what needs the owner (S6): each part's counts with what the owner already did left out, and its open stubs (S13)
  const openCount = parts.reduce((sum, part) => sum + (part.board?.ok ? boardCounts(part.board.board.tasks, new Set(part.awaiting.keys())).open : 0) + part.stubs.filter(stubOpen).length, 0);

  const rowOf = (task: BoardTask, second: (mac: string | null) => ReactNode) => {
    const part = partOf(task);
    const key = keyOf(part, task.id);
    const read = task.state === 'open' ? part.board : part.closed;
    return (
      <Row key={key} task={task} rowKey={key} machine={part.machine?.ref ?? null} waiting={awaitingOf(task) !== null} set={read?.ok ? read.board.set : undefined} now={now} chosen={chosen === key} onRow={onRow} hrefOf={hrefOf}>
        {second(many ? (part.machine?.name ?? null) : null)}
      </Row>
    );
  };
  const stubRowOf = ({ stub, part }: { stub: BoardStub; part: ListPart }) => {
    const key = keyOf(part, stub.id);
    return <StubRow key={key} stub={stub} rowKey={key} machine={part.machine?.ref ?? null} mac={many ? (part.machine?.name ?? null) : null} chosen={chosen === key} onRow={onRow} hrefOf={hrefOf} />;
  };
  const waitingWords = (task: BoardTask): string | null => {
    const how = awaitingOf(task);
    const name = partOf(task).machine?.name;
    if (how === null || name === undefined) return null;
    return how === 'waiting' ? W.waitingFor(name) : W.appliedUpdating(name);
  };

  // The rows under their class headings; a heading's count leaves out what the owner already did (S6) and holds its
  // stubs, and a blocking stub stands under Blocking whether or not a task does (S13)
  const groupsOf = (rows: ReturnType<typeof openRows>, withStubs: boolean) => {
    const blockingStubs = withStubs ? openStubs.filter((entry) => entry.stub.blocking) : [];
    const classes = BOARD_CLASSES.filter((name) => rows.groups.some((group) => group.class === name) || (name === 'blocking' && blockingStubs.length > 0));
    return classes.map((name) => {
      const tasks = rows.groups.find((group) => group.class === name)?.rows ?? [];
      const own = name === 'blocking' ? blockingStubs : [];
      return (
        <section key={name} className="flex min-w-0 flex-col" data-task-group={name}>
          <h3 className={HEADING}>
            {name === 'blocking' && (
              <span aria-hidden="true" className="font-normal tracking-normal text-warning">
                {TASK_MARK}
              </span>
            )}
            {W.classes[name]}
            <span className="font-normal tracking-normal tabular-nums">{tasks.filter((task) => awaitingOf(task) === null).length + own.length}</span>
          </h3>
          <ul aria-label={W.classes[name]} className="m-0 flex list-none flex-col gap-px p-0">
            {tasks.map((task) => rowOf(task, (mac) => <OpenSecond task={task} now={now} mac={mac} waiting={waitingWords(task)} />))}
            {own.map(stubRowOf)}
          </ul>
        </section>
      );
    });
  };

  // The part whose read stands in the list's place where none of the parts' reads was had: one that answered, else the first
  const lead = (read: (part: ListPart) => BoardRead | null) => parts.find((part) => read(part) !== null) ?? parts[0];
  const notRead = (read: (part: ListPart) => BoardRead | null, trouble: (part: ListPart) => ListPart['trouble']) => {
    const first = lead(read);
    const shown = first === undefined ? null : read(first);
    if (shown === null) return first === undefined || trouble(first) === null ? null : <ReadNote trouble={trouble(first)!} />;
    return shown.ok ? null : <ReadNote read={shown} />;
  };

  const openList = () => {
    if (openReads.length === 0 && stubs.length === 0) return notRead((part) => part.board, (part) => part.trouble);
    const others = openStubs.filter((entry) => !entry.stub.blocking);
    if (opened.shown === 0 && openStubs.length === 0) return narrowed(view.open.filters) ? <InPlace note="no-match" first={W.noMatch} onShowAll={showAll} /> : <InPlace note="empty" first={W.empty} second={W.emptyNote} />;
    return (
      <>
        {groupsOf(opened, true)}
        {others.length > 0 && (
          <ul data-task-stubs="" className="m-0 flex list-none flex-col gap-px p-0">
            {others.map(stubRowOf)}
          </ul>
        )}
      </>
    );
  };

  // Later (B8's K43, L18): the deferred open tasks, as Open draws its own
  const laterList = () => {
    if (openReads.length === 0) return notRead((part) => part.board, (part) => part.trouble);
    if (laterOnes.shown === 0) return narrowed(view.open.filters) ? <InPlace note="no-match" first={W.noMatch} onShowAll={showAll} /> : <InPlace note="none-deferred" first={W.nothingDeferred} />;
    return groupsOf(laterOnes, false);
  };

  const closedTroubles = parts.flatMap((part) => (part.closedTrouble === null ? [] : [part.closedTrouble]));
  const closedList = () => {
    if (closedReads.length === 0) return notRead((part) => part.closed, (part) => part.closedTrouble);
    return (
      <>
        {closedTroubles.length > 0 && (
          <p role="status" data-task-trouble={closedTroubles[0]} className="m-0 mx-1 mb-2 rounded-sm border border-border-strong px-2.5 py-1.5 text-ui-sm text-fg-muted">
            {closedTroubles[0] === 'unavailable' ? W.servicesDown : W.noAnswer}
          </p>
        )}
        {listed.shown === 0 && closedStubs.length === 0 ? (
          narrowed(view.closed.filters) ? (
            <InPlace note="no-match" first={W.noMatch} onShowAll={showAll} />
          ) : (
            <InPlace note="no-closed" first={W.noClosed} />
          )
        ) : (
          <ul aria-label={W.closed} className="m-0 flex list-none flex-col gap-px p-0">
            {listed.rows.map((task) => rowOf(task, (mac) => <ClosedSecond task={task} now={now} mac={mac} />))}
            {closedStubs.map(stubRowOf)}
          </ul>
        )}
        <p className="m-0 px-2 pt-3 text-ui-sm text-fg-muted">{W.keptList}</p>
      </>
    );
  };

  const troubled = parts.filter((part) => part.trouble !== null && part.board !== null);
  const heads = parts.flatMap((part) => partLines(part, many, now));
  // KS9: what a part could not draw, one line each at the list's foot
  const feet = parts.flatMap((part) => {
    if (part.machine === null) return [];
    const name = part.machine.name;
    return [...(part.copy !== null && part.copy.private > 0 ? [{ ref: part.machine.ref, note: 'private', text: W.privateMore(part.copy.private, name) }] : []), ...(part.unread > 0 ? [{ ref: part.machine.ref, note: 'unread', text: W.unreadOn(part.unread, name) }] : [])];
  });

  return (
    <Tabs.Root value={tab} onValueChange={(next) => onTab(next as BoardTab)} className="flex min-h-0 min-w-0 flex-1 flex-col text-ui text-fg" data-task-list="">
      <div className="flex h-10 flex-none items-center gap-0.5 px-2">
        <Tabs.List aria-label={W.tabs} className="flex items-center gap-0.5">
          <Tabs.Trigger value="open" className={TAB}>
            {W.open}
            {(openReads.length > 0 || stubs.length > 0) && <span className="text-fg-muted tabular-nums">{openCount}</span>}
          </Tabs.Trigger>
          {later && (
            <Tabs.Trigger value="later" className={TAB}>
              {W.later}
              <span className="text-fg-muted tabular-nums">{allOpen.filter(isDeferred).length}</span>
            </Tabs.Trigger>
          )}
          <Tabs.Trigger value="closed" className={TAB}>
            {W.closed}
          </Tabs.Trigger>
        </Tabs.List>
      </div>
      {tabRead.length > 0 && (
        <>
          <Toolbar tab={tab} tasks={tab === 'open' ? openTasks.filter((task) => !isDeferred(task)) : tab === 'later' ? openTasks.filter(isDeferred) : closedTasks} set={tab === 'closed' ? lowestSet(closedReads) : openSet} view={view} onView={onView} search={search} onSearch={onSearch} macs={macs} machine={machine} onMachine={onMachine} />
          {hidden.shown < hidden.total && <Hidden shown={hidden.shown} total={hidden.total} blocking={hidden.blocking} onShowAll={hidden.shown > 0 ? showAll : null} />}
        </>
      )}
      {(second.length > 0 || troubled.length > 0 || heads.length > 0) && (
        <div className="flex flex-none flex-col gap-1.5 px-3 pb-1">
          {heads.map((line) => (
            <p key={`${line.ref}-${line.note}`} role="status" data-task-part={line.note} data-task-machine={line.ref} title={line.title} className="m-0 text-ui-sm text-fg-muted">
              {line.text}
            </p>
          ))}
          {troubled.map((part, index) => (
            <p key={part.machine?.ref ?? index} role="status" data-task-trouble={part.trouble!} className="m-0 rounded-sm border border-border-strong px-2.5 py-1.5 text-ui-sm text-fg-muted">
              {part.trouble === 'unavailable' ? W.servicesDown : W.noAnswer}
            </p>
          ))}
          {second.map((note) => (
            <div key={note.task} role="status" data-task-second={note.task} className="flex items-center gap-2 rounded-sm border border-border-strong bg-bg-raised py-1.5 pr-1.5 pl-2.5 text-fg">
              <span className="min-w-0 flex-1">{W.second[note.state](refOfKey(note.task).task)}</span>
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
      {feet.length > 0 && (
        <div className="flex flex-none flex-col gap-0.5 border-t border-border px-4 py-1.5">
          {feet.map((foot) => (
            <p key={`${foot.ref}-${foot.note}`} data-task-part={foot.note} data-task-machine={foot.ref} className="m-0 text-ui-sm text-fg-muted">
              {foot.text}
            </p>
          ))}
        </div>
      )}
    </Tabs.Root>
  );
}
