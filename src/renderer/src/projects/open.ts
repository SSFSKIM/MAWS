// The Projects page's two places: the grid, and one project's list of sessions, which the page or a tab of it goes to
// (`usePagePlace().go`).
import type { AppSessionId } from '@shared/graph/ids';
import { fleetBack, useFleetLeft } from '../fleet-page/left';
import { openListed } from '../sessions/remote-openers';
import { useLayout } from '../stores/layout';
import type { GroupKey } from '../triage/places';

export const GRID = { kind: 'projects' } as const;
export const listOf = (project: GroupKey) => ({ kind: 'projects', project }) as const;

/** Back, from a page's title or by Esc: from a project's list to the grid, inside the Fleet page as it says (`fleetBack`), from any other page to what it covers. */
export function leavePage(): void {
  const { destination, openDestination, closeDestination } = useLayout.getState();
  if (destination?.kind === 'projects' && destination.project !== undefined) openDestination(GRID);
  else if (destination?.kind === 'taskBoard' && destination.task === null && fleetBack(useFleetLeft)) return;
  else closeDestination();
}

/** Opens the session itself, which is what reads it. */
export function openSessionTab(id: AppSessionId, here = false): void {
  if (!openListed(id, { here })) useLayout.getState().openSession(id, { here });
}
