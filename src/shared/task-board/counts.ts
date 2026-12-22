// What the board counts (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7): the open tasks, and the
// blocking ones among them, for a list's head, a tab's title and B3's marks. A closed task counts in neither, and from
// the Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §42, L17, K51) neither does a deferred
// one: the owner chose when to come back to it, so it waits on nobody until its day. From the hosted store's H7 (S6:
// docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md) neither does a task the owner already closed by a press
// that has not reached the copy (`awaited`, ./presses.ts), handed as the second argument; a call with one counts as before.
import { isDeferred, type BoardTask } from './model';

/** The task mark's one character (K3): a white square, U+25A1. */
export const TASK_MARK = '□';

type Counts = { open: number; blocking: number };

export function boardCounts(tasks: readonly Pick<BoardTask, 'state' | 'class' | 'deferred'>[]): Counts;
export function boardCounts(tasks: readonly Pick<BoardTask, 'id' | 'state' | 'class' | 'deferred'>[], awaited: ReadonlySet<string>): Counts;
export function boardCounts(tasks: readonly (Pick<BoardTask, 'state' | 'class' | 'deferred'> & { id?: string })[], awaited?: ReadonlySet<string>): Counts {
  const open = tasks.filter((task) => task.state === 'open' && !isDeferred(task) && !(task.id !== undefined && awaited?.has(task.id) === true));
  return { open: open.length, blocking: open.filter((task) => task.class === 'blocking').length };
}
