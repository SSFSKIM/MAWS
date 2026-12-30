// The machine chip (P5 O6 M5; P5 Decision Log 28, T1 and T2): `@<name>` in secondary text on another machine's row, fainter
// while that machine is away and nothing on this machine's. RW11 H1: why it is away is told once, on the machine's own row
// in the sidebar, and here by the chip's title. P5 O8 M7b: `name`, what to call a machine the roster doesn't hold (a project
// channel's cached entries of a machine, signed out), in place of its ref.
import { greyWords, useMachineMark } from './machine-mark';

export function MachineChip({ address, name, className = '' }: { address: string; name?: string; className?: string }) {
  const mark = useMachineMark(address, name);
  if (mark.local) return null;
  return (
    <span data-machine-chip title={mark.offline ? greyWords(mark) : mark.name} className={`shrink-0 truncate text-ui-sm ${mark.offline ? 'text-fg-faint' : 'text-fg-muted'} ${className}`}>
      @{mark.name}
    </span>
  );
}
