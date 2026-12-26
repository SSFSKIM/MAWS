// Another machine's lane B session in this window (P5 O7 M2, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The
// record", "The capability list"; Interfaces §K). A lane B session runs under its own machine's daemon; this app reaches it
// over that machine's RL2 link, through main's remote lane B adapter (src/main/lane-b/), which turns the session's stream
// into the events a local session's pane already reads (its record, statuses, queue, catalogue, attention and event
// batches) and says the rest as `remote.session`: the link as this device sees it, the stream's state, every control with
// the remote overlay, and why none acts when one reason closes them all. This store keeps the latest `remote.session` per
// address (fed by `connectShell`, `ipc/events.ts`), and the sends on their way to each session (the composer's "Sending to
// <machine>…"), those main is still asking the machine about among them (RW6, ../composer/editor/unsettled.ts).
//
// A session is lane B on another machine when main says a `remote.session` for it, or when its machine is one the org
// rows cover (the RL2 roster: a socket-linked profile's sessions take the manager's path, as local ones do) and the rows
// don't list it as lane A (O9's). A session this app resumed or spawned there may be listed later, so not being listed
// doesn't make it lane A.
//
// RW4: also main's `remote.view` per session of either lane: whether what this window shows of it is known to be its
// machine's now (RemoteViewSchema, src/shared/ipc/schema/remote.ts; what it means in words, @shared/machine/view-words).
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { EventPayload } from '@shared/ipc/schema';
import type { RemoteLinkState, RemoteSession, RemoteView } from '@shared/ipc/schema/remote';
import { isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { ComposerDoc } from '../composer/editor/doc';
import { ipc } from '../ipc/client';
import { useMachines } from '../stores/machines';
import { machineName } from '../stores/org-projects';
import { useSessions, type SessionsState } from '../stores/sessions';

/** RW6: a composer's message main is still asking the session's machine about, and main's words for it. */
export interface UnsettledSend {
  doc: ComposerDoc;
  words: string;
}

export interface RemoteLaneBStore {
  states: ReadonlyMap<AppSessionId, RemoteSession>;
  sending: ReadonlyMap<AppSessionId, number>; // the sends on their way, per session
  unsettled: ReadonlyMap<AppSessionId, readonly UnsettledSend[]>; // RW6: of those, the composer's that main is still asking about
  // P5 O7 M5c: each machine's link as the latest `remote.session` of any of its sessions said it (one link per machine, so
  // its member's rights are the machine's, whichever session carried them); absent: none heard yet
  links: ReadonlyMap<MachineRef, RemoteLinkState>;
  // RW4: by session; a terminal session's by the watch it is of, `watches` naming this window's own (every window hears all)
  views: ReadonlyMap<string, RemoteView>;
  watches: ReadonlyMap<AppSessionId, string>;
}

const empty = (): RemoteLaneBStore => ({ states: new Map(), sending: new Map(), unsettled: new Map(), links: new Map(), views: new Map(), watches: new Map() });

export const useRemoteLaneB = create<RemoteLaneBStore>()(empty);

export function resetRemoteLaneBStore(): void {
  useRemoteLaneB.setState(empty());
}

export function applyRemoteSession(state: RemoteSession): void {
  useRemoteLaneB.setState((s) => ({ states: new Map(s.states).set(state.address, state), ...(isAddress(state.address) && { links: new Map(s.links).set(machineOf(state.address), state.link) }) }));
}

/** RW4: main's word on a session's view; null once main let it go. */
export function applyRemoteView({ appSessionId, watch, view }: EventPayload<'remote.view'>): void {
  useRemoteLaneB.setState((s) => {
    const views = new Map(s.views);
    if (view === null) views.delete(watch ?? appSessionId);
    else views.set(watch ?? appSessionId, view);
    return { views };
  });
}
/** RW4: the watch this window draws a terminal session from, null once it has none (../lane-a/watches.ts). */
export function noteWatch(appSessionId: AppSessionId, watch: string | null): void {
  if ((useRemoteLaneB.getState().watches.get(appSessionId) ?? null) === watch) return;
  useRemoteLaneB.setState((s) => {
    const watches = new Map(s.watches);
    if (watch === null) watches.delete(appSessionId);
    else watches.set(appSessionId, watch);
    return { watches };
  });
}
const viewIn = (s: RemoteLaneBStore, appSessionId: AppSessionId): RemoteView | null => s.views.get(s.watches.get(appSessionId) ?? appSessionId) ?? null;
export const remoteViewOf = (appSessionId: AppSessionId): RemoteView | null => viewIn(useRemoteLaneB.getState(), appSessionId);
export const useRemoteView = (appSessionId: AppSessionId): RemoteView | null => useRemoteLaneB((s) => viewIn(s, appSessionId));

export const remoteLaneBStateOf = (appSessionId: AppSessionId): RemoteSession | null => useRemoteLaneB.getState().states.get(appSessionId) ?? null;
export const useRemoteLaneBState = (appSessionId: AppSessionId): RemoteSession | null => useRemoteLaneB((s) => s.states.get(appSessionId) ?? null);

// The overlay rule (M2): a link down closes nothing, its acts held for a minute (A4), so the status this page last heard
// for a session main still holds stays through the link's drop, for Stop and Esc to reach its turn; main says when it
// forgot the status itself: the stream idle (released) or ended.
export const holdsRemoteStatus = (state: RemoteSession): boolean => state.stream !== 'idle' && state.stream !== 'ended';
export const keepsRemoteStatus = (appSessionId: AppSessionId): boolean => {
  const state = remoteLaneBStateOf(appSessionId);
  return state !== null && holdsRemoteStatus(state);
};

/** A send on its way to the session; the returned function ends it (once). */
export function beginRemoteSend(appSessionId: AppSessionId): () => void {
  const change = (by: number) =>
    useRemoteLaneB.setState((s) => {
      const sending = new Map(s.sending);
      const count = (sending.get(appSessionId) ?? 0) + by;
      if (count > 0) sending.set(appSessionId, count);
      else sending.delete(appSessionId);
      return { sending };
    });
  change(1);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    change(-1);
  };
}

