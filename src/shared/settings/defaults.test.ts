import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { ClientSettingsSchema, MachineSettingsSchema, SettingsPatchSchema, SettingsSchema, type Settings, type SettingsPatch } from '../ipc/schema/settings';
import { applyClientPatch, applyMachinePatch, applySettingsPatch, clientSettingsDefaults, isUnifiedSettings, legacyDefaultRoute, MACHINE_SETTINGS_MIGRATIONS, machineSettingsDefaults, mergeSettings, migrateClientSettings, migrateMachineMigrations, migrateMachineRoute, migrateMachineSessionDefaults, migrateMachineSettings, migrateMachineSettingsFrom, migrateSettings, resolveDefaultRoute, resolveMawsTools, SETTINGS_DEFAULTS_V21, splitSettings, splitSettingsPatch } from './defaults';
import { FULL_MAWS_TOOL_SET } from '../maws/tool-set'; // board ticket 421

// P3-D: design-system and Space ids (host UUIDs)
const DS_A = '6f1c1d2e-0b7a-4c55-9a3e-2f1b0c9d8e71';
const DS_B = '0d9e8f7a-6b5c-4d3e-8f2a-1b0c9d8e7f6a';
const SPACE = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const fixture = (name: string): unknown => JSON.parse(readFileSync(resolve(__dirname, '../../../test/fixtures/settings', name), 'utf8'));
// P4-A2 (2026-10-21): the sections version 16 wrote (version 17 adds the launch profile); an earlier object names
// its own version. The user scope, what every migrated object gains, is spelled out rather than imported.
// Version 19 (the owner's ruling of 2026-10-28): the profile has no output style; versions 17 and 18 wrote one, the
// user scope's `user`.
const USER_SCOPE = { plugins: { off: [] }, hooks: 'user' };
const USER_SCOPE_V18 = { plugins: { off: [] }, outputStyle: 'user', hooks: 'user' };
// P5 O2 M7: the sections version 19 wrote (version 20 adds the supervisor's shape), and what a migration to 20 adds:
// the machine daemon
const { shape: _shape, ...SUPERVISOR_V19 } = SETTINGS_DEFAULTS_V21.supervisor;
void _shape;
const DEFAULTS_V19 = { ...SETTINGS_DEFAULTS_V21, version: 19, supervisor: SUPERVISOR_V19 };
const withDaemonShape = <T extends { supervisor: object }>(v19: T) => ({ ...v19, version: 21, supervisor: { ...v19.supervisor, shape: 'daemon' } });
const SECTIONS_V18 = { ...DEFAULTS_V19, engine: { ...DEFAULTS_V19.engine, launchProfile: USER_SCOPE_V18 } };
const { sessions: _sessions, ...SECTIONS_V17_WITH_KINDS } = SECTIONS_V18;
const { turnFinished: _turnFinished, ...KINDS_V17 } = SECTIONS_V18.notifications.kinds;
void _sessions;
void _turnFinished;
const SECTIONS_V17 = { ...SECTIONS_V17_WITH_KINDS, notifications: { ...SECTIONS_V17_WITH_KINDS.notifications, kinds: KINDS_V17 } };
const ux1Policies = (earlier: { notifications: { enabled: boolean; sound: boolean; kinds: object } }) => ({ sessions: { archiveInactiveDays: null }, notifications: { ...earlier.notifications, kinds: { ...earlier.notifications.kinds, turnFinished: true } } });
const { launchProfile: _launchProfile, ...ENGINE_V16 } = SECTIONS_V17.engine;
void _launchProfile;
const SECTIONS_V16 = { ...SECTIONS_V17, engine: ENGINE_V16 };
// P4-R8 (2026-10-21): the sections version 15 wrote (version 16 adds the app's MCP servers) (P4-A2: re-based on
// version 16)
const { mcpServers: _mcpServers, ...ENGINE_V15 } = SECTIONS_V16.engine;
void _mcpServers;
const SECTIONS_V15 = { ...SECTIONS_V16, engine: ENGINE_V15 };
// W13: the pin every version from 3 to 7 wrote (version 8 drops it)
const PIN = { pinnedVersion: '2.1.283' };
// W7: the engine section every version from 4 to 6 wrote (version 7 adds the budget's switch), with the pin
const { memoryBudget: _switch, ...ENGINE_V8_LESS_SWITCH } = SECTIONS_V15.engine;
void _switch;
const ENGINE_BEFORE_V7 = { ...ENGINE_V8_LESS_SWITCH, ...PIN };
// W13: an engine section as version 8 holds it: the pin gone
const unpinned = <E extends { pinnedVersion?: string }>(engine: E): Omit<E, 'pinnedVersion'> => {
  const { pinnedVersion: _pin, ...rest } = engine;
  void _pin;
  return rest;
};
// P4-B1: the sections version 14 wrote (version 15 adds the comments view); an object built from them names its own
// version (P4-R8: re-based on version 15)
const { commentsView: _commentsView, ...ARTIFACTS_V14 } = SECTIONS_V15.artifacts;
void _commentsView;
const SECTIONS_V14 = { ...SECTIONS_V15, artifacts: ARTIFACTS_V14 };
// P3-D: the sections version 13 wrote (version 14 adds the design-system defaults)
const { artifacts: _artifacts, ...SECTIONS_V13 } = SECTIONS_V14;
void _artifacts;
// P2-C: the sections version 12 wrote (version 13 adds the mods section and the owner channel's two notification
// groups)
const { mods: _mods, ...SECTIONS_V12_LESS_KINDS } = SECTIONS_V13;
void _mods;
const { asyncInput: _asyncInput, essential: _essential, ...KINDS_V12 } = SECTIONS_V17.notifications.kinds;
void _asyncInput;
void _essential;
const SECTIONS_V12 = { ...SECTIONS_V12_LESS_KINDS, notifications: { ...SECTIONS_V17.notifications, kinds: KINDS_V12 } };
// P3-D: what every object migrated from before 14 gains: the design-system defaults empty; P4-B1: and the comments view
const ARTIFACTS = { artifacts: { defaultDesignSystem: null, spaceDesignSystems: {}, commentsView: 'expand' } };
// P2-C: what every object migrated from before 13 gains: the to-human lane on and its two notification groups on;
// P3-D: and then the design-system defaults; P4-R8: and the app's MCP servers; P4-A2: and the user scope
const toV20 = <T extends { engine: object; notifications: { kinds: object }; supervisor: object }>(earlier: T) => ({
  ...earlier,
  version: 21, // P5 O2 M7: and then v19 → v20; P5 O3-A: and v20 → 21
  supervisor: { ...earlier.supervisor, shape: 'daemon' },
  sessions: { archiveInactiveDays: null }, // UX1-A
  // P4-R8: every migration ends at 16; P4-A2: at 17; then at 19, with no output style
  engine: { ...earlier.engine, mcpServers: [], launchProfile: USER_SCOPE },
  notifications: { ...earlier.notifications, kinds: { ...earlier.notifications.kinds, turnFinished: true, asyncInput: true, essential: true } },
  mods: { toHuman: { enabled: true } },
  ...ARTIFACTS,
});
// cua #90: the sections version 11 wrote (version 12 adds the bookmarks bar's switch)
const { bookmarksBar: _bar, ...BROWSER_V11 } = SECTIONS_V12.browser;
void _bar;
const SECTIONS_V11 = { ...SECTIONS_V12, browser: BROWSER_V11 };
// E4a: the sections version 10 wrote (version 11 adds the browser section)
const { browser: _browser, ...SECTIONS_V10 } = SECTIONS_V12;
void _browser;
// E10: the sections version 9 wrote (version 10 adds the supervisor section)
const { supervisor: _supervisor, ...SECTIONS_V9 } = SECTIONS_V10;
void _supervisor;
// E9: the sections version 8 wrote (version 9 adds the voice section)
const { voice: _voice, ...SECTIONS_V8 } = SECTIONS_V9;
void _voice;
// W3: the sections every version before 6 wrote (version 6 adds the permissions)
const { permissions: _permissions, ...SECTIONS_BEFORE_V6 } = SECTIONS_V8;
void _permissions;
const BEFORE_V6 = { ...SECTIONS_BEFORE_V6, engine: ENGINE_BEFORE_V7 };
const ON = { memoryBudget: { enabled: true } }; // W7: what a migrated engine section gains
const VOICE = { voice: { locale: null } }; // E9: what every object migrated from before 9 gains
const SUPERVISOR = { supervisor: { idleExitMinutes: 15, keepRunningDefault: true } }; // E10: what every object migrated from before 10 gains (perf-under-load M14: the default, 15)
const BROWSER = { browser: { profile: null, searchUrl: 'https://www.google.com/search?q=%s', linkTarget: 'in-app', bookmarksBar: 'shown' } }; // E4a: what every migrated object gains (cua #90: with the bar shown)

