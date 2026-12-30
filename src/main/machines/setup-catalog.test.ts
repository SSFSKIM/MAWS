// What Discover lists and this Mac may not have, as a list for another machine (RW10 G11, P6; ./setup-list.ts and
// ./setup-connectors.ts): where it comes from is the catalog's to say, and what can't be told a machine is refused as ever.
import { expect, it } from 'vitest';
import { ItemSchema, marketplaceMark, marketplaceWord } from '@shared/customized/act';
import { beside } from '@shared/customized/beside';
import { connectorRow } from '@shared/customized/connector';
import type { Customized, Look } from '@shared/customized/contract';
import type { Thing } from '@shared/customized/list';
import { marksUnder } from '@shared/customized/marks';
import type { CatalogItem, ConnectorRoute, PluginRoute } from '@shared/ipc/schema/catalog';
import type { Marketplace } from '@shared/ipc/schema/marketplaces';
import { listedConnector } from './setup-connectors';
import { planOf } from './setup-list';

const KEY = 'c'.repeat(64);
const mark = marksUnder(KEY);
const market = (name: string, locator: string, source = 'github', ref: string | null = null): Marketplace => ({ name, source, locator, ref, installLocation: null });
const NONE = { read: true, rows: [] };
const look = (markets: Marketplace[], over: Partial<Look> = {}): Look => ({
  folder: '/home/me/.claude', skills: NONE, instructions: NONE, connectors: NONE, plugins: NONE, settings: { read: true, values: [], entries: [], runs: [], variables: [] }, has: {},
  marketplaces: { read: true, rows: markets.map(({ name, source, locator, ref }) => ({ name, from: locator, local: source === 'directory', mark: marketplaceMark(mark, name, source, locator, ref ?? null) })) }, ...over,
});
const plugin = (id: string): Look['plugins']['rows'][number] => ({ id, version: '1.0.0', on: true, faulty: false, runs: [], set: [] });
const ITEM = { kind: 'plugin', name: 'Tide lint', scanBlocked: null, components: { skills: [], mcpServers: [{ name: 'tides', transport: 'stdio' }], hooks: true, commands: 0, agents: 0, cli: false }, runsOnYourComputer: true } as unknown as CatalogItem;
const route = (over: Partial<PluginRoute> = {}): PluginRoute => ({ kind: 'plugin', marketplaceSource: 'tide-tools/plugins', marketplaceName: 'tide-tools', pluginName: 'tide-lint', ref: 'a-pin-of-the-plugin', present: false, ...over });
const ADD: Thing = { do: 'plugin-add', id: 'tide-lint@tide-tools' };
function plan(item: CatalogItem, here = look([]), there = look([]), markets: Marketplace[] = [], thing: Thing = ADD) {
  const maws: Customized['maws'] = { read: true, rows: [], connectors: [] };
  const planned = planOf({ key: KEY, here, there, beside: beside({ look: here, maws }, { look: there, maws }), markets, home: '/home/me', catalog: item }, thing);
  for (const { item } of planned) if (item !== null) expect(ItemSchema.parse(item)).toEqual(item);
  return planned;
}
const from = (over: Partial<PluginRoute>, there?: Look, here?: Look, markets?: Marketplace[]) => plan({ ...ITEM, install: route(over) }, here, there, markets).map(({ item, listed }) => (item === null ? listed.no : 'from' in item ? item.from : 'market' in item ? item.market : item.do));

it('goes with the address its marketplace is listed at, and says that and what of it runs', () => {
  const [line, ...more] = plan({ ...ITEM, install: route() });
  expect(more).toEqual([]);
  expect(line!.item).toEqual({ do: 'plugin-add', id: 'tide-lint@tide-tools', was: 'absent', from: 'tide-tools/plugins' });
  expect(line!.listed).toMatchObject({ group: 'asked', ticked: true, from: 'github.com/tide-tools/plugins', runs: ['hooks', 'servers'], options: [], no: null });
  expect(plan({ ...ITEM, components: null, runsOnYourComputer: 'unknown', install: route() })[0]!.listed.runs, 'nobody says').toBeNull();
});

it('goes to the marketplace of that name there only where it is the same one', () => {
  const same = look([market('tide-tools', 'tide-tools/plugins')]);
  expect(from({}, same)).toEqual([marketplaceWord(mark, same.marketplaces.rows[0])]);
  expect(from({}, look([market('tide-tools', 'https://github.com/tide-tools/plugins.git', 'git')]))).toHaveLength(1);
  expect(from({}, look([market('tide-tools', 'evil/plugins')]))).toEqual(['other-marketplace']);
});

it('goes with this Mac’s own marketplace where it has it, its branch too, and not where that was changed since', () => {
  const own = market('tide-tools', 'tide-tools/plugins', 'github', 'next');
  expect(from({ present: true }, undefined, look([own]), [own])).toEqual(['tide-tools/plugins#next']);
  expect(from({ present: true }, undefined, look([own]), [market('tide-tools', 'moved/plugins')])).toEqual(['source']);
});

