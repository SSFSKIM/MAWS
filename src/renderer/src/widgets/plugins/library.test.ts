// The library's model (P2-B execution document §5.4): which identities My items lists and where, the representative
// installation, and the view's search and filter, over hand-built rows shaped as the host answers
// them (M2's `here`/`coversHere` computed through realpaths, so plain booleans here).
import { describe, expect, it } from 'vitest';
import type { Marketplace } from '@shared/ipc/schema/marketplaces';
import type { InstalledPlugin, PluginManifestView } from '@shared/ipc/schema/plugins';
import { groupOfMarketplace, identitiesOf, manifestKeyOf, myItems, pluginsOfAll, representativeOf, type PluginIdentity } from './library';

const HERE = '/work/maws';
const NOW = Date.parse('2026-10-09T12:00:00');
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

const inst = (id: string, over: Partial<InstalledPlugin> = {}): InstalledPlugin => {
  const [name, marketplace] = id.split('@');
  return { id, name, marketplace, version: '1.0.0', scope: 'user', enabled: true, projectPath: null, installPath: `/cfg/plugins/cache/${marketplace}/${name}/1.0.0`, errors: [], notes: [], installedAt: null, lastUpdated: null, projectEnabled: false, here: false, coversHere: false, ...over };
};
const project = (id: string, projectPath: string, over: Partial<InstalledPlugin> = {}) => inst(id, { scope: 'project', projectPath, here: projectPath === HERE, coversHere: projectPath === HERE, ...over });
const market = (name: string, source: string, locator: string | null): Marketplace => ({ name, source, locator, installLocation: `/cfg/plugins/marketplaces/${name}`, ref: null });

const OFFICIAL = market('claude-plugins-official', 'github', 'anthropics/claude-plugins-official');
const COMMUNITY = market('claude-community', 'github', 'anthropics/claude-plugins-community');
const FORK = market('claude-plugins-official', 'github', 'someone/claude-plugins-official');
const MINE = market('doperpowers', 'directory', '/Users/me/doperpowers');
const MARKETS = [OFFICIAL, COMMUNITY, MINE];

const view = (key: PluginManifestView['key'], over: Partial<PluginManifestView> = {}): PluginManifestView => ({
  key,
  state: 'read',
  name: null,
  displayName: null,
  version: null,
  marketplaceVersion: null,
  description: null,
  author: null,
  license: null,
  keywords: [],
  components: { mcpServers: [], mcpBundles: 0, agents: [], hooks: [], hookModules: 0, monitors: [], lspServers: [], commands: [], skills: [] },
  partial: false,
  problems: [],
  ...over,
});
const keyOf = (p: InstalledPlugin) => ({ kind: 'installation' as const, id: p.id, scope: p.scope, projectPath: p.projectPath });
const NO_VIEWS = new Map<string, PluginManifestView>();
const ids = (identities: readonly PluginIdentity[]) => identities.map((i) => i.id);
const groupOf = (identities: readonly PluginIdentity[], id: string) => identities.find((i) => i.id === id)?.group;

