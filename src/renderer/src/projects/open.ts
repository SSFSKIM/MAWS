// The way to the Projects page and back from any page, and into a session from one.
import type { AppSessionId } from '@shared/graph/ids';
import { fleetBack, useFleetLeft } from '../fleet-page/left';
import { openListed } from '../sessions/remote-openers';
import { useLayout } from '../stores/layout';

export const GRID = { kind: 'projects' } as const;

/** Back, by Esc: inside the Fleet page as it says (`fleetBack`), from any other page to what it covers. */
export function leavePage(): void {
  const { destination, closeDestination, openDestination } = useLayout.getState();
  if (destination?.kind === 'taskBoard' && destination.task === null && fleetBack(useFleetLeft)) return;
  if (destination?.kind === 'machine' && destination.view !== undefined) return openDestination({ kind: 'machine', ref: destination.ref }); // RW10 G11: to the machine's page first
  closeDestination();
}

/** Opens the session itself, which is what reads it. */
export function openSessionTab(id: AppSessionId, here = false): void {
  if (!openListed(id, { here })) useLayout.getState().openSession(id, { here });
}
