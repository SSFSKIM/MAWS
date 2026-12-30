// What the window knows of a session's machine when it draws a control (the UX wave, U9; docs/doperpowers/plans/2026-11-
// 12-ux-wave-U9-other-machines.md, Interfaces §3's `RemoteStanding`): its name, its link's phase (app/machine-mark.ts),
// the capabilities its endpoint listed and whether the signed-in member is one of its owners, as the roster says. Only a
// session reached over RL2 has one: this Mac's sessions and a socket-linked machine's take no offer, so nothing here
// closes their controls. M3 reads it for the composer's Send and Stop in the offline phase.
import { useMemo } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { disabledWords, type RemoteStanding } from '@shared/ipc/remote-unavailable';
import { isAddress, machineOf } from '@shared/machine/address';
import type { RemoteView } from '@shared/ipc/schema/remote';
import type { MachineRef } from '@shared/machine/ref';
import { keptWords } from '@shared/machine/view-words';
import { awayReasonNow, linkPhaseNow, useAwayReason, useLinkPhase } from '../app/machine-mark';
import { ipc } from '../ipc/client';
import { useSessions } from '../stores/sessions';
import { useMachines } from '../stores/machines';
import { machineName } from '../stores/org-projects';
import { isOverRl2, remoteViewOf, useIsOverRl2, useRemoteView } from './remote-session';

const NONE = '' as MachineRef; // an id that names no machine: no roster entry, so the phase reads up
const machineOfSession = (appSessionId: AppSessionId): MachineRef | null => (isAddress(appSessionId) ? machineOf(appSessionId) : null);

const nameOf = (machine: MachineRef): string => machineName(useMachines.getState().machines, machine, ipc.localMachine);

/** The session's machine's standing now, or null for a session not reached over RL2. */
export function remoteStandingOf(appSessionId: AppSessionId): RemoteStanding | null {
  const machine = machineOfSession(appSessionId);
  if (machine === null || !isOverRl2(appSessionId)) return null;
  const entry = useMachines.getState().machines.get(machine);
  return withKept({ machine: nameOf(machine), phase: linkPhaseNow(machine), capabilities: entry?.capabilities ?? null, owner: entry?.owner ?? null, shell: entry?.rights?.includes('shell'), admin: entry?.rights?.includes('machine-admin'), manages: useSessions.getState().listed.get(appSessionId)?.mine, away: awayReasonNow(machine, nameOf(machine)) }, remoteViewOf(appSessionId));
}

/** RW5: with why nothing acts on what the tab shows, while that is what was kept of the session. */
const withKept = (standing: RemoteStanding, view: RemoteView | null): RemoteStanding => {
  const kept = view === null ? null : keptWords(view, standing.machine, standing.phase === 'up', false);
  return kept === null ? standing : { ...standing, kept };
};

/** The same, followed in a render. */
export function useRemoteStanding(appSessionId: AppSessionId): RemoteStanding | null {
  const machine = machineOfSession(appSessionId);
  const remote = useIsOverRl2(appSessionId);
  const name = useMachines((s) => (machine === null ? '' : machineName(s.machines, machine, ipc.localMachine)));
  const phase = useLinkPhase(machine ?? NONE);
  const listed = useMachines((s) => (machine === null ? undefined : s.machines.get(machine)?.capabilities?.join('\n')));
  const owner = useMachines((s) => (machine === null ? null : (s.machines.get(machine)?.owner ?? null)));
  const rights = useMachines((s) => machine === null ? undefined : s.machines.get(machine)?.rights);
  const manages = useSessions((s) => s.listed.get(appSessionId)?.mine);
  const away = useAwayReason(machine ?? NONE, name);
  const view = useRemoteView(appSessionId);
  return useMemo(() => (remote && machine !== null ? withKept({ machine: name, phase, capabilities: listed === undefined ? null : listed.split('\n').filter(Boolean), owner, away, shell: rights?.includes('shell'), admin: rights?.includes('machine-admin'), manages }, view) : null), [remote, machine, name, phase, listed, owner, rights, manages, away, view]);
}

/**
 * RW6: whether the machine is so far out of reach that a message pressed now comes back at once, and its line offers to
 * have it wait. Until its offline phase an app session's Send is open as it is; a terminal's port takes nothing from the
 * moment the link is lost.
 */
export const outOfReach = (standing: RemoteStanding | null, terminal: boolean): boolean => standing?.phase === 'offline' || (terminal && standing?.phase === 'reconnecting');

/** UC-7.5's sentences for Send and Stop while the machine is offline, or (RW5) while the tab shows what was kept of the session; null otherwise, and with no standing. */
export function offlineActs(standing: RemoteStanding | null): { send: string; stop: string } | null {
  if (standing?.kept !== undefined && standing.phase === 'up') return { send: standing.kept, stop: standing.kept };
  if (standing?.phase !== 'offline') return null;
  return { send: disabledWords('session.send', standing) ?? '', stop: disabledWords('session.interrupt', standing) ?? '' };
}
