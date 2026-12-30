// Whether access to a session on another machine was taken away (RW4, docs/doperpowers/specs/2026-12-24-rw4-remote-
// runtime-design.md, *One owner above the link*), and the words its tabs say in the place of its content until it is back.
// Main says it of one session (`remote.view`, `removed`) and refuses every read of it from then on, one on its way
// included (src/main/lane-b/remote.ts); the roster says it of a whole machine: it refuses this Mac (`refusal`), or left
// the list (this Mac signed out, was removed, or changed its enrollment). What was read of it goes at once
// (./access-forget.ts).
import type { AppSessionId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { useHubAccess, type OrgStanding } from '../stores/hub-access';
import { useMachines } from '../stores/machines';
import { machineName } from '../stores/org-projects';
import { useRemoteLaneB, type RemoteLaneBStore } from './remote-session';

export const GONE_WORDS = {
  device: (machine: string) => `This Mac is no longer allowed on ${machine}`,
  session: (machine: string) => `${machine} no longer lets you open this session`,
  signedOut: 'This Mac is signed out. Sign in to open this session',
  removed: 'This Mac was removed from the org',
  left: (machine: string) => `${machine} is no longer one of your machines`,
} as const;

type Machines = ReturnType<typeof useMachines.getState>;
export function machineGone(machines: Machines, standing: OrgStanding | null, machine: MachineRef): string | null {
  const left = machines.left.get(machine);
  if (left !== undefined) return standing === 'signed-out' ? GONE_WORDS.signedOut : standing === 'removed' ? GONE_WORDS.removed : GONE_WORDS.left(left);
  return machines.machines.get(machine)?.refusal === 'removed' ? GONE_WORDS.device(machineName(machines.machines, machine, ipc.localMachine)) : null;
}

function goneIn(machines: Machines, views: RemoteLaneBStore['views'], standing: OrgStanding | null, appSessionId: AppSessionId | null): string | null {
  if (appSessionId === null || !isAddress(appSessionId)) return null;
  const machine = machineOf(appSessionId);
  if (machine === ipc.localMachine) return null;
  const whole = machineGone(machines, standing, machine);
  if (whole !== null) return whole;
  return views.get(appSessionId)?.reason === 'removed' ? GONE_WORDS.session(machineName(machines.machines, machine, ipc.localMachine)) : null;
}

/** RW11 H3: whether the session's machine is none of the person's any more, on a Mac that is still theirs: what they wrote for it is shown. */
export const useMachineLeft = (appSessionId: AppSessionId): boolean => {
  const mine = useHubAccess((s) => s.standing !== 'signed-out' && s.standing !== 'removed');
  return useMachines((s) => mine && isAddress(appSessionId) && s.left.has(machineOf(appSessionId)));
};

/** Why nothing of the session may be shown here any more, in the words its tabs say in its place; null while it may. */
export const accessGone = (appSessionId: AppSessionId | null): string | null =>
  goneIn(useMachines.getState(), useRemoteLaneB.getState().views, useHubAccess.getState().standing, appSessionId);

export function useAccessGone(appSessionId: AppSessionId | null): string | null {
  const views = useRemoteLaneB((s) => s.views);
  const standing = useHubAccess((s) => s.standing);
  return useMachines((s) => goneIn(s, views, standing, appSessionId));
}
