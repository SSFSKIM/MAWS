// One look at a machine's setup, on a made-up home. The secrets planted in it are searched for in all of what is answered.
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOOK_BOUNDS, LookSchema, type Look } from '@shared/customized/contract';
import type { PluginListRow } from '../plugins/cli-result';
import { beside, programsOf } from '@shared/customized/beside';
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
    expect(said.settings.entries.map(({ entry }) => entry)).toEqual(['Bash(git push *)', 'Bash(curl …)']);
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
    await file('dotfiles/words.md', 'twelve bytes');
    await symlink('../../words.md', join(home, 'dotfiles/skills/mine/words.md'));
    await symlink('.', join(home, 'dotfiles/skills/mine/again'));
    await file('dotfiles/shared/a.md', 'x');
    await symlink(join(home, 'dotfiles/shared'), join(home, 'dotfiles/skills/mine/shared'));
    await file('.claude/skills/part/SKILL.md', 'x');
    await symlink('/etc/passwd', join(home, '.claude/skills/part/list'));
    await symlink(join(root, 'out/SKILL.md'), join(await mkdir(join(home, '.claude/skills/linked'), { recursive: true }).then(() => join(home, '.claude/skills/linked')), 'SKILL.md'));
    const said = await look({ platform: 'darwin' });
    expect(said.skills.rows.map(({ id, files, why }) => [id, files?.map(({ path, size }) => [path, size]) ?? null, why])).toEqual([
      ['kept', null, 'elsewhere'], ['linked', null, 'elsewhere'], ['mine', [['SKILL.md', 1], ['again', 0], ['shared/a.md', 1], ['words.md', 12]], undefined], ['out', null, 'elsewhere'], ['part', null, 'elsewhere'],
    ]);
  });

  it('tells the words behind a link, by which two machines differ though they link alike', async () => {
    const at = await file('dotfiles/survey.md', 'one');
    await mkdir(join(home, '.claude/skills/survey'), { recursive: true });
    await symlink(at, join(home, '.claude/skills/survey/SKILL.md'));
    const first = (await look()).skills.rows[0]!.files![0]!.mark;
    await writeFile(at, 'two');
    expect((await look()).skills.rows[0]!.files![0]!.mark).not.toBe(first);
  });

  it('takes a home for a path’s, and no part of an address or a header’s value', async () => {
    const mark = async (at: string, entry: (at: string) => object) => { await file('.claude.json', { mcpServers: { a: entry(at) } }, at); const [row] = (await look({ at })).connectors.rows; return JSON.stringify([row!.mark, row!.headers, row!.variables]); };
    const other = join(root, 'elsewhere', 'dev');
    await mkdir(join(other, '.claude'), { recursive: true });
    for (const [entry, same] of [[(at: string) => ({ command: 'x', args: [`--root=${at}/a`, at] }), true], [(at: string) => ({ command: 'x', env: { A: `${at}/bin:/bin` } }), true], [(at: string) => ({ url: `https://service.test${at}/mcp` }), false], [(at: string) => ({ url: 'https://a.test', headers: { A: at } }), false]] as const) expect((await mark(home, entry)) === (await mark(other, entry)), entry('~').toString()).toBe(same);
  });

  it('says what a skill says of itself, and not where that may hold a key', async () => {
    await file('.claude/skills/a/SKILL.md', '---\nname: a\ndescription: "Places labels on a map."\n---\nmore');
    await file('.claude/skills/b/SKILL.md', '---\ndescription: Use the token abcdef\n---\n');
    await file('.claude/skills/c/SKILL.md', '# c');
    await file('.claude/skills/d/SKILL.md', '---\ndescription: Fetch https://service.test/run?key=plum\n---\n');
    expect((await look()).skills.rows.map(({ about }) => about)).toEqual(['Places labels on a map.', undefined, undefined, undefined]);
  });

  it('goes into no protected folder that lies below one a link leads to', async () => {
    await file('Documents/private.md', 'x');
    await file('.claude/skills/all/SKILL.md', 'x');
    await symlink(home, join(home, '.claude/skills/all/home'));
    await mkdir(join(home, '.claude/rules'));
    await symlink(home, join(home, '.claude/rules/home'));
    const said = await look({ platform: 'darwin' });
    expect(said.skills.rows).toEqual([{ id: 'all', files: null, why: 'elsewhere' }]);
    expect(JSON.stringify(said)).not.toContain('private.md');
    expect(said.instructions.read).toBe(false);
  });

  it('reads the instructions behind a link to a folder by the names that lead there, and says where it couldn’t', async () => {
    await file('dotfiles/rules/units.md', 'metric');
    await symlink('..', join(home, 'dotfiles/rules/again'));
    await file('.claude/rules/own.md', 'x');
    await symlink(join(home, 'dotfiles/rules'), join(home, '.claude/rules/team'));
    const said = (await look()).instructions;
    expect(said.rows.map(({ id }) => id)).toContain('rules/team/units.md');
    const plain = join(root, 'elsewhere', 'dev');
    await file('.claude/rules/team/units.md', 'metric', plain);
    const mark = (rows: Look['instructions']['rows']) => rows.find(({ id }) => id === 'rules/team/units.md')!.file!.mark;
    expect(mark((await look({ at: plain })).instructions.rows), 'as a folder of its own').toBe(mark(said.rows));
    expect(said.read).toBe(true);
    await mkdir(join(root, 'out'));
    await symlink(join(root, 'out'), join(home, '.claude/rules/out'));
    expect((await look()).instructions.read).toBe(false);
  });

  it('compares the script a command names, also where Claude’s folder is another', async () => {
    const moved = join(root, 'config');
    for (const [name, config] of [['default', undefined], ['moved', moved]] as const) {
      await file('settings.json', { hooks: { Stop: [{ hooks: [{ type: 'command', command: '~/.claude/hooks/notify.sh' }] }] } }, config ?? join(home, '.claude'));
      await file('hooks/notify.sh', name, config ?? join(home, '.claude'));
    }
    const [first, second] = [await look(), await look({ env: { CLAUDE_CONFIG_DIR: moved } })].map(({ settings }) => settings.runs[0]!);
    expect(second).toMatchObject({ script: 'hooks/notify.sh', file: { size: 7 } });
    expect(second!.file!.mark).toBe(first!.file!.mark);
  });

  it('the same script under each machine’s own config folder is not a fresh difference after copying', async () => {
    const run = async (config: string) => {
      await file('settings.json', { statusLine: { type: 'command', command: 'sh ' + join(config, 'hooks/line.sh') } }, config);
      await file('hooks/line.sh', 'echo ok', config);
      return (await look({ env: { CLAUDE_CONFIG_DIR: config } })).settings.runs[0]!;
    };
    const here = await run(join(root, 'custom'));
    const there = await run(join(home, '.claude'));
    expect(there.mark).toBe(here.mark);
    expect(there.file!.mark).toBe(here.file!.mark);
  });

  it('begins nothing more of a look whose time is over', async () => {
    const asked: string[] = [];
    let ended: AbortSignal | undefined;
    const said = await look({
      kindMs: 30, plugins: async (_, until) => { ended = until; await new Promise((resolve) => until.addEventListener('abort', () => setTimeout(resolve, 5))); return [row('a@b')]; },
      manifests: () => { asked.push('manifests'); return Promise.resolve([]); },
    });
    expect([said.plugins, said.skills.read, ended!.aborted]).toEqual([{ read: false, rows: [] }, true, true]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked).toEqual([]);
  });

  it('says of a hook’s file why it isn’t read, which isn’t that there is none', async () => {
    await file('.claude/settings.json', { hooks: { Stop: ['gone.sh', 'out.sh'].map((name) => ({ hooks: [{ type: 'command', command: `~/.claude/hooks/${name}` }] })) } });
    await symlink('/etc/passwd', join(await mkdir(join(home, '.claude/hooks')).then(() => join(home, '.claude/hooks')), 'out.sh'));
    expect((await look()).settings.runs.map(({ script, file: at, why }) => [script, at, why]).sort()).toEqual([['hooks/gone.sh', null, undefined], ['hooks/out.sh', null, 'elsewhere']]);
  });

  it('says that it has more settings than it tells', async () => {
    await file('.claude/settings.json', { permissions: { allow: Array.from({ length: LOOK_BOUNDS.rows + 1 }, (_, at) => `Read(~/f${at})`) } });
    expect((await look()).settings.read).toBe(false);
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
    expect((await look({ plugins: () => Promise.resolve([row('a@b')]) })).plugins.rows).toMatchObject([{ id: 'a@b', set: null }]); // its values are in that file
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

describe('two machines beside each other', () => {
  const nothing = { read: true, rows: [], connectors: [] };
  const own = (days: number, memory: number) => [{ key: 'archiveDays', value: days, mark: `d${days}`, compared: true }, { key: 'memoryLimit', value: memory, mark: `m${memory}`, compared: false }];
  const setup = async (at: string, other: boolean) => {
    await file('.claude/settings.json', {
      theme: 'dark', permissions: { defaultMode: other ? 'plan' : 'auto', allow: [`Read(${at}/code/**)`, ...(other ? ['Bash(ls)'] : ['Bash(git push *)', 'Bash(gh pr *)'])] },
      env: { TILES: other ? 'one' : 'two' }, hooks: { Stop: [{ hooks: [{ type: 'command', command: `${at}/.claude/hooks/notify.sh` }] }] }, statusLine: { type: 'command', command: other ? 'uvx a' : 'uvx b' },
    }, at);
    await file('.claude.json', { mcpServers: { docs: { type: 'http', url: 'https://docs.test/mcp', headers: other ? {} : { 'X-Team': 'a' } }, ...(!other && { tiles: { command: 'uvx', args: ['tiles'] } }), root: { command: 'uvx', args: [`${at}/x`] } } }, at);
    await file('.claude/hooks/notify.sh', other ? 'old' : 'new', at);
    await file('.claude/skills/survey/SKILL.md', other ? 'a' : 'b', at);
    await file('.claude/skills/survey/.env', other ? 'a' : 'b', at);
    await file('.claude/skills/same/SKILL.md', 'a', at);
    await file('.claude/skills/same/node_modules/x', at, at);
    await file(other ? '.claude/skills/same/more' : '.claude/skills/same/.env', 'a', at);
    await file('.claude/CLAUDE.md', 'a', at);
    if (!other) await file('.claude/agents/reviewer.md', 'a', at);
  };

  it('names every difference and no false one', async () => {
    const there = join(root, 'elsewhere', 'dev');
    await setup(home, false);
    await setup(there, true);
    await program('bin/uvx');
    const market = (locator: string) => ({ name: 'maps', source: 'github', locator, installLocation: null });
    const here = { look: await look({
      plugins: () => Promise.resolve([row('kept@maps'), row('off-there@maps'), row('older@maps', { version: '1.4.0' }), row('new@others'), row('off-here@maps', { enabled: false })]),
      marketplaces: () => Promise.resolve([market('acme/maps'), { ...market('acme/others'), name: 'others' }]),
    }), maws: { ...nothing, rows: own(7, 9) } };
    const programs = programsOf(here, 64);
    expect(programs).toEqual(['uvx']);
    const said = beside(here, { look: await look({
      at: there, env: { PATH: join(root, 'none') }, programs, plugins: () => Promise.resolve([row('kept@maps'), row('off-there@maps', { enabled: false }), row('older@maps', { version: '1.2.0' }), row('only@maps')]),
      marketplaces: () => Promise.resolve([{ ...market('https://github.com/acme/maps.git'), source: 'git' }]),
    }), maws: { ...nothing, rows: own(30, 3) } });
    const is = (rows: { id: string; is: string }[]) => Object.fromEntries(rows.map((each) => [each.id, each.is]));
    expect(is(said.plugins.rows)).toEqual({ 'kept@maps': 'same', 'off-there@maps': 'different', 'older@maps': 'different', 'new@others': 'absent', 'off-here@maps': 'same', 'only@maps': 'extra' });
    expect(said.marketplaces.rows).toMatchObject([{ id: 'maps', is: 'same' }, { id: 'others', is: 'absent', withPlugin: true }]);
    expect(is(said.skills.rows)).toEqual({ same: 'same', survey: 'different' });
    expect(said.skills.rows.map(({ files, alike }) => [files.map(({ path, is: what, key }) => [path, what, key]), alike])).toEqual([[[['.env', 'absent', true], ['more', 'extra', false]], 1], [[['.env', 'different', true], ['SKILL.md', 'different', false]], 0]]);
    expect(is(said.instructions.rows)).toEqual({ 'CLAUDE.md': 'same', 'agents/reviewer.md': 'absent' });
    expect(said.connectors.rows.map(({ id, is: what, lacks, names, address }) => [id, what, lacks, names, address])).toEqual([['docs', 'different', false, ['X-Team'], false], ['root', 'different', true, [], false], ['tiles', 'absent', true, [], false]]);
    expect(said.settings.values).toEqual([{ id: 'permissions.defaultMode', is: 'different', here: 'auto', there: 'plan' }, { id: 'theme', is: 'same', here: 'dark', there: 'dark' }]);
    expect(said.settings.entries.map(({ is: what, entries }) => [what, entries])).toEqual([['same', ['Read(~/code/**)']], ['absent', ['Bash(gh pr *)', 'Bash(git push *)']], ['extra', ['Bash(ls)']]]);
    expect(said.settings.runs.map(({ id, is: what, file: script, lacks }) => [id, what, script, lacks])).toEqual([['hooks 0', 'different', 'different', false], ['statusLine 1', 'different', null, true]]);
    expect(said.settings.variables).toEqual([{ id: 'TILES', is: 'different', here: null, there: null }]);
    expect(is(said.maws.rows)).toEqual({ archiveDays: 'different', memoryLimit: 'beside' });
    // plugins 3, a skill, an agent, connectors 3, the mode, one line of rules, the hook's file, the status line, a variable, the days
    expect([said.differs, said.extra]).toEqual([14, 2]);
    const marks = JSON.stringify(here).match(/"mark":"[^"]+"/g)!.map((each) => each.slice(8, -1));
    expect(marks.some((mark) => JSON.stringify(said).includes(mark))).toBe(false);
  });

  it('takes what only the other one sets for a difference, and a file it couldn’t read for none and no sameness', async () => {
    const other = join(root, 'elsewhere', 'dev');
    const of = async (at: string, there: boolean) => {
      await file('.claude.json', { mcpServers: { a: { url: 'https://a.test', ...(there && { headers: { Authorization: 'x' } }) } } }, at);
      await file('.claude/settings.json', { hooks: { Stop: [{ hooks: [{ type: 'command', command: '~/.claude/hooks/x.sh' }] }] }, pluginConfigs: { 'p@m': { options: there ? { region: 'eu' } : {} } } }, at);
      await file('.claude/skills/survey/SKILL.md', there ? 'Use skill-reviewer first.' : 'Use skill-reviewer last.', at);
      await mkdir(join(at, '.claude/hooks'));
      await (there ? symlink('/etc/passwd', join(at, '.claude/hooks/x.sh')) : file('.claude/hooks/x.sh', 'x', at));
      return { look: await look({ at, plugins: () => Promise.resolve([row('p@m')]) }), maws: { ...nothing, rows: [{ key: 'pluginsOff', value: null, mark: there ? 'a' : 'b', compared: true }] } };
    };
    const said = beside(await of(home, false), await of(other, true));
    expect(said.connectors.rows).toMatchObject([{ is: 'different', names: ['Authorization'], sets: ['Authorization'] }]);
    expect(said.plugins.rows).toMatchObject([{ is: 'different', values: ['region'] }]);
    expect(said.skills.rows).toMatchObject([{ is: 'different' }]);
    expect(said.settings.runs).toMatchObject([{ is: 'unknown', file: 'unknown' }]);
    expect(said.maws.rows).toMatchObject([{ is: 'different', here: null }]);
  });

  it('tells of what both have what each runs, and of what it couldn’t see that it doesn’t know', async () => {
    const other = join(root, 'elsewhere', 'dev');
    await program('bin/node');
    const of = async (at: string, there: boolean) => {
      const line = there ? 'uvx line' : 'node ~/.claude/line.js';
      await file('.claude.json', { mcpServers: { tiles: there ? { command: 'uvx', args: ['tiles'] } : { command: 'node', args: ['tiles.js'] }, both: { command: 'gone' } } }, at);
      await file('.claude/settings.json', { statusLine: { type: 'command', command: line } }, at);
      await mkdir(join(at, '.claude/skills'));
      await mkdir(join(at, '.claude/rules'));
      if (!there) { await symlink('/etc', join(at, '.claude/skills/etc')); await symlink('/etc/passwd', join(at, '.claude/rules/list.md')); }
      return { look: await look({ at, plugins: () => Promise.resolve([row('v@m', { version: there ? null : '1.0.0' }), row('w@m', { version: null })]) }), maws: nothing };
    };
    const [here, there] = [await of(home, false), await of(other, true)];
    const said = beside(here, there);
    expect(said.connectors.rows).toMatchObject([{ id: 'both', is: 'same', lacks: false }, { id: 'tiles', is: 'different', here: { program: 'node' }, there: { program: 'uvx' }, lacks: true }]);
    expect(said.settings.runs).toMatchObject([{ is: 'different', here: { program: 'node', script: 'line.js' }, there: { program: 'uvx', script: null }, lacks: true }]);
    expect(said.plugins.rows).toMatchObject([{ id: 'v@m', is: 'unknown', why: { side: 'there', of: 'version' } }, { id: 'w@m', is: 'same', why: null }]);
    expect(said.skills.rows).toMatchObject([{ id: 'etc', is: 'unknown', there: false, why: { side: 'here', of: 'elsewhere' } }]);
    expect(said.instructions.rows).toMatchObject([{ id: 'rules/list.md', is: 'unknown', there: null, why: { side: 'here', of: 'elsewhere' } }]);
    const blind = { ...here, look: { ...here.look, plugins: { read: true, rows: here.look.plugins.rows.map((each) => ({ ...each, set: null })) } } };
    expect(beside(blind, here).plugins.rows).toMatchObject([{ is: 'unknown', why: { side: 'here', of: 'values' } }, { is: 'unknown' }]);
  });

  it('claims nothing of what one side couldn’t read', async () => {
    const other = join(root, 'elsewhere', 'dev');
    await setup(home, false);
    await setup(other, true);
    await file('.claude/settings.json', '{', other);
    const mine = { look: await look({ plugins: () => Promise.resolve([row('a@b')]) }), maws: nothing };
    const said = beside(mine, { look: await look({ at: other, plugins: () => Promise.reject(new Error('none')) }), maws: { ...nothing, read: false } });
    expect(said.plugins).toEqual({ read: { here: true, there: false }, rows: [] });
    expect(said.settings).toEqual({ read: { here: true, there: false }, values: [], entries: [], runs: [], variables: [] });
    expect(beside(mine, mine)).toMatchObject({ differs: 0, extra: 0 });
  });
});
