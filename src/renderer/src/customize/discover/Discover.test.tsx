// P4-AGG M3: Customize's Discover over a scripted `catalog.*` and plugin CLI (the Discover spec, M3 and acceptance 1 to 7
// on the renderer's side; the e2e group proves them against the real engine): See all filters by its shelf with a
// removable chip; a search shows results; + opens the install sheet with the add step for a marketplace the engine lacks,
// the contents and the runs-code warning, and runs the add, then the install only once the add succeeded; a failed
// install leaves the marketplace added and offers its removal; an operation outlives the page it was asked on.
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CommandName, EventName, PreloadBridge } from '@shared/ipc/schema';
import type { CatalogHome, CatalogItem, CatalogPage, CatalogQueryInput } from '@shared/ipc/schema/catalog';
import type { PluginsOperationEvent } from '@shared/ipc/schema/plugins';
import { useLibraryStore } from '../../widgets/plugins/library-store';
import { mountCustomize } from '../../test-support/customize-page';
import { useLayout } from '../../stores/layout';
import { useCustomizePage } from '../page';
import { connectCatalogEvents } from './read';
import { NO_CHOICES, useDiscoverStore } from './store';
import { item } from './test-items';
import type { ProjectId } from '@shared/graph/ids';
import { project as projectRecord } from '../../../../../test/support/builders';
import { beside } from '@shared/customized/beside';
import { twoSetups } from '../../../../../test/support/customized';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { useLooks } from '../../machine/beside/looks';
import { useMachines } from '../../stores/machines';
import { ipc } from '../../ipc/client';
import { useSessions } from '../../stores/sessions';
import { forgetKeptOperations } from '../../widgets/plugins/operation';
import { useCustomizeProject } from '../open';

const HOME = '/tmp/discover/config';
const BINARY = '/opt/claude/2.1.309';
const PROJECT = '/tmp/discover/project-a';

const TEST_ROUTE = { kind: 'plugin', marketplaceSource: '/tmp/discover/maws-discover-test', marketplaceName: 'maws-discover-test', ref: null, present: false } as const;
const hooked = item({
  id: 'local:/tmp/discover/maws-discover-test#plugins/hooked',
  name: 'hooked',
  publisher: 'MAWS e2e hooks',
  ownership: 'added',
  components: { skills: [], mcpServers: [], hooks: true, commands: 0, agents: 0, cli: false },
  runsOnYourComputer: true,
  install: { ...TEST_ROUTE, pluginName: 'hooked' },
  sources: ['test:maws-discover-test'],
});
const skillsOnly = item({
  id: 'local:/tmp/discover/maws-discover-test#plugins/skills-only',
  name: 'skills-only',
  publisher: 'MAWS e2e skills',
  ownership: 'added',
  components: { skills: ['greet', 'summarize-diff'], mcpServers: [], hooks: false, commands: 0, agents: 0, cli: false },
  install: { ...TEST_ROUTE, pluginName: 'skills-only' },
});
const frontend = item({ installs: 1_266_133, reviewTier: 'anthropic', iconUrl: 'https://api.anthropic.com/api/directory/plugin-icons/cdec906b4f0651042cc7ecc57e40bfb3a39ced821a7382e32f8223f721fbfa24/256.png' });
const mystery = item({ id: 'https://github.com/x/mystery#', name: 'mystery', ownership: 'community', components: null, runsOnYourComputer: 'unknown', install: { kind: 'plugin', marketplaceSource: 'anthropics/claude-plugins-community', marketplaceName: 'claude-community', pluginName: 'mystery', ref: null, present: true } });
const installedHere = item({ id: 'https://github.com/anthropics/claude-plugins-official#plugins/code-review', name: 'code-review', installed: 'here', install: { kind: 'plugin', marketplaceSource: 'anthropics/claude-plugins-official', marketplaceName: 'claude-plugins-official', pluginName: 'code-review', ref: null, present: true } });

