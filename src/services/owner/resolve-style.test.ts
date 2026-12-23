// The style resolver (the P2-C document, Design §2, "The resolver"): which output style a launch's settings select,
// read in the engine's precedence order, and whether that style declares a contract MAWS can present. Read only, over a
// scratch config home, project and file-system root (the platform's managed settings directory read beneath it).
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installToHumanPlugin, PLUGIN_STYLE } from '../../../test/support/to-human-plugin';
import { managedSettingsDir } from '../../engine-host/session-start-hooks';
import { lookupStyle, resolveStyle, type StyleContext } from './resolve-style';

let root: string;
let home: string; // the config home
let project: string;
let system: string; // the scratch file-system root
let managed: string; // this platform's managed-settings.json beneath it
let linux: string; // Linux's managed settings directory beneath it, /etc/claude-code
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-style-')));
  home = join(root, 'config');
  project = join(root, 'project');
  system = join(root, 'system');
  managed = join(system, managedSettingsDir(), 'managed-settings.json');
  linux = join(system, 'etc', 'claude-code');
  mkdirSync(home, { recursive: true });
  mkdirSync(project, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const put = (path: string, content: string | object) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
};
const style = (name: string | null, key: string | null) =>
  `---\n${name === null ? '' : `name: ${name}\n`}description: a style\n${key === null ? '' : `maws-to-human-contract: ${key}\n`}---\n\nThe body.\n`;
const ctx = (over: Partial<StyleContext> = {}): StyleContext => ({ configHome: home, cwd: project, systemRoot: system, ...over });
const userSettings = (settings: object) => put(join(home, 'settings.json'), settings);

// U2b: no to-human installation applies (the resolver reads them whatever the style)
const NO_TO_HUMAN = { paths: [], hooksLoad: true };

describe('which style the settings select, in the engine’s precedence', () => {
  it('managed, then MAWS’s own --settings, then local, then project, then user', async () => {
    for (const [name, at] of [['user-s', join(home, 'settings.json')], ['project-s', join(project, '.claude/settings.json')], ['local-s', join(project, '.claude/settings.local.json')]] as const) {
      put(at, { outputStyle: name });
      expect((await resolveStyle(ctx())).name).toBe(name);
    }
    expect((await resolveStyle(ctx({ flagSettings: { outputStyle: 'flag-s' } }))).name).toBe('flag-s');
    put(managed, { outputStyle: 'managed-s' });
    expect((await resolveStyle(ctx({ flagSettings: { outputStyle: 'flag-s' } }))).name).toBe('managed-s');
  });

  // The engine's managed settings directory per OS (2.1.318): /Library/Application Support/ClaudeCode on macOS,
  // /etc/claude-code on Linux; managed-settings.json, then each managed-settings.d/*.json (no dotfiles) in name order,
  // a later file's value replacing an earlier one's.
  it('managed: the platform’s managed-settings.json, then its managed-settings.d fragments in name order', async () => {
    userSettings({ outputStyle: 'user-s' });
    put(join(linux, 'managed-settings.json'), { outputStyle: 'base-s' });
    expect((await resolveStyle(ctx({ platform: 'linux' }))).name).toBe('base-s');
    expect((await resolveStyle(ctx({ platform: 'darwin' }))).name).toBe('user-s'); // nothing in macOS's directory
    put(join(linux, 'managed-settings.d/.50-hidden.json'), { outputStyle: 'hidden-s' });
    put(join(linux, 'managed-settings.d/60-notes.txt'), { outputStyle: 'notes-s' });
    expect((await resolveStyle(ctx({ platform: 'linux' }))).name).toBe('base-s');
    put(join(linux, 'managed-settings.d/20-style.json'), { outputStyle: 'fragment-20' });
    put(join(linux, 'managed-settings.d/10-style.json'), { outputStyle: 'fragment-10' });
    put(join(linux, 'managed-settings.d/30-other.json'), { model: 'opus' });
    expect((await resolveStyle(ctx({ platform: 'linux', flagSettings: { outputStyle: 'flag-s' } }))).name).toBe('fragment-20');
  });

  it('skips a missing or malformed file, and a value that is not a name', async () => {
    userSettings({ outputStyle: 'user-s' });
    put(join(project, '.claude/settings.json'), '{ not json');
    put(join(project, '.claude/settings.local.json'), { outputStyle: 42 });
    expect((await resolveStyle(ctx())).name).toBe('user-s');
  });
});

