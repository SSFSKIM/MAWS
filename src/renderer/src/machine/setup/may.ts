// Whether a line can be typed on the machine from here: a terminal in the home folder there, before any chat, which asks for
// the terminal's right and for one of the machine's own owners (RW9 F5).
import { FOLDER_TERMINALS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { closedNow, conditionOf, type Condition, type Fault } from '@shared/machine/condition';
import type { MachineState } from '@shared/ipc/schema/machines';

export function canTypeOn(entry: MachineState, condition = conditionOf(entry, Date.now())): boolean {
  const { state, capabilities, owner, said } = entry;
  if (closedNow(condition, 'terminal') !== null) return false;
  const heard = said?.heard;
  if (state !== 'up' || capabilities?.includes(FOLDER_TERMINALS_CAPABILITY) !== true || owner === false) return false;
  const may = heard?.live === true ? heard.may : undefined;
  return may === undefined ? owner === true : may.terminal && may.folder && may.closed === undefined;
}

/** The fault the person can mend here before a setup line can run there. */
export function setupRestart(condition: Condition): Fault | null {
  const fault = closedNow(condition, 'terminal');
  return fault?.presses.includes('restart-terminals') ? fault : null;
}
