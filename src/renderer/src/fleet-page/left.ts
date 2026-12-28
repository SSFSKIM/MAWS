// How the Fleet page is left (../pages/place.ts): its part, the one block that fills it, the session whose status is open
// beside the blocks, and what the other parts have chosen. A tab keeps the first across a restart, in the words the build
// before it kept the Inbox's kind and project in, so each opens what the other stored; the page beside the sidebar, for the
// window's life.
import type { StoreApi } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { InboxProject } from '../inbox/model';
import { pageState } from '../pages/place';
import type { GroupKey } from '../triage/places';

export const PARTS = ['fleet', 'messages', 'questions', 'tasks'] as const;
export type Part = (typeof PARTS)[number];

export interface FleetLeft {
  part: Part;
  block: GroupKey | null; // Fleet: this one alone, at full width; null, all of them
  status: AppSessionId | null; // Fleet: the session whose status is open
  find: string;
  project: InboxProject | null; // Messages and Tasks: this one's alone; null, every project's
  message: string | null; // Messages: the one an open led to
  asks: string | null; // Questions: the waiting item chosen, by its id (../inbox/model.ts)
}
const START: FleetLeft = { part: 'fleet', block: null, status: null, find: '', project: null, message: null, asks: null };

export const [useFleetLeft, useFleetLeftHere, fleetLeftOf] = pageState<FleetLeft>('taskBoard', 'inbox', START, {
  kept: {
    keep: ({ part, block, project }) => ({ kind: part === 'fleet' ? 'all' : part, project, ...(block !== null && { block }) }),
    read(stored) {
      const { kind, block, project } = (typeof stored === 'object' && stored !== null ? stored : {}) as { kind?: unknown; block?: unknown; project?: unknown };
      const part = PARTS.find((each) => each === kind);
      return { ...(part !== undefined && { part }), ...(typeof block === 'string' && { block: block as GroupKey }), ...(part !== undefined && typeof project === 'string' && { project: project as InboxProject }) };
    },
  },
});

/** One step back inside the page: from a session's status, then from one block to all of them. False: there is none, and the page itself is left. */
export function fleetBack(store: Pick<StoreApi<FleetLeft>, 'getState' | 'setState'>): boolean {
  const { part, block, status } = store.getState();
  if (part !== 'fleet' || (status === null && block === null)) return false;
  store.setState(status !== null ? { status: null } : { block: null });
  return true;
}
