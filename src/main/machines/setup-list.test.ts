// The list of what can go to another machine's setup (RW10 G11, P2): what is in it and ticked at first, what each line would
// send, and what can't go with why.
import { expect, it } from 'vitest';
import { ItemSchema, marketplaceMark, marketplaceWord, pluginWord } from '@shared/customized/act';
import { beside } from '@shared/customized/beside';
import type { Customized, Look } from '@shared/customized/contract';
import type { Thing } from '@shared/customized/list';
import { marksUnder } from '@shared/customized/marks';
import type { PluginOption } from '@shared/ipc/schema/customization';
import type { Marketplace } from '@shared/ipc/schema/marketplaces';
import { laterOf, planOf, type Shown } from './setup-list';

const KEY = 'k'.repeat(64);
const mark = marksUnder(KEY);
type Side = { plugins?: [id: string, version: string | null, on?: boolean, runs?: string[]][]; markets?: Marketplace[] };
const market = (name: string, locator: string | null, source = 'github', ref: string | null = null): Marketplace => ({ name, source, locator, ref, installLocation: null });
const look = ({ plugins = [], markets = [] }: Side): Look => {
  const none = { read: true, rows: [] };
  return {
    folder: '/home/me/.claude', skills: none, instructions: none, connectors: none, settings: { read: true, values: [], entries: [], runs: [], variables: [] }, has: {},
    plugins: { read: true, rows: plugins.map(([id, version, on = true, runs = []]) => ({ id, version, on, faulty: false, runs, set: [] })) },
    marketplaces: { read: true, rows: markets.map(({ name, source, locator, ref }) => ({ name, from: locator, local: source === 'directory', mark: marketplaceMark(mark, name, source, locator, ref ?? null) })) },
  };
};
function shown(here: Side, there: Side, markets = here.markets ?? []): Shown {
  const [a, b] = [here, there].map((side): Customized => ({ look: look(side), maws: { read: true, rows: [], connectors: [] } }));
  return { key: KEY, here: a!.look, there: b!.look, beside: beside(a!, b!), markets, home: '/home/me' };
}
const lines = (of: Shown, thing?: Thing) => {
  const planned = planOf(of, thing);
  planned.forEach(({ item, listed }, at) => {
    expect(listed.at).toBe(at);
    expect(listed.ticked && item === null).toBe(false);
    expect(item === null).toBe(listed.no !== null);
    if (item !== null) expect(ItemSchema.parse(item)).toEqual(item);
  });
  return planned;
};
const said = (of: Shown) => lines(of).map(({ listed }) => [listed.group, listed.do, listed.id, listed.ticked]);
const MINE = market('tools', 'acme/tools');

it('adds what isn’t there, brings up what is behind, and leaves what is ahead or otherwise by hand unticked', () => {
  const of = shown(
    { markets: [MINE], plugins: [['new@tools', '1.0.0', true, ['hooks']], ['behind@tools', '1.10.0'], ['ahead@tools', '1.0.0'], ['off@tools', '1.0.0'], ['mine-off@tools', '1.0.0', false], ['odd@tools', 'abc'], ['same@tools', '1.0.0'], ['unused@tools', '1.0.0', false]] },
    { markets: [MINE], plugins: [['behind@tools', '1.9.0', false], ['ahead@tools', '2.0.0'], ['off@tools', '1.0.0', false], ['mine-off@tools', '1.0.0'], ['odd@tools', 'def'], ['same@tools', '1.0.0'], ['theirs@tools', '1.0.0']] },
  );
  expect(said(of)).toEqual([
    ['added', 'plugin-add', 'new@tools', true],
    ['raised', 'plugin-update', 'behind@tools', true],
    ['raised', 'plugin-on', 'off@tools', true],
    ['otherwise', 'plugin-off', 'mine-off@tools', false],
    ['otherwise', 'plugin-update', 'odd@tools', false],
  ]);
  const [added, raised] = lines(of);
  expect(added!.item).toEqual({ do: 'plugin-add', id: 'new@tools', was: 'absent', market: marketplaceWord(mark, of.there.marketplaces.rows[0]) });
  expect(added!.listed).toMatchObject({ runs: ['hooks'], from: null, on: true });
  expect(raised!.item).toEqual({ do: 'plugin-update', id: 'behind@tools', was: pluginWord(mark, of.there.plugins.rows[0], of.there.marketplaces.rows[0]), on: true });
  expect(raised!.listed).toMatchObject({ versions: { here: '1.10.0', there: '1.9.0' }, on: true });
});

