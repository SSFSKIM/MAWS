// The machines this app reaches, as main's connection manager reports them (P5 O6 M4,
// docs/doperpowers/plans/2026-10-27-p5-o6-machine-dimension.md, "`useMachines`"; OX2). Fed by `connectShell`
// (`ipc/events.ts`) from `machines.list` and `machines.changed`, each the whole list, the local machine first.
//
// - A machine whose state is not `up` is offline. Its records, digests and attention stay as last known; its statuses
//   are forgotten, since a down link took its host along (E10's rule).
// - A machine is loaded once its first snapshot of this run is in. A new generation of its link keeps it loaded, since
//   its records are still shown.
// - The roster is the list itself: not yet read, answered (a `machines.list` answer or any `machines.changed`), or
//   failed. Only an answered roster says a machine is no longer configured; the layout keeps every other machine's tabs
//   until one has (`stores/layout.ts`'s hydration).
// - RW4: a machine an answered roster named and a later one no longer does has left; its name is kept for the tabs that
//   still stand on it (../lane-b/access.ts).
import { create } from 'zustand';
import type { IpcError } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { nameMachines } from '../ipc/busy';

export type Roster = 'unread' | 'answered' | 'failed';

export interface MachinesStore {
  roster: Roster;
  whole: boolean; // RW10 G1: an answered roster names the org's machines too; at a start main can answer before it has read them
  machines: Map<MachineRef, MachineState>;
  loaded: ReadonlySet<MachineRef>; // the machines whose first snapshot of this run is in
  named: ReadonlyMap<MachineRef, number>; // when a roster of this run first named each it names
  left: ReadonlyMap<MachineRef, string>; // RW4: those the roster named in this run and no longer does, by their last name
  applyRoster(machines: MachineState[], reading?: true): void;
  rosterFailed(): void; // a failed `machines.list`; an answer already had stands
  setLoaded(machine: MachineRef): void;
}

export function createMachinesStore() {
  return create<MachinesStore>()((set, get) => ({
    roster: 'unread',
    whole: false,
    machines: new Map(),
    loaded: new Set(),
    named: new Map(),
    left: new Map(),
    applyRoster(machines, reading) {
      const next = new Map(machines.map((m) => [m.ref, m]));
      const known: [MachineRef, string][] = [...get().left, ...[...get().machines.values()].map((m): [MachineRef, string] => [m.ref, m.name])];
      const named = new Map([...next.keys()].map((ref) => [ref, get().named.get(ref) ?? Date.now()]));
      set({ roster: 'answered', whole: reading !== true, machines: next, named, left: new Map(known.filter(([ref]) => !next.has(ref))) });
    },
    rosterFailed() {
      if (get().roster === 'unread') set({ roster: 'failed' });
    },
    setLoaded(machine) {
      if (!get().loaded.has(machine)) set({ loaded: new Set([...get().loaded, machine]) });
    },
  }));
}

export const useMachines = createMachinesStore();
nameMachines((machine) => useMachines.getState().machines.get(machine)?.name ?? null);

/** One of the person's other machines, as a menu lists them: not this Mac, nor another profile's own socket. */
export const isListed = ({ local, carrier }: MachineState): boolean => !local && carrier !== 'socket';

// A remote read can lose its channel before machines.changed reaches this window. That comes back as
// host_unavailable; a timeout alone on a live link doesn't say the link was cut. A refusal (including removal)
// is an answer, never a reason to keep showing bytes the machine no longer gives us.
export function readLostLink(machine: MachineRef, error: IpcError): boolean {
  const remote = useMachines.getState().machines.get(machine);
  if (!remote || !isListed(remote) || remote.refusal === 'removed' || error.issues != null) return false;
  return error.code === 'host_unavailable' || (error.code === 'timeout' && remote.state !== 'up');
}

// A reader with no live watch gets no feed invalidation. Retry when the machine comes back. If the roster
// still says up, the channel can be in main's two-second grace (no generation change), or already back
// before the lost answer got here. Give the grace time to pass, then check the roster again.
export function whenLinkReturns(machine: MachineRef, retry: () => void): () => void {
  const first = useMachines.getState().machines.get(machine);
  const timer = first?.state === 'up' ? setTimeout(() => check(), 2500) : undefined;
  const stop = () => {
    clearTimeout(timer);
    off();
  };
  const check = (previous?: MachineState) => {
    const now = useMachines.getState().machines.get(machine);
    if (!now || now.refusal === 'removed') return stop();
    if (now.state !== 'up' || (previous?.state === 'up' && previous.generation === now.generation)) return;
    stop();
    retry();
  };
  const off = useMachines.subscribe((_, before) => check(before.machines.get(machine)));
  return stop;
}

// Offline: a machine the roster lists whose link is not up. A machine the roster does not name is not said to be.
export function selectOffline(state: Pick<MachinesStore, 'machines'>, machine: MachineRef): boolean {
  const entry = state.machines.get(machine);
  return entry !== undefined && entry.state !== 'up';
}
