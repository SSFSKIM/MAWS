import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ConnectorSignInChanged } from '@shared/ipc/schema/connectors';
import { heard, resetSignIns, startSignInDynamic } from './connectors/sign-in';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import { REGISTRY } from '@shared/ipc/registry';
import { addressingOf, addressOf, bareOf } from '@shared/machine/address';
import type { EngineSessionStatus } from '@shared/engine/status';
import { LAYOUT_DEFAULTS } from '@shared/ipc/schema/layout';
import { createWidgetBackend, WidgetBackendError, type WidgetBackend } from '../../../../test/support/widget-backend';
import { project, record, status } from '../../../../test/support/builders';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { useLibraryStore } from '../widgets/plugins/library-store';
import { useCustomizeProject } from './open';
import { useCustomizePage } from './page';
import { mountCustomize } from '../test-support/customize-page';
import { PlusMenu } from '../composer/plus-menu/PlusMenu';
import userEvent from '@testing-library/user-event';
import { SkillsWidget } from '../widgets/SkillsWidget';
import { resetCatalogStore } from '../stores/catalog';
import { useReadLoads } from '../widgets/read';
import { forgetKeptOperations } from '../widgets/plugins/operation';
import { accessibleDescription } from '../test-support/accessible-text';
import { showing } from '../test-support/spaces';

// P5 O6 M2: the stores, the layout and the pickers hold the page's ids (addresses); `backend.bridge()`, installed as
// `window.maws`, stands for main and is asked, answers and emits with the bare ids (`bareOf`).
const P = at('project-one' as ProjectId);
const Q = at('project-two' as ProjectId);
const IN_FRONT = at('session-in-front' as AppSessionId);
const addressing = addressingOf(REGISTRY);
const lifted = (main: EngineSessionStatus) => addressing.output('engine.sessions').lift([main], TEST_MACHINE)[0]!;
const pageStatus = (bare: string) => lifted(status(bare));
const pageRecord = (id: AppSessionId, over: Parameters<typeof record>[1]) => addressing.output('session.get').lift(record(bareOf(id), over), TEST_MACHINE)!;
let backend: WidgetBackend;
beforeEach(() => {
  backend = createWidgetBackend({ root: process.cwd(), statuses: [] });
  backend.script('customization.inventory', (input) => { const { cwd } = input as { cwd: string | null }; return ({
    skills: [{ name: cwd === '/one' ? 'review' : 'translate', description: 'A skill read from disk', source: 'project', path: `${cwd}/.claude/skills/review/SKILL.md`, plugin: null }],
    servers: [{ name: 'notion', scope: 'user', path: '/config/.claude.json', transport: 'http' }], warnings: [], serversRead: true,
  }); });
  backend.script('plugins.env', () => ({ binary: null, binaryError: 'Unavailable', configHome: '/config', globalConfig: '/config/.claude.json' }));
  window.maws = backend.bridge();
  // U13a: the page's project is the current project, the row of the session in front (a session of P's)
  useSessions.setState({ projects: new Map([[P, project(P, 0, { name: 'One', directory: '/one' })], [Q, project(Q, 1, { name: 'Two', directory: '/two' })]]), records: new Map([[IN_FRONT, record(IN_FRONT, { projectId: P })]]), engine: new Map() });
  useMachines.setState({ loaded: new Set([TEST_MACHINE]) });
  useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main), destination: null, settings: null });
  useLayout.getState().openTab({ kind: 'session', appSessionId: IN_FRONT });
});
afterEach(() => {
  cleanup();
  forgetKeptOperations(); // Customize's pages keep their operations past their views; each test is a fresh window
  resetCatalogStore();
  useReadLoads.setState({ loads: new Map() });
  useSessions.setState({ projects: new Map(), records: new Map(), engine: new Map() });
  useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main) });
  useMachines.setState({ loaded: new Set() });
  useLibraryStore.setState(useLibraryStore.getInitialState());
  useCustomizeProject.setState({ projectId: undefined });
  useCustomizePage.setState({ search: '' });
  delete (window as { maws?: PreloadBridge }).maws;
});
// UX wave U11c: a kind is the page's Show value, in My items
const SHOW = { plugins: 'plugins', skills: 'skills', mcp: 'connectors' } as const;
const mount = (section: 'plugins' | 'skills' | 'mcp') => mountCustomize({ view: 'mine', show: SHOW[section] });
const pageHead = () => document.querySelector<HTMLElement>('[data-customize-header]')!; // UX wave U7b: the page's name is the title bar's

it('keeps the plugin session picker with its library controls and reloads the selected session without resetting disk choices', async () => {
  const first = { ...pageStatus('live-a'), cwd: '/one', pluginsObservedAt: '2026-10-24T12:00:00.000Z' };
  const second = { ...pageStatus('live-b'), cwd: '/one', pluginsObservedAt: '2026-10-24T12:00:00.000Z' };
  useSessions.setState({
    engine: new Map([[first.appSessionId, first], [second.appSessionId, second]]),
    records: new Map([...useSessions.getState().records, [first.appSessionId, pageRecord(first.appSessionId, { title: { text: 'Review notes', source: 'user' } })], [second.appSessionId, pageRecord(second.appSessionId, { title: { text: 'Prepare release', source: 'user' } })]]),
  });
  backend.script('plugins.list', () => ({ plugins: [] }));
  backend.script('marketplaces.list', () => ({ marketplaces: [] }));
  backend.script('plugins.available', () => ({ plugins: [] }));
  backend.script('mods.list', () => []);
  backend.script('session.reloadSkills', () => ({ opId: 'chrome-skills' }));
  mount('plugins');

  // UX wave U11c: the head holds the view switch, Showing and, in My items, the live session; Show and the tools under them
  const head = pageHead();
  expect(within(head).getByRole('radiogroup', { name: 'Show' })).toBeTruthy();
  expect(within(head).getByRole('combobox', { name: 'Project' })).toHaveProperty('value', P);
  expect(screen.queryByRole('heading', { name: 'Plugins' })).toBeNull();
  const picker = within(head).getByRole('combobox', { name: 'Live session' });
  const libraryHead = head;
  expect(within(libraryHead).getByRole('radio', { name: 'My items' })).toBeTruthy();
  expect(within(libraryHead).getByRole('searchbox', { name: 'Search plugins' })).toBeTruthy();
  for (const name of ['Filter', 'Sort by', 'Add']) expect(within(libraryHead).getByRole('button', { name })).toBeTruthy();
  expect(screen.getByText('Loaded now')).toBeTruthy();

  fireEvent.change(screen.getByRole('searchbox', { name: 'Search plugins' }), { target: { value: 'notes' } });
  fireEvent.change(picker, { target: { value: second.appSessionId } });
  expect(picker).toHaveProperty('value', second.appSessionId);
  expect(screen.getByRole('searchbox', { name: 'Search plugins' })).toHaveProperty('value', 'notes');
  fireEvent.click(screen.getByRole('button', { name: 'Reload skills' }));
  await waitFor(() => expect(backend.calls.filter((call) => call.command === 'session.reloadSkills').map((call) => call.input)).toEqual([{ appSessionId: bareOf(second.appSessionId) }]));
  expect(screen.getByText('Working…').getAttribute('role')).toBe('status');
  act(() => backend.emitOperation({ appSessionId: bareOf(second.appSessionId), opId: 'chrome-skills', command: 'session.reloadSkills', late: false, outcome: { ok: true, value: { skills: [{ name: 'review' }, { name: 'release' }] } } }));
  expect((await screen.findByText('Reloaded')).getAttribute('role')).toBe('status'); // the word cut (P672)
  expect(screen.getByRole('button', { name: 'Reload plugins' })).toBeTruthy();

  // P4-AGG M3: Customize's second view is Discover, over the catalog with the page's cwd, not the engine's listing
  backend.script('catalog.home', () => ({ featured: null, shelves: [], categories: [], total: 0 }));
  backend.script('catalog.query', () => ({ items: [], nextCursor: null, total: 0, restarted: false }));
  backend.script('catalog.sources', () => []);
  fireEvent.click(within(libraryHead).getByRole('radio', { name: 'Discover' }));
  await waitFor(() => expect(backend.calls.filter((call) => call.command === 'catalog.home').map((call) => call.input)).toEqual([{ tab: 'plugins', cwd: '/one' }]));
  expect(backend.calls.filter((call) => call.command === 'plugins.available')).toEqual([]);
  expect(within(libraryHead).queryByRole('combobox', { name: 'Live session' })).toBeNull(); // in My items only (ruled point 7)
  expect(within(libraryHead).getByRole('searchbox', { name: 'Search all sources' })).toBeTruthy();
  expect(within(libraryHead).getByRole('button', { name: 'Sources' })).toBeTruthy();
  expect(backend.calls.filter((call) => call.command === 'session.acquire')).toEqual([]);
});

