import { describe, expect, it } from 'vitest';
import { base64urlEncode } from '../../src/protocol/base64url';
import {
  decodeEnrollmentCode,
  decodeProvisioningCode,
  encodeEnrollmentCode,
  encodeProvisioningCode,
  isMachineName,
  machineProjectId,
  type EnrollmentCode,
  type ProvisioningCode,
} from '../../src/protocol/identity';
import machineProjects from '../../src/protocol/vectors/machine-project.json';

const code = (): EnrollmentCode => ({
  hub: 'https://desk-hub.example.workers.dev',
  org: 'o-1',
  token: 'tok_abc',
  machine: 'SK.local',
  key: base64urlEncode(new Uint8Array(32).fill(9)),
});

describe('the enrollment code (built in the browser, pasted at the prompt of `sminos hub enroll`)', () => {
  it('round-trips', () => {
    const text = encodeEnrollmentCode(code());
    expect(text.startsWith('smns-enroll-v1.')).toBe(true);
    expect(text).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(decodeEnrollmentCode(text)).toEqual(code());
  });

  it('admits a local hub over http only on a loopback host', () => {
    expect(decodeEnrollmentCode(encodeEnrollmentCode({ ...code(), hub: 'http://127.0.0.1:8787' })).hub).toBe('http://127.0.0.1:8787');
    expect(() => encodeEnrollmentCode({ ...code(), hub: 'http://hub.example.com' })).toThrow(TypeError);
  });
});

const provision = (): ProvisioningCode => ({
  hub: 'https://desk-hub.example.workers.dev',
  org: 'o-1',
  token: 'secret_abc',
  prefix: 'dc-',
  key: base64urlEncode(new Uint8Array(32).fill(7)),
});

describe("the provisioning code (a reusable key's code, built in the browser, piped into `sminos hub enroll`)", () => {
  it('round-trips under its own prefix', () => {
    const text = encodeProvisioningCode(provision());
    expect(text.startsWith('smns-provision-v1.')).toBe(true);
    expect(text).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(decodeProvisioningCode(text)).toEqual(provision());
  });
});

describe('machine names', () => {
  it.each(['', 'HUB', 'legacy', 'a/b', '.hidden', 'with space', 'x'.repeat(64)])('refuses %j', (name) => {
    expect(isMachineName(name)).toBe(false);
  });
});

describe("a machine's project id (the committed vectors, written by generate-machine-project.py from Python's uuid)", () => {
  it.each(machineProjects.vectors)('$why', ({ org, machine, id }) => {
    expect(machineProjectId(org, machine)).toBe(id);
  });
});
