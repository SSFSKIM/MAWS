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
// (S9), that its tasks are switched off or that nothing is kept of it; at its foot, how many of its records
// it could not read. A task the owner's done or decline waits on, or an applied one the copy does
// not show yet, is drawn muted with its words in the place of its age and counts in no tab or heading (S6). A record too
// large to send is a row of its title, under Blocking where it carries a notice (S13).
//
// The Fleet page (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Tasks"): a surface may draw the rows itself
// (`rows`), handed every row of the shown tab in the view's order, the blocking first. The tabs, the search and the
// filters then stand on one line, the filters and the sort behind one press, and all else that the list says, of what a
// view hides, of a part, of an act that came second, stands as it does here.
import { DropdownMenu, Tabs } from 'radix-ui';
import { preserveSubmenuPointer } from '@artifacts/ui/menu-pointer';
import type { ComponentType, CSSProperties, MouseEvent, ReactNode } from 'react';
import { copyBehind, unreadSince, type PartCopy, type StoreMachine } from '@shared/store-host/host';
import { TASK_MARK } from '@shared/task-board/counts';
import { actedAt, setTakesReopen, type BoardRead, type BoardTask } from '@shared/task-board/model';
import { refOfKey } from '@shared/task-board/presses';
import { BOARD_CLASSES, changedAt, CLOSED_SORTS, OPEN_SORTS, openSortOf, optionsOf, type BoardFilters, type BoardView, type ClosedSort, type OpenSort } from '@shared/task-board/view';
import { listView, type Heading, type StubRow, type TaskRow } from './list-view';
import { CopyAge } from '../sheet';
import { GLYPH_BUTTON, NamedGlyph } from '../ui/glyph';
import { QuietSpinner } from '../ui/spinner';
import { FilterIcon } from '../ui/workspace-icons';
import { BOARD_WORDS as W } from './copy';
import type { BoardMemory } from './memory';
import type { BoardStub } from './parts';
import { ageOf, askerName, closedHowOf, closerOf, dueOf, fullOf, laterDay, projectOf, stateWord, subagentOf } from './words';

export type BoardTab = 'open' | 'later' | 'closed';

/** One machine's board as the list draws it (H7's S2); a mount of one board is one part with no machine. */
export interface ListPart {
  machine: StoreMachine | null;
  home?: true; // `BoardPart.home`
  board: BoardRead | null; // the open tasks as last read, or why they could not be; null before the first read
  trouble: 'unavailable' | 'failed' | null; // the last read was not had (the surface's services, or no answer); the board as it was stays
  closed: BoardRead | null; // the closed tasks, once their tab has shown
  closedTrouble: 'unavailable' | 'failed' | null; // the last read of the closed tasks was not had; the closed tasks as they were stay
  stubs: readonly BoardStub[]; // records too large to send (S13)
  unread: number; // records this build cannot read, left out (KS9)
  copy: PartCopy | null; // what the part's copy says of itself; null: this machine's own board
  awaiting: ReadonlyMap<string, 'waiting' | 'handed' | 'applied'>; // by task id, what the owner already did that keeps a task out of the counts (S6)
  flags?: ReadonlyMap<string, RowFlag>; // by task id, a press of the owner's that still needs them (ux-wave): drawn on the row, counted as any
}

/** A press of the owner's that still needs them, as its task's row says it: its arrival not known, not applied, or its
 *  answer not read. */
export type RowFlag = 'not-confirmed' | 'not-applied' | 'unread';
/** Which flag a row says where its task has several, the lowest first. */
export const FLAG_RANK: Readonly<Record<RowFlag, number>> = { 'not-confirmed': 0, 'not-applied': 1, unread: 2 };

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
  hubLine?: string | null; // H8: the hub cannot be used, which says how old every copy is, or why none is shown
  rows?: ComponentType<ListRowsProps>; // the surface's own rows; absent: the board's, under their class headings
}

/** A row of the shown tab as a surface that draws the rows itself is handed it. */
export interface DrawnRow {
  key: string; // the task's key, which `onRow` takes
  id: string;
  title: string;
  task: BoardTask | null; // null: a record too large to send, of which this is all there is
  blocking: boolean;
  machine: string | null; // its part's machine, null on a board of one
  mac: string | null; // that machine's name, where it is not the surface's own and the list has more than one part's
  waiting: boolean; // an act of the person's already closed it: it counts for nothing
  status: { is: 'awaiting' | 'flag'; words: string } | null; // what stands of the person's own act on it
}
export interface ListRowsProps {
  tab: BoardTab;
  rows: readonly DrawnRow[];
  now: number;
  onRow(key: string): void;
  narrowed: string; // moves whenever the person changes what the list shows
}