it('keeps the Skills scopes visible through search and detail without treating the attachment as disk inventory', async () => {
  const live = { ...pageStatus('live-skills-scope'), cwd: '/one' };
  useSessions.setState({ engine: new Map([[live.appSessionId, live]]) });
  mount('skills');
  await screen.findByRole('button', { name: 'View review' });
  const picker = within(pageHead()).getByRole('combobox', { name: 'Live session' }); // UX wave U11c: the head's, in My items
  expect(within(pageHead()).getByRole('searchbox', { name: 'Search skills' })).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search skills' }), { target: { value: 'absent' } });
  expect(screen.queryByRole('button', { name: 'View review' })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search skills' }), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'View review' }));
  expect(screen.getByRole('combobox', { name: 'Live session' })).toBe(picker);
  expect(screen.getByRole('combobox', { name: 'Project' })).toHaveProperty('value', P);
  fireEvent.click(screen.getByRole('button', { name: 'Back to Skills' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), { target: { value: Q } });
  await screen.findByRole('button', { name: 'View translate' });
  expect(screen.queryByRole('combobox', { name: 'Live session' })).toBeNull();
  expect(backend.calls.filter((call) => call.command.startsWith('session.'))).toEqual([]);
});

it('keeps the MCP session picker beside live connectors and switches only the live read', async () => {
  const first = { ...pageStatus('mcp-a'), cwd: '/one' };
  const second = { ...pageStatus('mcp-b'), cwd: '/one' };
  useSessions.setState({ engine: new Map([[first.appSessionId, first], [second.appSessionId, second]]) });
  backend.script('session.mcpStatus', (input) => ({ mcpServers: [{ name: (input as { appSessionId: string }).appSessionId, status: 'connected', tools: [{ name: 'read' }] }] }));
  mount('mcp');
  const live = await screen.findByRole('region', { name: 'Live connectors' });
  await within(live).findByText(bareOf(first.appSessionId));
  const picker = within(pageHead()).getByRole('combobox', { name: 'Live session' }); // UX wave U11c: the head's, in My items
  expect(within(live).queryByRole('combobox', { name: 'Live session' })).toBeNull();
  const inventoryReads = backend.calls.filter((call) => call.command === 'customization.inventory').length;
  picker.focus();
  fireEvent.change(picker, { target: { value: second.appSessionId } });
  await within(screen.getByRole('region', { name: 'Live connectors' })).findByText(bareOf(second.appSessionId));
  expect(screen.getByRole('combobox', { name: 'Live session' })).toBe(picker);
  expect(document.activeElement).toBe(picker);
  expect(screen.getByText('notion')).toBeTruthy();
  expect(backend.calls.filter((call) => call.command === 'session.mcpStatus').map((call) => call.input)).toEqual([{ appSessionId: bareOf(first.appSessionId) }, { appSessionId: bareOf(second.appSessionId) }]);
  expect(backend.calls.filter((call) => call.command === 'customization.inventory')).toHaveLength(inventoryReads);
  expect(backend.calls.filter((call) => call.command === 'session.acquire')).toEqual([]);
});

// the word cut (P565): a connecting connector in the live list is the quiet spinner while something can end its wait (a
// turn open here, whose init frame moves the session's MCP table), and that move reads the list again; an idle session's
// answered read brings nothing more, so its words stand
it('reads the live connectors again when the session’s MCP table moves, ending a connecting connector’s spinner', async () => {
  const live = { ...pageStatus('mcp-moves'), cwd: '/one', turn: { id: 'ev-turn-open' as never, origin: 'human' as const, startedAt: '2026-11-01T10:00:00Z', acceptedAt: null, userMessageUuids: [] } };
  useSessions.setState({ engine: new Map([[live.appSessionId, live]]) });
  let calendar = 'pending';
  backend.script('session.mcpStatus', () => ({ mcpServers: [{ name: 'calendar', status: calendar, tools: [] }] }));
  mount('mcp');
  const region = await screen.findByRole('region', { name: 'Live connectors' });
  expect(await within(region).findByRole('progressbar', { name: 'Connecting…' })).toBeTruthy();
  calendar = 'connected';
  act(() => useSessions.setState({ engine: new Map([[live.appSessionId, { ...live, mcpServers: [{ name: 'calendar', status: 'connected', source: 'user' }] }]]) }));
  await waitFor(() => expect(within(screen.getByRole('region', { name: 'Live connectors' })).queryByRole('progressbar')).toBeNull());
  expect(within(screen.getByRole('region', { name: 'Live connectors' })).getByText('Connected')).toBeTruthy();
});

it('draws a connecting connector of an idle session in words in the live list', async () => {
  const live = { ...pageStatus('mcp-idle'), cwd: '/one' };
  useSessions.setState({ engine: new Map([[live.appSessionId, live]]) });
  backend.script('session.mcpStatus', () => ({ mcpServers: [{ name: 'calendar', status: 'pending', tools: [] }] }));
  mount('mcp');
  const region = await screen.findByRole('region', { name: 'Live connectors' });
  expect(await within(region).findByText('Connecting…')).toBeTruthy();
  expect(within(region).queryByRole('progressbar')).toBeNull();
});

it('reads the focused project without a session and switches the disk inventory with the project picker', async () => {
  mount('skills');
  await screen.findByRole('button', { name: 'View review' });
  expect(screen.queryByRole('button', { name: 'Use in chat' })).toBeNull();
  fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), { target: { value: Q } });
  await screen.findByRole('button', { name: 'View translate' });
  expect(screen.queryByRole('button', { name: 'View review' })).toBeNull();
  expect(backend.calls.filter((call) => call.command.startsWith('session.'))).toEqual([]);
});

