// The Projects page's two places: the grid, and one project's list of sessions.
import type { AppSessionId } from '@shared/graph/ids';
import { openListed } from '../sessions/remote-openers';
import { useLayout } from '../stores/layout';
import type { GroupKey } from '../triage/places';

export const openProjectList = (key: GroupKey): void => useLayout.getState().openDestination({ kind: 'projects', project: key });
export const openProjectGrid = (): void => useLayout.getState().openDestination({ kind: 'projects' });

/** Back, from a page's title or by Esc: from a project's list to the grid, from any other page to what it covers. */
export function leavePage(): void {
  const { destination, closeDestination } = useLayout.getState();
  if (destination?.kind === 'projects' && destination.project !== undefined) openProjectGrid();
  else closeDestination();
}

/** Opens the session itself, which is what reads it. */
export function openSessionTab(id: AppSessionId, newTab = false): void {
  if (!openListed(id, { newTab })) useLayout.getState().openSession(id, newTab ? { how: 'tab' } : {});
}
