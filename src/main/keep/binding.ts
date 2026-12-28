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
  certified: Pick<CertifiedKeys, 'of'>;
}

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('base64url');

/** The person and this Mac, as the org session has them; null: it has nobody. */
export function personOf(session: BindingDeps['session']): string | null {
  const signedIn = session.current();
  if (signedIn === null) return null;
  const { org, member, device } = signedIn.identity;
  return JSON.stringify([org, member, device]);
}
/** The same while that person is signed in; null also while it isn't known. */
export const whose = ({ session, account }: Pick<BindingDeps, 'session' | 'account'>): string | null => (account() === 'in' ? personOf(session) : null);

/** Whether what is bound by `binding` is of the person and the Mac `mine` names (`whose`), whatever became of the machine. */
export const ofPerson = (binding: string, mine: string): boolean => binding.split('.')[0] === digest(mine);

const binds = (person: string, machine: MachineRef, keys: readonly string[]): string => `${digest(person)}.${digest([machine, keys])}`;

/** The keys that speak for a machine a certificate names. */
export interface CertifiedKeys {
  /** As they were found last; null: they are being checked (`changed` tells), or two claim the machine's name. */
  of(machine: MachineRef): readonly string[] | null;
  /** Those of the org's state and certificates there are at the call, whatever comes meanwhile; null as above. */
  read(machine: MachineRef): Promise<readonly string[] | null>;
  stop(): void;
}

const LONGEST_MS = 24 * 3600_000;

/**
 * A certificate's keys are checked with signatures, which takes a moment, so what was found is held: for the state and the
 * certificates it was found in, until the next delegation ends.
 */
export function certifiedKeys(deps: { session: Pick<OrgSession, 'current'>; now(): number; changed(): void }): CertifiedKeys {
  type Found = { state: unknown; certs: unknown; until: number; keys: Map<MachineRef, readonly string[]>; asked: Map<MachineRef, Promise<readonly string[] | null>> };
  let found: Found | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function wake(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (found === null || found.until === Infinity) return;
    const { until } = found;
    timer = setTimeout(() => (deps.now() < until ? wake() : deps.changed()), Math.min(LONGEST_MS, Math.max(0, until - deps.now())));
    timer.unref?.();
  }
  function current(): { one: Found; view: NonNullable<ReturnType<OrgSession['current']>>['view'] } | null {
    const signedIn = deps.session.current();
    if (signedIn === null) return null;
    const { view } = signedIn;
    const { state } = view.head();
    const { certs } = view.certificates();
    const now = deps.now();
    if (found === null || found.state !== state || found.certs !== certs || now >= found.until) {
      const ends = state.delegations.map(({ expires }) => Date.parse(expires)).filter((at) => at > now);
      found = { state, certs, until: Math.min(...ends, Infinity), keys: new Map(), asked: new Map() };
      wake();
    }
    return { one: found, view };
  }
  function ask(machine: MachineRef): Promise<readonly string[] | null> {
    const at = current();
    if (at === null) return Promise.resolve(null);
    const { one, view } = at;
    const asked = one.asked.get(machine);
    if (asked !== undefined) return asked;
    const asking = machineKeys(view.head().state, machine, view.certificates(), new Date(deps.now()))
      // one whose name another claims too speaks for no one just now, which is no other key
      .then(({ keys, contested }) => (contested ? null : [...keys].sort()))
      .catch(() => null)
      .then((keys) => {
        if (keys === null) one.asked.delete(machine);
        else one.keys.set(machine, keys);
        if (keys !== null && found === one) deps.changed();
        return keys;
      });
    one.asked.set(machine, asking);
    return asking;
  }
  return {
    of(machine) {
      const keys = current()?.one.keys.get(machine);
      if (keys === undefined) void ask(machine);
      return keys ?? null;
    },
    read: ask,
    stop() {
      if (timer !== null) clearTimeout(timer);
    },
  };
}

/** The machine's keys now, where the org's state alone says so; null: its certificates have a say in it. */
function enteredKeys(session: BindingDeps['session'], machine: MachineRef): readonly string[] | null {
  const view = session.current()?.view;
  const entry = view?.head().state.machines.find(({ ref }) => ref === machine);
  return view === undefined || entry === undefined || view.certificates().certs.some(({ body }) => body.machine === machine) ? null : [entry.pub];
}

/** The binding of who is here at the call, and of the machine as the org has it then: what the machine says now is said under. A promise where its certificates are still being checked. */
export function boundAt(session: BindingDeps['session'], certified: Pick<CertifiedKeys, 'read'>, machine: MachineRef): string | null | Promise<string | null> {
  const person = personOf(session);
  if (person === null) return null;
  const under = (keys: readonly string[] | null) => (keys === null || keys.length === 0 ? null : binds(person, machine, keys));
  const entered = enteredKeys(session, machine);
  return entered !== null ? under(entered) : certified.read(machine).then(under);
}

export function boundTo(deps: BindingDeps, machine: MachineRef): Bound {
  if (deps.account() === 'out') return { is: 'none' };
  const mine = whose(deps);
  if (mine === null) return { is: 'unread' };
  const keys = enteredKeys(deps.session, machine) ?? deps.certified.of(machine);
  if (keys === null) return { is: 'unread' };
  return keys.length === 0 ? { is: 'none' } : { is: 'bound', binding: binds(mine, machine, keys) };
}
