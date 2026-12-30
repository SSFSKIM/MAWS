// "See studio": the way from a word about a machine to its page, the same wherever it stands.
import type { MachineRef } from '@shared/machine/ref';
import { useMachines } from '../stores/machines';
import { MACHINE } from './copy';
import { openMachine } from './open';

const LINK = 'cursor-default rounded-sm text-fg underline decoration-border-strong underline-offset-3 outline-focus hover:decoration-fg-muted focus-visible:outline-2';

/** Nothing for this Mac, and for a machine that isn't one of the person's any more. `children`: a name that is itself the way there. */
export function SeeMachine({ machine, children, className = '' }: { machine: MachineRef; children?: string; className?: string }) {
  const name = useMachines((s) => (s.machines.get(machine)?.local === false ? s.machines.get(machine)!.name : null));
  if (name === null) return children === undefined ? null : <>{children}</>;
  return (
    <button type="button" data-see-machine="" aria-label={children === undefined ? undefined : MACHINE.see(name)} onClick={() => openMachine(machine)} className={`${LINK} ${className}`}>
      {children ?? MACHINE.see(name)}
    </button>
  );
}
