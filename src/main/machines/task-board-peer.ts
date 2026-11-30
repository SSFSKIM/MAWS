// The Task Board's acts and main's link to this Mac's daemon (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md
// Q5, §18). A window offers a new act only on a card it read since its link to its own machine was last ready, and it
// hears that link as the local machine's state in `machines.changed` (./project-acts-peer.ts). A press can still reach
// main after the link was lost and before the window heard it; the supervisor would hold that act while its host
// restarts and send it on the next connection, before the window has read the task there, so the door could take a Done
// made on a card that never showed what the asker became meanwhile (B2's P21). So `taskBoard.act` is refused
// `host_unavailable` while no daemon is welcomed, never held, marked as never sent (@shared/ipc/unsent): the window lets
// the line go, so the card builds a new one from what it reads on the new link. A line the window let go before is
// refused the same, and is sent again as the same bytes once the link is back, the door perhaps holding it.
import type { BeforeHook } from '../ipc/router';
import type { CommandName } from '@shared/ipc/schema';
import { unsentError } from '@shared/ipc/unsent';

/** The commands the route's hook reads. */
export const TASK_BOARD_ACT_COMMANDS: readonly CommandName[] = ['taskBoard.act'];

/** The host route's hook: an act while no daemon is welcomed on main's link is refused, never held for the next one. */
export function refuseActsWithoutDaemon(peer: () => unknown, machineName: string): BeforeHook {
  return async (name) => {
    if (name !== 'taskBoard.act' || peer() !== null) return undefined;
    return { ok: false, error: unsentError(`${name}: ${machineName}'s daemon is not connected now`) };
  };
}
