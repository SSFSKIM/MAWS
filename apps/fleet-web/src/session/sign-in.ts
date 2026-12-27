// Signing in (the Fleet View composite's V1 and D10's step 3; docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-
// web.md, M4). The browser makes a fresh key it cannot export; the passkey, by one gesture, signs a certificate naming
// the org, the member, that key and its dates; the key signs the hub's one-time challenge with the site's origin; the
// hub answers the session, held in its cookie (`__Host-store-session`) until the certificate's end.
//
// The cookie alone reads the store, and the page can neither see nor delete it, so a session this browser holds no key
// for must never be left alive. The browser's record is written before the cookie exists, marked unconfirmed, and the
// hub's answer is written over the mark; at every start the two are held against each other:
//
//   the hub's session     the browser's record                     then
//   live                  confirmed, same member, device, until    signed in
//   live                  none, unconfirmed, or another            ended at the hub, the record cleared, the sign-in
//   none (missing/ended)  any                                       the record cleared, the sign-in
//   not-yours             any (kept)                                another Access identity's: nothing of the store
//
// An ending the hub could not be reached for leaves the record marked unconfirmed, so the next start ends it again; until
// then the page says this browser is still signed in at the hub, never the plain sign-in.
import { generateSigningKey, signStoreSession, STORE_CERT_MAX_MS, STORE_CLOCK_MS, type CertifiedKey, type MemberId, type PressCertificate, type SigningKey, type StoreSession } from 'org-protocol';
import { StoreRefused, type StoreClient } from '@shared/store-client/client';
import { committed, done, FLEET_DB, openFleet } from './idb';

export type FleetSession = { member: MemberId; device: string; until: string; key: SigningKey; certified: CertifiedKey };
export type SessionAtStart =
  | { kind: 'signed-in'; session: FleetSession }
  | { kind: 'signed-out' }
  /** A session to end that the hub could not be reached to end. */
  | { kind: 'not-ended'; why: unknown }
  /** `not-yours`: alive at the hub under another Access sign-in, which alone can end it. */
  | { kind: 'another-identity' };

/** What the browser keeps of its sign-in: before the hub's answer, the key and the certificate alone. */
export type SessionRecord =
  | { confirmed: false; member: MemberId; key: SigningKey; certified: CertifiedKey }
  | { confirmed: true; member: MemberId; device: string; until: string; key: SigningKey; certified: CertifiedKey };

export interface SessionStore {
  load(org: string): Promise<SessionRecord | null>;
  save(org: string, record: SessionRecord): Promise<void>;
  forget(org: string): Promise<void>;
}

export type SessionDeps = {
  client: StoreClient;
  store: SessionStore;
  /** Access's org and member (`GET /api/me`): whose session this browser may hold. */
  org: string;
  member: MemberId;
  /** The site's origin, which the claim names: `location.origin`. */
  origin: string;
  now?: () => number;
  log?: (line: string, error?: unknown) => void;
};

/** Why a sign-in was refused, by the hub's `detail` (or the store's absence), in the page's terms. */
export type SignInRefusal = 'not-listed' | 'origin' | 'expired' | 'store-off' | 'not-kept' | 'unanswered' | 'refused';

export class SignInError extends Error {
  constructor(
    readonly reason: SignInRefusal,
    message: string,
  ) {
    super(message);
  }
}

const iso = (ms: number) => new Date(ms).toISOString();
const isNoSession = (error: unknown): error is StoreRefused => error instanceof StoreRefused && error.status === 401 && error.error === 'no-session';

function logOf(deps: SessionDeps) {
  return deps.log ?? ((line: string, error?: unknown) => console.error(`fleet: ${line}`, error));
}

/** The hub's session held against the browser's record, ending what does not match (the table above). A hub that is not
 * reached for the question throws: nothing is known yet. */
export async function sessionAtStart(deps: SessionDeps): Promise<SessionAtStart> {
  const record = await deps.store.load(deps.org).catch((error: unknown) => {
    logOf(deps)('reading the sign-in’s record', error);
    return null;
  });
  let live: StoreSession;
  try {
    live = await deps.client.session();
  } catch (error) {
    if (!isNoSession(error)) throw error;
    if (error.detail === 'not-yours') return { kind: 'another-identity' };
    await forget(deps);
    return { kind: 'signed-out' };
  }
  if (record?.confirmed === true && record.member === live.member && record.device === live.device && record.until === live.until && live.until === record.certified.certificate.until) {
    return { kind: 'signed-in', session: { member: record.member, device: record.device, until: record.until, key: record.key, certified: record.certified } };
  }
  return endSession(deps);
}

/**
 * Ends this browser's session at the hub (a sign-out, or a session it holds no matching key for) and clears the
 * record. The record is marked unconfirmed first, so an ending that fails is made again at the next start.
 */
export async function endSession(deps: SessionDeps): Promise<SessionAtStart> {
  const record = await deps.store.load(deps.org).catch(() => null);
  if (record?.confirmed === true) {
    const { member, key, certified } = record;
    await deps.store.save(deps.org, { confirmed: false, member, key, certified }).catch((error: unknown) => logOf(deps)('marking the sign-in as ending', error));
  }
  try {
    await deps.client.signOut();
  } catch (error) {
    if (!isNoSession(error)) return { kind: 'not-ended', why: error };
    // `not-yours`: the hub refuses the other member's ending, and the record is kept for the first's return.
    if (error.detail === 'not-yours') return { kind: 'another-identity' };
  }
  await forget(deps);
  return { kind: 'signed-out' };
}

async function forget(deps: SessionDeps): Promise<void> {
  await deps.store.forget(deps.org).catch((error: unknown) => logOf(deps)('clearing the sign-in’s record', error));
}