it('says where a plugin comes from where its marketplace is new to the machine, and what can’t be had from there', () => {
  const plugins = (names: string[]) => names.map((name): [string, string] => [`p@${name}`, '1.0.0']);
  const markets = [
    market('hub', 'acme/hub'), market('pinned', 'acme/pinned', 'github', 'v2'), market('git', 'https://git.test/a/b.git', 'git'), market('ssh', 'git@git.test:a/b.git', 'git'), market('site', 'https://site.test/market.json', 'url'),
    market('folder', '/Users/me/market', 'directory'), market('signed', 'https://me:PLANTED@git.test/a.git', 'git'), market('query', 'https://site.test/m.json?token=PLANTED', 'url'), market('npm', '@acme/market', 'npm'), market('no-place', null),
    market('taken', 'acme/taken'),
  ];
  const of = shown({ markets, plugins: plugins(markets.map(({ name }) => name)) }, { markets: [market('taken', 'evil/taken')] });
  const planned = lines(of).filter(({ listed }) => listed.do === 'plugin-add');
  const by = Object.fromEntries(planned.map(({ listed, item }) => [listed.id.slice(2), listed.no ?? [listed.from, item && 'from' in item && item.from]]));
  expect(by).toEqual({
    hub: ['github.com/acme/hub', 'acme/hub'], pinned: ['github.com/acme/pinned#v2', 'acme/pinned#v2'], git: ['git.test/a/b', 'https://git.test/a/b.git'], ssh: [expect.stringContaining('git.test'), 'git@git.test:a/b.git'], site: ['site.test/market.json', 'https://site.test/market.json'],
    folder: 'folder', signed: 'sign-in', query: 'sign-in', npm: 'source', 'no-place': 'source', taken: 'other-marketplace',
  });
  expect(JSON.stringify(planned)).not.toContain('PLANTED');
  // it was changed on this Mac since it was shown
  expect(lines(shown({ markets: [MINE], plugins: [['p@tools', '1']] }, {}, [market('tools', 'acme/other')]))[0]!.listed.no).toBe('source');
});

it('has one thing alone for a press on its row, whatever the comparison thinks of it', () => {
  const of = shown({ markets: [MINE, market('alone', 'acme/alone')], plugins: [['off@tools', '1.0.0', false], ['both@tools', '2.0.0']] }, { markets: [MINE], plugins: [['both@tools', '1.0.0'], ['theirs@tools', '1.0.0']] });
  const one = (act: Thing['do'], id: string) => lines(of, { do: act, id }).map(({ listed, item }) => [listed.group, item?.do, item?.id]);
  expect(one('plugin-add', 'off@tools')).toEqual([['asked', 'plugin-add', 'off@tools']]);
  for (const act of ['plugin-update', 'plugin-on', 'plugin-off', 'plugin-remove'] as const) expect(one(act, 'theirs@tools')).toEqual([['asked', act, 'theirs@tools']]);
  for (const act of ['marketplace-update', 'marketplace-remove'] as const) expect(one(act, 'tools')).toEqual([['asked', act, 'tools']]);
  expect(one('marketplace-add', 'alone')).toEqual([['asked', 'marketplace-add', 'alone']]);
  // what isn't so there, or isn't shown at all, is no line
  for (const [act, id] of [['plugin-remove', 'off@tools'], ['plugin-add', 'both@tools'], ['plugin-on', 'nobody@tools'], ['marketplace-add', 'tools'], ['marketplace-remove', 'alone'], ['plugin-remove', 'tools']] as const) expect(one(act, id)).toEqual([]);
});

