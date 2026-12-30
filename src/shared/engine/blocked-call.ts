export interface BlockedCall { kind: 'command' | 'call'; subject: string }

// The shell tools a grant names by their command (the engine's list, read by its use; the U1c document, What is not
// proven 6), which are also those whose command line Desktop's rule shortens (its `fu`; UX wave U2, O-49). Defined here
// and re-exported by cells.ts, so that this module imports nothing of the cells it names.
export const shellToolOf = (toolName: string): 'Bash' | 'PowerShell' | null => (toolName === 'Bash' || toolName === 'PowerShell' ? toolName : null);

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
