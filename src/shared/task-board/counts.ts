// What the board counts (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7): the open tasks, and the
// blocking ones among them, for a list's head, a tab's title and B3's marks. A closed task counts in neither, and from
// the Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §42, L17, K51) neither does a deferred
// one: the owner chose when to come back to it, so it waits on nobody until its day.
import { isDeferred, type BoardTask } from './model';

/** The task mark's one character (K3): a white square, U+25A1. */
export const TASK_MARK = '□';

export function boardCounts(tasks: readonly Pick<BoardTask, 'state' | 'class' | 'deferred'>[]): { open: number; blocking: number } {
  const open = tasks.filter((task) => task.state === 'open' && !isDeferred(task));
  return { open: open.length, blocking: open.filter((task) => task.class === 'blocking').length };
}
