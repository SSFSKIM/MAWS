import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { ClientSettingsSchema, MachineSettingsSchema, SettingsPatchSchema, SettingsSchema, type Settings, type SettingsPatch } from '../ipc/schema/settings';
import { applyClientPatch, applyMachinePatch, applySettingsPatch, clientSettingsDefaults, isUnifiedSettings, machineSettingsDefaults, mergeSettings, migrateClientSettings, migrateMachineSettings, migrateMachineSettingsFrom, migrateSettings, resolveDefaultRoute, SETTINGS_DEFAULTS_V21, splitSettings, splitSettingsPatch } from './defaults';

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

  it('never shares the defaults object with a migrated result', () => {
    const migrated = migrateSettings(fixture('v1.json'));
    migrated.notifications.kinds.errors = false;
    expect(SETTINGS_DEFAULTS_V21.notifications.kinds.errors).toBe(true);
  });
});

// E9 start: version 9, the recognizer's locale (E9 execution document, Interfaces "Settings version 9")
describe('settings v8 → v9 adds voice and keeps every earlier version', () => {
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
});
// E9 end

// E4a start: version 11, the in-app browser (E4a execution document, Interfaces "X15: settings 11"; Decision Log 10, 11)
describe('settings v10 → v11 adds the browser section', () => {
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
});
// E4a end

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
});
// P2-C end

// Version 19 (the owner's ruling of 2026-10-28): the launch profile's output style removed. MAWS's (`maws`, the engine's
// default style) left a session no to-human lane once P4-R7z withdrew MAWS's own contract, so every launch keeps the
// user's style and a stored profile drops the field.
describe('settings v18 → v19 drops the launch profile’s output style', () => {
  const v18 = (launchProfile: object) => ({ ...SECTIONS_V18, version: 18, theme: 'dark', keymap: { 'attention.next': 'Cmd+Alt+J' }, engine: { ...SECTIONS_V18.engine, binaryPath: '/opt/claude', mcpServers: [{ name: 'notion', type: 'http', url: 'https://mcp.notion.com/mcp' }], launchProfile } });

  it('migrates a stored profile whose style is MAWS’s, which becomes the user’s, keeping its plugins, its hooks and every other value', () => {
    const stored = v18({ plugins: { off: ['cua@cua', 'ptc@ptc-tool'] }, outputStyle: 'maws', hooks: 'none' });
    const before = structuredClone(stored);
    const migrated = migrateSettings(stored);
    expect(migrated).toEqual(withDaemonShape({ ...stored, engine: { ...stored.engine, launchProfile: { plugins: { off: ['cua@cua', 'ptc@ptc-tool'] }, hooks: 'none' } } })); // P5 O2 M7: and then v19 → v20
    expect(stored).toEqual(before);
    expect(SettingsSchema.safeParse(migrated).success).toBe(true);
    expect(migrateSettings(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated); // written and read back: the identity
  });
});

describe('settings v3 validates and refuses unknown versions', () => {
  it.each([
    ['a v22 object', { ...SETTINGS_DEFAULTS_V21, version: 22 }], // W2: v5 is the current version; W3: v6; W7: v7; W13: v8; E9: v9; E10: v10; E4a: v11; cua #90: v12; P2-C: v13; P3-D: v14; P4-B1: v15; P4-R8: v16; P4-A2: v17; UX1: v18; the style removed: v19; P5 O2: v20; P5 O3-A: v21
    ['a v19 file with a shape', { ...SETTINGS_DEFAULTS_V21, version: 19 }], // P5 O2 M7: v19 never had it
    ['no version', { theme: 'light' }],
    ['not an object', 'settings'],
    ['an invalid v1 file', { version: 1, theme: 'sepia' }],
  ])('refuses %s', (_, raw) => {
    expect(() => migrateSettings(raw)).toThrow();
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
});
// P5 O2 M7 end

describe('settings v17 → v18 integrates the sidebar and notification policies', () => {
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

  it('refuses in the patch schema what the merge cannot apply', () => {
    expect(SettingsPatchSchema.safeParse({ version: 3 }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ notifications: { kinds: { toasts: true } } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ engine: { binaryPath: 'claude' } }).success).toBe(false); // absolute only, never resolved through PATH (§4.1)
    expect(SettingsPatchSchema.safeParse({ engine: { binaryPath: '/opt/claude/2.1.283' } }).success).toBe(true);
  });
});

// P5 O3-A start (docs/doperpowers/plans/2026-10-28-p5-o3-spine.md §3, binding): the split by owner
// A section's fields, or the section itself when it is a value (the theme, the keymap): what a file can hold apart.
const leavesOf = (shape: Record<string, z.ZodType>): string[] =>
  Object.entries(shape)
    .filter(([key]) => key !== 'version')
    .flatMap(([section, schema]) => (schema instanceof z.ZodObject ? Object.keys(schema.shape).map((field) => `${section}.${field}`) : [section]));
const MERGED = leavesOf(SettingsSchema.shape);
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
  it('gives each field of the merged settings to exactly one file', () => {
    const client = leavesOf(ClientSettingsSchema.shape);
    const machine = leavesOf(MachineSettingsSchema.shape);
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
    ['both halves of the supervisor', { supervisor: { shape: 'embedded', idleExitMinutes: 30, keepRunningDefault: false } }],
    ['both halves of the artifacts', { artifacts: { spaceDesignSystems: {}, exportAuthorName: null, commentsView: 'minimize' } }],
    ['one notification kind', { notifications: { kinds: { approvals: false } } }],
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
});

// Performance under load M14 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3 "One clock", DL-17):
// the idle time's default moves from 10 to 15 minutes. The idle time lives in `machine-settings.json`, whose version
// stays 1 (its literal is on the wire, so a v2 is a wire major: P5 O7 M9); its migrations are numbered beside it, and
// `machine-migrations.json` records which have run on this machine's file, so a value written after is never migrated
describe("the machine file's migrations beside its frozen version (perf-under-load M14)", () => {
  const withIdle = (idleExitMinutes: number | null) => ({ ...machineSettingsDefaults(), supervisor: { idleExitMinutes } });

  it.each([
    [10, 15],
    [7, 7],
    [null, null],
  ])('migration 1 turns a stored %s into %s', (stored, expected) => {
    expect(migrateMachineSettingsFrom(withIdle(stored), 0)).toEqual(withIdle(expected));
  });

  it('runs only the migrations not yet applied, and none a later build applied', () => {
    expect(migrateMachineSettingsFrom(withIdle(10), 1)).toEqual(withIdle(10));
    expect(migrateMachineSettingsFrom(withIdle(10), 7)).toEqual(withIdle(10));
  });
});
