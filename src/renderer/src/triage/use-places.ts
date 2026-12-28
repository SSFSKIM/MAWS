// What a surface reads of the places (./places.ts), holding still while it is not on screen (`useWhileShown`).
import { useMemo, useState } from 'react';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import { readable, useWhileShown } from '../app/shown';
import { ipc } from '../ipc/client';
import { projectSuffixes } from '../sidebar/project-labels';
import { useMachines } from '../stores/machines';
import { machineName, primaryCheckout, type RowKey } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { arrangedAlike, folderName, groupName } from './groups';
import { isFolderGroup, placesStore, selectFiling, type Filing, type GroupKey, type Listing, type Places } from './places';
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

// The folders of no project that sessions stand under, as one string: the same one until one comes or goes
const loose = new WeakMap<Places['of'], string>();
const looseIn = ({ of }: Places): string => {
  let folders = loose.get(of);
  if (folders === undefined) loose.set(of, (folders = [...new Set([...of.values()].flatMap(({ group }) => (isFolderGroup(group) ? [group] : [])))].sort().join('\n')));
  return folders;
};

/** A group's name, and what tells it from another of the same name: the folder it is in, null for the only one. */
export interface GroupLabel { name: string; apart: string | null }
export function useGroupLabels(): (key: GroupKey) => GroupLabel {
  const filing = useFiling();
  const folders = useWhileShown(placesStore, looseIn);
  const machines = useMachines((s) => s.machines);
  return useMemo(() => {
    const local = ipc.localMachine;
    const primaries = [...filing.all].flatMap((key) => {
      const checkout = primaryCheckout(filing.index, key, local);
      return checkout === null ? [] : [{ key, project: { ...checkout, name: filing.index.orgs.get(key)?.name ?? checkout.name } }];
    });
    const others = folders === '' ? [] : folders.split('\n').map((key) => ({ key, project: { id: key as ProjectId, name: folderName(key as GroupKey), directory: key.slice('folder:'.length) } }));
    const all = [...primaries, ...others];
    const suffixes = projectSuffixes(all.map(({ project }) => project));
    // one folder on two Macs has no part of its path to tell it by
    const macOf = ({ id, name, directory }: (typeof all)[number]['project']): string | null =>
      all.some(({ project }) => project.id !== id && project.name === name && project.directory === directory) ? machineName(machines, isAddress(id) ? machineOf(id) : local, local) : null;
    const apart = new Map<string, string | null>(all.map(({ key, project }) => [key, [suffixes.get(project.id), macOf(project)].filter(Boolean).join(' · ') || null]));
    const names = new Map<string, string>(primaries.map(({ key, project }) => [key, project.name]));
    return (key) => ({
      name: groupName(key, {
        projectName: (of) => names.get(of) ?? filing.index.orgs.get(of as RowKey)?.name ?? null,
        machineName: (machine) => machineName(machines, machine, local),
      }),
      apart: apart.get(key) ?? null,
    });
  }, [filing, folders, machines]);
}

/** The same in one string, for a line that has room for no more. */
export function useGroupNames(): (key: GroupKey) => string {
  const label = useGroupLabels();
  return useMemo(() => (key) => {
    const { name, apart } = label(key);
    return apart === null ? name : `${name} · ${apart}`;
  }, [label]);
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
