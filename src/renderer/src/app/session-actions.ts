// The session actions of §5.1 (go to it, open it here in either place, pin, rename, fork, archive, delete conversation,
// remove worktree): one list for the toolbar's session menu and the sidebar's context menus, each entry enabled only
// while a handler is registered. C5 registers the opens and pin; C10 registers the rest
// (residue *Slots*: unregistered actions render disabled).
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { CommandName } from '@shared/ipc/schema';
import { createHandlerRegistry } from '../keymap/registry';
import { SPACE_COPY } from '../shell/copy';
import { canAttach as canAttachHolder, canTakeOver as canTakeOverHolder } from '../sessions/holder-custody';

export const SESSION_ACTIONS = {
  // Session tabs (2026-12-22): goes to the session's own space; the next two open its conversation as a tab of the space shown
  open: SPACE_COPY.goTo,
  openHereMain: SPACE_COPY.openMain,
  openHereSide: SPACE_COPY.openSide,
  // C10 start: resume a session with no process (a foreign-live row never offers it; a MAWS-live one has nothing to resume)
  resume: 'Resume',
  // C10 end
  pin: 'Pin',
  rename: 'Rename…',
  fork: 'Fork',
  // C10 start: the fork that creates a worktree first (the small sheet); `fork` above is the fork in place
  forkToWorktree: 'Fork to a new worktree…',
  // C10 end
  archive: 'Archive',
  deleteConversation: 'Delete conversation…',
  removeWorktree: 'Remove worktree…',
  // C10 start: a background job's session, opened in a terminal tab running the engine's `claude attach` (job holders only)
  attach: 'Attach in a terminal tab',
  // C10 end
  // P5 O9 M5 (the owner's Q4, as recommended): a terminal session MAWS drives through its bridge has no holder notice, so
  // its menu carries Take over, with today's confirm (it ends the terminal process; a turn in progress there is lost)
  takeOver: 'Take over in MAWS',
} as const;
export type SessionActionId = keyof typeof SESSION_ACTIONS;
const SESSION_ACTION_IDS = Object.keys(SESSION_ACTIONS) as SessionActionId[];

const OPENS: readonly SessionActionId[] = ['open', 'openHereMain', 'openHereSide'];

// A session held by a terminal or a background job (D-12): shown with its holder, read-only.
function isForeign(record: SessionRecord): boolean {
  return record.holder.kind === 'terminal' || record.holder.kind === 'background_job';
}

// Today's rules for "Take over here" and Attach (`sessions/holder-custody.ts`; board 940: a job in custody offers neither)
const canAttach = (record: SessionRecord): boolean => canAttachHolder(record.holder);
const canTakeOver = (record: SessionRecord): boolean => (record.holder.kind === 'terminal' || record.holder.kind === 'background_job') && canTakeOverHolder(record.holder);

// The actions a session's menus offer, whoever renders them (the sidebar's context menu and hover actions, the
// toolbar's session menu): a foreign-live session only the opens, and "Remove worktree…" only with a worktree.
// P5 O9 M5: a foreign-live session MAWS drives through its bridge (`bridged`) shows no holder notice, so its menu adds
// what the notice carried: Take over in MAWS (where today's Take over applies) and Fork.
// P5 O7 M2: a lane B session on another machine (`remote`) answers `remoteSessionActions` for a record; `mine` is its
// listing's (the UX wave, U9).
export function sessionActionsFor(record: SessionRecord, { bridged = false, remote = false, remoteReading = false, mine = false }: { bridged?: boolean; remote?: boolean; remoteReading?: boolean; mine?: boolean } = {}): SessionActionId[] {
  if (remote) {
    const actions = remoteSessionActions({ lane: 'B', record: true, mine, remoteReading });
    if (mine && record.worktree !== null) actions.push('removeWorktree');
    return actions;
  }
  const notice: SessionActionId[] = bridged && isForeign(record) ? [...(canTakeOver(record) ? (['takeOver'] as const) : []), 'fork'] : [];
  // C10 start: a background job with a known id is attached beside the opens; nothing else holds a job to attach to
  if (canAttach(record)) return [...OPENS, 'attach', ...notice];
  // C10 end
  if (isForeign(record)) return [...OPENS, ...notice];
  const offered = SESSION_ACTION_IDS.filter((id) => id !== 'removeWorktree' || record.worktree !== null);
  // C10 start: Attach is a job holder's alone (above); Resume only for a session no process holds (a MAWS-live one has
  // nothing to resume)
  offered.splice(offered.indexOf('attach'), 1);
  offered.splice(offered.indexOf('takeOver'), 1); // P5 O9 M5: a bridged foreign session's alone
  if (record.holder.kind === 'self') return offered.filter((id) => id !== 'resume');
  // C10 end
  return offered;
}

/**
 * The acts a session on another machine offers, whether this Mac holds its record or only its listing (the UX wave, U9:
 * docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, Interfaces §6). In SESSION_ACTIONS' order: with a
 * record, the three opens; for lane B, Pin with a record whose machine keeps the member's reading (P5 O8 M6a), Rename…
 * when the session is yours (`mine`, the listing's: nobody else holds `manage`), either Fork, Archive when yours. A terminal
 * session there (lane A) has nothing more: a link act finds a session by a MAWS session id, which it has none of here
 * (UC-7.4). Delete is offered to the owner, subject to the machine's right too. U7 adds its opens and Hide to the
 * case with no record.
 */
export function remoteSessionActions({ lane, record, mine, remoteReading }: { lane: 'A' | 'B'; record: boolean; mine: boolean; remoteReading: boolean }): SessionActionId[] {
  const opens: SessionActionId[] = record ? [...OPENS] : [];
  if (lane === 'A') return opens;
  return [...opens, ...(record && remoteReading ? (['pin'] as const) : []), ...(mine ? (['rename'] as const) : []), 'fork', 'forkToWorktree', ...(mine ? (['archive', 'deleteConversation'] as const) : [])];
}

/** The command an action issues for a session on another machine: what a menu's item asks the window's helper about. */
export const REMOTE_ACTION_COMMAND: Readonly<Partial<Record<SessionActionId, CommandName>>> = {
  rename: 'session.rename',
  fork: 'session.fork',
  archive: 'session.archive',
  deleteConversation: 'session.delete',
  removeWorktree: 'session.worktree.remove',
};

const registry = createHandlerRegistry<SessionActionId, [AppSessionId]>('session actions');

export const registerSessionAction = (id: SessionActionId, handler: (appSessionId: AppSessionId) => unknown): (() => void) =>
  registry.register(id, handler);
export const runSessionAction = (id: SessionActionId, appSessionId: AppSessionId): void => registry.run(id, appSessionId);
export const useSessionActionEnabled = (id: SessionActionId): boolean => registry.useEnabled(id);
