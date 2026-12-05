// Z4, who is asking (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M2): a browser's sign-in, signed by the
// key its passkey certified over a challenge the hub made, and the MAWS app's proof of one request, signed by its
// device's own channel key; each guard held to its exact keys, and each check's refusals in order.
import { describe, expect, it } from 'vitest';
import { base64urlEncode } from '../src/base64url.ts';
import { generateSigningKey } from '../src/keys.ts';
import { STORE_CLOCK_MS } from '../src/store.ts';
import {
  checkStoreRequest,
  checkStoreSession,
  decodeStoreRequest,
  encodeStoreRequest,
  isStoreChallenge,
  isStoreRequestProof,
  isStoreSession,
  isStoreSessionCall,
  isStoreSessionClaim,
  STORE_REQUEST_HEADER,
  STORE_SESSION_COOKIE,
} from '../src/store-session.ts';
import { SIGNING_DOMAINS } from '../src/types.ts';
import { STORE_MEMBER_FIXTURES } from '../vectors/store.ts';
import { SIGNER_HUB_HOST, SIGNER_NOW, SIGNER_ORG, SIGNER_OTHER, SIGNER_SITE_HOST, StoreSigner } from '../test-support/store-signer.ts';
import { expectExact, expectRefused } from './support/store-shapes.ts';

const signer = await StoreSigner.make();
const NOW = Date.parse(SIGNER_NOW);
const CHALLENGE = base64urlEncode(new Uint8Array(32).fill(7));
const iso = (ms: number) => new Date(ms).toISOString();
const sites = [SIGNER_SITE_HOST];
const session = (call: unknown, now = NOW) => checkStoreSession(call, { state: signer.state, sites, now });
const PATH = `/api/store/machines/${signer.machine}/index`;
const request = (proof: unknown, at: { now?: number; method?: string; path?: string; body?: string | null } = {}) =>
  checkStoreRequest(proof, { state: signer.state, now: at.now ?? NOW, method: at.method ?? 'GET', path: at.path ?? PATH, body: at.body ?? null });

describe('the names', () => {
  it('are the cookie, the header and the two signing domains Z4 gives', () => {
    expect(STORE_SESSION_COOKIE).toBe('__Host-store-session');
    expect(STORE_REQUEST_HEADER).toBe('X-Store-Request');
    expect(SIGNING_DOMAINS.storeSession).toBe('smns-store-session-v1');
    expect(SIGNING_DOMAINS.storeRequest).toBe('smns-store-request-v1');
  });
});

describe('a sign-in’s shapes', () => {
  it('are held to their exact keys', async () => {
    const { challenge, sessionClaim, session: answered } = STORE_MEMBER_FIXTURES;
    expectExact(isStoreChallenge, challenge);
    expectExact(isStoreSessionClaim, sessionClaim);
    expectExact(isStoreSession, answered);
    expectExact(isStoreSessionCall, await signer.session(CHALLENGE));
  });

  it('refuse a value out of rule', () => {
    const { challenge, sessionClaim } = STORE_MEMBER_FIXTURES;
    expectRefused(isStoreChallenge, challenge, { 'a challenge of 31 bytes': { challenge: base64urlEncode(new Uint8Array(31)) }, 'a time with no milliseconds': { expires: '2026-12-03T09:02:00Z' } });
    expectRefused(isStoreSessionClaim, sessionClaim, {
      'another version': { v: 2 },
      'an origin over plain HTTP': { origin: 'http://site.test' },
      'an origin with a port': { origin: 'https://site.test:8443' },
      'an origin with a path': { origin: 'https://site.test/' },
      'a member that is no member id': { member: 'owner' },
    });
  });
});

