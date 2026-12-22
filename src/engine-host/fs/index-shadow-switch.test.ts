// The transcript index's switches (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, B-15 and Interfaces):
// the shadow check is a test launch's, MAWS_E2E_FOLLOW_SHADOW read under MAWS_E2E=1 only and never a setting; through
// the service it compares a history follow's pages and seam with its index's; and test support's oracle (a test's, the
// bench's) builds no index at all.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as z from 'zod';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import { createHostRuntime } from '@shared/host/runtime';
import { ClientSettingsSchema, MachineSettingsSchema, SettingsPatchSchema, SettingsSchema } from '@shared/ipc/schema/settings';
import { collectCounts } from '@shared/perf/counters';
import { clientSettingsDefaults, machineSettingsDefaults, SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { longTranscript, LONG_DIR, LONG_SESSION } from '../../../test/support/long-transcript';
import { oracleFollow } from '../../../test/support/oracle-follow';
import { StoreFixture } from '../../../test/support/store-fixture';
import type { Follow } from './follow';
import { registerFs } from './register';
import { followShadowOf, FsService, type FsServiceOptions } from './service';
import { DEBOUNCE_MS, SETTLE_MS } from './watcher';

const SWITCH = 'MAWS_E2E_FOLLOW_SHADOW';
const APP = 'app-shadow-switch' as AppSessionId;
const started: FsService[] = [];
afterEach(() => {
  for (const service of started.splice(0)) service.stop();
});

describe('the shadow switch (test launches only)', () => {
  it('is ignored without the test flag, and under it is on only for 1', () => {
    for (const env of [{ [SWITCH]: '1' }, { MAWS_E2E: '0', [SWITCH]: '1' }, { MAWS_E2E: 'true', [SWITCH]: '1' }]) expect(followShadowOf(env)).toBe(false);
    expect(followShadowOf({ MAWS_E2E: '1', [SWITCH]: '1' })).toBe(true);
    for (const value of [undefined, '', '0', 'true', 'yes', ' 1']) expect(followShadowOf({ MAWS_E2E: '1', [SWITCH]: value })).toBe(false);
  });

  it('reaches the service as a counted shadow, and only under the test flag', () => {
    const shadowOf = (env: NodeJS.ProcessEnv) => {
      let service: FsService | null = null;
      createHostRuntime((on, emit) => {
        service = registerFs(on, emit, { CLAUDE_CONFIG_DIR: '/nonexistent-maws-store', ...env });
      });
      started.push(service!);
      return (service! as unknown as { followShadow: string | undefined }).followShadow;
    };
    expect(shadowOf({})).toBeUndefined();
    expect(shadowOf({ [SWITCH]: '1' })).toBeUndefined();
    expect(shadowOf({ MAWS_E2E: '1', [SWITCH]: '1' })).toBe('count');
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
    const shadow = /shadow|follow.?index/i;
    for (const schema of [SettingsSchema, ClientSettingsSchema, MachineSettingsSchema, SettingsPatchSchema]) {
      expect(names(z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' })).filter((key) => shadow.test(key))).toEqual([]);
    }
    for (const defaults of [SETTINGS_DEFAULTS_V21, clientSettingsDefaults(), machineSettingsDefaults()]) {
      expect(names(defaults).filter((key) => shadow.test(key))).toEqual([]);
      expect(JSON.stringify(defaults)).not.toContain(SWITCH);
    }
  });
});

describe('through the service', () => {
  let fixture: StoreFixture;
  beforeEach(async () => {
    fixture = await StoreFixture.create();
  });
  afterEach(async () => {
    await fixture.dispose();
  });

  const start = async (options: Partial<FsServiceOptions>) => {
    const service = new FsService({ paths: fixture.paths, emit: () => true, window: { soft: 6 * 1024, hard: 64 * 1024 }, ...options });
    started.push(service);
    await service.start();
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS + DEBOUNCE_MS + 50));
    service.bind([{ sessionId: LONG_SESSION, appSessionId: APP }]);
    return service;
  };
  const historyFollow = (service: FsService): Follow => [...(service as unknown as { follows: Map<string, { follow: Follow; quiet: boolean }> }).follows.values()].find((entry) => entry.quiet)!.follow;

  it('compares a history follow\'s pages and its seam with its index\'s, every one', async () => {
    await fixture.addTranscript(LONG_DIR, LONG_SESSION, longTranscript(30, { cronAt: 4, rewindTo: 20 }));
    const counts = collectCounts();
    const fs = await start({ followShadow: 'throw' });
    let page = await fs.eventsSnapshot(APP, null, {}, true);
    let pages = 1;
    while (page.earlier !== undefined) {
      page = await fs.eventsSnapshot(APP, null, { before: page.earlier }, true);
      pages += 1;
    }
    const seam = await fs.historySeam(APP, async () => ['u25' as MessageUuid]);
    expect(seam).not.toBeNull();
    await fs.eventsSnapshot(APP, null, { before: seam! }, true);
    const got = counts();
    expect(pages).toBeGreaterThan(3);
    expect(got['fs.index.shadowChecks']?.n).toBe(pages + 2);
    expect(got['fs.index.shadowDiff']).toBeUndefined();
    expect(historyFollow(fs).transcriptIndex?.checking).toBe(true); // the check rides with the shadow (B-18)
  });

  it('builds no index with test support\'s oracle, shadow or not', async () => {
    await fixture.addTranscript(LONG_DIR, LONG_SESSION, longTranscript(4));
    const counts = collectCounts();
    const fs = await start({ oracle: oracleFollow, followShadow: 'throw' });
    expect((await fs.eventsSnapshot(APP, null, {}, true)).events.length).toBeGreaterThan(0);
    expect(historyFollow(fs).transcriptIndex).toBeNull();
    expect(historyFollow(fs).indexReport()).toBeNull();
    expect(counts()['fs.index.shadowChecks']).toBeUndefined();
  });

  it('builds a history follow\'s index without the check by default, and compares nothing', async () => {
    await fixture.addTranscript(LONG_DIR, LONG_SESSION, longTranscript(4));
    const counts = collectCounts();
    const fs = await start({});
    await fs.eventsSnapshot(APP, null, {}, true);
    expect(historyFollow(fs).transcriptIndex?.checking).toBe(false);
    expect(counts()['fs.index.shadowChecks']).toBeUndefined();
  });
});
