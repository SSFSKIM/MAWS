// What a place's view reads beside its route (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5, M7b):
// the copy of the store, what the places keep beside it for the session, and the way to move the page. A place is handed
// its route alone (`Place.View`), so the rest comes from here.
import { createContext, useContext } from 'react';
import type { Route } from '../addresses';
import type { PlacesState } from '../places/state';
import type { StoreCopy } from '@shared/store-client/copy';
import type { CameFrom } from './router';

export type ShellReads = {
  copy: StoreCopy;
  places: PlacesState;
  go(to: Route | string, from?: CameFrom): void;
  /** Where this entry was reached from, where a lead said so (FV4's G3). */
  cameFrom?(): CameFrom | null;
};

export const ShellContext = createContext<ShellReads | null>(null);

export function useShell(): ShellReads {
  const reads = useContext(ShellContext);
  if (reads === null) throw new Error('a place is drawn inside the shell');
  return reads;
}
