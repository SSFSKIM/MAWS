// The records signed beside the org state (RL5, RL6): grants, delegation-signed machine certificates with their
// delegations' retirements, machine-signed listings, endpoint records and projects records. Every `machine` field carries the machine's
// ref (RL §2.3), never its name.
//
// A certificate is authentic when its delegation is in the state, its use is within `maxUses`, its name sits under the
// prefix (compared by the lower-cased key), its ref starts with its delegation's id and `_` (RL DL 25: no delegation
// claims another's ref, judged on the certificate alone), and its delegation's key signed it. A delegation dropped
// from the state is revoked, and every certificate under it with it, history included. An authentic certificate is
//   - revoked when the state lists its key in `revoked`: nothing it signed counts, ever, whatever retired it;
//   - retired at the earliest of its delegation's `expires`, the `notAfter` of the state's `retired` entry for its key
//     (an admin's retirement), and that of each retirement record its own delegation's key signed for it (another
//     delegation's record retires only that delegation's certificates): its events stamped at or before then verify;
//   - live otherwise, while no retirement names its key and its delegation is unexpired.
// A live certificate whose ref a state entry holds contests the ref, refused for every claimant, the entry included.
// Among live certificates a ref claimed with two keys, or a name claimed under two refs, is contested too: within one
// delegation, since prefixes never nest and no enrolled name lies under a prefix (RL DL 25, org-state.ts), so a
// certificate's name never meets another delegation's or an entry's. A retired or expired certificate contests
// nothing, so a recreated VM under the same delegation can take its old name, and its history stands whatever the state
// enrolls later. The hub serving only certificates `verifyMachineCert` accepted on arrival (M4) is defence in depth.
import { canonicalize } from './canonical.ts';
import { keyId, signBody, signingInput, utf8, verifyInput, type B64 } from './keys.ts';
import { machineNameKey, type MemberId } from './names.ts';
import { canonicalizable, isCertRetirement, isCertificates, isEndpointRecord, isGrant, isListing, isMachineCert, isProjectsRecord, isSigned } from './shapes.ts';
import {
  SIGNING_DOMAINS,
  type CertRetirement,
  type Certificates,
  type EndpointRecord,
  type Grant,
  type Listing,
  type MachineCert,
  type OrgState,
  type Owners,
  type ProjectsRecord,
  type Signed,
} from './types.ts';
import { accept, refuse, type Verdict, type VerdictCode } from './verdict.ts';

type Domain = (typeof SIGNING_DOMAINS)[keyof typeof SIGNING_DOMAINS];

/** No delegated machines: what a verifier passes when it holds no certificates. */
export const NO_CERTIFICATES: Certificates = { certs: [], retirements: [] };

/** Signs a record under its kind's domain. */
export async function signRecord<T>(domain: Domain, body: T, key: CryptoKey, pub: B64): Promise<Signed<T>> {
  return { body, sig: await signBody(domain, body, key, pub) };
}

/** `sig` names one of `allowed` and verifies over `body`: `unknown-signer` or `bad-signature` otherwise. */
async function signedBy(domain: Domain, record: Signed<unknown>, allowed: Iterable<B64>): Promise<Verdict> {
  for (const pub of allowed) {
    if ((await keyId(pub)) !== record.sig.kid) continue;
    return (await verifyInput(signingInput(domain, record.body), record.sig, pub)) ? accept() : refuse('bad-signature');
  }
  return refuse('unknown-signer');
}

/**
 * A record's signed parts, read once (its body by its canonical form, parsed again): what a caller checks, verifies,
 * keys and returns is this copy, so a record changed during an await changes none of it.
 */
type Snapshot<T> = { body: T; text: string; kid: string; value: string };

function snapshot<T>(domain: Domain, record: Signed<T>): Snapshot<T> {
  const canonical = canonicalize(record.body);
  return { body: JSON.parse(canonical) as T, text: `${domain}\n${canonical}`, kid: record.sig.kid, value: record.sig.value };
}

/**
 * The verifications `signedOnce` found good, by all they rest on: the key, the signature and the signing input. A
 * certificate set is judged again at every event a verifier checks, and its records' signatures are its cost; a good
 * verification is a pure function of this key, so no state, set or time meets a stale one. Only successes are kept: a
 * failure (a WebCrypto error among them, which `verifyInput` answers as false) is verified again the next time.
 */
