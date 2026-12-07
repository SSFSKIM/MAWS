// perf-under-load M12 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M12's Mac diagnostic): the release
// grace is shortened only by a test launch's switch. MAWS_E2E_FOLLOW_RELEASE_MS is read under MAWS_E2E=1 alone, and it
// is never a setting: no settings key names it and no settings default carries it, so a person's app always waits
// FOLLOW_RELEASE_MS.
import { afterEach, describe, expect, it } from 'vitest';
import { createHostRuntime } from '@shared/host/runtime';
import { registerFs } from './register';
import { FOLLOW_RELEASE_MS, followReleaseMsOf, type FsService } from './service';

const SWITCH = 'MAWS_E2E_FOLLOW_RELEASE_MS';

describe('the follow release grace switch (test launches only)', () => {
  it('under the test flag, a whole number of milliseconds; anything else leaves the grace alone', () => {
    expect(followReleaseMsOf({ MAWS_E2E: '1', [SWITCH]: '20000' })).toBe(20_000);
    for (const value of [undefined, '', '0', '-5', '1.5', '20s', ' 20000']) expect(followReleaseMsOf({ MAWS_E2E: '1', [SWITCH]: value })).toBeUndefined();
  });

  it('has no default of its own: unset, the service keeps FOLLOW_RELEASE_MS', () => {
    expect(followReleaseMsOf({ MAWS_E2E: '1' })).toBeUndefined();
    const graceOf = (env: NodeJS.ProcessEnv) => {
      let service: FsService | null = null;
      createHostRuntime((on, emit) => {
        service = registerFs(on, emit, { CLAUDE_CONFIG_DIR: '/nonexistent-maws-store', ...env });
      });
      started.push(service!);
      return (service! as unknown as { releaseMs: number }).releaseMs;
    };
    expect(graceOf({})).toBe(FOLLOW_RELEASE_MS);
    expect(graceOf({ [SWITCH]: '20000' })).toBe(FOLLOW_RELEASE_MS);
    expect(graceOf({ MAWS_E2E: '1', [SWITCH]: '20000' })).toBe(20_000);
  });
});

const started: FsService[] = [];
afterEach(() => {
  for (const service of started.splice(0)) service.stop();
});
