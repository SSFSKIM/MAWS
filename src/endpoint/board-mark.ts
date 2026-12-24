// A blocking task's mark on the endpoint (MAWS #994). The Task Board's B3 puts an attention item `board:<task>` on the
// session that asked, the task's title its summary (src/shared/attention/board-item.ts). A machine's board is its owners'
// alone (the Task Board composite writer's ruling of 2026-12-03; the hosted-store design's owners rule, MAWS #1001), so
// that item goes only to one of them:
// `attention.list` (calls.ts) and the `attention` feed (attention-feed.ts) both cut a caller's items through `marksFor`
// before anything else is judged of them, so a member who does not own the machine is sent no `board:` id, neither among
// the items nor among the silent ids (which are picked from the items sent), and nothing of a change that moved only a
// mark. Ownership is `SessionRanks.ownsMachine`: the machine's owners as the head gives them (grants.ts'
// `machineOwnerMembers`), the same list an `owners-only` row is refused by (authorize.ts).
//
// Whether that owner views the marked session is asked of its record in either lane (`viewsMarked`): the index places every
// session it holds as one MAWS runs (targets.ts' `recordedPlacement`), and a terminal session's record is lane A's, so by
// the placement alone its marks reached nobody. Only a device that places items by their session (`rl2.sheet` listed) is
// sent a terminal session's: the app session the machine groups it under is in no listing, so to any other it stands on
// no row. An app of before 2026-12-23 lists it and places questions alone so: until it is updated, its Dock counts such a
// mark that no row shows (docs/tech-debt-tracker.md).
import { isBoardItem } from '@shared/attention/board-item';
import type { SessionRanks } from './authorize';
import type { Placement } from './targets';

/** Whether an attention item is a blocking task's mark. */
export const isMark = (item: unknown): boolean => typeof item === 'object' && item !== null && typeof (item as { id?: unknown }).id === 'string' && isBoardItem((item as { id: string }).id);

/** An attention list as a caller may be sent it: whole for one of the machine's owners, without its marks for anyone else. */
export function marksFor<T>(items: readonly T[], ownsMachine: boolean): readonly T[] {
  return ownsMachine || !items.some(isMark) ? items : items.filter((item) => !isMark(item));
}

/** Whether the member views the session `placement` names; `either`: by its record in lane A as well, a terminal session's. */
export const viewsMarked = (ranks: Pick<SessionRanks, 'holds'>, placement: Placement, either: boolean): boolean =>
  ranks.holds(placement, 'view') || (either && placement !== null && ranks.holds({ target: { lane: 'A', session: placement.target.session } }, 'view'));
