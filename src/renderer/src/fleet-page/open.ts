// The ways into the Fleet page: at a part, a block, a session's status, a message, a question. A task's address is the
// board's (../main/task-board.ts), which opens the Tasks part at its card.
import type { AppSessionId } from '@shared/graph/ids';
import { useLayout } from '../stores/layout';
import type { GroupKey } from '../triage/places';
import { useFleetLeft, type FleetLeft } from './left';

const PAGE = { kind: 'taskBoard', task: null } as const;

/** Opens the page beside the sidebar; nothing named, as it was left. */
export function openFleet(at: Partial<FleetLeft> = {}): void {
  useFleetLeft.setState(at);
  useLayout.getState().openDestination(PAGE);
}
export const openBlock = (block: GroupKey): void => openFleet({ part: 'fleet', block, status: null, find: '' });
export const openStatus = (status: AppSessionId): void => openFleet({ part: 'fleet', block: null, status, find: '' });
