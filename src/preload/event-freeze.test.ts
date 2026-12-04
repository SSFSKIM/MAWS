// perf-under-load M3 (round 1): an e2e launch's page freezes the event values its client hands its listeners, any build,
// unless the launch is a sampled load scene's (MAWS_LOAD_SAMPLED=1), whose tested arm must not pay what its base does not.
import { describe, expect, it, vi } from 'vitest';
import { exposeEventFreeze, FREEZE_EVENTS_GLOBAL } from './event-freeze';

const exposedWith = (env: Record<string, string | undefined>) => {
  const exposed = new Map<string, unknown>();
  exposeEventFreeze(env, { exposeInMainWorld: vi.fn((key: string, api: unknown) => void exposed.set(key, api)) });
  return exposed;
};

describe('the page\'s event freeze switch', () => {
  it('under MAWS_E2E=1 exposes `true` under one name and nothing else', () => {
    expect([...exposedWith({ MAWS_E2E: '1' })]).toEqual([[FREEZE_EVENTS_GLOBAL, true]]);
    expect(FREEZE_EVENTS_GLOBAL).toBe('__maws_freezeEvents');
  });

  it('exposes nothing in production, nor in a sampled load scene', () => {
    for (const env of [{}, { MAWS_E2E: '0' }, { MAWS_E2E: 'true' }, { MAWS_LOAD_SAMPLED: '1' }, { MAWS_E2E: '1', MAWS_LOAD_SAMPLED: '1' }]) expect(exposedWith(env).size, JSON.stringify(env)).toBe(0);
  });
});
