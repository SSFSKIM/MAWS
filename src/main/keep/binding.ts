// Whom and what a kept thing is bound to, beside its session (RW6; 2026-12-28-rw6-wait-report.md, "What is kept, and what
// takes it away"): the org, the member and this Mac's device; the other machine, by its ref and the keys the org's state
// or its certificates give it now. Any of these another, and what was kept under it goes. A name, a ref or a session id that
// is the same again proves none of it (a machine enrolled anew has another key).
//
// Read in one step from what the org session holds, so an answer is never of a moment that has passed.
import { createHash } from 'node:crypto';
import { machineKeys } from 'org-protocol';
import type { MachineRef } from '@shared/machine/ref';
import type { OrgSession } from '../org/session';

/** `unread`: the org's state isn't here yet, or can't be read. */
export type Account = 'in' | 'out' | 'unread';
export type Bound = { is: 'bound'; binding: string } | { is: 'none' } | { is: 'unread' };

export interface BindingDeps {
  session: Pick<OrgSession, 'current'>;
  account(): Account;
  /** The keys of a machine the org's state doesn't name (`certifiedKeys`). */
  certified(machine: MachineRef): readonly string[] | null;
}

/** The person and this Mac; null while they aren't known, or are signed out. */
export function whose({ session, account }: Pick<BindingDeps, 'session' | 'account'>): string | null {
  const signedIn = account() === 'in' ? session.current() : null;
  if (signedIn === null) return null;
  const { org, member, device } = signedIn.identity;
  return JSON.stringify([org, member, device]);
}

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('base64url');

/** Whether what is bound by `binding` is of the person and the Mac `mine` names (`whose`), whatever became of the machine. */
export const ofPerson = (binding: string, mine: string): boolean => binding.split('.')[0] === digest(mine);

/** The keys the certificates of machines the org's state doesn't name give them now: checked, which takes a moment, so what was found last is held and `changed` tells of another. */
export function certifiedKeys(deps: { session: Pick<OrgSession, 'current'>; now(): number; changed(): void }): { of(machine: MachineRef): readonly string[] | null; again(): void } {
  let found: { state: unknown; certs: unknown; at: number; keys: Map<MachineRef, readonly string[]> } | null = null;
  const asking = new Set<MachineRef>();
  const ask = async (machine: MachineRef, from: NonNullable<typeof found>, view: NonNullable<ReturnType<OrgSession['current']>>['view']) => {
    if (asking.has(machine)) return;
    asking.add(machine);
    // one whose name another claims too speaks for no one just now, which is no other key
    const read = await machineKeys(view.head().state, machine, view.certificates(), new Date(deps.now())).catch(() => null);
    asking.delete(machine);
    if (found !== from) return deps.changed();
    if (read === null || read.contested) return void from.keys.delete(machine);
    const keys = [...read.keys].sort();
    const same = JSON.stringify(from.keys.get(machine)) === JSON.stringify(keys);
    from.keys.set(machine, keys);
    if (!same) deps.changed();
  };
  return {
    of(machine) {
      const signedIn = deps.session.current();
      if (signedIn === null) return null;
      const { view } = signedIn;
      const { state } = view.head();
      const { certs } = view.certificates();
      if (found === null || found.state !== state || found.certs !== certs) found = { state, certs, at: deps.now(), keys: new Map() };
      const keys = found.keys.get(machine);
      if (keys === undefined) void ask(machine, found, view);
      return keys ?? null;
    },
    /** Asked at intervals: a certificate ends by the clock alone. */
    again() {
      const signedIn = deps.session.current();
      if (signedIn !== null && found !== null) for (const machine of [...found.keys.keys()]) void ask(machine, found, signedIn.view);
    },
  };
}

export function boundTo(deps: BindingDeps, machine: MachineRef): Bound {
  if (deps.account() === 'out') return { is: 'none' };
  const mine = whose(deps);
  const signedIn = deps.session.current();
  if (mine === null || signedIn === null) return { is: 'unread' };
  const entry = signedIn.view.head().state.machines.find(({ ref }) => ref === machine);
  const keys = entry !== undefined ? [entry.pub] : deps.certified(machine);
  if (keys === null) return { is: 'unread' };
  if (keys.length === 0) return { is: 'none' };
  return { is: 'bound', binding: `${digest(mine)}.${digest([machine, keys])}` };
}