let catalog: CatalogItem[];
let calls: { name: string; input: unknown }[];
let listeners: Map<string, Set<(payload: unknown) => void>>;
let outcome: (name: CommandName, input: unknown) => PluginsOperationEvent['outcome'];
let opSeq: number;
let pageSize: number | null; // catalog.query's page, or every item at once
let restartOnCursor: boolean;
let held: Map<string, () => void>; // operations whose completion a test releases
let holding: Set<CommandName>;
let iconAnswer: (url: string) => string | null; // catalog.icon's data URL for a URL
let installedToo: { id: string; name: string; marketplace: string }[]; // installations plugins.list answers besides code-review

const emit = (name: EventName, payload: unknown) => listeners.get(name)?.forEach((listener) => listener(payload));

function homeOf(): CatalogHome {
  const now = (i: CatalogItem) => catalog.find((c) => c.id === i.id) ?? i; // the shelves as the catalog reads now
  return {
    featured: now(frontend),
    shelves: [
      { key: 'added', kind: 'added', title: 'Your sources', items: [hooked, skillsOnly].map(now), total: 2 },
      { key: 'seed:claude-plugins-official', kind: 'source', title: 'Anthropic official plugins', items: [frontend, installedHere].map(now), total: 2 },
    ],
    categories: [{ value: 'code', title: 'Code', total: 2 }],
    total: catalog.length,
  };
}

function query(input: CatalogQueryInput): CatalogPage {
  const needle = (input.text ?? '').toLowerCase();
  const items = catalog.filter((i) => (needle === '' || i.name.includes(needle)) && (input.source !== 'added' || i.ownership === 'added') && (input.tab !== 'skills' || (i.components?.skills.length ?? 0) > 0));
  if (pageSize === null) return { items, nextCursor: null, total: items.length, restarted: false };
  const cursor = input.cursor ?? null;
  if (cursor !== null && restartOnCursor) {
    restartOnCursor = false; // the catalog changed under the cursor: main says the list restarts
    return { items: [], nextCursor: null, total: items.length, restarted: true };
  }
  const from = cursor === null ? 0 : Number(cursor);
  return { items: items.slice(from, from + pageSize), nextCursor: from + pageSize < items.length ? String(from + pageSize) : null, total: items.length, restarted: false };
}

function answer(name: CommandName, input: unknown): unknown {
  switch (name) {
    case 'catalog.home':
      return homeOf();
    case 'catalog.query':
      return query(input as CatalogQueryInput);
    case 'catalog.item':
      return catalog.find((i) => i.id === (input as { id: string }).id);
    case 'catalog.sources':
      return [
        { key: 'directory:plugins', label: 'Anthropic’s directory: plugins', fetchedAt: null, state: 'unavailable', dropped: 0 },
        { key: 'plugin-details', label: 'Install counts (official plugins)', fetchedAt: new Date(Date.now() - 3 * 3600_000).toISOString(), state: 'fresh', dropped: 2 },
      ];
    case 'catalog.icon':
      return { dataUrl: iconAnswer((input as { url: string }).url) };
    case 'catalog.pluginIcons':
      return { icons: (input as { plugins: { id: string }[] }).plugins.map(({ id }) => ({ id, iconUrl: null })) };
    case 'catalog.refresh':
      return answer('catalog.sources', {});
    case 'plugins.env':
      return { binary: BINARY, binaryError: null, configHome: HOME, globalConfig: `${HOME}/.claude.json` };
    case 'plugins.list':
      return { plugins: [{ id: 'code-review@claude-plugins-official', name: 'code-review', marketplace: 'claude-plugins-official' }, ...installedToo].map((p) => ({ ...p, version: '1.0.0', scope: 'user', enabled: true, projectPath: null, installPath: `${HOME}/plugins/cache/x`, errors: [], notes: [], installedAt: null, lastUpdated: null, here: false, coversHere: true, projectEnabled: true })) };
    case 'marketplaces.list':
      return { marketplaces: [] };
    case 'plugins.manifest':
      return { manifests: [] };
    case 'customization.inventory':
      return { skills: [], servers: [], warnings: [], serversRead: true };
    case 'marketplaces.add':
    case 'plugins.install':
    case 'marketplaces.remove': {
      const opId = `op-${++opSeq}`;
      const done = () => emit('plugins.operation', { opId, action: name === 'plugins.install' ? 'install' : name === 'marketplaces.add' ? 'marketplace-add' : 'marketplace-remove', target: 'x', phase: 'done', outcome: outcome(name, input) });
      if (holding.has(name)) held.set(name, done);
      else queueMicrotask(done);
      return { opId };
    }
    case 'customization.beside':
      return { is: 'read', at: new Date().toISOString(), beside: beside(twoSetups(Date.now()).here, twoSetups(Date.now()).there) };
    case 'customization.list':
      return { is: 'list', question: 'q1', things: [{ ...(input as { of: object }).of, at: 0, group: 'asked', ticked: true, from: '/srv/maws-discover-test', runs: ['hooks'], needs: [], options: [], starts: null, lacks: null, versions: null, on: false, command: null, no: null }] };
    case 'customization.change':
      return { is: 'sent', op: 'sent-op' };
    case 'customization.changing':
      return null;
    default:
      throw new Error(`unscripted ${name}`);
  }
}

