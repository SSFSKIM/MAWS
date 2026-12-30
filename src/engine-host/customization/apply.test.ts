// One item of a list from another machine, over a scripted Claude Code (test/support/plugin-cli-script.js).
import { writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EndSchema, marketplaceWord, pluginWord, type PluginItem as Item } from '@shared/customized/act';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { marksUnder } from '@shared/customized/marks';
import { commandLine, configureLine, optionsLine } from '@shared/plugins/cli';
import type { StubPlugin, StubState } from '../../../test/support/plugin-cli-stub';
import { configureOutcome, marketplacesOf, mutationOutcome, optionsOf, pluginRowsOf } from '../plugins/cli-result';
import { Applying, type ApplyDeps } from './apply';
import { lookAtPlugins } from './look';

const { run } = createRequire(__filename)('../../../test/support/plugin-cli-script.js') as { run(argv: string[], state: StubState, ctx: { cwd: string; configHome: string; input?: string | undefined }): { stdout: string; stderr: string; code: number; state: StubState } };
const KEY = 'a'.repeat(64);
const mark = marksUnder(KEY);
const plugin = (name: string, version = '1.0.0', more: Partial<StubPlugin> = {}): StubPlugin => ({ name, version, description: null, ...more });
const has = (id: string, version = '1.0.0', enabled = true) => ({ id, version, scope: 'user' as const, enabled, projectPath: null });

let home: string;
let state: StubState;
let ran: string[];
let meanwhile: () => void; // what somebody does in a terminal there while the item waits for its turn
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'maws-apply-'));
  await mkdir(join(home, '.claude'));
  await writeFile(join(home, '.claude/settings.json'), '{}');
  state = { marketplaces: [{ name: 'tide-tools', source: 'github', repo: 'tide-tools/plugins', plugins: [plugin('code-review', '1.4.0'), plugin('sketch-kit'), plugin('needy', '1.0.0', { dependencies: ['sketch-kit'] })] }], installed: [has('code-review@tide-tools', '1.2.0')], fail: {} };
  ran = [];
  meanwhile = () => {};
});
afterEach(() => rm(home, { recursive: true, force: true }));

const claude = (argv: string[], input?: string) => {
  const out = run(argv, state, { cwd: home, configHome: join(home, '.claude'), input });
  state = out.state;
  return out;
};
const claudeAdds = (from: string) => (claude(commandLine('marketplace-add', { source: from, scope: 'user' })), state);
const deps = (over: Partial<ApplyDeps> = {}): ApplyDeps => ({
  captureEnv: () => Promise.resolve({ HOME: home, PATH: '/usr/bin' }), platform: 'linux', manifests: () => Promise.resolve([]),
  plugins: () => Promise.resolve(pluginRowsOf(claude(['plugin', 'list', '--json']).stdout)),
  marketplaces: () => Promise.resolve(marketplacesOf(claude(['plugin', 'marketplace', 'list', '--json']).stdout)),
  binary: () => Promise.resolve({ ok: true, path: '/bin/claude', version: '2.1.337', testedVersion: '2.1.337', error: null }),
  mcp: () => Promise.reject(new Error('no connector here')), // ./connectors.test.ts
  one: async (action, input, _cwd, _binary, check, ref) => {
    ref('op');
    meanwhile();
    const refused = await check();
    if (refused !== null) return refused;
    const argv = commandLine(action, input);
    ran.push(argv.slice(1).join(' '));
    return mutationOutcome(claude(argv));
  },
  configure: async (id, values, _cwd, _binary, check, ref) => {
    ref('op');
    meanwhile();
    const refused = await check();
    if (refused !== null) return refused;
    ran.push(configureLine(id).slice(1).join(' '));
    return configureOutcome(claude(configureLine(id), JSON.stringify(values)));
  },
  options: (id) => Promise.resolve(optionsOf(claude(optionsLine(id)))),
  cancel: () => true, reloadAll: () => {}, ...over,
});
/** The words of what is there now, as a look would have them. */
const shown = async () => {
  const now = await lookAtPlugins(KEY, deps());
  return { plugin: (id: string) => pluginWord(mark, now.plugins.find((row) => row.id === id), now.marketplaces.find((row) => row.name === id.slice(id.indexOf('@') + 1))), marketplace: (name: string) => marketplaceWord(mark, now.marketplaces.find((row) => row.name === name)) };
};
const asked = () => ({ key: KEY, folder: join(home, '.claude') });
const act = async (item: Item, over: Partial<ApplyDeps> = {}) => EndSchema.parse(await new Applying(deps(over)).one('op 0', asked(), item));
const add = (id: string, from: string, accept?: string): Item => ({ do: 'plugin-add', id, was: 'absent', from, ...(accept !== undefined && { accept }) });

