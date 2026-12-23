// `/skills` over the fixture-backed widget backend, P2-B's skills library (§5.10): a row's detail, the groups waiting for
// the plugin list, a failed plugin list, and Desktop's failed state.
import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { InstalledPlugin } from '@shared/ipc/schema/plugins';
import { loadScenario } from '../../../../test/support/scenario';
import { createWidgetBackend, WidgetBackendError, type WidgetBackend } from '../../../../test/support/widget-backend';
import { at } from '../../../../test/support/machine';
import { registerFocusTarget, resetComposerStore } from '../stores/composer';
import { useSessions } from '../stores/sessions';
import { useLibraryStore } from './plugins/library-store';
import { useReadLoads } from './read';
import { SkillsWidget } from './SkillsWidget';

const ROOT = join(__dirname, '../../../..');
// P5 O6 M2: the backend is main (bare ids); the page holds the address
const BARE = 'app-7412a115' as AppSessionId;
const ID = at(BARE);
const lifted = (status: EngineSessionStatus): EngineSessionStatus => ({ ...status, appSessionId: at(status.appSessionId) });
let backend: WidgetBackend;
let cwd: string;

// 2.1.295's answer (U3 F4), with a built-in skill and an MCP one beside it
const skill = (name: string, source: string, description: string) => ({ name, display_name: name, description, source, tokens: 20, state: 'on', advertised: true, handles: {} });
const DIALOG = {
  skills: [
    skill('frontend-design:frontend-design', 'plugin', 'Guidance for distinctive, intentional visual design. Long enough to be cut on the row and whole in the detail.'),
    skill('p2b-project', 'project', 'A project skill'),
    skill('p2b-user', 'user', 'A skill of your own'),
    skill('debug', 'built-in', 'Debug the session'),
    skill('lookup', 'mcp', 'Look a thing up'),
  ],
};
const installed = (): InstalledPlugin => ({
  id: 'frontend-design@claude-plugins-official',
  name: 'frontend-design',
  marketplace: 'claude-plugins-official',
  version: '1.0.0',
  scope: 'project',
  enabled: true,
  projectPath: cwd,
  installPath: '/cfg/plugins/cache/claude-plugins-official/frontend-design/1.0.0',
  errors: [],
  notes: [],
  installedAt: null,
  lastUpdated: null,
  projectEnabled: true,
  here: true,
  coversHere: true,
});

beforeEach(() => {
  backend = createWidgetBackend({ root: ROOT, statuses: loadScenario(join(ROOT, 'test/fixtures/shell/nine-sessions.json')).engine });
  cwd = lifted(backend.status(BARE)).cwd;
  backend.script('plugins.list', () => ({ plugins: [installed()] }));
  backend.script('marketplaces.list', () => ({ marketplaces: [{ name: 'claude-plugins-official', source: 'github', locator: 'anthropics/claude-plugins-official', installLocation: '/cfg/plugins/marketplaces/claude-plugins-official' }] }));
  backend.script('plugins.manifest', () => ({ manifests: [] }));
  window.maws = backend.bridge();
  useSessions.setState({ engine: new Map([[ID, lifted(backend.status(BARE))]]) });
});
afterEach(() => {
  cleanup();
  useSessions.setState({ engine: new Map(), records: new Map(), digests: new Map() });
  useReadLoads.setState({ loads: new Map() });
  useLibraryStore.setState(useLibraryStore.getInitialState());
  resetComposerStore();
  delete (window as { maws?: unknown }).maws;
});

const mount = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SkillsWidget appSessionId={ID} args="" close={() => {}} />
    </QueryClientProvider>,
  );
const group = (name: string) => screen.getByRole('region', { name });
const rowsOf = (scope: HTMLElement) => within(scope).getAllByRole('listitem').map((li) => li.getAttribute('data-skill-row'));
const opened = async () => {
  mount();
  await waitFor(() => expect(screen.getByRole('region', { name: 'In this project' })).toBeTruthy());
};

