// perf-under-load M0 (Interfaces §A): the preload tells the page only whether a test launch switched the probe on.
import { describe, expect, it, vi } from 'vitest';
import { exposeLoadProbeSwitch, LOAD_PROBE_ON_GLOBAL } from './load-probe';

const exposedWith = (env: Record<string, string | undefined>) => {
  const exposed = new Map<string, unknown>();
  exposeLoadProbeSwitch(env, { exposeInMainWorld: vi.fn((key: string, api: unknown) => void exposed.set(key, api)) });
  return exposed;
};

describe("the load probe's page switch", () => {
  it('exposes nothing unless MAWS_LOAD_PROBE_DIR is set', () => {
    for (const env of [{}, { MAWS_LOAD_PROBE_DIR: '' }, { MAWS_E2E: '1' }, { MAWS_LOAD_PROBE_MS: '5000' }]) expect(exposedWith(env).size, JSON.stringify(env)).toBe(0);
  });

  it('with it set, exposes `true` under one name and nothing else', () => {
    expect([...exposedWith({ MAWS_LOAD_PROBE_DIR: '/probe' })]).toEqual([[LOAD_PROBE_ON_GLOBAL, true]]);
    expect(LOAD_PROBE_ON_GLOBAL).toBe('__maws_loadProbeOn');
  });
});
