// The person's other machines, under the projects (docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md, "The
// sidebar"). A machine is its name; at its right there is a word only where something is wrong with it, the same short word
// for the same thing everywhere, and nothing says that all is well. What this Mac itself lacks is said once, under the
// heading. Not one of them asks its machine anything.
import { machineKey } from '@shared/machine/org-key';
import type { MachineState } from '@shared/ipc/schema/machines';
import { conditionOf, HERE_OFFLINE, rowWords } from '@shared/machine/condition';
import { phaseOf } from '@shared/machine/link-phase';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { online, usePhaseClock } from '../app/machine-mark';
import { MachineIcon } from '../composer/frame/ScopeIcons';
import { ipc } from '../ipc/client';
import { openMachine, openMachineTab } from '../machine/open';
import { PRESSES } from '../machine/presses';
import { LINK } from '../machine/See';
import { openDialog } from '../sessions/dialogs';
import { useHubAccess } from '../stores/hub-access';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { enrollRefusal, useOrgEnroll } from '../stores/org-enroll';
import { NamedGlyph } from '../ui/glyph';
import { PlusIcon } from '../ui/icons';
import { SIDEBAR } from './copy';
import { SectionHeading } from './SectionHeading';

export function Machines({ offersPeople }: { offersPeople(machine: MachineState): boolean }) {
  const machines = useMachines((s) => s.machines);
  const refusal = useOrgEnroll(enrollRefusal);
  const offline = useSyncExternalStore(online, () => !navigator.onLine);
  const expired = useHubAccess((s) => s.access === 'expired');
  const now = usePhaseClock();
  const others = useMemo(() => [...machines.values()].filter(({ local }) => !local).sort((a, b) => a.name.localeCompare(b.name)), [machines]);
  if (others.length === 0) return null; // none, or not read yet: neither is said
  // the hub's sign-in is this Mac's to renew, and is said while a machine that is reached through the hub too stays silent
  const signIn = !offline && expired && others.some((machine) => machine.owner !== undefined && phaseOf(machine, now) === 'offline');
  return (
    <section data-machines="" aria-label={SIDEBAR.machines} className="pb-1">
      <SectionHeading title={SIDEBAR.machineCount(others.length)}>
        <NamedGlyph label={SIDEBAR.addMachine} unavailable={refusal} onClick={() => openDialog({ kind: 'addMachine', chat: null })} className="glyph-control inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-focus hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
          <PlusIcon className="size-4" />
        </NamedGlyph>
      </SectionHeading>
      {offline && <p role="status" className="m-0 px-2 pb-1 text-ui-sm text-fg-muted">{HERE_OFFLINE}</p>}
      {signIn && <SignInAgain />}
      <ul className="m-0 flex list-none flex-col gap-px p-0">{others.map((machine) => <Machine key={machine.ref} machine={machine} offline={offline} people={offersPeople(machine)} />)}</ul>
    </section>
  );
}

function SignInAgain() {
  const act = PRESSES['hub-sign-in']!;
  const [going, setGoing] = useState(false);
  const press = () => {
    if (going) return;
    setGoing(true);
    void act.run(ipc.localMachine, '').catch((error: unknown) => console.warn('[machine] a press failed', error)).then(() => setGoing(false));
  };
  return (
    <p className="m-0 px-2 pb-1 text-ui-sm text-fg-muted">
      <span role="status">{SIDEBAR.hubExpired}</span>{' '}
      <button type="button" aria-disabled={going || undefined} onClick={press} className={LINK}>{going ? act.going : act.label}</button>
    </p>
  );
}

function Machine({ machine, offline, people }: { machine: MachineState; offline: boolean; people: boolean }) {
  const { ref, name } = machine;
  const now = usePhaseClock();
  const hub = useHubAccess((s) => (machine.owner === undefined ? null : s.access));
  const current = useLayout((s) => s.destination?.kind === 'machine' && s.destination.ref === ref);
  const words = rowWords(conditionOf(machine, now, { here: offline, hub }));
  return (
    <li>
      <button
        type="button"
        data-menu={`machine:${ref}`}
        data-people={people || undefined}
        data-machine-row={machineKey(ref)}
        aria-current={current ? 'page' : undefined}
        aria-label={words === null ? name : `${name}, ${words}`}
        onClick={(event) => (event.metaKey && openMachineTab(ref) ? undefined : openMachine(ref))}
        onAuxClick={(event) => event.button === 1 && openMachineTab(ref)}
        className={`flex h-8 w-full cursor-default items-center gap-2 rounded-sm px-2 text-left font-medium text-fg outline-focus select-none focus-visible:outline-2 ${current ? 'bg-bg-active' : 'hover:bg-bg-hover'}`}
      >
        <span className="text-fg-muted"><MachineIcon /></span>
        <span className="min-w-0 truncate">{name}</span>
        {words !== null && <span className="ml-auto min-w-0 shrink-[9999] truncate pl-2 text-ui-sm font-normal text-fg-muted">{words}</span>}
      </button>
    </li>
  );
}
