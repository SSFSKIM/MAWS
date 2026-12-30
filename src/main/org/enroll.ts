// The app's enrollment of a machine (P5 O8 M4b, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M4b's "The
// enrollment"; Interfaces §R's `org.enroll.*`): this Mac as the enrolling admin's device, as `deployment admin enroll
// [--replace]` is (apps/desk-hub/deploy/admin.ts), built as the pairing is (pairing.ts).
//
// - Start: only an admin's, since the mint is an admin's and the poll answers only the member who minted it, and only
//   while this Mac may sign. Before the mint, a name out of the grammar, one the state lists (but a re-enrollment's own)
//   and one under a delegation's prefix are refused, as `enroll` refuses them. The mint asks the hub's longest token
//   (ENROLL_TTL_S), naming the replaced machine for a re-enrollment, which the hub admits only for an active row. The code
//   carries the hub, the token, the head's roots and recovery key, the name and 32 random bytes `k` (base64url). It is
//   in the start's answer alone: `k` and the token live in this module's memory, no status carries either, and a
//   relaunch ends the enrollment.
// - Polling: the key posted under the enrollment (schedule below; an SSH answer brings a poll forward). `404 no-key` (and no answer, and anything else
//   the hub may later take back) keeps polling; `403 not-yours` and `404 unknown-enrollment` end it. A key posted under
//   another name, or whose MAC isn't under `k` (`verifyEnrollmentMac`, which also holds every field to its grammar), is
//   not this enrollment's and is passed over.
// - The candidate is frozen at the first good answer: its name, ref, key and MAC. The hub keeps one key per enrollment,
//   which a later post replaces: another key read after that ends the enrollment `key-changed`. The name's binding to
//   its ref for the life of the org (`machineNames`) can only be judged once the ref is known, so it is checked at the
//   candidate and again at approval (`machine-names`), as `enroll` checks it; a re-enrollment's key must be under the
//   replaced machine's own ref.
// - Approval names `{generation, digest}`, the candidate the person compared. It reads the key again and needs that same
//   key, then signs `machine.add` (owned by the enrolling member, its name bound to its ref) or `machine.replace` (the
//   old key retired), composed by edits.ts on the head the signer drafts from. The edit's liveness guard (this
//   generation, neither ended nor expired, and the sign-in standing) is read at `apply`, by the device module after the
//   person's yes, and before the slot's write, so a cancel, an expiry or a sign-out while Touch ID is open signs, slots
//   and posts nothing.
//
// RW11 H3 (docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md): at a hub that keeps attempts, the mint asks for
// one and its answer says whether it is one. Then the hub is asked for the attempt itself in place of its key: its end by
// anybody, its machine's refusal and its time come with the key, and once the key is posted the run's time is the attempt's
// day. Its id is kept (own-attempts.ts) before the code is shown, and every way out of here ends it at the hub: a cancel, a
// close, an expiry, a problem; and `sweep`, at the next sign-in, what an app that was killed left. All but one whose key the
// signed state that waits lists: that one is past taking back, and the hub settles it with the state.
//
// One enrollment at a time, none while another of the session's attempts runs (a pairing, a rekey), and none after
// `close`, which cancels it and joins the poll in flight. Electron-free.
//
// Add machine over SSH (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A36 and §11):
// each enrollment carries its owner, `sheet` (the enrollment sheet, through `org.enroll.*`) or `ssh` (the SSH run,
// through its port), set by `start`'s caller and published in the status. `approve` and `cancelRun` act on their own
// owner's generation only, and answer another's as one that is not theirs; an `ssh` generation is approved only once
// its run recorded the match of the machine's keys for that very candidate (`matched`). The refusals `start` makes before
// it mints are two questions it asks first, in this order: `mayEnroll`, which names no machine, and `checkName`. A
// refusal returned before the signer is asked carries `kept: false`: nothing was signed.
import {
  base64urlEncode,
  canonicalize,
  encodeEnrollmentCodeV2,
  isMachineName,
  keyId,
  machineNameKey,
  verifyEnrollmentMac,
  type Certificates,
  type OrgState,
  type SignedOrgState,
} from '../../../apps/org-protocol/src/index.ts';
import type { ClientId } from '@shared/ipc/client';
import { memberNames } from '@shared/org/member-name';
import { FORMER_MEMBER } from '@shared/ipc/schema/org';
import type { EnrollCancelResult, EnrollEndResult, EnrollStartResult, EnrollUnderWay, OrgChange, OrgEnrollingStatus, SignResult } from '@shared/ipc/schema/org';
import { composeChange, type EditSelf } from './edits';
import type { EnrollmentKey, HubAttempt, HubClient, HubResult } from './hub-client';
import type { OwnAttempt, OwnAttempts } from './own-attempts';
import { RefusedEdit, StaleEdit, type Edit } from './signer';
import { orgTiming, type OrgTiming } from './timing';

