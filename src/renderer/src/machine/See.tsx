// "See studio": the way from a word about a machine to its page, the same wherever it stands.
import type { MachineRef } from '@shared/machine/ref';
import { shortOf, useLinkPhase } from '../app/machine-mark';
import { useMachines } from '../stores/machines';
import { MACHINE } from './copy';
import { openMachine } from './open';

export const LINK = 'cursor-default rounded-sm text-fg underline decoration-border-strong underline-offset-3 outline-focus hover:decoration-fg-muted focus-visible:outline-2';

/** Nothing for this Mac, and for a machine that isn't one of the person's any more. `children`: a name that is itself the way there. */
export function SeeMachine({ machine, children, className = '' }: { machine: MachineRef; children?: string; className?: string }) {
  const name = useMachines((s) => (s.machines.get(machine)?.local === false ? s.machines.get(machine)!.name : null));
  if (name === null) return children === undefined ? null : <>{children}</>;
  return (
    <button type="button" data-see-machine="" title={children === undefined ? undefined : MACHINE.see(name)} onClick={() => openMachine(machine)} className={`${LINK} ${className}`}>
      {children ?? MACHINE.see(name)}
    </button>
  );
}

/** The same beside words of the machine's link, only where the machine itself is in the way: not while its link is on its way, nor for this Mac's own network. */
export function SeeAway({ machine, className }: { machine: MachineRef; className?: string }) {
  const phase = useLinkPhase(machine);
  return useMachines((s) => shortOf(s, machine, phase)) === null ? null : <>{' '}<SeeMachine machine={machine} className={className} /></>;
}
