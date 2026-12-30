// Enrollment (O10 M2; RL §5.3). Attended: a member's app gives the machine a v2 code (`smns-enroll-v2.`: the hub, a
// one-time token, the org's root key ids and recovery key, and a pairing secret `k` that never reaches the hub). The
// endpoint mints its machine key, redeems the token for its Access service token, posts its key and ref with a MAC under
// `k` (which the member's device checks before it signs the machine into the state, so a hub that swaps the key is
// caught), writes its state, and is `org-listed` once a head it verified lists its ref with its key. At a hub that keeps
// attempts, for an app that asked for one, all of that is written beside what is in force and takes its place only once it
// is listed (attempt.ts, RW11 H3). Delegated: a VM
// redeems a provisioning token and certifies its own key with its delegation's key (provision.ts, O14 M1), live once
// `verifyMachineCert` accepts the certificate against the state. The code and `k` are never written anywhere.
import type { LocalEnrollment, LocalRefusal } from '@shared/machine/local-enrollment';
import {
  base64urlDecode,
  enrollmentMac,
  generateSigningKey,
  importSigningKey,
  keyId,
  machineKeys,
  NO_CERTIFICATES,
  verifyMachineCert,
  type Certificates,
  type OrgState,
  type SignedOrgState,
  type SigningKey,
} from 'org-protocol';
import { createHash } from 'node:crypto';
import { decodeEnrollmentCodeV2, MACHINE_KEY_PATH, REDEEM_PATH, type Redeemed } from 'desk-hub/protocol';
import { admittedRequest, fetchOrgState, hubRequest, refusalOf, type Credentials, type HubDeps } from './hub-http';
import { REDEEM_BUDGET_MS } from '@shared/machine/enroll-budgets'; // board ticket 934: beside ADMIT_MS, where the command line reads both
import { KeyRefused, sameAuthority, type HeldAttempt } from './attempt';
import type { EndpointOrg, SyncResult } from './org-sync';
import type { AttemptFile, EndpointState, EnrollmentFile } from './state/store';

/** Where an enrollment lands: the endpoint's state and org view, the profile's ref, and the machine key it then holds. */
export type EnrollContext = {
  state: EndpointState;
  org: EndpointOrg;
  /** The enrollment under way beside the one in force (RW11 H3). */
  attempt: HeldAttempt;
  ref: string;
  deps: HubDeps;
  log: (line: string) => void;
  /** The machine key now in force: the endpoint reloads it from what was just written. */
  keyChanged(key: SigningKey): void;
  /**
   * Runs a change of the machine's enrollment after every one already begun (an enrollment's or provisioning's steps up
   * to its write set, a retirement, an unenroll; O14 M1): no hub answer one awaits is written over another's result. A
   * wait for the listing runs outside it.
   */
  lifecycle<T>(run: () => Promise<T>): Promise<T>;
  /** RL10's kept records were moved aside for an enrollment under another authority: their caches are dropped. */
  recordsMoved(): void;
};

export type EnrollmentState = { state: 'hub-confirmed' | 'org-listed'; name: string; org: string; ref: string };

/** A refusal the command line reports as it stands (exit 1). */
export class EnrollError extends Error {
  constructor(message: string, readonly reason: LocalRefusal = 'denied') {
    super(message);
    this.name = 'EnrollError';
  }
}

function hubReason(error: string, fallback: LocalRefusal): LocalRefusal {
  switch (error) {
    case 'expired': return 'expired';
    case 'confirmed':
    case 'token-used': return 'used';
    case 'unknown-token': return 'unknown';
    case 'name-taken': return 'taken';
    case 'name-retired': return 'retired';
    case 'ref-taken': return 'copied';
    case 'attempt-open': return 'open';
    case 'not-active': return 'inactive';
    case 'busy':
    case 'mint-failed': return 'busy';
    case 'attempt-ended': return 'ended';
    default: return fallback;
  }
}