it('adds, updates, turns off and on, and removes, each once: said again it is already so', async () => {
  const id = 'code-review@tide-tools';
  expect(await act(add('sketch-kit@tide-tools', 'tide-tools/plugins'))).toEqual({ is: 'done' });
  expect(await act(add('sketch-kit@tide-tools', 'tide-tools/plugins'))).toEqual({ is: 'already' });
  expect(await act({ do: 'plugin-update', id, was: (await shown()).plugin(id) })).toEqual({ is: 'done' });
  expect(state.installed[0]!.version).toBe('1.4.0');
  expect(await act({ do: 'plugin-off', id, was: (await shown()).plugin(id) })).toEqual({ is: 'done' });
  expect(await act({ do: 'plugin-off', id, was: (await shown()).plugin(id) })).toEqual({ is: 'already' });
  expect(await act({ do: 'plugin-on', id, was: (await shown()).plugin(id) })).toEqual({ is: 'done' });
  expect(await act({ do: 'plugin-remove', id, was: (await shown()).plugin(id) })).toEqual({ is: 'done' });
  expect(state.installed.map((row) => row.id)).toEqual(['sketch-kit@tide-tools']);
  expect(ran).toHaveLength(5);
});

it('brings the marketplace a plugin needs, and installs nothing from another one of that name', async () => {
  // the scripted one adds an empty marketplace, so what is in it comes with the add here
  const one: ApplyDeps['one'] = async (action, input, ...rest) => {
    const said = await deps().one(action, input, ...rest);
    if (action === 'marketplace-add') state.marketplaces.find(({ name }) => name === 'cartographers')?.plugins.push(plugin('map-review'));
    return said;
  };
  expect(await act(add('map-review@cartographers', 'atlas/cartographers'), { one })).toEqual({ is: 'done' });
  expect(ran).toEqual(['marketplace add atlas/cartographers --scope user --json', 'install map-review@cartographers --scope user --json']);
  ran = [];
  expect(await act(add('sketch-kit@tide-tools', 'someone-else/plugins'))).toEqual({ is: 'refused', why: 'other-marketplace' });
  expect(await act(add('sketch-kit@tide-tools', 'https://github.com/tide-tools/plugins.git'))).toEqual({ is: 'done' }); // the same repository, named otherwise
  expect(ran).toHaveLength(1);
});

it('goes by the marketplace as it was shown there, and brings one by itself', async () => {
  const market = (await shown()).marketplace('tide-tools');
  const item: Item = { do: 'plugin-add', id: 'sketch-kit@tide-tools', was: 'absent', market };
  meanwhile = () => { state.marketplaces[0] = { ...state.marketplaces[0]!, repo: 'someone-else/plugins' } as never; };
  expect(await act(item)).toEqual({ is: 'changed' });
  expect(ran).toEqual([]);
  meanwhile = () => {};
  expect(await act({ do: 'marketplace-add', id: 'cartographers', was: 'absent', from: 'atlas/cartographers' })).toEqual({ is: 'done' });
  expect(await act({ do: 'marketplace-add', id: 'cartographers', was: 'absent', from: 'atlas/cartographers' })).toEqual({ is: 'already' });
  expect(await act({ do: 'marketplace-add', id: 'cartographers', was: 'absent', from: 'another/cartographers' })).toEqual({ is: 'refused', why: 'other-marketplace' });
  expect(await act({ do: 'marketplace-add', id: 'maps', was: 'absent', from: 'atlas/other-name' })).toEqual({ is: 'refused', why: 'other-marketplace' });
  expect(state.marketplaces.map(({ name }) => name)).toEqual(['tide-tools', 'cartographers']);
});

it('updates one that is off there and turns it on in the same item', async () => {
  const id = 'code-review@tide-tools';
  state.installed[0]!.enabled = false;
  expect(await act({ do: 'plugin-update', id, was: (await shown()).plugin(id), on: true })).toEqual({ is: 'done' });
  expect(state.installed[0]).toMatchObject({ version: '1.4.0', enabled: true });
});

