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
import type { MachineState } from '@shared/ipc/schema/machines';
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { awayReason, doingOf, linkFault, linkingWords, removedWords, silentWords, UNDER_WAY_MS, type HubAccess, type LinkWhy } from '@shared/machine/condition';
import { lastWord, phaseOf, showsOffline } from '@shared/machine/link-phase';
import { REMOTE_ACT_PENDING_MS } from '@shared/machine/remote-pending';
import { ipc } from '../ipc/client';
import { useHubAccess } from '../stores/hub-access';
import { useMachines, type MachinesStore } from '../stores/machines';
import { machineName } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';

export interface MachineMark {
  machine: MachineRef;
  local: boolean;
  name: string;
  offline: boolean; // the UX wave, U9: its phase is offline or removed (greyed, the short words in the chip's place)
  phase: LinkPhase; // the UX wave, U9: O-39's phase
  since: string | null; // when it was last heard from, where that is known and it is away now (link-phase.ts's `lastWord`)
  carrier: 'socket' | 'direct' | 'relay' | null; // P5 O7 M2: how main reaches it while up; null for this machine or none said
  refusal: string | null; // P5 O7 M2: the permanent verdict holding an RL2 link down (`removed`: the machine removed this device)
  words: string | null; // RW4: the phase's words with what is known to keep the link down; null while it is up
  short: string | null; // RW11 H1: the same for a row that names the machine already; null too for what is this Mac's own fault
}

/** O-39's words for a phase, with RW4's reasons, as @shared/machine/condition words them; null for up. */
export const phaseWords = (phase: LinkPhase, machine: string, why?: LinkWhy): string | null => linkFault(phase, machine, why)?.words ?? linkingWords(phase, machine, why?.doing);

// O-39's table is one rule for main and the window (the Decision Log's ruling of 2026-11-13): it lives under src/shared/
export { phaseOf };

/** The display answer for one machine at `now`: greyed, the short words in its chip's place. */
export const selectShownOffline = (state: Pick<MachinesStore, 'machines'>, machine: MachineRef, now: number): boolean => showsOffline(phaseOf(state.machines.get(machine), now));

/** The phase now, for an act's handler (a render follows `useLinkPhase`). */
export const linkPhaseNow = (machine: MachineRef): LinkPhase => phaseOf(useMachines.getState().machines.get(machine), Date.now());

// The phase clock: the time phases are read at. Two things change with time alone: a reconnecting machine's phase, at its
// `since` plus the minute, and a restart or an update that is told as under way (RW11 H5), at its end. So the clock moves only then, by
// one timer armed for the earliest such moment while anything reads it (no tick), and armed again at each roster change. A link that goes down after the clock last moved has its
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
    const began = [...(entry.pressed ?? []).map(({ at }) => at), ...(entry.upkeep?.quiet == null ? [] : [entry.upkeep.quiet])];
    const moves = began.map((at) => Date.parse(at) + UNDER_WAY_MS).filter((at) => at > clock);
    if (phaseOf(entry, clock) === 'reconnecting') moves.push(Date.parse(entry.since) + REMOTE_ACT_PENDING_MS);
    for (const at of moves) next = next === null ? at : Math.min(next, at);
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

export const whyOf = (state: Pick<MachinesStore, 'machines'>, machine: MachineRef, hub: HubAccess | null): LinkWhy => {
  const entry = state.machines.get(machine);
  // a machine another profile's socket reaches has no owner (MachineState) and no hub between
  return { here: !navigator.onLine, incompatible: entry?.incompatible === true, hub: entry?.owner === undefined ? null : hub, doing: entry === undefined ? null : doingOf(entry, Date.now()) };
};
export const online = (heard: () => void): (() => void) => {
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

/** Why the machine is away, as the reason within another sentence (`awayReason`), followed in a render; undefined while it isn't. */
export function useAwayReason(machine: MachineRef, name: string): string | undefined {
  const phase = useLinkPhase(machine);
  const hub = useHubAccess((s) => s.access);
  useSyncExternalStore(online, () => navigator.onLine);
  return useMachines((s) => (showsOffline(phase) ? awayReason(phase, name, whyOf(s, machine, hub)) : undefined));
}
/** The same, outside a render. */
export const awayReasonNow = (machine: MachineRef, name: string): string | undefined => {
  const phase = linkPhaseNow(machine);
  return showsOffline(phase) ? awayReason(phase, name, whyOf(useMachines.getState(), machine, useHubAccess.getState().access)) : undefined;
};

/**
 * Why something the machine had to answer came to nothing, for that sentence: what is being done to it from here, why it is
 * away, or that it doesn't answer. Unlike `awayReason` it has an answer whatever the link does by now.
 */
export const silentWordsNow = (machine: MachineRef, name: string): string => {
  const entry = useMachines.getState().machines.get(machine);
  return (entry === undefined ? null : doingOf(entry, Date.now()))?.words ?? awayReasonNow(machine, name) ?? silentWords(name);
};
/** The same, followed in a render. */
export function useSilentWords(machine: MachineRef, name: string): string {
  useLinkPhase(machine);
  useHubAccess((s) => s.access);
  useSyncExternalStore(online, () => navigator.onLine);
  return useMachines(() => silentWordsNow(machine, name));
}

/** When a machine that is away was last heard from, as an ISO time; null where nothing says, or it is up. */
export function lastHeard(entry: MachineState | undefined, seen: string | undefined): string | null {
  if (entry === undefined || entry.local || entry.state === 'up') return null;
  const at = Math.max(lastWord(entry, null, seen) ?? 0, Date.parse(entry.said?.heard?.at ?? '') || 0);
  return at === 0 ? null : new Date(at).toISOString();
}

/** `unknownName`: the name to give a machine the roster doesn't hold (P5 O8 M7b: the channel's own for it), else its ref. */
export function useMachineMark(address: string, unknownName?: string): MachineMark {
  const machine = machineOf(address);
  const local = ipc.localMachine;
  const name = useMachines((s) => (unknownName === undefined || s.machines.has(machine) ? machineName(s.machines, machine, local) : unknownName));
  const phase = useLinkPhase(machine);
  const seen = useSessions((s) => s.registry.seen[machine]);
  const since = useMachines((s) => lastHeard(s.machines.get(machine), seen));
  const carrier = useMachines((s) => s.machines.get(machine)?.carrier ?? null);
  const refusal = useMachines((s) => s.machines.get(machine)?.refusal ?? null);
  const words = useLinkWords(machine, name);
  const short = useMachines((s) => shortOf(s, machine, phase)); // `useLinkWords` follows this Mac's own network
  return { machine, local: machine === local, name, offline: showsOffline(phase), phase, since, carrier, refusal, words, short };
}

/** `rowWords`'s for the link alone: the machine's own short words, null while its link is up or on its way. */
export const shortOf = (state: Pick<MachinesStore, 'machines'>, machine: MachineRef, phase: LinkPhase): string | null => linkFault(phase, '', whyOf(state, machine, null))?.short ?? null;

export { removedWords };
export type { LinkWhy };
/** Why a row is greyed, in its words. */
export const greyWords = (mark: Pick<MachineMark, 'name' | 'words'>): string => mark.words ?? silentWords(mark.name);

/** When a machine that is away was last heard from, beside other words; null where that is not known. */
export function lastSeen(since: string | null, now: number): string | null {
  const at = since === null ? Number.NaN : Date.parse(since);
  if (!Number.isFinite(at)) return null;
  return now - at < 60_000 ? 'last heard from just now' : `last heard from ${formatAgo(now - at, { narrow: true })}`;
}
