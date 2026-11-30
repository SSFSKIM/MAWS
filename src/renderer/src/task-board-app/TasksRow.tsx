// The sidebar's Tasks row (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md, "The look", N1 and N2; Q2):
// among the destinations under New chat, in that row's shape with a ticked box of its own, current while the board's
// page is open. Its count is the board's state's: the open blocking tasks with the task mark in the warning tone; with
// none blocking, the open tasks, muted and with no mark; with none open, or the board unreadable, nothing. While the
// board is off, or its state is not known yet, the row is not drawn.
import { TASK_MARK } from '@shared/task-board/counts';
import { openTaskBoard } from '../main/task-board';
import { useLayout } from '../stores/layout';
import { useTaskBoard } from '../stores/task-board';
import { TASKS } from './copy';

/** N2: what the row's count draws, from the board's counts: the blocking tasks in the warning tone, else the open ones muted, else none. */
export function rowCount(counts: { open: number; blocking: number } | null): { n: number; tone: 'warning' | 'muted' } | null {
  if (counts === null) return null;
  if (counts.blocking > 0) return { n: counts.blocking, tone: 'warning' };
  return counts.open > 0 ? { n: counts.open, tone: 'muted' } : null;
}

export function TasksRow() {
  const state = useTaskBoard((s) => s.state);
  const current = useLayout((s) => s.destination?.kind === 'taskBoard');
  if (state === null || !state.on) return null;
  const count = rowCount(state.counts);
  return (
    <button
      type="button"
      data-tasks-row=""
      aria-current={current ? 'page' : undefined}
      onClick={() => openTaskBoard()}
      className={`flex h-(--row-h) w-full cursor-default items-center gap-[7px] rounded-sm pr-1 pl-[9px] text-ui text-fg outline-accent select-none hover:bg-bg-hover focus-visible:outline-2 ${current ? 'bg-bg-active' : ''}`}
    >
      <TasksIcon />
      <span className="min-w-0 flex-1 truncate text-left">{TASKS.row}</span>
      {count !== null && (
        <span data-tasks-count={count.tone} className={`shrink-0 pr-1.5 text-ui-sm tabular-nums ${count.tone === 'warning' ? 'text-warning' : 'text-fg-muted'}`}>
          {count.tone === 'warning' && <span aria-hidden="true">{TASK_MARK}</span>}
          {count.n}
          <span className="sr-only"> {count.tone === 'warning' ? TASKS.blocking(count.n) : TASKS.open(count.n)}</span>
        </span>
      )}
    </button>
  );
}

// A box with a tick, the board's glyph (tokens only: it draws in the current colour)
const TasksIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden className="size-[13px] shrink-0 fill-none stroke-current [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.5]">
    <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
    <path d="M5.5 8.2l1.8 1.8 3.4-3.6" />
  </svg>
);
