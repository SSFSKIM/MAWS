// The enrollment as the SSH run takes it (board ticket 934, Add machine over SSH:
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5, A19, A34, A36, Interfaces 6; the root spec
// docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// The org session's one enrollment (enroll.ts), seen from the `ssh` path: every start, approval and cancel it makes is
// the SSH run's own (`owner: 'ssh'`), and the enrollment's global `cancel()` is not here, since it stays the org session's
// (a sign-out, a close). Beside it, what the run reads of the org: the verified head (each machine's key id computed),
// read again from the hub on demand, and the signer's pending slot. `classify` is A34's evidence for one candidate: the
// head read again lists its key (with the version that does), or the slot holds a state that lists it, or neither. The
// head and the slot are read as one snapshot: when the head moves between the two reads (an adoption clears the slot),
// both are read again. A slot is a fork the person must settle when the signer judged it one, or when the hub's last
// answer to it was a terminal refusal; a transient one (no answer, a 5xx, the hub updating, a lost race the signer has
// not yet judged a fork) leaves it pending, since the signer posts it again. `onEnded` is the sign-in ending or the
// session closing. Nothing here deletes a key or a row: the port has no such act. Electron-free.
import { keyId, type Certificates, type OrgState, type SignedOrgState } from '../../../apps/org-protocol/src/index.ts';
import type { ClientId } from '@shared/ipc/client';
import type { EnrollCancelResult, EnrollStartResult, OrgEnrollingStatus, SignResult } from '@shared/ipc/schema/org';
import type { Enrollment, EnrollRefusal } from './enroll';

/** The verified head as the run reads it: its org and hub, and per ref what it lists, certifies and binds. */
export type EnrollHead = {
  version: number;
  org: string;
  hub: string;
  lists(ref: string): { name: string; keyId: string } | null;
  certified(ref: string): boolean;
  boundName(ref: string): string | null;
};

/** How a candidate stands (A34): listed by the verified head (at `version`), in the slot (settling, or a fork the person must settle), or neither. */
export type Classified = { kind: 'listed'; version: number } | { kind: 'pending' } | { kind: 'fork' } | { kind: 'none' };

/**
 * The hub's last answer to a slot's post (the signer's `pending().refused`, `describe`'s text), as A34 reads it: null
 * (none), `transient` (the signer posts it again and it may settle: a 5xx, the hub updating, its credentials or access,
 * a lost race the signer judges apart), or `terminal` (any other 4xx: the hub refuses the state itself).
 */
export function refusalKind(detail: string | null): 'transient' | 'terminal' | null {
  if (detail === null) return null;
  if (detail === 'not-head' || detail === 'rollback') return 'transient';
  const status = /^(\d{3})\b/.exec(detail);
  if (status === null || /hub-updating/.test(detail)) return 'transient';
  return status[1]!.startsWith('4') ? 'terminal' : 'transient';
}

export type EnrollPort = {
  /** Whether this Mac may enroll at all, naming no machine; asked before anything connects (§11). */
  mayEnroll(): EnrollRefusal | null;
  checkName(input: { name: string }): EnrollRefusal | null;
  running(): boolean;
  /** The signer holds a state that has not settled. */
  signPending(): boolean;
  /** The verified head read again from the hub, before a row that turns on it not listing something (A19). */
  reread(): Promise<void>;
  /** The head read again, then the head and the slot as one snapshot. */
  classify(ref: string, keyId: string): Promise<Classified>;
  /** The sign-in ended, or the session is closing. */
  onEnded(listener: () => void): () => void;
  start(input: { name: string }, asker: ClientId): Promise<EnrollStartResult>;
  status(): OrgEnrollingStatus;
  onChanged(listener: () => void): () => void;
  matched(generation: number, digest: string): void;
  approve(input: { generation: number; digest: string }): Promise<SignResult>;
  cancelRun(input: { generation: number | null }, asker: ClientId): EnrollCancelResult;
  /** The verified head this Mac holds; null while it holds none (signed out). */
  head(): Promise<EnrollHead | null>;
};

export type EnrollPortDeps = {
  enrollment: Enrollment;
  /** The verified head and its certificates; null while none is held. */
  view(): { head(): SignedOrgState; certificates(): Certificates } | null;
  /** The registration's hub origin; null while not registered. */
  hub(): string | null;
  /** The signer's pending slot: its state, whether the signer judged it a fork, and the hub's last refusal of it; null while none. */
  slot(): { state: OrgState; fork: boolean; refused: string | null } | null;
  /** One read of the hub's chain into the held view; a failed read leaves the view as it was. */
  reread(): Promise<void>;
  onChanged(listener: () => void): () => void;
  onEnded(listener: () => void): () => void;
};

/** The key ids of the machines `state` lists under `ref`. */
async function keysOf(state: OrgState, ref: string): Promise<string[]> {
  return Promise.all(state.machines.filter((m) => m.ref === ref).map((m) => keyId(m.pub)));
}

/** How many times the head and the slot are read for one consistent snapshot. */
const SNAPSHOT_READS = 5;

export function createEnrollPort(deps: EnrollPortDeps): EnrollPort {
  const { enrollment } = deps;
  return {
    mayEnroll: () => enrollment.mayEnroll(),
    checkName: (input) => enrollment.checkName(input),
    running: () => enrollment.running(),
    signPending: () => deps.slot() !== null,
    reread: () => deps.reread(),
    async classify(ref, id) {
      await deps.reread();
      const versionNow = () => deps.view()?.head().state.version ?? null;
      for (let read = 0; read < SNAPSHOT_READS; read++) {
        const before = versionNow();
        const head = deps.view()?.head() ?? null;
        const listed = head !== null && (await keysOf(head.state, ref)).includes(id);
        const slot = deps.slot();
        const inSlot = slot !== null && (await keysOf(slot.state, ref)).includes(id);
        if (versionNow() !== before) continue; // the head moved between the reads: read both again
        if (listed) return { kind: 'listed', version: head.state.version };
        if (!inSlot) return { kind: 'none' };
        return slot.fork || refusalKind(slot.refused) === 'terminal' ? { kind: 'fork' } : { kind: 'pending' };
      }
      return { kind: 'none' }; // no snapshot held still: nothing is known
    },
    onEnded: (listener) => deps.onEnded(listener),
    start: (input, asker) => enrollment.start({ name: input.name }, asker, 'ssh'),
    status: () => enrollment.status(),
    onChanged: (listener) => deps.onChanged(listener),
    matched: (generation, digest) => enrollment.matched(generation, digest),
    approve: (input) => enrollment.approve(input, 'ssh'),
    cancelRun: (input, asker) => enrollment.cancelRun(input, asker, 'ssh'),
    async head() {
      const view = deps.view();
      const hub = deps.hub();
      if (view === null || hub === null) return null;
      const { state } = view.head();
      const certs = view.certificates();
      const listed = new Map(await Promise.all(state.machines.map(async (m) => [m.ref, { name: m.name, keyId: await keyId(m.pub) }] as const)));
      return {
        version: state.version,
        org: state.org,
        hub,
        lists: (ref) => listed.get(ref) ?? null,
        certified: (ref) => certs.certs.some((c) => c.body.machine === ref),
        boundName: (ref) => state.machineNames.find((n) => n.ref === ref)?.name ?? null,
      };
    },
  };
}
