// A command main refused before any machine was handed it (the Task Board's B3, Q5: `taskBoard.act` while no daemon is
// welcomed on main's link, src/main/machines/task-board-peer.ts). It is `host_unavailable`, as any command with no host
// to reach is, and carries `issues.refusal` `unsent` so a window can tell it from the supervisor's `host_unavailable`
// for a request it already sent when its link closed before the answer, which the far side may have acted on.
import { ipcError, type IpcError } from './errors';

export const UNSENT_REFUSAL = 'unsent';

/** The refusal of a command that main never sent. */
export const unsentError = (message: string): IpcError => ipcError('host_unavailable', message, { refusal: UNSENT_REFUSAL });

/** The command was never sent: main's own refusal, and no other `host_unavailable`. */
export const isUnsent = (error: Pick<IpcError, 'code' | 'issues'>): boolean =>
  error.code === 'host_unavailable' && (error.issues as { refusal?: unknown } | null | undefined)?.refusal === UNSENT_REFUSAL;