describe('the shape of the contract the selected style declares', () => {
  it('a user style declaring contract 1 is compatible; by its front-matter name or, without one, its file stem', async () => {
    put(join(home, 'output-styles/report.md'), style('Report Mode', '1'));
    put(join(home, 'output-styles/terse.md'), style(null, '"1"'));
    userSettings({ outputStyle: 'Report Mode' });
    expect(await resolveStyle(ctx())).toEqual({ name: 'Report Mode', shape: 'marks', contract: 1, unresolved: null, messageTool: false, toHuman: NO_TO_HUMAN });
    userSettings({ outputStyle: 'terse' });
    expect(await resolveStyle(ctx())).toEqual({ name: 'terse', shape: 'marks', contract: 1, unresolved: null, messageTool: false, toHuman: NO_TO_HUMAN });
  });

  describe('a plugin’s style, <plugin>:<style>', () => {
    const installPath = () => join(home, 'plugins/cache/mkt/myplug/0.1.0');
    const install = (records: object[]) => put(join(home, 'plugins/installed_plugins.json'), { version: 2, plugins: { 'myplug@mkt': records } });
    const user = { scope: 'user', installPath: '', version: '0.1.0' };
    beforeEach(() => {
      put(join(installPath(), 'output-styles/to-human.md'), style('to-human', '1'));
      put(join(installPath(), 'output-styles/plain.md'), style('plain', null));
    });

    it('is found in an enabled plugin installed at user scope', async () => {
      install([{ ...user, installPath: installPath() }]);
      userSettings({ outputStyle: 'myplug:to-human', enabledPlugins: { 'myplug@mkt': true } });
      expect(await resolveStyle(ctx())).toEqual({ name: 'myplug:to-human', shape: 'marks', contract: 1, unresolved: null, messageTool: false, toHuman: NO_TO_HUMAN });
      userSettings({ outputStyle: 'myplug:plain', enabledPlugins: { 'myplug@mkt': true } });
      expect(await resolveStyle(ctx())).toEqual({ name: 'myplug:plain', shape: 'none', contract: null, unresolved: null, messageTool: false, toHuman: NO_TO_HUMAN });
    });

    it('is not found when the plugin is disabled, in the merged settings, or not installed', async () => {
      install([{ ...user, installPath: installPath() }]);
      userSettings({ outputStyle: 'myplug:to-human', enabledPlugins: { 'myplug@mkt': true } });
      put(join(project, '.claude/settings.local.json'), { enabledPlugins: { 'myplug@mkt': false } });
      expect(await resolveStyle(ctx())).toMatchObject({ shape: 'none', unresolved: expect.stringContaining('myplug'), messageTool: false });
      expect(await resolveStyle(ctx({ cwd: null }))).toMatchObject({ shape: 'marks' });
      userSettings({ outputStyle: 'myplug:to-human' });
      expect(await resolveStyle(ctx({ cwd: null }))).toMatchObject({ shape: 'none', unresolved: expect.stringContaining('myplug'), messageTool: false });
      userSettings({ outputStyle: 'other:to-human', enabledPlugins: { 'other@mkt': true } });
      expect(await resolveStyle(ctx({ cwd: null }))).toMatchObject({ shape: 'none', unresolved: expect.stringContaining('other'), messageTool: false });
    });

    it('a project or local installation applies only in its own project (compared by real path)', async () => {
      const link = join(root, 'project-link');
      symlinkSync(project, link);
      for (const scope of ['project', 'local']) {
        install([{ scope, projectPath: project, installPath: installPath(), version: '0.1.0' }]);
        put(join(project, '.claude/settings.json'), { outputStyle: 'myplug:to-human', enabledPlugins: { 'myplug@mkt': true } });
        expect(await resolveStyle(ctx({ cwd: link }))).toMatchObject({ shape: 'marks', contract: 1 });
        const elsewhere = join(root, 'elsewhere');
        mkdirSync(elsewhere, { recursive: true });
        put(join(elsewhere, '.claude/settings.json'), { outputStyle: 'myplug:to-human', enabledPlugins: { 'myplug@mkt': true } });
        expect(await resolveStyle(ctx({ cwd: elsewhere }))).toMatchObject({ shape: 'none', unresolved: expect.stringContaining('myplug'), messageTool: false });
      }
    });
  });
});