beforeEach(() => {
  catalog = [frontend, hooked, skillsOnly, mystery, installedHere];
  calls = [];
  listeners = new Map();
  opSeq = 0;
  pageSize = null;
  restartOnCursor = false;
  held = new Map();
  holding = new Set();
  installedToo = [];
  iconAnswer = (url) => (url.includes('plugin-icons') ? 'data:image/png;base64,iVBORw0KGgo=' : null);
  outcome = () => ({ ok: true, result: { message: 'done' } });
  // P5 O6 M2: main's side, installed as `window.maws`; the page reaches it through `ipc`
  const bridge: PreloadBridge = {
    localMachine: TEST_MACHINE,
    invoke: (async (name: CommandName, input: unknown) => {
      calls.push({ name, input });
      try {
        return { ok: true, value: answer(name, input) };
      } catch (error) {
        return { ok: false, error: { code: 'invalid_input', message: (error as Error).message } };
      }
    }) as PreloadBridge['invoke'],
    on: ((name: string, listener: (payload: unknown) => void) => {
      const set = listeners.get(name) ?? new Set();
      listeners.set(name, set);
      set.add(listener);
      return () => void set.delete(listener);
    }) as PreloadBridge['on'],
    pathForFile: () => '',
  };
  window.maws = bridge;
});
afterEach(() => {
  cleanup();
  disconnect?.();
  disconnect = null;
  useLibraryStore.setState(useLibraryStore.getInitialState());
  useDiscoverStore.setState({ plugins: NO_CHOICES, skills: NO_CHOICES });
  useSessions.setState({ projects: new Map() });
  useMachines.setState({ roster: 'unread', machines: new Map() });
  useLooks.setState(useLooks.getInitialState(), true);
  useCustomizeProject.setState({ projectId: undefined }, true);
  useCustomizePage.setState({ search: '' });
  useLayout.setState({ destination: null });
  forgetKeptOperations();
  delete (window as { maws?: PreloadBridge }).maws;
});

// A client with the window's catalog.changed listener (App.tsx's connectCatalogEvents), as the app has.
let disconnect: (() => void) | null = null;
const client = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  disconnect?.();
  disconnect = connectCatalogEvents(ipc, qc);
  return qc;
};
// UX wave U11c: Customize's page on the project's folder, My items with Plugins chosen
const mountPlugins = () => {
  useCustomizeProject.setState({ projectId: null, directory: PROJECT }, true);
  return mountCustomize({ view: 'mine', show: 'plugins' }, client());
};
const head = () => document.querySelector<HTMLElement>('[data-customize-header]')!;
const press = (name: string) => fireEvent.click(within(head()).getByRole('radio', { name }));
const discover = async () => {
  press('Discover');
  await screen.findByRole('region', { name: 'Featured' });
};
const card = (id: string) => document.querySelector<HTMLElement>(`[data-shelf] [data-catalog-card="${CSS.escape(id)}"]`)!;
const sheet = () => document.querySelector<HTMLElement>('[data-plugins-sheet]')!;
// The sheet offers its commands, behind Details, once plugins.env answered (the owner's ruling, 2026-10-25).
const resolved = () => waitFor(() => expect(sheet().querySelector('[data-plugins-details]')).toBeTruthy());
const openDetails = () => {
  const details = sheet().querySelector<HTMLElement>('[data-plugins-details]')!;
  if (details.getAttribute('aria-expanded') === 'false') fireEvent.click(details);
};
const argvShown = (attribute: 'data-plugins-argv' | 'data-plugins-add-argv' = 'data-plugins-argv') => {
  openDetails();
  return JSON.parse(sheet().querySelector(`[${attribute}]`)!.getAttribute(attribute)!) as string[];
};
// The element, once it is there (waitFor retries only a callback that throws).
const found = (selector: string) =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`no ${selector}`);
    return el;
  });