describe('settings migrate v1 and v2 to v3', () => {
  it('holds the defaults the document states, and they validate', () => {
    expect(SETTINGS_DEFAULTS_V21).toEqual({
      version: 21, // C12: 4; W2: 5; W3: 6; W7: 7; W13: 8; E9: 9; E10: 10; E4a: 11; cua #90: 12; P2-C: 13; P3-D: 14; P4-B1: 15; P4-R8: 16; P4-A2: 17; UX1: 18; the style removed: 19; P5 O2: 20; P5 O3-A: 21
      theme: 'light',
      sessions: { archiveInactiveDays: null },
      keymap: {},
      notifications: { enabled: true, sound: false, kinds: { turnFinished: true, approvals: true, questions: true, planReviews: true, errors: true, heldPeerMessages: false, asyncInput: true, essential: true /* P2-C */ } },
      engine: { binaryPath: null, subagentModel: null, memoryBudgetMiB: null, statefulMcpServers: [] /* C12 */, memoryBudget: { enabled: true } /* W7 */, mcpServers: [] /* P4-R8 */, launchProfile: { plugins: { off: [] }, hooks: 'user' } /* P4-A2: the user scope; version 19: no output style */ }, // W13: no pin
      gateway: { defaultRoute: 'gateway', relayUnreachable: 'ask', offerDirect: true },
      usage: { nearLimitPercent: 90 },
      appearance: { monoFont: null, transcriptWidth: 768 /* W2 */ },
      permissions: { autoFallback: 'acceptEdits' }, // W3
      voice: { locale: null }, // E9: the system locale
      supervisor: { idleExitMinutes: 15, keepRunningDefault: true, shape: 'daemon' }, // E10: exits 10 minutes after its last session (perf-under-load M14: 15); keep is the quit's default; P5 O2 M7: under the machine daemon
      browser: { profile: null, searchUrl: 'https://www.google.com/search?q=%s', linkTarget: 'in-app', bookmarksBar: 'shown' }, // E4a: the default partition, Google, links in the app; cua #90: the bar shown
      mods: { toHuman: { enabled: true } }, // P2-C: the to-human lane on
      artifacts: { defaultDesignSystem: null, spaceDesignSystems: {}, commentsView: 'expand' /* P4-B1 */ }, // P3-D: the house system, no Space defaults
    });
    expect(SettingsSchema.parse(SETTINGS_DEFAULTS_V21)).toEqual(SETTINGS_DEFAULTS_V21);
  });

  it('migrates the v1 fixture to the defaults with its theme', () => {
    expect(migrateSettings(fixture('v1.json'))).toEqual({ ...SETTINGS_DEFAULTS_V21, theme: 'dark' });
  });

  it('migrates the v2 fixture keeping its theme, its keymap override and its notification policy', () => {
    const migrated = migrateSettings(fixture('v2.json'));
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
    expect(migrated).toEqual({
      ...SETTINGS_DEFAULTS_V21,
      theme: 'system',
      keymap: { 'attention.next': 'Cmd+Alt+J' },
      notifications: { enabled: false, sound: true, kinds: SETTINGS_DEFAULTS_V21.notifications.kinds },
    });
  });

  // W10: ⌥Enter's hold (`composer.steer`) is gone; a file that overrode it keeps everything else
  it('drops an override of a retired action instead of refusing the file, at the current version and an earlier one', () => {
    const current = { ...SETTINGS_DEFAULTS_V21, theme: 'dark', keymap: { 'composer.steer': 'Cmd+Enter', 'attention.next': 'Cmd+Alt+J' } };
    expect(migrateSettings(current)).toEqual({ ...SETTINGS_DEFAULTS_V21, theme: 'dark', keymap: { 'attention.next': 'Cmd+Alt+J' } });
    const v2 = { version: 2, theme: 'system', keymap: { 'composer.steer': null }, notifications: { enabled: true, sound: false } };
    expect(migrateSettings(v2).keymap).toEqual({});
    expect(() => migrateSettings({ ...SETTINGS_DEFAULTS_V21, keymap: { 'composer.nothing': 'Cmd+J' } })).toThrow(); // an unknown id still refuses
  });

  // C12 start: version 4 (the memory budget); a v3 object gains the budget's defaults. W2: the identity moves to v5, and
  // a v3 or v4 object gains the transcript's default width. W3: the identity moves to v6. W7: to v7, and every earlier
  // object gains the budget's switch, on. W13: the identity moves to v8, and every earlier object loses its pin. E9: the
  // identity moves to v9, and every earlier object gains the voice section. E10: the identity moves to v10, and every
  // earlier object gains the supervisor section. E4a: the identity moves to v11, and every earlier object gains the
  // browser section. cua #90: the identity moves to v12, and every earlier object gains the bookmarks bar's switch.
  // P2-C: the identity moves to v13, and every earlier object gains the mods section and two kinds. P3-D: the identity
  // moves to v14, and every earlier object gains the design-system defaults. P4-B1: the identity moves to v15, and every
  // earlier object gains the comments view. P4-R8: the identity moves to v16, and every earlier object gains the app's
  // MCP servers, empty. P4-A2: the identity moves to v18, and every earlier object gains the launch profile at the user
  // scope. The style's removal: the identity moves to v19, and every earlier profile loses its output style. P5 O2: the
  // identity moves to v20, and every earlier object gains the daemon shape. P5 O3-A: the identity moves to the merged 21,
  // which a v20 file reaches with every value kept.
  it('takes a v20 file to the merged 21 with every value kept, and is the identity over a merged 21 object', () => {
    const v20: Settings = {
      ...SETTINGS_DEFAULTS_V21,
      theme: 'dark',
      gateway: { defaultRoute: 'direct', relayUnreachable: 'wait', offerDirect: false },
      appearance: { monoFont: 'JetBrainsMono Nerd Font', transcriptWidth: 1280 },
      engine: { ...SETTINGS_DEFAULTS_V21.engine, memoryBudgetMiB: 6144, statefulMcpServers: ['plugin:ptc:ptc'], memoryBudget: { enabled: false }, mcpServers: [{ name: 'notion', type: 'http', url: 'https://mcp.notion.com/mcp' }] /* P4-R8 */, launchProfile: { plugins: { off: ['ptc@ptc-tool'] }, hooks: 'none' } /* P4-A2 */ },
      permissions: { autoFallback: 'default' },
      voice: { locale: 'en-US' },
      supervisor: { idleExitMinutes: null, keepRunningDefault: false, shape: 'embedded' }, // E10; P5 O2 M7
      browser: { profile: 'Profile 1', searchUrl: 'https://duckduckgo.com/?q=%s', linkTarget: 'external', bookmarksBar: 'hidden' }, // E4a; cua #90
      notifications: { ...SETTINGS_DEFAULTS_V21.notifications, kinds: { ...SETTINGS_DEFAULTS_V21.notifications.kinds, asyncInput: false, essential: false } }, // P2-C
      mods: { toHuman: { enabled: false } }, // P2-C
      artifacts: { defaultDesignSystem: DS_A, spaceDesignSystems: { [SPACE]: DS_B }, commentsView: 'minimize' /* P4-B1 */ }, // P3-D
    };
    expect(migrateSettings(structuredClone(v20))).toEqual(v20);
    expect(migrateSettings({ ...structuredClone(v20), version: 20 })).toEqual(v20); // P5 O3-A: the last unified file
  });

  it('migrates a v3 object to v20 keeping every v3 value, with the budget’s defaults, the default width, the default fallback and the budget on', () => {
    const { memoryBudgetMiB: _m, statefulMcpServers: _s, ...engineV3 } = { ...ENGINE_BEFORE_V7, binaryPath: '/opt/claude', subagentModel: 'haiku' };
    void _m;
    void _s;
    const v3 = { ...BEFORE_V6, version: 3, theme: 'dark', keymap: { 'attention.next': 'Cmd+Alt+J' }, usage: { nearLimitPercent: 80 }, engine: engineV3, appearance: { monoFont: 'Hack' } };
    const migrated = migrateSettings(structuredClone(v3));
    expect(migrated).toEqual(toV20({ ...v3, ...VOICE, ...SUPERVISOR, ...BROWSER, engine: { ...unpinned(engineV3), memoryBudgetMiB: null, statefulMcpServers: [], ...ON }, appearance: { monoFont: 'Hack', transcriptWidth: 768 }, permissions: { autoFallback: 'acceptEdits' } }));
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
  });
  // C12 end

  // W2 start
  it('migrates a v4 object to v20 keeping every v4 value, with the default width, the default fallback and the budget on', () => {
    const v4 = { ...BEFORE_V6, version: 4, theme: 'dark', engine: { ...ENGINE_BEFORE_V7, memoryBudgetMiB: 6144 }, appearance: { monoFont: 'Hack' } };
    const migrated = migrateSettings(structuredClone(v4));
    expect(migrated).toEqual(toV20({ ...v4, ...VOICE, ...SUPERVISOR, ...BROWSER, engine: { ...unpinned(v4.engine), ...ON }, appearance: { monoFont: 'Hack', transcriptWidth: 768 }, permissions: { autoFallback: 'acceptEdits' } }));
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
  });
  // W2 end

  // W3 start
  it('migrates a v5 object to v20 keeping every v5 value, with acceptEdits as the auto fallback and the budget on', () => {
    const v5 = { ...BEFORE_V6, version: 5, theme: 'dark', appearance: { monoFont: 'Hack', transcriptWidth: 960 } };
    const migrated = migrateSettings(structuredClone(v5));
    expect(migrated).toEqual(toV20({ ...v5, ...VOICE, ...SUPERVISOR, ...BROWSER, engine: { ...unpinned(v5.engine), ...ON }, permissions: { autoFallback: 'acceptEdits' } }));
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
  });

  it('takes any engine mode but auto as the fallback', () => {
    expect(SettingsPatchSchema.safeParse({ permissions: { autoFallback: 'plan' } }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ permissions: { autoFallback: 'auto' } }).success).toBe(false);
    expect(applySettingsPatch(SETTINGS_DEFAULTS_V21, { permissions: { autoFallback: 'default' } }).permissions).toEqual({ autoFallback: 'default' });
  });
  // W3 end

  // W7 start
  it('migrates a v6 object to v20 keeping every v6 value, its own budget and stateful servers included, with the budget on', () => {
    const v6 = { ...SECTIONS_BEFORE_V6, version: 6, theme: 'dark', engine: { ...ENGINE_BEFORE_V7, memoryBudgetMiB: 6144, statefulMcpServers: ['plugin:ptc:ptc'] }, permissions: { autoFallback: 'plan' } };
    const migrated = migrateSettings(structuredClone(v6));
    expect(migrated).toEqual(toV20({ ...v6, ...VOICE, ...SUPERVISOR, ...BROWSER, engine: { ...unpinned(v6.engine), ...ON } }));
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
  });

  it('takes the switch as one object a patch replaces whole, and nothing but a boolean in it', () => {
    const off = applySettingsPatch(SETTINGS_DEFAULTS_V21, SettingsPatchSchema.parse({ engine: { memoryBudget: { enabled: false } } }));
    expect(off.engine).toEqual({ ...SETTINGS_DEFAULTS_V21.engine, memoryBudget: { enabled: false } });
    expect(SettingsPatchSchema.safeParse({ engine: { memoryBudget: {} } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ engine: { memoryBudget: { enabled: 'off' } } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ engine: { memoryBudget: { enabled: true, limitMiB: 1 } } }).success).toBe(false);
  });
  // W7 end

  // W13 start: v7 → v8 drops the pin (charter D-1 as amended 2026-10-01); a chosen binary stays chosen, any pin is dropped
  it('migrates a v7 object to v20 dropping its pin and keeping every other value, a chosen binary path included', () => {
    for (const pinnedVersion of ['2.1.283', '2.1.290']) {
      const v7 = { ...SECTIONS_V8, version: 7, theme: 'dark', engine: { ...SECTIONS_V8.engine, binaryPath: '/opt/claude', pinnedVersion, memoryBudget: { enabled: false } } };
      const migrated = migrateSettings(structuredClone(v7));
      expect(migrated).toEqual(toV20({ ...v7, ...VOICE, ...SUPERVISOR, ...BROWSER, engine: unpinned(v7.engine) }));
      expect(SettingsSchema.safeParse(migrated).success).toBe(true);
    }
  });
  // W13 end

  it('never shares the defaults object with a migrated result', () => {
    const migrated = migrateSettings(fixture('v1.json'));
    migrated.notifications.kinds.errors = false;
    expect(SETTINGS_DEFAULTS_V21.notifications.kinds.errors).toBe(true);
  });
});

