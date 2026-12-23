// The plugin CLI stub (E8 execution document, M3) writes each installation's tree under its config home, and an e2e launch
// keeps the owner's own HOME: it must never write into the real ~/.claude.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { materialisePluginCli, type StubState } from './plugin-cli-stub';

const dirs: string[] = [];
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-plugin-stub-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe('the plugin CLI stub', () => {
  it('writes nothing without an explicit CLAUDE_CONFIG_DIR, and never into $HOME/.claude (P2-B)', () => {
    // a scratch HOME stands in for the owner's: the test itself must never risk a write into the real ~/.claude
    const home = scratch();
    const state: StubState = {
      marketplaces: [{ name: 'gh', source: 'github', repo: 'acme/gh', plugins: [{ name: 'tool', version: '2.0.0', description: null }] }],
      installed: [{ id: 'tool@gh', version: '2.0.0', scope: 'user', enabled: true, projectPath: null }],
      fail: {},
    };
    const owned = join(home, '.claude');
    materialisePluginCli(state, { cwd: home, configHome: owned }, { HOME: home });
    materialisePluginCli(state, { cwd: home, configHome: owned }, { HOME: home, CLAUDE_CONFIG_DIR: owned });
    materialisePluginCli(state, { cwd: home, configHome: join(owned, 'nested') }, { HOME: home, CLAUDE_CONFIG_DIR: join(owned, 'nested') });
    materialisePluginCli(state, { cwd: home, configHome: 'relative' }, { HOME: home, CLAUDE_CONFIG_DIR: 'relative' });
    expect(existsSync(owned)).toBe(false);
    const scratchHome = join(home, 'scratch-config');
    materialisePluginCli(state, { cwd: home, configHome: scratchHome }, { HOME: home, CLAUDE_CONFIG_DIR: scratchHome });
    expect(existsSync(join(scratchHome, 'plugins', 'cache', 'gh', 'tool', '2.0.0', '.claude-plugin', 'plugin.json'))).toBe(true);
  });
});