const VERIFIED = new Set<string>();
const VERIFIED_KEPT = 4096;

/** `signedBy` of a snapshot under `pub` alone, a good signature verified once per snapshot and key (see `VERIFIED`). */
async function signedOnce(snap: Snapshot<unknown>, pub: B64): Promise<Verdict> {
  const { kid, value, text } = snap;
  const key = `${pub}\n${kid}\n${value}\n${text}`;
  if (VERIFIED.has(key)) return accept();
  if ((await keyId(pub)) !== kid) return refuse('unknown-signer');
  if (!(await verifyInput(utf8(text), { kid, value }, pub))) return refuse('bad-signature');
  if (VERIFIED.size >= VERIFIED_KEPT) VERIFIED.delete(VERIFIED.values().next().value as string);
  VERIFIED.add(key);
  return accept();
}

const entryByRef = (state: Pick<OrgState, 'machines'>, ref: string) => state.machines.find((m) => m.ref === ref);
/** The ref `machineNames` gave `name`, if any version did. */
export const refOfName = (state: OrgState, name: string) => state.machineNames.find((p) => machineNameKey(p.name) === machineNameKey(name))?.ref;

/** The `stepUpPub` of each device of `members` (machine-admin is a step-up action, RL §5.6). */
function stepUpKeys(state: OrgState, members: (id: string, role: string) => boolean): B64[] {
  return state.members.filter((m) => members(m.id, m.role)).flatMap((m) => m.devices.flatMap((d) => (d.stepUpPub === undefined ? [] : [d.stepUpPub])));
}

/** `signedBy`, reading an unknown signer the state lists in `revoked` as `revoked`. */
async function signedByIn(state: OrgState, domain: Domain, record: Signed<unknown>, allowed: Iterable<B64>): Promise<Verdict> {
  const verdict = await signedBy(domain, record, allowed);
  if (!verdict.ok && verdict.code === 'unknown-signer' && state.revoked.some((r) => r.keyId === record.sig.kid)) return refuse('revoked');
  return verdict;
}

/**
 * A grant on a machine (by ref) for the key that speaks for it now (`machineKey`, by id): an enrolled machine's
 * current key, or its one live certificate's (`machineKeys`, judged at `now`). It is signed by a device of one of the
 * machine's owners, or of an admin when the org owns it; a certified machine's owners are its delegation's. Grants are
 * checked only by the hosting machine (RL §5.8); `version` orders a member's grants there, and its ledger (O10) keeps
 * the keys it has held. Its eligibility is `grantProblems`'; then the signature.
 */
export async function verifyGrant(state: OrgState, g: Signed<Grant>, certs: Certificates = NO_CERTIFICATES, now: Date = new Date()): Promise<Verdict> {
  if (!isSigned(g, isGrant)) return refuse('malformed');
  const { problems, signers } = await grantEligibility(state, certs, g.body, g.sig.kid, now);
  if (problems.length > 0) return refuse(GRANT_VERDICTS[problems[0].code]);
  return signedBy(SIGNING_DOMAINS.grant, g, signers);
}

/**
 * What makes a grant ineligible before its signature, each with the verdict `verifyGrant` reads it as:
 *   malformed                not a grant body, one that doesn't canonicalize, or certificates
 *                            that are not a set                                                malformed
 *   unknown-rights           rights that are not a set of known rights                         malformed
 *   other-org                a grant of another org                                            malformed
 *   member-not-listed        a member the state does not list                                  not-listed
 *   machine-contested        a machine whose identity live certificates contest                contested
 *   machine-not-listed       a machine neither listed nor certified                            not-listed
 *   machine-key-not-current  `machineKey` is not the key that speaks for the machine now       not-listed
 *   signer-not-owner         the kid is no step-up key of an owner's device (an admin's for
 *                            `'org'`)                                                          unknown-signer
 *   signer-revoked           that, and the state lists the kid in `revoked`                    revoked
 */
export type GrantProblemCode =
  | 'malformed'
  | 'unknown-rights'
  | 'other-org'
  | 'member-not-listed'
  | 'machine-contested'
  | 'machine-not-listed'
  | 'machine-key-not-current'
  | 'signer-not-owner'
  | 'signer-revoked';
export type GrantProblem = { code: GrantProblemCode };