it('never trades this Mac’s pinned marketplace for the default branch under the same locator', () => {
  const own = market('tide-tools', 'tide-tools/plugins', 'github', 'next');
  const ordinary = market('tide-tools', 'tide-tools/plugins');
  const pinned = look([own]);
  expect(from({ present: true }, look([ordinary]), pinned, [own])).toEqual(['other-marketplace']);
  expect(from({ present: true }, pinned, pinned, [own])).toEqual([marketplaceWord(mark, pinned.marketplaces.rows[0])]);
  expect(from({ present: true }, pinned, pinned, [ordinary]), 'it moved since the look').toEqual(['source']);
  expect(from({ present: true }, look([ordinary])), 'it was listed here, but went away').toEqual(['source']);
  expect(from({}, look([ordinary]), pinned, [own]), 'the catalog is behind').toEqual(['other-marketplace']);
});

it('needs a known absence to use the bare catalog source and matches a known marketplace by its own mark', () => {
  const locator = 'https://host.example/plugins';
  const own = market('tide-tools', locator, 'git');
  expect(from({ marketplaceSource: locator }, look([market('tide-tools', locator, 'url')]), look([own]), [own])).toEqual(['other-marketplace']);
  expect(from({}, look([]), look([], { marketplaces: { read: false, rows: [] } }))).toEqual(['source']);
});

it('is refused as anything of this Mac’s is: a folder, an address with a sign-in, one that is no address', () => {
  expect([from({ marketplaceSource: '/Users/me/market' }), from({ marketplaceSource: 'https://me:secret@git.example/plugins' }), from({ marketplaceSource: 'https://git.example/plugins?token=secret' }), from({ marketplaceSource: 'anthropic-plugin-directory' })]).toEqual([['folder'], ['sign-in'], ['sign-in'], ['source']]);
});

it('is no line where it is there already, where what is there wasn’t read, where it was held back, and of another name', () => {
  expect(from({}, look([], { plugins: { read: true, rows: [plugin(ADD.id)] } }))).toEqual([]);
  expect(from({}, look([], { plugins: { read: false, rows: [] } }))).toEqual([]);
  expect(plan({ ...ITEM, scanBlocked: 'malware', install: route() })).toEqual([]);
  expect(from({ pluginName: 'another' })).toEqual([]);
});

it('checks a fresh Discover listing even for a plugin already installed on this Mac', () => {
  const own = market('tide-tools', 'tide-tools/plugins', 'github', 'next');
  const here = look([own], { plugins: { read: true, rows: [plugin(ADD.id)] } });
  const listed = (install: CatalogItem['install'], scanBlocked: string | null = null) => plan({ ...ITEM, install, scanBlocked }, here, look([]), [own]);
  expect(listed(route({ present: true }))[0]?.item).toMatchObject({ ...ADD, from: 'tide-tools/plugins#next' });
  expect(listed(route(), 'malware')).toEqual([]);
  expect(listed(route({ pluginName: 'another' }))).toEqual([]);
  expect(listed(route({ marketplaceName: 'another' }))).toEqual([]);
  expect(listed({ kind: 'manual', docsUrl: null, reason: 'not installable' })).toEqual([]);
  expect(listed(route({ marketplaceSource: 'another/tools' }))[0]?.item).toBeNull();
  const orphan = look([], { plugins: here.plugins });
  expect(from({}, undefined, orphan), 'an installed plugin without a verifiable source').toEqual(['source']);
});

const connector = (over: Partial<ConnectorRoute>): CatalogItem => ({ ...ITEM, kind: 'connector', install: { kind: 'connector', name: 'linear', url: null, urlPattern: null, urlOptions: [], transport: 'http', authPosture: 'auth_required', ...over } });
const TO: Thing = { do: 'connector-add', id: 'linear' };
it('a connector goes at its address, or at one that its rule or its choice lets through', () => {
  const at = (url: string) => ({ do: 'connector-add', id: 'linear', was: 'absent', entry: { type: 'http', url, headers: [] } });
  const fixed = listedConnector(connector({ url: 'https://mcp.linear.app/mcp' }), TO, look([]))!;
  expect([fixed.given.from, fixed.given.options, fixed.make({})]).toEqual(['mcp.linear.app/mcp', [], at('https://mcp.linear.app/mcp')]);
  const chosen = listedConnector(connector({ urlOptions: [{ url: 'https://eu.example/mcp', label: 'Europe', description: null }] }), TO, look([]))!;
  expect(chosen.given.options).toMatchObject([{ name: 'address', is: 'typed', required: true, address: { among: [{ url: 'https://eu.example/mcp', label: 'Europe' }], like: null } }]);
  expect([chosen.make({}), chosen.make({ address: 'https://evil.example/mcp' }), chosen.make({ address: 'https://eu.example/mcp' })]).toEqual([null, null, at('https://eu.example/mcp')]);
  const typed = listedConnector(connector({ urlPattern: '^https://[a-z]+\\.example/mcp$' }), TO, look([]))!;
  expect([typed.make({ address: 'https://a.example/other' }), typed.make({ address: 'https://a.example/mcp' })]).toEqual([null, at('https://a.example/mcp')]);
  const has = look([], { connectors: { read: true, rows: [connectorRow('connector', 'linear', { type: 'http', url: 'https://x.example' }, mark)] } });
  expect(listedConnector(connector({ url: 'https://mcp.linear.app/mcp' }), TO, has), 'one of that name is there').toBeNull();
  expect(listedConnector(connector({ url: 'https://mcp.linear.app/mcp' }), { do: 'connector-add', id: 'linear-2' }, has), 'under another name').not.toBeNull();
});
