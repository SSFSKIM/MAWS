// The foot of a place's list: each Mac the copy lists that does not sync its kind to Fleet, since its items are neither
// there nor in the icon's count (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G4).
import { useSyncExternalStore } from 'react';
import { partCopyOf } from '@shared/store-client/parts';
import { useShell } from '../shell/context';

export function Unsynced({ kind }: { kind: 'task' | 'question' }) {
  const { copy } = useShell();
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  return machines
    .filter((machine) => machine.store && machine.indexed && !partCopyOf(machine, kind).on)
    .map(({ ref, name }) => (
      <p key={ref} data-fleet-unsynced={kind} className="m-0 flex-none px-4 py-2 text-ui-sm text-fg-muted">
        {`${name} does not sync its ${kind}s to Fleet, so they are not here or in the icon’s count.`}
      </p>
    ));
}
