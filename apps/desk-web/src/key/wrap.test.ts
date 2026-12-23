// A wrapped copy of the org key (DX7's "Wrapped keys"): the 32-byte key under AES-256-GCM with a fresh 12-byte iv, its
// method bound in as additional data (`smns-desk-wrap-v1` LF org id LF method LF credential), unwrapped straight into a
// non-extractable HMAC key to unlock.
import { createDecipheriv } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { base64urlDecode, keyCheck, verify } from 'desk-hub/protocol';
import { LOG_VECTORS, VECTOR_KEY } from '../../test/vectors';
import { holdKeyBytes } from './derive';
import { importWrappingKey, unwrapHeldKey, wrapAad, wrapOrgKey, WrongSecret } from './wrap';

const WRAPPING = Uint8Array.from({ length: 32 }, (_, i) => 0xa0 + i);
const wrapping = () => importWrappingKey(Uint8Array.from(WRAPPING));
const vector = () => Uint8Array.from(VECTOR_KEY);
const PASSPHRASE = { method: 'passphrase', credential: null } as const;
const PASSKEY = { method: 'passkey', credential: 'Y3JlZGVudGlhbA' } as const;

describe('wrapAad', () => {
  it('is the wrap label, the org id, the method, and the credential (empty for a passphrase), one per line', () => {
    expect(new TextDecoder().decode(wrapAad('local', PASSPHRASE))).toBe('smns-desk-wrap-v1\nlocal\npassphrase\n');
    expect(new TextDecoder().decode(wrapAad('local', PASSKEY))).toBe('smns-desk-wrap-v1\nlocal\npasskey\nY3JlZGVudGlhbA');
  });
});

describe('wrapOrgKey', () => {
  it('is AES-256-GCM of the key with a fresh iv and the method as additional data: 12 and 48 bytes', async () => {
    const a = await wrapOrgKey(vector(), await wrapping(), 'local', PASSKEY);
    const b = await wrapOrgKey(vector(), await wrapping(), 'local', PASSKEY);
    expect(base64urlDecode(a.iv)).toHaveLength(12);
    expect(base64urlDecode(a.wrapped)).toHaveLength(48);
    expect(a.iv).not.toBe(b.iv);
    // Opened by another implementation (Node's OpenSSL) under the same key, iv, and additional data.
    const sealed = base64urlDecode(a.wrapped);
    const decipher = createDecipheriv('aes-256-gcm', WRAPPING, base64urlDecode(a.iv));
    decipher.setAAD(wrapAad('local', PASSKEY));
    decipher.setAuthTag(sealed.slice(32));
    expect(Buffer.concat([decipher.update(sealed.slice(0, 32)), decipher.final()])).toEqual(Buffer.from(VECTOR_KEY));
  });
});

describe('unwrapHeldKey', () => {
  it('opens a copy straight into a non-extractable HMAC key: the org key, never bytes the page can read', async () => {
    const copy = await wrapOrgKey(vector(), await wrapping(), 'local', PASSPHRASE);
    const key = await unwrapHeldKey({ ...PASSPHRASE, ...copy }, await wrapping(), 'local');
    expect(key.hmac.extractable).toBe(false);
    expect(await keyCheck(key)).toBe(await keyCheck(await holdKeyBytes(vector())));
    for (const v of LOG_VECTORS) expect(await verify(key, 'log', v.project, v.event), v.name).toBe(true);
  });

  it('refuses a copy moved to another org, method, or credential: the additional data binds them', async () => {
    const copy = await wrapOrgKey(vector(), await wrapping(), 'local', PASSKEY);
    await expect(unwrapHeldKey({ ...PASSKEY, ...copy }, await wrapping(), 'other')).rejects.toBeInstanceOf(WrongSecret);
    await expect(unwrapHeldKey({ ...PASSKEY, credential: 'b3RoZXI', ...copy }, await wrapping(), 'local')).rejects.toBeInstanceOf(WrongSecret);
    await expect(unwrapHeldKey({ ...PASSPHRASE, ...copy }, await wrapping(), 'local')).rejects.toBeInstanceOf(WrongSecret);
  });
});
