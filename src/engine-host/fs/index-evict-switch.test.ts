// The transcript index's eviction seam (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, IX-24, by B-15's
// rule): MAWS_E2E_INDEX_EVICT is read under MAWS_E2E=1 alone and is never a setting; only under both does the engine
// host's fs registration serve the load probe's `index-evict` request, and a stopped service serves it no more. What the
// request does (a dormant index dropped through the budget's eviction) is index-dormancy.test.ts's.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import { createHostRuntime } from '@shared/host/runtime';
import { ClientSettingsSchema, MachineSettingsSchema, SettingsPatchSchema, SettingsSchema } from '@shared/ipc/schema/settings';
import { clientSettingsDefaults, machineSettingsDefaults, SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { registerFs } from './register';
import { INDEX_EVICT_REQUEST, indexEvictSeamOf, type FsService } from './service';

const probe = vi.hoisted(() => ({ registered: new Map<string, (text: string) => void>() }));
vi.mock('@shared/perf/load-probe', async (importOriginal) => {
  const real = await importOriginal<typeof import('@shared/perf/load-probe')>();
  return {
    ...real,
    onProbeRequest: (name: string, serve: (text: string) => void) => {
      probe.registered.set(name, serve);
      return () => {
        if (probe.registered.get(name) === serve) probe.registered.delete(name);
      };
    },
  };
});

const SWITCH = 'MAWS_E2E_INDEX_EVICT';
const started: FsService[] = [];
afterEach(() => {
  for (const service of started.splice(0)) service.stop();
  probe.registered.clear();
});

const serviceOf = (env: NodeJS.ProcessEnv): FsService => {
  let service: FsService | null = null;
  createHostRuntime((on, emit) => {
    service = registerFs(on, emit, { CLAUDE_CONFIG_DIR: '/nonexistent-maws-store', ...env });
  });
  started.push(service!);
  return service!;
};

describe('the index eviction seam (test launches only)', () => {
  it('is ignored without the test flag, and under it is on only for 1', () => {
    for (const env of [{ [SWITCH]: '1' }, { MAWS_E2E: '0', [SWITCH]: '1' }, { MAWS_E2E: 'true', [SWITCH]: '1' }]) expect(indexEvictSeamOf(env)).toBe(false);
    expect(indexEvictSeamOf({ MAWS_E2E: '1', [SWITCH]: '1' })).toBe(true);
    for (const value of [undefined, '', '0', 'true', 'yes', ' 1']) expect(indexEvictSeamOf({ MAWS_E2E: '1', [SWITCH]: value })).toBe(false);
  });

  it('reaches the probe as a request only under the test flag, serving the service it was registered for, until it stops', () => {
    serviceOf({});
    serviceOf({ [SWITCH]: '1' });
    expect(probe.registered.has(INDEX_EVICT_REQUEST)).toBe(false);
    const service = serviceOf({ MAWS_E2E: '1', [SWITCH]: '1' });
    const evict = vi.spyOn(service, 'evictDormant');
    probe.registered.get(INDEX_EVICT_REQUEST)!('app-seam');
    probe.registered.get(INDEX_EVICT_REQUEST)!('');
    expect(evict.mock.calls).toEqual([['app-seam']]); // a session named; an empty request (a file read before its write) drops nothing
    service.stop();
    expect(probe.registered.has(INDEX_EVICT_REQUEST)).toBe(false);
  });

  it('is no setting: no settings key names it and no settings default carries it', () => {
    const names = (value: unknown, out: string[] = []): string[] => {
      if (value === null || typeof value !== 'object') return out;
      for (const [key, inner] of Object.entries(value)) {
        out.push(key);
        names(inner, out);
      }
      return out;
    };
    const evict = /evict|index.?budget/i;
    for (const schema of [SettingsSchema, ClientSettingsSchema, MachineSettingsSchema, SettingsPatchSchema]) {
      expect(names(z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' })).filter((key) => evict.test(key))).toEqual([]);
    }
    for (const defaults of [SETTINGS_DEFAULTS_V21, clientSettingsDefaults(), machineSettingsDefaults()]) {
      expect(names(defaults).filter((key) => evict.test(key))).toEqual([]);
      expect(JSON.stringify(defaults)).not.toContain(SWITCH);
    }
  });
});
