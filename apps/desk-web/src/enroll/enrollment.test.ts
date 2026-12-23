// The codes the browser builds for enrollment (DX7; the DC5 plan's M2), the only way the org key leaves it: what the
// one-time code carries, and the key's bytes wiped however the building ends. What the browser asks of the hub, and the
// provisioning code's content, are the machines dialog's (views/machines/MachinesDialog.test.tsx).
import { describe, expect, it } from 'vitest';
import { base64urlEncode, decodeEnrollmentCode } from 'desk-hub/protocol';
import { VECTOR_KEY } from '../../test/vectors';
import { enrollmentCode, provisioningCode } from './enrollment';

describe('enrollmentCode', () => {
  it('is DX7\'s code — hub, org, token, machine, and the key — and wipes the key\'s bytes once built', () => {
    const key = Uint8Array.from(VECTOR_KEY);
    const code = enrollmentCode({ hub: 'http://127.0.0.1:8747', org: 'local', token: 'tok', machine: 'mini', key });
    expect(decodeEnrollmentCode(code)).toEqual({ hub: 'http://127.0.0.1:8747', org: 'local', token: 'tok', machine: 'mini', key: base64urlEncode(VECTOR_KEY) });
    expect(key.every((b) => b === 0)).toBe(true);
  });

  it('wipes the key even when the code cannot be built', () => {
    const key = Uint8Array.from(VECTOR_KEY);
    expect(() => enrollmentCode({ hub: 'http://example.com', org: 'local', token: 'tok', machine: 'mini', key })).toThrow(/https/);
    expect(key.every((b) => b === 0)).toBe(true);
  });
});

// Provisioning keys (the provisioning-keys spec, §5): the code built in the browser as the one-time code is.
describe('provisioningCode', () => {
  it('wipes the key even when the code cannot be built', () => {
    const key = Uint8Array.from(VECTOR_KEY);
    expect(() => provisioningCode({ hub: 'http://example.com', org: 'local', token: 'secret', prefix: 'dc-', key })).toThrow(/https/);
    expect(key.every((b) => b === 0)).toBe(true);
  });
});