// E9 start: version 9, the recognizer's locale (E9 execution document, Interfaces "Settings version 9")
describe('settings v8 → v9 adds voice and keeps every earlier version', () => {
  it('migrates a v8 object to v20 with the system locale and every other value unchanged', () => {
    const v8 = { ...SECTIONS_V8, version: 8, theme: 'dark', keymap: { 'attention.next': 'Cmd+Alt+J' }, usage: { nearLimitPercent: 80 }, permissions: { autoFallback: 'plan' } };
    const migrated = migrateSettings(structuredClone(v8));
    expect(migrated).toEqual(toV20({ ...v8, voice: { locale: null }, ...SUPERVISOR, ...BROWSER })); // E10: then v9 → v10; E4a: then v10 → v11; cua #90: then v11 → v12; P2-C: then v12 → v13; P3-D: then v13 → v14
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
  });

  it('ends every earlier version at 20 with the voice section (P4-A2: and the user scope)', () => {
    const earlier: unknown[] = [
      fixture('v1.json'),
      fixture('v2.json'),
      { ...BEFORE_V6, version: 3, engine: { ...ENGINE_BEFORE_V7, memoryBudgetMiB: undefined, statefulMcpServers: undefined }, appearance: { monoFont: null } }, // the JSON round trip drops the two
      { ...BEFORE_V6, version: 4, appearance: { monoFont: null } },
      { ...BEFORE_V6, version: 5 },
      { ...SECTIONS_V8, version: 6, engine: ENGINE_BEFORE_V7 },
      { ...SECTIONS_V8, version: 7, engine: { ...SECTIONS_V8.engine, ...PIN } },
      { ...SECTIONS_V8, version: 8 },
    ];
    for (const raw of earlier) {
      const migrated = migrateSettings(JSON.parse(JSON.stringify(raw)));
      expect(migrated.version).toBe(21); // E10: 10; E4a: 11; cua #90: 12; P2-C: 13; P3-D: 14; P4-B1: 15; P4-R8: 16; P4-A2: 17; UX1: 18; the style removed: 19; P5 O2: 20; P5 O3-A: 21
      expect(migrated.voice).toEqual({ locale: null });
      expect(migrated.engine.launchProfile).toEqual(USER_SCOPE); // P4-A2
    }
  });

  it('validates a v9 object as it is and refuses a locale outside its bounds', () => {
    expect(migrateSettings({ ...SETTINGS_DEFAULTS_V21, voice: { locale: 'ko-KR' } }).voice).toEqual({ locale: 'ko-KR' });
    const valid = (voice: unknown) => SettingsSchema.safeParse({ ...SETTINGS_DEFAULTS_V21, voice }).success;
    expect(valid({ locale: null })).toBe(true);
    expect(valid({ locale: 'en' })).toBe(true);
    expect(valid({ locale: 'e' })).toBe(false);
    expect(valid({ locale: 'x'.repeat(33) })).toBe(false);
    expect(valid({})).toBe(false);
    expect(valid({ locale: null, onDevice: true })).toBe(false);
  });

  it('patches the locale alone and leaves every other section as it was', () => {
    const patch = SettingsPatchSchema.parse({ voice: { locale: 'en-US' } });
    expect(applySettingsPatch(SETTINGS_DEFAULTS_V21, patch)).toEqual({ ...SETTINGS_DEFAULTS_V21, voice: { locale: 'en-US' } });
    expect(applySettingsPatch({ ...SETTINGS_DEFAULTS_V21, voice: { locale: 'en-US' } }, { voice: { locale: null } }).voice).toEqual({ locale: null });
    expect(applySettingsPatch(SETTINGS_DEFAULTS_V21, { voice: {} })).toEqual(SETTINGS_DEFAULTS_V21);
    expect(SettingsPatchSchema.safeParse({ voice: { locale: 'e' } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ voice: { language: 'en-US' } }).success).toBe(false);
  });
});
// E9 end

// E10 start: version 10, the background supervisor (E10 execution document, Interfaces "Settings version 10"; ruled by
// A-29 (4))
describe('settings v9 → v10 adds the supervisor section', () => {
  it('migrates a v9 object to v20 with the supervisor’s defaults and every other value unchanged', () => {
    const v9 = { ...SECTIONS_V9, version: 9, theme: 'dark', keymap: { 'attention.next': 'Cmd+Alt+J' }, voice: { locale: 'en-GB' }, permissions: { autoFallback: 'plan' } };
    const migrated = migrateSettings(structuredClone(v9));
    expect(migrated).toEqual(toV20({ ...v9, supervisor: { idleExitMinutes: 15, keepRunningDefault: true }, ...BROWSER })); // perf-under-load M14: the default, 15 // E4a: then v10 → v11; cua #90: then v11 → v12; P2-C: then v12 → v13
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
  });

  it('holds the idle time to whole minutes from 1 to 1440, or null for never, and the quit default to a boolean', () => {
    const valid = (supervisor: object) => SettingsSchema.safeParse({ ...SETTINGS_DEFAULTS_V21, supervisor: { shape: 'daemon', ...supervisor } }).success; // P5 O2 M7: with the shape
    expect(valid({ idleExitMinutes: 1, keepRunningDefault: true })).toBe(true);
    expect(valid({ idleExitMinutes: 1440, keepRunningDefault: false })).toBe(true);
    expect(valid({ idleExitMinutes: null, keepRunningDefault: true })).toBe(true);
    expect(valid({ idleExitMinutes: 0, keepRunningDefault: true })).toBe(false);
    expect(valid({ idleExitMinutes: 1441, keepRunningDefault: true })).toBe(false);
    expect(valid({ idleExitMinutes: 2.5, keepRunningDefault: true })).toBe(false);
    expect(valid({ idleExitMinutes: 10, keepRunningDefault: 'yes' })).toBe(false);
    expect(valid({ idleExitMinutes: 10 })).toBe(false);
    expect(valid({ idleExitMinutes: 10, keepRunningDefault: true, idleExitMs: 600_000 })).toBe(false);
  });

  it('patches each field alone and leaves every other section as it was', () => {
    const never = applySettingsPatch(SETTINGS_DEFAULTS_V21, SettingsPatchSchema.parse({ supervisor: { idleExitMinutes: null } }));
    expect(never).toEqual({ ...SETTINGS_DEFAULTS_V21, supervisor: { idleExitMinutes: null, keepRunningDefault: true, shape: 'daemon' } });
    expect(applySettingsPatch(never, { supervisor: { keepRunningDefault: false } }).supervisor).toEqual({ idleExitMinutes: null, keepRunningDefault: false, shape: 'daemon' });
    expect(applySettingsPatch(SETTINGS_DEFAULTS_V21, { supervisor: {} })).toEqual(SETTINGS_DEFAULTS_V21);
    expect(SettingsPatchSchema.safeParse({ supervisor: { idleExitMinutes: 0 } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ supervisor: { idleExitMs: 60_000 } }).success).toBe(false);
  });
});
// E10 end

// E4a start: version 11, the in-app browser (E4a execution document, Interfaces "X15: settings 11"; Decision Log 10, 11)
describe('settings v10 → v11 adds the browser section', () => {
  it('migrates a v10 object to v20 with the browser’s defaults and every other value unchanged (cua #90: then to v12; P2-C: then to v13)', () => {
    const v10 = { ...SECTIONS_V10, version: 10, theme: 'dark', voice: { locale: 'en-GB' }, supervisor: { idleExitMinutes: null, keepRunningDefault: false } };
    const migrated = migrateSettings(structuredClone(v10));
    expect(migrated).toEqual(toV20({ ...v10, ...BROWSER })); // cua #90: then v11 → v12; P2-C: then v12 → v13
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
  });

  it('chains a v9 object through v10, v11 and v12 to v20', () => {
    const v9 = { ...SECTIONS_V9, version: 9, voice: { locale: 'ko-KR' } };
    expect(migrateSettings(structuredClone(v9))).toEqual(toV20({ ...v9, ...SUPERVISOR, ...BROWSER }));
  });

  it('holds the profile to a name or null, the search URL to an http(s) template with %s, and the link target to its two values', () => {
    const valid = (browser: Record<string, unknown>) => SettingsSchema.safeParse({ ...SETTINGS_DEFAULTS_V21, browser: { ...SETTINGS_DEFAULTS_V21.browser, ...browser } }).success;
    expect(valid({ profile: 'Profile 1' })).toBe(true);
    expect(valid({ profile: '' })).toBe(false);
    expect(valid({ profile: 'x'.repeat(201) })).toBe(false);
    expect(valid({ searchUrl: 'https://duckduckgo.com/?q=%s' })).toBe(true);
    expect(valid({ searchUrl: 'http://localhost:8080/search?q=%s' })).toBe(true);
    expect(valid({ searchUrl: 'https://duckduckgo.com/' })).toBe(false); // no %s
    expect(valid({ searchUrl: 'file:///search?q=%s' })).toBe(false);
    expect(valid({ searchUrl: 'javascript:alert(%s)' })).toBe(false);
    expect(valid({ searchUrl: ' https://duckduckgo.com/?q=%s' })).toBe(false); // refused, never trimmed (C1: validators never transform)
    expect(valid({ searchUrl: '%s' })).toBe(false);
    const longest = `https://search.test/?q=%s&pad=${'x'.repeat(2048 - 'https://search.test/?q=%s&pad='.length)}`;
    expect(valid({ searchUrl: longest })).toBe(true); // at the bound
    expect(valid({ searchUrl: `${longest}x` })).toBe(false); // one past it
    expect(valid({ linkTarget: 'external' })).toBe(true);
    expect(valid({ linkTarget: 'tab' })).toBe(false);
    expect(valid({ passwords: false })).toBe(false); // strict
    expect(SettingsSchema.safeParse({ ...SETTINGS_DEFAULTS_V21, browser: { profile: null, linkTarget: 'in-app' } }).success).toBe(false);
  });

  it('patches each field alone and leaves every other section as it was', () => {
    const external = applySettingsPatch(SETTINGS_DEFAULTS_V21, SettingsPatchSchema.parse({ browser: { linkTarget: 'external' } }));
    expect(external).toEqual({ ...SETTINGS_DEFAULTS_V21, browser: { ...SETTINGS_DEFAULTS_V21.browser, linkTarget: 'external' } });
    expect(applySettingsPatch(external, { browser: { profile: 'Profile 1' } }).browser).toEqual({ profile: 'Profile 1', searchUrl: 'https://www.google.com/search?q=%s', linkTarget: 'external', bookmarksBar: 'shown' });
    expect(applySettingsPatch({ ...SETTINGS_DEFAULTS_V21, browser: { ...SETTINGS_DEFAULTS_V21.browser, profile: 'Profile 1' } }, { browser: { profile: null } }).browser.profile).toBeNull();
    expect(applySettingsPatch(SETTINGS_DEFAULTS_V21, { browser: {} })).toEqual(SETTINGS_DEFAULTS_V21);
    expect(SettingsPatchSchema.safeParse({ browser: { searchUrl: 'https://duckduckgo.com/' } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ browser: { homepage: 'https://example.com/' } }).success).toBe(false);
  });
});
// E4a end