const GRANT_VERDICTS: Record<GrantProblemCode, VerdictCode> = {
  malformed: 'malformed',
  'unknown-rights': 'malformed',
  'other-org': 'malformed',
  'member-not-listed': 'not-listed',
  'machine-contested': 'contested',
  'machine-not-listed': 'not-listed',
  'machine-key-not-current': 'not-listed',
  'signer-not-owner': 'unknown-signer',
  'signer-revoked': 'revoked',
};

/**
 * Every problem `verifyGrant` would refuse `body` for, signed by the key `signerKid` names, but its signature: an
 * unsigned grant judged before anything is signed. The problems come in `verifyGrant`'s order, so the first is the one
 * it would refuse for. A body or certificates out of shape is the only problem named.
 */
export async function grantProblems(state: OrgState, certs: Certificates, body: Grant, signerKid: string, now: Date = new Date()): Promise<GrantProblem[]> {
  return (await grantEligibility(state, certs, body, signerKid, now)).problems;
}

/** `grantProblems`, with the step-up keys allowed to sign the grant (none when its machine's owners are unknown). */
async function grantEligibility(state: OrgState, certs: Certificates, body: Grant, signerKid: string, now: Date): Promise<{ problems: GrantProblem[]; signers: B64[] }> {
  const only = (code: GrantProblemCode) => ({ problems: [{ code }], signers: [] });
  if (!isGrant(body)) return only(onlyRightsWrong(body) ? 'unknown-rights' : 'malformed');
  // What passes here is exactly what can be signed: `isGrant` walks a sparse list past its holes, which canonicalize refuses.
  if (!canonicalizable(body)) return only('malformed');
  if (!isCertificates(certs)) return only('malformed');
  const problems: GrantProblem[] = [];
  if (body.org !== state.org) problems.push({ code: 'other-org' });
  if (!state.members.some((m) => m.id === body.member)) problems.push({ code: 'member-not-listed' });
  const { keys, contested } = await machineKeys(state, body.machine, certs, now);
  if (contested) return { problems: [...problems, { code: 'machine-contested' }], signers: [] };
  let speaking = false;
  for (const pub of keys) if ((await keyId(pub)) === body.machineKey) speaking = true;
  const owners = await machineOwners(state, body.machine, certs, now);
  if (keys.length === 0 || owners === null) problems.push({ code: 'machine-not-listed' });
  else if (!speaking) problems.push({ code: 'machine-key-not-current' });
  if (owners === null) return { problems, signers: [] };
  const signers = stepUpKeys(state, (id, role) => (owners === 'org' ? role === 'admin' : owners.includes(id)));
  let allowed = false;
  for (const pub of signers) if ((await keyId(pub)) === signerKid) allowed = true;
  if (!allowed) problems.push({ code: state.revoked.some((r) => r.keyId === signerKid) ? 'signer-revoked' : 'signer-not-owner' });
  return { problems, signers };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
/** A grant body in every field but its rights. */
const onlyRightsWrong = (value: unknown) => isRecord(value) && isGrant({ ...value, rights: [] });

/** The member ids `owners` names in `state`: its admins for `'org'`. */
export function ownerMembers(state: OrgState, owners: Owners): MemberId[] {
  return owners === 'org' ? state.members.filter((m) => m.role === 'admin').map((m) => m.id) : [...owners];
}

/**
 * Whose machine `ref` is at `now`: its state entry's owners, or else its delegation's, through an authentic,
 * unrevoked and uncontested certificate for the ref (live or retired: its history keeps its owners); null for none.
 */
export async function machineOwners(state: OrgState, ref: string, set: Certificates, now: Date): Promise<Owners | null> {
  const entry = entryByRef(state, ref);
  if (entry !== undefined) return entry.owners;
  const view = (await certViews(state, set, now)).find((v) => v.body.machine === ref && !v.contested);
  return view === undefined ? null : (delegationOf(state, view.body)?.owners ?? null);
}

/**
 * The machine that key `kid` speaks for as writer name `name` (RL8's rule, `machineSigners`): the ref `machineNames`
 * gives the name, by its entry's current key or one of the ref's retired keys, or an uncontested certificate bearing
 * the name with that key. Its owners are its entry's or its delegation's, none for a ref the state no longer lists.
 */
export async function machineOfSigner(state: OrgState, name: string, kid: string, set: Certificates, now: Date): Promise<{ ref: string; owners: Owners } | null> {
  const given = refOfName(state, name);
  if (given !== undefined) {
    const entry = entryByRef(state, given);
    if (entry !== undefined && (await keyId(entry.pub)) === kid) return { ref: given, owners: entry.owners };
    if (state.retired.some((r) => 'machine' in r.holder && r.holder.machine === given && r.keyId === kid)) return { ref: given, owners: entry?.owners ?? [] };
  }
  for (const v of await certViews(state, set, now)) {
    if (v.contested || machineNameKey(v.body.name) !== machineNameKey(name) || (await keyId(v.body.pub)) !== kid) continue;
    return { ref: v.body.machine, owners: delegationOf(state, v.body)?.owners ?? [] };
  }
  return null;
}

const delegationOf = (state: Pick<OrgState, 'delegations'>, cert: MachineCert) => state.delegations.find((d) => d.id === cert.delegation);

/**
 * Whether a certificate is authentic (see the header): its delegation's, whatever its liveness and claims. An authentic
 * one answers the body it authenticated, a copy read once, which is what its caller reads after.
 */
async function certAuthentic(state: Pick<OrgState, 'org' | 'delegations'>, c: Signed<MachineCert>): Promise<{ verdict: Verdict; body?: MachineCert }> {
  if (!isSigned(c, isMachineCert)) return { verdict: refuse('malformed') };
  const snap = snapshot(SIGNING_DOMAINS.machineCert, c);
  const { body } = snap;
  if (body.org !== state.org) return { verdict: refuse('malformed') };
  const delegation = delegationOf(state, body);
  if (delegation === undefined) return { verdict: refuse('not-listed') };
  if (body.use > delegation.maxUses) return { verdict: refuse('expired') };
  if (!machineNameKey(body.name).startsWith(machineNameKey(delegation.prefix))) return { verdict: refuse('unknown-signer') };
  const ref = body.machine;
  if (!ref.startsWith(`${delegation.id}_`) || ref.length < delegation.id.length + 1 + REF_RANDOM_CHARS) return { verdict: refuse('unknown-signer') };
  const verdict = await signedOnce(snap, delegation.pub);
  return verdict.ok ? { verdict, body } : { verdict };
}

/** 128 random bits in base64url: what follows the delegation's id and `_` in a certificate's ref, at the least. */
const REF_RANDOM_CHARS = 22;

/** A live certificate's claim against the state's entries: a ref an entry holds is contested (see the header). */
const claimAgainstState = (state: Pick<OrgState, 'machines'>, cert: MachineCert): Verdict => (entryByRef(state, cert.machine) !== undefined ? refuse('contested') : accept());

/**
 * One machine certificate as a live claim: authentic, unexpired at `now`, its ref no entry's, and its key neither
 * revoked nor retired in the state (see the header). It is judged alone: retirement records and contests among
 * certificates are the set's, which the listing, endpoint and writer checks apply. The hub admits a certificate only on
 * this verdict.
 */
export async function verifyMachineCert(state: OrgState, c: Signed<MachineCert>, now: Date): Promise<Verdict> {
  const { verdict, body } = await certAuthentic(state, c);
  if (body === undefined) return verdict;
  const kid = await keyId(body.pub);
  if (state.revoked.some((r) => r.keyId === kid)) return refuse('revoked');
  if (state.retired.some((r) => r.keyId === kid)) return refuse('expired');
  const claim = claimAgainstState(state, body);
  if (!claim.ok) return claim;
  return now.getTime() < Date.parse(delegationOf(state, body)?.expires as string) ? accept() : refuse('expired');
}

/**
 * A certificate's retirement record: signed by the delegation key of an authentic certificate in `certs` with that key.
 * It retires only that delegation's certificates of the key (see `certViews`). An admin retires a certificate in the
 * state instead (`retired`), so that no later change to the admins orphans it (RL DL 24).
 */
export async function verifyCertRetirement(state: OrgState, r: Signed<CertRetirement>, certs: Signed<MachineCert>[]): Promise<Verdict> {
  if (!isSigned(r, isCertRetirement) || r.body.org !== state.org || !Array.isArray(certs)) return refuse('malformed');
  const delegations = new Set<B64>();
  for (const c of certs) {
    const { body } = await certAuthentic(state, c);
    if (body === undefined || (await keyId(body.pub)) !== r.body.keyId) continue;
    delegations.add((delegationOf(state, body) as { pub: B64 }).pub);
  }
  return signedBy(SIGNING_DOMAINS.certRetire, r, delegations);
}

/** An authentic, unrevoked certificate as the set judges it at `now` (see the header). */
type CertView = {
  body: MachineCert;
  live: boolean;
  /** The latest timestamp its events may carry: its delegation's `expires`, or its retirement's `notAfter` if sooner. */
  notAfter: string;
  contested: boolean;
};

/** All a set's views rest on but the clock: the parts of the state they read, and the set. */
type Judged = Pick<OrgState, 'org' | 'machines' | 'delegations' | 'retired' | 'revoked'> & Certificates;

/** What `Judged` alone says of an authentic, unrevoked certificate; `certViews` adds the clock's part. */
type Standing = {
  body: MachineCert;
  retired: boolean;
  /** Its delegation's `expires`, in ms. */
  expires: number;
  notAfter: string;
  /** A state entry holds its ref. */
  claimed: boolean;
  /** The certificates, by their place here, that contest it while both are live. */
  rivals: number[];
};

/**
 * The sets judged last, the newest first. A verifier judges one state and set at every event it checks, and only the
 * clock moves between two of them. Each is held under a copy of all it rests on, and answers only for inputs that equal
 * that copy whole (`same`), so neither an object changed in place nor a copy that differs in a field meets another's.
 * As with `VERIFIED`, a signature that didn't verify is not held: a set with one is judged anew each time.
 */
const JUDGED: Array<{ judged: Judged; standings: Standing[] }> = [];
const JUDGED_KEPT = 8;

/** The deepest a state's or a set's plain data goes, with room; anything deeper is no part of one. */
const COPY_DEPTH = 8;
const NOT_PLAIN = Symbol('not plain data');

/** A copy of plain JSON data that shares nothing with it, or `NOT_PLAIN` where `value` holds anything else. */
function copyOf(value: unknown, depth = 0): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NOT_PLAIN;
  if (typeof value !== 'object' || depth === COPY_DEPTH) return NOT_PLAIN;
  if (Array.isArray(value)) {
    const items = Array.from(value, (item) => copyOf(item, depth + 1));
    return items.includes(NOT_PLAIN) ? NOT_PLAIN : items;
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) return NOT_PLAIN;
  const entries = Object.entries(value).map(([key, item]) => [key, copyOf(item, depth + 1)] as const);
  return entries.some(([, item]) => item === NOT_PLAIN) ? NOT_PLAIN : Object.fromEntries(entries);
}

