// One item of a list from another machine, over a scripted Claude Code (test/support/plugin-cli-script.js).
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { EndSchema, marketplaceWord, pluginWord, type Item } from '@shared/customized/act';
import { marksUnder } from '@shared/customized/marks';
import { commandLine } from '@shared/plugins/cli';
import type { StubPlugin, StubState } from '../../../test/support/plugin-cli-stub';
import { marketplacesOf, mutationOutcome, pluginRowsOf } from '../plugins/cli-result';
import { Applying, type ApplyDeps } from './apply';
import { lookAtPlugins } from './look';

const { run } = createRequire(__filename)('../../../test/support/plugin-cli-script.js') as { run(argv: string[], state: StubState, ctx: { cwd: string; configHome: string }): { stdout: string; stderr: string; code: number; state: StubState } };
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

const claude = (argv: string[]) => {
  const out = run(argv, state, { cwd: home, configHome: join(home, '.claude') });
  state = out.state;
  return out;
};
const deps = (over: Partial<ApplyDeps> = {}): ApplyDeps => ({
  captureEnv: () => Promise.resolve({ HOME: home, PATH: '/usr/bin' }), platform: 'linux', manifests: () => Promise.resolve([]),
  plugins: () => Promise.resolve(pluginRowsOf(claude(['plugin', 'list', '--json']).stdout)),
  marketplaces: () => Promise.resolve(marketplacesOf(claude(['plugin', 'marketplace', 'list', '--json']).stdout)),
  binary: () => Promise.resolve({ ok: true, path: '/bin/claude', version: '2.1.337', testedVersion: '2.1.337', error: null }),
  one: async (action, input, _cwd, _binary, check, ref) => {
    ref('op');
    meanwhile();
    const refused = await check();
    if (refused !== null) return refused;
    const argv = commandLine(action, input);
    ran.push(argv.slice(1).join(' '));
    return mutationOutcome(claude(argv));
  },
  cancel: () => true, reloadAll: () => {}, ...over,
});
/** The words of what is there now, as a look would have them. */
const shown = async () => {
  const now = await lookAtPlugins(KEY, deps());
  return { plugin: (id: string) => pluginWord(mark, now.plugins.find((row) => row.id === id)), marketplace: (name: string) => marketplaceWord(mark, now.marketplaces.find((row) => row.name === name)) };
};
const act = async (item: Item, over: Partial<ApplyDeps> = {}) => EndSchema.parse(await new Applying(deps(over)).one('op 0', KEY, item));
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
  let applying!: Applying;
  const one: ApplyDeps['one'] = (_action, _input, _cwd, _binary, _check, ref) => {
    ref('op');
    expect(applying.stop('another')).toBe(false);
    expect(applying.stop('op 0')).toBe(true);
    return Promise.resolve({ ok: false, error: { code: 'cancelled', message: '', failureCode: null, shownCommand: null } });
  };
  applying = new Applying(deps({ one, cancel: (opId) => cancelled.push(opId) > 0 }));
  expect(await applying.one('op 0', KEY, add('sketch-kit@tide-tools', 'tide-tools/plugins'))).toEqual({ is: 'stopped' });
  expect(cancelled).toEqual(['op']);
  expect(applying.stop('op 0')).toBe(false);
});
