// The library's machine menu (P5 O7 M5a, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M5, "Which machine an
// artifact is on"; the composer's MachineMenu pattern, composer/frame/MachineMenu.tsx): the Artifacts tab lists one
// machine's library at a time, this Mac by default, or another of the person's, by name; RW11 H1: one that can't show its
// pages now says why and leads to its page. With no other machine there is no menu (while another machine's library is
// shown, the menu stays, to come back by).
import { DropdownMenu } from 'radix-ui';
import { useState } from 'react';
import type { MachineRef } from '@shared/machine/ref';
import { ChevronDownIcon, Icon } from '../app/IconButton';
import { closedNow } from '@shared/machine/condition';
import { useCondition } from '../machine/condition';
import { ClosedMachine, useMenuWords } from '../machine/in-menu';
import { isListed, useMachines } from '../stores/machines';
import { Tip } from '../ui/tip';
import { LIBRARY_PAGE as P } from './copy';
import { MENU, MENU_ITEM } from './LibraryHeader';
import { useLibraryView, useSetLibraryView } from './view';

const LOCAL = 'local'; // the radio value of this Mac (no machine ref is it)

const CheckIcon = () => (
  <Icon className="size-3.5">
    <path d="m3.5 8.5 3 3 6-7" />
  </Icon>
);

// The person's other machines, by name, in the roster's order.
const useOffered = (): { ref: MachineRef; name: string }[] => [...useMachines((s) => s.machines).values()].filter(isListed).map(({ ref, name }) => ({ ref, name }));

function Choice({ machine, name, chosen }: { machine: MachineRef | typeof LOCAL; name: string; chosen: boolean }) {
  const [opened] = useState(Date.now);
  const found = useCondition(machine as MachineRef, opened);
  const closed = found === null ? null : closedNow(found.condition, 'page');
  const line = useMenuWords(found?.entry, closed);
  if (line !== null) return <ClosedMachine machine={machine as MachineRef} name={name} line={line} lead={<span aria-hidden className="flex h-5 w-3.5 shrink-0 items-center text-accent">{chosen && <CheckIcon />}</span>} className={`${MENU_ITEM} h-auto! max-w-72 py-1`} />;
  return (
    <DropdownMenu.RadioItem value={machine} className={MENU_ITEM}>
      <span aria-hidden className="flex w-3.5 shrink-0 text-accent">
        <DropdownMenu.ItemIndicator>
          <CheckIcon />
        </DropdownMenu.ItemIndicator>
      </span>
      <span className="min-w-0 truncate">{name}</span>
    </DropdownMenu.RadioItem>
  );
}

export function LibraryMachineMenu() {
  const chosen = useLibraryView((s) => s.machine);
  const setLibraryView = useSetLibraryView();
  const offered = useOffered();
  const chosenName = useMachines((s) => (chosen === null ? null : (s.machines.get(chosen)?.name ?? chosen)));
  if (offered.length === 0 && chosen === null) return null;
  // a chosen machine that left stays in the menu while it is shown
  const items = chosen !== null && !offered.some((m) => m.ref === chosen) ? [...offered, { ref: chosen, name: chosenName ?? chosen }] : offered;
  const label = chosenName ?? P.machine.local;
  return (
    <DropdownMenu.Root modal={false}>
      {/* its helper sentence a tip the keyboard reaches, and its description (board ticket 815) */}
      <Tip content={P.machine.title} description={P.machine.title}>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label={P.machine.label(label)}
            data-library-machine={chosen ?? LOCAL}
            className="inline-flex h-7 max-w-48 shrink-0 items-center gap-1 rounded-md border border-border px-2 text-ui text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 data-[state=open]:bg-bg-active"
          >
            <span className="truncate">{label}</span>
            <ChevronDownIcon />
          </button>
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} aria-label={P.machine.menu} className={MENU}>
          <DropdownMenu.RadioGroup value={chosen ?? LOCAL} onValueChange={(next) => setLibraryView({ machine: next === LOCAL ? null : (next as MachineRef), spaceId: null })}>
            {[{ ref: LOCAL, name: P.machine.local } as const, ...items].map(({ ref, name }) => <Choice key={ref} machine={ref} name={name} chosen={(chosen ?? LOCAL) === ref} />)}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
