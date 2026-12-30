// One look at a machine's setup, on a made-up home. The secrets planted in it are searched for in all of what is answered.
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LookSchema, type Look } from '@shared/customized/contract';
import type { PluginListRow } from '../plugins/cli-result';
import { FILES_BOUND, lookAt, type LookDeps } from './look';

const KEY = 'a'.repeat(64);
let root: string;
let home: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'maws-look-')));
  home = join(root, 'home');
  await mkdir(join(home, '.claude'), { recursive: true });
});
afterEach(() => rm(root, { recursive: true, force: true }));

const file = async (path: string, text: string | object, at = home) => {
  const whole = join(at, path);
  await mkdir(dirname(whole), { recursive: true });
  await writeFile(whole, typeof text === 'string' ? text : JSON.stringify(text));
  return whole;
};
const row = (id: string, over: Partial<PluginListRow> = {}): PluginListRow => ({ id, version: '1.0.0', scope: 'user', enabled: true, installPath: '', projectPath: null, errors: [], notes: [], readFromFolder: null, folderVersion: null, installedAt: null, lastUpdated: null, projectEnabled: false, ...over });
const look = async (over: Partial<LookDeps> & { env?: Record<string, string>; key?: string; programs?: string[]; at?: string } = {}): Promise<Look> => {
  const { env, key = KEY, programs = [], at = home, ...deps } = over;
  const said = await lookAt({ key, programs }, {
    captureEnv: () => Promise.resolve({ HOME: at, PATH: join(root, 'bin'), ...env }), plugins: () => Promise.resolve([]), marketplaces: () => Promise.resolve([]), manifests: () => Promise.resolve([]), platform: 'linux', ...deps,
  });
  return LookSchema.parse(said);
};
const program = async (path: string) => chmod(await file(path, '#!/bin/sh\n', root), 0o755);

