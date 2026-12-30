import type { BlockedCall } from './rows';

const OPENING = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: ';
const AFTER = '. If you have other tasks';
const REASON_MAX = 1000;
const STAND_IN_REASONS: ReadonlySet<string> = new Set([
  'Blocked by classifier',
  'Blocked by fast classifier',
  'No reason provided',
  'The server-side auto mode classifier judged this action dangerous (it gave no explanation)',
]);

/** The classifier's own reason in a blocked call's result text; null when it gave none (Design 1). */
export function classifierReason(resultText: string): string | null {
  if (!resultText.startsWith(OPENING)) return null;
  const rest = resultText.slice(OPENING.length);
  const end = rest.indexOf(AFTER);
  if (end <= 0) return null;
  const reason = rest.slice(0, end).replace(/\s+/g, ' ').trim();
  if (reason === '' || STAND_IN_REASONS.has(reason)) return null;
  return reason.length > REASON_MAX ? `${reason.slice(0, REASON_MAX).replace(/\s\S*$/, '')}…` : reason;
}

import { blockedKey } from '@shared/engine/blocked-call';
export { shellToolOf, blockedCallOf, blockedKey } from '@shared/engine/blocked-call';
export type { BlockedCall } from './rows';

export interface BlockedState { call: BlockedCall; again: boolean; grant: 'none' | 'waiting' | 'read' }
/** Whether the row reads approved: a grant that was read (card 1's one place). */
export const readsApproved = (state: BlockedState): boolean => state.grant === 'read';