describe('the library model: groups', () => {
  it('Anthropic & Partners is the official repository by repo or GitHub URL, and the built-in directory; never the community one or a fork', () => {
    expect(groupOfMarketplace('claude-plugins-official', [OFFICIAL])).toBe('anthropic');
    for (const locator of ['https://github.com/anthropics/claude-plugins-official', 'https://github.com/anthropics/claude-plugins-official.git']) {
      expect(groupOfMarketplace('claude-plugins-official', [market('claude-plugins-official', 'git', locator)])).toBe('anthropic');
    }
    expect(groupOfMarketplace('anthropic-plugin-directory', [])).toBe('anthropic'); // the engine lists no row for it
    expect(groupOfMarketplace('claude-community', [COMMUNITY])).toBe('added');
    expect(groupOfMarketplace('claude-plugins-official', [FORK])).toBe('added');
    expect(groupOfMarketplace('claude-plugins-official', [])).toBe('added'); // by its repository, never by a name alone
    expect(groupOfMarketplace('doperpowers', MARKETS)).toBe('added');
  });

  it('places each identity by Desktop’s priority: this project, created by you, synced, Anthropic, marketplaces you added', () => {
    const identities = identitiesOf(
      [
        inst('code-review@claude-plugins-official'),
        project('frontend-design@claude-plugins-official', HERE),
        project('doperpowers@doperpowers', '/work', { here: false, coversHere: true }), // a parent project covers this worktree
        inst('chatgpt-advisor@skills-dir'),
        inst('folder-thing@inline', { scope: 'session' }),
        inst('cloud@claude-ai', { scope: 'synced' }),
        inst('eli5@claude-community'),
        inst('ptc@doperpowers'),
      ],
      MARKETS,
      NO_VIEWS,
      null,
    );
    expect(groupOf(identities, 'code-review@claude-plugins-official')).toBe('anthropic');
    expect(groupOf(identities, 'frontend-design@claude-plugins-official')).toBe('here');
    expect(groupOf(identities, 'doperpowers@doperpowers')).toBe('here');
    expect(groupOf(identities, 'chatgpt-advisor@skills-dir')).toBe('yours');
    expect(groupOf(identities, 'folder-thing@inline')).toBe('yours');
    expect(groupOf(identities, 'cloud@claude-ai')).toBe('synced');
    expect(groupOf(identities, 'eli5@claude-community')).toBe('added');
    expect(groupOf(identities, 'ptc@doperpowers')).toBe('added');
  });

  it('a plugin this project enables whose records are only in sibling worktrees is in this project, read-only', () => {
    const [identity] = identitiesOf([project('supabase@claude-plugins-official', '/work/maws-wt-1', { projectEnabled: true, enabled: true }), project('supabase@claude-plugins-official', '/work/maws-wt-2', { projectEnabled: true, enabled: true })], MARKETS, NO_VIEWS, null);
    expect(identity.group).toBe('here');
    expect(identity.actionable).toEqual([]);
    expect(identity.enabledHere).toBe(true);
  });

  it('a plugin installed only for other projects and not enabled here is listed under no group; loaded here, it is listed', () => {
    const rows = [project('supabase@claude-plugins-official', '/work/other', { enabled: false })];
    expect(identitiesOf(rows, MARKETS, NO_VIEWS, null)[0].group).toBeNull();
    expect(identitiesOf(rows, MARKETS, NO_VIEWS, new Set(['supabase@claude-plugins-official']))[0].group).toBe('anthropic');
    // enabled here through a setting that is not the project's: still relevant, grouped by its marketplace
    expect(identitiesOf([project('supabase@claude-plugins-official', '/work/other', { enabled: true })], MARKETS, NO_VIEWS, null)[0].group).toBe('anthropic');
  });
});

describe('the library model: the representative installation', () => {
  it('prefers the narrowest installation here, then the user’s, then one covering here, then a pseudo-scope one, then the latest other', () => {
    const other = project('x@m', '/a', { lastUpdated: ago(9) });
    const latest = project('x@m', '/b', { lastUpdated: ago(1) });
    const covering = project('x@m', '/work', { here: false, coversHere: true });
    const pseudo = inst('x@m', { scope: 'session' });
    const user = inst('x@m');
    const shared = project('x@m', HERE);
    const local = inst('x@m', { scope: 'local', projectPath: HERE, here: true, coversHere: true });
    const all = [other, latest, covering, pseudo, user, shared, local];
    expect(representativeOf(all)).toBe(local);
    expect(representativeOf(all.filter((p) => p !== local))).toBe(shared);
    expect(representativeOf([other, latest, covering, pseudo, user])).toBe(user);
    expect(representativeOf([other, latest, covering, pseudo])).toBe(covering);
    expect(representativeOf([other, latest, pseudo])).toBe(pseudo);
    expect(representativeOf([other, latest])).toBe(latest);
  });
});

