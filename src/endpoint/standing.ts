// Whose a session is, stated to the device that reads it (RW6, contract X4; docs/doperpowers/specs/
// 2026-12-27-rw6-operations-design.md, "What a machine states about a session"). `yours` only where the reader is the
// session's only owner and the machine's, by an enrollment that names them and not as an administrator of an org-owned
// machine; it is listed and shared with nobody. Null where that cannot be told now (sminos's link not whole, no record
// of the session, or one that names no policy revision): nothing is stated, which is not a no.
//
// `mark` stands for all that was so, and comes with `yours` alone. It moves with every change of owners, shares and
// access (sminos counts them, `policyRev`, so one made and taken back shows) and with every change of an enrollment:
// the person's, with their devices, and the machine's. The org's states are not counted by whom they touch, so that is
// kept here (`Enrollments`): the endpoint reads every state it adopted since it last looked, those of a time it was not
// running too, and gives a new word at each that differs, however the last one reads.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { machineOwners, stateHash, type Certificates, type OrgState, type SignedOrgState } from 'org-protocol';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import type { Standing } from '@shared/sessions/stated';
import * as z from 'zod';
import { resolveOwners } from './listings';
import type { SessionRecord } from './sources';

const NOT_YOURS: Standing = { yours: false, mark: null };

/** `at`, the version read to and `hash` its state's; `read`, what that state says of the member and the machine. */
const EnrollmentsSchema = z.object({ version: z.literal(1), members: z.record(z.string(), z.object({ at: z.number().int(), hash: z.string(), read: z.string(), word: z.string() })) });
type Kept = z.infer<typeof EnrollmentsSchema>['members'];

export type HeldOrg = { head(): SignedOrgState; certificates(): Certificates; since(version: number): { states: SignedOrgState[] } };

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('base64url');

/** What a state says of a member's enrollment and the machine's: the whole of each entry. */
const enrollmentOf = (state: OrgState, member: string, machine: string): string =>
  digest([state.members.find((m) => m.id === member) ?? null, state.machines.find((m) => m.ref === machine) ?? state.delegations]);

/** A head is asked about for every open feed, at every change of any of them. */
const hashes = new WeakMap<OrgState, Promise<string>>();
function headHash(state: OrgState): Promise<string> {
  let hash = hashes.get(state);
  if (hash === undefined) hashes.set(state, (hash = stateHash(state)));
  return hash;
}

export class Enrollments {
  #kept: Kept | null = null;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly ctx: { file(): string; log(line: string): void },
  ) {}

  /** The word that stands for `member`'s and `machine`'s enrollments, the same exactly while no adopted state changed them. */
  word(org: HeldOrg, member: string, machine: string): Promise<string> {
    const next = this.#queue.then(() => this.#word(org, member, machine));
    this.#queue = next.catch(() => {});
    return next;
  }

  async #word(org: HeldOrg, member: string, machine: string): Promise<string> {
    const kept = (this.#kept ??= this.#load());
    const was = Object.hasOwn(kept, member) ? kept[member] : null;
    const head = org.head();
    const hash = await headHash(head.state);
    if (was !== null && was.hash === hash) return was.word;
    const read = enrollmentOf(head.state, member, machine);
    const same = was !== null && was.read === read && (await this.#unbroken(org, head, was, member, machine));
    const word = same ? was.word : randomBytes(18).toString('base64url');
    const next = { ...kept, [member]: { at: head.state.version, hash, read, word } };
    atomicWriteFileSync(this.ctx.file(), `${JSON.stringify({ version: 1, members: next })}\n`); // before it is told, or not told
    this.#kept = next;
    return word;
  }

  /** Whether every state from the one read last to the head is held, each on the one before it, and none reads otherwise. */
  async #unbroken(org: HeldOrg, head: SignedOrgState, was: Kept[string], member: string, machine: string): Promise<boolean> {
    let hash = was.hash;
    for (const { state } of org.since(was.at).states) {
      if (state.version > head.state.version) break;
      if (state.prev !== hash || enrollmentOf(state, member, machine) !== was.read) return false;
      hash = await stateHash(state);
    }
    return hash === (await headHash(head.state));
  }

  #load(): Kept {
    try {
      return EnrollmentsSchema.parse(JSON.parse(readFileSync(this.ctx.file(), 'utf8'))).members;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.ctx.log(`endpoint: the enrollments' words could not be read, so each is given anew: ${(error as Error).message}`);
      return {};
    }
  }
}

export type StandingContext = {
  /** The org state held and the machine's ref in it; null while none is. */
  org(): { org: HeldOrg; machine: string } | null;
  /** Whether sminos's records are whole (`Members.linked`). */
  linked(): boolean;
  enrollments: Enrollments;
  now(): number;
};

/** `member`'s standing on the session of `record` as this machine holds both now, or null where it can't say. */
export async function standingOf(ctx: StandingContext, record: SessionRecord | null, member: string): Promise<Standing | null> {
  const held = ctx.org();
  if (held === null || !ctx.linked() || record === null || record.policyRev === undefined) return null;
  const { org, machine } = held;
  const { state } = org.head();
  const certificates = org.certificates();
  const now = new Date(ctx.now());
  const only = (owners: readonly string[]) => owners.length === 1 && owners[0] === member;
  const owners = await machineOwners(state, machine, certificates, now);
  if (owners === null || owners === 'org' || !only(owners)) return NOT_YOURS;
  if (!only(await resolveOwners(record.owners, state, machine, certificates, now))) return NOT_YOURS;
  if (record.access !== 'listed' || (record.shares ?? []).length > 0) return NOT_YOURS;
  const word = await ctx.enrollments.word(org, member, machine);
  if (org.head().state.version !== state.version) return null; // a new head meanwhile: said again under it, at once
  return { yours: true, mark: digest([record.session, record.policyRev, record.owners, member, machine, word]) };
}
