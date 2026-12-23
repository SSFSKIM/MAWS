// What the Artifacts tab shows (docs/doperpowers/plans/2026-10-12-p3-l-library.md, M4): the view (All, Pinned, By
// Space), the search, the type filter and, in By Space, the one Space the owner narrowed it to. Kept for the app run, so
// leaving the tab and coming back finds the library as it was left (the plugin library's choices are kept the same way).
// P5 O7 M5a: and the machine whose library it lists (the machine menu, MachineMenu.tsx); none, this Mac's.
import * as z from 'zod';
import { MachineRefSchema, type MachineRef } from '@shared/machine/ref';
import { ArtifactKindSchema, type ArtifactKind } from '@shared/artifacts/entity';
import type { LibraryFilter } from '@shared/ipc/schema/library';
import { pageState } from '../pages/place';

const VIEW_NAMES = ['all', 'general', 'pinned', 'bySpace'] as const;
export type LibraryViewName = (typeof VIEW_NAMES)[number];

export interface LibraryViewState {
  view: LibraryViewName;
  query: string;
  kind: ArtifactKind | null; // null: every type
  spaceId: string | null; // By Space narrowed to one Space; null: every Space
  machine: MachineRef | null; // another machine's library; null: this Mac's
}

const INITIAL: LibraryViewState = { view: 'all', query: '', kind: null, spaceId: null, machine: null };

// What a tab of it keeps across a restart: all but the search
const KeptSchema = z.object({ view: z.enum(VIEW_NAMES), kind: ArtifactKindSchema.nullable(), spaceId: z.string().nullable(), machine: MachineRefSchema.nullable() });
export const [useLibraryView, useLibraryViewHere] = pageState<LibraryViewState>('library', 'view', INITIAL, {
  kept: { keep: ({ view, kind, spaceId, machine }) => ({ view, kind, spaceId, machine }), read: (stored) => KeptSchema.safeParse(stored).data ?? {} },
});

/** The page's beside the sidebar, for what opens it there. */
export const setLibraryView = (patch: Partial<LibraryViewState>): void => useLibraryView.setState(patch);
/** The view's in the place the caller is drawn in. */
export const useSetLibraryView = (): typeof setLibraryView => useLibraryViewHere().setState;

// The By Space view narrowed to one Space (a row's Space chip, a Space's heading).
export function useShowSpace(): (spaceId: string) => void {
  const set = useSetLibraryView();
  return (spaceId) => set({ view: 'bySpace', spaceId });
}

// The filter main is asked for the view's list (By Space unnarrowed asks for every row and groups them here).
export function filterOf({ view, query, kind, spaceId }: LibraryViewState): LibraryFilter {
  return {
    ...(kind !== null && { kind }),
    ...(query.trim() !== '' && { query: query.trim() }),
    ...(view === 'pinned' && { pinned: true }),
    ...(view === 'general' && { spaceId: null }),
    ...(view === 'bySpace' && spaceId !== null && { spaceId }),
  };
}

// The Space new artifacts are made in: the one the view is narrowed to, if any (Decision Log 13).
export const currentSpaceOf = ({ view, spaceId }: LibraryViewState): string | null => (view === 'bySpace' ? spaceId : null);

// Tests.
export const resetLibraryView = (): void => useLibraryView.setState(INITIAL, true);
