// The remote bench's seam (bench-seam.ts; P5 O7 M7): only under MAWS_E2E=1 in an unpackaged build, and the relay case's
// refusal of every direct dial likewise.
import { afterEach, describe, expect, it } from 'vitest';
import { installRemoteBenchSeam, relayOnlyDial } from './bench-seam';

afterEach(() => void delete globalThis.__maws_remote_bench);

const deps = { machines: () => [], link: () => null };

describe('the remote bench seam (P5 O7 M7)', () => {
  it('is installed only under MAWS_E2E=1 in an unpackaged build, and removed again', () => {
    installRemoteBenchSeam({}, false, deps)();
    expect(globalThis.__maws_remote_bench).toBeUndefined();
    installRemoteBenchSeam({ MAWS_E2E: '1' }, true, deps);
    expect(globalThis.__maws_remote_bench).toBeUndefined();
    const remove = installRemoteBenchSeam({ MAWS_E2E: '1' }, false, deps);
    expect(globalThis.__maws_remote_bench).toBeDefined();
    remove();
    expect(globalThis.__maws_remote_bench).toBeUndefined();
  });
});

describe('the live bench’s relay case (P5 O7 M7)', () => {
  it('refuses every direct dial only under MAWS_E2E=1 and MAWS_E2E_REMOTE_CARRIER=relay in an unpackaged build', async () => {
    const on = { MAWS_E2E: '1', MAWS_E2E_REMOTE_CARRIER: 'relay' };
    expect(relayOnlyDial({ MAWS_E2E_REMOTE_CARRIER: 'relay' }, false)).toBeNull();
    expect(relayOnlyDial(on, true)).toBeNull();
    expect(relayOnlyDial({ MAWS_E2E: '1', MAWS_E2E_REMOTE_CARRIER: 'direct' }, false)).toBeNull();
    await expect(relayOnlyDial(on, false)!('ws://100.64.1.2:47830', 1000)).rejects.toThrow(/direct carrier is off/);
  });
});