it('takes a marketplace away again that calls itself otherwise than it was shown', async () => {
  expect(await act(add('map-review@cartographers', 'atlas/other-name'))).toEqual({ is: 'refused', why: 'other-marketplace' });
  expect(state.marketplaces.map(({ name }) => name)).toEqual(['tide-tools']);
  expect(await act(add('map-review@cartographers', 'elsewhere/tide-tools'))).toEqual({ is: 'refused', why: 'other-marketplace' }); // one that was there stays
  expect(state.marketplaces.map(({ name }) => name)).toEqual(['tide-tools']);
});

it('leaves what isn’t as it was shown, before the item and between it and its turn', async () => {
  const id = 'code-review@tide-tools';
  const was = (await shown()).plugin(id);
  meanwhile = () => { state.installed[0]!.version = '1.3.0'; };
  expect(await act({ do: 'plugin-remove', id, was })).toEqual({ is: 'changed' });
  meanwhile = () => {};
  expect(await act({ do: 'plugin-update', id, was })).toEqual({ is: 'changed' });
  meanwhile = () => { state.installed.push(has('sketch-kit@tide-tools', '1.0.0', false)); };
  expect(await act(add('sketch-kit@tide-tools', 'tide-tools/plugins'))).toEqual({ is: 'changed' }); // there meanwhile, and off
  expect(ran).toEqual([]);
});

it('removes a marketplace only once none of its plugins is there', async () => {
  const remove = async (): Promise<Item> => ({ do: 'marketplace-remove', id: 'tide-tools', was: (await shown()).marketplace('tide-tools') });
  expect(await act(await remove())).toEqual({ is: 'refused', why: 'needed' });
  state.installed = [{ ...has('code-review@tide-tools'), scope: 'project', projectPath: '/a/project' }];
  expect(await act(await remove())).toEqual({ is: 'refused', why: 'needed' }); // Claude Code would take a project's too
  state.installed = [];
  expect(await act(await remove())).toEqual({ is: 'done' });
});

it('says why in a word of its own, and passes on nothing Claude Code printed but the command to agree to', async () => {
  const why = async (failureCode: string, message: string) => {
    state.fail = { install: { failureCode, message } };
    return act(add('sketch-kit@tide-tools', 'tide-tools/plugins'));
  };
  expect(await why('install_failed', 'could not write PLANTED to the configuration')).toEqual({ is: 'refused', why: 'claude' });
  expect(await why('policy_blocked', 'blocked by managed settings')).toEqual({ is: 'refused', why: 'org' });
  expect(await why('clone_failed', 'git@github.com: Permission denied (publickey).')).toEqual({ is: 'refused', why: 'no-access' });
  state.fail = {};
  expect(await act(add('nowhere@tide-tools', 'tide-tools/plugins'))).toEqual({ is: 'refused', why: 'no-plugin' });
  const command = { sha256: 'c'.repeat(64), command: ['npm', 'ci'] };
  state.fail = { install: { failureCode: 'command_source_refused', message: 'runs a command', shownCommand: command } };
  expect(await act(add('sketch-kit@tide-tools', 'tide-tools/plugins'))).toEqual({ is: 'asks', command: { sha256: command.sha256, text: 'npm ci' } });
  expect(await act(add('sketch-kit@tide-tools', 'tide-tools/plugins', command.sha256))).toEqual({ is: 'done' });
  expect(await act(add('needy@tide-tools', 'tide-tools/plugins'), { binary: () => Promise.resolve({ ok: false, path: '/x', version: null, testedVersion: '', error: 'none' }) })).toEqual({ is: 'refused', why: 'no-claude' });
});

it('is stopped where it is, and only by who asked for it', async () => {
  const cancelled: string[] = [];
  let applying: Applying | null = null;
  const one: ApplyDeps['one'] = (_action, _input, _cwd, _binary, _check, ref) => {
    ref('op');
    expect(applying!.stop('another')).toBe(false);
    expect(applying!.stop('op 0')).toBe(true);
    return Promise.resolve({ ok: false, error: { code: 'cancelled', message: '', failureCode: null, shownCommand: null } });
  };
  applying = new Applying(deps({ one, cancel: (opId) => cancelled.push(opId) > 0 }));
  expect(await applying.one('op 0', asked(), add('sketch-kit@tide-tools', 'tide-tools/plugins'))).toEqual({ is: 'stopped' });
  expect(cancelled).toEqual(['op']);
  expect(applying!.stop('op 0')).toBe(false);
});

