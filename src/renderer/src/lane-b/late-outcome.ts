// RW6: a send or a Stop to a session on another machine whose end main could not give in its bound: main names the act
// (`issues.pending`) in the answer it gives then, and gives its end, however late, to who asks by that name
// (`remote.outcome`). What the app said meanwhile is that it is checking, never that the act failed or was taken; it is
// corrected by the end. The name is this page's: a reload loses it, and with it what it said.
import type { IpcError } from '@shared/ipc/errors';
import type { CommandName, CommandResult, MawsBridge } from '@shared/ipc/schema';
import { validateCommandOutput } from '@shared/ipc/validate';

const issuesOf = (error: IpcError): { pending?: unknown; unknown?: unknown } => (error.issues as { pending?: unknown; unknown?: unknown } | null | undefined) ?? {};

/** Whether nobody can say what became of the act: not that it failed. */
export const isUnsure = (error: IpcError): boolean => error.code === 'timeout' || issuesOf(error).unknown !== undefined;
/** The same, of what a caller threw for an act's error (its cause). */
export const wasUnsure = (error: unknown): boolean => error instanceof Error && typeof (error.cause as { code?: unknown } | undefined)?.code === 'string' && isUnsure(error.cause as IpcError);

/**
 * The act's own result: `result`, or its end once main has it, for one main is still asking about. `checking` hears main's
 * words for the wait; a caller that gives none shows its act on its way until the end, and so offers it to no one twice.
 */
export async function untilKnown<N extends CommandName>(client: MawsBridge, name: N, result: CommandResult<N>, checking?: (words: string) => void): Promise<CommandResult<N>> {
  if (result.ok) return result;
  const { pending } = issuesOf(result.error);
  if (typeof pending !== 'string') return result;
  checking?.(result.error.message);
  const asked = await client.invoke('remote.outcome', { act: pending });
  if (!asked.ok) return { ok: false, error: { ...asked.error, issues: { unknown: 'lost' } } };
  return asked.value.ok ? validateCommandOutput(name, asked.value.value) : { ok: false, error: asked.value.error };
}
