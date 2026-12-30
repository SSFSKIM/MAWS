// Whether a line can be typed on the machine from here: a terminal in the home folder there, before any chat, which asks for
// the terminal's right and for one of the machine's own owners (RW9 F5).
import { FOLDER_TERMINALS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { MachineState } from '@shared/ipc/schema/machines';

export function canTypeOn({ state, capabilities, owner, said }: MachineState): boolean {
  const heard = said?.heard;
  if (state !== 'up' || capabilities?.includes(FOLDER_TERMINALS_CAPABILITY) !== true || owner === false) return false;
  const may = heard?.live === true ? heard.may : undefined;
  return may === undefined ? owner === true : may.terminal && may.folder && may.closed === undefined;
}
