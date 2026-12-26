// A command that nobody answered in time, as a person reads it: the machine was too busy, by its name. What main and
// `mawsd` say of it names the command, the process and its bound, which is for a log; every surface shows an error's
// message, so the words are changed once, where the answer reaches the page (./client.ts). The code stays `timeout`.
//
// A list that failed for that reason asks again by itself while it is in view, each pause twice the one before
// (`busyPause`): what is too busy to answer is not helped by being asked often.
import type { IpcError } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';

const UNANSWERED = /^(?:[\w-]+ did not answer [\w.]+ within [\d.]+ s|(?:[\w.]+: )?machine .+ did not answer (?:in time|(?:[\w.]+ )?within [\d.]+ s))$/;

export const tooBusy = (machine: string | null): string => `${machine ?? 'This Mac'} was too busy to answer`;

let nameOf: (machine: MachineRef) => string | null = () => null;
/** Gives the client the machines' names (stores/machines.ts, which this must not import). */
export function nameMachines(of: (machine: MachineRef) => string | null): void {
  nameOf = of;
}

/** The error as the page is given it. */
export function inWords(error: IpcError, machine: MachineRef, local: MachineRef): IpcError {
  if (error.code !== 'timeout' || !UNANSWERED.test(error.message)) return error;
  console.info(`[ipc] ${error.message}`);
  return { ...error, message: tooBusy(machine === local ? null : (nameOf(machine) ?? 'The other machine')) };
}

const FIRST_PAUSE_MS = 5_000;
const LONGEST_PAUSE_MS = 5 * 60_000;
/** The pause before the next try, `failures` in a row being over. */
export const busyPause = (failures: number): number => Math.min(LONGEST_PAUSE_MS, FIRST_PAUSE_MS * 2 ** Math.max(0, failures - 1));