/** The token's life, the most the hub mints (`MAX_ENROLLMENT_TTL_S`): the CLI's default is 900, a sheet waits longer. */
export const ENROLL_TTL_S = 3600;
/** The bytes of `k`, as `enroll` makes it. */
export const ENROLL_SECRET_BYTES = 32;
/**
 * RW11 H3: how long after the signing a replaced key counts for what its machine wrote. An attempt lives a day from its
 * key's coming, and its state is signed after that; the hour is for the clocks.
 */
export const REPLACED_KEY_S = 25 * 3600;
/** What an admin whose app can't sign is told in place of the action. */
export const CANT_SIGN = "This Mac can't sign: enroll from an admin's Mac that does";

/** What an enrollment reads of the session, at each step: null once this Mac is not signed in to an org it holds. */
export type EnrollmentContext = {
  /** The registration's hub origin, which the code names. */
  hub: string;
  self: EditSelf;
  head: SignedOrgState;
  /** The certificates held with the head, which say which refs are certified machines. */
  certificates: Certificates;
  /** This Mac may sign (M3's `maySign`, signed in). */
  maySign: boolean;
  /** The hub as the session reaches it now; null while no credential lives. */
  client: HubClient | null;
};

/** Who started an enrollment, and who may approve or cancel it (A36). */
export type EnrollOwner = 'sheet' | 'ssh';
export type EnrollRefusal = Extract<EnrollStartResult, { ok: false }>;

/** `same`: the person says it is the computer the name belonged to; `ref`: the machine's, where the caller knows it (SSH). */
export type EnrollInput = { name: string; replace?: string; same?: true; ref?: string };

export interface Enrollment {
  /** The status's `enrolling` part: never the code, its token or `k`. */
  status(): OrgEnrollingStatus;
  /** An enrollment is under way (being minted, or neither ended nor expired): the session's other attempts wait for it. */
  running(): boolean;
  /** Whether this Mac may enroll at all, naming no machine: `start`'s first refusals, or null. */
  mayEnroll(): EnrollRefusal | null;
  /**
   * The name's refusals as `start` makes them (a new machine's: its shape, a listed name, a delegation's prefix, a name
   * another computer had: judged by `ref` where the caller knows the machine's), or null.
   */
  checkName(input: { name: string; ref?: string }): EnrollRefusal | null;
  /**
   * `asker`: the window that sent it, whose null cancel reaches this start and the run it makes (`cancelRun`). `owner`:
   * who started it, the one path that may approve or cancel it.
   */
  start(input: EnrollInput, asker: ClientId, owner: EnrollOwner): Promise<EnrollStartResult>;
  /** Ends the enrollment `id` at the hub, this Mac's or another administrator's (RW11 H3). */
  endAttempt(id: string): Promise<EnrollEndResult>;
  /**
   * `cancelRun` of a numbered generation for the SSH run, and what became of it at the hub (RW11 H3), also where it had ended
   * here before: `ended`, nothing of it stands; `listed`, the state that lists it was taken first; `unasked`, the hub said
   * neither, and is asked again at the next sign-in; `unmarked`, an older hub's, which ends none.
   */
  endRun(generation: number, by: EnrollOwner): Promise<'ended' | 'listed' | 'unasked' | 'unmarked'>;
  /** The enrollments under way under this ref, at the hub now, each with its maker's email and whether that is this person; null where it wasn't asked or keeps none (RW11 H3). */
  attemptsOf(ref: string): Promise<Array<HubAttempt & { email: string | null; mine: boolean }> | null>;
  /** Ends every enrollment this Mac began and left, but the one running and one whose signed state waits (RW11 H3). */
  sweep(): Promise<void>;
  /** `by`: the caller's path; another owner's generation reads `stale`, and an `ssh` one needs its recorded match. */
  approve(input: { generation: number; digest: string }, by: EnrollOwner): Promise<SignResult>;
  /** SSH heard the key was posted. Ask now, through the same checks as the timer. */
  posted(generation: number): Promise<void>;
  /** The SSH run compared the machine's keys with the candidate `digest` names, of generation `generation`. */
  matched(generation: number, digest: string): void;
  /** Ends it; a signing in flight sees it ended at its next check and reads `stale` (or `cancelled` after Touch ID). */
  cancel(): void;
  /**
   * A window's cancel (`org.enroll.cancel`): ends the run of that `generation` only; with null, only the start `asker`
   * sent, while its token is minted, or the run that start made while it is still the current one. A window never
   * cancels a start or a run it doesn't own, nor one another path (`by`) started.
   */
  cancelRun(input: { generation: number | null }, asker: ClientId, by: EnrollOwner): EnrollCancelResult;
  /**
   * RW11 H3: the signed state that carried the key `pub` was dropped (org-session.ts). True where whoever signed it
   * learns it here: from the approval's answer, or, `ended`, from the open sheet's status. A run of an SSH path that is over holds nothing more and is ended.
   */
  dropped(pub: string, ended: boolean): boolean;
  /** Cancels it, refuses any start from now on, and resolves once the poll in flight has ended. */
  close(): Promise<void>;
}

