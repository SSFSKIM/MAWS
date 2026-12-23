// The v2 enrollment code (RL §5.3), moved here from the hub's identity file (P5 O8 M4b, "The move") so the app's
// enrollment builds the code `deployment admin enroll` builds: its round trip, and what it refuses of the trust
// anchors, the hub's address and the pairing secret.
import { describe, expect, it } from 'vitest';
import { base64urlEncode } from '../src/base64url.ts';
import { decodeEnrollmentCodeV2, encodeEnrollmentCodeV2, type EnrollmentCodeV2 } from '../src/enrollment.ts';

const codeV2 = (): EnrollmentCodeV2 => ({
  hub: 'https://desk-hub.example.workers.dev',
  token: 'tok_abc',
  roots: [base64urlEncode(new Uint8Array(16).fill(1))],
  recoveryPub: base64urlEncode(Uint8Array.from({ length: 65 }, (_, i) => (i === 0 ? 4 : i))),
  k: base64urlEncode(new Uint8Array(32).fill(3)),
});
const v2Text = (body: unknown) => `smns-enroll-v2.${base64urlEncode(new TextEncoder().encode(JSON.stringify(body)))}`;

describe('the v2 enrollment code', () => {
  it('round-trips, with or without the machine it re-enrolls', () => {
    const encoded = encodeEnrollmentCodeV2(codeV2());
    expect(encoded.startsWith('smns-enroll-v2.')).toBe(true);
    expect(encoded).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(decodeEnrollmentCodeV2(encoded)).toEqual(codeV2());
    expect(decodeEnrollmentCodeV2(encodeEnrollmentCodeV2({ ...codeV2(), machine: 'mini' }))).toEqual({ ...codeV2(), machine: 'mini' });
  });

  it.each([
    ['a hub that is not https', v2Text({ ...codeV2(), hub: 'http://hub.example.com' }), 'enrollment code: the hub is not https'],
    ['no roots', v2Text({ ...codeV2(), roots: [] }), 'enrollment code: the roots are not key ids'],
    ['a recovery key that is not a point', v2Text({ ...codeV2(), recoveryPub: base64urlEncode(new Uint8Array(65)) }), 'enrollment code: the recovery key is not a public key'],
    ['a pairing secret under 128 bits', v2Text({ ...codeV2(), k: base64urlEncode(new Uint8Array(15)) }), 'enrollment code: the pairing secret is not 128 to 512 bits'],
    ['an org key', v2Text({ ...codeV2(), key: base64urlEncode(new Uint8Array(32)) }), 'enrollment code: unknown field key'],
  ])('refuses %s', (_label, encoded, message) => {
    expect(() => decodeEnrollmentCodeV2(encoded)).toThrow(new TypeError(message));
  });
});