// cua #90 start: version 12, the bookmarks bar's switch (cua board #90's spec, Interfaces "Settings version 12")
describe('settings v11 → v12 adds the bookmarks bar switch', () => {
  it('migrates a v11 object to v20 with the bar shown and every other value unchanged (P2-C: then to v13)', () => {
    const v11 = { ...SECTIONS_V10, version: 11, theme: 'dark', browser: { profile: 'Profile 1', searchUrl: 'https://duckduckgo.com/?q=%s', linkTarget: 'external' } };
    const migrated = migrateSettings(structuredClone(v11));
    expect(migrated).toEqual(toV20({ ...v11, browser: { ...v11.browser, bookmarksBar: 'shown' } })); // P2-C: then v12 → v13
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
  });

  it('refuses a v11 file with the switch, and a v12 file without it', () => {
    expect(() => migrateSettings({ ...SECTIONS_V12, version: 11 })).toThrow(); // v11 never had it
    expect(() => migrateSettings({ ...SECTIONS_V11, version: 12 })).toThrow(); // every v12 file writes it
  });

  it('holds the switch to its two values and patches it alone', () => {
    const valid = (bookmarksBar: unknown) => SettingsSchema.safeParse({ ...SETTINGS_DEFAULTS_V21, browser: { ...SETTINGS_DEFAULTS_V21.browser, bookmarksBar } }).success;
    expect(valid('hidden')).toBe(true);
    expect(valid(false)).toBe(false);
    const hidden = applySettingsPatch(SETTINGS_DEFAULTS_V21, SettingsPatchSchema.parse({ browser: { bookmarksBar: 'hidden' } }));
    expect(hidden).toEqual({ ...SETTINGS_DEFAULTS_V21, browser: { ...SETTINGS_DEFAULTS_V21.browser, bookmarksBar: 'hidden' } });
  });
});
// cua #90 end

