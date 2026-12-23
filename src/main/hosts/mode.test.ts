import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE_REFUSAL, testLaunchRefusal } from './mode';

// P5 O2 landing (O3's planner, P9): a test or harness launch on the default profile would plan against the owner's
// daemon (install, repair or start the owner's unit), so it refuses before any host work, whatever the environment
describe('testLaunchRefusal', () => {
  it('refuses a test or a harness launch on the default profile alone, and no ordinary launch', () => {
    for (const env of [{ MAWS_E2E: '1' }, { MAWS_HARNESS: '1' }]) {
      expect(testLaunchRefusal(env, true)).toBe(DEFAULT_PROFILE_REFUSAL);
      expect(testLaunchRefusal(env, false)).toBeNull();
    }
    expect(testLaunchRefusal({}, true)).toBeNull();
  });
});