/** How many sends are on their way to the session. */
export const useRemoteSending = (appSessionId: AppSessionId): number => useRemoteLaneB((s) => s.sending.get(appSessionId) ?? 0);

type Rows = Pick<SessionsState, 'listed' | 'listedMachines'>;

function remoteLaneBIn(rows: Rows, states: RemoteLaneBStore['states'], appSessionId: AppSessionId, local: string): boolean {
  if (!isAddress(appSessionId)) return false; // an id no machine is named in (a fixture's, a harness's) is no other machine's
  const machine = machineOf(appSessionId);
  if (machine === local) return false;
  if (states.has(appSessionId)) return true;
  return rows.listedMachines.has(machine) && rows.listed.get(appSessionId)?.lane !== 'A';
}

// A session on another machine this app reaches over RL2, whichever lane (P5 O7 M8): lane B's, or a lane A session of a
// machine the org rows cover, whose adapter takes only `laneA.*` (main/lane-a/remote.ts `routeLaneA`), so every other
// command reaches the machine as a lane B session's does. A socket-linked machine's sessions take the manager's path.
function overRl2In(rows: Rows, states: RemoteLaneBStore['states'], appSessionId: AppSessionId, local: string): boolean {
  if (!isAddress(appSessionId) || machineOf(appSessionId) === local) return false;
  return states.has(appSessionId) || rows.listedMachines.has(machineOf(appSessionId));
}

export const isOverRl2 = (appSessionId: AppSessionId): boolean => overRl2In(useSessions.getState(), useRemoteLaneB.getState().states, appSessionId, ipc.localMachine);

export function useIsOverRl2(appSessionId: AppSessionId): boolean {
  const states = useRemoteLaneB((s) => s.states);
  return useSessions((s) => overRl2In(s, states, appSessionId, ipc.localMachine));
}

export const isRemoteLaneB = (appSessionId: AppSessionId): boolean =>
  remoteLaneBIn(useSessions.getState(), useRemoteLaneB.getState().states, appSessionId, ipc.localMachine);

export function useIsRemoteLaneB(appSessionId: AppSessionId): boolean {
  const states = useRemoteLaneB((s) => s.states);
  return useSessions((s) => remoteLaneBIn(s, states, appSessionId, ipc.localMachine));
}

// P5 O7 M4 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M4's At its end): what acts on this Mac's own
// desktop for a session's file (Reveal in Finder, Open externally) is not offered for a lane B session on another
// machine, where it would act on that machine's desktop (M5 routes it if a reader appears). The control stays, greyed,
// saying where the file is: the machine's name, or null where the control acts.
export const ELSEWHERE_WORDS = {
  on: (machine: string) => `on ${machine}`,
  title: (machine: string) => `This file is on ${machine}, not on this Mac`,
} as const;

export function useElsewhereMachine(appSessionId: AppSessionId | null): string | null {
  const states = useRemoteLaneB((s) => s.states);
  const remote = useSessions((s) => appSessionId !== null && remoteLaneBIn(s, states, appSessionId, ipc.localMachine));
  const name = useMachines((s) => (appSessionId === null || !isAddress(appSessionId) ? null : machineName(s.machines, machineOf(appSessionId), ipc.localMachine)));
  return remote ? name : null;
}