const invoked = (name: string) => calls.filter((c) => c.name === name).map((c) => c.input);

describe('Customize › Discover, Show: Plugins', () => {
  it('See all filters to its shelf with a removable chip; a search lists results', async () => {
    mountPlugins();
    await discover();
    fireEvent.click(screen.getByRole('button', { name: 'See all of Your sources' }));
    await waitFor(() => expect(invoked('catalog.query').at(-1)).toMatchObject({ source: 'added' }));
    expect(await screen.findByRole('heading', { name: '2 results' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter Your sources' }));
    await screen.findByRole('region', { name: 'Featured' });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search all sources' }), { target: { value: 'myst' } });
    expect(await screen.findByRole('heading', { name: '1 result' })).toBeTruthy();
    expect(document.querySelector(`[data-catalog-grid] [data-catalog-card="${CSS.escape(mystery.id)}"]`)!.textContent).toContain('Contents shown after install');
  });

  it('a page whose cursor the catalog outgrew starts the list again from the top, and says so', async () => {
    pageSize = 2;
    restartOnCursor = true;
    mountPlugins();
    await discover();
    const all = await found('[data-discover-home] [data-catalog-results]');
    const shown = () => all.querySelectorAll('[data-catalog-grid] [data-catalog-card]').length;
    await waitFor(() => expect(shown()).toBe(2));
    fireEvent.click(within(all).getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(restartOnCursor).toBe(false)); // main answered the cursor with its restart
    await waitFor(() => expect(shown()).toBe(2));
    expect(within(all).queryByText(/catalog changed/)).toBeNull(); // the word cut (G281): the list restarts without a notice
    fireEvent.click(within(all).getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(shown()).toBe(4));
    expect(invoked('catalog.query').filter((input) => (input as CatalogQueryInput).cursor === null)).toHaveLength(2); // the first page, asked again
  });

  it('+ on a plugin whose marketplace the engine lacks: the sheet adds it, then installs, naming the hook that runs code', async () => {
    mountPlugins();
    await discover();
    fireEvent.click(within(card(hooked.id)).getByRole('button', { name: 'Add hooked' }));
    await resolved();
    expect(sheet().querySelector('[data-catalog-summary]')!.textContent).toBe('Adds the marketplace maws-discover-test (user) and installs hooked');
    expect(sheet().querySelector('[data-plugins-add-argv]')).toBeNull(); // both commands behind a closed Details
    expect(sheet().querySelector('[data-plugins-argv]')).toBeNull();
    expect(argvShown('data-plugins-add-argv')).toEqual(['plugin', 'marketplace', 'add', '/tmp/discover/maws-discover-test', '--scope', 'user', '--json']);
    expect(argvShown()).toEqual(['plugin', 'install', 'hooked@maws-discover-test', '--scope', 'user', '--json']);
    expect(sheet().querySelector('[data-runs-code]')!.textContent).toBe('Includes components that run code on your computer: hooks.');
    expect(sheet().querySelector('[data-catalog-contents]')!.textContent).toBe('Comes with: hooks');
    // the scope applies to both steps
    fireEvent.click(within(sheet()).getByRole('radio', { name: 'Project' }));
    expect(sheet().querySelector('[data-catalog-summary]')!.textContent).toBe('Adds the marketplace maws-discover-test (project) and installs hooked');
    expect(argvShown('data-plugins-add-argv')).toContain('project');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Install' }));
    await waitFor(() => expect(invoked('plugins.install')).toHaveLength(1));
    expect(invoked('marketplaces.add')).toEqual([{ cwd: PROJECT, binary: BINARY, source: '/tmp/discover/maws-discover-test', scope: 'project' }]);
    expect(invoked('plugins.install')).toEqual([{ cwd: PROJECT, binary: BINARY, plugin: 'hooked@maws-discover-test', scope: 'project' }]);
    expect(calls.findIndex((c) => c.name === 'marketplaces.add')).toBeLessThan(calls.findIndex((c) => c.name === 'plugins.install'));
  });

  // RW10 G11 P6
  it('with another machine of the person’s, its page says whether that has it, and the sheet adds it to both, each told by itself', async () => {
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'studio', local: false, state: 'up', since: '', generation: 1, bound: 'owner', setupChannel: 1, owner: true, mine: true, rights: ['machine-admin'], capabilities: ['rl2.machine-customized', 'rl2.machine-customize'], build: '1' }]);
    mountPlugins();
    await discover();
    fireEvent.click(within(card(hooked.id)).getByRole('button', { name: 'Add hooked' }));
    await resolved();
    expect(invoked('customization.beside')).toEqual([]);
    fireEvent.click(within(sheet()).getByRole('checkbox', { name: /^studio/ }));
    await waitFor(() => expect(sheet().querySelector('[data-on-line]')!.textContent).toContain('/srv/maws-discover-test'));
    expect(invoked('customization.list')).toEqual([expect.objectContaining({ machine: OTHER_MACHINE, of: { do: 'plugin-add', id: 'hooked@maws-discover-test' }, catalog: hooked.id })]);
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Add to 2 machines' }));
    await waitFor(() => expect(document.querySelector('[data-sent-to="This Mac"]')!.textContent).toBe('This Macadded'));
    expect(invoked('plugins.install')).toHaveLength(1);
    expect(invoked('customization.change')).toEqual([{ machine: OTHER_MACHINE, question: 'q1', ticked: [0] }]);
    expect(document.querySelector('[data-sent-to="studio"]')!.textContent).toContain('isn’t known');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(within(card(frontend.id)).getAllByRole('button')[0]!);
    expect((await found('[data-on-machine="studio"]')).textContent).toContain('the same');
  });

  it('a failed add installs nothing; a failed install after the add says the marketplace stays and offers its removal', async () => {
    outcome = (name) => (name === 'marketplaces.add' ? { ok: false, error: { code: 'cli_failed', message: 'no such directory', failureCode: null, shownCommand: null } } : { ok: true, result: {} });
    mountPlugins();
    await discover();
    fireEvent.click(within(card(hooked.id)).getByRole('button', { name: 'Add hooked' }));
    await resolved();
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Install' }));
    await waitFor(() => expect(card(hooked.id).textContent).toContain('no such directory'));
    expect(invoked('plugins.install')).toEqual([]);

    outcome = (name) => (name === 'plugins.install' ? { ok: false, error: { code: 'cli_failed', message: 'plugin not found', failureCode: null, shownCommand: null } } : { ok: true, result: {} });
    fireEvent.click(within(card(hooked.id)).getByRole('button', { name: 'Add hooked' }));
    await resolved();
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Install' }));
    await waitFor(() => expect(card(hooked.id).querySelector('[data-marketplace-stays]')?.textContent).toContain('The marketplace maws-discover-test stays added.'));
    fireEvent.click(within(card(hooked.id)).getByRole('button', { name: 'Remove marketplace' }));
    await waitFor(() => expect(sheet()?.getAttribute('data-plugins-sheet')).toBe('marketplace-remove'));
    await resolved();
    expect(argvShown()).toEqual(['plugin', 'marketplace', 'remove', 'maws-discover-test', '--scope', 'user', '--json']); // at the scope it was added at
  });

  it('the recovery’s Remove marketplace names what the removal uninstalls now: a plugin installed from it since the failed install', async () => {
    outcome = (name) => (name === 'plugins.install' ? { ok: false, error: { code: 'cli_failed', message: 'plugin not found', failureCode: null, shownCommand: null } } : { ok: true, result: {} });
    mountPlugins();
    await discover();
    fireEvent.click(within(card(hooked.id)).getByRole('button', { name: 'Add hooked' }));
    await resolved();
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Install' }));
    await waitFor(() => expect(card(hooked.id).querySelector('[data-marketplace-stays]')).toBeTruthy());
    installedToo = [{ id: 'skills-only@maws-discover-test', name: 'skills-only', marketplace: 'maws-discover-test' }]; // installed since, elsewhere
    fireEvent.click(within(card(hooked.id)).getByRole('button', { name: 'Remove marketplace' }));
    await waitFor(() => expect(sheet()?.getAttribute('data-plugins-sheet')).toBe('marketplace-remove'));
    expect(sheet().textContent).toContain('Also uninstalls 1 plugin: skills-only@maws-discover-test (user)');
  });

  it('a present marketplace’s plugin installs in one step; unknown contents get the softer warning', async () => {
    mountPlugins();
    await discover();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search all sources' }), { target: { value: 'myst' } });
    const result = await found(`[data-catalog-grid] [data-catalog-card="${CSS.escape(mystery.id)}"]`);
    fireEvent.click(within(result).getByRole('button', { name: 'Add mystery' }));
    await resolved();
    openDetails();
    expect(sheet().querySelector('[data-plugins-argv]')).toBeTruthy();
    expect(sheet().querySelector('[data-plugins-add-argv]')).toBeNull();
    expect(sheet().querySelector('[data-catalog-summary]')!.textContent).toBe('Installs mystery from claude-community');
    expect(sheet().querySelector('[data-runs-code]')!.textContent).toBe('May include components that run code on your computer; its contents are not known before install.');
    expect(sheet().querySelector('[data-catalog-contents]')!.textContent).toBe('Contents shown after install');
  });

  it('a change while Discover is not shown reaches it on return: left for My items, uninstalled, back', async () => {
    mountPlugins();
    await discover();
    expect(card(installedHere.id).getAttribute('data-installed')).toBe('here');
    fireEvent.click(screen.getByRole('radio', { name: 'My items' }));
    await waitFor(() => expect(document.querySelector('[data-discover]')).toBeNull());
    catalog = catalog.map((i) => (i.id === installedHere.id ? { ...installedHere, installed: 'no' as const } : i));
    act(() => emit('catalog.changed', {}));
    fireEvent.click(screen.getByRole('radio', { name: 'Discover' }));
    await waitFor(() => expect(card(installedHere.id).getAttribute('data-installed')).toBe('no'));
  });
});