const ROW = 'flex w-full min-w-0 flex-col rounded-sm px-2 py-[7px] text-left leading-[18px] text-fg no-underline outline-accent hover:bg-bg-hover focus-visible:outline-2 aria-[current=true]:bg-bg-active';
// The ids' column, as wide as the longest id of the list (`idColumn`), so every title starts where the others do and the
// line under it below the title
const ID = 'w-(--task-id) flex-none text-ui-sm whitespace-nowrap text-fg-faint tabular-nums';
const TAB = 'flex h-7 items-center gap-1.5 rounded-sm px-2 text-ui text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 aria-selected:bg-bg-active aria-selected:text-fg';
const PANEL = 'flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-3 outline-accent focus-visible:outline-2';
const HEADING = 'm-0 flex h-[22px] items-center gap-1.5 px-2 text-ui-sm font-semibold tracking-[0.08em] text-fg-muted uppercase';
const CLOSE = 'inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2';
const CONTROL = 'flex h-6 min-w-0 shrink items-center truncate rounded-sm px-1.5 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 data-[chosen]:text-fg data-[state=open]:bg-bg-active';
const MENU = 'z-50 max-h-[60vh] min-w-40 overflow-y-auto rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-float';
const ITEM = 'flex h-7 cursor-default items-center gap-2 rounded-sm px-2 outline-none select-none data-highlighted:bg-bg-hover';
const QUIET = 'rounded-sm text-ui-sm text-fg-muted underline-offset-2 outline-accent hover:text-fg hover:underline focus-visible:outline-2';

// The column's width in the ids' own digits: an id is a letter, narrower than a digit, and its number. 24 px holds two.
const idColumn = (parts: readonly ListPart[]): CSSProperties => {
  const ids = parts.flatMap((part) => [...[part.board, part.closed].flatMap((read) => (read?.ok ? read.board.tasks : [])), ...part.stubs]).map((entry) => entry.id.length);
  return { '--task-id': `max(24px, ${ids.reduce((longest, length) => Math.max(longest, length), 0) - 0.35}ch)` } as CSSProperties;
};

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
        <span className={ID}>{task.id}</span>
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

// H7 (KS1, KS4; ux-wave): a row's second line on a board of several parts holds, between its Mac and its dates, one box a
// line tall that wraps and clips: a part of it that does not fit on its first line goes to the next, out of view, whole,
// and those before it take the room it leaves. Clipped, not hidden, so the box keeps its least width (`overflow: hidden`
// would make it a scroll container, whose least width is 0)
const LINE = 'flex h-[1lh] flex-wrap items-baseline overflow-clip';

// H7's KS8: a record too large to send, a row of its title, chosen as a task's row is
function StubItem({ stub, rowKey, machine, mac, chosen, onRow, hrefOf }: { stub: BoardStub; rowKey: string; machine: string | null; mac: string | null; chosen: boolean; onRow: TaskListProps['onRow']; hrefOf?: (key: string) => string }) {
  return (
    <li className="min-w-0" data-task-stub={stub.id} data-task-machine={machine ?? undefined}>
      <Chooser rowKey={rowKey} chosen={chosen} onRow={onRow} hrefOf={hrefOf}>
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className={ID}>{stub.id}</span>
          <span className="min-w-0 truncate font-medium">{stub.title}</span>
        </span>
        <span className="flex min-w-0 items-baseline pl-[calc(var(--task-id)+6px)] text-ui-sm whitespace-pre text-fg-muted" data-task-stub-line="">
          <MacName name={mac} />
          <span className="min-w-0 truncate">{mac === null ? W.stubRowAlone : W.stubRow}</span>
        </span>
      </Chooser>
    </li>
  );
}

const joined = (parts: readonly (string | null)[]) => parts.filter((part): part is string => part !== null).join(' · ');

type WaitingWords = { lead: string; mac: string; tail: string };
/** What a row says in its age's place, from one status: what the owner already did (`awaiting`, muted) or a press that
 *  still needs them (`flag`, in the accent). */
type RowStatus = { is: 'awaiting' | 'flag'; words: WaitingWords };