it('sets a plugin’s options once it is there, says when they weren’t taken, and quotes nothing', async () => {
  const userConfig = { region: { type: 'string', title: 'Region' }, zoom: { type: 'number', title: 'Zoom' }, key: { type: 'string', title: 'API key', sensitive: true, required: true }, tags: { type: 'string', title: 'Tags', multiple: true } };
  const [market] = state.marketplaces;
  market!.plugins.push(plugin('maps', '1.0.0', { userConfig }));
  const add = async (values?: Record<string, string>): Promise<Item> => ({ do: 'plugin-add', id: 'maps@tide-tools', was: 'absent', market: (await shown()).marketplace('tide-tools'), ...(values && { values }) });
    expect(await act(await add({ region: 'eu', key: 'PLANTED-key' }))).toEqual({ is: 'done' });
  expect(state.options).toEqual({ 'maps@tide-tools': { region: 'eu', key: 'PLANTED-key' } });
  expect(ran).toEqual(['install maps@tide-tools --scope user --json', 'configure maps@tide-tools --values-stdin --json']);
  expect(await deps().options('maps@tide-tools', home)).toEqual([
    { name: 'region', title: 'Region', secret: false, several: false, required: false, set: true, value: 'eu' }, { name: 'zoom', title: 'Zoom', secret: false, several: false, required: false, set: false, value: null },
    { name: 'key', title: 'API key', secret: true, several: false, required: true, set: true, value: null }, { name: 'tags', title: 'Tags', secret: false, several: true, required: false, set: false, value: null },
  ]);
  const set = async (values: Record<string, string>, was?: string): Promise<Item> => ({ do: 'plugin-set', id: 'maps@tide-tools', was: was ?? (await shown()).plugin('maps@tide-tools'), values });
  expect(await act(await set({ zoom: '4' }))).toEqual({ is: 'done' });
  expect(await act(await set({ zoom: 'PLANTED-word' }))).toEqual({ is: 'refused', why: 'values' });
  const was = (await shown()).plugin('maps@tide-tools');
  meanwhile = () => void (state.installed.find(({ id }) => id === 'maps@tide-tools')!.version = '1.1.0');
  expect(await act(await set({ zoom: '5' }, was)), 'another by the time it is its turn').toEqual({ is: 'changed' });
  expect(state.options!['maps@tide-tools']!.zoom).toBe('4');
  meanwhile = () => {};
  state.installed = state.installed.filter(({ id }) => id !== 'maps@tide-tools');
  expect(await act(await add({ nobody: 'x' })), 'it is there without them').toEqual({ is: 'done', unset: true });
});

describe('what somebody does there in between', () => {
  const id = 'code-review@tide-tools';
  /** `then` runs once `verb` has. */
  const after = (verb: string, then: () => void): Partial<ApplyDeps> => ({ one: async (action, ...rest) => { const said = await deps().one(action, ...rest); if (action === verb) then(); return said; } });
  const elsewhere = () => void (state.marketplaces[0] = { ...state.marketplaces[0]!, repo: 'someone-else/plugins' } as never);

  it('Claude’s folder is another one: nothing is done in it', async () => {
    const was = (await shown()).plugin(id);
    expect(await new Applying(deps()).one('op 0', { key: KEY, folder: '/elsewhere/.claude' }, { do: 'plugin-off', id, was })).toEqual({ is: 'changed' });
    expect(ran).toEqual([]);
  });

  it('its marketplace became another of that name: what is asked of the old one is left', async () => {
    const was = (await shown()).plugin(id);
    elsewhere();
    expect(await act({ do: 'plugin-update', id, was })).toEqual({ is: 'changed' });
    expect(ran).toEqual([]);
  });

  it('a marketplace that came under another name stays once a plugin is installed from it', async () => {
    const used = after('marketplace-add', () => { meanwhile = () => void (state.installed = [...state.installed.filter((row) => !row.id.endsWith('@other-name')), { ...has('p@other-name'), scope: 'project', projectPath: '/a/project' }]); });
    expect(await act(add('map-review@cartographers', 'atlas/other-name'), used)).toEqual({ is: 'refused', why: 'other-marketplace', part: true });
    expect(state.marketplaces.map(({ name }) => name)).toEqual(['tide-tools', 'other-name']);
    expect(ran).toHaveLength(1);
  });

  it('a marketplace of the other name that somebody added before its turn stays', async () => {
    meanwhile = () => { meanwhile = () => {}; state = claudeAdds('atlas/other-name'); };
    expect(await act(add('map-review@cartographers', 'atlas/other-name'))).toEqual({ is: 'refused', why: 'other-marketplace' });
    expect(state.marketplaces.map(({ name }) => name)).toEqual(['tide-tools', 'other-name']);
  });

  it('a plugin that was replaced after its update isn’t turned on, and that part of it was done is said', async () => {
    state.installed[0]!.enabled = false;
    const was = (await shown()).plugin(id);
    expect(await act({ do: 'plugin-update', id, was, on: true }, after('update', elsewhere))).toEqual({ is: 'changed', part: true });
    expect(state.installed[0]).toMatchObject({ version: '1.4.0', enabled: false });
  });

  it('one that is turned on is given what it lacks in the same item', async () => {
    state.marketplaces[0]!.plugins[0] = plugin('code-review', state.installed[0]!.version!, { userConfig: { region: { type: 'string', title: 'Region' } } });
    state.installed[0]!.enabled = false;
    expect(await act({ do: 'plugin-on', id, was: (await shown()).plugin(id), values: { region: 'eu' } })).toEqual({ is: 'done' });
    expect([state.installed[0]!.enabled, state.options?.[id]]).toEqual([true, { region: 'eu' }]);
  });

  it('an option that was set there meanwhile stays', async () => {
    state.marketplaces[0]!.plugins[0] = plugin('code-review', '1.4.0', { userConfig: { region: { type: 'string', title: 'Region' } } });
    const was = (await shown()).plugin(id);
    const settings = (region: string) => writeFileSync(join(home, '.claude/settings.json'), JSON.stringify({ pluginConfigs: { [id]: { options: { region } } } }));
    expect(await act({ do: 'plugin-update', id, was, values: { region: 'eu' } }, after('update', () => settings('theirs')))).toEqual({ is: 'done', unset: true });
    expect(ran).toHaveLength(1);
  });
});