// A legacy key not listed yet and a key that lost its listing both say hub-confirmed. Only a
// verified head retiring/revoking this very key and no longer listing its ref proves removal.
function removed(ctx: EnrollContext): boolean {
  const key = ctx.state.machineKey;
  if (key === null || !ctx.org.ready || inForce(ctx)) return false;
  const head = ctx.org.head().state;
  return head.retired.some(r => r.keyId === key.keyId) || head.revoked.some(r => r.keyId === key.keyId);
}

// The hub supplied this identifier when the code was used. Show a readable slug, never
// arbitrary terminal text, an opaque hex id or a claim that we have verified its identity.
const orgLabel = (org: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(org) && !/^[0-9a-f-]{16,}$/i.test(org) ? org : undefined;

/** The comparison on this machine, never its credentials or the enrollment code. Prefer the key waiting
 * beside the one in force. An older hub's unlisted enrollment isn't an attempt we can safely end. */
function standing(ctx: EnrollContext): LocalEnrollment {
  const { state } = ctx;
  if (state.refusing !== null) return { state: 'refused', reason: 'storage' };
  const a = state.attempt;
  if (a !== null) {
    const identity = { name: a.name, ref: a.ref, keyId: a.machineKey.keyId, org: orgLabel(a.org) };
    if (ctx.attempt.writing) return { state: 'waiting', ...identity, canEnd: false, problem: 'writing' };
    const problem = ctx.attempt.refused !== undefined ? 'verification' : a.posted === undefined ? 'posting' : undefined;
    return { state: 'waiting', ...identity, canEnd: true, problem };
  }
  const e = state.enrolled ? state.enrollment : null;
  if (e === null || state.machineKey === null || removed(ctx)) return { state: 'empty' };
  const identity = { name: e.name, ref: e.ref, keyId: state.machineKey.keyId, org: orgLabel(e.org) };
  return e.state === 'org-listed' ? { state: 'approved', ...identity } : { state: 'waiting', ...identity, canEnd: false };
}

/** A window starts only on an empty machine. A stale window must not replace a key or give up another
 * attempt, so compare under the same lock as the write. The terminal keeps enroll's explicit flags. */
export async function localEnrollment(ctx: EnrollContext, args: readonly string[], secret: string | undefined, prompt?: { name?: string; replace: boolean }): Promise<LocalEnrollment> {
  if (args.length === 0 || args[0] === 'watch') {
    const read = standing(ctx);
    const failed = ctx.attempt.lastRefusal;
    if (failed !== null && failed.keyId === args[1] && (read.state === 'empty' || read.state === 'approved')) read.refusal = hubReason(failed.reason, 'key');
    return read;
  }
  try {
    return await ctx.lifecycle(async (): Promise<LocalEnrollment> => {
      if (args[0] === 'end') {
        if (ctx.state.attempt === null || ctx.state.attempt.machineKey.keyId !== args[1]) return { state: 'refused', reason: 'changed' };
        if (ctx.attempt.writing) return standing(ctx);
        await ctx.attempt.giveUp();
        if (ctx.attempt.writing) return standing(ctx);
        if (ctx.state.attempt !== null) return { state: 'refused', reason: 'unconfirmed' };
      } else {
        if (prompt === undefined && args[0] !== 'start') return { state: 'refused', reason: 'invalid' };
        if (!secret?.trim()) return { state: 'refused', reason: 'invalid' };
        if (!prompt && ctx.state.attempt !== null) return { state: 'refused', reason: 'changed' };
        if (!prompt && ctx.state.enrolled && !removed(ctx)) return { state: 'refused', reason: 'already' };
        const sent = await enrollWithHub(ctx, { code: secret, ...(prompt ?? { replace: false }), follow: true });
        // The watcher can finish while the key's POST is still on the way back. A replacement
        // that lost then exposes the *old* listed key, which isn't approval of this request.
        if (sent !== null && ctx.state.attempt?.id !== sent.id && ctx.state.enrollment?.enrollment !== sent.id) return { state: 'refused', reason: 'ended' };
      }
      return standing(ctx);
    });
  } catch (error) {
    return { state: 'refused', reason: error instanceof EnrollError ? error.reason : (error as NodeJS.ErrnoException).code === 'ENOSPC' ? 'writing' : 'unreachable' };
  }
}

/** How often `--wait` reads the org state again. */
const LISTING_POLL_MS = 2000;

/**
 * `mawsd endpoint enroll`: steps 1–6 of M2's enrollment. Resolves `org-listed` once a verified head lists the machine,
 * else `hub-confirmed` at the deadline (`waitMs` from the key's acceptance; 0 reads the state once), with the refusal
 * of the last read when it was refused.
 */
export async function enrollAttended(ctx: EnrollContext, input: { code: string; name?: string; replace: boolean; waitMs: number }): Promise<{ result: EnrollmentState; refused?: string }> {
  const { state, deps } = ctx;
  const attempt = await ctx.lifecycle(() => enrollWithHub(ctx, input));
  const deadline = deps.now() + input.waitMs;
  if (attempt !== null) return awaitAttempt(ctx, attempt, deadline);
  for (;;) {
    const read = await syncAndPromote(ctx, deadline);
    refuseIfUnenrolled(state);
    if (read.listed) return { result: current(state) };
    if (deps.now() >= deadline) return { result: current(state), ...(read.refused === undefined ? {} : { refused: read.refused }) };
    await deps.sleep(Math.min(LISTING_POLL_MS, Math.max(0, deadline - deps.now())));
  }
}

/** The wait of an attempt (RW11 H3): `org-listed` once a state lists its key and the machine changed over; refused once it ended. */
async function awaitAttempt(ctx: EnrollContext, attempt: EnrollmentState & { id: string }, deadline: number): Promise<{ result: EnrollmentState; refused?: string }> {
  const { state, deps } = ctx;
  const { id, ...waiting } = attempt;
  for (;;) {
    await ctx.attempt.look();
    if (state.enrolled && state.enrollment?.enrollment === id) return { result: current(state) };
    if (state.attempt?.id !== id) throw new EnrollError(`the enrollment as ${waiting.name} ended before it was approved: nothing of it is left here, and its code is used up`, 'ended');
    const refused = ctx.attempt.refused;
    if (deps.now() >= deadline) return { result: waiting, ...(refused === undefined ? {} : { refused }) };
    await deps.sleep(Math.min(LISTING_POLL_MS, Math.max(0, deadline - deps.now())));
  }
}

/**
 * Whether what is in force keeps this machine's enrollment to itself, so that another code needs `--replace`: it does while
 * the head lists the ref, or none was read yet; a certificate always does. One the org no longer lists is in nobody's way.
 */
function inForce(ctx: EnrollContext): boolean {
  const held = ctx.state.enrolled ? ctx.state.enrollment : null;
  if (held === null) return false;
  return held.cert !== undefined || !ctx.org.ready || ctx.org.head().state.machines.some((m) => m.ref === held.ref);
}

/**
 * Settles the attempt held before another begins, since a machine has one: it is given up at its hub, or, where a state
 * listed it first, the machine has changed over and the new code is not used.
 */
export async function settleAttempt(ctx: EnrollContext, hub: string): Promise<void> {
  const before = ctx.state.attempt;
  if (before === null) return;
  const word = await ctx.attempt.giveUp();
  if (word === 'taken') throw new EnrollError(`the enrollment begun before was approved meanwhile: this machine is ${before.name} in ${before.org} now, and the new code was not used`, 'approved');
  if (ctx.state.attempt === null) return;
  // Half written: its file is the only whole copy of who this machine is now, and goes when the rest is on disk.
  if (ctx.state.attempt.taken !== undefined) throw new EnrollError(`${before.name} is changing over to its new key in ${before.org}, and this machine couldn't write that down yet (is its disk full?): the new code was not used; try again`, 'writing');
  // Its hub is not the new code's and says nothing: whatever it does with the attempt, nothing here follows it any more.
  if (before.hub !== hub) return ctx.attempt.drop();
  throw new EnrollError(`the hub could not be asked about the enrollment begun before, as ${before.name}: try again`, 'earlier');
}

/**
 * Steps 1–5: the redemption and the key's post. For an attempt (the hub's answer says so) they leave `attempt.json` alone
 * and answer it; for any other the state `hub-confirmed`, and null.
 */
async function enrollWithHub(ctx: EnrollContext, input: { code: string; name?: string; replace: boolean; follow?: boolean }): Promise<(EnrollmentState & { id: string }) | null> {
  const { state, deps } = ctx;
  refuseIfRefused(state);
  const digest = createHash('sha256').update(input.code.trim()).digest('hex');
  if (state.attempt?.code === digest) return postAttempt(ctx, input.follow); // the same code again: the attempt it began goes on
  const held = state.enrolled ? state.enrollment : null;
  if (held !== null && !input.replace && inForce(ctx)) throw new EnrollError(`already enrolled as ${held.name} in ${held.org}: \`enroll --replace\` re-enrolls with a new key`, 'already');
  let code: ReturnType<typeof decodeEnrollmentCodeV2>;
  try {
    code = decodeEnrollmentCodeV2(input.code.trim());
  } catch (error) {
    throw new EnrollError(`not an enrollment code: ${(error as Error).message.replace(/^enrollment code: /, '')}`, 'invalid');
  }
  const name = input.name ?? code.machine ?? (input.replace ? held?.name : undefined);
  if (name === undefined) throw new EnrollError('the code names no machine: give its name with --name', 'unnamed');

  await settleAttempt(ctx, code.hub);
  const key = await generateSigningKey(true);
  const pins = { roots: code.roots, recoveryPub: code.recoveryPub };
  const redeemed = await redeem(deps, code.hub, code.token, name, ctx.ref);
  if (redeemed.enrollment === undefined) throw new EnrollError('the hub answered no enrollment id: it is older than the v2 enrollment', 'older');
  refuseOtherOrg(state, redeemed.org, pins);
  const credentials = { clientId: redeemed.client_id, clientSecret: redeemed.client_secret };
  const mac = await enrollmentMac(base64urlDecode(code.k), { name: redeemed.machine, machinePub: key.pub, ref: ctx.ref, tokenId: redeemed.enrollment });
  if (redeemed.attempt === true) {
    const at = new Date(deps.now()).toISOString();
    const jwk = (await crypto.subtle.exportKey('jwk', key.privateKey)) as JsonWebKey;
    const org = redeemed.org;
    ctx.attempt.begin(
      {
        version: 1,
        id: redeemed.enrollment,
        name: redeemed.machine,
        ref: ctx.ref,
        org,
        hub: code.hub,
        credentials,
        pins,
        machineKey: { keyId: await keyId(key.pub), jwk, created: at },
        mac,
        code: digest,
        at,
        ...(holdsOrg(state, org, pins) ? {} : { chain: { version: 1, org, pinned: pins, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 } }),
      },
      await importSigningKey(jwk),
    );
    return postAttempt(ctx, input.follow);
  }
  const posted = await admittedRequest(deps, code.hub, MACHINE_KEY_PATH, credentials, { pub: key.pub, ref: ctx.ref, mac });
  if (posted.status !== 200 && posted.status !== 201) {
    const error = await refusalOf(posted);
    throw new EnrollError(`the hub refused the machine's key: ${posted.status} ${error}`, hubReason(error, 'key'));
  }
  await posted.body?.cancel();

  await writeEnrollment(ctx, key, input.replace && held !== null, {
    version: 1,
    state: 'hub-confirmed',
    name: redeemed.machine,
    ref: ctx.ref,
    org: redeemed.org,
    hub: code.hub,
    enrollment: redeemed.enrollment,
    credentials,
    at: new Date(deps.now()).toISOString(),
  }, pins);
  ctx.log(`endpoint: enrolled with the hub as ${redeemed.machine} in ${redeemed.org}${input.replace ? ' (a new key; the ref and the grants in force kept)' : ''}`);
  return null;
}

/** The held attempt's key posted, or posted already. */
async function postAttempt(ctx: EnrollContext, follow = false): Promise<EnrollmentState & { id: string }> {
  const a = ctx.state.attempt as AttemptFile;
  try {
    await ctx.attempt.post();
    ctx.log(`endpoint: the hub holds the key of an attempt to enroll as ${a.name} in ${a.org}: it waits to be approved${ctx.state.enrolled ? ', and the machine goes on under the key it has' : ''}`);
  } catch (error) {
    // A lost reply is not a lost enrollment. The watcher retries the same saved key, which
    // the other Mac might already be comparing. A definitive refusal destroyed the attempt.
    if (!follow || (ctx.state.attempt?.id !== a.id && ctx.state.enrollment?.enrollment !== a.id)) {
      throw error instanceof KeyRefused ? new EnrollError(error.message, hubReason(error.refusal, 'key')) : error;
    }
  }
  return { id: a.id, state: 'hub-confirmed', name: a.name, org: a.org, ref: a.ref };
}

/** A read under `--wait` has at least this long for each page, however near the wait's end. */
const READ_FLOOR_MS = 10_000;

/**
 * Reads the hub's org state and adopts what verifies; promotes a `hub-confirmed` enrollment the head now lists. Each page
 * has the request deadline, or, under `--wait` (`until`), what is left of the wait and at least `READ_FLOOR_MS`.
 */
export async function syncAndPromote(ctx: EnrollContext, until?: number): Promise<{ listed: boolean; refused?: string; caughtUp: boolean }> {
  const enrollment = ctx.state.enrollment;
  if (enrollment === null) return { listed: false, caughtUp: false };
  let read: SyncResult | null = null;
  const timeout = () => (until === undefined ? undefined : Math.max(READ_FLOOR_MS, until - ctx.deps.now()));
  try {
    read = await ctx.org.sync((since) => fetchOrgState(ctx.deps, enrollment.hub, enrollment.credentials, since, timeout()));
  } catch (error) {
    ctx.log(`endpoint: the org state could not be read: ${(error as Error).message}`);
  }
  const listed = await promoteIfListed(ctx);
  return { listed, ...(read?.refused === undefined ? {} : { refused: read.refused }), caughtUp: read?.caughtUp === true };
}

/**
 * Writes `org-listed` once the machine speaks for its ref in the head (`speaksFor`), for the key on disk: the record and
 * the key a re-enrollment writes are judged together, never the new record by the old key.
 */
export async function promoteIfListed(ctx: Pick<EnrollContext, 'state' | 'org' | 'deps' | 'log'>): Promise<boolean> {
  const { enrollment, machineKey } = ctx.state;
  if (enrollment === null || machineKey === null || !ctx.org.ready) return false;
  if (enrollment.state === 'org-listed') return true;
  if (!(await speaksFor(ctx.org.head(), ctx.org.certificates(), enrollment, machineKey.keyId, new Date(ctx.deps.now())))) return false;
  // What was written while this was judged (a re-enrollment, the endpoint's own reconciliation) stands as written.
  if (ctx.state.enrollment !== enrollment || ctx.state.machineKey !== machineKey) return ctx.state.enrollment?.state === 'org-listed';
  ctx.state.setEnrollment({ ...enrollment, state: 'org-listed' });
  ctx.log(`endpoint: ${enrollment.name} is listed in the org state at version ${ctx.org.head().state.version}`);
  return true;
}

/**
 * Whether the key on disk speaks for the machine's ref in `head` and `certificates`, as a device judges it at the
 * handshake: the head lists the ref with that key (attended) or accepts its certificate (delegated, its delegation
 * present and unexpired), the key is neither revoked nor retired, and it is among the ref's live, uncontested keys
 * (`machineKeys`: a certificate its delegation retired, or one a rival certificate contests, is not). Losing it takes
 * the machine off the org: its channels close and it is `hub-confirmed` again (M4).
 */
export async function speaksFor(head: SignedOrgState, certificates: Certificates, enrollment: EnrollmentFile, machineKey: string, now: Date): Promise<boolean> {
  if (head.state.revoked.some((r) => r.keyId === machineKey) || head.state.retired.some((r) => r.keyId === machineKey)) return false;
  if (!(await listedIn(head, enrollment, machineKey, now))) return false;
  const { keys, contested } = await machineKeys(head.state, enrollment.ref, certificates, now);
  if (contested) return false;
  for (const pub of keys) if ((await keyId(pub)) === machineKey) return true;
  return false;
}

/**
 * Whether a delegated enrollment's standing has lapsed by the clock alone: its delegation gone from `head` (or no head
 * held) or past its `expires` at `now`. Read with no await, so a link can treat it as not listed between the reads of
 * the org's state that judge the standing again; an attended enrollment has no such deadline.
 */
export function delegationLapsed(enrollment: EnrollmentFile, head: OrgState | null, now: number): boolean {
  const cert = enrollment.cert?.body;
  if (cert === undefined) return false;
  const delegation = head?.delegations.find((d) => d.id === cert.delegation);
  return delegation === undefined || !(Date.parse(delegation.expires) > now);
}

async function listedIn(head: SignedOrgState, enrollment: EnrollmentFile, machineKey: string, now: Date): Promise<boolean> {
  if (enrollment.cert !== undefined) return (await keyId(enrollment.cert.body.pub)) === machineKey && (await verifyMachineCert(head.state, enrollment.cert, now)).ok;
  for (const m of head.state.machines) if (m.ref === enrollment.ref && (await keyId(m.pub)) === machineKey) return true;
  return false;
}

/** `POST /machine/enroll`, retrying `busy` and `mint-failed` from 2 s, doubling, within 60 s in all. */
export async function redeem(deps: HubDeps, hub: string, token: string, name: string, ref?: string): Promise<Redeemed> {
  const started = deps.now();
  let delay = 2000;
  for (;;) {
    const response = await hubRequest(deps, hub, REDEEM_PATH, { body: { token, machine: name, ...(ref === undefined ? {} : { ref }) }, timeoutMs: started + REDEEM_BUDGET_MS - deps.now() });
    if (response.status === 200) return (await response.json()) as Redeemed;
    const error = await refusalOf(response);
    const transient = (response.status === 409 && error === 'busy') || (response.status === 502 && error === 'mint-failed');
    if (!transient || deps.now() + delay - started > REDEEM_BUDGET_MS) throw new EnrollError(`the hub refused the enrollment: ${response.status} ${error}`, hubReason(error, 'denied'));
    await deps.sleep(delay);
    delay *= 2;
  }
}

export type Pins = { roots: string[]; recoveryPub: string };

/**
 * Refuses a redemption whose org isn't the one the machine holds the state of, when the code's pins are the ones it was
 * enrolled under: the org name comes from the hub, and a new name would clear the head and the high-water mark for a
 * replayed older chain. The pins come from the member's app, so only a code with other pins starts another org's state.
 */
export function refuseOtherOrg(state: EndpointState, org: string, pins: Pins): void {
  const held = state.org;
  if (held === null || !samePins(held.pinned, pins)) return;
  const heldOrg = held.head?.state.org ?? held.org;
  if (org !== heldOrg) throw new EnrollError(`the hub answered the org ${org}, but this machine holds the state of ${heldOrg} under the code's pins`, 'mismatch');
}

const samePins = (a: Pins, b: Pins) => a.recoveryPub === b.recoveryPub && a.roots.length === b.roots.length && a.roots.every((r) => b.roots.includes(r));

/**
 * The state an enrollment leaves: the key, then the ledger (a crash between leaves the key alone, which the next start
 * moves aside, or, re-enrolling, the new key with a ledger that doesn't hold it, which refuses every grant), then the
 * enrollment record, then the org file with the code's pins, kept as it is when it is the same org's under the same
 * recovery key, so a re-enrollment never lowers the high-water mark. It runs in the org view's queue, the ledger it
 * keeps read there: a grant or an adoption that landed while the enrollment was at the hub is not written over.
 *
 * The key the endpoint will hold is imported before the first write, so the writes and `keyChanged` run in one step:
 * nothing that awaits sees the new enrollment written with the old key, link or store still in place.
 */
export function writeEnrollment(ctx: EnrollContext, key: SigningKey, keepLedger: boolean, enrollment: EnrollmentFile, pins: Pins): Promise<void> {
  return ctx.org.exclusive(async () => {
    const { state } = ctx;
    refuseOtherOrg(state, enrollment.org, pins);
    const id = await keyId(key.pub);
    const jwk = (await crypto.subtle.exportKey('jwk', key.privateKey)) as JsonWebKey;
    const held = await importSigningKey(jwk);
    // nothing awaits from here to `keyChanged`
    if (state.claimRecords({ org: enrollment.org, hub: enrollment.hub, recoveryPub: pins.recoveryPub }, ctx.deps.now())) ctx.recordsMoved();
    const kept = keepLedger && sameAuthority(state, { org: enrollment.org, hub: enrollment.hub, pins }) ? state.ledger : null;
    state.setMachineKey({ version: 1, keyId: id, jwk, created: new Date(ctx.deps.now()).toISOString() });
    state.setLedger(kept === null ? { version: 1, heldKeys: [id], grants: {}, highWater: {} } : { ...kept, heldKeys: [...kept.heldKeys.filter((k) => k !== id), id] });
    state.setEnrollment(enrollment);
    pinOrg(state, enrollment.org, pins);
    ctx.keyChanged(held);
  });
}

/**
 * The org file under the code's pins: kept as it is when it is the same org's under the same recovery key (so the
 * high-water mark never falls), its pins taken before the first sync, and begun anew otherwise.
 */
export function pinOrg(state: EndpointState, org: string, pins: Pins): void {
  const held = state.org;
  if (held === null || !holdsOrg(state, org, pins)) {
    state.setOrg({ version: 1, org, pinned: pins, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
  } else if (held.head === null && !samePins(held.pinned, pins)) {
    state.setOrg({ ...held, pinned: pins });
  }
}

/** Whether the machine's own org file is `org`'s under the same recovery key. */
function holdsOrg(state: EndpointState, org: string, pins: Pins): boolean {
  const held = state.org;
  return held !== null && (held.head?.state.org ?? held.org) === org && held.pinned.recoveryPub === pins.recoveryPub;
}

export function refuseIfRefused(state: EndpointState): void {
  if (state.refusing !== null) throw new EnrollError(`the endpoint's state directory is refused (${state.refusing}); its log names the path`, 'storage');
}

/** A wait for the listing outlived its enrollment: an unenroll ran meanwhile, and stands. */
export function refuseIfUnenrolled(state: EndpointState): void {
  if (!state.enrolled) throw new EnrollError('unenrolled: the endpoint was unenrolled while this waited for its listing', 'ended');
}

export function current(state: EndpointState): EnrollmentState {
  const e = state.enrollment as EnrollmentFile;
  return { state: e.state, name: e.name, org: e.org, ref: e.ref };
}

export type { Credentials };
