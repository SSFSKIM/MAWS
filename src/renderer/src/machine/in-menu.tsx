// A machine in a menu that chooses one (New chat's and the library's): what is in the way there, in one line under its
// name, and the way to its page. The words are @shared/machine/condition's.
import { DropdownMenu } from 'radix-ui';
import { useId, type ReactNode } from 'react';
import type { MachineState } from '@shared/ipc/schema/machines';
import { faultWords, type Fault } from '@shared/machine/condition';
import { atTime } from '@shared/machine/page-words';
import type { MachineRef } from '@shared/machine/ref';
import { lastHeard } from '../app/machine-mark';
import { useSessions } from '../stores/sessions';
import { openMachine } from './open';

export const SEE_WHY = 'See why';

const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
/** The line: a silent one's short word, since its name is above, with when it was last heard from. */
export function menuWords(entry: MachineState, fault: Fault, seen: string | undefined, now = Date.now()): string {
  if (fault.name !== 'silent') return faultWords(fault, now);
  const heard = lastHeard(entry, seen);
  return `${capital(fault.short!)}.${heard === null ? '' : ` Last heard from at ${atTime(Date.parse(heard), now)}.`}`;
}
export const useMenuWords = (entry: MachineState | undefined, fault: Fault | null): string | null => {
  const seen = useSessions((s) => (entry === undefined ? undefined : s.registry.seen[entry.ref]));
  return entry === undefined || fault === null ? null : menuWords(entry, fault, seen);
};

const Go = () => <span className="ml-auto shrink-0 pl-2 text-ui-sm text-fg">{SEE_WHY} <span aria-hidden>›</span></span>;

/** One that can't be chosen now: its row leads to its page. */
export function ClosedMachine({ machine, name, line, lead = null, mark = null, className }: { machine: MachineRef; name: string; line: string; lead?: ReactNode; mark?: ReactNode; className: string }) {
  const id = useId();
  return (
    <DropdownMenu.Item data-closed-machine="" aria-label={name} aria-describedby={id} textValue={name} onSelect={() => openMachine(machine)} className={`${className} items-start`}>
      {lead}
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-fg-muted">{name}</span>
        <span id={id} className="text-ui-sm whitespace-normal text-fg-muted">{line}</span>
      </span>
      {mark}
      <Go />
    </DropdownMenu.Item>
  );
}

/** Beside one that can be chosen all the same: its own row, since the machine's is the choice. */
export const SeeWhy = ({ machine, name, className }: { machine: MachineRef; name: string; className: string }) => (
  <DropdownMenu.Item aria-label={`${SEE_WHY}: ${name}`} textValue={SEE_WHY} onSelect={() => openMachine(machine)} className={`${className} w-auto! shrink-0`}>
    <Go />
  </DropdownMenu.Item>
);