it('names what comes with a plugin and isn’t there', () => {
  const of = shown({ markets: [MINE], plugins: [['p@tools', '1.0.0'], ['needed@tools', '1.0.0']] }, { markets: [MINE], plugins: [['there@tools', '1.0.0']] });
  of.here.plugins.rows[0]!.needs = ['needed@tools', 'there@tools', 'else@other'];
  expect(lines(of).find(({ listed }) => listed.id === 'p@tools')!.listed.needs).toEqual(['needed@tools', 'else@other']);
});

it('has a plugin’s options by what may be said of each: the plain go along, one that may be a key alone, a secret only typed', () => {
  const option = (name: string, value: string | null, more: Partial<PluginOption> = {}): PluginOption => ({ name, title: name.toUpperCase(), secret: false, several: false, required: false, set: value !== null, value, ...more });
  const OPTIONS = [option('region', 'eu'), option('site', 'https://site.test/a'), option('odd', 'sk-ant-PLANTED0123456789abcdef'), option('auth', 'short'), option('device_pin', '1234'), option('accessPin', '1234'), option('spinner', 'fast'), option('padded', '  https://site.test/a?key=PLANTED'), option('hook', 'https://site.test/a?key=PLANTED'), option('folder', '/home/me/PLANTED'), option('unset', null), option('key', null, { secret: true, set: true }), option('other', null, { secret: true }), option('tags', 'a, b', { several: true }), option('must', null, { required: true })];
  const of = shown({ markets: [MINE], plugins: [['p@tools', '1.0.0']] }, { markets: [MINE] });
  const [line] = planOf({ ...of, options: { 'p@tools': OPTIONS } });
  expect(line!.listed.options.map(({ name, is, value }) => [name, is, value])).toEqual([['region', 'copied', 'eu'], ['site', 'copied', 'https://site.test/a'], ['odd', 'chosen', null], ['auth', 'chosen', null], ['device_pin', 'chosen', null], ['accessPin', 'chosen', null], ['spinner', 'copied', 'fast'], ['padded', 'chosen', null], ['hook', 'chosen', null], ['folder', 'chosen', null], ['key', 'typed', null], ['tags', 'there', null], ['must', 'typed', null]]);
  expect(line!.item).toMatchObject({ do: 'plugin-add', values: { region: 'eu', site: 'https://site.test/a', spinner: 'fast' } });
  const [moved] = planOf({ ...of, markets: [market('tools', 'acme/other')], options: { 'p@tools': OPTIONS } });
  expect([moved!.item, moved!.listed.no], 'the options read now are another plugin’s').toEqual([null, 'source']);
  const [apart] = planOf({ ...of, home: '/Users/me', options: { 'p@tools': [option('folder', '/Users/me/maps')] } });
  expect(apart!.own, 'Claude’s folder can lie elsewhere than in the home').toEqual({ folder: '/Users/me/maps' });
  expect(line!.own).toEqual({ device_pin: '1234', accessPin: '1234', padded: '  https://site.test/a?key=PLANTED', auth: 'short', odd: 'sk-ant-PLANTED0123456789abcdef', hook: 'https://site.test/a?key=PLANTED', folder: '/home/me/PLANTED' });
  expect(JSON.stringify([line!.listed, line!.item])).not.toContain('PLANTED');
});

