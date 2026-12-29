// Which machine an addressed row stands for, as the page marks it (P5 O6 M5; P5 Decision Log 28's T1, T2 and T5): its
// name, whether it is this machine (whose rows look as they did before machines), and whether it is offline, with when
// it entered that state. Read by the sidebar's session rows and hover cards and by the main area's session tabs.
// P5 O7 M2 (A2, P5 Decision Log 108): how this app reaches it (`carrier`) and the verdict holding its link down
// (`refusal`): a machine that removed this device greys its rows with "This Mac is no longer allowed on <name>" in place
// of "machine offline". Neither the chip nor a row's hover shows the carrier (the word cut, W70, took it from the hover).
// The UX wave, U9 (O-39; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, Interfaces §7): the link's phase,
// derived here from the roster entry, keeps "is the link up" and "what do we say" apart. `offline` is the display answer
// (the offline or removed phase), so every reader that greys or words by it reads a machine that connects, or reconnects
// within the minute an act is held, as not offline; `selectOffline` (stores/machines.ts) keeps "not up", which decides
// whether a command can go now.
// RW4 (docs/doperpowers/specs/2026-12-24-rw4-remote-runtime-design.md, *Reasons a person can act on*): `words`, what the
// tabs, cards and lists say while the link is not up, which names what is known to keep it down: this Mac's own network,
// a machine this build can't talk to, the hub's refusal of this Mac. Only what the side that knows said is stated as
// fact; with nothing known they say what was tried.
import { useSyncExternalStore } from 'react';
import { formatAgo } from '@shared/app/date-format';
import type { AppSessionId } from '@shared/graph/ids';
import type { LinkPhase } from '@shared/ipc/remote-unavailable';
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { phaseOf, showsOffline } from '@shared/machine/link-phase';
import { REMOTE_ACT_PENDING_MS } from '@shared/machine/remote-pending';
import { ipc } from '../ipc/client';
import { useHubAccess, type HubAccess } from '../stores/hub-access';
import { useMachines, type MachinesStore } from '../stores/machines';
import { machineName } from '../stores/org-projects';

export interface MachineMark {
  machine: MachineRef;
  local: boolean;
  name: string;
  offline: boolean; // the UX wave, U9: its phase is offline or removed (greyed, "offline" in the chip's place)
  phase: LinkPhase; // the UX wave, U9: O-39's phase
  since: string | null; // when its link entered its state, as the roster says; null before the roster names it
  carrier: 'socket' | 'direct' | 'relay' | null; // P5 O7 M2: how main reaches it while up; null for this machine or none said
  refusal: string | null; // P5 O7 M2: the permanent verdict holding an RL2 link down (`removed`: the machine removed this device)
  words: string | null; // RW4: the phase's words with what is known to keep the link down; null while it is up
}

/** RW4: what is known, on this side, to keep a machine's link down. */
export interface LinkWhy {
  here: boolean; // this Mac has no network
  incompatible: boolean; // the machine last answered in a protocol this build doesn't speak (MachineState's `incompatible`)
  hub: HubAccess | null; // the hub's word to this Mac, whose relay is the machine's other route; null for a machine it doesn't carry
}
const NOTHING_KNOWN: LinkWhy = { here: false, incompatible: false, hub: null };

/** O-39's words for a phase; null for up. */
export function phaseWords(phase: LinkPhase, machine: string, why: LinkWhy = NOTHING_KNOWN): string | null {
  if (phase === 'up') return null;
  if (phase !== 'removed') {
    if (why.here) return 'This Mac is offline';
    if (why.incompatible) return `Connecting to ${machine} got an answer this MAWS can’t read. MAWS may need an update on one of the two Macs`;
  }
  switch (phase) {
    case 'connecting':
      return `Connecting to ${machine}…`;
    case 'reconnecting':
      return `Reconnecting to ${machine}…`;
    case 'offline':
      if (why.hub === 'expired') return `${machine} doesn’t answer directly, and this Mac’s hub sign-in has expired. Sign in again in Settings`;
      if (why.hub === 'denied') return `${machine} doesn’t answer directly, and the hub no longer admits this account`;
      if (why.hub === 'unreachable') return `Neither ${machine} nor the hub answers`;
      return `${machine} doesn’t answer`; // what was tried: whether the machine is on, nobody here knows
    case 'removed':
      return removedWords(machine);
  }
}

// O-39's table is one rule for main and the window (the Decision Log's ruling of 2026-11-13): it lives under src/shared/
export { phaseOf };

/** The display answer for one machine at `now`: greyed, "offline" in its chip's place. */
export const selectShownOffline = (state: Pick<MachinesStore, 'machines'>, machine: MachineRef, now: number): boolean => showsOffline(phaseOf(state.machines.get(machine), now));

/** The phase now, for an act's handler (a render follows `useLinkPhase`). */
export const linkPhaseNow = (machine: MachineRef): LinkPhase => phaseOf(useMachines.getState().machines.get(machine), Date.now());

