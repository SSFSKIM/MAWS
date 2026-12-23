// @vitest-environment happy-dom
// The passkey a pairing makes (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M3): what `createPasskey`
// asks the browser for, and what it makes of the answer. The browser is a stand-in here; its own authenticator is
// e2e/pairing.spec.ts's, and `certifyWith` e2e/sign-in.spec.ts's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { base64urlEncode } from 'org-protocol';
import type { Me } from './hub';
import { createPasskey } from './passkey';

const ME: Me = { org: { id: 'org-fleet', name: 'Fleet org', created: '', key_check: null }, member: { id: '0a1b2c3d4e5f60718293a4b5c6d7e8f9', email: 'owner@example.com', role: 'admin', created: '' } };

/** The browser's credential type, which the page's functions hold an answer to. */
class StandInCredential {
  constructor(
    readonly rawId: ArrayBuffer,
    readonly response: unknown,
  ) {}
}
const credentials = { create: vi.fn() };
const buffer = (bytes: Uint8Array) => bytes.slice().buffer;

beforeEach(() => {
  vi.stubGlobal('PublicKeyCredential', StandInCredential);
  Object.defineProperty(navigator, 'credentials', { value: credentials, configurable: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  credentials.create.mockReset();
});

describe('createPasskey', () => {
  async function made() {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const spki = await crypto.subtle.exportKey('spki', pair.publicKey);
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const id = crypto.getRandomValues(new Uint8Array(16));
    return { spki, raw, id, answer: new StandInCredential(buffer(id), { getPublicKey: () => spki, getPublicKeyAlgorithm: () => -7 }) };
  }

  it('asks for an ES256 passkey of the site’s host, discoverable, user verified, under a fresh handle, the listed ones excluded', async () => {
    const one = await made();
    credentials.create.mockResolvedValueOnce(one.answer).mockResolvedValueOnce((await made()).answer);
    const excluded = { credentialId: base64urlEncode(Uint8Array.from([7, 7, 7])), publicKey: 'p', rpId: 'site.test' };
    expect(await createPasskey(ME, 'site.test', [excluded])).toEqual({ credentialId: base64urlEncode(one.id), publicKey: base64urlEncode(one.raw), rpId: 'site.test' });
    await createPasskey(ME, 'site.test', []);
    const [[first], [second]] = credentials.create.mock.calls as Array<[CredentialCreationOptions]>;
    const asked = first.publicKey!;
    expect(asked.rp).toEqual({ name: 'Fleet · Fleet org', id: 'site.test' });
    expect(asked.pubKeyCredParams).toEqual([{ type: 'public-key', alg: -7 }]);
    expect(asked.authenticatorSelection).toEqual({ residentKey: 'required', requireResidentKey: true, userVerification: 'required' });
    expect(asked.user.name).toBe('owner@example.com');
    expect([...(asked.excludeCredentials ?? [])].map((c) => [c.type, [...new Uint8Array(c.id as Uint8Array)]])).toEqual([['public-key', [7, 7, 7]]]);
    expect(second.publicKey!.excludeCredentials).toEqual([]);
    // A fresh user handle each time, so a second pairing on one keychain does not replace the first passkey.
    expect(base64urlEncode(new Uint8Array(asked.user.id as Uint8Array))).not.toBe(base64urlEncode(new Uint8Array(second.publicKey!.user.id as Uint8Array)));
  });
});