describe('a sign-in', () => {
  it('is taken for the browser’s certified key signing a claim of the site’s origin, until the certificate ends', async () => {
    const checked = await session(await signer.session(CHALLENGE));
    expect(checked).toMatchObject({ ok: true, device: { id: 'dev-browser' }, until: signer.certificate().until });
  });

  it('is refused for a claim of another org, or a certificate of another member', async () => {
    expect(await session(await signer.session(CHALLENGE, { org: 'org-other' }))).toEqual({ ok: false, code: 'malformed' });
    expect(await session(await signer.session(CHALLENGE, { member: SIGNER_OTHER }))).toEqual({ ok: false, code: 'unknown-signer' });
  });

  it('is refused for a certificate that does not hold at the present, or a passkey of the old phone page', async () => {
    const ended = await signer.certify(signer.certificate({ from: iso(NOW - 10 * 86_400_000), until: iso(NOW - 86_400_000) }));
    expect(await session(await signer.session(CHALLENGE, {}, ended))).toEqual({ ok: false, code: 'expired' });
    const phone = await signer.certify(signer.certificate(), { by: 'phone' });
    expect(await session(await signer.session(CHALLENGE, { origin: `https://${SIGNER_HUB_HOST}` }, phone))).toEqual({ ok: false, code: 'origin' });
  });

  it('is refused for a claim of another origin than the passkey’s', async () => {
    expect(await session(await signer.session(CHALLENGE, { origin: 'https://elsewhere.test' }))).toEqual({ ok: false, code: 'origin' });
  });

  it('is refused for a signature by another key than the certificate’s, or over another claim', async () => {
    expect(await session(await signer.session(CHALLENGE, {}, undefined, await generateSigningKey()))).toEqual({ ok: false, code: 'unknown-signer' });
    const call = await signer.session(CHALLENGE);
    expect(await session({ ...call, claim: { ...call.claim, challenge: base64urlEncode(new Uint8Array(32).fill(8)) } })).toEqual({ ok: false, code: 'bad-signature' });
    expect(await session({ ...call, extra: 1 })).toEqual({ ok: false, code: 'malformed' });
  });
});

describe('a request’s proof', () => {
  it('is held to its exact keys, and its header reads back as it was written', async () => {
    const proof = await signer.request({ path: PATH });
    expectExact(isStoreRequestProof, proof);
    expectRefused(isStoreRequestProof, proof, {
      'a method the routes have not': { method: 'PATCH' },
      'a path not from the root': { path: 'api/store/machines' },
      'a path with a space': { path: '/api/store/a b' },
      'a body that is no hash': { body: 'x'.repeat(64) },
    });
    expect(decodeStoreRequest(encodeStoreRequest(proof))).toEqual(proof);
    expect(decodeStoreRequest('not base64url!')).toBeUndefined();
    expect(decodeStoreRequest(base64urlEncode(new TextEncoder().encode('{')))).toBeUndefined();
  });

  it('is taken for a native device’s channel key, for this request, within the minute', async () => {
    expect(await request(await signer.request({ path: PATH }))).toMatchObject({ ok: true, device: { id: 'dev-mac' } });
    const body = 'd'.repeat(64);
    expect(await request(await signer.request({ path: PATH, method: 'POST', body }), { method: 'POST', body })).toMatchObject({ ok: true });
    expect(await request(await signer.request({ path: PATH, at: iso(NOW - STORE_CLOCK_MS) }))).toMatchObject({ ok: true });
  });

  it('is refused signed a little over a minute ago or ahead, for another path, another method, or another body', async () => {
    expect(await request(await signer.request({ path: PATH, at: iso(NOW - STORE_CLOCK_MS - 1) }))).toEqual({ ok: false, code: 'expired' });
    expect(await request(await signer.request({ path: PATH, at: iso(NOW + STORE_CLOCK_MS + 1) }))).toEqual({ ok: false, code: 'expired' });
    const proof = await signer.request({ path: PATH });
    expect(await request(proof, { path: `${PATH}?kind=task` })).toEqual({ ok: false, code: 'bad-signature' });
    expect(await request(proof, { method: 'DELETE' })).toEqual({ ok: false, code: 'bad-signature' });
    expect(await request(proof, { body: 'e'.repeat(64) })).toEqual({ ok: false, code: 'bad-signature' });
  });

  it('is refused by a browser’s device, by a key not the device’s, for a device not listed, or with a changed field', async () => {
    expect(await request(await signer.request({ path: PATH, device: 'dev-browser' }, signer.keys.browserChannel))).toEqual({ ok: false, code: 'unknown-signer' });
    expect(await request(await signer.request({ path: PATH }, signer.keys.otherChannel))).toEqual({ ok: false, code: 'unknown-signer' });
    expect(await request(await signer.request({ path: PATH, device: 'dev-other-mac' }, signer.keys.otherChannel))).toEqual({ ok: false, code: 'not-listed' });
    expect(await request(await signer.request({ path: PATH, org: 'org-other' }))).toEqual({ ok: false, code: 'malformed' });
    const proof = await signer.request({ path: PATH });
    expect(await request({ ...proof, member: SIGNER_OTHER, device: 'dev-other-mac' })).toEqual({ ok: false, code: 'unknown-signer' });
    expect(await request({ ...proof, at: iso(NOW + 1) })).toEqual({ ok: false, code: 'bad-signature' });
    expect(SIGNER_ORG).toBe(signer.state.org);
  });
});
