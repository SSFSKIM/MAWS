// The phone's cards passkey (P5 O13 M3): made ES256 only, user verification required, not discoverable and with no PRF,
// its public point read from `getPublicKey()`'s SubjectPublicKeyInfo. The browser's WebAuthn is stood in for: Chromium's
// virtual authenticator proves the real one, its assertions included (e2e-hub/cards-device, cards).
import { base64urlEncode } from 'org-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '../hub/me';
import { createCardsPasskey } from './cards-passkey';

const ME: Me = { org: { id: 'org-phone', name: 'Phone org', created: '', key_check: null }, member: { id: '0a1b2c3d4e5f60718293a4b5c6d7e8f9', email: 'owner@example.com', role: 'admin', created: '' } };

class FakeCredential {
  constructor(
    readonly rawId: ArrayBuffer,
    readonly response: object,
  ) {}
}

const buffer = (bytes: Uint8Array) => Uint8Array.from(bytes).buffer;

function stubWebAuthn(credentials: { create: (options: CredentialCreationOptions) => Promise<unknown> }) {
  vi.stubGlobal('PublicKeyCredential', FakeCredential);
  vi.stubGlobal('navigator', { credentials });
}
afterEach(() => vi.unstubAllGlobals());

describe('createCardsPasskey', () => {
  it('makes an ES256, user-verified, non-discoverable credential with no PRF, and lists its point', async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const spki = await crypto.subtle.exportKey('spki', pair.publicKey);
    const point = base64urlEncode(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
    const asked: CredentialCreationOptions[] = [];
    stubWebAuthn({
      create: async (options) => {
        asked.push(options);
        return new FakeCredential(buffer(new Uint8Array([1, 2, 3, 4])), { getPublicKey: () => spki, getPublicKeyAlgorithm: () => -7 });
      },
    });
    expect(await createCardsPasskey(ME, 'desk.example')).toEqual({ credentialId: 'AQIDBA', publicKey: point, rpId: 'desk.example' });
    const options = asked[0].publicKey!;
    expect(options.rp.id).toBe('desk.example');
    expect(options.pubKeyCredParams).toEqual([{ type: 'public-key', alg: -7 }]);
    expect(options.authenticatorSelection).toMatchObject({ residentKey: 'discouraged', userVerification: 'required' });
    expect(options.extensions).toBeUndefined();
    expect(options.user.name).toBe('owner@example.com');
  });
});