export type EnrollmentDeps = {
  context(): EnrollmentContext | null;
  /** Another of the session's attempts runs (a sign-in, a re-anchor, a rekey, a pairing). */
  busy(): boolean;
  /** The enrollments this Mac began (RW11 H3). */
  own: OwnAttempts;
  /**
   * The signed state that waits lists this key, read behind every write of it under way: a state whose liveness check was
   * passed is on disk by then, and one that comes to its check after finds its enrollment over. True where it can't be told.
   */
  waits(pub: string): Promise<boolean>;
  /** The signer's `sign`, its outcome as `org.*` carries it. */
  sign(edit: Edit): Promise<SignResult>;
  /** The status changed. */
  changed(): void;
  timing?: Partial<OrgTiming>;
  now?(): number;
  log(line: string): void;
};

type Problem = NonNullable<NonNullable<OrgEnrollingStatus>['problem']>;
type Candidate = EnrollmentKey & { keyId: string; digest: string };
type Run = {
  generation: number;
  name: string;
  /** The ref a re-enrollment replaces. */
  replace: string | null;
  id: string;
  /** The hub keeps it as an attempt (RW11 H3). */
  attempt: boolean;
  ended: NonNullable<OrgEnrollingStatus>['ended'];
  ender: NonNullable<OrgEnrollingStatus>['ender'];
  holder: string | null;
  underWay: EnrollUnderWay | null;
  k: Uint8Array;
  expires: number;
  candidate: Candidate | null;
  problem: Problem | null;
  timer: ReturnType<typeof setTimeout> | null;
  polling: Promise<void> | null;
  approving: boolean;
  /** The window whose start made it. */
  asker: ClientId;
  owner: EnrollOwner;
  /** The candidate's digest whose keys the SSH run found matching (`matched`); null until then. */
  matched: string | null;
};

const CHANGED = 'another key was posted after the one shown: start over';
const ENDED = 'the enrollment ended (cancelled, expired or refused): nothing was signed';