// scalpel-5#1: Customize keys each page's library by its directory, so choosing another project unmounts the page an
// add-then-install was asked on; the operation still finishes (the install after the add) and its line is there on return.
describe('Customize: an add-then-install outlives a change of the page’s project', () => {
  const A = at('project-a' as ProjectId); // P5 O6 M2: the page's ids
  const B = at('project-b' as ProjectId);
  it('the install runs once the add succeeds, with the other project shown, and its line shows on return', async () => {
    useSessions.setState({ projects: new Map([[A, projectRecord(A, 0, { directory: PROJECT })], [B, projectRecord(B, 1, { directory: '/tmp/discover/project-b' })]]) });
    useCustomizeProject.setState({ projectId: A }, true);
    holding.add('marketplaces.add');
    mountCustomize({ view: 'mine', show: 'plugins' }, client());
    const shelfCard = () => found(`[data-discover="plugins"] [data-shelf] [data-catalog-card="${CSS.escape(hooked.id)}"]`);
    press('Discover');
    fireEvent.click(within(await shelfCard()).getByRole('button', { name: 'Add hooked' }));
    await resolved();
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Install' }));
    await waitFor(() => expect(held.has('marketplaces.add')).toBe(true)); // the add runs
    fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), { target: { value: B } }); // the page leaves
    act(() => held.get('marketplaces.add')!());
    await waitFor(() => expect(invoked('plugins.install')).toEqual([expect.objectContaining({ cwd: PROJECT, plugin: 'hooked@maws-discover-test' })]));
    fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), { target: { value: A } });
    expect(head().querySelector('[data-state="on"]')!.textContent).toBe('Discover'); // the view is the page's, kept
    await waitFor(async () => expect(within(await shelfCard()).getByRole('status').textContent).toBe('done'));
  });
});
