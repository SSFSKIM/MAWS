// What a surface reads of the places (./places.ts), holding still while it is not on screen (`useWhileShown`).
import { useMemo, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { readable, useWhileShown } from '../app/shown';
import { ipc } from '../ipc/client';
import { projectLabels } from '../sidebar/project-labels';
import { useMachines } from '../stores/machines';
import { machineName, primaryCheckout, type RowKey } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { groupName } from './groups';
import { placesStore, selectFiling, type Filing, type GroupKey, type Listing } from './places';
import { useTriage } from './store';

const sessionsStore = readable(useSessions);
const triageStore = readable(useTriage);

export const usePlaces = (): ReadonlyMap<AppSessionId, Listing> => useWhileShown(placesStore, (places) => places.of);
/** One session's; undefined for an archived one, or one this window does not know. */
export const useListing = (id: AppSessionId): Listing | undefined => useWhileShown(placesStore, (places) => places.of.get(id));

/** The projects as every list treats them. */
export function useFiling(): Filing {
  const gone = useWhileShown(triageStore, (s) => s.gone);
  return useWhileShown(sessionsStore, (s) => selectFiling(s, gone));
}

/** A group's name, two projects of one name told apart by their folders. */
export function useGroupNames(): (key: GroupKey) => string {
  const filing = useFiling();
  const machines = useMachines((s) => s.machines);
  return useMemo(() => {
    const local = ipc.localMachine;
    const primaries = [...filing.all].flatMap((key) => {
      const checkout = primaryCheckout(filing.index, key, local);
      return checkout === null ? [] : [{ key, project: { ...checkout, name: filing.index.orgs.get(key)?.name ?? checkout.name } }];
    });
    const labels = projectLabels(primaries.map(({ project }) => project));
    const names = new Map<string, string>(primaries.map(({ key, project }) => [key, labels.get(project.id)!]));
    return (key) =>
      groupName(key, {
        projectName: (of) => names.get(of) ?? filing.index.orgs.get(of as RowKey)?.name ?? null,
        machineName: (machine) => machineName(machines, machine, local),
      });
  }, [filing, machines]);
}

/**
 * A row acted on from the keyboard stays in its place, drawn in its new state, until the focus or the pointer leaves it
 * (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar"): a second `⌃X` then means the same
 * session, never the next one. `arranged` is what a list arranges its rows by: the places, with the row's old one.
 * Draw the row's own mark and age from `usePlaces` or `useListing`, not from `arranged`.
 */
export function useStay(of: ReadonlyMap<AppSessionId, Listing>): { arranged: ReadonlyMap<AppSessionId, Listing>; staying: AppSessionId | null; stay(id: AppSessionId): void; release(): void } {
  const [kept, setKept] = useState<Listing | null>(null);
  const arranged = useMemo(() => (kept === null || !of.has(kept.id) ? of : new Map(of).set(kept.id, kept)), [of, kept]);
  return {
    arranged,
    staying: kept?.id ?? null,
    stay: (id) => setKept((was) => (was?.id === id ? was : (of.get(id) ?? null))),
    release: () => setKept(null),
  };
}