// The phase clock: the time phases are read at. Only a reconnecting machine's phase changes with time alone, at its
// `since` plus the minute, so the clock moves only then, by one timer armed for the earliest such moment while anything
// reads it (no tick), and armed again at each roster change. A link that goes down after the clock last moved has its
// `since` after it, so it reads reconnecting until its own timer moves the clock.
let clock = Date.now();
const readers = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let offRoster: (() => void) | null = null;

function arm(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  let next: number | null = null;
  for (const entry of useMachines.getState().machines.values()) {
    if (phaseOf(entry, clock) !== 'reconnecting') continue;
    const at = Date.parse(entry.since) + REMOTE_ACT_PENDING_MS;
    next = next === null ? at : Math.min(next, at);
  }
  if (next === null) return;
  timer = setTimeout(() => {
    timer = null;
    clock = Date.now();
    arm();
    readers.forEach((reader) => reader());
  }, Math.max(0, next - Date.now()));
}

function subscribe(reader: () => void): () => void {
  readers.add(reader);
  if (readers.size === 1) {
    clock = Date.now();
    offRoster = useMachines.subscribe(arm);
    arm();
  }
  return () => {
    readers.delete(reader);
    if (readers.size > 0) return;
    offRoster?.();
    offRoster = null;
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
}

/** The phase clock, for a render that reads phases from the roster itself (`selectShownOffline`). */
export const usePhaseClock = (): number => useSyncExternalStore(subscribe, () => clock);

/** Whether a session's machine is out of reach, as its rows and tabs are greyed by. */
export function useShownOffline(appSessionId: AppSessionId | null): boolean {
  const now = usePhaseClock(); // the UX wave, U9 (O-39): greyed only in the offline and removed phases
  return useMachines((s) => appSessionId !== null && selectShownOffline(s, machineOf(appSessionId), now));
}

/** The machine's phase, followed in a render. */
export function useLinkPhase(machine: MachineRef): LinkPhase {
  const now = usePhaseClock();
  return useMachines((s) => phaseOf(s.machines.get(machine), now));
}

const whyOf = (state: Pick<MachinesStore, 'machines'>, machine: MachineRef, hub: HubAccess | null): LinkWhy => {
  const entry = state.machines.get(machine);
  // a machine another profile's socket reaches has no owner (MachineState) and no hub between
  return { here: !navigator.onLine, incompatible: entry?.incompatible === true, hub: entry?.owner === undefined ? null : hub };
};
const online = (heard: () => void): (() => void) => {
  for (const event of ['online', 'offline']) window.addEventListener(event, heard);
  return () => {
    for (const event of ['online', 'offline']) window.removeEventListener(event, heard);
  };
};

/** What is said now of the machine's link, outside a render; null while it is up. */
export const linkWordsNow = (machine: MachineRef, name: string): string | null =>
  phaseWords(linkPhaseNow(machine), name, whyOf(useMachines.getState(), machine, useHubAccess.getState().access));

/** The same, followed in a render. */
export function useLinkWords(machine: MachineRef, name: string): string | null {
  const phase = useLinkPhase(machine);
  const hub = useHubAccess((s) => s.access);
  useSyncExternalStore(online, () => navigator.onLine);
  return useMachines((s) => phaseWords(phase, name, whyOf(s, machine, hub)));
}

/** `unknownName`: the name to give a machine the roster doesn't hold (P5 O8 M7b: the channel's own for it), else its ref. */
export function useMachineMark(address: string, unknownName?: string): MachineMark {
  const machine = machineOf(address);
  const local = ipc.localMachine;
  const name = useMachines((s) => (unknownName === undefined || s.machines.has(machine) ? machineName(s.machines, machine, local) : unknownName));
  const phase = useLinkPhase(machine);
  const since = useMachines((s) => s.machines.get(machine)?.since ?? null);
  const carrier = useMachines((s) => s.machines.get(machine)?.carrier ?? null);
  const refusal = useMachines((s) => s.machines.get(machine)?.refusal ?? null);
  const words = useLinkWords(machine, name);
  return { machine, local: machine === local, name, offline: showsOffline(phase), phase, since, carrier, refusal, words };
}

// T1 and T2: what a row says in its machine's place: "offline" for an offline machine's, `@<name>` for another
// machine's, nothing for this machine's while it is up.
export const machineChipText = (mark: MachineMark): string | null => (mark.offline ? 'offline' : mark.local ? null : `@${mark.name}`);
export const MACHINE_OFFLINE = 'machine offline'; // P5 §8's words for a greyed row

// P5 O7 M2: why a row is greyed, in its words: the machine removed this device, or it is offline.
export const removedWords = (name: string): string => `This Mac is no longer allowed on ${name}`;
export const greyWords = (mark: Pick<MachineMark, 'name' | 'refusal'>): string => (mark.refusal === 'removed' ? removedWords(mark.name) : MACHINE_OFFLINE);

/** When an offline machine was last seen: when its link went down, as the roster says; null where that is not known. */
export function lastSeen(since: string | null, now: number): string | null {
  const at = since === null ? Number.NaN : Date.parse(since);
  return Number.isFinite(at) ? `last seen ${formatAgo(Math.max(0, now - at), { narrow: true })}` : null;
}
