// The detail's model (P2-B execution document §5.7): the scope chips and the default one, Update's offer, What's
// inside's summary and the unread notice, over hand-built rows and views shaped as the host answers them.
import { describe, expect, it } from 'vitest';
import type { InstalledPlugin, PluginManifestView } from '@shared/ipc/schema/plugins';
import { chipLabel, chipsOf, insideSummary, unreadNotice, updateOffer } from './detail';
import { identitiesOf } from './library';

const HERE = '/work/maws';
const inst = (id: string, over: Partial<InstalledPlugin> = {}): InstalledPlugin => {
  const [name, marketplace] = id.split('@');
  return { id, name, marketplace, version: '1.0.0', scope: 'user', enabled: true, projectPath: null, installPath: `/cfg/plugins/cache/${marketplace}/${name}/1.0.0`, errors: [], notes: [], installedAt: null, lastUpdated: null, projectEnabled: false, here: false, coversHere: false, ...over };
};
const project = (id: string, projectPath: string, over: Partial<InstalledPlugin> = {}) => inst(id, { scope: 'project', projectPath, here: projectPath === HERE, coversHere: projectPath === HERE, ...over });
const identity = (installations: InstalledPlugin[]) => identitiesOf(installations, [], new Map(), null)[0];

const EMPTY: PluginManifestView['components'] = { mcpServers: [], mcpBundles: 0, agents: [], hooks: [], hookModules: 0, monitors: [], lspServers: [], commands: [], skills: [] };
const item = (name: string, description: string | null = null) => ({ name, description });

describe('the detail: scope chips', () => {
  it('one chip per installation here, the user’s, one covering here and a pseudo-scope one, in that order; the rest as one chip of other projects', () => {
    const p = 'doperpowers@doperpowers';
    const chips = chipsOf(
      identity([
        project(p, '/work/elsewhere'),
        inst(p),
        project(p, '/work', { coversHere: true }), // a parent project of this worktree
        project(p, HERE, { scope: 'local' }),
        project(p, HERE),
        project(p, '/work/third'),
        inst(p, { scope: 'synced' }),
      ]),
    );
    expect(chips.chips.map((c) => [c.kind, chipLabel(c), c.actionable])).toEqual([
      ['local', 'This project · only you', true],
      ['project', 'This project', true],
      ['user', 'User', true],
      ['covering', 'work', false],
      ['synced', 'Synced', false],
    ]);
    expect(chips.others.map((o) => o.projectPath)).toEqual(['/work/elsewhere', '/work/third']);
    expect(chips.defaultKey).toBe(chips.chips[0].key); // the representative installation: the narrowest here
  });
});

describe('the detail: Update', () => {
  it('names the marketplace’s version when it differs, and is disabled as On latest version only on an equal pair', () => {
    expect(updateOffer('1.0.0', '1.1.0')).toEqual({ available: true, latest: false, title: 'Update to 1.1.0' });
    expect(updateOffer(null, '1.1.0')).toEqual({ available: true, latest: false, title: 'Update to 1.1.0' });
    expect(updateOffer('1.1.0', '1.1.0')).toEqual({ available: false, latest: true, title: 'On latest version' });
    expect(updateOffer('1.1.0', null)).toEqual({ available: false, latest: false, title: 'Update' });
    expect(updateOffer('unknown', null)).toEqual({ available: false, latest: false, title: 'Update' });
    expect(updateOffer('unknown', 'unknown')).toEqual({ available: false, latest: false, title: 'Update' }); // "unknown" is no version
  });
});

describe('the detail: What’s inside', () => {
  const components: PluginManifestView['components'] = {
    ...EMPTY,
    skills: [item('frontend-design', 'Distinctive interfaces'), item('review'), item('ship'), item('polish'), item('audit')],
    commands: [item('deploy', 'Ships it')],
    hooks: [
      { event: 'PostToolUse', matcher: 'Write' },
      { event: 'PostToolUse', matcher: 'Edit' },
      { event: 'SessionStart', matcher: null },
    ],
    hookModules: 1,
    mcpServers: [{ name: 'supabase', transport: 'http' }],
    mcpBundles: 1,
    lspServers: [{ name: 'pyright' }],
  };

  it('summarises each non-empty kind in Desktop’s order with up to three names and how many more', () => {
    expect(insideSummary(components)).toEqual([
      { kind: 'mcpServers', count: 2, names: ['supabase'], more: 1 },
      { kind: 'hooks', count: 4, names: ['PostToolUse', 'SessionStart'], more: 0 }, // events once each, a module counted
      { kind: 'lspServers', count: 1, names: ['pyright'], more: 0 },
      { kind: 'commands', count: 1, names: ['deploy'], more: 0 },
      { kind: 'skills', count: 5, names: ['frontend-design', 'review', 'ship'], more: 2 },
    ]);
    expect(insideSummary(EMPTY)).toEqual([]);
  });
});

// P2-F W-V (L134): the detail's "Couldn't read this plugin's details." is this plugin's, never another's or a batch's
describe('the detail: the unread notice', () => {
  const ref = { kind: 'installation' as const, id: 'p@m', scope: 'user', projectPath: null };
  const viewOf = (state: PluginManifestView['state']): PluginManifestView => ({
    key: ref,
    state,
    name: null,
    displayName: null,
    version: null,
    marketplaceVersion: null,
    description: null,
    author: null,
    license: null,
    keywords: [],
    components: EMPTY,
    partial: false,
    problems: [],
  });

  it('says nothing for a plugin whose view was read, or is missing, whatever the batch’s error; nor while the read runs', () => {
    expect(unreadNotice(viewOf('read'), { error: 'plugins.manifest unanswered after 10 s' })).toBeNull();
    expect(unreadNotice(viewOf('missing'), { error: 'plugins.manifest unanswered after 10 s' })).toBeNull();
    expect(unreadNotice(null, { error: null })).toBeNull();
  });
});