// The row's second line: a row's Mac where the row names one (H7's KS1, ux-wave), the last to give way, then a line box
// (LINE) with who asked and the age, then the dates. In the box the age gives way first, then the session's state word,
// each whole, then who asked; the due date and a Later row's day (B8's K47, a day of another year written with its year)
// never shrink, so they stay whole on the list's edge.
// H7 (KS4; ux-wave), on a board of several parts: a task
// the owner already closed by a press says so in its age's place, muted, and a press of the owner's that still needs
// them ("Not applied", "Not confirmed") in the accent: who asked gives way to those words, then the words' own Mac part
// ("for ‹Mac›"), whole, since the row names its Mac already, then, last, the row's Mac name; the rest of the words is
// never cut. H8: beside those words, and where the Mac cannot be asked (`stale`), no word for whether the session runs.
function OpenSecond({ task, now, mac = null, status = null, stale = false }: { task: BoardTask; now: number; mac?: string | null; status?: RowStatus | null; stale?: boolean }) {
  const due = dueOf(task.due, now);
  const from = subagentOf(task);
  const day = laterDay(task, now); // B8's K47: a deferred task's day, after its due date
  const asked = joined([projectOf(task), askerName(task), from === null ? null : W.from(from)]);
  const state = stale || status !== null ? null : W.states[stateWord(task.target)];
  const dates = (
    <>
      {due !== null && (
        <span className="flex-none pl-2 tabular-nums">
          <span data-task-due="" data-over={due.over ? '' : undefined} className={due.over ? 'text-warning' : ''}>
            {due.text}
          </span>
        </span>
      )}
      {day !== null && (
        <span className="flex-none pl-2 tabular-nums">
          <span data-task-until="">{day.row}</span>
        </span>
      )}
    </>
  );
  if (status !== null) {
    const { words } = status;
    const flag = status.is === 'flag';
    return (
      // the line wraps where the words' lead, their tail and the dates cannot stand on one line beside the least of the
      // row's Mac: the dates go to a line of their own, on its end
      <span className="flex min-w-0 flex-wrap items-baseline pl-[calc(var(--task-id)+6px)] text-ui-sm whitespace-pre text-fg-muted">
        {mac !== null && (
          // not `truncate`, whose nowrap would drop the separator's trailing space: the row's `pre` keeps it. It claims
          // six characters to place the line's parts, then grows to its whole name before anything else does
          <span className="max-w-max min-w-0 shrink grow-[1000] basis-[6ch] overflow-hidden text-ellipsis" data-task-mac="">
            <span className="text-fg">{mac}</span>
            <span aria-hidden="true"> · </span>
          </span>
        )}
        {/* the box takes the room the row's Mac and the dates leave, and no less than the words' lead: who asked claims
            no width of its own and fills what the words leave on the first line; the words' Mac part breaks anywhere,
            so its least width is no floor of the box's */}
        <span className={`${LINE} flex-[1_1_0%]`} data-task-line="">
          <span className="w-0 grow truncate" data-task-who="">
            {asked}
          </span>
          <span data-task-age="" data-task-awaiting={flag ? undefined : ''} data-task-flag={flag ? '' : undefined} className="contents tabular-nums">
            <span className={`flex-none pl-2 ${flag ? 'text-accent' : ''}`} data-task-awaiting-lead="">
              {words.lead}
            </span>
            {words.mac !== '' && (
              <span className="whitespace-pre-wrap [overflow-wrap:anywhere]" data-task-awaiting-mac="" data-task-whole="">
                {words.mac}
              </span>
            )}
          </span>
        </span>
        {words.tail !== '' && (
          <span className="flex-none tabular-nums" data-task-awaiting-tail="">
            {words.tail}
          </span>
        )}
        <span className="ml-auto flex flex-none items-baseline" data-task-dates="">
          {dates}
        </span>
      </span>
    );
  }
  const stands = state !== null && (
    <span className="flex-none" data-task-state="" data-task-whole="">
      {asked === '' ? '' : ' · '}
      {state}
    </span>
  );
  return (
    <span className="flex min-w-0 items-baseline pl-[calc(var(--task-id)+6px)] text-ui-sm whitespace-pre text-fg-muted">
      <MacName name={mac} />
      <span className={`${LINE} min-w-0 flex-[1_1_0%]`} data-task-line="">
        {mac === null ? (
          <span className={`${LINE} min-w-0`} data-task-who="">
            <span className="min-w-0 truncate">{asked}</span>
            {stands}
          </span>
        ) : (
          <>
            <span className="min-w-0 truncate" data-task-who="">
              {asked}
            </span>
            {stands}
          </>
        )}
        <span className="ml-auto flex-none pl-2 tabular-nums" data-task-age="" data-task-whole="">
          {W.createdAge(ageOf(task.createdAt, now))}
        </span>
      </span>
      {dates}
    </span>
  );
}

function ClosedSecond({ task, now, mac = null }: { task: BoardTask; now: number; mac?: string | null }) {
  return (
    <span className="flex min-w-0 items-baseline gap-2 pl-[calc(var(--task-id)+6px)] text-ui-sm text-fg-muted">
      {mac !== null && (
        <span className="flex-none text-fg" data-task-mac="">
          {mac}
        </span>
      )}
      <span className="min-w-0 truncate" data-task-who="" data-task-closer={task.closed?.how === 'done' ? closerOf(task.closed).who : undefined}>
        {joined([task.closed === null ? null : closedHowOf(task.closed), projectOf(task), askerName(task)])}
      </span>
      <span data-task-age="" className="ml-auto flex-none whitespace-nowrap tabular-nums">
        {joined([W.createdAge(ageOf(task.createdAt, now)), task.closed === null ? null : W.closedAge(ageOf(actedAt(task.closed), now))])}
      </span>
    </span>
  );
}

// One control's choices, the chosen one marked
function Choices({ chosen, items, onChoose }: Pick<ViewControl, 'chosen' | 'items' | 'onChoose'>) {
  const valueOf = (choice: string | null) => JSON.stringify(choice);
  return (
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
  );
}