describe('the library model: pseudo-scope installations are never actionable', () => {
  it('a skills-directory plugin offers no change at user or project scope, even one here (U3 F1)', () => {
    const user = inst('chatgpt-advisor@skills-dir');
    const here = project('chatgpt-advisor@skills-dir', HERE);
    for (const installation of [user, here]) {
      const [identity] = identitiesOf([installation], MARKETS, NO_VIEWS, null);
      expect(identity.actionable).toEqual([]);
      expect(identity.group).toBe(installation.scope === 'project' ? 'here' : 'yours');
    }
  });
});

describe('the library model: the view', () => {
  const rows = [
    inst('code-review@claude-plugins-official', { lastUpdated: ago(2) }),
    project('frontend-design@claude-plugins-official', HERE, { lastUpdated: ago(20) }),
    inst('eli5@claude-community', { lastUpdated: ago(1), enabled: false }),
    inst('ptc@doperpowers', { lastUpdated: null }),
    inst('designer@doperpowers', { lastUpdated: ago(5) }),
    project('supabase@claude-plugins-official', '/work/other', { enabled: false, lastUpdated: ago(3) }),
  ];
  const manifests = new Map([[manifestKeyOf(keyOf(rows[2])), view(keyOf(rows[2]), { author: 'Kim', description: 'Explain like I am five' })]]);
  const identities = identitiesOf(rows, MARKETS, manifests, null);
  const base = { search: '', filter: 'all' as const, sort: 'updated' as const, loadedIds: null };

  it('lists the relevant groups in Desktop’s order, newest first within each, undated last, other projects left out', () => {
    expect(myItems(identities, base).map((g) => [g.group, ids(g.rows)])).toEqual([
      ['here', ['frontend-design@claude-plugins-official']],
      ['anthropic', ['code-review@claude-plugins-official']],
      ['added', ['eli5@claude-community', 'designer@doperpowers', 'ptc@doperpowers']],
    ]);
  });

  it('searches the display name, the id, the author and the description, ignoring case', () => {
    const found = (search: string) => myItems(identities, { ...base, search }).flatMap((g) => ids(g.rows));
    expect(found('FRONTEND design')).toEqual(['frontend-design@claude-plugins-official']);
    expect(found('@claude-community')).toEqual(['eli5@claude-community']);
    expect(found('kim')).toEqual(['eli5@claude-community']);
    expect(found('like i am')).toEqual(['eli5@claude-community']);
    expect(found('nothing like this')).toEqual([]);
  });

  it('filters by enabled, disabled, loaded in this session and other projects', () => {
    const shown = (filter: 'enabled' | 'disabled' | 'loaded' | 'otherProjects', loadedIds: ReadonlySet<string> | null = null) => myItems(identities, { ...base, filter, loadedIds }).map((g) => [g.group, ids(g.rows)]);
    expect(shown('disabled')).toEqual([['added', ['eli5@claude-community']]]);
    expect(shown('enabled').flatMap(([, r]) => r)).not.toContain('eli5@claude-community');
    expect(shown('loaded', new Set(['code-review@claude-plugins-official', 'agents-md@builtin']))).toEqual([['anthropic', ['code-review@claude-plugins-official']]]);
    expect(shown('loaded', null)).toEqual([]);
    expect(shown('otherProjects')).toEqual([['otherProjects', ['supabase@claude-plugins-official']]]);
  });
});

// UX wave U11c (docs/doperpowers/plans/2026-11-14-ux-wave-U11c-customize.md, §E): Customize's My items, All.
describe('the library model: All’s plugins', () => {
  const ids = identitiesOf(
    [
      inst('buoy-log@harbour', { lastUpdated: ago(1) }),
      inst('anchor-chart@harbour', { lastUpdated: ago(30), enabled: false }),
      project('keel-notes@harbour', '/work/elsewhere', { enabled: false }),
      project('quay-ledger@harbour', HERE, { lastUpdated: ago(2) }),
    ],
    [],
    new Map(),
    null,
  );

  it('lists every identity with an installation here or at user scope, by the name its row shows, whatever its group or date', () => {
    expect(pluginsOfAll(ids, '').map((identity) => identity.id)).toEqual(['anchor-chart@harbour', 'buoy-log@harbour', 'quay-ledger@harbour']);
  });
});
