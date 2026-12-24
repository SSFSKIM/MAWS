// The start import's gate (M6b fix wave 1; Decision Log 39a): what waits on the X12 import a host start runs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArtifactStore } from '../documents/store';
import { holdForImport, importSettled, importSettledWithin } from './import-gate';

const store = () => ({}) as ArtifactStore;
const settled = async (promise: Promise<unknown>) => {
  let done = false;
  void promise.then(() => (done = true));
  for (let i = 0; i < 5; i++) await Promise.resolve();
  return done;
};

describe('the start import’s gate', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shares the startup deadline with later reads without shortening the tools’ unbounded import wait', async () => {
    const held = store();
    holdForImport(held, new Promise<void>(() => {}));
    await vi.advanceTimersByTimeAsync(6_000);
    const waiting = importSettledWithin(held, 8_000);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(await settled(waiting)).toBe(false);
    const late = importSettledWithin(held, 8_000);
    await vi.advanceTimersByTimeAsync(1);
    expect(await settled(waiting)).toBe(true);
    expect(await settled(late)).toBe(true);
    expect(await settled(importSettledWithin(held, 8_000))).toBe(true);
    expect(await settled(importSettled(held))).toBe(false);
  });
});
