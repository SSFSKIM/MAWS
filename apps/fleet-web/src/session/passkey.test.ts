// @vitest-environment happy-dom
// The page's two functions that touch `navigator.credentials` (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-
// web.md, M3): what each asks the browser for, and what it makes of the answer. The browser's own authenticator is
// e2e/pairing.spec.ts's; here the browser is a stand-in whose assertion a software authenticator signs, so the
// certificate `certifyWith` answers is shown to be one the store's own `checkCertified` takes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { base64urlDecode, base64urlEncode, certificateDigest, checkCertified, generateSigningKey, type OrgState, type PressCertificate } from 'org-protocol';
import { SoftwareAuthenticator } from 'org-protocol/test-support';
import type { Me } from './hub';
import { certifyWith, createPasskey, PasskeyError } from './passkey';

const ME: Me = { org: { id: 'org-fleet', name: 'Fleet org', created: '', key_check: null }, member: { id: '0a1b2c3d4e5f60718293a4b5c6d7e8f9', email: 'owner@example.com', role: 'admin', created: '' } };

/** The browser's credential type, which the page's functions hold an answer to. */
class StandInCredential {
  constructor(
    readonly rawId: ArrayBuffer,
    readonly response: unknown,
  ) {}
}
const credentials = { create: vi.fn(), get: vi.fn() };
const buffer = (bytes: Uint8Array) => bytes.slice().buffer;

beforeEach(() => {
  vi.stubGlobal('PublicKeyCredential', StandInCredential);
  Object.defineProperty(navigator, 'credentials', { value: credentials, configurable: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  credentials.create.mockReset();
  credentials.get.mockReset();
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

  it('says why none was made: one listed is held already, the prompt dismissed, no public key handed over', async () => {
    credentials.create.mockRejectedValueOnce(new DOMException('excluded', 'InvalidStateError'));
    await expect(createPasskey(ME, 'site.test', [])).rejects.toMatchObject({ reason: 'excluded' });
    credentials.create.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'));
    await expect(createPasskey(ME, 'site.test', [])).rejects.toMatchObject({ reason: 'cancelled' });
    const { id } = await made();
    credentials.create.mockResolvedValueOnce(new StandInCredential(buffer(id), { getPublicKey: () => null, getPublicKeyAlgorithm: () => -7 }));
    await expect(createPasskey(ME, 'site.test', [])).rejects.toBeInstanceOf(PasskeyError);
  });
});

describe('certifyWith', () => {
  it('asserts over the certificate’s digest, naming the paired credential or none, and answers a key the store certifies', async () => {
    const key = await generateSigningKey();
    const authenticator = new SoftwareAuthenticator(key, base64urlEncode(crypto.getRandomValues(new Uint8Array(16))), 'site.test');
    const now = Date.now();
    const certificate: PressCertificate = { v: 1, org: ME.org.id, member: ME.member.id, key: (await generateSigningKey()).pub, from: new Date(now - 60_000).toISOString(), until: new Date(now + 86_400_000).toISOString() };
    credentials.get.mockImplementation(async (options: CredentialRequestOptions) => {
      const assertion = await authenticator.assert(new Uint8Array(options.publicKey!.challenge as Uint8Array), 'https://site.test');
      return new StandInCredential(buffer(base64urlDecode(assertion.credentialId)), {
        authenticatorData: buffer(base64urlDecode(assertion.authenticatorData)),
        clientDataJSON: buffer(base64urlDecode(assertion.clientDataJSON)),
        signature: buffer(base64urlDecode(assertion.signature)),
      });
    });
    const certified = await certifyWith('site.test', authenticator.passkey)(certificate);
    await certifyWith('site.test', null)(certificate);
    const [[paired], [bare]] = credentials.get.mock.calls as Array<[CredentialRequestOptions]>;
    expect([...new Uint8Array(paired.publicKey!.challenge as Uint8Array)]).toEqual([...(await certificateDigest(certificate))]);
    expect(paired.publicKey).toMatchObject({ rpId: 'site.test', userVerification: 'required' });
    expect(paired.publicKey!.allowCredentials!.map((c) => base64urlEncode(new Uint8Array(c.id as Uint8Array)))).toEqual([authenticator.credentialId]);
    expect(bare.publicKey!.allowCredentials).toBeUndefined();
    const state = {
      org: ME.org.id,
      members: [{ id: ME.member.id, email: ME.member.email, role: 'admin', devices: [{ id: 'phone', class: 'web-cards', keyStorage: 'webcrypto', channelPub: key.pub, passkey: authenticator.passkey }] }],
    } as unknown as OrgState;
    expect(await checkCertified(certified, { state, sites: ['site.test'], at: new Date(now).toISOString() })).toMatchObject({ ok: true });
  });
});