describe('what a machine says of its setup', () => {
  it('names everything, and holds none of the secrets in it', async () => {
    const PLANTED = ['PLANTED-header', 'PLANTED-variable', 'PLANTED-query', 'PLANTED-argument', 'PLANTED-env', 'PLANTED-unknown', 'PLANTED-rule', 'PLANTED-hook', 'PLANTED-option', 'PLANTED-file', 'PLANTED-market', 'PLANTED-words'];
    await file('.claude.json', { oauthAccount: { emailAddress: 'PLANTED-words' }, copyOnSelect: false, mcpServers: {
      linear: { type: 'http', url: 'https://mcp.linear.test/mcp?key=PLANTED-query', headers: { 'X-Team': 'PLANTED-header' } },
      tiles: { command: 'uvx', args: ['tiles', '--key', 'PLANTED-argument'], env: { TILES_KEY: 'PLANTED-variable' } },
    } });
    await file('.claude/settings.json', {
      model: 'opus', env: { SOME_TOKEN: 'PLANTED-env' }, somethingNew: { deep: 'PLANTED-unknown' }, enabledPlugins: { 'a@b': true },
      permissions: { defaultMode: 'plan', allow: ['Bash(git push *)', 'Bash(curl -H "Authorization: PLANTED-rule")'] },
      hooks: { Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'bash ~/.claude/hooks/notify.sh --secret PLANTED-hook' }] }] },
      pluginConfigs: { 'map-review@cartographers': { options: { region: 'PLANTED-option' } } },
    });
    await file('.claude/skills/label-placement/SKILL.md', 'PLANTED-words');
    await file('.claude/skills/label-placement/.env', 'KEY=PLANTED-file');
    await file('.claude/CLAUDE.md', 'PLANTED-words');
    const said = await look({
      plugins: () => Promise.resolve([row('map-review@cartographers', { errors: ['PLANTED-words'] })]),
      marketplaces: () => Promise.resolve([{ name: 'cartographers', source: 'git', locator: 'https://me:PLANTED-market@git.test/maps.git', installLocation: null }]),
    });
    const text = JSON.stringify(said);
    for (const secret of PLANTED) expect(text.includes(secret), secret).toBe(false);
    expect(said.connectors).toMatchObject({ read: true, rows: [
      { id: 'linear', transport: 'http', host: 'mcp.linear.test', program: null, headers: [{ name: 'X-Team' }] },
      { id: 'tiles', transport: 'stdio', host: null, program: 'uvx', found: false, variables: [{ name: 'TILES_KEY' }] },
    ] });
    expect(said.plugins.rows).toMatchObject([{ id: 'map-review@cartographers', faulty: true, set: [{ name: 'region' }] }]);
    expect(said.marketplaces.rows).toMatchObject([{ name: 'cartographers', from: 'git.test', local: false }]);
    expect(said.skills.rows[0]!.files!.map(({ path, key }) => [path, key ?? false])).toEqual([['.env', true], ['SKILL.md', false]]);
    expect(said.instructions.rows).toMatchObject([{ id: 'CLAUDE.md', is: 'memory' }]);
    expect(said.settings.values.map(({ key, value }) => [key, value])).toEqual([['copyOnSelect', false], ['model', 'opus'], ['permissions.defaultMode', 'plan'], ['somethingNew', undefined]]);
    expect(said.settings.entries.map(({ entry }) => entry)).toEqual(['Bash(git push *)', null]);
    expect(said.settings.runs).toMatchObject([{ key: 'hooks', on: 'Stop', program: 'bash', script: 'hooks/notify.sh' }]);
    expect(said.settings.variables).toMatchObject([{ key: 'SOME_TOKEN' }]);
  });

  it('is the same for the same setup in another home, and another under another key', async () => {
    const other = join(root, 'elsewhere', 'dev');
    for (const at of [home, other]) {
      await file('.claude.json', { mcpServers: { tiles: { command: `${at}/bin/tiles`, args: [`--root=${at}/tiles`] } } }, at);
      await file('.claude/settings.json', { permissions: { additionalDirectories: [`${at}/code`] }, statusLine: { type: 'command', command: `python3 ${at}/.claude/line.py` } }, at);
      await file('.claude/skills/a/SKILL.md', 'one', at);
      await file('.claude/skills/a/node_modules/x/index.js', at, at); // what a program makes is no part of it
    }
    const [here, there, again] = [await look(), await look({ at: other }), await look({ key: 'b'.repeat(64) })];
    const marks = (said: Look) => [...said.connectors.rows, ...said.settings.entries, ...said.settings.runs, ...said.skills.rows.flatMap(({ files }) => files!)].map(({ mark }) => mark);
    expect(marks(here)).toHaveLength(4);
    expect(marks(there)).toEqual(marks(here));
    expect(marks(again).some((mark) => marks(here).includes(mark))).toBe(false);
    expect(here.settings.entries[0]!.entry).toBe('~/code');
  });

  it('tells one changed byte and a lost right to run', async () => {
    const at = await file('.claude/skills/a/run.sh', 'one');
    await file('.claude/skills/a/SKILL.md', 'one');
    const mark = async () => (await look()).skills.rows[0]!.files!.find(({ path }) => path === 'run.sh')!.mark;
    const first = await mark();
    await writeFile(at, 'onE');
    const second = await mark();
    await chmod(at, 0o755);
    expect(new Set([first, second, await mark()]).size).toBe(3);
  });

  it('follows a link in the home, and touches nothing one leads to elsewhere or into a protected folder', async () => {
    await file('dotfiles/skills/mine/SKILL.md', 'x');
    await symlink(join(home, 'dotfiles/skills/mine'), await mkdir(join(home, '.claude/skills'), { recursive: true }).then(() => join(home, '.claude/skills/mine')));
    await file('out/SKILL.md', 'x', root);
    await symlink(join(root, 'out'), join(home, '.claude/skills/out'));
    await file('Documents/kept/SKILL.md', 'x');
    await symlink(join(home, 'Documents/kept'), join(home, '.claude/skills/kept'));
    await symlink('/etc/passwd', join(home, 'dotfiles/skills/mine/list'));
    const said = await look({ platform: 'darwin' });
    expect(said.skills.rows.map(({ id, files, why }) => [id, files?.map(({ path, size }) => [path, size]) ?? null, why])).toEqual([
      ['kept', null, 'elsewhere'], ['mine', [['SKILL.md', 1], ['list', 0]], undefined], ['out', null, 'elsewhere'],
    ]);
  });

  it('reads Claude’s folder where the person moved it', async () => {
    const moved = join(root, 'config');
    await file('settings.json', { theme: 'dark' }, moved);
    await file('skills/a/SKILL.md', 'x', moved);
    await file('.claude/settings.json', { theme: 'light' });
    const said = await look({ env: { CLAUDE_CONFIG_DIR: moved } });
    expect(said.settings.values).toMatchObject([{ key: 'theme', value: 'dark' }]);
    expect(said.skills.rows.map(({ id }) => id)).toEqual(['a']);
  });

  it('claims nothing of a kind it couldn’t read, and that takes no other with it', async () => {
    await file('.claude/settings.json', '{ "theme": "dark", // a comment\n }');
    await file('.claude.json', { mcpServers: { a: { command: 'x' } } });
    await file('.claude/agents/reviewer.md', 'x');
    const said = await look({ plugins: () => Promise.reject(new Error('no engine')) });
    expect(said).toMatchObject({ plugins: { read: false, rows: [] }, marketplaces: { read: true }, settings: { read: false, values: [] }, connectors: { read: true, rows: [{ id: 'a' }] }, instructions: { read: true, rows: [{ id: 'agents/reviewer.md', is: 'agent' }] } });
  });

  it('says of a home Claude Code never ran in that there is nothing', async () => {
    await rm(join(home, '.claude'), { recursive: true });
    const asked: string[] = [];
    const said = await look({ plugins: (cwd) => { asked.push(cwd); return Promise.resolve([]); } });
    expect(asked).toEqual([home]);
    for (const part of ['plugins', 'marketplaces', 'skills', 'instructions', 'connectors'] as const) expect(said[part], part).toEqual({ read: true, rows: [] });
    expect(said.settings).toEqual({ read: true, values: [], entries: [], runs: [], variables: [] });
  });

  it('says how much is too much to compare', async () => {
    await file('.claude/skills/big/SKILL.md', 'x');
    await file('.claude/skills/big/data', 'x'.repeat(FILES_BOUND.skill));
    expect((await look()).skills.rows).toEqual([{ id: 'big', files: null, why: 'too-large' }]);
  });

  it('says which programs are there, by the login shell’s PATH', async () => {
    await program('bin/uvx');
    await file('bin/plain', 'x', root);
    expect((await look({ programs: ['uvx', 'plain', 'docker'] })).has).toEqual({ uvx: true, plain: false, docker: false });
  });

  it('leaves out what comes with the account, with Claude Code or with one project', async () => {
    const said = await look({ plugins: () => Promise.resolve([row('a@synced'), row('b@builtin'), row('c@m', { scope: 'project', projectPath: '/x' }), row('d@m', { enabled: false })]) });
    expect(said.plugins.rows.map(({ id, on }) => [id, on])).toEqual([['d@m', false]]);
  });
});
