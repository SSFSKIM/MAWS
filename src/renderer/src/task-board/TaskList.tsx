// The board's list (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md, "The look", K2 to K6, K15 to K17):
// its head (the Open tab with the count of open tasks, the Closed tab, and a chosen tag as a chip that removes the
// filter), the notes of an act that came second, then the open tasks under their class in the board's order, or the
// closed ones newest first. A row is two lines: the id, the title and "Updated"; then the project's name, the asker,
// the subagent that asked, the asker's state in one word, and the due date at the line's end. A row is an anchor where
// the surface has addresses; a plain click chooses it through `onRow`, any other click is the browser's.
import { Tabs } from 'radix-ui';
import type { MouseEvent, ReactNode } from 'react';
import { boardCounts, TASK_MARK } from '@shared/task-board/counts';
import type { BoardRead, BoardTask } from '@shared/task-board/model';
import { boardOrder } from '@shared/task-board/order';
import { NamedGlyph } from '../ui/glyph';
import { BOARD_WORDS as W } from './copy';
import type { BoardMemory } from './memory';
import { askerName, closedOrder, dayOf, dueOf, projectOf, stateWord, subagentOf } from './words';

export type BoardTab = 'open' | 'closed';

export interface TaskListProps {
  board: BoardRead | null; // the open tasks as last read, or why they could not be; null before the first read
  trouble?: 'unavailable' | 'failed' | null; // the last read was not had (the surface's services, or no answer); the board as it was stays
  closed: BoardRead | null; // the closed tasks, once their tab has shown
  closedTrouble?: 'unavailable' | 'failed' | null; // the last read of the closed tasks was not had; the closed tasks as they were stay
  tab: BoardTab;
  onTab(tab: BoardTab): void;
  tag: string | null; // the tag the list is filtered to
  onTag(tag: string | null): void;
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

// A plain click is the surface's to follow; a modified or middle click is the browser's, as on any link
const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export function CloseIcon() {
  return (
    <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true">
      <path d="m3 3 6 6M9 3 3 9" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function Row({ task, chosen, onRow, hrefOf, children }: { task: BoardTask; chosen: boolean; onRow: TaskListProps['onRow']; hrefOf?: (task: string) => string; children: ReactNode }) {
  const inner = (
    <>
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="w-6 flex-none text-ui-sm text-fg-faint tabular-nums">{task.id}</span>
        <span className={`min-w-0 truncate ${task.state === 'open' ? 'font-medium' : 'text-fg-muted'}`}>{task.title}</span>
        {task.updated && <span className="transcript-badge ml-auto flex-none">{W.updated}</span>}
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

function OpenSecond({ task, now }: { task: BoardTask; now: number }) {
  const due = dueOf(task.due, now);
  const from = subagentOf(task);
  return (
    <span className="flex min-w-0 items-baseline gap-2 pl-[30px] text-ui-sm text-fg-muted">
      <span className="min-w-0 truncate" data-task-who="">
        {joined([projectOf(task), askerName(task), from === null ? null : W.from(from), W.states[stateWord(task.target)]])}
      </span>
      {due !== null && (
        <span data-task-due="" data-over={due.over ? '' : undefined} className={`ml-auto flex-none whitespace-nowrap tabular-nums ${due.over ? 'text-warning' : ''}`}>
          {due.text}
        </span>
      )}
    </span>
  );
}

function ClosedSecond({ task, now }: { task: BoardTask; now: number }) {
  return (
    <span className="flex min-w-0 items-baseline gap-2 pl-[30px] text-ui-sm text-fg-muted">
      <span className="min-w-0 truncate" data-task-who="">
        {joined([task.closed === null ? null : W.closedHow[task.closed.how], projectOf(task), askerName(task)])}
      </span>
      {task.closed !== null && <span className="ml-auto flex-none whitespace-nowrap tabular-nums">{dayOf(task.closed.at, now)}</span>}
    </span>
  );
}

// Two lines in the list's place: what stands there, and a quieter line under it
function InPlace({ first, second, note }: { first: string; second?: string | null; note: string }) {
  return (
    <div data-task-list-note={note} className="flex min-h-[168px] flex-1 flex-col items-center justify-center gap-1 p-6 text-center text-fg-muted">
      <p className="m-0">{first}</p>
      {second && <p className="m-0 text-ui-sm">{second}</p>}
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
  const { board, trouble = null, closed, closedTrouble = null, tab, onTab, tag, onTag, chosen, onRow, hrefOf, second, onCloseNote, now } = props;
  const open = board?.ok ? board.board.tasks.filter((task) => task.state === 'open') : [];
  const shown = (tasks: BoardTask[]) => (tag === null ? tasks : tasks.filter((task) => task.tags.includes(tag)));

  const openList = () => {
    if (board === null) return trouble === null ? null : <ReadNote trouble={trouble} />;
    if (!board.ok) return <ReadNote read={board} />;
    if (open.length === 0) return <InPlace note="empty" first={W.empty} second={W.emptyNote} />;
    const ordered = boardOrder(shown(open));
    if (ordered.length === 0) return <InPlace note="no-tag" first={W.noTag(tag ?? '')} />;
    const groups = (['blocking', 'needed', 'optional'] as const).map((name) => ({ name, rows: ordered.filter((task) => task.class === name) })).filter((group) => group.rows.length > 0);
    return groups.map((group) => (
      <section key={group.name} className="flex min-w-0 flex-col" data-task-group={group.name}>
        <h3 className={HEADING}>
          {group.name === 'blocking' && (
            <span aria-hidden="true" className="font-normal tracking-normal text-warning">
              {TASK_MARK}
            </span>
          )}
          {W.classes[group.name]}
          <span className="font-normal tracking-normal tabular-nums">{group.rows.length}</span>
        </h3>
        <ul aria-label={W.classes[group.name]} className="m-0 flex list-none flex-col gap-px p-0">
          {group.rows.map((task) => (
            <Row key={task.id} task={task} chosen={chosen === task.id} onRow={onRow} hrefOf={hrefOf}>
              <OpenSecond task={task} now={now} />
            </Row>
          ))}
        </ul>
      </section>
    ));
  };

  const closedList = () => {
    if (closed === null) return closedTrouble === null ? null : <ReadNote trouble={closedTrouble} />;
    if (!closed.ok) return <ReadNote read={closed} />;
    const every = closed.board.tasks.filter((task) => task.state !== 'open');
    const rows = closedOrder(shown(every));
    return (
      <>
        {closedTrouble !== null && (
          <p role="status" data-task-trouble={closedTrouble} className="m-0 mx-1 mb-2 rounded-sm border border-border-strong px-2.5 py-1.5 text-ui-sm text-fg-muted">
            {closedTrouble === 'unavailable' ? W.servicesDown : W.noAnswer}
          </p>
        )}
        {rows.length === 0 ? (
          every.length > 0 && tag !== null ? <InPlace note="no-tag" first={W.noClosedTag(tag)} /> : <InPlace note="no-closed" first={W.noClosed} />
        ) : (
          <ul aria-label={W.closed} className="m-0 flex list-none flex-col gap-px p-0">
            {rows.map((task) => (
              <Row key={task.id} task={task} chosen={chosen === task.id} onRow={onRow} hrefOf={hrefOf}>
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
          <Tabs.Trigger value="closed" className={TAB}>
            {W.closed}
          </Tabs.Trigger>
        </Tabs.List>
        {tag !== null && (
          <span data-task-filter={tag} className="ml-auto flex h-6 items-center gap-1.5 rounded-sm border border-border pr-1 pl-2 text-ui-sm text-fg-muted">
            {tag}
            <NamedGlyph label={W.removeTag(tag)} onClick={() => onTag(null)} className={CLOSE}>
              <CloseIcon />
            </NamedGlyph>
          </span>
        )}
      </div>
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
      <Tabs.Content value="closed" className={PANEL}>
        {closedList()}
      </Tabs.Content>
    </Tabs.Root>
  );
}
