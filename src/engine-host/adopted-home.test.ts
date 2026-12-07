// MAWS #1131: an adopted engine whose launch names no sminos home is proven to be in sminos's default home only where
// no source could have named another and MAWS uses that home too; anything else, an unreadable source included, keeps it
// unknown, with the reason for the caller's log.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { adoptedSminosHome, type AdoptedHomeFacts, type AdoptedHomeSources } from './adopted-home';
import { scriptedSession } from './conformance/session-harness';
import { managedSettingsDir } from './session-start-hooks';

const DEFAULT_HOME = '/Users/x/.claude/sminos';
const SETTINGS = ['--setting-sources', 'user,project,local', '--settings', JSON.stringify({ dialogExpiry: 'never', env: { ANTHROPIC_BASE_URL: '' } })];

let dir: string;
let config: string;
let work: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-adopted-home-'));
  config = join(dir, 'config');
  work = join(dir, 'repo', 'sub');
  mkdirSync(config, { recursive: true });
  mkdirSync(work, { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const facts = (over: Partial<AdoptedHomeFacts> = {}): AdoptedHomeFacts => ({ envKeys: ['HOME', 'PATH', 'SMNS_MEMBER'], args: SETTINGS, cwd: work, ...over });
const prove = (f: AdoptedHomeFacts = facts(), over: Partial<AdoptedHomeSources> = {}) => adoptedSminosHome(f, { mawsHome: DEFAULT_HOME, defaultHome: DEFAULT_HOME, configHome: config, systemRoot: dir, ...over });
const settingsAt = (file: string, settings: unknown) => {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, typeof settings === 'string' ? settings : JSON.stringify(settings));
};

describe('the sminos home of an adopted engine whose launch names none', () => {
  it('is sminos’s default where nothing names another and MAWS uses it: settings that name other variables, or are not JSON, change nothing', async () => {
    settingsAt(join(config, 'settings.json'), { env: { PATH: '/bin' }, enabledPlugins: { 'sminos@market': true } });
    settingsAt(join(work, '.claude', 'settings.json'), '{');
    expect(await prove()).toEqual({ home: DEFAULT_HOME });
    expect(await prove(facts({ args: ['--model', 'x'] })), 'a launch with no settings argument').toEqual({ home: DEFAULT_HOME });
  });

  it('is not proven where its environment had either variable, or its names were not recorded', async () => {
    expect(await prove(facts({ envKeys: ['PATH', 'SMINOS_HOME'] }))).toEqual({ kept: 'SMINOS_HOME is named in its environment' });
    expect(await prove(facts({ envKeys: ['DAEMON_HOME', 'PATH'] }))).toEqual({ kept: 'DAEMON_HOME is named in its environment' });
    expect(await prove(facts({ envKeys: null }))).toEqual({ kept: 'the names of its environment were not recorded' });
  });

  it('is not proven where its launch’s settings name either variable, whatever its value, or cannot be read', async () => {
    expect(await prove(facts({ args: ['--settings', JSON.stringify({ env: { DAEMON_HOME: '/elsewhere' } })] }))).toEqual({ kept: 'DAEMON_HOME is named in its launch\'s settings' });
    expect(await prove(facts({ args: ['--settings', JSON.stringify({ env: { SMINOS_HOME: '' } })] }))).toEqual({ kept: 'SMINOS_HOME is named in its launch\'s settings' });
    expect(await prove(facts({ args: ['--settings', '/etc/settings.json'] }))).toEqual({ kept: 'its launch\'s settings could not be read' });
  });

  it('is not proven where MAWS uses another home, or none', async () => {
    expect(await prove(facts(), { mawsHome: '/custom/sminos' })).toEqual({ kept: `the home MAWS uses (/custom/sminos) is not sminos's default (${DEFAULT_HOME})` });
    expect(await prove(facts(), { mawsHome: null })).toEqual({ kept: `the home MAWS uses (none) is not sminos's default (${DEFAULT_HOME})` });
  });

  it('is not proven where a settings file the engine reads for its directory names either variable: the user’s, the project’s, a local one, a managed one', async () => {
    const root = join(dir, 'repo');
    mkdirSync(join(root, '.git'));
    const files = [
      join(config, 'settings.json'),
      join(work, '.claude', 'settings.json'),
      join(work, '.claude', 'settings.local.json'),
      join(root, '.claude', 'settings.local.json'),
      join(dir, managedSettingsDir(), 'managed-settings.json'),
    ];
    for (const file of files) {
      settingsAt(file, { env: { DAEMON_HOME: '/elsewhere' } });
      const at = file.endsWith('managed-settings.json') ? join(dir, managedSettingsDir()) : file;
      expect(await prove(), file).toEqual({ kept: `DAEMON_HOME is named in the settings at ${at}` });
      rmSync(file);
    }
    settingsAt(join(root, '.claude', 'settings.json'), { env: { SMINOS_HOME: '/elsewhere' } });
    expect(await prove(), 'a project file at the git root above its directory is not one the engine reads').toEqual({ home: DEFAULT_HOME });
    settingsAt(join(config, 'settings.json'), '{"env":{"__proto__":{"SMINOS_HOME":"/elsewhere"}}}');
    expect(await prove(), 'an inherited name is not one the file names').toEqual({ home: DEFAULT_HOME });
  });

  it('is not proven where a settings file it reads cannot be read', async () => {
    mkdirSync(join(work, '.claude', 'settings.local.json'), { recursive: true });
    expect(await prove()).toMatchObject({ kept: expect.stringMatching(/^a settings file could not be read \(/) });
  });
});

describe('what an engine session gives the proof', () => {
  it('an adopted launch’s environment names are its spawn row’s, not its rebuilt plan’s', () => {
    const adopted = (envKeys?: string[]) => scriptedSession({
      spec: { appSessionId: 'a' as AppSessionId, cwd: work },
      plan: { environmentRebuilt: true, env: { PATH: '/usr/bin' } },
      session: { adopted: { fence: 1, frontier: 0, owedInterrupt: false, observerSeen: false, ...(envKeys && { envKeys }) } },
    }).session;
    expect(adopted(['DAEMON_HOME', 'PATH']).sminosHomeFacts()).toMatchObject({ envKeys: ['DAEMON_HOME', 'PATH'], cwd: work });
    expect(adopted().sminosHomeFacts().envKeys, 'a spawn row that names none').toBeNull();
    const own = scriptedSession({ spec: { appSessionId: 'b' as AppSessionId } }).session;
    expect(own.sminosHomeFacts().envKeys).toEqual(expect.arrayContaining(['PATH', 'HOME', 'SMNS_MEMBER']));
  });
});
