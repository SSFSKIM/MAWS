// The way from a machine's page to its setup beside this Mac's. It is there for those the machine's folders are for, its
// member owners, and says no number: nobody has looked yet.
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { usePagePlace } from '../../pages/place';
import { Mark } from '../../ui/Mark';
import { Part } from '../Part';
import { BESIDE } from './words';

/** As the org's state here has its owners, unless the machine said otherwise, or shut this Mac out: what it said last may be from before a right went. */
export const setsUp = ({ mine, refusal, rights, said }: MachineState): boolean => mine === true && refusal !== 'removed' && rights?.length !== 0 && said?.heard?.may?.folder !== false;

export function SetupRow({ machine }: { machine: MachineRef }) {
  const { go } = usePagePlace();
  return (
    <Part label={BESIDE.part} name="customize">
      <button type="button" onClick={() => go({ kind: 'machine', ref: machine, view: 'customize' })} className="flex min-h-(--row-h) w-full min-w-0 cursor-default items-center gap-2 rounded-sm px-2 py-1 text-left outline-focus hover:bg-bg-hover focus-visible:outline-2">
        <span className="min-w-0">{BESIDE.row}</span>
        <Mark className="ml-auto size-3.5 text-fg-muted"><path d="m7.5 4.5 5.5 5.5-5.5 5.5" /></Mark>
      </button>
    </Part>
  );
}