// P4-R7z (the P4 spec's Decision Log 92): the lane rides the to-human plugin's message tool, which the plugin registers
// only under its own style, declaring the tool, while its hooks load (test/support/to-human-plugin.ts installs both).
describe('whether the to-human plugin registers its message tool under the style (messageTool)', () => {
  // dc-acceptance-bd31, 2026-11-04: devcloud's /etc/claude-code/managed-settings.json enables the plugins it seats, and
  // the engine's startup plugin update rewrote their records to scope `managed`.
  it('does on a Linux host whose managed settings enable the plugins, installed at managed scope', async () => {
    const at = installToHumanPlugin(home, { scope: 'managed' });
    expect(await resolveStyle(ctx({ platform: 'linux' }))).toEqual({ name: PLUGIN_STYLE, shape: 'message-tool', contract: 6, unresolved: null, messageTool: true, toHuman: { paths: [at], hooksLoad: true } });
    userSettings({ outputStyle: PLUGIN_STYLE, enabledPlugins: {} }); // enabled by policy alone
    expect(await resolveStyle(ctx({ platform: 'linux' }))).toMatchObject({ shape: 'none', messageTool: false });
    put(join(linux, 'managed-settings.json'), { enabledPlugins: { 'to-human@doperpowers': true, 'sminos@doperpowers': true, 'doperpowers@doperpowers': true }, prependPlugins: ['to-human@doperpowers', 'sminos@doperpowers', 'doperpowers@doperpowers'] });
    expect(await resolveStyle(ctx({ platform: 'linux' }))).toEqual({ name: PLUGIN_STYLE, shape: 'message-tool', contract: 6, unresolved: null, messageTool: true, toHuman: { paths: [at], hooksLoad: true } });
    expect(await lookupStyle(PLUGIN_STYLE, ctx({ platform: 'linux', cwd: null }))).toMatchObject({ messageTool: true });
    expect(await resolveStyle(ctx({ platform: 'darwin' }))).toMatchObject({ shape: 'none', messageTool: false }); // macOS's directory enables nothing
  });

  it('does not where managed settings let only managed hooks run; the key anywhere else changes nothing', async () => {
    installToHumanPlugin(home);
    userSettings({ outputStyle: PLUGIN_STYLE, enabledPlugins: { 'doperpowers@doperpowers': true, 'to-human@doperpowers': true }, allowManagedHooksOnly: true });
    expect(await resolveStyle(ctx())).toMatchObject({ messageTool: true });
    put(managed, { allowManagedHooksOnly: true });
    expect(await resolveStyle(ctx())).toMatchObject({ name: PLUGIN_STYLE, contract: 6, messageTool: false });
    put(join(linux, 'managed-settings.json'), { allowManagedHooksOnly: true });
    put(join(linux, 'managed-settings.d/10-hooks.json'), { allowManagedHooksOnly: false });
    expect(await resolveStyle(ctx({ platform: 'linux' }))).toMatchObject({ messageTool: true });
    put(join(linux, 'managed-settings.d/20-hooks.json'), { allowManagedHooksOnly: true });
    expect(await resolveStyle(ctx({ platform: 'linux' }))).toMatchObject({ messageTool: false });
  });
});
