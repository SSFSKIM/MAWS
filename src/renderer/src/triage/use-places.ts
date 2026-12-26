// What a surface reads of the places (./places.ts), holding still while it is not on screen (`useWhileShown`).
import { useMemo, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { readable, useWhileShown } from '../app/shown';
import { ipc } from '../ipc/client';
import { projectLabels } from '../sidebar/project-labels';
import { useMachines } from '../stores/machines';
import { machineName, primaryCheckout, type RowKey } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { arrangedAlike, groupName } from './groups';
import { placesStore, selectFiling, type Filing, type GroupKey, type Listing, type Places } from './places';
import { useTriage } from './store';

const sessionsStore = readable(useSessions);
const triageStore = readable(useTriage);

/**
 * Every session's, for lists that arrange and count them. The map stands while no session would move in a list or be
 * counted otherwise, so what a running session writes draws no list again; its last activity in it is then as old as the
 * map. `byActivity`, for lists that order what runs by that too: the map is as the sessions are now.
 */
export function usePlaces(byActivity: boolean): ReadonlyMap<AppSessionId, Listing> {
  const [steady] = useState(steadyPlaces);
  return useWhileShown(placesStore, (places) => (byActivity ? places.of : steady(places)));
}
function steadyPlaces(): (places: Places) => Places['of'] {
  let last: { of: Places['of']; out: Places['of'] } | null = null;
  return ({ of }) => {
    if (last?.of === of) return last.out;
    let same = last !== null && last.out.size === of.size;
    if (same) {
      for (const [id, listing] of of) {
        const was = last!.out.get(id);
        if (was !== undefined && arrangedAlike(was, listing)) continue;
        same = false;
        break;
      }
    }
    last = { of, out: same ? last!.out : of };
    return last.out;
  };
}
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
 * Draw the row's own mark and age from `useListing`, not from `arranged`.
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