/** The words for a refusal of the sign-in's routes; `challenge` and the rest are the caller's. */
function refusal(error: unknown): SignInError | null {
  if (!(error instanceof StoreRefused)) return null;
  if (error.status === 404 && error.error === 'not-found') return new SignInError('store-off', 'The hub’s store is off: there is nothing to sign in to yet.');
  if (error.error !== 'no-session') return new SignInError('refused', `The hub refused the sign-in (${error.error}).`);
  switch (error.detail) {
    case 'not-listed':
    case 'unknown-signer':
      return new SignInError('not-listed', 'This browser’s passkey is not listed in the org. Pair this browser at a machine of the org.');
    case 'origin':
      return new SignInError('origin', 'The hub does not accept sign-ins from this site. Add this site’s host to the hub’s STORE_SITES, then deploy the hub again.');
    case 'expired':
      return new SignInError('expired', 'The hub refused the sign-in because this device’s clock differs from the hub’s. Set the clock to automatic, then sign in again.');
    default:
      return new SignInError('refused', `The hub refused the sign-in (${error.detail ?? error.error}).`);
  }
}

/**
 * Signs in by V1: the challenge; a fresh key; a certificate from one minute before now (the store's allowance for a
 * clock, so a phone a little ahead of the hub is not refused as not yet good) for the longest a certificate may run; one
 * assertion over it by `certify` (the paired passkey, or any of the member's discoverable ones where the browser lost its
 * record); the claim with the site's origin. A challenge refused is asked again once, under the same certificate.
 *
 * A sign-in with no answer to read (the site out of reach, a 5xx, an answer lost) may still have made the session and
 * set its cookie. It is settled as a start settles one, before the sign-in is offered again: the record is unconfirmed,
 * so a live session is ended. A second sign-in over it would write another key over the first while the hub kept the
 * first session alive. Answers `not-ended` where that settling, or the ending of a session the record could not keep,
 * did not reach the hub.
 */
export async function signIn(deps: SessionDeps & { certify: (certificate: PressCertificate) => Promise<CertifiedKey> }): Promise<SessionAtStart> {
  const { client, store, org, member } = deps;
  const now = deps.now ?? Date.now;
  let challenge = await client.challenge().catch((error: unknown) => {
    throw refusal(error) ?? error;
  });
  const key = await generateSigningKey(false);
  const from = now() - STORE_CLOCK_MS;
  const certified = await deps.certify({ v: 1, org, member, key: key.pub, from: iso(from), until: iso(from + STORE_CERT_MAX_MS) });
  // Written before the cookie exists: a session whose answer never reaches the page is found unconfirmed and ended.
  await store.save(org, { confirmed: false, member, key, certified });
  let session: StoreSession;
  for (let attempt = 0; ; attempt++) {
    try {
      session = await client.signIn(await signStoreSession({ v: 1, org, member, challenge: challenge.challenge, origin: deps.origin }, key, certified));
      break;
    } catch (error) {
      if (isNoSession(error) && error.detail === 'challenge' && attempt === 0) {
        challenge = await client.challenge();
        continue;
      }
      const refused = refusal(error);
      // A refusal sets no cookie.
      if (refused !== null) {
        await forget(deps);
        throw refused;
      }
      logOf(deps)('signing in: no answer to read', error);
      let settled: SessionAtStart;
      try {
        settled = await sessionAtStart(deps);
      } catch (unsettled) {
        return { kind: 'not-ended', why: unsettled };
      }
      if (settled.kind === 'signed-out') throw new SignInError('unanswered', 'The hub did not answer the sign-in. Try again.');
      return settled;
    }
  }
  try {
    await store.save(org, { confirmed: true, member: session.member, device: session.device, until: session.until, key, certified });
  } catch (error) {
    logOf(deps)('keeping the sign-in', error);
    const ended = await endSession(deps);
    if (ended.kind === 'signed-out') throw new SignInError('not-kept', 'This browser could not keep its sign-in, so it was ended. Try again.');
    return ended;
  }
  return { kind: 'signed-in', session: { member: session.member, device: session.device, until: session.until, key, certified } };
}

// ---- The record's store --------------------------------------------------------------------------------------------

/** Whether `value` is a record this code wrote: anything else under the org is read as none. */
function isSessionRecord(value: unknown): value is SessionRecord {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Partial<Record<keyof Extract<SessionRecord, { confirmed: true }>, unknown>>;
  const key = r.key as Partial<SigningKey> | undefined;
  const keyed = typeof r.member === 'string' && key?.privateKey instanceof CryptoKey && !key.privateKey.extractable && typeof key.pub === 'string' && typeof r.certified === 'object' && r.certified !== null;
  if (!keyed) return false;
  return r.confirmed === false || (r.confirmed === true && typeof r.device === 'string' && typeof r.until === 'string');
}

export function idbSessionStore(): SessionStore {
  return {
    async load(org) {
      const db = await openFleet();
      const value: unknown = await done(db.transaction(FLEET_DB.session).objectStore(FLEET_DB.session).get(org));
      return isSessionRecord(value) ? value : null;
    },
    async save(org, record) {
      const tx = (await openFleet()).transaction(FLEET_DB.session, 'readwrite');
      tx.objectStore(FLEET_DB.session).put(record, org);
      await committed(tx);
    },
    async forget(org) {
      const tx = (await openFleet()).transaction(FLEET_DB.session, 'readwrite');
      tx.objectStore(FLEET_DB.session).delete(org);
      await committed(tx);
    },
  };
}

export function memorySessionStore(): SessionStore {
  const records = new Map<string, SessionRecord>();
  return {
    load: async (org) => records.get(org) ?? null,
    save: async (org, record) => void records.set(org, record),
    forget: async (org) => void records.delete(org),
  };
}