describe('an option of a new plugin', () => {
  const id = 'maps@tide-tools';
  const item = async (): Promise<Item> => ({ do: 'plugin-add', id, was: 'absent', market: (await shown()).marketplace('tide-tools'), values: { key: 'mine' } });
  beforeEach(() => void state.marketplaces[0]!.plugins.push(plugin('maps', '1.0.0', { userConfig: { region: { type: 'string', title: 'Region' }, key: { type: 'string', title: 'Key', sensitive: true } } })));
  const configured = (over: Partial<ApplyDeps> = {}, then = () => {}) => ({ ...over, configure: ((...args) => { then(); return deps(over).configure(...args); }) as ApplyDeps['configure'] });
  it('that somebody set while it waited for its turn stays, a secret too', async () => {
    expect(await act(await item(), configured({}, () => void (state.options = { [id]: { key: 'theirs' } })))).toEqual({ is: 'done', unset: true });
    expect(state.options![id]).toEqual({ key: 'theirs' });
  });
  it('isn’t written where Claude Code can’t say what is set', async () => {
    expect(await act(await item(), configured({ options: () => Promise.reject(new Error('older')) }))).toEqual({ is: 'done', unset: true });
    expect(ran).toEqual([`install ${id} --scope user --json`]);
  });
  it('isn’t given to another version than the one that was installed', async () => {
    expect(await act(await item(), configured({}, () => void (state.installed.find((row) => row.id === id)!.version = '2.0.0')))).toEqual({ is: 'changed', part: true });
    expect(ran).toHaveLength(1);
  });
});

it('sets the options of a plugin that came with another meanwhile, where it has none of them yet', async () => {
  state.marketplaces[0]!.plugins.push(plugin('maps', '1.0.0', { userConfig: { region: { type: 'string', title: 'Region' }, key: { type: 'string', title: 'Key', sensitive: true } } }));
  state.installed.push(has('maps@tide-tools'));
  const item = async (values: Record<string, string>): Promise<Item> => ({ do: 'plugin-add', id: 'maps@tide-tools', was: 'absent', market: (await shown()).marketplace('tide-tools'), values });
  expect(await act(await item({ key: 'PLANTED' }))).toEqual({ is: 'done' });
  expect(await act(await item({ key: 'another' })), 'a secret that is set there isn’t written over').toEqual({ is: 'already', unset: true });
  expect(state.options!['maps@tide-tools']).toEqual({ key: 'PLANTED' });
});

it('says that there was nothing newer, and still does the rest of the item', async () => {
  const id = 'code-review@tide-tools';
  state.installed[0] = has(id, '1.4.0', false);
  const update = async (on?: true): Promise<Item> => ({ do: 'plugin-update', id, was: (await shown()).plugin(id), ...(on && { on }) });
  expect(await act(await update())).toEqual({ is: 'refused', why: 'no-newer' });
  expect(await act(await update(true))).toEqual({ is: 'refused', why: 'no-newer', part: true });
  expect(state.installed[0]!.enabled).toBe(true);
});
