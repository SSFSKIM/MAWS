// RL4's canonical action (action.ts) and the WebAuthn assertion that carries a web-cards answer (webauthn.ts): their
// shape, freshness and each refusal, named by the first check that refuses it. Their encodings, the step-up and the
// counter are the vectors' (vectors.test.ts, encodings.test.ts).
import { describe, expect, it } from 'vitest';
import { actionDigest, actionTimes, isAction, type Action } from '../src/action.ts';
import { base64urlEncode } from '../src/base64url.ts';
import { generateSigningKey } from '../src/keys.ts';
import { derToP1363, verifyWebAuthn } from '../src/webauthn.ts';
import { SoftwareAuthenticator } from '../test-support/authenticator.ts';

const created = '2026-10-27T04:00:00.000Z';
const base: Action = {
  v: 1,
  org: 'org-vectors',
  machine: 'mref-mini-0000001',
  device: 'dev-a1',
  opId: 'op-0123456789abcdef',
  opCreated: created,
  action: 'session.answer',
  session: 'b1f0c3a2-5d6e-4f70-8a9b-0c1d2e3f4a5b',
  context: { lane: 'B', launchId: 'launch-1', engineSessionId: 'engine-1' },
  args: { requestId: 'req-1', answer: { behavior: 'allow' } },
  requestDigest: { session: 'engine-1', request: 'req-1', tool: 'Bash', input_sha256: 'a'.repeat(64) },
  nonce: base64urlEncode(new Uint8Array(16).fill(7)),
  created,
};

describe('the canonical action', () => {
  it('is an action only in its exact shape', () => {
    expect(isAction(base)).toBe(true);
    expect(isAction({ ...base, extra: 1 })).toBe(false);
    expect(isAction({ ...base, v: 2 })).toBe(false);
    expect(isAction({ ...base, opId: 'short' })).toBe(false);
    expect(isAction({ ...base, opId: 'has space in it!!!' })).toBe(false);
    expect(isAction({ ...base, nonce: base64urlEncode(new Uint8Array(15)) })).toBe(false);
    expect(isAction({ ...base, created: '2026-10-27T04:00:00Z' })).toBe(false);
    const withoutContext: Record<string, unknown> = { ...base };
    delete withoutContext.context;
    expect(isAction(withoutContext)).toBe(false); // a session's action carries its context
    expect(isAction({ ...base, context: { lane: 'A', session: 's', launch: 'l' } })).toBe(true);
    expect(isAction({ ...base, requestDigest: { ...base.requestDigest, input_sha256: 'A'.repeat(64) } })).toBe(false);
    expect(isAction({ ...base, args: [] })).toBe(false);
  });

  it('is stale beyond 60 s of the clock either way, and expired past the horizon', () => {
    const at = (iso: string) => Date.parse(iso);
    expect(actionTimes(base, at('2026-10-27T04:01:00.000Z'))).toEqual({ ok: true });
    expect(actionTimes(base, at('2026-10-27T04:01:00.001Z'))).toEqual({ ok: false, reason: 'stale' });
    expect(actionTimes(base, at('2026-10-27T03:58:59.999Z'))).toEqual({ ok: false, reason: 'stale' });
    const resent = { ...base, opCreated: '2026-10-26T05:00:00.000Z', created: '2026-10-27T04:00:00.000Z' };
    expect(actionTimes(resent, at('2026-10-27T04:00:00.000Z'))).toEqual({ ok: true });
    const old = { ...base, opCreated: '2026-10-26T04:59:59.999Z' };
    expect(actionTimes(old, at('2026-10-27T04:00:00.000Z'))).toEqual({ ok: false, reason: 'expired' });
  });
});

describe('a WebAuthn assertion over an action', () => {
  const rpId = 'desk.example';
  const origin = 'https://desk.example';
  const setup = async () => {
    const key = await generateSigningKey();
    const credentialId = base64urlEncode(new Uint8Array([1, 2, 3, 4]));
    const authenticator = new SoftwareAuthenticator(key, credentialId, rpId, 4);
    return { authenticator, passkey: { credentialId, publicKey: key.pub, rpId } };
  };

  it("names each refusal by the first check that fails", async () => {
    const { authenticator, passkey } = await setup();
    const digest = await actionDigest(base);
    const make = async (options: Parameters<SoftwareAuthenticator['assert']>[2]) => ({ ...base, webauthn: await authenticator.assert(digest, origin, options) });
    expect(await verifyWebAuthn(await make({ challenge: new Uint8Array(32) }), passkey, origin, 0)).toEqual({ ok: false, code: 'challenge' });
    expect(await verifyWebAuthn(await make({ origin: 'https://evil.example' }), passkey, origin, 0)).toEqual({ ok: false, code: 'origin' });
    expect(await verifyWebAuthn(await make({ rpId: 'evil.example' }), passkey, origin, 0)).toEqual({ ok: false, code: 'rp-id' });
    expect(await verifyWebAuthn(await make({ flags: 0x01 }), passkey, origin, 0)).toEqual({ ok: false, code: 'user-verification' });
    expect(await verifyWebAuthn(await make({ flags: 0x04 }), passkey, origin, 0)).toEqual({ ok: false, code: 'user-presence' });
    expect(await verifyWebAuthn(await make({ type: 'webauthn.create' }), passkey, origin, 0)).toEqual({ ok: false, code: 'malformed' });
    const good = await make({});
    expect(await verifyWebAuthn({ ...good, args: { other: true } }, passkey, origin, 0)).toEqual({ ok: false, code: 'challenge' });
    expect(await verifyWebAuthn(good, { ...passkey, credentialId: 'AAAA' }, origin, 0)).toEqual({ ok: false, code: 'unknown-signer' });
    expect(await verifyWebAuthn(good, { ...passkey, publicKey: (await generateSigningKey()).pub }, origin, 0)).toEqual({ ok: false, code: 'bad-signature' });
    expect(await verifyWebAuthn(base, passkey, origin, 0)).toEqual({ ok: false, code: 'malformed' });
  });

  it("reads only DER's strict ECDSA form", () => {
    const r = new Uint8Array(32).fill(0x80);
    const s = new Uint8Array(32).fill(0x01);
    const der = Uint8Array.from([0x30, 69, 0x02, 33, 0x00, ...r, 0x02, 32, ...s]);
    expect(derToP1363(der)).toEqual(Uint8Array.from([...r, ...s]));
    expect(derToP1363(Uint8Array.from([0x30, 70, 0x02, 33, 0x00, ...r, 0x02, 33, 0x00, ...s]))).toBeNull(); // padded s
    expect(derToP1363(Uint8Array.from([0x30, 68, 0x02, 32, ...r, 0x02, 32, ...s]))).toBeNull(); // negative r
    expect(derToP1363(Uint8Array.from([...der, 0]))).toBeNull(); // trailing byte
    expect(derToP1363(Uint8Array.from([0x30, 6, 0x02, 1, 0, 0x02, 1, 1]))).toBeNull(); // r of zero
  });
});
