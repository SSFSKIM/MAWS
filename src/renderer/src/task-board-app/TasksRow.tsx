// The sidebar's Tasks row (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md, "The look", N1 and N2; Q2):
// among the destinations under New chat, in that row's shape with a checked circle, current while the board's
// page is open. Its count is the board's state's: the open blocking tasks with the task mark in the warning tone; with
// none blocking, the open tasks, muted and with no mark; with none open, or the board unreadable, nothing. While the
// board is off, or its state is not known yet, the row is not drawn.
//
// The hosted store's H8 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 3): it counts every Mac's
// tasks, the other Macs' from their copies (./other-macs.ts), whether they are online or not, and is drawn wherever any
// Mac's are on.
import { TasksIcon } from '../ui/workspace-icons';
import { AttentionSymbol } from '../ui/AttentionSymbol';
import { TASK_MARK } from '@shared/task-board/counts';
import { openTaskBoard } from '../main/task-board';
import { PageRowMenu, pageRowPress } from '../pages/ways';
import { useLayout } from '../stores/layout';
import { useTaskBoard } from '../stores/task-board';
import { TASKS } from './copy';
import { useOtherMacs } from './other-macs';

type Counts = { open: number; blocking: number };

/** Every Mac's counts as one; one not known adds nothing. */
const summed = (own: Counts | null, others: Counts | null): Counts | null => (own === null || others === null ? (own ?? others) : { open: own.open + others.open, blocking: own.blocking + others.blocking });

/** N2: what the row's count draws, from the board's counts: the blocking tasks in the warning tone, else the open ones muted, else none. */
export function rowCount(counts: { open: number; blocking: number } | null): { n: number; tone: 'warning' | 'muted' } | null {
  if (counts === null) return null;
  if (counts.blocking > 0) return { n: counts.blocking, tone: 'warning' };
  return counts.open > 0 ? { n: counts.open, tone: 'muted' } : null;
}

export function TasksRow() {
  const state = useTaskBoard((s) => s.state);
  const current = useLayout((s) => s.destination?.kind === 'taskBoard');
  const others = useOtherMacs((s) => s.counts); // null: no other Mac's tasks are on
  const on = state !== null && state.on;
  if (!on && others === null) return null;
  const count = rowCount(summed(on ? state.counts : null, others));
  return (
    <PageRowMenu kind="taskBoard">
    <button
      type="button"
      data-tasks-row=""
      aria-current={current ? 'page' : undefined}
      {...pageRowPress('taskBoard', openTaskBoard)}
      className={`flex h-(--row-h) w-full cursor-default items-center gap-2 rounded-sm pr-1 pl-2 text-ui text-fg outline-accent select-none hover:bg-bg-hover focus-visible:outline-2 ${current ? 'bg-bg-active' : ''}`}
    >
      <TasksIcon />
      <span className="min-w-0 flex-1 truncate text-left">{TASKS.row}</span>
      {count !== null && (
        <span data-tasks-count={count.tone} className={`shrink-0 pr-1.5 text-ui-sm tabular-nums ${count.tone === 'warning' ? 'text-warning' : 'text-fg-muted'}`}>
          {count.tone === 'warning' && <span aria-hidden="true" className="mr-1"><AttentionSymbol char={TASK_MARK} /></span>}
          {count.n}
          <span className="sr-only"> {count.tone === 'warning' ? TASKS.blocking(count.n) : TASKS.open(count.n)}</span>
        </span>
      )}
    </button>
    </PageRowMenu>
  );
}