// P2-C start (2026-10-09): version 13, the built-in mods and the owner channel's two notification groups (the P2-C
// document, §9; X15's slot)
describe('settings v12 → v13 adds the mods section and two notification groups', () => {
  it('migrates a v12 object to v20 with the to-human lane on, both groups on, and every other value unchanged', () => {
    const v12 = {
      ...SECTIONS_V12, version: 12, theme: 'dark', voice: { locale: 'en-GB' },
      notifications: { enabled: false, sound: true, kinds: { ...KINDS_V12, questions: false, heldPeerMessages: true } },
      browser: { profile: 'Profile 1', searchUrl: 'https://duckduckgo.com/?q=%s', linkTarget: 'external', bookmarksBar: 'hidden' },
    };
    const migrated = migrateSettings(structuredClone(v12));
    expect(migrated).toEqual({
      ...v12, version: 21, sessions: { archiveInactiveDays: null }, supervisor: { ...v12.supervisor, shape: 'daemon' }, // P5 O2 M7 // P3-D: then v13 → v14; P4-B1: then v14 → v15; P4-R8: then v15 → v16; P4-A2: then v16 → v17
      engine: { ...v12.engine, mcpServers: [], launchProfile: USER_SCOPE },
      notifications: { enabled: false, sound: true, kinds: { ...KINDS_V12, turnFinished: true, questions: false, heldPeerMessages: true, asyncInput: true, essential: true } },
      mods: { toHuman: { enabled: true } },
      ...ARTIFACTS,
    });
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
    // the round trip: the migrated file, written and read back, is the identity
    expect(migrateSettings(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
  });

  it('chains a v11 object through v12 and v13 to v20', () => {
    const v11 = { ...SECTIONS_V11, version: 11 };
    expect(migrateSettings(structuredClone(v11))).toEqual(toV20({ ...v11, browser: { ...v11.browser, bookmarksBar: 'shown' } }));
  });

  it('patches the to-human switch alone, and each owner-channel group alone, leaving every sibling as it was', () => {
    const off = applySettingsPatch(SETTINGS_DEFAULTS_V21, SettingsPatchSchema.parse({ mods: { toHuman: { enabled: false } } }));
    expect(off).toEqual({ ...SETTINGS_DEFAULTS_V21, mods: { toHuman: { enabled: false } } });
    expect(applySettingsPatch(off, { mods: {} })).toEqual(off);
    expect(applySettingsPatch(off, { mods: { toHuman: {} } })).toEqual(off);
    const quiet = applySettingsPatch(SETTINGS_DEFAULTS_V21, SettingsPatchSchema.parse({ notifications: { kinds: { essential: false } } }));
    expect(quiet.notifications.kinds).toEqual({ ...SETTINGS_DEFAULTS_V21.notifications.kinds, essential: false });
    expect(SettingsPatchSchema.safeParse({ mods: { toHuman: { enabled: 'yes' } } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ mods: { other: { enabled: true } } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ mods: { toHuman: { perSession: 'off' } } }).success).toBe(false); // the override lives in the index
  });
});
// P2-C end

// P3-D start (2026-10-13): version 14, the design-system defaults (docs/doperpowers/plans/2026-10-12-p3-d-design-systems.md
// D9; the P3 interface ledger's §6 slot)
describe('settings v13 → v14 adds the design-system defaults', () => {
  it('migrates a v13 object to v20 with the house system and no Space defaults, every other value unchanged', () => {
    const v13 = { ...SECTIONS_V13, version: 13, theme: 'dark', mods: { toHuman: { enabled: false } }, voice: { locale: 'en-GB' } };
    const migrated = migrateSettings(structuredClone(v13));
    expect(migrated).toEqual({ ...withDaemonShape(v13), ...ux1Policies(v13), engine: { ...v13.engine, mcpServers: [], launchProfile: USER_SCOPE }, ...ARTIFACTS }); // P4-B1: then v14 → v15; P4-R8: then v15 → v16; P4-A2: then v16 → v17
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
    expect(migrateSettings(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
  });

  it('holds the defaults to ids: an artifact id or null for the owner, Space id to artifact id for the Spaces', () => {
    const valid = (artifacts: object) => SettingsSchema.safeParse({ ...SETTINGS_DEFAULTS_V21, artifacts: { commentsView: 'expand', ...artifacts } }).success; // P4-B1: the view beside them
    expect(valid({ defaultDesignSystem: DS_A, spaceDesignSystems: { [SPACE]: DS_B } })).toBe(true);
    expect(valid({ defaultDesignSystem: null, spaceDesignSystems: {} })).toBe(true);
    expect(valid({ defaultDesignSystem: 'maws', spaceDesignSystems: {} })).toBe(false);
    expect(valid({ defaultDesignSystem: null, spaceDesignSystems: { [SPACE]: 'maws' } })).toBe(false);
    expect(valid({ defaultDesignSystem: null })).toBe(false);
    expect(valid({ defaultDesignSystem: null, spaceDesignSystems: {}, house: DS_A })).toBe(false);
  });

  it('patches the owner’s default alone, and replaces the Spaces’ record whole', () => {
    const state: Settings = { ...SETTINGS_DEFAULTS_V21, artifacts: { defaultDesignSystem: DS_A, spaceDesignSystems: { [SPACE]: DS_B }, commentsView: 'expand' /* P4-B1 */ } };
    const owner = applySettingsPatch(state, SettingsPatchSchema.parse({ artifacts: { defaultDesignSystem: null } }));
    expect(owner).toEqual({ ...state, artifacts: { defaultDesignSystem: null, spaceDesignSystems: { [SPACE]: DS_B }, commentsView: 'expand' } });
    const spaces = applySettingsPatch(state, SettingsPatchSchema.parse({ artifacts: { spaceDesignSystems: {} } }));
    expect(spaces.artifacts).toEqual({ defaultDesignSystem: DS_A, spaceDesignSystems: {}, commentsView: 'expand' }); // P4-B1
    expect(applySettingsPatch(state, { artifacts: {} })).toEqual(state);
    expect(SettingsPatchSchema.safeParse({ artifacts: { defaultDesignSystem: 'maws' } }).success).toBe(false);
  });
});

// P4-B1 start (2026-10-20): version 15, the comments view (the P4 spec §4.3; the P4 interface ledger's §6 slot)
describe('settings v14 → v15 adds the comments view', () => {
  it('migrates a v14 object to v20 with the cards in the margin, every other value unchanged', () => {
    const v14 = { ...SECTIONS_V14, version: 14, theme: 'dark', artifacts: { defaultDesignSystem: DS_A, spaceDesignSystems: { [SPACE]: DS_B } } };
    const migrated = migrateSettings(structuredClone(v14));
    expect(migrated).toEqual({ ...withDaemonShape(v14), ...ux1Policies(v14), engine: { ...v14.engine, mcpServers: [], launchProfile: USER_SCOPE }, artifacts: { ...v14.artifacts, commentsView: 'expand' } }); // P4-A2: then v16 → v17
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
    expect(migrateSettings(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
  });

  it('holds the view to its three states and patches it alone', () => {
    for (const commentsView of ['expand', 'minimize', 'hide'] as const) expect(SettingsSchema.safeParse({ ...SETTINGS_DEFAULTS_V21, artifacts: { ...SETTINGS_DEFAULTS_V21.artifacts, commentsView } }).success).toBe(true);
    expect(SettingsSchema.safeParse({ ...SETTINGS_DEFAULTS_V21, artifacts: { ...SETTINGS_DEFAULTS_V21.artifacts, commentsView: 'collapse' } }).success).toBe(false);
    const state = { ...SETTINGS_DEFAULTS_V21, artifacts: { defaultDesignSystem: DS_A, spaceDesignSystems: { [SPACE]: DS_B }, commentsView: 'expand' as const } };
    expect(applySettingsPatch(state, { artifacts: { commentsView: 'hide' } }).artifacts).toEqual({ defaultDesignSystem: DS_A, spaceDesignSystems: { [SPACE]: DS_B }, commentsView: 'hide' });
  });
});
// P4-B1 end
// P3-D end

// P4-R8 start (2026-10-21): version 16, the MCP servers MAWS passes to its launches
describe('settings v15 → v16 adds the app MCP servers', () => {
  it('migrates a v15 object to v20 with no app servers, the user scope and every other value unchanged', () => {
    const v15 = {
      ...SECTIONS_V15, version: 15, theme: 'dark', keymap: { 'attention.next': 'Cmd+Alt+J' },
      notifications: { enabled: false, sound: true, kinds: { ...SECTIONS_V15.notifications.kinds, asyncInput: false, essential: false } },
      engine: { binaryPath: '/opt/claude', subagentModel: 'haiku', memoryBudgetMiB: 6144, statefulMcpServers: ['plugin:ptc:ptc'], memoryBudget: { enabled: false } },
      gateway: { defaultRoute: 'direct', relayUnreachable: 'wait', offerDirect: false }, usage: { nearLimitPercent: 80 },
      appearance: { monoFont: 'Hack', transcriptWidth: 1280 }, permissions: { autoFallback: 'plan' }, voice: { locale: 'en-GB' },
      supervisor: { idleExitMinutes: null, keepRunningDefault: false },
      browser: { profile: 'Profile 1', searchUrl: 'https://duckduckgo.com/?q=%s', linkTarget: 'external', bookmarksBar: 'hidden' },
      mods: { toHuman: { enabled: false } },
      artifacts: { defaultDesignSystem: DS_A, spaceDesignSystems: { [SPACE]: DS_B }, commentsView: 'hide' },
    };
    const before = structuredClone(v15);
    const migrated = migrateSettings(v15);
    expect(migrated).toEqual({ ...withDaemonShape(v15), ...ux1Policies(v15), engine: { ...v15.engine, mcpServers: [], launchProfile: USER_SCOPE } }); // P4-A2: then v16 → v17
    expect(v15).toEqual(before);
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
    expect(migrateSettings(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
  });

  it('replaces the app server list whole, keeps its engine siblings and can clear it', () => {
    const mcpServers = [{ name: 'notion', type: 'http' as const, url: 'https://mcp.notion.com/mcp' }];
    const state = { ...SETTINGS_DEFAULTS_V21, engine: { ...SETTINGS_DEFAULTS_V21.engine, binaryPath: '/opt/claude', statefulMcpServers: ['plugin:ptc:ptc'] } };
    const next = applySettingsPatch(state, SettingsPatchSchema.parse({ engine: { mcpServers } }));
    expect(next).toEqual({ ...state, engine: { ...state.engine, mcpServers } });
    expect(applySettingsPatch(next, { engine: { mcpServers: [] } })).toEqual(state);
    expect(applySettingsPatch(next, { engine: { subagentModel: 'haiku' } }).engine).toEqual({ ...next.engine, subagentModel: 'haiku' });
    expect(state.engine.mcpServers).toEqual([]);
    expect(SettingsPatchSchema.safeParse({ engine: { mcpServers: [{ ...mcpServers[0], name: 'maws' }] } }).success).toBe(false);
  });
});
// P4-R8 end

// P4-A2 start (2026-10-21): version 17, the launch profile every session MAWS launches runs under (the owner's ruling of
// 2026-10-21: one profile, set in Settings › Engine)
describe('settings v16 → v17 adds the launch profile', () => {
  it('migrates a v16 object to v20 with the user scope and every other value unchanged', () => {
    const v16 = {
      ...SECTIONS_V16, version: 16, theme: 'dark', keymap: { 'attention.next': 'Cmd+Alt+J' },
      notifications: { enabled: false, sound: true, kinds: { ...SECTIONS_V16.notifications.kinds, asyncInput: false, essential: false } },
      engine: { binaryPath: '/opt/claude', subagentModel: 'haiku', memoryBudgetMiB: 6144, statefulMcpServers: ['plugin:ptc:ptc'], memoryBudget: { enabled: false }, mcpServers: [{ name: 'notion', type: 'http', url: 'https://mcp.notion.com/mcp' }] },
      gateway: { defaultRoute: 'direct', relayUnreachable: 'wait', offerDirect: false }, usage: { nearLimitPercent: 80 },
      appearance: { monoFont: 'Hack', transcriptWidth: 1280 }, permissions: { autoFallback: 'plan' }, voice: { locale: 'en-GB' },
      supervisor: { idleExitMinutes: null, keepRunningDefault: false },
      browser: { profile: 'Profile 1', searchUrl: 'https://duckduckgo.com/?q=%s', linkTarget: 'external', bookmarksBar: 'hidden' },
      mods: { toHuman: { enabled: false } },
      artifacts: { defaultDesignSystem: DS_A, spaceDesignSystems: { [SPACE]: DS_B }, commentsView: 'hide' },
    };
    const before = structuredClone(v16);
    const migrated = migrateSettings(v16);
    expect(migrated).toEqual({ ...withDaemonShape(v16), ...ux1Policies(v16), engine: { ...v16.engine, launchProfile: USER_SCOPE } });
    expect(v16).toEqual(before);
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
    expect(migrateSettings(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
  });

  it('never shares the user scope between migrated results, or with the defaults', () => {
    const first = migrateSettings({ ...SECTIONS_V16, version: 16 });
    first.engine.launchProfile.plugins.off.push('ptc@ptc-tool');
    expect(migrateSettings({ ...SECTIONS_V16, version: 16 }).engine.launchProfile).toEqual(USER_SCOPE);
    expect(migrateSettings(fixture('v1.json')).engine.launchProfile).toEqual(USER_SCOPE);
    expect(SETTINGS_DEFAULTS_V21.engine.launchProfile).toEqual(USER_SCOPE);
  });

  it('replaces the profile whole, keeps its engine siblings, and goes back to the user scope', () => {
    const profile = { plugins: { off: ['ptc@ptc-tool', 'cc-plugin-diff@builtin'] }, hooks: 'none' as const };
    const mcpServers = [{ name: 'notion', type: 'http' as const, url: 'https://mcp.notion.com/mcp' }];
    const state = { ...SETTINGS_DEFAULTS_V21, engine: { ...SETTINGS_DEFAULTS_V21.engine, binaryPath: '/opt/claude', mcpServers } };
    const next = applySettingsPatch(state, SettingsPatchSchema.parse({ engine: { launchProfile: profile } }));
    expect(next).toEqual({ ...state, engine: { ...state.engine, launchProfile: profile } });
    expect(applySettingsPatch(next, SettingsPatchSchema.parse({ engine: { launchProfile: USER_SCOPE } }))).toEqual(state);
    expect(applySettingsPatch(next, { engine: { mcpServers: [] } }).engine).toEqual({ ...next.engine, mcpServers: [] });
    expect(state.engine.launchProfile).toEqual(USER_SCOPE);
    expect(SettingsPatchSchema.safeParse({ engine: { launchProfile: { ...profile, plugins: { off: ['__proto__'] } } } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ engine: { launchProfile: { ...profile, outputStyle: 'user' } } }).success).toBe(false); // version 19: no style
  });
});
// P4-A2 end

// Version 19 (the owner's ruling of 2026-10-28): the launch profile's output style removed. MAWS's (`maws`, the engine's
// default style) left a session no to-human lane once P4-R7z withdrew MAWS's own contract, so every launch keeps the
// user's style and a stored profile drops the field.
describe('settings v18 → v19 drops the launch profile’s output style', () => {
  const v18 = (launchProfile: object) => ({ ...SECTIONS_V18, version: 18, theme: 'dark', keymap: { 'attention.next': 'Cmd+Alt+J' }, engine: { ...SECTIONS_V18.engine, binaryPath: '/opt/claude', mcpServers: [{ name: 'notion', type: 'http', url: 'https://mcp.notion.com/mcp' }], launchProfile } });

  it.each([
    ['MAWS’s, which becomes the user’s', 'maws'],
    ['the user’s, which stays', 'user'],
  ] as const)('migrates a stored profile whose style is %s, keeping its plugins, its hooks and every other value', (_, outputStyle) => {
    const stored = v18({ plugins: { off: ['cua@cua', 'ptc@ptc-tool'] }, outputStyle, hooks: 'none' });
    const before = structuredClone(stored);
    const migrated = migrateSettings(stored);
    expect(migrated).toEqual(withDaemonShape({ ...stored, engine: { ...stored.engine, launchProfile: { plugins: { off: ['cua@cua', 'ptc@ptc-tool'] }, hooks: 'none' } } })); // P5 O2 M7: and then v19 → v20
    expect(stored).toEqual(before);
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
    expect(migrateSettings(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated); // written and read back: the identity
  });

  it('gives a file that never had a profile the user scope, with no style', () => {
    for (const raw of [{ ...SECTIONS_V16, version: 16 }, fixture('v1.json')]) expect(migrateSettings(structuredClone(raw)).engine.launchProfile).toEqual(USER_SCOPE);
  });

  it('chains a v17 file’s style through v18 to v20 (P5 O2: and on to v20)', () => {
    const v17 = { ...SECTIONS_V17, version: 17, engine: { ...SECTIONS_V17.engine, launchProfile: { plugins: { off: [] }, outputStyle: 'maws', hooks: 'user' } } };
    expect(migrateSettings(structuredClone(v17)).engine.launchProfile).toEqual(USER_SCOPE);
  });
});

describe('settings v3 validates and refuses unknown versions', () => {
  it.each([
    ['a v22 object', { ...SETTINGS_DEFAULTS_V21, version: 22 }], // W2: v5 is the current version; W3: v6; W7: v7; W13: v8; E9: v9; E10: v10; E4a: v11; cua #90: v12; P2-C: v13; P3-D: v14; P4-B1: v15; P4-R8: v16; P4-A2: v17; UX1: v18; the style removed: v19; P5 O2: v20; P5 O3-A: v21
    ['a v20 file without its shape', { ...DEFAULTS_V19, version: 20 }], // P5 O2 M7: every v20 file writes it
    ['a v19 file with a shape', { ...SETTINGS_DEFAULTS_V21, version: 19 }], // P5 O2 M7: v19 never had it
    ['a v19 file with a launch profile style', { ...SECTIONS_V18, version: 19 }], // v19 never has it
    ['a v18 file without its launch profile style', { ...DEFAULTS_V19, version: 18 }], // every v18 file wrote it
    ['a v18 file with a shape', { ...SECTIONS_V18, version: 18, supervisor: SETTINGS_DEFAULTS_V21.supervisor }], // P5 O2 M7: v18 never had it
    ['a v18 file with a style it never wrote', { ...SECTIONS_V18, version: 18, engine: { ...SECTIONS_V18.engine, launchProfile: { ...USER_SCOPE_V18, outputStyle: 'default' } } }],
    ['a v17 file without its launch profile style', { ...SECTIONS_V17, version: 17, engine: { ...SECTIONS_V17.engine, launchProfile: USER_SCOPE } }], // every v17 file wrote it
    ['a v17 file without its launch profile', { ...SECTIONS_V16, version: 17 }], // P4-A2: every v17 file writes it
    ['a v16 file with a launch profile', { ...DEFAULTS_V19, version: 16 }], // P4-A2: v16 never had it
    ['a v16 file without its app MCP servers', { ...SECTIONS_V15, version: 16 }], // P4-R8: every v16 file writes them
    ['a v15 file with app MCP servers', { ...SECTIONS_V16, version: 15 }], // P4-R8: v15 never had them (P4-A2: no profile either)
    ['a v14 file without its design-system defaults', { ...SECTIONS_V13, version: 14 }], // P3-D: every v14 file writes them
    ['a v15 file without its comments view', { ...SECTIONS_V14, version: 15 }], // P4-B1: every v15 file writes it
    ['a v13 file with the design-system defaults', { ...SECTIONS_V14, version: 13 }], // P3-D: v13 never had them
    ['a v13 file without its mods section', { ...SECTIONS_V12, version: 13 }], // P2-C: every v13 file writes one
    ['a v13 file without the two owner-channel kinds', { ...SECTIONS_V13, version: 13, notifications: SECTIONS_V12.notifications }], // P2-C
    ['a v12 file with a mods section', { ...SECTIONS_V13, version: 12, notifications: SECTIONS_V12.notifications }], // P2-C: v12 never had it
    ['a v12 file with the two owner-channel kinds', { ...SECTIONS_V12, version: 12, notifications: SETTINGS_DEFAULTS_V21.notifications }], // P2-C
    ['a v11 file without its browser section', { ...SECTIONS_V10, version: 11 }], // E4a: every v11 file writes one
    ['a v10 file with a browser section', { ...SECTIONS_V11, version: 10 }], // E4a: v10 never had it
    ['a v10 file without its supervisor section', { ...SECTIONS_V9, version: 10 }], // E10: every v10 file writes one
    ['a v9 file with a supervisor section', { ...SECTIONS_V10, version: 9 }], // E10: v9 never had it
    ['a v9 file without its voice section', { ...SECTIONS_V8, version: 9 }], // E9: every v9 file writes one
    ['a v8 file with a voice section', { ...SECTIONS_V9, version: 8 }], // E9: v8 never had it
    ['a v7 file without its pin', { ...SECTIONS_V8, version: 7 }], // W13: every v7 file wrote one
    ['a v8 file with a pin', { ...SECTIONS_V8, version: 8, engine: { ...SECTIONS_V8.engine, ...PIN } }], // W13: v8 never has it
    ['a v6 file with a v7 field', { ...SECTIONS_V8, version: 6, engine: { ...SECTIONS_V8.engine, ...PIN } }], // W7: v6 never had the budget's switch
    ['a v3 file with a v4 field', { ...SECTIONS_V8, version: 3, engine: ENGINE_BEFORE_V7, appearance: { monoFont: null } }], // C12: v3 never had the budget's fields
    ['a v4 file with a v5 field', { ...SECTIONS_V8, version: 4, engine: ENGINE_BEFORE_V7 }], // W2: v4 never had the transcript's width
    ['a v0 object', { version: 0, theme: 'light' }],
    ['no version', { theme: 'light' }],
    ['not an object', 'settings'],
    ['an invalid v1 file', { version: 1, theme: 'sepia' }],
    ['a v2 file with a key v2 never had', { version: 2, theme: 'light', keymap: {}, notifications: { enabled: true, sound: false }, engine: {} }],
    ['a v3 file missing a section', { ...SETTINGS_DEFAULTS_V21, appearance: undefined }],
  ])('refuses %s', (_, raw) => {
    expect(() => migrateSettings(raw)).toThrow();
  });

  // C12 start: the budget's fields
  it('holds each v4 field to its range', () => {
    const bad = (engine: Record<string, unknown>) => SettingsSchema.safeParse({ ...SETTINGS_DEFAULTS_V21, engine: { ...SETTINGS_DEFAULTS_V21.engine, ...engine } }).success;
    expect(bad({ memoryBudgetMiB: 511 })).toBe(false);
    expect(bad({ memoryBudgetMiB: 512 })).toBe(true);
    expect(bad({ memoryBudgetMiB: 1024.5 })).toBe(false);
    expect(bad({ statefulMcpServers: [''] })).toBe(false);
    expect(bad({ statefulMcpServers: ['x'.repeat(201)] })).toBe(false);
    expect(bad({ statefulMcpServers: Array.from({ length: 65 }, (_, i) => `s${i}`) })).toBe(false);
    expect(bad({ statefulMcpServers: ['plugin:ptc:ptc'] })).toBe(true);
    expect(SettingsPatchSchema.safeParse({ engine: { memoryBudgetMiB: null } }).success).toBe(true);
  });
  // C12 end

  it('holds each v3 field to its range', () => {
    const bad = (patch: Record<string, unknown>) => SettingsSchema.safeParse({ ...SETTINGS_DEFAULTS_V21, ...patch }).success;
    expect(bad({ usage: { nearLimitPercent: 49 } })).toBe(false);
    expect(bad({ usage: { nearLimitPercent: 101 } })).toBe(false);
    expect(bad({ usage: { nearLimitPercent: 90.5 } })).toBe(false);
    expect(bad({ gateway: { ...SETTINGS_DEFAULTS_V21.gateway, relayUnreachable: 'retry' } })).toBe(false);
    expect(bad({ appearance: { monoFont: '' } })).toBe(false);
    expect(bad({ appearance: { monoFont: 'x'.repeat(201) } })).toBe(false);
    expect(bad({ appearance: { monoFont: null, transcriptWidth: 800 } })).toBe(false); // W2: Claude Desktop's three widths only
    expect(bad({ appearance: { monoFont: null } })).toBe(false); // W2: the width is required in v5
    expect(bad({ notifications: { enabled: true, sound: false } })).toBe(false); // kinds is required in v3
  });
});

// P5 O2 M7 start: version 20, the supervisor's shape (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M7 "The shape
// setting"): new profiles and every migrated one run under the machine daemon; the owner switches back in Settings
describe('settings v19 → v20 adds the supervisor shape', () => {
  it('migrates a v19 object to the daemon shape and leaves every other value as it was', () => {
    const v19 = { ...DEFAULTS_V19, theme: 'dark', supervisor: { idleExitMinutes: null, keepRunningDefault: false }, sessions: { archiveInactiveDays: 14 }, engine: { ...DEFAULTS_V19.engine, launchProfile: { plugins: { off: ['ptc@ptc-tool'] }, hooks: 'none' } } };
    const before = structuredClone(v19);
    const migrated = migrateSettings(v19);
    expect(migrated).toEqual({ ...v19, version: 21, supervisor: { idleExitMinutes: null, keepRunningDefault: false, shape: 'daemon' } });
    expect(v19).toEqual(before);
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
    expect(migrateSettings(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
  });

  it('gives a new profile the daemon shape', () => {
    expect(SETTINGS_DEFAULTS_V21.supervisor.shape).toBe('daemon');
    expect(migrateSettings(fixture('v1.json')).supervisor.shape).toBe('daemon');
  });

  // The whole chain: every version from the oldest file on ends at 20 with the daemon shape and a profile with no style
  it.each([
    ['v1', () => fixture('v1.json')],
    ['v2', () => fixture('v2.json')],
    ['v3', () => ({ ...BEFORE_V6, version: 3, engine: { ...ENGINE_BEFORE_V7, memoryBudgetMiB: undefined, statefulMcpServers: undefined }, appearance: { monoFont: null } })],
    ['v9', () => ({ ...SECTIONS_V9, version: 9 })],
    ['v17', () => ({ ...SECTIONS_V17, version: 17, engine: { ...SECTIONS_V17.engine, launchProfile: { ...USER_SCOPE_V18, outputStyle: 'maws' } } })],
    ['v18', () => ({ ...SECTIONS_V18, version: 18 })],
    ['v19', () => ({ ...DEFAULTS_V19 })],
  ] as const)('chains a %s file to v20 under the machine daemon', (_, raw) => {
    const migrated = migrateSettings(JSON.parse(JSON.stringify(raw())));
    expect(migrated.version).toBe(21); // P5 O3-A
    expect(migrated.supervisor.shape).toBe('daemon');
    expect(migrated.engine.launchProfile).toEqual(USER_SCOPE);
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
    expect(migrateSettings(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
  });

  it('holds the shape to embedded or daemon, and patches it alone', () => {
    const valid = (shape: unknown) => SettingsSchema.safeParse({ ...SETTINGS_DEFAULTS_V21, supervisor: { ...SETTINGS_DEFAULTS_V21.supervisor, shape } }).success;
    expect(valid('embedded')).toBe(true);
    expect(valid('daemon')).toBe(true);
    expect(valid('utility')).toBe(false);
    expect(valid(undefined)).toBe(false);
    const embedded = applySettingsPatch(SETTINGS_DEFAULTS_V21, SettingsPatchSchema.parse({ supervisor: { shape: 'embedded' } }));
    expect(embedded).toEqual({ ...SETTINGS_DEFAULTS_V21, supervisor: { ...SETTINGS_DEFAULTS_V21.supervisor, shape: 'embedded' } });
    expect(SettingsPatchSchema.safeParse({ supervisor: { shape: 'detached' } }).success).toBe(false);
  });
});
// P5 O2 M7 end

describe('settings v17 → v18 integrates the sidebar and notification policies', () => {
  it('fills both absent policies without resetting the owner’s settings (the style removed: then v18 → v19; P5 O2: then v19 → v20)', () => {
    const { sessions: _sessions, ...rest } = SECTIONS_V18;
    const { turnFinished: _turnFinished, ...kinds } = rest.notifications.kinds;
    void _sessions;
    void _turnFinished;
    const saved = { ...rest, version: 17, theme: 'dark', notifications: { ...rest.notifications, sound: true, kinds: { ...kinds, errors: false } } };
    expect(migrateSettings(saved)).toEqual({ ...withDaemonShape(saved), sessions: { archiveInactiveDays: null }, engine: { ...saved.engine, launchProfile: USER_SCOPE }, notifications: { ...saved.notifications, kinds: { ...saved.notifications.kinds, turnFinished: true } } }); // P5 O2 M7: and then v19 → v20
  });

  it.each(['sidebar', 'notifications', 'both'])('preserves policies written by the v17 %s batch', (batch) => {
    const saved = structuredClone(SECTIONS_V18) as { version: number; sessions?: { archiveInactiveDays: number | null }; notifications: { kinds: { turnFinished?: boolean } } };
    saved.version = 17;
    saved.sessions!.archiveInactiveDays = 14;
    saved.notifications.kinds.turnFinished = false;
    if (batch === 'sidebar') delete saved.notifications.kinds.turnFinished;
    if (batch === 'notifications') delete saved.sessions;
    const migrated = migrateSettings(saved);
    expect(migrated.version).toBe(21); // P5 O2 M7: and then v19 → v20; P5 O3-A: and v20 → 21
    expect(migrated.sessions.archiveInactiveDays).toBe(batch === 'notifications' ? null : 14);
    expect(migrated.notifications.kinds.turnFinished).toBe(batch === 'sidebar');
  });
});

describe('settings patch merges one kind and keeps its siblings', () => {
  const siblings = { turnFinished: false, approvals: false, questions: false, planReviews: false, errors: true, heldPeerMessages: true, asyncInput: false, essential: true /* P2-C */ };
  const state: Settings = { ...SETTINGS_DEFAULTS_V21, notifications: { enabled: true, sound: false, kinds: siblings } };

  it('validates a patch of one kind and changes that kind alone', () => {
    const patch = SettingsPatchSchema.parse({ notifications: { kinds: { errors: false } } });
    expect(applySettingsPatch(state, patch).notifications).toEqual({ enabled: true, sound: false, kinds: { ...siblings, errors: false } });
  });

  it('leaves kinds untouched when another notification field is patched', () => {
    expect(applySettingsPatch(state, { notifications: { enabled: false } }).notifications).toEqual({ enabled: false, sound: false, kinds: siblings });
  });

  it('patches a section by field and leaves the other sections as they were', () => {
    const next = applySettingsPatch(state, { gateway: { relayUnreachable: 'wait' } });
    expect(next).toEqual({ ...state, gateway: { ...state.gateway, relayUnreachable: 'wait' } });
  });

  it('replaces the keymap whole, so an override is removed by leaving it out', () => {
    const bound = applySettingsPatch(state, { keymap: { 'attention.next': 'Cmd+Alt+J', 'tab.close': null } });
    expect(applySettingsPatch(bound, { keymap: {} }).keymap).toEqual({});
  });

  it('ignores keys present as undefined, at both levels', () => {
    expect(applySettingsPatch(state, { theme: undefined, engine: { binaryPath: undefined }, notifications: { kinds: { errors: undefined } } })).toEqual(state);
  });

  it('returns a new object and never mutates its inputs', () => {
    const before = structuredClone(state);
    const next = applySettingsPatch(state, { notifications: { kinds: { approvals: true } } });
    expect(state).toEqual(before);
    expect(next.notifications.kinds).not.toBe(state.notifications.kinds);
  });

  it('refuses in the patch schema what the merge cannot apply', () => {
    expect(SettingsPatchSchema.safeParse({ version: 3 }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ notifications: { kinds: { toasts: true } } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ engine: { binaryPath: 'claude' } }).success).toBe(false); // absolute only, never resolved through PATH (§4.1)
    expect(SettingsPatchSchema.safeParse({ engine: { binaryPath: '/opt/claude/2.1.283' } }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ usage: {} }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ appearance: { monoFont: null } }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ appearance: { transcriptWidth: 960 } }).success).toBe(true); // W2
    expect(SettingsPatchSchema.safeParse({ appearance: { transcriptWidth: 1000 } }).success).toBe(false);
  });
});

// P5 O3-A start (docs/doperpowers/plans/2026-10-28-p5-o3-spine.md §3, binding): the split by owner
// A section's fields, or the section itself when it is a value (the theme, the keymap): what a file can hold apart.
const leavesOf = (shape: Record<string, z.ZodType>): string[] =>
  Object.entries(shape)
    .filter(([key]) => key !== 'version')
    .flatMap(([section, schema]) => (schema instanceof z.ZodObject ? Object.keys(schema.shape).map((field) => `${section}.${field}`) : [section]));
const MERGED = leavesOf(SettingsSchema.shape);
const sectionOf = (section: keyof Settings) => MERGED.filter((leaf) => leaf === section || leaf.startsWith(`${section}.`));
// §3's table as written
const CLIENT_FIELDS = [
  ...(['theme', 'keymap', 'notifications', 'appearance', 'voice', 'browser'] as const).flatMap(sectionOf),
  'usage.nearLimitPercent', 'supervisor.shape', 'supervisor.keepRunningDefault', 'artifacts.commentsView', 'artifacts.exportAuthorName',
];
const MACHINE_FIELDS = [
  'supervisor.idleExitMinutes', ...(['engine', 'gateway'] as const).flatMap(sectionOf), 'permissions.autoFallback', 'mods.toHuman',
  'artifacts.defaultDesignSystem', 'artifacts.spaceDesignSystems', 'sessions.archiveInactiveDays',
];
// Every field away from its default, so a field the split dropped or moved shows.
const CHOSEN: Settings = {
  ...SETTINGS_DEFAULTS_V21,
  theme: 'dark',
  keymap: { 'attention.next': 'Cmd+Alt+J' },
  notifications: { enabled: false, sound: true, kinds: { ...SETTINGS_DEFAULTS_V21.notifications.kinds, errors: false } },
  engine: { ...SETTINGS_DEFAULTS_V21.engine, memoryBudgetMiB: 6144, mcpServers: [{ name: 'notion', type: 'http', url: 'https://mcp.notion.com/mcp' }] },
  gateway: { defaultRoute: 'direct', relayUnreachable: 'wait', offerDirect: false },
  usage: { nearLimitPercent: 75 },
  appearance: { monoFont: 'JetBrainsMono Nerd Font', transcriptWidth: 1280 },
  permissions: { autoFallback: 'plan' },
  voice: { locale: 'en-GB' },
  supervisor: { idleExitMinutes: null, keepRunningDefault: false, shape: 'embedded' },
  browser: { profile: 'Profile 1', searchUrl: 'https://duckduckgo.com/?q=%s', linkTarget: 'external', bookmarksBar: 'hidden' },
  mods: { toHuman: { enabled: false } },
  artifacts: { defaultDesignSystem: DS_A, spaceDesignSystems: { [SPACE]: DS_B }, commentsView: 'hide', exportAuthorName: 'Kim Min' },
  sessions: { archiveInactiveDays: 14 },
};

describe('the settings split by owner (P5 O3-A)', () => {
  it('gives each field of the merged settings to exactly one file, as §3’s table does', () => {
    const client = leavesOf(ClientSettingsSchema.shape);
    const machine = leavesOf(MachineSettingsSchema.shape);
    expect(client.toSorted()).toEqual(CLIENT_FIELDS.toSorted());
    expect(machine.toSorted()).toEqual(MACHINE_FIELDS.toSorted());
    expect(client.filter((leaf) => machine.includes(leaf))).toEqual([]);
    expect([...client, ...machine].toSorted()).toEqual(MERGED.toSorted());
  });

  it('cuts the merged settings into a client file at 21 and a machine file at 1, which merge back to the same settings', () => {
    const { client, machine } = splitSettings(CHOSEN);
    expect(ClientSettingsSchema.parse(client)).toEqual(client);
    expect(MachineSettingsSchema.parse(machine)).toEqual(machine);
    expect(client.version).toBe(21);
    expect(machine.version).toBe(1);
    expect(machine.engine.mcpServers).toEqual(CHOSEN.engine.mcpServers); // the unified file's nesting kept
    expect(Object.keys(client).filter((key) => key !== 'version').flatMap((section) => Object.keys(machine).includes(section) && !['supervisor', 'artifacts'].includes(section) ? [section] : [])).toEqual([]);
    expect(mergeSettings(JSON.parse(JSON.stringify(client)), JSON.parse(JSON.stringify(machine)))).toEqual(CHOSEN);
    expect(mergeSettings(clientSettingsDefaults(), machineSettingsDefaults())).toEqual(SETTINGS_DEFAULTS_V21);
  });

  it('splits a unified file of the last unified version, and of the oldest, with every value kept', () => {
    const v20 = { ...CHOSEN, version: 20 };
    expect(isUnifiedSettings(v20)).toBe(true);
    expect(mergeSettings(splitSettings(migrateSettings(v20)).client, splitSettings(migrateSettings(v20)).machine)).toEqual(CHOSEN);
    const v1 = splitSettings(migrateSettings(fixture('v1.json')));
    expect(v1.client.theme).toBe((fixture('v1.json') as { theme: string }).theme);
    expect(v1.machine).toEqual(machineSettingsDefaults());
  });

  it('reads each file only at its own versions: a unified file, a merged object or the other file is refused by each', () => {
    const { client, machine } = splitSettings(CHOSEN);
    expect(migrateClientSettings(JSON.parse(JSON.stringify(client)))).toEqual(client);
    expect(migrateMachineSettings(JSON.parse(JSON.stringify(machine)))).toEqual(machine);
    for (const raw of [{ ...CHOSEN, version: 20 }, CHOSEN, machine, { ...client, version: 22 }]) expect(() => migrateClientSettings(raw)).toThrow();
    for (const raw of [{ ...CHOSEN, version: 20 }, CHOSEN, client, { ...machine, version: 2 }]) expect(() => migrateMachineSettings(raw)).toThrow();
    expect(isUnifiedSettings(client)).toBe(false);
    expect(isUnifiedSettings(machine)).toBe(true); // a machine file is never read as settings.json: its version names no client file either
    expect(() => migrateSettings(client)).toThrow(); // a client file has no machine sections
  });

  it('drops an override of a retired action from a client file, as from a unified one (W10)', () => {
    const { client } = splitSettings(CHOSEN);
    expect(migrateClientSettings({ ...client, keymap: { ...client.keymap, 'composer.steer': 'Alt+Enter' } }).keymap).toEqual(client.keymap);
  });

  it('routes a patch field by field: a machine field to the machine half, a client field to the client half, in the sections both own', () => {
    expect(splitSettingsPatch({ theme: 'dark', supervisor: { shape: 'embedded', idleExitMinutes: 5 }, artifacts: { commentsView: 'hide', defaultDesignSystem: DS_A }, engine: { subagentModel: 'haiku' } })).toEqual({
      client: { theme: 'dark', supervisor: { shape: 'embedded' }, artifacts: { commentsView: 'hide' } },
      machine: { engine: { subagentModel: 'haiku' }, supervisor: { idleExitMinutes: 5 }, artifacts: { defaultDesignSystem: DS_A } },
    });
    expect(splitSettingsPatch({ supervisor: { keepRunningDefault: false } })).toEqual({ client: { supervisor: { keepRunningDefault: false } }, machine: null });
    expect(splitSettingsPatch({ sessions: { archiveInactiveDays: 7 }, permissions: { autoFallback: 'plan' } })).toEqual({ client: null, machine: { sessions: { archiveInactiveDays: 7 }, permissions: { autoFallback: 'plan' } } });
    expect(splitSettingsPatch({ supervisor: { idleExitMinutes: null } })).toEqual({ client: null, machine: { supervisor: { idleExitMinutes: null } } }); // null is a value
    expect(splitSettingsPatch({ theme: undefined, artifacts: { exportAuthorName: undefined } })).toEqual({ client: null, machine: null }); // undefined changes nothing
    expect(splitSettingsPatch({})).toEqual({ client: null, machine: null });
  });

  it.each<[string, SettingsPatch]>([
    ['one client field', { theme: 'dark' }],
    ['one machine field', { gateway: { relayUnreachable: 'direct' } }],
    ['both halves of the supervisor', { supervisor: { shape: 'embedded', idleExitMinutes: 30, keepRunningDefault: false } }],
    ['both halves of the artifacts', { artifacts: { spaceDesignSystems: {}, exportAuthorName: null, commentsView: 'minimize' } }],
    ['one notification kind', { notifications: { kinds: { approvals: false } } }],
    ['the mods and the archive', { mods: { toHuman: { enabled: true } }, sessions: { archiveInactiveDays: null } }],
  ])('applies %s to the two halves exactly as the one merge rule applies it to the merged settings', (_, patch) => {
    const { client, machine } = splitSettings(CHOSEN);
    const routed = splitSettingsPatch(patch);
    const next = mergeSettings(routed.client ? applyClientPatch(client, routed.client) : client, routed.machine ? applyMachinePatch(machine, routed.machine) : machine);
    expect(next).toEqual(applySettingsPatch(CHOSEN, patch));
    expect(applyClientPatch(client, routed.machine ?? {})).toEqual(client); // a half never takes the other's fields
    expect(applyMachinePatch(machine, routed.client ?? {})).toEqual(machine);
  });
});
// P5 O3-A end

// P5 O7 M9 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M9 "The default, without a v2"): the machine's
// default route, chosen in `machine-route.json` beside an unchanged `machine-settings.json`; the rule is the migration
describe("the machine's default route (P5 O7 M9)", () => {
  it('is machine-route.json’s when the file is present, else direct when the legacy field says direct, else machine', () => {
    for (const legacy of ['gateway', 'direct'] as const) for (const chosen of ['gateway', 'direct', 'machine'] as const) expect(resolveDefaultRoute({ version: 1, defaultRoute: chosen }, legacy)).toBe(chosen);
    expect(resolveDefaultRoute(null, 'direct')).toBe('direct'); // never a default before M9, so the owner's choice
    expect(resolveDefaultRoute(null, 'gateway')).toBe('machine'); // the old default every strict v1 file holds
    expect(resolveDefaultRoute(null, machineSettingsDefaults().gateway.defaultRoute)).toBe('machine'); // a first run's
  });

  it('writes the legacy field with the nearest route an older build knows', () => {
    expect(legacyDefaultRoute('gateway', 'direct')).toBe('gateway');
    expect(legacyDefaultRoute('direct', 'gateway')).toBe('direct');
    expect(legacyDefaultRoute('machine', 'gateway')).toBe('gateway'); // the machine's own settings name the relay
    expect(legacyDefaultRoute('machine', 'direct')).toBe('direct');
  });

  it('reads machine-route.json at version 1 alone, strictly', () => {
    expect(migrateMachineRoute({ version: 1, defaultRoute: 'machine' })).toEqual({ version: 1, defaultRoute: 'machine' });
    expect(() => migrateMachineRoute({ version: 2, defaultRoute: 'machine' })).toThrow();
    expect(() => migrateMachineRoute({ version: 1, defaultRoute: 'relay' })).toThrow();
    expect(() => migrateMachineRoute({ version: 1, defaultRoute: 'machine', extra: true })).toThrow();
  });
});

// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, Interfaces §G and "The settings migration"): the
// machine's default set of MAWS's tools, in `machine-session-defaults.json` beside the two settings files, which keep
// their schemas and versions (the split's partition above holds as it was)
describe("the machine's default set of MAWS's tools (board ticket 421)", () => {
  const PARTIAL = { artifacts: false, documents: false, dashboards: false, auxiliary: true, question: 'engine' } as const;

  it('is the file’s set when it holds one, else the full set: no file, or a file without one', () => {
    expect(resolveMawsTools(null)).toEqual(FULL_MAWS_TOOL_SET);
    expect(resolveMawsTools({ version: 1 })).toEqual(FULL_MAWS_TOOL_SET);
    expect(resolveMawsTools({ version: 1, mawsTools: PARTIAL })).toEqual(PARTIAL);
    expect(resolveMawsTools({ version: 1, mawsTools: FULL_MAWS_TOOL_SET })).toEqual(FULL_MAWS_TOOL_SET); // the person chose it
  });

  it('reads machine-session-defaults.json at version 1 alone, keeping a key a later build added', () => {
    expect(migrateMachineSessionDefaults({ version: 1, mawsTools: PARTIAL })).toEqual({ version: 1, mawsTools: PARTIAL });
    expect(migrateMachineSessionDefaults({ version: 1 })).toEqual({ version: 1 });
    expect(migrateMachineSessionDefaults({ version: 1, mawsTools: PARTIAL, later: { kept: true } })).toEqual({ version: 1, mawsTools: PARTIAL, later: { kept: true } });
    expect(() => migrateMachineSessionDefaults({ version: 2, mawsTools: PARTIAL })).toThrow();
    expect(() => migrateMachineSessionDefaults({ version: 1, mawsTools: { ...PARTIAL, documents: true } })).toThrow(); // documents without artifacts
    expect(() => migrateMachineSessionDefaults({ version: 1, mawsTools: { ...PARTIAL, extra: true } })).toThrow(); // a set is strict
  });

  it('adds nothing to either settings file: neither schema names the set, and their versions stand', () => {
    expect(Object.keys(MachineSettingsSchema.shape)).not.toContain('mawsTools');
    expect(Object.keys(ClientSettingsSchema.shape)).not.toContain('mawsTools');
    expect(machineSettingsDefaults().version).toBe(1);
    expect(clientSettingsDefaults().version).toBe(21);
    expect(() => migrateMachineSettings({ ...machineSettingsDefaults(), mawsTools: PARTIAL })).toThrow(); // still strict
  });
});

// Performance under load M14 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3 "One clock", DL-17):
// the idle time's default moves from 10 to 15 minutes. The idle time lives in `machine-settings.json`, whose version
// stays 1 (its literal is on the wire, so a v2 is a wire major: P5 O7 M9); its migrations are numbered beside it, and
// `machine-migrations.json` records which this machine's file has had where a value this build wrote must not be migrated
describe("the machine file's migrations beside its frozen version (perf-under-load M14)", () => {
  const withIdle = (idleExitMinutes: number | null) => ({ ...machineSettingsDefaults(), supervisor: { idleExitMinutes } });

  it('gives a new profile 15 minutes, with the machine file still at version 1', () => {
    expect(machineSettingsDefaults().supervisor).toEqual({ idleExitMinutes: 15 });
    expect(machineSettingsDefaults().version).toBe(1);
  });

  it.each([
    [10, 15],
    [7, 7],
    [30, 30],
    [null, null],
    [15, 15],
  ])('migration 1 turns a stored %s into %s', (stored, expected) => {
    expect(migrateMachineSettingsFrom(withIdle(stored), 0)).toEqual(withIdle(expected));
  });

  it('runs only the migrations not yet applied, and none a later build applied', () => {
    expect(migrateMachineSettingsFrom(withIdle(10), 1)).toEqual(withIdle(10));
    expect(migrateMachineSettingsFrom(withIdle(10), 7)).toEqual(withIdle(10));
  });

  it('holds each migration to a fixed point: a migrated file is migrated to itself', () => {
    for (const stored of [10, 7, null]) {
      const once = migrateMachineSettingsFrom(withIdle(stored), 0);
      expect(migrateMachineSettingsFrom(once, 0)).toEqual(once);
    }
  });

  it('pins the released migrations: a new one is appended, a released one never edited', () => {
    expect(MACHINE_SETTINGS_MIGRATIONS).toHaveLength(1); // 1: perf-under-load M14, the idle time's 10 to 15
  });

  it('reads machine-migrations.json at version 1 alone, keeping a key a later build added', () => {
    expect(migrateMachineMigrations({ version: 1, applied: 1 })).toEqual({ version: 1, applied: 1 });
    expect(migrateMachineMigrations({ version: 1, applied: 3, later: true })).toEqual({ version: 1, applied: 3, later: true });
    for (const raw of [{ version: 2, applied: 1 }, { version: 1, applied: -1 }, { version: 1, applied: 1.5 }, { version: 1 }]) expect(() => migrateMachineMigrations(raw)).toThrow();
  });
});