// UX wave U11c: the view is the page's, so Discover chosen with one kind is Discover with every kind
it('keeps Discover when another kind is chosen, and My items when it is chosen again', async () => {
  backend.script('plugins.list', () => ({ plugins: [] }));
  backend.script('marketplaces.list', () => ({ marketplaces: [] }));
  backend.script('mods.list', () => []);
  backend.script('catalog.home', () => ({ featured: null, shelves: [], categories: [], total: 0 }));
  backend.script('catalog.query', () => ({ items: [], nextCursor: null, total: 0, restarted: false }));
  backend.script('catalog.sources', () => []);
  mount('plugins');
  const browse = within(pageHead()).getByRole('radio', { name: 'Discover' });
  fireEvent.click(browse);
  expect(browse.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(within(pageHead()).getByRole('radio', { name: 'Skills' }));
  await waitFor(() => expect(document.querySelector('[data-discover="skills"]')).not.toBeNull());
  expect(within(pageHead()).getByRole('radio', { name: 'Discover' })).toBe(browse);
  expect(browse.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(within(pageHead()).getByRole('radio', { name: 'My items' }));
  await screen.findByRole('button', { name: 'View review' });
});

it('keeps disk skill names as display metadata without inventing user or plugin invocations', async () => {
  backend.script('customization.inventory', () => ({ skills: [
    { name: 'Quarterly Review', description: 'A user skill display name', source: 'user', path: '/config/skills/review/SKILL.md', plugin: null },
    { name: 'Plugin: Quarterly Review', description: 'A plugin skill display name', source: 'plugin', path: '/plugins/reports/skills/review/SKILL.md', plugin: 'reports@market' },
  ], servers: [], warnings: [], serversRead: true }));
  mount('skills');
  for (const name of ['Quarterly Review', 'Plugin: Quarterly Review']) {
    const open = await screen.findByRole('button', { name: `View ${name}` });
    const label = open.closest('li')!.querySelector('[data-skill-name]')!;
    expect(label.textContent).toBe(name);
    expect(label.getAttribute('title')).toBeNull();
    // UX wave U11c M1: a skill's image is its letter tile, whether or not it is invocable (the "/" tile went)
    const tile = open.closest('li')!.querySelector('[data-item-image]')!;
    expect([tile.getAttribute('data-item-image'), tile.getAttribute('data-item-kind'), tile.textContent]).toEqual(['tile', 'skill', name.startsWith('Plugin') ? 'P' : 'Q']);
    fireEvent.click(open);
    const detail = document.querySelector<HTMLElement>('[data-skill-detail]')!;
    expect(within(detail).getByRole('heading', { name })).toBeTruthy();
    const detailTile = detail.querySelector('[data-item-image]')!;
    expect([detailTile.textContent, detailTile.getAttribute('data-tile-colour')]).toEqual([tile.textContent, tile.getAttribute('data-tile-colour')]); // the same tile in its detail
    expect(within(detail).queryByText('Type')).toBeNull();
    expect(within(detail).queryByText(`/${name}`)).toBeNull();
    expect(within(detail).queryByRole('button', { name: 'Use in chat' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Skills' }));
  }
});

it('retains the engine-qualified invocation and Use in chat for the live Skills widget', async () => {
  const live = status('live-skills');
  backend = createWidgetBackend({ root: process.cwd(), statuses: [live] });
  backend.script('session.getSkillsDialog', () => ({ skills: [{ name: 'reports:review', display_name: 'reports:review', description: 'A loaded plugin skill', source: 'plugin', tokens: 20, state: 'on', advertised: true, handles: {} }] }));
  backend.script('plugins.list', () => ({ plugins: [] }));
  backend.script('marketplaces.list', () => ({ marketplaces: [] }));
  window.maws = backend.bridge();
  const page = lifted(backend.status(live.appSessionId));
  useSessions.setState({ engine: new Map([[page.appSessionId, page]]) });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SkillsWidget appSessionId={page.appSessionId} args="" close={() => {}} /></QueryClientProvider>);
  const open = await screen.findByRole('button', { name: 'View review' });
  expect(accessibleDescription(open.closest('li')!.querySelector('[data-skill-name]')!)).toBe('/reports:review'); // its tooltip, which focus reaches
  expect(open.closest('li')!.querySelector('[data-item-image]')!.textContent).toBe('R'); // UX wave U11c: the tile, "Use in chat" saying it is invocable
  fireEvent.click(open);
  const detail = document.querySelector<HTMLElement>('[data-skill-detail]')!;
  expect(detail.querySelector('[data-item-image]')!.textContent).toBe('R');
  expect(within(detail).getByText('Type')).toBeTruthy();
  expect(within(detail).getByText('/reports:review')).toBeTruthy();
  expect(within(detail).getByRole('button', { name: 'Use in chat' })).toBeTruthy();
});

// P4-AGG Decision Log 10: `/plugins`' Open Discover hands Customize the session's exact directory. One no project has as
// its directory (a worktree, a folder no project owns) is shown as itself, labelled by its path in the page's selector,
// never as its parent project nor as the user configuration; choosing a page there leaves it.
it('shows a session directory no project has as its directory as itself, its path in the selector, until a page is chosen', async () => {
  const worktree = '/one/.claude/worktrees/feature';
  backend.script('plugins.list', () => ({ plugins: [] }));
  backend.script('marketplaces.list', () => ({ marketplaces: [] }));
  backend.script('mods.list', () => []);
  window.maws = backend.bridge();
  useCustomizeProject.setState({ projectId: null, directory: worktree }, true);
  mount('plugins');
  const select = screen.getByRole('combobox', { name: 'Project' }) as HTMLSelectElement;
  expect(select.selectedOptions[0]!.textContent).toBe(worktree);
  await waitFor(() => expect(backend.calls.filter((call) => call.command === 'plugins.list').map((call) => (call.input as { cwd: string }).cwd)).toContain(worktree));
  expect(backend.calls.filter((call) => call.command === 'plugins.list').map((call) => (call.input as { cwd: string }).cwd).filter((cwd) => cwd !== worktree)).toEqual([]);
  await waitFor(() => expect(backend.calls.filter((call) => call.command === 'customization.inventory').map((call) => call.input)).toContainEqual({ cwd: worktree }));
  fireEvent.change(select, { target: { value: P } });
  expect(useCustomizeProject.getState()).toEqual({ projectId: P });
  expect([...select.options].map((option) => option.textContent)).not.toContain(worktree);
});

// UX wave U7b (O-40; Interfaces §J, "Every way in"); UX wave U11c: a Show value is the page's `show`, the page's view kept,
// and the strip is not touched.
it('switches its kind as the page’s show, keeping its view', async () => {
  useLayout.getState().openDestination({ kind: 'customize', view: 'discover', show: 'skills' });
  const strip = useLayout.getState().main;
  mountCustomize({ view: 'discover', show: 'skills' });
  fireEvent.click(within(pageHead()).getByRole('radio', { name: 'Connectors' }));
  expect(useLayout.getState().destination).toEqual({ kind: 'customize', view: 'discover', show: 'connectors' });
  fireEvent.click(within(pageHead()).getByRole('radio', { name: 'Plugins' }));
  expect(useLayout.getState().destination).toEqual({ kind: 'customize', view: 'discover', show: 'plugins' });
  expect(useLayout.getState().main).toBe(strip);
  expect(screen.queryByRole('tab', { name: 'Connectors' })).toBeNull();
});

it('opens the connector Manage footer for the composer project even when no session exists', async () => {
  const user = userEvent.setup();
  render(<QueryClientProvider client={new QueryClient()}><PlusMenu cwd="/two" editor={{ current: null }} /></QueryClientProvider>); // U11a: the menu's rows come from a hook over the query client
  await user.click(screen.getByRole('button', { name: 'Add files, photos or commands' }));
  const connectors = screen.getByRole('menuitem', { name: 'Connectors' });
  act(() => connectors.focus());
  await user.keyboard('{ArrowRight}');
  const strip = useLayout.getState().main;
  await user.click(await screen.findByRole('menuitem', { name: 'Manage…' })); // the Connectors submenu's (the word cut, C18)
  expect(useLayout.getState().destination).toEqual({ kind: 'customize', view: 'mine', show: 'connectors' }); // UX wave U7b: a page, no tab
  expect(useLayout.getState().main).toBe(strip);
  expect(useCustomizeProject.getState().projectId).toBe(Q);
  expect(backend.calls).toEqual([]);
});

it('attaches live facts only from a ready session in the selected directory and detaches on exit', async () => {
  const matching = { ...pageStatus('running-one'), cwd: '/one' };
  const unrelated = { ...pageStatus('running-two'), cwd: '/two' };
  useSessions.setState({ engine: new Map([[matching.appSessionId, matching], [unrelated.appSessionId, unrelated]]) });
  backend.script('session.mcpStatus', () => ({ mcpServers: [{ name: 'live-documents', status: 'connected', tools: [{ name: 'read' }] }] }));
  mount('mcp');
  const live = await screen.findByRole('region', { name: 'Live connectors' });
  await within(live).findByText('live-documents');
  expect(backend.calls.filter((call) => call.command === 'session.mcpStatus').map((call) => call.input)).toEqual([{ appSessionId: bareOf(matching.appSessionId) }]);
  act(() => useSessions.setState({ engine: new Map([[matching.appSessionId, { ...matching, process: 'exited' }], [unrelated.appSessionId, unrelated]]) }));
  expect(screen.queryByRole('region', { name: 'Live connectors' })).toBeNull();
  expect(screen.getByText(/Connection state and tools are unavailable/)).toBeTruthy();
  expect(backend.calls.filter((call) => call.command === 'session.acquire')).toEqual([]);
});

// The word cut (G205, N135): the inventory's standing coverage draws nothing; an actionable read warning still does.
it.each(['skills', 'mcp'] as const)('draws no coverage note in %s, and still shows actionable read warnings', async (section) => {
  const coverage = 'Plugin MCP servers and marketplace-only skill declarations are not inventoried; see Plugins.';
  const unreadable = '/config/settings.json: not valid JSON';
  backend.script('customization.inventory', () => ({ skills: [], servers: [], warnings: [coverage], serversRead: true }));
  mount(section);
  await waitFor(() => expect(backend.calls.some((call) => call.command === 'customization.inventory')).toBe(true));
  await act(async () => {});
  expect(screen.queryByText('Inventory coverage')).toBeNull();
  expect(screen.queryByText(coverage)).toBeNull();
  expect(screen.queryByText('Some configuration could not be read')).toBeNull();
  cleanup();

  backend.script('customization.inventory', () => ({ skills: [], servers: [], warnings: [coverage, unreadable], serversRead: false }));
  mount(section);
  const warning = await screen.findByText('Some configuration could not be read');
  expect(warning.closest('details')?.classList.contains('text-warning')).toBe(true);
  expect(within(warning.closest('details')!).getByText(unreadable)).toBeTruthy();
  expect(within(warning.closest('details')!).queryByText(coverage)).toBeNull();
});

it('shows configured servers without inventing connection state or offering a session start', async () => {
  mount('mcp');
  await screen.findByText('notion');
  expect(screen.getByText(/Connection state and tools are unavailable/)).toBeTruthy();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Start the session to read this' })).toBeNull();
  await waitFor(() => expect(backend.calls.some((call) => call.command === 'customization.inventory')).toBe(true));
  expect(backend.calls.filter((call) => call.command.startsWith('session.'))).toEqual([]);
});

// P4-AGG M4: Customize › Connectors (the Discover spec, Design "My items", "Signing in", "Which session").
describe('Connectors', () => {
  // main's posture for each configured server, by the record its endpoint matches; unscripted, it is unknown
  // with its configuration's fingerprint (`print`, read at each answer: an endpoint replaced under the same name changes it)
  let print = 'print-1';
  const posture = (_client: QueryClient, name: string, authPosture: 'auth_required' | 'no_auth', scope = 'user', path = '/config/.claude.json') => backend.script('catalog.postures', () => ({ servers: [{ name, scope, path, authPosture, fingerprint: print, revision: null, iconUrl: null }], plugins: [] }));
  const mountWith = (client: QueryClient) => mountCustomize({ view: 'mine', show: 'connectors' }, client);
  const fresh = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
  afterEach(() => {
    resetSignIns();
    print = 'print-1';
  });

  // UX wave U11c M1 (docs/doperpowers/plans/2026-11-14-ux-wave-U11c-customize.md, §C): a configured row's image is the
  // icon of the one directory record its address matches (main's posture names it), else the connector's letter tile
  it('draws a configured connector’s directory icon where its posture names one and its tile where none, the rows in place', async () => {
    const ICON = 'https://storage.googleapis.com/media-assets-299d7136-cb52-d546-ee02-34bc1307c35f/mcp-directory/icons/tides.svg';
    const at = (name: string, iconUrl: string | null) => ({ name, scope: 'user', path: '/config/.claude.json', authPosture: null, fingerprint: null, revision: null, iconUrl });
    backend.script('customization.inventory', () => ({ skills: [], servers: ['tides', 'buoy'].map((name) => ({ name, scope: 'user', path: '/config/.claude.json', transport: 'http' })), warnings: [], serversRead: true }));
    backend.script('catalog.postures', () => ({ servers: [at('tides', ICON), at('buoy', null)], plugins: [] }));
    backend.script('catalog.icon', () => ({ dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+' }));
    mountWith(fresh());
    const imageOf = (name: string) => document.querySelector<HTMLElement>(`[data-connector="${name}"] [data-item-image]`)!;
    await screen.findByText('buoy');
    await waitFor(() => expect(imageOf('tides').getAttribute('data-item-image')).toBe('icon'));
    expect([imageOf('buoy').getAttribute('data-item-image'), imageOf('buoy').getAttribute('data-item-kind'), imageOf('buoy').textContent]).toEqual(['tile', 'connector', 'B']);
    expect(backend.calls.filter((call) => call.command === 'catalog.icon').map((call) => call.input)).toEqual([{ url: ICON }]);
    expect([...document.querySelectorAll('[data-connector]')].map((row) => row.getAttribute('data-connector'))).toEqual(['tides', 'buoy']);
  });

  it('is Show’s Connectors; a user-scope server signs in from any ready session and shows each step and the result', async () => {
    const elsewhere = { ...pageStatus('signer'), cwd: '/two' };
    useSessions.setState({ engine: new Map([[elsewhere.appSessionId, elsewhere]]) });
    backend.script('connectors.signIn', () => ({ opId: 'op-1' }));
    backend.script('connectors.signInCancel', () => ({ cancelled: true }));
    const client = fresh();
    posture(client, 'notion', 'auth_required');
    mountWith(client);
    expect(within(pageHead()).getByRole('radio', { name: 'Connectors' }).getAttribute('aria-checked')).toBe('true');
    const row = (await screen.findByText('notion')).closest('li')!;
    expect(await within(row).findByText('Sign in needed')).toBeTruthy(); // main's posture, read after the list
    fireEvent.click(within(row).getByRole('button', { name: 'Sign in to notion' }));
    await waitFor(() => expect(backend.calls.filter((call) => call.command === 'connectors.signIn').map((call) => call.input)).toEqual([{ name: 'notion', scope: 'user', cwd: '/one', path: '/config/.claude.json', appSessionId: 'signer' }]));
    const changed = (state: ConnectorSignInChanged['state'], over: Partial<ConnectorSignInChanged> = {}) => act(() => heard({ opId: 'op-1', name: 'notion', state, reason: null, message: null, where: null, ...over }));
    changed('starting');
    changed('waiting_callback');
    expect(within(row).getByText('Finish signing in in your browser…')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(backend.calls.filter((call) => call.command === 'connectors.signInCancel').map((call) => call.input)).toEqual([{ opId: 'op-1' }]));
    changed('submitting');
    changed('done', { where: 'new_sessions' });
    expect(within(row).getByText('Signed in · available in new sessions')).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Sign in to notion' })).toBeNull();
    expect(backend.calls.filter((call) => call.command === 'session.acquire')).toEqual([]);
    // the configuration replaced outside MAWS (another endpoint under the same name and scope): the result was not for it
    print = 'print-2';
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await within(row).findByText('Sign in needed')).toBeTruthy();
    expect(within(row).getByRole('button', { name: 'Sign in to notion' })).toBeTruthy();
    expect(within(row).queryByText('Signed in · available in new sessions')).toBeNull();
  });

  // P5 O7 M5c (the architect's ruling): this Mac's Customize signs in on this Mac. A user-scope sign-in keeps its credential
  // on the machine it runs on, so another machine's ready session is never offered for it; that machine's connectors are
  // configured from its own Connectors sheet.
  it('never offers another machine’s ready session for a user-scope sign-in; this Mac’s still is', async () => {
    const remote = { ...pageStatus('on-mini'), appSessionId: addressOf(OTHER_MACHINE, 'on-mini' as AppSessionId) };
    useSessions.setState({ engine: new Map([[remote.appSessionId, remote]]) });
    const client = fresh();
    posture(client, 'notion', 'auth_required');
    mountWith(client);
    const row = (await screen.findByText('notion')).closest('li')!;
    expect(await within(row).findByText('Sign in needed')).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Sign in to notion' })).toBeNull();
    expect(row.querySelector('[data-sign-in-needs-session]')).not.toBeNull();
    const local = { ...pageStatus('signer'), cwd: '/two' };
    act(() => useSessions.setState({ engine: new Map([[remote.appSessionId, remote], [local.appSessionId, local]]) }));
    backend.script('connectors.signIn', () => ({ opId: 'op-1' }));
    fireEvent.click(await within(row).findByRole('button', { name: 'Sign in to notion' }));
    await waitFor(() => expect(backend.calls.filter((call) => call.command === 'connectors.signIn').map((call) => (call.input as { appSessionId: string }).appSessionId)).toEqual(['signer']));
  });

  it('with no ready session whose scope includes the server, Sign in says to open one and does nothing else', async () => {
    const client = fresh();
    posture(client, 'notion', 'auth_required');
    backend.script('customization.inventory', () => ({ skills: [], servers: [{ name: 'notion', scope: 'local', path: '/config/.claude.json', transport: 'http' }], warnings: [], serversRead: true }));
    const elsewhere = { ...pageStatus('elsewhere'), cwd: '/two' };
    useSessions.setState({ engine: new Map([[elsewhere.appSessionId, elsewhere]]) });
    mountWith(client);
    const row = (await screen.findByText('notion')).closest('li')!;
    expect(within(row).getByText('Open a session in One, then sign in')).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Sign in to notion' })).toBeNull();
    expect(backend.calls.filter((call) => call.command.startsWith('session.') || call.command === 'connectors.signIn')).toEqual([]);
  });

  it('a name configured in two scopes: the entry the engine uses offers Sign in, the other says it is shadowed and offers none', async () => {
    const client = fresh();
    backend.script('catalog.postures', () => ({ servers: [{ name: 'notion', scope: 'user', path: '/config/.claude.json', authPosture: 'auth_required', fingerprint: 'print-user', revision: null, iconUrl: null }, { name: 'notion', scope: 'local', path: '/config/.claude.json', authPosture: 'auth_required', fingerprint: 'print-local', revision: null, iconUrl: null }], plugins: [] }));
    backend.script('customization.inventory', () => ({ skills: [], servers: [{ name: 'notion', scope: 'user', path: '/config/.claude.json', transport: 'http' }, { name: 'notion', scope: 'local', path: '/config/.claude.json', transport: 'http' }], warnings: [], serversRead: true }));
    const here = { ...pageStatus('here'), cwd: '/one' };
    useSessions.setState({ engine: new Map([[here.appSessionId, here]]) });
    mountWith(client);
    await screen.findAllByText('notion');
    const rowOf = (scope: string) => document.querySelector(`[data-connector="notion"][data-connector-scope="${scope}"]`) as HTMLElement;
    expect(await within(rowOf('local')).findByRole('button', { name: 'Sign in to notion' })).toBeTruthy();
    expect(within(rowOf('user')).getByText('Shadowed by the local entry')).toBeTruthy();
    expect(within(rowOf('user')).queryByRole('button', { name: 'Sign in to notion' })).toBeNull();
  });

  it('MAWS’s own server of the same name shadows the file entry, which offers no Sign in', async () => {
    const client = fresh();
    posture(client, 'notion', 'auth_required');
    backend.script('customization.inventory', () => ({ skills: [], servers: [{ name: 'notion', scope: 'app', path: '/maws/settings.json', transport: 'http' }, { name: 'notion', scope: 'user', path: '/config/.claude.json', transport: 'http' }], warnings: [], serversRead: true }));
    const here = { ...pageStatus('here'), cwd: '/one' };
    useSessions.setState({ engine: new Map([[here.appSessionId, here]]) });
    mountWith(client);
    await screen.findAllByText('notion');
    const user = document.querySelector('[data-connector="notion"][data-connector-scope="user"]') as HTMLElement;
    expect(within(user).getByText('Shadowed by MAWS’s notion server')).toBeTruthy();
    expect(within(user).queryByRole('button', { name: 'Sign in to notion' })).toBeNull();
  });

  it('two project files configuring one name: each row reads its own file’s posture and result; the nearer one is used', async () => {
    const outerFile = '/.mcp.json';
    const innerFile = '/one/.mcp.json';
    let innerPrint = 'print-inner';
    backend.script('catalog.postures', () => ({ servers: [
      { name: 'notion', scope: 'project', path: outerFile, authPosture: 'no_auth', fingerprint: 'print-outer', revision: null, iconUrl: null },
      { name: 'notion', scope: 'project', path: innerFile, authPosture: 'auth_required', fingerprint: innerPrint, revision: null, iconUrl: null },
    ], plugins: [] }));
    backend.script('customization.inventory', () => ({ skills: [], servers: [{ name: 'notion', scope: 'project', path: outerFile, transport: 'http' }, { name: 'notion', scope: 'project', path: innerFile, transport: 'http' }], warnings: [], serversRead: true }));
    backend.script('connectors.signIn', () => ({ opId: 'op-inner' }));
    const here = { ...pageStatus('here'), cwd: '/one' };
    useSessions.setState({ engine: new Map([[here.appSessionId, here]]) });
    mountWith(fresh());
    await screen.findAllByText('notion');
    const rows = () => [...document.querySelectorAll('[data-connector="notion"]')] as HTMLElement[];
    const [outer, inner] = rows();
    expect(within(outer!).getByText(outerFile)).toBeTruthy();
    expect(within(outer!).getByText('Shadowed by the project entry')).toBeTruthy();
    expect(await within(inner!).findByText('Sign in needed')).toBeTruthy(); // the inner file's posture, not the outer one's
    fireEvent.click(within(inner!).getByRole('button', { name: 'Sign in to notion' }));
    await waitFor(() => expect(backend.calls.some((call) => call.command === 'connectors.signIn')).toBe(true));
    act(() => heard({ opId: 'op-inner', name: 'notion', state: 'done', reason: null, message: null, where: 'here' }));
    expect(await within(rows()[1]!).findByText('Signed in · connected here')).toBeTruthy();
    // the inner file's endpoint replaced: its result was not for it
    innerPrint = 'print-inner-2';
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await within(rows()[1]!).findByText('Sign in needed')).toBeTruthy();
    expect(within(rows()[1]!).queryByText('Signed in · connected here')).toBeNull();
  });

  // UX wave U11a M8 (§A, "Who offers Sign in"): a row of MAWS's own list signs in through a ready session on this Mac whose
  // status lists the name, sending the revision of the configuration the row was drawn with; with no revision (an engine
  // host of an earlier build) it offers nothing, and with no such session it says to open one.
  describe('a row of MAWS’s own list', () => {
    const OWN = { name: 'fx-own', scope: 'app', path: '/maws/machine-settings.json', transport: 'http' } as const;
    const ownPosture = (revision: string | null) => backend.script('catalog.postures', () => ({ servers: [{ name: 'fx-own', scope: 'app', path: OWN.path, authPosture: 'auth_required', fingerprint: 'print-own', revision, iconUrl: null }], plugins: [] }));
    const holding = (bare: string, cwd: string, names: string[]) => ({ ...pageStatus(bare), cwd, mcpServers: names.map((name) => ({ name, status: 'needs-auth', source: null })) });
    // the disk row, not the live list's line of the same name below it
    const ownRow = () => waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-connector="fx-own"][data-connector-scope="app"]');
      expect(found).not.toBeNull();
      return found!;
    });
    beforeEach(() => {
      backend.script('customization.inventory', () => ({ skills: [], servers: [OWN], warnings: [], serversRead: true }));
      backend.script('connectors.signInDynamicServer', () => ({ opId: 'op-own' }));
    });

    it('offers Sign in while a ready session holds the server, and sends the revision the row was drawn with to that session', async () => {
      const bare = holding('bare', '/one', []); // the page's attached session, which does not list it
      const holder = holding('holder', '/two', ['fx-own']);
      useSessions.setState({ engine: new Map([[bare.appSessionId, bare], [holder.appSessionId, holder]]) });
      ownPosture('rev-1');
      mountWith(fresh());
      const row = await ownRow();
      fireEvent.click(await within(row).findByRole('button', { name: 'Sign in to fx-own' }));
      await waitFor(() => expect(backend.calls.filter((call) => call.command === 'connectors.signInDynamicServer').map((call) => call.input)).toEqual([{ name: 'fx-own', appSessionId: 'holder', entry: { revision: 'rev-1' } }]));
      act(() => heard({ opId: 'op-own', name: 'fx-own', state: 'waiting_callback', reason: null, message: null, where: null }));
      expect(within(row).getByText('Finish signing in in your browser…')).toBeTruthy();
      act(() => heard({ opId: 'op-own', name: 'fx-own', state: 'done', reason: null, message: null, where: 'here' }));
      expect(within(row).getByText('Signed in · connected here')).toBeTruthy();
    });

    // P7 run 43386195217: a session started with no message has had no init frame, so its status in the sessions store
    // lists no server; its mcp_status, which the page reads for its attached session, lists it
    it('offers Sign in through the attached session whose mcp_status lists the server, before its first turn', async () => {
      const idle = holding('idle', '/one', []); // the page's attached session: no first turn, so the store lists nothing
      useSessions.setState({ engine: new Map([[idle.appSessionId, idle]]) });
      backend.script('session.mcpStatus', () => ({ mcpServers: [{ name: 'fx-own', status: 'needs-auth', scope: 'dynamic' }] }));
      ownPosture('rev-1');
      mountWith(fresh());
      const row = await ownRow();
      fireEvent.click(await within(row).findByRole('button', { name: 'Sign in to fx-own' }));
      await waitFor(() => expect(backend.calls.filter((call) => call.command === 'connectors.signInDynamicServer').map((call) => call.input)).toEqual([{ name: 'fx-own', appSessionId: 'idle', entry: { revision: 'rev-1' } }]));
      expect(row.querySelector('[data-sign-in-needs-session]')).toBeNull();
    });

    // UX wave U11h, the branch panel's ruling (2026-11-16, UTC): the attached session's answer, once it exists, is its list
    // whole; the init's list counts only before it
    it('a server the attached session’s mcp_status no longer lists is not read from its init’s list: the session that holds it signs it in', async () => {
      const bare = holding('bare', '/one', ['fx-own']); // the page's attached session, whose init listed it
      const holder = holding('holder', '/two', ['fx-own']);
      useSessions.setState({ engine: new Map([[bare.appSessionId, bare], [holder.appSessionId, holder]]) });
      backend.script('session.mcpStatus', () => ({ mcpServers: [] })); // its answer does not
      ownPosture('rev-1');
      const client = fresh();
      mountWith(client);
      const row = await ownRow();
      await waitFor(() => expect(client.getQueryCache().getAll().some((query) => query.queryKey[1] === 'session.mcpStatus' && query.state.data !== undefined)).toBe(true));
      await act(async () => {});
      fireEvent.click(await within(row).findByRole('button', { name: 'Sign in to fx-own' }));
      await waitFor(() => expect(backend.calls.filter((call) => call.command === 'connectors.signInDynamicServer').map((call) => call.input)).toEqual([{ name: 'fx-own', appSessionId: 'holder', entry: { revision: 'rev-1' } }]));
    });

    it('offers no Sign in while the row has no revision', async () => {
      const holder = holding('holder', '/two', ['fx-own']);
      useSessions.setState({ engine: new Map([[holder.appSessionId, holder]]) });
      ownPosture(null);
      mountWith(fresh());
      const row = await ownRow();
      expect(await within(row).findByText('Sign in needed')).toBeTruthy();
      expect(within(row).queryByRole('button', { name: 'Sign in to fx-own' })).toBeNull();
      expect(row.querySelector('[data-sign-in-needs-session]')).toBeNull();
    });

    it('with no ready session on this Mac holding it, says to open one and sends nothing', async () => {
      const other = holding('other', '/one', ['notion']);
      const remote = { ...holding('on-mini', '/one', ['fx-own']), appSessionId: addressOf(OTHER_MACHINE, 'on-mini' as AppSessionId) };
      useSessions.setState({ engine: new Map([[other.appSessionId, other], [remote.appSessionId, remote]]) });
      ownPosture('rev-1');
      mountWith(fresh());
      const row = await ownRow();
      expect(await within(row).findByText('Open a session, then sign in')).toBeTruthy();
      expect(within(row).queryByRole('button', { name: 'Sign in to fx-own' })).toBeNull();
      expect(backend.calls.filter((call) => call.command === 'connectors.signInDynamicServer')).toEqual([]);
    });

    it('shows a sign-in the dialog runs while it runs, and not its finished result', async () => {
      const holder = holding('holder', '/two', ['fx-own']);
      useSessions.setState({ engine: new Map([[holder.appSessionId, holder]]) });
      ownPosture('rev-1');
      mountWith(fresh());
      const row = await ownRow();
      await within(row).findByRole('button', { name: 'Sign in to fx-own' });
      await act(() => startSignInDynamic({ name: 'fx-own' }, null, holder.appSessionId)); // the dialog's press: no revision, no fingerprint
      act(() => heard({ opId: 'op-own', name: 'fx-own', state: 'waiting_callback', reason: null, message: null, where: null }));
      expect(within(row).getByText('Finish signing in in your browser…')).toBeTruthy();
      act(() => heard({ opId: 'op-own', name: 'fx-own', state: 'done', reason: null, message: null, where: 'here' }));
      expect(within(row).queryByText('Signed in · connected here')).toBeNull();
      expect(within(row).getByText('Sign in needed')).toBeTruthy();
    });
  });

  it('an authless server reads No sign-in needed and offers no sign-in', async () => {
    const client = fresh();
    posture(client, 'notion', 'no_auth');
    mountWith(client);
    const row = (await screen.findByText('notion')).closest('li')!;
    expect(await within(row).findByText('No sign-in needed')).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Sign in to notion' })).toBeNull();
  });

  it('Remove opens the sheet with the exact command and file, behind the acknowledgement and Details, then runs claude mcp remove', async () => {
    backend.script('plugins.env', () => ({ binary: '/engine/claude', binaryError: null, configHome: '/config', globalConfig: '/config/.claude.json' }));
    backend.script('connectors.remove', () => ({ opId: 'remove-1' }));
    mountWith(fresh());
    fireEvent.click(await screen.findByRole('button', { name: 'Remove notion' }));
    const sheet = await screen.findByRole('dialog', { name: 'Remove notion?' });
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Details' }));
    const argv = await within(sheet).findByText('claude mcp remove notion --scope user');
    expect(JSON.parse(argv.getAttribute('data-plugins-argv')!)).toEqual(['mcp', 'remove', 'notion', '--scope', 'user']);
    expect(within(sheet).getByText('/config/.claude.json')).toBeTruthy();
    const submit = within(sheet).getByRole('button', { name: 'Remove' });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(sheet).getByRole('checkbox'));
    fireEvent.click(submit);
    await waitFor(() => expect(backend.calls.filter((call) => call.command === 'connectors.remove').map((call) => call.input)).toEqual([{ cwd: '/one', binary: '/engine/claude', name: 'notion', scope: 'user' }]));
  });

  it('Remove of an entry from a parent directory’s .mcp.json runs in that directory and names that file (sweep#2)', async () => {
    backend.script('plugins.env', () => ({ binary: '/engine/claude', binaryError: null, configHome: '/config', globalConfig: '/config/.claude.json' }));
    backend.script('connectors.remove', () => ({ opId: 'remove-1' }));
    backend.script('customization.inventory', () => ({ skills: [], servers: [{ name: 'notion', scope: 'project', path: '/.mcp.json', transport: 'http' }], warnings: [], serversRead: true }));
    mountWith(fresh());
    fireEvent.click(await screen.findByRole('button', { name: 'Remove notion' }));
    const sheet = await screen.findByRole('dialog', { name: 'Remove notion?' });
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Details' }));
    await within(sheet).findByText('claude mcp remove notion --scope project');
    expect(within(sheet).getByText('/.mcp.json')).toBeTruthy(); // the file the entry is in, not /one/.mcp.json
    fireEvent.click(within(sheet).getByRole('checkbox'));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(backend.calls.filter((call) => call.command === 'connectors.remove').map((call) => call.input)).toEqual([{ cwd: '/', binary: '/engine/claude', name: 'notion', scope: 'project' }]));
  });

  it('Discover without any copy of Anthropic’s directory says so, with Retry', async () => {
    backend.script('catalog.sources', () => [{ key: 'directory:servers', label: 'Anthropic’s directory: connectors', fetchedAt: null, state: 'unavailable', dropped: 0 }]);
    backend.script('catalog.refresh', () => []);
    mountWith(fresh());
    fireEvent.click(await screen.findByRole('radio', { name: 'Discover' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Anthropic’s directory is unavailable.');
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(backend.calls.some((call) => call.command === 'catalog.refresh')).toBe(true));
  });
});

// UX wave U11g (docs/doperpowers/plans/2026-11-14-ux-wave-U11g-custom-connector.md, "Where", "After Add", §D, §G): the
// action at the head of My items, the read of what is configured here at each opening, the add's line at the head of
// the list, and the engine host's refusal there.
describe('Connectors › Add custom connector', () => {
  const READY_ENV = { binary: '/engine/claude', binaryError: null, configHome: '/config', globalConfig: '/config/.claude.json' };
  const NOTION = { name: 'notion', scope: 'user', path: '/config/.claude.json', transport: 'http' } as const;
  const listed = (servers: readonly object[]) => ({ skills: [], servers, warnings: [], serversRead: true });
  const deferred = () => {
    let resolve!: (value: unknown) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise((done, failed) => ((resolve = done), (reject = failed)));
    return { promise, resolve, reject };
  };
  let emit: (name: string, payload: unknown) => void;
  beforeEach(() => {
    backend.script('plugins.env', () => READY_ENV);
    backend.script('customization.inventory', () => listed([NOTION]));
    // the plugin events, sent by the test as the engine host would
    const base = window.maws!;
    const listeners = new Map<string, Set<(payload: unknown) => void>>();
    window.maws = {
      ...base,
      on(name, listener) {
        if (!name.startsWith('plugins.')) return base.on(name, listener);
        const set = listeners.get(name) ?? new Set();
        listeners.set(name, set);
        const entry = listener as (payload: unknown) => void;
        set.add(entry);
        return () => void set.delete(entry);
      },
    };
    emit = (name, payload) => act(() => listeners.get(name)?.forEach((listener) => listener(payload)));
  });
  const mountFresh = () => mountCustomize({ view: 'mine', show: 'connectors' });
  const inventoryReads = () => backend.calls.filter((call) => call.command === 'customization.inventory').length;
  const openSheet = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Add custom connector…' }));
    const sheet = await screen.findByRole('dialog', { name: 'Add custom connector' });
    await within(sheet).findByRole('button', { name: 'Details' }); // plugins.env answered
    return sheet;
  };
  const type = (sheet: HTMLElement, selector: string, value: string) => fireEvent.change(sheet.querySelector(selector)!, { target: { value } });
  const remote = (sheet: HTMLElement, name: string, value = 'value-one') => {
    type(sheet, '[data-connector-name]', name);
    type(sheet, '[data-connector-url-field]', 'https://files.example.test/mcp');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add header' }));
    type(sheet, '[data-connector-row-name]', 'X-Probe-Key');
    type(sheet, '[data-connector-value]', value);
  };
  const addButton = (sheet: HTMLElement) => within(sheet).getByRole('button', { name: 'Add' }) as HTMLButtonElement;
  const line = (key: string) => document.querySelector(`[data-connector-adding="${key}"]`) as HTMLElement | null;
  const done = (opId: string, outcome: unknown) => emit('plugins.operation', { opId, action: 'mcp-add', target: 'files-probe', phase: 'done', outcome });

  it('stands at the head of My items before Refresh, on a project’s page and on the user configuration’s, not in Discover; it opens with Remote (HTTP), all projects and Details closed', async () => {
    mountFresh();
    const action = await screen.findByRole('button', { name: 'Add custom connector…' });
    expect(action.closest('[data-customize-header]')).not.toBeNull(); // UX wave U11c: the page's head
    expect(action.nextElementSibling!.textContent).toBe('Refresh');
    let sheet = await openSheet();
    expect((within(sheet).getByRole('radio', { name: 'Remote (HTTP)' }) as HTMLInputElement).checked).toBe(true);
    expect((within(sheet).getByRole('radio', { name: 'All projects' }) as HTMLInputElement).checked).toBe(true);
    expect(within(sheet).getByRole('radio', { name: 'One only' })).toBeTruthy();
    expect(within(sheet).getByRole('radio', { name: 'One, shared in its .mcp.json' })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Details' }).getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('radio', { name: 'Discover' }));
    expect(screen.queryByRole('button', { name: 'Add custom connector…' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'My items' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), { target: { value: '' } });
    sheet = await openSheet();
    expect(within(sheet).queryByRole('radio', { name: 'All projects' })).toBeNull();
    expect(sheet.querySelector('[data-connector-add-to]')!.textContent).toBe('All projects');
  });

  it('held open: with an older answer in hand Add waits for the opening’s read; a name it holds is refused with that entry; without it Add is enabled; a failure offers Retry', async () => {
    const reads: ReturnType<typeof deferred>[] = [];
    let first = true;
    backend.script('customization.inventory', () => {
      if (first) return ((first = false), listed([NOTION]));
      reads.push(deferred());
      return reads.at(-1)!.promise;
    });
    mountFresh();
    await waitFor(() => expect(document.querySelector('[data-connector="notion"]')).not.toBeNull());
    const before = inventoryReads();
    let sheet = await openSheet();
    expect(inventoryReads()).toBe(before + 1); // the opening reads again
    remote(sheet, 'files-probe');
    expect(addButton(sheet).disabled).toBe(true);
    expect(within(sheet).getByRole('status').textContent).toBe('Reading what is configured here…');
    await act(async () => reads[0].resolve(listed([NOTION, { name: 'files-probe', scope: 'project', path: '/one/.mcp.json', transport: 'http' }])));
    await waitFor(() => expect(sheet.querySelector('[data-connector-problem]')?.textContent).toBe('This name is already configured here (project scope, /one/.mcp.json).'));
    expect(addButton(sheet).disabled).toBe(true);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));

    sheet = await openSheet();
    remote(sheet, 'files-probe');
    expect(addButton(sheet).disabled).toBe(true); // the answer in hand holds the name, and vouches for nothing now
    expect(sheet.querySelector('[data-connector-problem]')).toBeNull();
    await act(async () => reads[1].resolve(listed([NOTION])));
    await waitFor(() => expect(addButton(sheet).disabled).toBe(false));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));

    sheet = await openSheet();
    remote(sheet, 'files-probe');
    await act(async () => reads[2].reject(new WidgetBackendError({ code: 'internal', message: 'the engine host is not running' })));
    const alert = await within(sheet).findByRole('alert');
    expect(alert.textContent).toContain('What is configured here couldn’t be read: the engine host is not running');
    expect(addButton(sheet).disabled).toBe(true);
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(reads).toHaveLength(4));
    expect(addButton(sheet).disabled).toBe(true);
  });

  it('held open: opened during the page’s first read, that read’s answer alone does not enable Add; the read begun after it does', async () => {
    const reads: ReturnType<typeof deferred>[] = [];
    backend.script('customization.inventory', () => {
      reads.push(deferred());
      return reads.at(-1)!.promise;
    });
    mountFresh();
    await waitFor(() => expect(reads).toHaveLength(1)); // the page's first read, out
    const sheet = await openSheet();
    remote(sheet, 'files-probe');
    expect(addButton(sheet).disabled).toBe(true);
    await act(async () => reads[0].resolve(listed([NOTION])));
    await waitFor(() => expect(reads).toHaveLength(2)); // a read begun after the first ended
    expect(addButton(sheet).disabled).toBe(true);
    expect(within(sheet).getByRole('status').textContent).toBe('Reading what is configured here…');
    await act(async () => reads[1].resolve(listed([NOTION, { name: 'files-probe', scope: 'user', path: '/config/.claude.json', transport: 'http' }])));
    await waitFor(() => expect(sheet.querySelector('[data-connector-problem]')?.textContent).toBe('This name is already configured here (user scope, /config/.claude.json).'));
    expect(addButton(sheet).disabled).toBe(true);
    type(sheet, '[data-connector-name]', 'files-probe-2');
    expect(addButton(sheet).disabled).toBe(false);
    expect(reads).toHaveLength(2);
  });

  it('held open: the name is added elsewhere after the sheet’s read; Add sends connectors.addJson, and the engine host’s refusal reads on the add’s line with its scope', async () => {
    backend.script('connectors.addJson', () => ({ opId: 'add-1' }));
    mountFresh();
    const sheet = await openSheet();
    remote(sheet, 'files-probe');
    fireEvent.click(within(sheet).getByRole('radio', { name: 'One only' }));
    await waitFor(() => expect(addButton(sheet).disabled).toBe(false));
    fireEvent.click(addButton(sheet));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(backend.calls.filter((call) => call.command === 'connectors.addJson').map((call) => call.input)).toEqual([{ cwd: '/one', binary: '/engine/claude', name: 'files-probe', scope: 'local', entry: { type: 'http', url: 'https://files.example.test/mcp', headers: [{ name: 'X-Probe-Key', value: 'value-one' }] }, folder: '/one' }]));
    expect(backend.calls.filter((call) => call.command === 'connectors.add')).toEqual([]);
    await waitFor(() => expect(line('connector:add:local:files-probe')?.textContent).toContain('Working…'));
    done('add-1', { ok: false, error: { code: 'spawn_failed', message: 'files-probe is already configured here (user scope). Nothing was added.', failureCode: 'name_configured', shownCommand: null } });
    const failed = line('connector:add:local:files-probe')!;
    expect(failed.firstElementChild!.textContent).toBe('files-probe');
    expect(within(failed).getByRole('status').textContent).toBe('files-probe is already configured here (user scope). Nothing was added. · name_configured');
    expect(within(failed).getByRole('status').className).toContain('text-danger');
  });

  it('held open: two adds; the first fails in its words and code while the second works; the second ends well, its line leaves and its row comes with the list; nothing drawn holds a value', async () => {
    let receipts = 0;
    backend.script('connectors.addJson', () => ({ opId: `add-${++receipts}` }));
    let servers: object[] = [NOTION];
    backend.script('customization.inventory', () => listed(servers));
    mountFresh();
    let sheet = await openSheet();
    remote(sheet, 'files-probe', 'value-one');
    await waitFor(() => expect(addButton(sheet).disabled).toBe(false));
    fireEvent.click(addButton(sheet));
    await waitFor(() => expect(line('connector:add:user:files-probe')?.textContent).toContain('Working…'));
    await waitFor(() => expect(within(line('connector:add:user:files-probe')!).queryByRole('button', { name: 'Stop' })).not.toBeNull()); // today's line: Stop while the CLI runs
    emit('plugins.operation', { opId: 'add-1', action: 'mcp-add', target: 'files-probe', phase: 'output', line: 'Checking the configuration' });
    expect(within(line('connector:add:user:files-probe')!).getByRole('status').textContent).toBe('Checking the configuration');

    sheet = await openSheet();
    type(sheet, '[data-connector-name]', 'files-probe-2');
    fireEvent.click(within(sheet).getByRole('radio', { name: 'Local command' }));
    type(sheet, '[data-connector-command-field]', '/opt/probe/bin/files-probe');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add variable' }));
    type(sheet, '[data-connector-row-name]', 'MODE');
    type(sheet, '[data-connector-value]', 'value-two');
    await waitFor(() => expect(addButton(sheet).disabled).toBe(false));
    fireEvent.click(addButton(sheet));
    await waitFor(() => expect(line('connector:add:user:files-probe-2')?.textContent).toContain('Working…'));

    done('add-1', { ok: false, error: { code: 'cli_failed', message: 'MCP server files-probe already exists in user config', failureCode: null, shownCommand: null } });
    expect(within(line('connector:add:user:files-probe')!).getByRole('status').textContent).toBe('MCP server files-probe already exists in user config · cli_failed');
    expect(line('connector:add:user:files-probe-2')!.textContent).toContain('Working…');

    servers = [NOTION, { name: 'files-probe-2', scope: 'user', path: '/config/.claude.json', transport: 'stdio' }];
    emit('plugins.operation', { opId: 'add-2', action: 'mcp-add', target: 'files-probe-2', phase: 'done', outcome: { ok: true, result: { command: 'mcp add-json', outcome: 'ok', message: 'Added stdio MCP server files-probe-2 to user config', name: 'files-probe-2', scope: 'user' } } });
    emit('plugins.changed', {});
    expect(line('connector:add:user:files-probe-2')).toBeNull();
    await waitFor(() => expect(document.querySelector('[data-connector="files-probe-2"]')?.textContent).toContain('user scope · stdio'));
    expect(within(document.querySelector<HTMLElement>('[data-connector="files-probe-2"]')!).getByRole('button', { name: 'Remove files-probe-2' })).toBeTruthy();
    expect(line('connector:add:user:files-probe')).not.toBeNull(); // a failed line stays
    expect(document.body.textContent).not.toMatch(/value-one|value-two/);
  });

  it('a refused send (an engine host of an older build) reads the transport’s words on the line, and nothing else changes', async () => {
    backend.script('connectors.addJson', () => {
      throw new WidgetBackendError({ code: 'unknown_command', message: 'connectors.addJson is not a command here' });
    });
    mountFresh();
    const sheet = await openSheet();
    remote(sheet, 'files-probe');
    await waitFor(() => expect(addButton(sheet).disabled).toBe(false));
    fireEvent.click(addButton(sheet));
    await waitFor(() => expect(line('connector:add:user:files-probe')?.textContent).toContain('connectors.addJson is not a command here · showing the last value it reported'));
    expect([...document.querySelectorAll('[data-connector]')].map((row) => row.getAttribute('data-connector'))).toEqual(['notion']);
  });
});
