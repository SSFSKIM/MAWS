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

// The shell tools a grant names by their command (the engine's list, read by its use; the U1c document, What is not
// proven 6), which are also those whose command line Desktop's rule shortens (its `fu`; UX wave U2, O-49). Defined here
// and re-exported by cells.ts, so that this module imports nothing of the cells it names.
export const shellToolOf = (toolName: string): 'Bash' | 'PowerShell' | null => (toolName === 'Bash' || toolName === 'PowerShell' ? toolName : null);

/** What a grant names: defined with the row types (`rows.ts`), and named here for this module's importers. */
export type { BlockedCall } from './rows';

// The keys of a shell call's input that leave it named by its command: these two always, these two when set false.
const NAMING_ALWAYS = new Set(['description', 'timeout']);
const NAMING_WHEN_FALSE = new Set(['run_in_background', 'dangerouslyDisableSandbox']);

/** A call's name by the engine's rule; in this landing a plain shell command's, null for every other call (probe C's one place). */
export function blockedCallOf(toolName: string, input: unknown): BlockedCall | null {
  if (shellToolOf(toolName) === null || typeof input !== 'object' || input === null) return null;
  const { command, ...rest } = input as Record<string, unknown>;
  if (typeof command !== 'string' || command === '') return null;
  const flagged = Object.entries(rest).some(([key, value]) => value !== undefined && !NAMING_ALWAYS.has(key) && !(value === false && NAMING_WHEN_FALSE.has(key)));
  return flagged ? null : { kind: 'command', subject: command };
}
export const blockedKey = (call: BlockedCall): string => `${call.kind}\u0000${call.subject}`;

export interface BlockedState { call: BlockedCall; again: boolean; grant: 'none' | 'waiting' | 'read' }
/** Whether the row reads approved: a grant that was read (card 1's one place). */
export const readsApproved = (state: BlockedState): boolean => state.grant === 'read';