/** Whether `value` is the plain data `held`, a `copyOf`, is: the same keys in the same order, the same values, no more. */
function same(held: unknown, value: unknown): boolean {
  if (typeof held !== 'object' || held === null) return held === value;
  if (typeof value !== 'object' || value === null) return false;
  if (Array.isArray(held)) return Array.isArray(value) && value.length === held.length && held.every((item, i) => same(item, value[i]));
  if (Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false;
  const names = Object.keys(held);
  const keys = Object.keys(value);
  return keys.length === names.length && names.every((name, i) => keys[i] === name && same((held as Record<string, unknown>)[name], (value as Record<string, unknown>)[name]));
}

/** `set`'s certificates judged under `state`, whatever the time: held from an earlier call, or judged now (see `JUDGED`). */
async function standingsOf(state: OrgState, set: Certificates): Promise<Standing[]> {
  const { org, machines, delegations, retired, revoked } = state;
  const { certs, retirements } = set;
  const given: Judged = { org, machines, delegations, retired, revoked, certs, retirements };
  const at = JUDGED.findIndex((held) => same(held.judged, given));
  if (at >= 0) {
    const [held] = JUDGED.splice(at, 1);
    JUDGED.unshift(held);
    return held.standings;
  }
  // The copy is what is judged, so the inputs changing during the awaits is no part of what is held.
  const copy = copyOf(given);
  const judged = copy === NOT_PLAIN ? given : (copy as Judged);
  const { standings, settled } = await judge(judged);
  if (judged !== given && settled && !JUDGED.some((held) => same(held.judged, judged))) {
    JUDGED.unshift({ judged, standings });
    JUDGED.length = Math.min(JUDGED.length, JUDGED_KEPT);
  }
  return standings;
}

/** The authentic, unrevoked certificates of `judged`; `settled` unless a signature failed to verify. */
async function judge(judged: Judged): Promise<{ standings: Standing[]; settled: boolean }> {
  const revoked = new Set(judged.revoked.map((r) => r.keyId));
  const standings: Standing[] = [];
  let settled = true;
  const failed = (verdict: Verdict) => !verdict.ok && verdict.code === 'bad-signature';
  for (const c of judged.certs) {
    // The body authenticated, a copy: what follows reads it alone.
    const { verdict, body } = await certAuthentic(judged, c);
    if (failed(verdict)) settled = false;
    if (body === undefined) continue;
    const kid = await keyId(body.pub);
    if (revoked.has(kid)) continue;
    const delegation = delegationOf(judged, body) as { pub: B64; expires: string };
    // Its retirement: the earliest `notAfter` of the state's entry for its key and its own delegation's records.
    let retiredAt = judged.retired.find((r) => r.keyId === kid)?.notAfter;
    for (const r of judged.retirements) {
      // The key id first: a set's every retirement meets every certificate, and the shape check canonicalizes.
      if ((r as { body?: { keyId?: unknown } } | null)?.body?.keyId !== kid || !isSigned(r, isCertRetirement)) continue;
      const retirement = snapshot(SIGNING_DOMAINS.certRetire, r);
      const { notAfter } = retirement.body;
      if (retirement.body.keyId !== kid || retirement.body.org !== judged.org) continue;
      if (retiredAt !== undefined && notAfter >= retiredAt) continue;
      const signed = await signedOnce(retirement, delegation.pub);
      if (signed.ok) retiredAt = notAfter;
      else if (failed(signed)) settled = false;
    }
    const notAfter = retiredAt !== undefined && retiredAt < delegation.expires ? retiredAt : delegation.expires;
    standings.push({ body, retired: retiredAt !== undefined, expires: Date.parse(delegation.expires), notAfter, claimed: !claimAgainstState(judged, body).ok, rivals: [] });
  }
  for (const { body, rivals } of standings) {
    standings.forEach(({ body: other }, at) => {
      if (other.machine === body.machine ? other.pub !== body.pub : machineNameKey(other.name) === machineNameKey(body.name)) rivals.push(at);
    });
  }
  return { standings, settled };
}

async function certViews(state: OrgState, set: Certificates, now: Date): Promise<CertView[]> {
  const standings = await standingsOf(state, set);
  const live = standings.map((s) => !s.retired && now.getTime() < s.expires);
  return standings.map(({ body, notAfter, claimed, rivals }, i) => ({ body, live: live[i], notAfter, contested: live[i] && (claimed || rivals.some((at) => live[at])) }));
}

const contestedIn = (views: CertView[]) => new Set(views.filter((v) => v.contested).map((v) => v.body.machine));

/**
 * The refs that are contested at `now`, sorted: each claimed by a live certificate while a state entry holds it, or by
 * live certificates with two keys, or by a live certificate whose name another live one claims under another ref. The
 * hub names these in its refusal.
 */
export async function contestedRefs(state: OrgState, set: Certificates, now: Date): Promise<string[]> {
  if (!isCertificates(set)) return [];
  return [...contestedIn(await certViews(state, set, now))].sort();
}

/**
 * The key that speaks now for machine `ref`: the state entry's, or else its one live certificate's; none for a
 * contested ref, whoever claims it.
 */
export async function machineKeys(state: OrgState, ref: string, set: Certificates, now: Date): Promise<{ keys: B64[]; contested: boolean }> {
  const live = (await certViews(state, set, now)).filter((v) => v.live && v.body.machine === ref);
  if (live.some((v) => v.contested)) return { keys: [], contested: true };
  const entry = entryByRef(state, ref);
  if (entry !== undefined) return { keys: [entry.pub], contested: false };
  return { keys: [...new Set(live.map((v) => v.body.pub))], contested: false };
}

/**
 * The names (`machineNameKey`) a certificate still stands for at `now`: one authentic, its key not revoked, and its
 * `notAfter` (its delegation's `expires`, or its retirement's if sooner) still ahead. A machine the state doesn't enroll
 * and none of these names has retired; the endpoint's RL10 directory says so to sminos (O10).
 */
export async function standingCertNames(state: OrgState, set: Certificates, now: Date): Promise<Set<string>> {
  if (!isCertificates(set)) return new Set();
  const views = await certViews(state, set, now);
  return new Set(views.filter((v) => now.getTime() < Date.parse(v.notAfter)).map((v) => machineNameKey(v.body.name)));
}

/**
 * The machines live certificates stand for at `now`, one per certificate's ref and name as it spells it: authentic, its
 * key neither revoked nor retired (by the state's entry or its own delegation's record), its delegation unexpired; and
 * whether it is contested (see the header). A contested certificate speaks for no one; `maws` aims at the others.
 */
export async function standingCertMachines(state: OrgState, set: Certificates, now: Date): Promise<Array<{ ref: string; name: string; contested: boolean }>> {
  if (!isCertificates(set)) return [];
  const machines = new Map<string, { ref: string; name: string; contested: boolean }>();
  for (const v of await certViews(state, set, now)) {
    if (!v.live) continue;
    const id = JSON.stringify([v.body.machine, v.body.name]);
    machines.set(id, { ref: v.body.machine, name: v.body.name, contested: v.contested || machines.get(id)?.contested === true });
  }
  return [...machines.values()];
}

/**
 * The keys allowed to sign as a machine writer `<name>/…` (RL8): those of the ref `machineNames` gives the name — its
 * entry's current key unless the ref is contested, and its retired keys — and those of every certificate bearing the
 * name, live and uncontested, or retired or expired, each bound to its own ref by its own certificate.
 */
export async function machineSigners(state: OrgState, name: string, set: Certificates, now: Date): Promise<Array<{ pub: B64; notAfter: string | null }>> {
  const out: Array<{ pub: B64; notAfter: string | null }> = [];
  const views = await certViews(state, set, now);
  const given = refOfName(state, name);
  if (given !== undefined) {
    const entry = entryByRef(state, given);
    if (entry !== undefined && !contestedIn(views).has(given)) out.push({ pub: entry.pub, notAfter: null });
    for (const r of state.retired) if ('machine' in r.holder && r.holder.machine === given) out.push({ pub: r.pub, notAfter: r.notAfter });
  }
  for (const v of views) {
    if (machineNameKey(v.body.name) === machineNameKey(name) && !v.contested) out.push({ pub: v.body.pub, notAfter: v.notAfter });
  }
  return out;
}

async function machineSigned(domain: Domain, state: OrgState, record: Signed<{ machine: string }>, set: Certificates, now: Date): Promise<Verdict> {
  const { keys, contested } = await machineKeys(state, record.body.machine, set, now);
  if (contested) return refuse('contested');
  if (keys.length === 0) return refuse(state.revoked.some((r) => r.keyId === record.sig.kid) ? 'revoked' : 'not-listed');
  return signedByIn(state, domain, record, keys);
}

/** A session's listing (RL6's projection), signed by its machine's key. The hub's revision rule is `stale-listing`. */
export async function verifyListing(state: OrgState, l: Signed<Listing>, certs: Certificates, now: Date): Promise<Verdict> {
  if (!isSigned(l, isListing) || l.body.org !== state.org || !isCertificates(certs)) return refuse('malformed');
  return machineSigned(SIGNING_DOMAINS.listing, state, l, certs, now);
}

/** A machine's endpoint record (RL6: its direct RL2 carriers), signed by its machine's key. */
export async function verifyEndpointRecord(state: OrgState, r: Signed<EndpointRecord>, certs: Certificates, now: Date): Promise<Verdict> {
  if (!isSigned(r, isEndpointRecord) || r.body.org !== state.org || !isCertificates(certs)) return refuse('malformed');
  return machineSigned(SIGNING_DOMAINS.endpoint, state, r, certs, now);
}

/**
 * A machine's projects record (the project registry, Interfaces §A): its shape and bounds (`isProjectsRecord`), signed
 * by its machine's key. A retired machine's record no longer verifies, so its locations leave every reader with no
 * cleanup. The revision rule (each machine's highest) is the hub's and each reader's, beside this.
 */
export async function verifyProjectsRecord(state: OrgState, r: Signed<ProjectsRecord>, certs: Certificates, now: Date): Promise<Verdict> {
  if (!isSigned(r, isProjectsRecord) || r.body.org !== state.org || !isCertificates(certs)) return refuse('malformed');
  return machineSigned(SIGNING_DOMAINS.projects, state, r, certs, now);
}
