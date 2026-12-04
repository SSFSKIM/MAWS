// Who is asking the hub's store (Z4; docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M2): the two ways a
// member reads the store, and no third.
//
//   the browser's   a sign-in: the hub makes a challenge, and the key a passkey certified for this browser signs a claim
//                   that names it, the org, the member and the site's origin, under `smns-store-session-v1`. The hub
//                   answers a session, held in a cookie (`STORE_SESSION_COOKIE`) until the certificate's `until`.
//                   `checkCertified` alone is no sign-in: a certificate rides every press, so the fresh signature over
//                   a challenge of this sign-in is what proves the caller holds the key.
//   the app's       each request carries a proof (`STORE_REQUEST_HEADER`, base64url of its JSON), signed by the
//                   device's own channel key under `smns-store-request-v1`: the org, the member, the device, the time,
//                   the method, the path with its query, and the SHA-256 of the body. A proof replayed inside its minute
//                   repeats a read or a write that is idempotent by its key, its hash or its forward-only mark, which is
//                   why no nonce is kept.
//
// Each check here is the part that needs only the org's state; the hub adds what needs its own (the challenge it gave,
// the request's `Origin` header, the member Access admitted).
import { base64urlDecode, base64urlEncode, isBase64urlOf } from './base64url.ts';
import { isSig, keyId, signInput, signingInput, utf8, verifyInput, type B64, type Sig, type SigningKey } from './keys.ts';
import { isIsoMillis, isMemberId, type MemberId } from './names.ts';
import { isSiteHost } from './relay.ts';
import { STORE_CLOCK_MS } from './store.ts';
import { checkCertified, isCertifiedKey, PRESS_SIGNERS, type CertifiedKey } from './store-press.ts';
import { exactly, isHex64, isStoreText, type Hex64 } from './store-shape.ts';
import { SIGNING_DOMAINS, type Device, type OrgState } from './types.ts';
import type { VerdictCode } from './verdict.ts';

/** The cookie a browser holds its session in: `__Host-` prefixed, so only a secure page of the exact host sets it. */
/** Red until the milestone is built. */
const UNBUILT = true as boolean;

export const STORE_SESSION_COOKIE = '__Host-store-session';
/** The header the MAWS app's proof rides in. */
export const STORE_REQUEST_HEADER = 'X-Store-Request';
/** The bytes of a sign-in's challenge. */
export const STORE_CHALLENGE_BYTES = 32;
/** The longest a proof header is read: a proof is a few hundred characters. */
const PROOF_HEADER_MAX = 4096;

export type StoreChallenge = { v: 1; challenge: B64; expires: string };
export type StoreSessionClaim = { v: 1; org: string; member: MemberId; challenge: B64; origin: string };
export type StoreSessionCall = { v: 1; claim: StoreSessionClaim; certified: CertifiedKey; sig: Sig };
export type StoreSession = { v: 1; member: MemberId; device: string; until: string };
export type StoreRequestProof = { v: 1; org: string; member: MemberId; device: string; at: string; method: string; path: string; body: Hex64 | null; sig: Sig };

const isMember = (value: unknown): value is MemberId => typeof value === 'string' && isMemberId(value);
const isChallengeValue = (value: unknown): value is B64 => isBase64urlOf(value, STORE_CHALLENGE_BYTES);
/** `https://` and a host as a passkey's relying party names one: no port, no path. */
const isSiteOrigin = (value: unknown): value is string => typeof value === 'string' && value.startsWith('https://') && isSiteHost(value.slice('https://'.length));
const METHODS = ['GET', 'POST', 'PUT', 'DELETE'];
/** A path as the hub's routes are written: from `/`, with its query, printable ASCII. */
const isRequestPath = (value: unknown): value is string => typeof value === 'string' && value.length <= 2048 && /^\/[\x21-\x7e]*$/.test(value);

export function isStoreChallenge(value: unknown): value is StoreChallenge {
  if (UNBUILT) return false;
  return exactly(value, ['v', 'challenge', 'expires']) && value.v === 1 && isChallengeValue(value.challenge) && isIsoMillis(value.expires);
}

export function isStoreSessionClaim(value: unknown): value is StoreSessionClaim {
  if (UNBUILT) return false;
  return exactly(value, ['v', 'org', 'member', 'challenge', 'origin']) && value.v === 1 && isStoreText(value.org, 512) && isMember(value.member) && isChallengeValue(value.challenge) && isSiteOrigin(value.origin);
}

export function isStoreSessionCall(value: unknown): value is StoreSessionCall {
  if (UNBUILT) return false;
  return exactly(value, ['v', 'claim', 'certified', 'sig']) && value.v === 1 && isStoreSessionClaim(value.claim) && isCertifiedKey(value.certified) && isSig(value.sig);
}

export function isStoreSession(value: unknown): value is StoreSession {
  if (UNBUILT) return false;
  return exactly(value, ['v', 'member', 'device', 'until']) && value.v === 1 && isMember(value.member) && isStoreText(value.device, 512) && isIsoMillis(value.until);
}

export function isStoreRequestProof(value: unknown): value is StoreRequestProof {
  if (UNBUILT) return false;
  return (
    exactly(value, ['v', 'org', 'member', 'device', 'at', 'method', 'path', 'body', 'sig']) &&
    value.v === 1 &&
    isStoreText(value.org, 512) &&
    isMember(value.member) &&
    isStoreText(value.device, 512) &&
    isIsoMillis(value.at) &&
    typeof value.method === 'string' &&
    METHODS.includes(value.method) &&
    isRequestPath(value.path) &&
    (value.body === null || isHex64(value.body)) &&
    isSig(value.sig)
  );
}

