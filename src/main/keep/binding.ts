// Whom and what a kept thing is bound to, beside its session (RW6; 2026-12-28-rw6-wait-report.md, "What is kept, and what
// takes it away"): the org, the member and this Mac's device; the other machine, by its ref and the keys the org's state
// and its certificates give it. Any of these another, and what was kept under it goes. A name, a ref or a session id that
// is the same again proves none of it (a machine enrolled anew has another key).
//
// Read in one step from what the org session holds, so an answer is never of a moment that has passed.
import { createHash } from 'node:crypto';
import type { MachineRef } from '@shared/machine/ref';
import type { OrgSession } from '../org/session';

/** `unread`: the org's state isn't here yet, or can't be read. */
export type Account = 'in' | 'out' | 'unread';
export type Bound = { is: 'bound'; binding: string } | { is: 'none' } | { is: 'unread' };

export interface BindingDeps {
  session: Pick<OrgSession, 'current'>;
  account(): Account;
}

/** The person and this Mac; null while they aren't known, or are signed out. */
export function whose({ session, account }: BindingDeps): string | null {
  const signedIn = account() === 'in' ? session.current() : null;
  if (signedIn === null) return null;
  const { org, member, device } = signedIn.identity;
  return JSON.stringify([org, member, device]);
}

export function boundTo(deps: BindingDeps, machine: MachineRef): Bound {
  if (deps.account() === 'out') return { is: 'none' };
  const mine = whose(deps);
  const signedIn = deps.session.current();
  if (mine === null || signedIn === null) return { is: 'unread' };
  const { state } = signedIn.view.head();
  const entries = state.machines.filter(({ ref }) => ref === machine).map(({ pub }) => pub);
  const certified = signedIn.view.certificates().certs.filter(({ body }) => body.machine === machine).map(({ body }) => body.pub);
  const keys = [...new Set([...entries, ...certified])].sort();
  if (keys.length === 0) return { is: 'none' };
  return { is: 'bound', binding: createHash('sha256').update(JSON.stringify([mine, machine, keys])).digest('base64url') };
}
