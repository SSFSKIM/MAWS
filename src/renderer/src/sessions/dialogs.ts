// Which of C10's small sheets is open (C10 execution document, Actions: rename, fork to a new worktree, archive,
// delete, the worktree cleanup, the archived sessions list, and a plain confirmation). One at a time, rendered by
// `SessionDialogs`; opening another replaces the one shown (an unanswered confirmation answers no).
import { create } from 'zustand';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { Press } from '@shared/machine/condition';
import type { MachineRef } from '@shared/machine/ref';
import type { UpkeepAsk } from '../machine/update'; // RW11 H5
import type { SetupRequest } from './remote-setup'; // P5 O7 M9

// The worktree a cleanup is about, as the session's record names it: the repository (whose root outlives the
// checkout), the checkout's path, and its branch, which stays reachable after the checkout was removed in an earlier
// sitting. The dialog reads git's identity at open and every step revalidates it.
export interface CleanupTarget {
  machine: MachineRef; // P5 O6 M4: the checkout's, its session's machine
  repoRoot: string;
  path: string;
  branch: string | null;
}

const MANAGED = '/.claude/worktrees/';

// The cleanup target of a worktree: a managed worktree's repository root is the part of its path before
// `.claude/worktrees/`, so it stays valid after the checkout is gone; a hand-made one is asked through `directory`, any
// path inside its repository (main normalises it to the main root).
export function cleanupTargetAt(machine: MachineRef, worktree: { path: string; branch: string | null }, directory: string): CleanupTarget {
  const at = worktree.path.indexOf(MANAGED);
  return { machine, repoRoot: at > 0 ? worktree.path.slice(0, at) : directory, path: worktree.path, branch: worktree.branch };
}

// "Remove worktree…" on a notice about a worktree no session record names yet (a failed attempt's checkout).
export function removeWorktreeAction(target: CleanupTarget): { label: string; run: () => void } {
  return { label: 'Remove worktree…', run: () => openDialog({ kind: 'cleanup', target }) };
}

export interface ConfirmRequest {
  title: string;
  body: string;
  confirmLabel: string;
  destructive: boolean;
}

// C12 start: the Worktrees… dialog (C12 execution document, Interfaces "Worktrees dialog"). A cleanup it opens returns
// to it when that cleanup closes, which mounts it afresh and so reads the repository again.
export interface WorktreesDialogRef {
  kind: 'worktrees';
  projectId: ProjectId;
}
// C12 end

// Board ticket 934 (Add machine over SSH, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M6): the chat
// Add machine… was opened from (A4: a picked machine already enrolled is chosen for it), or null from the Org page.
export interface AddMachineChat {
  appSessionId: AppSessionId;
  projectId: ProjectId | null;
  /** The key the tab's machine choice is held under (the menu's `projectKey`). */
  projectKey: string | null;
}

export type OpenDialog =
  | { kind: 'rename'; appSessionId: AppSessionId }
  | { kind: 'fork'; appSessionId: AppSessionId }
  | { kind: 'archive'; appSessionId: AppSessionId }
  | { kind: 'delete'; appSessionId: AppSessionId }
  | { kind: 'removeThere'; appSessionId: AppSessionId }
  | { kind: 'cleanup'; target: CleanupTarget; returnTo?: WorktreesDialogRef } // C12: returnTo, the dialog a close goes back to
  | { kind: 'archived'; projectId: ProjectId | null; machine?: MachineRef } // projectId null: the sessions of no project, on `machine` (this one by default)
  | { kind: 'hiddenProjects' } // W11 (I5)
  | WorktreesDialogRef // C12
  | { kind: 'remoteSetup'; request: SetupRequest } // P5 O7 M9: a project set up on another machine, or its trust card
  | { kind: 'share'; address: AppSessionId } // P5 O8 M6b: a session's reach (share/ShareSheet.tsx)
  | { kind: 'addOwner'; address: AppSessionId } // P5 O8 M5b: an owner added to a session (share/AddOwnerSheet.tsx)
  // the project registry (docs/doperpowers/plans/2026-11-10-project-registry.md, Interfaces §J): Add project (`into`: "Add
  // location…" of that project), a missing location's Locate… (`address`, the location's), and Rename… at one location
  | { kind: 'addProject'; into: string | null }
  | { kind: 'locateProject'; address: ProjectId; path: string }
  | { kind: 'renameProject'; address: ProjectId; name: string }
  | { kind: 'setUpMachine'; machine: MachineRef; press?: Press } // RW11 H2: what is still missing on it, from its page (machine/setup/ReadySheet.tsx)
  | { kind: 'enrollMachine'; chat?: AddMachineChat | null } // 2026-12-01: the picker's Enroll with a code…, the Org page's enrollment sheet (EnrollSheet.tsx)
  // board 934: Add machine…'s picker (machines-add/Picker.tsx), and the sheet of a run over SSH (machines-add/RunSheet.tsx):
  // `run` the run it shows (null: whichever run main holds, as the Org page's Show… takes it up); Try again starts the
  // run's own target, as main's status says it
  | { kind: 'addMachine'; chat: AddMachineChat | null }
  | { kind: 'sshAdd'; chat: AddMachineChat | null; run: number | null }
  | { kind: 'upkeep'; machine: MachineRef; name: string; ask: UpkeepAsk; shows: boolean } // RW11 H5: what an update or a restart of another machine's MAWS stops (machine/UpkeepQuestion.tsx)
  | ({ kind: 'confirm'; answer(yes: boolean): void } & ConfirmRequest);

export const useDialogs = create<{ open: OpenDialog | null }>()(() => ({ open: null }));

export function openDialog(dialog: OpenDialog): void {
  const previous = useDialogs.getState().open;
  useDialogs.setState({ open: dialog });
  if (previous?.kind === 'confirm') previous.answer(false);
}

export function closeDialog(): void {
  const previous = useDialogs.getState().open;
  useDialogs.setState({ open: previous?.kind === 'cleanup' ? (previous.returnTo ?? null) : null }); // C12: returnTo
  if (previous?.kind === 'confirm') previous.answer(false);
}

// A plain yes or no, answered once: confirm, cancel, Escape and a replacing dialog all settle it.
export function confirm(request: ConfirmRequest): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const answer = (yes: boolean) => {
      if (settled) return;
      settled = true;
      resolve(yes);
    };
    openDialog({ kind: 'confirm', ...request, answer });
  });
}
