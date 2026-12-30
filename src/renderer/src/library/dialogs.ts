// The Artifacts tab's sheets (docs/doperpowers/plans/2026-10-12-p3-l-library.md, M4), one at a time: an artifact's
// Rename and Delete, the design-system-in-use answer to a Delete, the Spaces' New, Rename, Instructions and Delete. Opening one
// replaces the one shown; the tab's `LibraryDialogs` draws it. P4-B5: Send to is the app's own sheet (../delivery/).
import { create } from 'zustand';
import type { MachineRef } from '@shared/machine/ref';
import type { LibrarySpace } from '@shared/ipc/schema/library';
import type { SpacePlace } from './space-place';
import { toast } from '../stores/notices';

export interface ArtifactRef {
  id: string;
  machine: MachineRef;
  title: string;
}

export type LibraryDialog =
  | { kind: 'rename'; artifact: ArtifactRef }
  | { kind: 'delete'; artifact: ArtifactRef }
  | { kind: 'inUse'; artifact: ArtifactRef; artifactIds: string[] } // a design system the listed artifacts still use
  | { kind: 'newSpace'; place: SpacePlace; moveArtifact?: ArtifactRef } // "Move to Space › New Space…" moves the artifact into it
  | { kind: 'linkSpace'; place: SpacePlace; space: LibrarySpace }
  | { kind: 'renameSpace'; place: SpacePlace; space: LibrarySpace }
  | { kind: 'spaceInstructions'; place: SpacePlace; space: LibrarySpace } // UX wave U10b (M9)
  | { kind: 'deleteSpace'; place: SpacePlace; space: LibrarySpace };

export const useLibraryDialog = create<{ open: LibraryDialog | null }>()(() => ({ open: null }));

export const openLibraryDialog = (dialog: LibraryDialog): void => useLibraryDialog.setState({ open: dialog });

// A sheet settles only itself: its answer may arrive after the owner dismissed it and opened another, which stays. Each
// sheet is given the dialog it was opened as, and closes or replaces only that one.
export const closeLibraryDialog = (dialog: LibraryDialog): void => useLibraryDialog.setState((s) => (s.open === dialog ? { open: null } : s));
export const replaceLibraryDialog = (dialog: LibraryDialog, next: LibraryDialog): void => useLibraryDialog.setState((s) => (s.open === dialog ? { open: next } : s));
export type SheetOf<K extends LibraryDialog['kind']> = { dialog: Extract<LibraryDialog, { kind: K }> };

// A write the store refused, said where the owner is (the list itself changes only when main's index has the write).
export const toastFailure = (message: string): void => void toast({ level: 'warning', text: message, actions: [], dismissible: true });