describe('skills widget: the library', () => {
  beforeEach(() => backend.script('session.getSkillsDialog', () => DIALOG));

  it('a row’s click opens its detail (the whole description, the source, the plugin) with Use in chat; Back and ⌘[ return', async () => {
    const insertText = vi.fn();
    registerFocusTarget(ID, { focusEditor: () => {}, focusFrame: () => {}, insertText });
    await opened();
    fireEvent.click(screen.getByRole('button', { name: 'View frontend-design' }));
    const detail = document.querySelector<HTMLElement>('[data-skill-detail]')!;
    expect(detail.getAttribute('data-skill-detail')).toBe('frontend-design:frontend-design');
    const onRow = document.querySelector('[data-skill-row="frontend-design:frontend-design"] [data-item-image]')!;
    expect([detail.querySelector('[data-item-image]')!.textContent, detail.querySelector('[data-item-image]')!.getAttribute('data-tile-colour')]).toEqual([onRow.textContent, onRow.getAttribute('data-tile-colour')]); // one tile, row and detail
    expect(detail.querySelector('[data-item-image]')!.className).toContain('size-11'); // the detail head keeps its 44px box
    expect(detail.textContent).toContain('Long enough to be cut on the row and whole in the detail.');
    expect(detail.textContent).toContain('/frontend-design:frontend-design');
    expect(detail.textContent).toContain('Frontend design');
    expect(detail.textContent).toContain('plugin');
    expect(document.querySelector('[data-skills-list]')!.className).toContain('hidden'); // the list kept beneath it
    expect(screen.queryByRole('searchbox', { name: 'Search skills' })).toBeNull(); // the list's controls leave with it
    fireEvent.click(screen.getByRole('button', { name: 'Back to Skills' }));
    expect(document.querySelector('[data-skill-detail]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'View p2b-user' }));
    fireEvent.keyDown(document.querySelector('[data-skill-detail]')!, { key: '[', metaKey: true });
    expect(document.querySelector('[data-skill-detail]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'View debug' }));
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-skill-detail]')!).getByRole('button', { name: 'Use in chat' }));
    expect(insertText).toHaveBeenCalledWith('/debug ');
  });

  it('keeps the plugins’ groups waiting for the plugin list, so no row moves under the pointer', async () => {
    let listed: (value: unknown) => void = () => {};
    backend.script('plugins.list', () => new Promise((resolve) => (listed = resolve)));
    mount();
    await waitFor(() => expect(backend.calls.some((c) => c.subtype === 'get_skills_dialog')).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector('[data-skill-row]')).toBeNull();
    listed({ plugins: [installed()] });
    await waitFor(() => expect(rowsOf(group('In this project'))).toEqual(['frontend-design:frontend-design', 'p2b-project']));
  });

  it('a failed plugin list still draws the skills, the plugin’s skill then credited by its own name', async () => {
    backend.script('plugins.list', () => {
      throw new WidgetBackendError({ code: 'internal', message: 'the CLI failed' });
    });
    mount();
    await waitFor(() => expect(document.querySelector('[data-skill-row="frontend-design:frontend-design"]')).toBeTruthy());
    expect(document.querySelector('[data-skill-row="frontend-design:frontend-design"]')!.closest('[data-skills-group]')!.getAttribute('data-skills-group')).toBe('added');
    expect(document.querySelector('[data-skill-row="frontend-design:frontend-design"] [data-skill-badge]')!.textContent).toBe('Frontend design');
  });
});

describe('skills widget: states', () => {
  it('a failed read says it could not load the skills, in the read’s words, with Retry', async () => {
    let fail = true;
    backend.script('session.getSkillsDialog', () => {
      if (fail) throw new WidgetBackendError({ code: 'internal', message: 'get_skills_dialog failed' });
      return DIALOG;
    });
    mount();
    await waitFor(() => expect(screen.getByText("Couldn't load your skills.")).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toContain('get_skills_dialog failed');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByRole('region', { name: 'In this project' })).toBeTruthy());
  });
});
