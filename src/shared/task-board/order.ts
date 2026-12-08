// The board's order (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7; B1's §3): blocking first, then
// needed by due date with the undated last, then optional; ties by the id's number. It is the command's own
// `board_order` (`sminos task list` without `--json`), which the readers' JSON does not apply: `list --json` gives the
// tasks by their ids' numbers.
import type { BoardTask } from './model';

type Ordered = Pick<BoardTask, 'id' | 'class' | 'due'>;
type Closed = Pick<BoardTask, 'closed'>;

const RANK: Record<BoardTask['class'], number> = { blocking: 0, needed: 1, optional: 2 };
const UNDATED = '9999-99-99'; // the command's own stand-in for no date, after every date

/**
 * Two ids by their numbers, as the command compares them: ids have no cap and no leading zero, so a longer number is the
 * larger one and numbers of one length compare as their digits do.
 */
export function byNumber(a: string, b: string): number {
  const x = a.slice(1);
  const y = b.slice(1);
  return x.length !== y.length ? x.length - y.length : x < y ? -1 : x > y ? 1 : 0;
}

const dueOf = (task: Ordered): string => (task.class === 'needed' ? (task.due ?? UNDATED) : '');

/** Two tasks in the board's order. */
export const boardCompare = (a: Ordered, b: Ordered): number => RANK[a.class] - RANK[b.class] || (dueOf(a) < dueOf(b) ? -1 : dueOf(a) > dueOf(b) ? 1 : 0) || byNumber(a.id, b.id);

/** The tasks in the board's order, as a new array. */
export function boardOrder<T extends Ordered>(tasks: readonly T[]): T[] {
  return [...tasks].sort(boardCompare);
}

/** Two closed tasks, the more recently closed first (B2's K6): by the closing's `seq`; a tie keeps the reader's order. */
export const closedCompare = (a: Closed, b: Closed): number => (b.closed?.seq ?? 0) - (a.closed?.seq ?? 0);

/** The closed tasks, most recently closed first (B2's K6): by the closing's `seq`, the reader's order kept for a tie. */
export const closedOrder = <T extends Closed>(tasks: readonly T[]): T[] => [...tasks].sort(closedCompare);