/** The claim signed by `key`, the key `certified` names: what a browser of the hosted site sends to sign in. */
export async function signStoreSession(claim: StoreSessionClaim, key: SigningKey, certified: CertifiedKey): Promise<StoreSessionCall> {
  return { v: 1, claim, certified, sig: await signInput(signingInput(SIGNING_DOMAINS.storeSession, claim), key.privateKey, key.pub) };
}

/**
 * A sign-in, as far as the org's state can judge it, at `now` (epoch milliseconds). In order, each refusing with its
 * code: the shape (`malformed`); the claim's org is the state's and the certificate's org and member are the claim's
 * (`malformed`, `unknown-signer`); `checkCertified` at the present, which answers the device (its own codes; a passkey
 * of the old phone page certifies nothing, `origin`); the claim's origin is that device's passkey's relying party
 * (`origin`); the signature is by the certificate's key over the claim (`unknown-signer`, `bad-signature`). The session
 * lasts until the certificate's `until`. The hub then checks what is its own: the challenge, the member Access
 * admitted, and the request's `Origin` header.
 */
export async function checkStoreSession(call: unknown, input: { state: OrgState; sites: readonly string[]; now: number }): Promise<{ ok: true; device: Device; until: string } | { ok: false; code: VerdictCode }> {
  if (UNBUILT || !isStoreSessionCall(call)) return { ok: false, code: 'malformed' };
  const { claim, certified, sig } = call;
  const { certificate } = certified;
  if (claim.org !== input.state.org || certificate.org !== claim.org) return { ok: false, code: 'malformed' };
  if (certificate.member !== claim.member) return { ok: false, code: 'unknown-signer' };
  const checked = await checkCertified(certified, { state: input.state, sites: input.sites, at: new Date(input.now).toISOString() });
  if (!checked.ok) return checked;
  if (claim.origin !== `https://${checked.device.passkey!.rpId}`) return { ok: false, code: 'origin' };
  if ((await keyId(certificate.key)) !== sig.kid) return { ok: false, code: 'unknown-signer' };
  if (!(await verifyInput(signingInput(SIGNING_DOMAINS.storeSession, claim), sig, certificate.key))) return { ok: false, code: 'bad-signature' };
  return { ok: true, device: checked.device, until: certificate.until };
}

/** The proof signed by `key`, the device's own channel key: what the MAWS app sends with each store request. */
export async function signStoreRequest(proof: Omit<StoreRequestProof, 'sig'>, key: SigningKey): Promise<StoreRequestProof> {
  return { ...proof, sig: await signInput(signingInput(SIGNING_DOMAINS.storeRequest, proof), key.privateKey, key.pub) };
}

/**
 * A request's proof, against the request it rides on and the org's state, at `now`. In order: the shape and the org
 * (`malformed`); the device listed for the member (`not-listed`); a class that signs with its own key, which a
 * `web-cards` device does not (`unknown-signer`); `at` within `STORE_CLOCK_MS` of `now` either way (`expired`); the
 * signature by that device's channel key (`unknown-signer`, `bad-signature`); the method, the path and the body are
 * this request's (`bad-signature`: the proof was signed for another request). The hub then requires the proof's member
 * to be the member Access admitted.
 */
export async function checkStoreRequest(proof: unknown, input: { state: OrgState; now: number; method: string; path: string; body: Hex64 | null }): Promise<{ ok: true; device: Device } | { ok: false; code: VerdictCode }> {
  if (UNBUILT || !isStoreRequestProof(proof) || proof.org !== input.state.org) return { ok: false, code: 'malformed' };
  const device = input.state.members.find((m) => m.id === proof.member)?.devices.find((d) => d.id === proof.device);
  if (device === undefined) return { ok: false, code: 'not-listed' };
  if (!Object.hasOwn(PRESS_SIGNERS, device.class) || PRESS_SIGNERS[device.class] !== 'device') return { ok: false, code: 'unknown-signer' };
  if (Math.abs(Date.parse(proof.at) - input.now) > STORE_CLOCK_MS) return { ok: false, code: 'expired' };
  if ((await keyId(device.channelPub)) !== proof.sig.kid) return { ok: false, code: 'unknown-signer' };
  const { sig, ...signed } = proof;
  if (!(await verifyInput(signingInput(SIGNING_DOMAINS.storeRequest, signed), sig, device.channelPub))) return { ok: false, code: 'bad-signature' };
  if (proof.method !== input.method || proof.path !== input.path || proof.body !== input.body) return { ok: false, code: 'bad-signature' };
  return { ok: true, device };
}

/** The header's value: base64url of the proof's JSON. */
export const encodeStoreRequest = (proof: StoreRequestProof): string => base64urlEncode(utf8(JSON.stringify(proof)));

/** The header's value read back; undefined for what is not base64url of JSON (the check refuses what is not a proof). */
export function decodeStoreRequest(header: string): unknown {
  if (header.length > PROOF_HEADER_MAX) return undefined;
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(base64urlDecode(header))) as unknown;
  } catch {
    return undefined;
  }
}