async function digestOf(text: string): Promise<string> {
  return base64urlEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

const sameName = (a: string, b: string) => machineNameKey(a) === machineNameKey(b);
const sameKey = (a: EnrollmentKey, b: EnrollmentKey) => a.machine === b.machine && a.ref === b.ref && a.pub === b.pub && a.mac === b.mac;

/** The delegation prefix, live or dropped, `name` falls under (RL DL 26), as the package compares them; null for none. */
function prefixOver(state: OrgState, name: string): string | null {
  const prefixes = [...state.delegations.map((d) => d.prefix), ...state.revoked.flatMap((r) => ('delegation' in r.holder ? [r.holder.prefix] : []))];
  return prefixes.find((p) => machineNameKey(name).startsWith(machineNameKey(p))) ?? null;
}

export function createEnrollment(deps: EnrollmentDeps): Enrollment {
  const timing = orgTiming(deps.timing);
  const now = deps.now ?? Date.now;
  const log = (line: string) => deps.log(`enrollment: ${line}`);
  let run: Run | null = null;
  /** The last run made, for its end's word after it left (`endRun`). */
  let latest: Run | null = null;
  /** A start awaiting its mint, with the window that sent it; a cancel clears it, and the start then begins nothing. */
  let starting: { asker: ClientId; owner: EnrollOwner } | null = null;
  let generations = 0;
  let closed = false;

  /** `r` still stands: the current enrollment, nothing ended it, its token not expired, the sign-in standing. */
  const live = (r: Run): boolean => run === r && r.problem === null && !closed && now() < r.expires && deps.context() !== null;

  function stop(r: Run): void {
    if (r.timer !== null) clearTimeout(r.timer);
    r.timer = null;
  }

  function end(r: Run, problem: Problem): void {
    if (run !== r || r.problem !== null) return;
    r.problem = problem;
    stop(r);
    log(`${r.generation} ended: ${problem}`);
    leave(r);
    deps.changed();
  }

  /** RW11 H3: `r` is over here: the hub is told, unless it knows, or the state that waits lists its key. */
  function leave(r: Run): void {
    if (!r.attempt) return;
    background('ending the attempt', () => (r.problem === 'ended' || r.problem === 'unknown-enrollment' || r.problem === 'not-yours' ? forget({ id: r.id, ...(r.candidate === null ? {} : { pub: r.candidate.pub }) }) : endOwn({ id: r.id, ...(r.candidate === null ? {} : { pub: r.candidate.pub }) })));
  }

  function background(what: string, body: () => Promise<unknown>): void {
    void body().catch((error: unknown) => log(`${what} failed: ${(error as Error).message}`));
  }

  /**
   * The attempt is over, or its key listed: it is kept no more, unless the signed state that waits lists its key. The hub then
   * refuses that state when it comes, and only by the attempt kept here is it known for this Mac's to drop; the next sweep,
   * which follows every end of a waiting state, forgets it.
   */
  async function forget(own: Pick<OwnAttempt, 'id' | 'pub'>): Promise<void> {
    if (own.pub !== undefined && (await deps.waits(own.pub))) return;
    await deps.own.drop(own.id).catch(() => {}); // logged there; the next sweep asks the hub again
  }

  /** Ends one of this Mac's own at the hub; it stays kept, and the next sweep asks again, until the hub answered. */
  async function endOwn(own: Pick<OwnAttempt, 'id' | 'pub'>): Promise<'ended' | 'listed' | 'unasked'> {
    // The hub as it is reached now: a sign-out that ends this one is over before the next line has its answer.
    const client = deps.context()?.client ?? null;
    if (client === null || (own.pub !== undefined && (await deps.waits(own.pub)))) return 'unasked';
    const answer = await client.endAttempt(own.id);
    const over = answer.ok || (answer.kind === 'status' && ((answer.status === 404 && answer.error === 'unknown-enrollment') || (answer.status === 403 && answer.error === 'not-yours')));
    if (!over) {
      log(`the attempt ${own.id} was not ended: ${answer.kind}; asked again at the next sign-in`);
      return 'unasked';
    }
    log(`the attempt ${own.id} is ${answer.ok ? answer.value : 'not this Mac’s to end, or gone'}`);
    await forget(own);
    return answer.ok ? answer.value : 'ended';
  }

  async function endRun(generation: number, by: EnrollOwner): Promise<'ended' | 'listed' | 'unasked' | 'unmarked'> {
    const r = latest;
    if (r === null || r.generation !== generation || r.owner !== by) return 'unasked';
    if (run === r) {
      stop(r);
      run = null;
      log(`${r.generation} cancelled`);
      deps.changed();
    }
    return r.attempt ? endOwn({ id: r.id, ...(r.candidate === null ? {} : { pub: r.candidate.pub }) }) : 'unmarked';
  }

  async function attemptsOf(ref: string): ReturnType<Enrollment['attemptsOf']> {
    const at = deps.context();
    if (at === null || at.client === null) return null;
    const read = await at.client.attempts();
    return read.ok ? read.value.filter((a) => (a.key?.ref ?? a.ref) === ref).map((a) => ({ ...a, email: emailOf(a.by), mine: a.by === at.self.member })) : null;
  }

  async function sweep(): Promise<void> {
    const hub = deps.context()?.hub ?? null;
    if (hub === null || closed) return;
    for (const own of await deps.own.all()) if (own.hub === hub && !(run !== null && run.id === own.id && run.problem === null)) await endOwn(own);
  }

  async function endAttempt(id: string): Promise<EnrollEndResult> {
    const client = deps.context()?.client ?? null;
    if (client === null) return { ok: false, reason: 'hub', detail: 'the hub sign-in has ended' };
    const answer = await client.endAttempt(id);
    if (answer.ok) return { ok: true, state: answer.value };
    // Gone is as good as ended: nothing of it holds the name any more.
    if (answer.kind === 'status' && answer.status === 404 && answer.error === 'unknown-enrollment') return { ok: true, state: 'ended' };
    return answer.kind === 'status' ? { ok: false, reason: 'refused', detail: `${answer.status} ${answer.error ?? 'with no code'}` } : { ok: false, reason: 'hub' };
  }

  function done(r: Run, why: string): void {
    if (run !== r) return;
    stop(r);
    run = null;
    log(`${r.generation} done: ${why}`);
    if (r.attempt) background('forgetting the attempt', () => forget({ id: r.id, ...(r.candidate === null ? {} : { pub: r.candidate.pub }) }));
    deps.changed();
  }

  function schedule(r: Run): void {
    // A person is comparing the two screens. Keep the slower watch after the key arrives, and for SSH,
    // which tells us when to ask. Each next read is scheduled only once the last has answered.
    const comparing = r.owner === 'sheet' && r.candidate === null && now() < r.expires;
    r.timer = setTimeout(() => void tick(r), comparing ? Math.min(1_000, timing.ENROLL_POLL_MS) : timing.ENROLL_POLL_MS);
    (r.timer as { unref?: () => void }).unref?.();
  }

  /** Whether `r` polls on: a sign-in that ended drops it, an elapsed token ends it `expired`. */
  function standing(r: Run): boolean {
    if (run !== r || r.problem !== null || closed) return false;
    if (deps.context() === null) {
      // Signed out, or the session closed: nothing more is read for it.
      stop(r);
      run = null;
      log(`${r.generation} stopped: the sign-in ended`);
      deps.changed();
      return false;
    }
    // An attempt's time is the hub's to say: a key posted while this Mac slept gave it a day.
    if (now() >= r.expires && !r.attempt) {
      end(r, 'expired');
      return false;
    }
    return true;
  }

  async function tick(r: Run): Promise<void> {
    r.timer = null;
    if (!standing(r)) return;
    r.polling = poll(r).catch((error: unknown) => log(`${r.generation}: a poll failed: ${(error as Error).message}`));
    await r.polling;
    r.polling = null;
    if (standing(r)) schedule(r);
  }

  async function posted(generation: number): Promise<void> {
    const r = run;
    if (r === null || r.owner !== 'ssh' || r.generation !== generation) return;
    // That read may predate the post. Let it finish before bringing its next poll forward.
    if (r.polling !== null) await r.polling;
    if (!live(r) || r.candidate !== null || r.polling !== null) return;
    stop(r);
    await tick(r);
  }

  /** The key's ref is the one its name is bound to for the life of the org, and a re-enrollment's is the machine's. */
  function bindingHolds(state: OrgState, r: Run, key: EnrollmentKey): boolean {
    const bound = state.machineNames.find((n) => sameName(n.name, key.machine));
    return (bound === undefined || bound.ref === key.ref) && (r.replace === null || key.ref === r.replace);
  }

  /**
   * One read of the posted key judged: the key, when it is this enrollment's (the candidate's own, once one is frozen),
   * or `ended` (the hub refused the read for good, or another key was posted after the candidate), or null (none yet,
   * not this enrollment's, or no answer: polling goes on).
   */
  async function judged(r: Run, read: HubResult<EnrollmentKey>): Promise<EnrollmentKey | 'ended' | null> {
    if (!read.ok) {
      if (read.kind === 'status' && read.status === 403 && read.error === 'not-yours') end(r, 'not-yours');
      else if (read.kind === 'status' && read.status === 404 && read.error === 'unknown-enrollment') end(r, 'unknown-enrollment');
      else return null;
      return 'ended';
    }
    const key = read.value;
    if (r.candidate !== null) {
      if (sameKey(key, r.candidate)) return key;
      end(r, 'key-changed');
      return 'ended';
    }
    if (!sameName(key.machine, r.name)) {
      log(`${r.generation}: a key posted under another name is not this enrollment's`);
      return null;
    }
    if (!(await verifyEnrollmentMac(r.k, { name: key.machine, machinePub: key.pub, ref: key.ref, tokenId: r.id }, key.mac))) {
      log(`${r.generation}: a key whose MAC is not under this code's secret is not this enrollment's`);
      return null;
    }
    return key;
  }

  /** The key posted under `r`, as the hub answers it; `ended` where the hub says that the attempt is over, or can't go on. */
  async function keyOf(r: Run, client: HubClient): Promise<HubResult<EnrollmentKey> | 'ended'> {
    if (!r.attempt) return client.enrollmentKey(r.id);
    const read: HubResult<HubAttempt> = await client.attempt(r.id);
    if (!read.ok || run !== r) return read.ok ? 'ended' : read;
    const { state, ended, ender, problem, ends, key, name } = read.value;
    if (state === 'ended') {
      r.ended = ended ?? null;
      const at = deps.context();
      r.ender = ender === undefined || at === null ? null : { name: memberNames(at.head.state.members).get(ender) ?? FORMER_MEMBER, you: ender === at.self.member };
      end(r, 'ended');
      return 'ended';
    }
    if (problem !== undefined) {
      r.holder = problem.holder ?? null;
      if (problem.code === 'held') {
        const others = await client.attempts();
        const at = deps.context();
        const other = others.ok ? others.value.find((a) => a.id === problem.attempt) : undefined;
        if (run !== r || (others.ok && other === undefined)) return { ok: false, kind: 'status', status: 404, error: 'no-key' }; // over meanwhile: the machine may use the code again
        if (other !== undefined && at !== null) r.underWay = underWayOf(at, other);
      }
      end(r, problem.code);
      return 'ended';
    }
    // The attempt's own time from here (a day once its key is posted), never past what the hub gives one.
    const until = ends === null ? NaN : Date.parse(ends);
    if (!Number.isNaN(until) && until !== r.expires) {
      r.expires = Math.min(until, now() + REPLACED_KEY_S * 1000);
      deps.changed();
    }
    if (now() >= r.expires) {
      end(r, 'expired');
      return 'ended';
    }
    return key?.mac === undefined ? { ok: false, kind: 'status', status: 404, error: 'no-key' } : { ok: true, value: { machine: name, pub: key.pub, ref: key.ref, mac: key.mac } };
  }

  async function poll(r: Run): Promise<void> {
    const ctx = deps.context();
    if (ctx === null) return;
    const c = r.candidate;
    if (c !== null && ctx.head.state.machines.some((m) => m.ref === c.ref && m.pub === c.pub)) return done(r, 'the held org state lists the key');
    if (ctx.client === null) return;
    const read = await keyOf(r, ctx.client);
    if (!live(r) || read === 'ended') return;
    const found = await judged(r, read);
    if (!live(r) || found === null || found === 'ended' || r.candidate !== null) return;
    if (!bindingHolds((deps.context() ?? ctx).head.state, r, found)) return end(r, 'machine-names');
    const candidate: Candidate = { ...found, keyId: await keyId(found.pub), digest: await digestOf(canonicalize({ name: found.machine, ref: found.ref, pub: found.pub })) };
    // Kept before it is shown: the signer and the sweep know the attempt's signed state by this key.
    if (r.attempt) await deps.own.posted(r.id, candidate.pub);
    if (!live(r) || r.candidate !== null) return;
    r.candidate = candidate;
    log(`${r.generation}: ${found.machine} posted its key ${candidate.keyId}; it is shown to compare`);
    deps.changed();
  }

  const no = (reason: EnrollRefusal['reason'], detail: string): EnrollRefusal => ({ ok: false, reason, detail });

  function mayEnroll(): EnrollRefusal | null {
    if (closed) return no('busy', 'the org session is closed');
    if (starting !== null || (run !== null && live(run))) return no('busy', 'an enrollment is under way: cancel it first');
    if (deps.busy()) return no('busy', 'another org attempt is under way');
    const ctx = deps.context();
    if (ctx === null) return no('not-root', 'this Mac is not signed in to the org');
    if (ctx.head.state.members.find((m) => m.id === ctx.self.member)?.role !== 'admin') return no('not-admin', 'Only an admin enrolls a machine');
    if (!ctx.maySign) return no('not-root', CANT_SIGN);
    if (ctx.client === null) return no('hub', 'the hub sign-in has ended');
    return null;
  }

  /** The name a start enrolls, and the ref it replaces, or the name's refusal; judged on `state`. */
  function judgeName(state: OrgState, certificates: Certificates, input: EnrollInput): EnrollRefusal | { name: string; replace: string | null } {
    if (!isMachineName(input.name)) return no('shape', `${JSON.stringify(input.name)} is not an admitted machine name`);
    if (input.replace !== undefined) {
      const entry = state.machines.find((m) => m.ref === input.replace);
      if (entry === undefined) {
        return certificates.certs.some((c) => c.body.machine === input.replace)
          ? no('certified-machine', "a certified machine is enrolled again through its delegation, never from here")
          : no('no-machine', 'the org state lists no machine by that ref');
      }
      if (!sameName(entry.name, input.name)) return no('shape', `a re-enrollment names the machine it replaces, ${entry.name}`);
      return { name: entry.name, replace: entry.ref };
    }
    const listed = state.machines.find((m) => sameName(m.name, input.name));
    if (listed !== undefined) return no('machine-name-taken', `${listed.name} is listed: re-enroll it from its row`);
    const prefix = prefixOver(state, input.name);
    if (prefix !== null) return no('prefix-names-machine', `${input.name} falls under the delegation prefix ${prefix}`);
    // RW11 H3: the name of a computer the org no longer lists is that computer's for good. Another one is refused now where its
    // ref is known, and the person asked where it isn't, instead of at its key, when everything is done.
    const bound = state.machineNames.find((n) => sameName(n.name, input.name));
    if (bound !== undefined && input.same !== true && bound.ref !== input.ref) {
      const suggest = freeName(state, input.name);
      return { ...no('name-bound', `${bound.name} belonged to another machine, and stays its name for the life of the org`), ...(suggest === undefined ? {} : { suggest }) };
    }
    return { name: input.name, replace: null };
  }

  /** A name near `name` nobody has or had: `studio-2`, `studio-3`, …; `studio2`, … where a delegation has every `studio-…`. */
  function freeName(state: OrgState, name: string): string | undefined {
    const base = name.replace(/-\d+$/, '').slice(0, 58);
    const had = new Set([...state.machines, ...state.machineNames].map((m) => machineNameKey(m.name)));
    for (const joint of ['-', '']) {
      for (let n = 2; n <= had.size + 100; n++) {
        const free = `${base}${joint}${n}`;
        if (!had.has(machineNameKey(free)) && isMachineName(free) && prefixOver(state, free) === null) return free;
      }
    }
    return undefined;
  }

  function checkName(input: { name: string; ref?: string }): EnrollRefusal | null {
    const ctx = deps.context();
    if (ctx === null) return no('not-root', 'this Mac is not signed in to the org');
    const judged = judgeName(ctx.head.state, ctx.certificates, input);
    return 'ok' in judged ? judged : null;
  }

  async function start(input: EnrollInput, asker: ClientId, owner: EnrollOwner): Promise<EnrollStartResult> {
    const refused = mayEnroll();
    if (refused !== null) return refused;
    const ctx = deps.context()!;
    const judged = judgeName(ctx.head.state, ctx.certificates, input);
    if ('ok' in judged) return judged;
    const { name, replace } = judged;
    const client = ctx.client!;

    const mark = { asker, owner };
    starting = mark;
    let minted: Awaited<ReturnType<HubClient['mintEnrollment']>>;
    try {
      minted = await client.mintEnrollment({ ttl_s: ENROLL_TTL_S, attempt: true, ...(replace === null ? { name } : { machine: name }) });
    } catch (error) {
      if (starting === mark) starting = null;
      throw error;
    }
    // Its id is on disk before its code is shown, a cancelled one's too: whatever stops this app, the next sign-in ends it.
    let unkept: string | null = null;
    if (minted.ok && minted.value.attempt) await deps.own.add({ id: minted.value.id, hub: ctx.hub, name, made: new Date(now()).toISOString() }).catch((error: unknown) => void (unkept = (error as Error).message));
    const unshown = () => {
      if (minted.ok && minted.value.attempt) background('ending the attempt', () => endOwn({ id: (minted as { value: { id: string } }).value.id }));
    };
    if (unkept !== null && starting === mark) {
      starting = null;
      unshown();
      return no('refused', `this Mac couldn’t write the enrollment down, so its code isn’t shown: ${unkept as string}`);
    }
    if (starting !== mark) {
      unshown();
      return no('cancelled', 'the enrollment was cancelled while its token was minted: nothing was shown');
    }
    starting = null;
    const at = deps.context();
    if (closed || at === null) unshown();
    if (closed || at === null) return no('cancelled', 'the sign-in ended while the token was minted: nothing was shown');
    if (!minted.ok) {
      if (minted.kind === 'status' && minted.status === 409 && minted.error === 'attempt-open') return underWay(client, at, name);
      return minted.kind === 'status'
        ? no('refused', `${minted.status} ${minted.error ?? 'with no code'}`)
        : no('hub', minted.kind === 'unreachable' ? `the hub was not reached: ${minted.detail}` : 'the hub sign-in has ended');
    }
    const k = crypto.getRandomValues(new Uint8Array(ENROLL_SECRET_BYTES));
    const { root } = at.head.state;
    const code = encodeEnrollmentCodeV2({ hub: at.hub, token: minted.value.token, roots: [...root.keys], recoveryPub: root.recoveryPub, k: base64urlEncode(k), machine: name });
    if (run !== null) {
      stop(run);
      if (run.problem === null) leave(run); // past its time by this Mac's clock, and not yet asked about
    }
    const expires = Math.min(Date.parse(minted.value.expires), now() + ENROLL_TTL_S * 1000);
    const r: Run = { generation: ++generations, name, replace, id: minted.value.id, attempt: minted.value.attempt, ended: null, ender: null, holder: null, underWay: null, k, expires, candidate: null, problem: null, timer: null, polling: null, approving: false, asker, owner, matched: null };
    run = r;
    latest = r;
    schedule(r);
    log(`${r.generation}: ${replace === null ? '' : 're-'}enrolling ${name}, until ${new Date(expires).toISOString()}`);
    deps.changed();
    return { ok: true, code, expires: new Date(expires).toISOString(), generation: r.generation };
  }

  /** The refusal of a name another enrollment holds: whose it is and since when, as the hub shows it to this account. */
  async function underWay(client: HubClient, at: EnrollmentContext, name: string): Promise<EnrollRefusal> {
    const refusal = no('attempt-open', `another enrollment of ${name} is under way`);
    const read = await client.attempts();
    const other = read.ok ? read.value.find((a) => sameName(a.name, name) && a.state !== 'open') : undefined;
    if (other === undefined) return refusal;
    return { ...refusal, underWay: underWayOf(at, other) };
  }

  const emailOf = (member: string): string | null => deps.context()?.head.state.members.find((m) => m.id === member)?.email ?? null;
  const underWayOf = (at: EnrollmentContext, other: HubAttempt): EnrollUnderWay => ({
    id: other.id,
    by: emailOf(other.by),
    since: other.created,
    mine: other.by === at.self.member,
  });

  async function approve(input: { generation: number; digest: string }, by: EnrollOwner): Promise<SignResult> {
    const r = run;
    // A refusal before the signer is asked carries `kept: false`: nothing was signed or kept (A34).
    const unsigned = (reason: Extract<SignResult, { ok: false }>['reason'], detail: string): SignResult => ({ ok: false, reason, detail, kept: false });
    if (r === null || r.owner !== by || r.generation !== input.generation || r.candidate === null || r.candidate.digest !== input.digest) {
      return unsigned('stale', 'this is not the enrollment or the key that was shown: nothing was signed');
    }
    if (r.owner === 'ssh' && r.matched !== input.digest) return unsigned('stale', "the machine's keys were not compared with this candidate: nothing was signed");
    if (!live(r)) return unsigned('stale', ENDED);
    if (r.approving) return unsigned('busy', 'this enrollment is being approved');
    const ctx = deps.context();
    if (ctx === null) return unsigned('not-root', 'this Mac is not signed in to the org');
    if (ctx.client === null) return unsigned('hub', 'the hub sign-in has ended: sign in again to approve');
    r.approving = true;
    try {
      // What is signed is what was shown: the key read again, the same key answering.
      const read = await keyOf(r, ctx.client);
      if (read === 'ended') return unsigned('enroll-ended', ENDED);
      if (!live(r)) return unsigned('stale', ENDED);
      const found = await judged(r, read);
      if (found === 'ended') return unsigned('stale', r.problem === 'key-changed' ? CHANGED : ENDED);
      if (found === null) return unsigned('hub', "the machine's key did not read: try again");
      const c = r.candidate;
      const at = deps.context() ?? ctx;
      if (!bindingHolds(at.head.state, r, c)) {
        end(r, 'machine-names');
        return unsigned('refused', `${c.machine} is bound to another ref for the life of the org: nothing was signed`);
      }
      const change: OrgChange = r.replace === null ? { kind: 'machine.add', name: c.machine, ref: c.ref, pub: c.pub, owners: [at.self.member] } : { kind: 'machine.replace', ref: r.replace, pub: c.pub };
      let composed: Edit;
      try {
        composed = await composeChange(at.head.state, change, at.self, at.certificates, { replacedKeyS: r.attempt ? REPLACED_KEY_S : 0 });
      } catch (error) {
        if (error instanceof StaleEdit) return unsigned('stale', error.message);
        if (error instanceof RefusedEdit) return unsigned('refused', error.message);
        throw error;
      }
      const result = await deps.sign({
        summary: composed.summary,
        lines: composed.lines,
        live: () => live(r),
        async apply(draft) {
          if (!live(r)) throw new StaleEdit(ENDED);
          await composed.apply(draft);
        },
      });
      if (result.ok) {
        // The poll may have seen it listed first, while the signed state still waited: it kept the attempt then (`forget`).
        if (run !== r && r.attempt) background('forgetting the attempt', () => forget({ id: r.id, pub: c.pub }));
        done(r, `listed at version ${result.version}`);
      }
      else if (result.reason === 'enroll-ended') {
        // the hub ended it before it took the signed state: asked who did, or whether its day was over, and ended whatever it says
        await keyOf(r, ctx.client).catch(() => null);
        end(r, 'ended');
      }
      return result;
    } finally {
      r.approving = false;
    }
  }

  function dropped(pub: string, ended: boolean): boolean {
    const r = run;
    if (r === null || r.candidate?.pub !== pub) return false;
    if (r.approving || (r.owner === 'sheet' && ended)) return true; // the open sheet says an end from the status
    if (r.owner === 'ssh') clear(r);
    return false;
  }

  function matched(generation: number, digest: string): void {
    const r = run;
    if (r === null || r.owner !== 'ssh' || r.generation !== generation || r.candidate?.digest !== digest) return;
    r.matched = digest;
    log(`${r.generation}: the machine's keys match the candidate`);
  }

  function cancel(): void {
    starting = null;
    if (run !== null) clear(run);
  }

  /** Clears `r`, the current run, and says so. */
  function clear(r: Run): void {
    stop(r);
    run = null;
    log(`${r.generation} cancelled`);
    if (r.problem === null) leave(r);
    deps.changed();
  }

  function cancelRun({ generation }: { generation: number | null }, asker: ClientId, by: EnrollOwner): EnrollCancelResult {
    const no = (detail: string): EnrollCancelResult => ({ ok: false, reason: 'not-current', detail: `${detail}: nothing was cancelled` });
    if (generation === null) {
      // The sender's own start: its mint, or the run it made that the window hasn't been shown yet. A start refused
      // (busy) recorded nothing, so its window's null reaches nothing.
      if (starting !== null && starting.asker === asker && starting.owner === by) {
        starting = null;
        log('a start cancelled while its token was minted');
        return { ok: true };
      }
      if (run === null || run.asker !== asker || run.owner !== by) return no('no start of this window’s is under way');
      clear(run);
      return { ok: true };
    }
    if (run === null || run.generation !== generation) return no(`enrollment ${generation} is not the one running (${run === null ? 'none' : run.generation} is)`);
    if (run.owner !== by) return no(`enrollment ${generation} is ${by === 'sheet' ? 'an SSH run’s' : 'the enrollment sheet’s'}`);
    clear(run); // its run alone: a start being minted after it is another window's to cancel
    return { ok: true };
  }

  async function close(): Promise<void> {
    const polling = run?.polling ?? null;
    closed = true;
    cancel();
    await polling;
  }

  function status(): OrgEnrollingStatus {
    const r = run;
    if (r === null) return null;
    const c = r.candidate;
    return {
      generation: r.generation,
      name: r.name,
      replace: r.replace,
      expires: new Date(r.expires).toISOString(),
      candidate: c === null ? null : { name: c.machine, ref: c.ref, keyId: c.keyId, digest: c.digest },
      problem: r.problem ?? (now() >= r.expires && !r.attempt ? 'expired' : null),
      owner: r.owner,
      beside: r.attempt,
      ended: r.ended,
      ender: r.ender,
      holder: r.holder,
      ...(r.underWay === null ? {} : { underWay: r.underWay }),
    };
  }

  return { status, running: () => starting !== null || (run !== null && live(run)), mayEnroll, checkName, start, endAttempt, endRun, attemptsOf, sweep, approve, posted, matched, dropped, cancel, cancelRun, close };
}
