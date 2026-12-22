// The live wake's per-run engine config (engine-config.ts), made under the temp directory: spawns nothing and reads no
// file of the person's.
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scratchEngineConfig } from './engine-config';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function root(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'maws-engine-config-')));
  made.push(dir);
  return dir;
}
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;

describe('an engine config made for one live run', () => {
  it('trusts the run’s directories and holds the given settings, private to the person', () => {
    const at = root();
    const repo = join(at, 'work');
    const settings = { skipAutoPermissionPrompt: true, env: { CLAUDE_CODE_PLUGIN_DIRS: '/plugins/sminos' } };
    const { configDir } = scratchEngineConfig(join(at, 'engine'), { trusted: [repo], settings, owner: {} });
    expect(read(join(configDir, '.claude.json'))).toEqual({ hasCompletedOnboarding: true, projects: { [repo]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } });
    expect(read(join(configDir, 'settings.json'))).toEqual(settings);
    expect(statSync(configDir).mode & 0o777).toBe(0o700);
    for (const file of ['.claude.json', 'settings.json']) expect(statSync(join(configDir, file)).mode & 0o777).toBe(0o600);
  });

  it('refuses a directory that exists, the person’s config among them, and writes nothing into it', () => {
    const existing = root();
    expect(() => scratchEngineConfig(existing, { trusted: [existing], settings: {}, owner: {} })).toThrow(/EEXIST/);
    expect(readdirSync(existing)).toEqual([]);
  });

  it('keeps the person’s sign-in: their secure-storage config, else their config, else the default (set, empty)', () => {
    const at = root();
    const make = (name: string, owner: Record<string, string | undefined>) => scratchEngineConfig(join(at, name), { trusted: [], settings: {}, owner }).env;
    expect(make('a', {})).toEqual({ CLAUDE_CONFIG_DIR: join(at, 'a'), CLAUDE_SECURESTORAGE_CONFIG_DIR: '' });
    expect(make('b', { CLAUDE_CONFIG_DIR: '/home/someone/.claude-work' }).CLAUDE_SECURESTORAGE_CONFIG_DIR).toBe('/home/someone/.claude-work');
    expect(make('c', { CLAUDE_CONFIG_DIR: '/home/someone/.claude-work', CLAUDE_SECURESTORAGE_CONFIG_DIR: '/home/someone/.claude' }).CLAUDE_SECURESTORAGE_CONFIG_DIR).toBe('/home/someone/.claude');
  });
});
