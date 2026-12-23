// What the vectors cannot say: an event context's grammar, and the enrollment MAC's verifier.
import { describe, expect, it } from 'vitest';
import { eventSigningInput, verifyEvent } from '../src/events.ts';
import { enrollmentMac, enrollmentMacInput, verifyEnrollmentMac } from '../src/enrollment.ts';
import { generateSigningKey } from '../src/keys.ts';
import { NO_CERTIFICATES } from '../src/records.ts';
import type { OrgState } from '../src/types.ts';
import { ORG, PROJECT, VECTORS } from '../vectors/index.ts';

const event = { writer: 'mini/67646a1b-2f5e-4c1d-8a3b-9c0d1e2f3a4b', seq: 1, ts: '2026-10-27T00:00:00.000Z', created: '2026-10-27T00:00:00.000Z', kind: 'say', text: 'hi' };

describe('an event context', () => {
  it('holds no newline, so the org and the project cannot run into each other', async () => {
    expect(() => eventSigningInput({ org: 'a\nb', project: 'c' }, event)).toThrow(TypeError);
    expect(() => eventSigningInput({ org: ORG, project: '' }, event)).toThrow(TypeError);
    const state = (VECTORS.fixtures.v2 as { state: OrgState }).state;
    const signed = VECTORS.fixtures["a machine's event signed by its key"] as Parameters<typeof verifyEvent>[2];
    expect(await verifyEvent({ org: ORG, project: `${PROJECT}\n` }, state, signed, NO_CERTIFICATES, new Date('2026-10-28T00:00:00.000Z'))).toEqual({ ok: false, code: 'malformed' });
  });
});

describe('the enrollment MAC', () => {
  const fields = { name: 'mini', machinePub: '', ref: 'mref-mini-0000001', tokenId: 'enroll-1' };
  const k = new Uint8Array(32).fill(5);

  it('verifies its own MAC and refuses one over a changed ref, or a field out of grammar', async () => {
    const f = { ...fields, machinePub: (await generateSigningKey()).pub };
    const mac = await enrollmentMac(k, f);
    expect(await verifyEnrollmentMac(k, f, mac)).toBe(true);
    expect(await verifyEnrollmentMac(k, { ...f, ref: 'mref-mini-0000002' }, mac)).toBe(false);
    expect(await verifyEnrollmentMac(k, { ...f, ref: 'short' }, mac)).toBe(false);
    expect(() => enrollmentMacInput({ ...f, name: 'hub' })).toThrow(TypeError);
    await expect(enrollmentMac(new Uint8Array(8), f)).rejects.toThrow(TypeError);
  });
});
