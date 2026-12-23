import { describe, expect, it } from 'vitest';
import { clientSettingsDefaults, SETTINGS_DEFAULTS_V21 } from '../../settings/defaults';
import { ClientSettingsSchema, SettingsPatchSchema, SettingsSchema } from './settings';
import { BUILD_F_ACTION_IDS } from '../../keymap/build-f'; // U6a
import { SAMPLE_IDS } from '../../keymap/sample-rows'; // U6a
import { LaunchProfileSchema, userScopeProfile } from '../../engine/launch-profile'; // P4-A2

const base = SETTINGS_DEFAULTS_V21;
const issueCodes = (value: unknown) => {
  const parsed = SettingsSchema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.code);
};

describe('settings keymap', () => {
  it('rejects a malformed chord', () => {
    expect(issueCodes({ ...base, keymap: { 'tab.close': 'Cmd J!' } })).toEqual(['invalid_format']);
  });

  // U6a (UC-14; the U6a execution document, decision 11): while build F may run on the same profile, the stored keymap
  // holds only the ids F knows, at the one definition the client file, the merged settings and the patch share
  it('accepts exactly the action ids build F knows, in the client file, the merged settings and the patch', () => {
    const client = clientSettingsDefaults();
    const accepts = (keymap: Record<string, string | null>) => [
      ClientSettingsSchema.safeParse({ ...client, keymap }).success,
      SettingsSchema.safeParse({ ...base, keymap }).success,
      SettingsPatchSchema.safeParse({ keymap }).success,
    ];
    for (const id of BUILD_F_ACTION_IDS) expect(accepts({ [id]: null }), id).toEqual([true, true, true]);
    for (const id of [...SAMPLE_IDS, 'zzz']) expect(accepts({ [id]: 'Cmd+Y' }), id).toEqual([false, false, false]);
  });
});

// P4-A2 start (2026-10-21): the launch profile, held to the engine's plugin keys
describe('settings engine.launchProfile', () => {
  const profile = (plugins: unknown) => ({ ...userScopeProfile(), plugins: { off: plugins } });

  it('refuses a plugin id that is not name@marketplace, in the file and in a patch', () => {
    for (const id of ['__proto__', 'constructor', 'a b@c', 'x', '@builtin', 'ptc@', 'a@b@c', ' ptc@ptc-tool', `${'x'.repeat(256)}@m`, '']) {
      expect(LaunchProfileSchema.safeParse(profile([id])).success, JSON.stringify(id)).toBe(false);
      expect(SettingsSchema.safeParse({ ...base, engine: { ...base.engine, launchProfile: profile([id]) } }).success, JSON.stringify(id)).toBe(false);
      expect(SettingsPatchSchema.safeParse({ engine: { launchProfile: profile([id]) } }).success, JSON.stringify(id)).toBe(false);
    }
  });
});
// P4-A2 end