// One of the toolbar's menus: its trigger the control's name, or the value chosen in its place, and its items one choice
// each, the chosen one marked. An item's value is its choice written as JSON, so "All" (null) and every name are apart.
// `unchosen`: the control's words while it chooses nothing, where they are not its name (the machine filter's "All machines")
function ViewMenu(props: ViewControl) {
  const { control, name, chosen, label, unchosen, items } = props;
  const shown = label ?? (chosen === null ? (unchosen ?? name) : (items.find((item) => item.choice === chosen)?.label ?? chosen));
  return (
    <DropdownMenu.Root modal={false}>
      {/* a value cut with "…" reads whole on hover, as its title (K19); a control showing its name needs none */}
      <DropdownMenu.Trigger data-task-view={control} data-chosen={chosen === null ? undefined : ''} aria-label={chosen === null || label !== undefined ? undefined : W.chosen(name, shown)} title={chosen === null && label === undefined ? undefined : shown} className={`${CONTROL} ${label === undefined ? 'max-w-24' : 'max-w-36'}`}>
        <span className="min-w-0 truncate">{shown}</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className={MENU}>
          <Choices {...props} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

// The controls of the shown tab's view, in the toolbar's order, the sort last
interface ViewControl { control: string; name: string; chosen: string | null; label?: string; unchosen?: string; items: { choice: string | null; label: string }[]; onChoose(choice: string | null): void }
interface ViewProps { tab: BoardTab; tasks: readonly BoardTask[]; set: number | undefined; view: BoardView; onView(view: BoardView): void; search: string; onSearch(search: string): void; macs: readonly StoreMachine[] | null; machine: string | null; onMachine(machine: string | null): void }
function controlsOf({ tab: shown, tasks, set, view, onView, macs, machine, onMachine }: ViewProps): { filters: ViewControl[]; sort: ViewControl } {
  const tab = viewOf(shown);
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
  return {
    filters: [
      { control: 'project', name: W.project, chosen: filters.project, items: named(options.projects, filters.project), onChoose: (project) => onView(withFilters(view, tab, { project })) },
      {
        control: 'class',
        name: W.priority,
        chosen: filters.class,
        items: [{ choice: null, label: W.all }, ...BOARD_CLASSES.map((choice) => ({ choice, label: W.classes[choice] }))],
        onChoose: (choice) => onView(withFilters(view, tab, { class: BOARD_CLASSES.find((name) => name === choice) ?? null })),
      },
      { control: 'tag', name: W.tag, chosen: filters.tag, items: named(options.tags, filters.tag), onChoose: (tag) => onView(withFilters(view, tab, { tag })) },
      ...(macs === null ? [] : [{ control: 'machine', name: W.machine, unchosen: W.allMachines, chosen: machine, items: [{ choice: null, label: W.allMachines }, ...macs.map((mac) => ({ choice: mac.ref, label: mac.name }))], onChoose: onMachine }]),
    ],
    sort: { control: 'sort', name: W.sort(''), chosen: sort, label: W.sort(W.sorts[sort]), items: sorts.map((choice) => ({ choice, label: W.sorts[choice] })), onChoose: sorted },
  };
}

// The Fleet page's: the search, and the controls behind one press, which reads as pressed while a filter narrows the list
function QuietToolbar(props: ViewProps) {
  const { search, onSearch } = props;
  const { filters, sort } = controlsOf(props);
  const chosen = filters.some((filter) => filter.chosen !== null);
  return (
    <div data-task-toolbar="" className="ml-auto flex min-w-0 items-center gap-1">
      <input
        type="search"
        aria-label={W.searchName}
        placeholder={W.search}
        value={search}
        onChange={(event) => onSearch(event.target.value)}
        className="h-7 w-52 min-w-20 shrink rounded-sm border border-border bg-bg-raised px-2 text-ui text-fg outline-accent placeholder:text-fg-faint focus-visible:outline-2"
      />
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <NamedGlyph label={W.viewMenu} data-task-views="" data-chosen={chosen ? '' : undefined} className={`${GLYPH_BUTTON} data-[state=open]:bg-bg-active ${chosen ? 'text-accent' : ''}`}>
            <FilterIcon className="size-3.5" />
          </NamedGlyph>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={4} className={MENU}>
            {[...filters, sort].map((each) => (
              <DropdownMenu.Sub key={each.control}>
                <DropdownMenu.SubTrigger onPointerLeave={preserveSubmenuPointer} data-task-view={each.control} data-chosen={each.chosen === null ? undefined : ''} className={`${ITEM} data-[state=open]:bg-bg-hover`}>
                  <span className="flex-1">{each.control === 'sort' ? W.sortBy : each.name}</span>
                  <span className={`max-w-36 truncate pl-4 text-ui-sm ${each.chosen === null || each === sort ? 'text-fg-faint' : 'text-accent'}`}>{each.items.find((item) => item.choice === each.chosen)?.label}</span>
                  <span aria-hidden="true" className="text-fg-faint">
                    ›
                  </span>
                </DropdownMenu.SubTrigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.SubContent sideOffset={4} className={MENU}>
                    <Choices {...each} />
                  </DropdownMenu.SubContent>
                </DropdownMenu.Portal>
              </DropdownMenu.Sub>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

// The toolbar (K19 to K21; the owner's ruling of 2026-12-02): two rows, the search alone at full width, then the shown
// tab's three filters, each offering "All" and what the tab's rows show, and its sort, each value cut with "…" where it
// does not fit. A kept filter naming what no row has stays offered.
// H7's KS2: with more than one part, the machine filter beside the three, "All machines" and then each by its name
function Toolbar(props: ViewProps) {
  const { search, onSearch } = props;
  const { filters, sort } = controlsOf(props);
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
      <div data-task-toolbar-row="views" className="flex min-w-0 flex-wrap items-center">
        {filters.map((filter) => (
          <ViewMenu key={filter.control} {...filter} />
        ))}
        {/* at the row's end, or on a line of its own when the row is full */}
        <span className="ml-auto flex min-w-0 max-w-full">
          <ViewMenu {...sort} />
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

/** The board's first read on its way, where what it answers will stand. */
export function Reading() {
  return (
    <div role="status" aria-label={W.reading} data-task-reading="" className="flex min-h-[168px] flex-1 items-center justify-center">
      <QuietSpinner label={W.reading} />
    </div>
  );
}

/** Why a read of the board or of one task could not be had, as sminos's side answered it. */
export type BoardUnreadableRead = Extract<BoardRead, { ok: false }>;

/** Why the board could not be read, in the list's place or a card's: sminos's answer, or the page's services' trouble. */
export function ReadNote(props: { read: BoardUnreadableRead } | { trouble: 'unavailable' | 'failed' }) {
  if ('trouble' in props) return <InPlace note={props.trouble} first={props.trouble === 'unavailable' ? W.servicesDown : W.noAnswer} />;
  const { read } = props;
  return <InPlace note={read.why} first={W.unreadable[read.why]} second={read.why === 'unreadable' || read.why === 'failed' || read.why === 'not-runnable' ? read.detail : null} />;
}

// A part's lines at the list's head (H7's KS3, KS10, S17): nothing is kept of it, or its copy is behind and its tasks
// switched off; and, beside other parts, that the read of the shown tab's tasks failed, whether or not a read of them
// was had before. A board of one says a failed read in the list's place instead
function partLines(part: ListPart, many: boolean, now: number, tab: BoardTab, filter: string | null, hubDown: boolean): { ref: string; note: string; text: string; exact?: string }[] {
  const { machine, copy } = part;
  if (machine === null || (filter !== null && filter !== machine.ref)) return []; // a Mac filtered out says nothing over another's rows (ux-wave)
  const { ref, name } = machine;
  const lines: { ref: string; note: string; text: string; exact?: string }[] = [];
  if (copy !== null && copy.gone) lines.push({ ref, note: 'gone', text: W.partGone(name) });
  else if (copy !== null) {
    // H8: the hub's one line stands for each copy's age; and an offline Mac's tasks that are not drawn have none to say
    if (!hubDown && copyBehind(copy, now) && (copy.on || copy.reachable === undefined)) lines.push({ ref, note: 'behind', ...behindOf(name, copy, now, 'list') });
    if (!copy.on) lines.push({ ref, note: 'off', text: W.partOff(name) });
    else if (part.board === null && part.trouble === null) lines.push({ ref, note: 'loading', text: W.loadingPart(name) });
  }
  const [read, trouble] = tab === 'closed' ? [part.closed, part.closedTrouble] : [part.board, part.trouble];
  if (many && ((read !== null && !read.ok) || (read === null && trouble !== null))) lines.push({ ref, note: 'unreadable', text: W.partUnreadable(name) });
  return lines;
}

/** H7's KS3: how old a part's copy that is behind is, as its line says it, "‹Mac› · copy from 2h ago", with the time in
 *  full; or, where the surface knows that the Mac cannot be reached (H8), "‹Mac› is offline · its tasks as of 2h ago", or
 *  that the Mac cannot read them itself (`unread`), that they can't be read just now. */
export function behindOf(mac: string, copy: PartCopy, now: number, place: 'list' | 'card'): { text: string; exact?: string } {
  const age = (at: string) => (now - Date.parse(at) < 60_000 ? null : ageOf(at, now));
  if (copy.listed === null) return { text: W.noCopy(mac) };
  if (copy.reachable !== undefined && copy.reachable !== true) {
    const { since } = copy.reachable;
    return since === null ? { text: W.offline(mac) } : { text: (place === 'list' ? W.offlineTasks : W.offlineCopy)(mac, age(since)), exact: fullOf(since) };
  }
  if (copy.unread !== undefined) {
    const since = unreadSince(copy)!; // a list there is, held above
    return { text: W.unreadCopy(mac, age(since)), exact: fullOf(since) };
  }
  const listed = age(copy.listed);
  return { text: listed === null ? W.copyJustNow(mac) : W.copyFrom(mac, listed), exact: fullOf(copy.listed) };
}

export function TaskList(props: TaskListProps) {
  const { parts, machine = null, onMachine = () => {}, tab, onTab, view, onView, search, onSearch, chosen, onRow, hrefOf, second, onCloseNote, now, hubLine = null, rows: Rows } = props;
  const many = parts.length > 1;
  const macs = many ? parts.flatMap((part) => (part.machine === null ? [] : [part.machine])) : null;
  const shown = listView(parts, view, search, machine); // every row and number of the three tabs, once
  const { later } = shown;
  const tabView = tab === 'open' ? shown.open : tab === 'later' ? shown.laterTab : shown.closed;
  // "Show all": the shown tab's filters, the Mac filter and the search cleared, its sort as it was
  const showAll = () => {
    onView(withFilters(view, tab, NO_FILTER));
    onSearch('');
    if (machine !== null) onMachine(null);
  };
  // K25 stands wherever a tab's filters or the search leave it no row, its list empty or not: a kept project or
  // tag whose last task has gone must not read as an empty board with nothing to clear it
  const narrowed = (filters: BoardFilters) => Object.values(filters).some((value) => value !== null) || search.trim() !== '' || machine !== null;

  // H8: with one Mac chosen no row needs its name
  const macOfNote = (key: string) => {
    const { machine: ref } = refOfKey(key);
    return (many ? parts.find((part) => (ref === null ? part.home === true : part.machine?.ref === ref))?.machine?.name : null) ?? null;
  };
  const macOf = (row: { part: number }) => (many && machine === null ? (parts[row.part]!.machine?.name ?? null) : null);
  const rowOf = (row: TaskRow, second: ReactNode) => {
    const part = parts[row.part]!;
    const read = row.task.state === 'open' ? part.board : part.closed;
    return (
      <Row key={row.key} task={row.task} rowKey={row.key} machine={part.machine?.ref ?? null} waiting={row.awaiting !== null} set={read?.ok ? read.board.set : undefined} now={now} chosen={chosen === row.key} onRow={onRow} hrefOf={hrefOf}>
        {second}
      </Row>
    );
  };
  const stubRowOf = (row: StubRow) => <StubItem key={row.key} stub={row.stub} rowKey={row.key} machine={parts[row.part]!.machine?.ref ?? null} mac={macOf(row)} chosen={chosen === row.key} onRow={onRow} hrefOf={hrefOf} />;
  // KS4 and ux-wave: what the row says in its age's place, from one status, so its words and its look agree: a press
  // whose arrival is not known (the card offers Send again) over what the owner already did, and that over a press not
  // applied or not read; the counts go by what the owner already did alone
  const statusOf = (row: TaskRow): RowStatus | null => {
    const part = parts[row.part]!;
    const name = part.machine?.name;
    const flag = part.flags?.get(row.task.id);
    const flagged = (lead: string): RowStatus => ({ is: 'flag', words: { lead, mac: '', tail: '' } });
    if (flag === 'not-confirmed') return flagged(W.notConfirmedRow);
    if (row.awaiting !== null && name !== undefined) return { is: 'awaiting', words: row.awaiting === 'waiting' ? { ...W.waitingRow(name), ...(macOf(row) !== null && { mac: '' }) } : row.awaiting === 'handed' ? W.handedRow(name) : W.appliedRow(name) };
    if (flag === undefined) return null;
    return flagged(flag === 'not-applied' ? W.notAppliedRow : W.answerUnreadRow);
  };

  // H8: whether a row's Mac can be asked how its session stands; where not, the row says nothing of it
  const staleOf = (row: TaskRow) => {
    const { copy } = parts[row.part]!;
    return copy !== null && (hubLine !== null || copyBehind(copy, now));
  };

  // The rows as a surface that draws them itself is handed them
  const taskOf = (row: TaskRow): DrawnRow => {
    const part = parts[row.part]!;
    const status = statusOf(row);
    return { key: row.key, id: row.task.id, title: row.task.title, task: row.task, blocking: row.task.class === 'blocking', machine: part.machine?.ref ?? null, mac: part.home === true ? null : macOf(row), waiting: row.awaiting !== null, status: status === null ? null : { is: status.is, words: status.words.lead + status.words.mac + status.words.tail } };
  };
  const stubOf = ({ key, stub, part }: StubRow): DrawnRow => ({ key, id: stub.id, title: stub.title, task: null, blocking: stub.blocking, machine: parts[part]!.machine?.ref ?? null, mac: parts[part]!.home === true ? null : macOf({ part }), waiting: false, status: null });
  const inOrder = (view: typeof tabView): DrawnRow[] => [...view.headings.flatMap((heading) => [...heading.rows.map(taskOf), ...heading.stubs.map(stubOf)]), ...view.rows.map(taskOf), ...view.loose.map(stubOf)];
  const ownRows = Rows === undefined ? null : (drawn: typeof tabView) => <Rows tab={tab} rows={inOrder(drawn)} now={now} onRow={onRow} narrowed={JSON.stringify([view[viewOf(tab)].filters, search, machine])} />;

  const headingsOf = (headings: readonly Heading[]) =>
    headings.map((heading) => (
      <section key={heading.class} className="flex min-w-0 flex-col" data-task-group={heading.class}>
        <h3 className={HEADING}>
          {heading.class === 'blocking' && (
            <span aria-hidden="true" className="font-normal tracking-normal text-warning">
              {TASK_MARK}
            </span>
          )}
          {W.classes[heading.class]}
          <span className="font-normal tracking-normal tabular-nums">{heading.count}</span>
        </h3>
        <ul aria-label={W.classes[heading.class]} className="m-0 flex list-none flex-col gap-px p-0">
          {heading.rows.map((row) => rowOf(row, <OpenSecond task={row.task} now={now} mac={macOf(row)} status={statusOf(row)} stale={staleOf(row)} />))}
          {heading.stubs.map(stubRowOf)}
        </ul>
      </section>
    ));

  // Where no part's read of the tab was had and no stub stands there: the read of one that answered, else the first, in
  // the list's place; while none has answered, the quiet wait
  const notRead = (read: (part: ListPart) => BoardRead | null, trouble: (part: ListPart) => ListPart['trouble']) => {
    const first = parts.find((part) => read(part) !== null) ?? parts[0];
    const got = first === undefined ? null : read(first);
    if (got === null) return first === undefined ? null : trouble(first) === null ? <Reading /> : <ReadNote trouble={trouble(first)!} />;
    return got.ok ? null : <ReadNote read={got} />;
  };

  const openList = () => {
    const { open } = shown;
    if (!open.read && open.total === 0) return notRead((part) => part.board, (part) => part.trouble);
    if (open.shown === 0) return narrowed(view.open.filters) ? <InPlace note="no-match" first={W.noMatch} onShowAll={showAll} /> : <InPlace note="empty" first={W.empty(parts.some((part) => part.machine !== null))} second={W.emptyNote} />;
    if (ownRows !== null) return ownRows(open);
    return (
      <>
        {headingsOf(open.headings)}
        {open.loose.length > 0 && (
          // KS8 (ux-wave): the stubs that are no blocking task's, under a heading of their own after the class headings
          <section className="flex min-w-0 flex-col" data-task-group="stubs">
            <h3 className={HEADING}>
              {W.stubsHeading}
              <span className="font-normal tracking-normal tabular-nums">{open.loose.length}</span>
            </h3>
            <ul data-task-stubs="" aria-label={W.stubsHeading} className="m-0 flex list-none flex-col gap-px p-0">
              {open.loose.map(stubRowOf)}
            </ul>
          </section>
        )}
      </>
    );
  };

  // Later (B8's K43, L18): the deferred open tasks, as Open draws its own
  const laterList = () => {
    const tabbed = shown.laterTab;
    if (!tabbed.read) return notRead((part) => part.board, (part) => part.trouble);
    if (tabbed.shown === 0) return narrowed(view.open.filters) ? <InPlace note="no-match" first={W.noMatch} onShowAll={showAll} /> : <InPlace note="none-deferred" first={W.nothingDeferred} />;
    return ownRows === null ? headingsOf(tabbed.headings) : ownRows(tabbed);
  };

  const closedTroubles = parts.flatMap((part) => (part.closedTrouble !== null && part.closed !== null ? [part.closedTrouble] : []));
  const closedList = () => {
    const { closed } = shown;
    if (!closed.read && closed.total === 0) return notRead((part) => part.closed, (part) => part.closedTrouble);
    return (
      <>
        {closedTroubles.length > 0 && (
          <p role="status" data-task-trouble={closedTroubles[0]} className="m-0 mx-1 mb-2 rounded-sm border border-border-strong px-2.5 py-1.5 text-ui-sm text-fg-muted">
            {closedTroubles[0] === 'unavailable' ? W.servicesDown : W.noAnswer}
          </p>
        )}
        {closed.shown === 0 ? (
          narrowed(view.closed.filters) ? (
            <InPlace note="no-match" first={W.noMatch} onShowAll={showAll} />
          ) : (
            <InPlace note="no-closed" first={W.noClosed} />
          )
        ) : ownRows !== null ? (
          ownRows(closed)
        ) : (
          <ul aria-label={W.closed} className="m-0 flex list-none flex-col gap-px p-0">
            {closed.rows.map((row) => rowOf(row, <ClosedSecond task={row.task} now={now} mac={macOf(row)} />))}
            {closed.loose.map(stubRowOf)}
          </ul>
        )}
        <p className="m-0 px-2 pt-3 text-ui-sm text-fg-muted">{W.keptList}</p>
      </>
    );
  };

  const troubled = parts.filter((part) => part.trouble !== null && part.board !== null);
  const heads = parts.flatMap((part) => partLines(part, many, now, tab, machine, hubLine !== null));
  // KS9: what a part could not draw, one line each at the list's foot
  const feet = parts.flatMap((part) => {
    if (part.machine === null) return [];
    const name = part.machine.name;
    return part.unread > 0 ? [{ ref: part.machine.ref, note: 'unread', text: W.unreadOn(part.unread, name) }] : [];
  });

  // a tab with a read, or with rows or stubs known without one (a part's stubs, its Closed unread)
  const controlled = tabView.read || tabView.total > 0;
  const controls: ViewProps = { tab, tasks: tabView.options, set: tabView.set, view, onView, search, onSearch, macs, machine, onMachine };
  const panel = ownRows === null ? PANEL : `${PANEL} px-4! pt-1`;

  return (
    <Tabs.Root value={tab} onValueChange={(next) => onTab(next as BoardTab)} className="flex min-h-0 min-w-0 flex-1 flex-col text-ui text-fg" style={idColumn(parts)} data-task-list="">
      <div className={ownRows === null ? 'flex h-10 flex-none items-center gap-0.5 px-2' : 'flex flex-none flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-2.5 pb-1.5'}>
        {/* `onClick`: Radix tells no change for a press of the tab already shown, and that press is the person's choice too:
            it holds where the chosen card, read after it, would have shown its own tab (MAWS ticket 1069) */}
        <Tabs.List aria-label={W.tabs} className="flex items-center gap-0.5">
          <Tabs.Trigger value="open" className={TAB} onClick={() => onTab('open')}>
            {W.open}
            {/* the Fleet page's bar has this count over its own rows */}
            {ownRows === null && (shown.open.read || shown.open.total > 0) && <span className="text-fg-muted tabular-nums">{shown.open.count}</span>}
          </Tabs.Trigger>
          {later && (
            <Tabs.Trigger value="later" className={TAB} onClick={() => onTab('later')}>
              {W.later}
              <span className="text-fg-muted tabular-nums">{shown.laterTab.count}</span>
            </Tabs.Trigger>
          )}
          <Tabs.Trigger value="closed" className={TAB} onClick={() => onTab('closed')}>
            {W.closed}
          </Tabs.Trigger>
        </Tabs.List>
        {ownRows !== null && controlled && <QuietToolbar {...controls} />}
      </div>
      {controlled && (
        <>
          {ownRows === null && <Toolbar {...controls} />}
          {tabView.shown < tabView.total && <Hidden shown={tabView.shown} total={tabView.total} blocking={tabView.blockingHidden} onShowAll={tabView.shown > 0 ? showAll : null} />}
        </>
      )}
      {(second.length > 0 || troubled.length > 0 || heads.length > 0 || hubLine !== null) && (
        <div className={`flex flex-none flex-col gap-1.5 px-4 pt-0.5 pb-2 ${ownRows === null ? '' : 'max-w-[640px]'}`}>
          {hubLine !== null && (
            <p role="status" data-task-hub="" className="m-0 text-ui-sm text-fg-muted">
              {hubLine}
            </p>
          )}
          {heads.map((line) => (
            line.exact === undefined ? (
              <p key={`${line.ref}-${line.note}`} role="status" data-task-part={line.note} data-task-machine={line.ref} className="m-0 text-ui-sm text-fg-muted">
                {line.text}
              </p>
            ) : (
              <CopyAge key={`${line.ref}-${line.note}`} text={line.text} exact={line.exact} mark="task-behind" role="status" data-task-part={line.note} data-task-machine={line.ref} />
            )
          ))}
          {troubled.map((part, index) => (
            <p key={part.machine?.ref ?? index} role="status" data-task-trouble={part.trouble!} className="m-0 rounded-sm border border-border-strong px-2.5 py-1.5 text-ui-sm text-fg-muted">
              {part.trouble === 'unavailable' ? W.servicesDown : W.noAnswer}
            </p>
          ))}
          {second.map((note) => (
            <div key={note.task} role="status" data-task-second={note.task} className="flex items-center gap-2 rounded-sm border border-border-strong bg-bg-raised py-1.5 pr-1.5 pl-2.5 text-fg">
              <span className="min-w-0 flex-1">{W.second[note.state](refOfKey(note.task).task, macOfNote(note.task))}</span>
              <NamedGlyph label={W.closeNote} onClick={() => onCloseNote(note.task)} className={CLOSE}>
                <CloseIcon />
              </NamedGlyph>
            </div>
          ))}
        </div>
      )}
      <Tabs.Content value="open" className={panel}>
        {openList()}
      </Tabs.Content>
      {later && (
        <Tabs.Content value="later" className={panel}>
          {laterList()}
        </Tabs.Content>
      )}
      <Tabs.Content value="closed" className={panel}>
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
