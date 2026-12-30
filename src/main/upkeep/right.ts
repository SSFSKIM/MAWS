// Who may press for another machine's MAWS over SSH, and that the person here confirmed it (RW11 H5; docs/doperpowers/specs/
// 2026-12-30-rw11-h5-restart-update-design.md, "Update": the right, the confirmation).
import { canonicalize, keyId, machineKeys, machineOwners, ownerMembers, verifyStepUp, type Action } from 'org-protocol';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { MACHINE_SAYS_CAPABILITY } from '@shared/machine/says';
import type { Barred, UpkeepAct } from '@shared/machine/update';
import type { OrgSession, SignedIn } from '../org/session';

/** How long a machine that can say what this person may do there is waited for, before it counts as one that can't. */
const SAYS_WITHIN_MS = 10_000;

/** The channel there is came with rights, and managing isn't among them: known before the machine's own word says it. */
const lacks = (machine: MachineState | undefined): boolean => machine?.rights?.includes('machine-admin') === false;

/** The machine's own sealed word that this device is none of its any more. It stands however this Mac's copy of the org's state still has it. */
const removed = (machine: MachineState | undefined): boolean => machine?.refusal === 'removed';

/**
 * What the machine says of this person now, or, where it can't say (silent, or older than that), whether they are one of
 * its owners; either way with the channel's own right where there is one. `unsaid`: it can say, and hasn't yet on that channel.
 */
export function barredBy(machine: MachineState | undefined): Barred | 'unsaid' | null {
  if (removed(machine)) return 'no-right';
  const heard = machine?.said?.heard;
  if (heard?.live === true && heard.may?.closed !== undefined) return heard.may.closed;
  if (lacks(machine)) return 'no-right';
  if (heard?.live === true && heard.may !== undefined) return heard.may.manage ? null : 'no-right';
  if (machine?.state === 'up' && machine.capabilities?.includes(MACHINE_SAYS_CAPABILITY) !== false) return 'unsaid'; // also before its list is known
  return machine?.owner === true ? null : 'no-right';
}

export interface RightDeps {
  states(): readonly MachineState[];
  onStates(listener: () => void): () => void;
  session: Pick<OrgSession, 'current'>;
  now(): number;
}

/** The same, for an act: the owners as the org's state has them at the call, and a machine about to speak waited for. */
export async function mayPress(machine: MachineRef, { states, onStates, session, now }: RightDeps): Promise<Barred | null> {
  const read = () => barredBy(states().find(({ ref }) => ref === machine));
  let barred = read();
  if (barred === 'unsaid')
    barred = await new Promise<ReturnType<typeof read>>((resolve) => {
      const end = (answer: ReturnType<typeof read>) => (clearTimeout(timer), off(), resolve(answer));
      const timer = setTimeout(() => end('unsaid'), SAYS_WITHIN_MS);
      const off = onStates(() => void (read() === 'unsaid' || end(read())));
    });
  const entry = states().find(({ ref }) => ref === machine);
  if (removed(entry)) return 'no-right';
  if (lacks(entry)) return barred === 'unsaid' || barred === null ? 'no-right' : barred;
  if (entry?.said?.heard?.live === true) return barred === 'unsaid' ? 'no-right' : barred;
  const signedIn = session.current();
  if (signedIn === null) return 'no-right';
  const { view, identity } = signedIn;
  const { state } = view.head();
  const owners = await machineOwners(state, machine, view.certificates(), new Date(now()));
  return owners !== null && ownerMembers(state, owners).includes(identity.member) ? null : 'no-right';
}

/** The ids of the keys that speak for the machine now; null: none, or its name is contested, or nobody is here. */
export async function keysOf(session: Pick<OrgSession, 'current'>, machine: MachineRef, now: number): Promise<string[] | null> {
  const view = session.current()?.view;
  if (view === undefined) return null;
  const { keys, contested } = await machineKeys(view.head().state, machine, view.certificates(), new Date(now));
  return contested || keys.length === 0 ? null : Promise.all(keys.map(keyId));
}

const ACTIONS: { readonly [K in UpkeepAct]: string } = { update: 'machine.update', start: 'machine.service.start', restart: 'machine.service.restart' };

/**
 * The device's step-up over an act that names the machine, its key and what is asked for. It is checked here, against the
 * key the org's state has for this device, and goes nowhere: a stopped or an older MAWS there couldn't take it.
 */
export async function confirmed({ stepUp, identity, view }: Pick<SignedIn, 'stepUp' | 'identity' | 'view'>, machine: MachineRef, act: UpkeepAct, args: Record<string, string | string[]>): Promise<boolean> {
  const asked = { machine, action: ACTIONS[act], args };
  const answer = await stepUp.sign(asked);
  if (!answer.ok) return false;
  const { action } = answer;
  const same = (a: Pick<Action, 'machine' | 'action' | 'args'>) => canonicalize({ machine: a.machine, action: a.action, args: a.args });
  const pub = view.head().state.members.find(({ id }) => id === identity.member)?.devices.find(({ id }) => id === identity.device)?.stepUpPub;
  return pub !== undefined && action.device === identity.device && same(action) === same(asked) && (await verifyStepUp(action, pub)).ok;
}