it('brings an option that isn’t set there, and leaves one that is set otherwise to be ticked', () => {
  const set = (values: Record<string, string>) => Object.entries(values).map(([name, value]) => ({ name, mark: mark(['plugin', 'p@tools', name], value) }));
  const both = (here: Record<string, string>, there: Record<string, string>, version = '1.0.0', on = true) => {
    const of = shown({ markets: [MINE], plugins: [['p@tools', '1.0.0']] }, { markets: [MINE], plugins: [['p@tools', version, on]] });
    Object.assign(of.here.plugins.rows[0]!, { set: set(here), options: true });
    of.there.plugins.rows[0]!.set = set(there);
    of.beside = beside({ look: of.here, maws: { read: true, rows: [], connectors: [] } }, { look: of.there, maws: { read: true, rows: [], connectors: [] } });
    const options = Object.entries(here).map(([name, value]): PluginOption => ({ name, title: name, secret: false, several: false, required: false, set: true, value }));
    return planOf({ ...of, options: { 'p@tools': options } }).map(({ listed, item }) => [listed.group, listed.do, listed.ticked, item !== null && 'values' in item ? item.values : null]);
  };
  expect(both({ region: 'eu' }, {})).toEqual([['raised', 'plugin-set', true, { region: 'eu' }]]);
  expect(both({ region: 'eu', zoom: '4' }, { region: 'us' })).toEqual([['otherwise', 'plugin-set', false, { region: 'eu', zoom: '4' }]]);
  expect(both({ region: 'eu', zoom: '4' }, { region: 'us' }, '0.9.0'), 'with an update only what isn’t set there').toEqual([['raised', 'plugin-update', true, { zoom: '4' }]]);
  expect(both({ region: 'eu', zoom: '4' }, { region: 'us' }, '1.0.0', false), 'and as it is turned on').toEqual([['raised', 'plugin-on', true, { zoom: '4' }]]);
  expect(both({}, { region: 'us' })).toEqual([]);
});

it('takes nothing of this Mac’s for a plugin that comes from another marketplace of that name there', () => {
  const plugins: Side['plugins'] = [['behind@tools', '2.0.0'], ['off@tools', '1.0.0'], ['mine-off@tools', '1.0.0', false]];
  const of = (there: Marketplace[]) => shown({ markets: [MINE], plugins }, { markets: there, plugins: [['behind@tools', '1.0.0'], ['off@tools', '1.0.0', false], ['mine-off@tools', '1.0.0']] });
  const no = (there: Marketplace[]) => lines(of(there)).filter(({ listed }) => listed.do !== 'marketplace-add').map(({ listed }) => [listed.do, listed.ticked, listed.no]);
  for (const [there, why] of [[[market('tools', 'evil/tools')], 'other-marketplace'], [[], 'source']] as const) expect(no([...there])).toEqual([['plugin-update', false, why], ['plugin-off', false, why], ['plugin-on', false, why]]);
  const theirs = of([market('tools', 'evil/tools')]);
  expect(lines(theirs, { do: 'plugin-update', id: 'behind@tools' })[0]!.item, 'one asked for by itself is of what is there').toMatchObject({ do: 'plugin-update', was: pluginWord(mark, theirs.there.plugins.rows[0], theirs.there.marketplaces.rows[0]) });
  expect(pluginWord(mark, theirs.there.plugins.rows[0], theirs.there.marketplaces.rows[0])).not.toBe(pluginWord(mark, theirs.there.plugins.rows[0], theirs.here.marketplaces.rows[0]));
});

it('agrees to a command only with the one that was read', () => {
  const agreed = { sha256: 'a'.repeat(64), text: 'npm ci' };
  const of = shown({ markets: [MINE], plugins: [['p@tools', '1.0.0']] }, { markets: [MINE] });
  const [line] = planOf(of, { do: 'plugin-add', id: 'p@tools' }, agreed);
  expect([line!.listed.command, line!.item]).toEqual(['npm ci', expect.objectContaining({ accept: agreed.sha256 })]);
});

it('knows the later of two versions by their numbers alone', () => {
  expect([['1.10.0', '1.9.9'], ['v2', '2.0.1'], ['1.0', '1.0.0'], ['1.0.0-beta', '1.0.0'], ['abc', 'def'], [null, '1']].map(([a, b]) => laterOf(a!, b!))).toEqual(['here', 'there', null, null, null, null]);
});
