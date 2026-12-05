// The browser's passkey (the Fleet View composite's D10; docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md,
// M3): the only two functions that touch `navigator.credentials`, handed to the pairing controller and to the sign-in.
// Lifted from apps/desk-web/src/cards/cards-passkey.ts, which makes a passkey of the hub's host that is not discoverable;
// Fleet Web's is the site's own host and discoverable, so a browser whose storage was emptied signs in with it again.
//
// ES256 only, user verification required. Its public point is read from `response.getPublicKey()` (WebAuthn level 2:
// Safari 16 and Chromium 85 on), never parsed out of the attestation object.
import { base64urlDecode, base64urlEncode, certificateDigest, type CertifiedKey, type Passkey, type PressCertificate } from 'org-protocol';
import type { Me } from './hub';

export class PasskeyError extends Error {
  constructor(
    /** `excluded`: the browser holds a passkey the head already lists for this member here. */
    readonly reason: 'unsupported' | 'cancelled' | 'excluded' | 'failed',
    message: string,
  ) {
    super(message);
  }
}

/** The ES256 algorithm (COSE -7). */
const ES256 = -7;

/** `creating`: an `InvalidStateError` then means an excluded credential matched (WebAuthn's `create`). */
function failure(error: unknown, creating = false): PasskeyError {
  if (error instanceof PasskeyError) return error;
  if (creating && error instanceof DOMException && error.name === 'InvalidStateError') return new PasskeyError('excluded', 'This browser already holds a passkey listed for you here.');
  if (error instanceof DOMException && error.name === 'NotAllowedError') return new PasskeyError('cancelled', 'The passkey prompt was dismissed or timed out.');
  if (error instanceof DOMException && error.name === 'NotSupportedError') return new PasskeyError('unsupported', 'This browser cannot make a passkey here.');
  return new PasskeyError('failed', error instanceof Error ? error.message : String(error));
}

/** The uncompressed P-256 point of a SubjectPublicKeyInfo, base64url; null for any other key. */
async function pointOf(spki: ArrayBuffer): Promise<string | null> {
  try {
    const key = await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
    return base64urlEncode(new Uint8Array(await crypto.subtle.exportKey('raw', key)));
  } catch {
    return null;
  }
}

/**
 * Makes the browser's passkey for relying party `rpId` (the site's host): discoverable, under a fresh random user handle
 * (one handle would make a second pairing on the same keychain replace the first passkey). `exclude` is the member's
 * passkeys the head already lists for this host, so a browser that holds one is told so and does not pair twice.
 */
export async function createPasskey(me: Me, rpId: string, exclude: Passkey[]): Promise<Passkey> {
  if (typeof PublicKeyCredential === 'undefined' || navigator.credentials === undefined) throw new PasskeyError('unsupported', 'This browser does not support passkeys.');
  let created: Credential | null;
  try {
    created = await navigator.credentials.create({
      publicKey: {
        rp: { name: `Fleet · ${me.org.name}`, id: rpId },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: me.member.email, displayName: `${me.member.email} — Fleet on this device` },
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [{ type: 'public-key', alg: ES256 }],
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        excludeCredentials: exclude.map((p) => ({ type: 'public-key', id: base64urlDecode(p.credentialId) })),
        attestation: 'none',
      },
    });
  } catch (error) {
    throw failure(error, true);
  }
  if (!(created instanceof PublicKeyCredential)) throw new PasskeyError('failed', 'No passkey was made.');
  const response = created.response as AuthenticatorAttestationResponse;
  const spki = typeof response.getPublicKey === 'function' ? response.getPublicKey() : null;
  const algorithm = typeof response.getPublicKeyAlgorithm === 'function' ? response.getPublicKeyAlgorithm() : null;
  const publicKey = spki === null || algorithm !== ES256 ? null : await pointOf(spki);
  if (publicKey === null) throw new PasskeyError('unsupported', 'This browser made the passkey but does not hand its public key to the page (Safari 16 or Chrome 85 and later do).');
  return { credentialId: base64urlEncode(new Uint8Array(created.rawId)), publicKey, rpId };
}

/**
 * What certifies a sign-in's key (V1): one assertion by the passkey over the certificate's digest, naming the paired
 * credential where the browser still holds its record and none where it does not (a discoverable passkey answers).
 */
export function certifyWith(rpId: string, paired: Passkey | null): (certificate: PressCertificate) => Promise<CertifiedKey> {
  return async (certificate) => {
    if (typeof PublicKeyCredential === 'undefined' || navigator.credentials === undefined) throw new PasskeyError('unsupported', 'This browser does not support passkeys.');
    let got: Credential | null;
    try {
      got = await navigator.credentials.get({
        publicKey: {
          challenge: await certificateDigest(certificate),
          rpId,
          ...(paired === null ? {} : { allowCredentials: [{ type: 'public-key' as const, id: base64urlDecode(paired.credentialId) }] }),
          userVerification: 'required',
        },
      });
    } catch (error) {
      throw failure(error);
    }
    if (!(got instanceof PublicKeyCredential)) throw new PasskeyError('failed', 'The passkey gave no answer. Try again.');
    const response = got.response as AuthenticatorAssertionResponse;
    const b64 = (buffer: ArrayBuffer) => base64urlEncode(new Uint8Array(buffer));
    return {
      certificate,
      assertion: { credentialId: b64(got.rawId), authenticatorData: b64(response.authenticatorData), clientDataJSON: b64(response.clientDataJSON), signature: b64(response.signature) },
    };
  };
}
