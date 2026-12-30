// The enrollment as the SSH run takes it (board ticket 934, Add machine over SSH:
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5, A19, A34, A36, Interfaces 6; the root spec
// docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// The org session's one enrollment (enroll.ts), seen from the `ssh` path: every start, approval and cancel it makes is
// the SSH run's own (`owner: 'ssh'`), and the enrollment's global `cancel()` is not here, since it stays the org session's
// (a sign-out, a close). Beside it, what the run reads of the org: the verified head (each machine's key id computed),
// read again from the hub on demand, and the signer's pending slot. `classify` is A34's evidence for one candidate: the
// head read again lists its key (with the version that does), or the slot holds a state that lists it, or neither. The
// head and the slot are read as one snapshot: when the held head is another object after the two reads than before
// them (an adoption that clears the slot, or a recovery to the same version), both are read again. A state in the slot
// is a fork only on the signer's own verdict; otherwise it is pending, and what it waits on is the signer's own facts
// (Decision Log 42): `blocked` while the signer will not post it at all (the hub's use disabled by an Access end or a
// denial, or the slot held back from posting), `refused` while it carries a refusal of the hub's other than a lost race
// (which the Org page shows as the hub's refusal, with Discard), else `retrying`. `onEnded` is the sign-in ending or the session closing. Nothing here deletes a key or a row: the port has no such act. Electron-free.
import { keyId, type Certificates, type OrgState, type SignedOrgState } from '../../../apps/org-protocol/src/index.ts';
import type { ClientId } from '@shared/ipc/client';
import type { EnrollCancelResult, EnrollEndResult, EnrollStartResult, OrgEnrollingStatus, SignResult } from '@shared/ipc/schema/org';
import type { Enrollment, EnrollRefusal } from './enroll';

/** The verified head as the run reads it: its org and hub, and per ref what it lists, certifies and binds. */
export type EnrollHead = {
  version: number;
  org: string;
  hub: string;
  lists(ref: string): { name: string; keyId: string } | null;
  certified(ref: string): boolean;
  boundName(ref: string): string | null;
  /** Still the head held: false once an adoption has replaced it (its key ids are hashed after it is read). */
  held(): boolean;
};

/** What a pending slot waits on (A34, Decision Log 42). */
export type SlotWaits = 'retrying' | 'blocked' | 'refused';

/** How a candidate stands (A34): listed by the verified head (at `version`); in the slot, pending or a fork by the signer's verdict; or neither. */
export type Classified = { kind: 'listed'; version: number } | { kind: 'pending'; waits: SlotWaits } | { kind: 'fork' } | { kind: 'none' };

export type EnrollPort = {
  /** Whether this Mac may enroll at all, naming no machine; asked before anything connects (§11). */
  mayEnroll(): EnrollRefusal | null;
  /** `ref`: the machine's, where it has one: a name another computer had is refused before anything is installed (RW11 H3). */
  checkName(input: { name: string; ref?: string }): EnrollRefusal | null;
  running(): boolean;
  /** The signer holds a state that has not settled. */
  signPending(): boolean;
  /** The verified head read again from the hub, before a row that turns on it not listing something (A19). */
  reread(): Promise<void>;
  /** The head read again, then the head and the slot as one snapshot. */
  classify(ref: string, keyId: string): Promise<Classified>;
  /** The sign-in ended, or the session is closing. */
  onEnded(listener: () => void): () => void;
  start(input: { name: string; ref?: string }, asker: ClientId): Promise<EnrollStartResult>;
  status(): OrgEnrollingStatus;
  onChanged(listener: () => void): () => void;
  posted(generation: number): Promise<void>;
  matched(generation: number, digest: string): void;
  approve(input: { generation: number; digest: string }): Promise<SignResult>;
  cancelRun(input: { generation: number | null }, asker: ClientId): EnrollCancelResult;
  /** RW11 H3: its generation cancelled, and what became of it at the hub; the enrollments under way under a ref; one ended. */
  endRun(generation: number): ReturnType<Enrollment['endRun']>;
  attemptsOf(ref: string): ReturnType<Enrollment['attemptsOf']>;
  endAttempt(id: string): Promise<EnrollEndResult>;
  /** The verified head this Mac holds; null while it holds none (signed out). */
  head(): Promise<EnrollHead | null>;
};

export type EnrollPortDeps = {
  enrollment: Enrollment;
  /** The verified head and its certificates; null while none is held. */
  view(): { head(): SignedOrgState; certificates(): Certificates } | null;
  /** The registration's hub origin; null while not registered. */
  hub(): string | null;
  /** The signer's pending slot: its state, whether the signer judged it a fork, and what it waits on; null while none. */
  slot(): { state: OrgState; fork: boolean; waits: SlotWaits } | null;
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
      // the held head by identity: a recovery to the same version is another object
      const headNow = () => deps.view()?.head() ?? null;
      for (let read = 0; read < SNAPSHOT_READS; read++) {
        const head = headNow();
        const listed = head !== null && (await keysOf(head.state, ref)).includes(id);
        const slot = deps.slot();
        const inSlot = slot !== null && (await keysOf(slot.state, ref)).includes(id);
        if (headNow() !== head) continue; // the head moved between the reads: read both again
        if (listed) return { kind: 'listed', version: head.state.version };
        if (!inSlot) return { kind: 'none' };
        return slot.fork ? { kind: 'fork' } : { kind: 'pending', waits: slot.waits };
      }
      return { kind: 'none' }; // no snapshot held still: nothing is known
    },
    onEnded: (listener) => deps.onEnded(listener),
    start: (input, asker) => enrollment.start(input, asker, 'ssh'),
    status: () => enrollment.status(),
    onChanged: (listener) => deps.onChanged(listener),
    posted: (generation) => enrollment.posted(generation),
    matched: (generation, digest) => enrollment.matched(generation, digest),
    approve: (input) => enrollment.approve(input, 'ssh'),
    cancelRun: (input, asker) => enrollment.cancelRun(input, asker, 'ssh'),
    endRun: (generation) => enrollment.endRun(generation, 'ssh'),
    attemptsOf: (ref) => enrollment.attemptsOf(ref),
    endAttempt: (id) => enrollment.endAttempt(id),
    async head() {
      const view = deps.view();
      const hub = deps.hub();
      if (view === null || hub === null) return null;
      const signed = view.head();
      const { state } = signed;
      const certs = view.certificates();
      const listed = new Map(await Promise.all(state.machines.map(async (m) => [m.ref, { name: m.name, keyId: await keyId(m.pub) }] as const)));
      return {
        version: state.version,
        org: state.org,
        hub,
        lists: (ref) => listed.get(ref) ?? null,
        certified: (ref) => certs.certs.some((c) => c.body.machine === ref),
        boundName: (ref) => state.machineNames.find((n) => n.ref === ref)?.name ?? null,
        held: () => deps.view()?.head() === signed,
      };
    },
  };
}
