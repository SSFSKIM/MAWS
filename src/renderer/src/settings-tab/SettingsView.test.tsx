// The Settings tab (C11 execution document, Interfaces "Settings tab"; M5 pins): what its rows decide over settings and
// the machine's answers, each writing its own field through `settings.set`. The rows drawn are rows.test.tsx's.
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PreloadBridge, Settings } from '@shared/ipc/schema';
import { machineSettingsDefaults, SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { useGateway } from '../gateway/store';
import { useNotices } from '../stores/notices';
import { useSettings } from '../stores/settings';
import { settingsBridge, VOICE_HELPER, type SettingsBridge } from '../test-support/settings-bridge';
import { SettingsView } from './SettingsView';
// C12 start
import type { EngineSessionStatus } from '@shared/engine/status';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../test/support/builders';
import { at } from '../../../../test/support/machine';
import { resetBudgetStore, useBudget } from '../budget/store';
import { useSessions } from '../stores/sessions';
// C12 end

let b: SettingsBridge;

function renderView(initial: Settings = SETTINGS_DEFAULTS_V21, section: Parameters<typeof SettingsView>[0]['section'] = null, answers: SettingsBridge['answers'] = {}) {
  b = settingsBridge(initial);
  Object.assign(b.answers, answers); // before the first render, so the sections' first reads see them
  window.maws = b.bridge;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SettingsView section={section} />
    </QueryClientProvider>,
  );
}
const row = (label: string) => screen.getByRole('group', { name: label });
const settings = () => useSettings.getState().state!.settings;

beforeEach(() => {
  useGateway.setState({ relay: null, directLogin: new Map() });
});
afterEach(() => {
  cleanup();
  useSettings.setState({ state: null });
  useNotices.setState({ notices: [] });
  delete (window as { maws?: PreloadBridge }).maws;
  vi.restoreAllMocks();
});

describe('settings tab: the rows that decide something', () => {
  it('Sessions: the subagent model suggests the Claude values alone, and an emptied field clears it', async () => {
    renderView();
    const field = within(row('Subagent model')).getByRole('combobox') as HTMLInputElement;
    await vi.waitFor(() => expect(b.calls).toContainEqual({ name: 'engine.models', input: { refresh: false, gateway: 'gateway' } }));
    // the Claude values of the default route's catalogue, never a gateway alias
    const suggestions = () => [...document.getElementById(field.getAttribute('list')!)!.querySelectorAll('option')].map((o) => o.value);
    await vi.waitFor(() => expect(suggestions()).toEqual(['default', 'sonnet', 'haiku']));
    fireEvent.change(field, { target: { value: 'sonnet' } });
    fireEvent.blur(field);
    await vi.waitFor(() => expect(b.sets).toEqual([{ engine: { subagentModel: 'sonnet' } }]));
    fireEvent.change(field, { target: { value: '  ' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await vi.waitFor(() => expect(b.sets.at(-1)).toEqual({ engine: { subagentModel: null } }));
  });

  // P5 O7 M9 ("The default, without a v2"): the machine's default route, read and chosen through `machineSettings.*` on this
  // machine, where `defaultRoute` is the resolved default (machine-route.json's, else the rule); the legacy field is the
  // daemon's to write
  it('Gateway: the default route offers the machine’s own route and round-trips through the machine’s settings', async () => {
    let held: 'gateway' | 'direct' | 'machine' = 'machine';
    const answers = {
      'machineSettings.get': () => ({ settings: machineSettingsDefaults(), version: 1, defaultRoute: held }),
      'machineSettings.set': (input: unknown) => {
        held = (input as { defaultRoute: typeof held }).defaultRoute;
        return { settings: machineSettingsDefaults(), defaultRoute: held };
      },
    };
    const { unmount } = renderView(SETTINGS_DEFAULTS_V21, null, answers);
    const radio = (name: string) => within(row('Default route')).getByRole<HTMLInputElement>('radio', { name });
    await vi.waitFor(() => expect(radio('Machine’s own').checked).toBe(true));
    expect(within(row('Default route')).getAllByRole('radio').map((r) => r.parentElement?.textContent)).toEqual(['Machine’s own', 'ClaudeUsage relay', 'Direct']);
    fireEvent.click(radio('ClaudeUsage relay'));
    await vi.waitFor(() => expect(b.calls).toContainEqual({ name: 'machineSettings.set', input: { patch: {}, defaultRoute: 'gateway' } }));
    await vi.waitFor(() => expect(radio('ClaudeUsage relay').checked).toBe(true));
    expect(b.sets).toEqual([]); // the legacy field is the daemon's to write, from the route chosen
    unmount();
    renderView(SETTINGS_DEFAULTS_V21, null, answers); // reopened: read back from the machine
    await vi.waitFor(() => expect(within(row('Default route')).getAllByRole('radio')).toHaveLength(3));
    expect(within(row('Default route')).getByRole<HTMLInputElement>('radio', { name: 'ClaudeUsage relay' }).checked).toBe(true);
    fireEvent.click(within(row('Default route')).getByRole('radio', { name: 'Machine’s own' }));
    await vi.waitFor(() => expect(held).toBe('machine'));
  });

  it('Gateway: a machine whose daemon predates the machine route keeps the two legacy routes, and a dropped choice is said', async () => {
    renderView(SETTINGS_DEFAULTS_V21, null, { 'machineSettings.get': () => ({ settings: machineSettingsDefaults(), version: 1 }) });
    await vi.waitFor(() => expect(within(row('Default route')).getAllByRole('radio').map((r) => r.parentElement?.textContent)).toEqual(['ClaudeUsage relay', 'Direct']));
    fireEvent.click(within(row('Default route')).getByRole('radio', { name: 'Direct' }));
    await vi.waitFor(() => expect(b.sets).toEqual([{ gateway: { defaultRoute: 'direct' } }])); // the legacy patch, as before
    cleanup();
    // read as this build's, then answered by an older one: the choice did not take, and the words say why
    renderView(SETTINGS_DEFAULTS_V21, null, {
      'machineSettings.get': () => ({ settings: machineSettingsDefaults(), version: 1, defaultRoute: 'machine' }),
      'machineSettings.set': () => ({ settings: machineSettingsDefaults() }),
    });
    await vi.waitFor(() => expect(within(row('Default route')).getByRole<HTMLInputElement>('radio', { name: 'Machine’s own' }).checked).toBe(true));
    fireEvent.click(within(row('Default route')).getByRole('radio', { name: 'Direct' }));
    await vi.waitFor(() => expect(useNotices.getState().notices.map((n) => n.kind === 'toast' && n.text)).toContain('This machine’s mawsd predates the machine route; choose gateway or direct until it runs this build.'));
    expect(within(row('Default route')).getByRole<HTMLInputElement>('radio', { name: 'Machine’s own' }).checked).toBe(true);
  });

  it('Gateway: asks a running Direct session its login as the page opens, and no other session', async () => {
    const session = (id: string, over: Partial<EngineSessionStatus>) => ({ ...status(id), ...over, appSessionId: at(id as AppSessionId) });
    const verified = (id: string, by: 'direct' | 'routed') => ({ gateway: { ...status(id).gateway, verified: by } });
    const direct = session('app-direct', { process: 'ready', ...verified('app-direct', 'direct') });
    useSessions.setState({ engine: new Map([[direct.appSessionId, direct], ...[session('app-relay', { process: 'ready', ...verified('app-relay', 'routed') }), session('app-ended', { process: 'exited', ...verified('app-ended', 'direct') })].map((s) => [s.appSessionId, s] as const)]) });
    try {
      renderView(SETTINGS_DEFAULTS_V21, null, { 'session.getStatus': () => ({ sections: [] }) });
      await vi.waitFor(() => expect(b.calls.filter((c) => c.name === 'session.getStatus').map((c) => c.input)).toEqual([{ appSessionId: 'app-direct' }]));
    } finally {
      useSessions.setState({ engine: new Map() });
    }
  });

  // M5b fix round 3 (E): the option shown while the write is out goes back to the store's when the write is refused, and
  // the refusal is shown
  it('a segment whose write is refused puts the old option back and shows the refusal', async () => {
    renderView();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const invoke = b.bridge.invoke as unknown as ReturnType<typeof vi.fn<(name: string, input: unknown) => Promise<unknown>>>;
    const real = invoke.getMockImplementation()!;
    let refuse!: () => void;
    invoke.mockImplementation(async (name: string, input: unknown) => {
      if (name !== 'settings.set') return real(name, input);
      await new Promise<void>((resolve) => (refuse = resolve));
      return { ok: false, error: { code: 'host_unavailable', message: 'the machine daemon is not reachable' } };
    });
    const radio = (name: string) => within(row('Default route')).getByRole('radio', { name }) as HTMLInputElement;
    fireEvent.click(radio('Direct'));
    expect(radio('Direct').checked).toBe(true); // shown while the write is out
    await act(async () => refuse());
    await vi.waitFor(() => expect(useNotices.getState().notices).toEqual([expect.objectContaining({ kind: 'toast', level: 'warning', text: 'The setting was not saved · the machine daemon is not reachable' })]));
    expect(radio('ClaudeUsage relay').checked).toBe(true);
    expect(radio('Direct').checked).toBe(false);
    expect(error).toHaveBeenCalled();
  });

  it('a refused text field goes back to the saved value, and the same text can be tried again', async () => {
    renderView();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const invoke = b.bridge.invoke as unknown as ReturnType<typeof vi.fn<(name: string, input: unknown) => Promise<unknown>>>;
    const real = invoke.getMockImplementation()!;
    let refusals = 0;
    invoke.mockImplementation(async (name: string, input: unknown) => {
      if (name !== 'settings.set') return real(name, input);
      refusals++;
      return { ok: false, error: { code: 'internal', message: 'disk full' } };
    });
    const font = within(row('Monospace font')).getByRole('textbox') as HTMLInputElement;
    fireEvent.change(font, { target: { value: 'MesloLGM Nerd Font Mono' } });
    fireEvent.keyDown(font, { key: 'Enter' });
    await vi.waitFor(() => expect(font.value).toBe(''));
    expect(refusals).toBe(1);
    fireEvent.change(font, { target: { value: 'MesloLGM Nerd Font Mono' } });
    fireEvent.keyDown(font, { key: 'Enter' });
    await vi.waitFor(() => expect(refusals).toBe(2));
  });

  it('opens at the section it is given', () => {
    const scrolled: string[] = [];
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (this: HTMLElement) {
      scrolled.push(this.getAttribute('aria-labelledby') ?? '');
    });
    renderView(SETTINGS_DEFAULTS_V21, 'keyboard');
    expect(scrolled.at(-1)).toMatch(/keyboard/);
    expect(within(screen.getByRole('navigation', { name: 'Settings sections' })).getByRole('button', { name: 'Keyboard' }).getAttribute('aria-current')).toBe('true');
  });
});

// C12 start: Settings › Engine's memory budget rows (C12 execution document, Interfaces "Settings, version 4"): the
// budget in GB with one decimal stored in MiB, and the stateful servers.
describe('settings tab: the memory budget rows', () => {
  const GiB = 1024 * 1024;
  beforeEach(() => {
    resetBudgetStore();
    useBudget.getState().apply({ enabled: true, limitKiB: 8 * GiB, totalKiB: 3 * GiB, sampledAt: null, over: false, overWithoutCandidate: false, candidates: 0, settling: 0, releasing: null, blocked: [], lastRelease: null });
  });
  afterEach(() => {
    resetBudgetStore();
    useSessions.setState({ engine: new Map() });
  });

  it('Memory budget: a GB value with one decimal is stored in MiB; one below 0.5 GB or not a number is refused and the field goes back; Use default writes null', async () => {
    renderView();
    const field = within(row('Limit')).getByRole('textbox', { name: 'Memory budget' }) as HTMLInputElement; // W7: the row is the limit's
    fireEvent.change(field, { target: { value: '6.5' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await vi.waitFor(() => expect(b.sets).toEqual([{ engine: { memoryBudgetMiB: 6656 } }]));
    await vi.waitFor(() => expect(field.value).toBe('6.5'));
    for (const typed of ['0.4', 'lots']) {
      fireEvent.change(field, { target: { value: typed } });
      fireEvent.blur(field);
      await vi.waitFor(() => expect(field.value).toBe('6.5'));
    }
    expect(b.sets).toHaveLength(1);
    fireEvent.click(within(row('Limit')).getByRole('button', { name: 'Use default' }));
    await vi.waitFor(() => expect(b.sets.at(-1)).toEqual({ engine: { memoryBudgetMiB: null } }));
    expect(settings().engine.memoryBudgetMiB).toBeNull();
  });

  // Perf-under-load M14 (DL-21): the stateful servers' row is drawn whenever a session can be released, by the budget or
  // by the idle time; neither, and it is not (rows.test.tsx)
  it.each([
    [false, 15],
    [true, null],
  ])('Stateful MCP servers: drawn with the budget %s and the idle time %s', (budget, idleExitMinutes) => {
    renderView({ ...SETTINGS_DEFAULTS_V21, engine: { ...SETTINGS_DEFAULTS_V21.engine, memoryBudget: { enabled: budget } }, supervisor: { ...SETTINGS_DEFAULTS_V21.supervisor, idleExitMinutes } });
    expect(screen.queryAllByRole('group', { name: 'Stateful MCP servers' })).toHaveLength(1);
  });

  it('Stateful MCP servers: adds a typed name, suggests the names live sessions report, and removes a chip', async () => {
    useSessions.setState({ engine: new Map([['app-a' as AppSessionId, status('app-a', { mcpServers: [{ name: 'plugin:ptc:ptc', status: 'connected', source: 'plugin' }, { name: 'c12-kernel', status: 'pending', source: 'project' }] })]]) });
    renderView();
    const add = within(row('Stateful MCP servers')).getByRole('combobox', { name: 'Add a stateful MCP server' }) as HTMLInputElement;
    const suggestions = () => [...document.getElementById(add.getAttribute('list')!)!.querySelectorAll('option')].map((o) => o.value);
    expect(suggestions()).toEqual(['c12-kernel', 'plugin:ptc:ptc']);
    fireEvent.change(add, { target: { value: ' c12-kernel ' } });
    fireEvent.keyDown(add, { key: 'Enter' });
    await vi.waitFor(() => expect(b.sets).toEqual([{ engine: { statefulMcpServers: ['c12-kernel'] } }]));
    await vi.waitFor(() => expect(add.value).toBe(''));
    expect(suggestions()).toEqual(['plugin:ptc:ptc']);
    fireEvent.change(add, { target: { value: 'my-kernel' } });
    fireEvent.keyDown(add, { key: 'Enter' });
    await vi.waitFor(() => expect(settings().engine.statefulMcpServers).toEqual(['c12-kernel', 'my-kernel']));
    fireEvent.click(within(row('Stateful MCP servers')).getByRole('button', { name: 'Remove c12-kernel' }));
    await vi.waitFor(() => expect(b.sets.at(-1)).toEqual({ engine: { statefulMcpServers: ['my-kernel'] } }));
  });
});
// C12 end

it('keyboard section selection places focus in Appearance, so Tab enters its controls', async () => {
  const user = userEvent.setup();
  renderView();
  const appearance = within(screen.getByRole('navigation', { name: 'Settings sections' })).getByRole('button', { name: 'Appearance' });
  act(() => appearance.focus());
  await user.keyboard('{Enter}');
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Appearance' }));
  await user.tab();
  expect(screen.getByRole('region', { name: 'Appearance' }).contains(document.activeElement)).toBe(true);
});

// E9 start: Settings › Voice (E9 execution document, M4 pins): the recognition language as one field, and the System
// Settings pane for a denied permission.
describe('settings tab: Voice', () => {
  const status =
    (over: Record<string, unknown> = {}) =>
    (input: unknown) => ({
      helper: { state: 'ready', path: VOICE_HELPER },
      backend: 'helper',
      permission: { microphone: 'authorized', speech: 'authorized' },
      systemLocale: 'ko-KR',
      locale: (input as { locale: string | null }).locale ?? 'ko-KR',
      supportsOnDevice: true,
      locales: ['ko-KR', 'en-US', 'fr-FR'],
      ...over,
    });
  const language = () => within(row('Language')).getByRole('combobox', { name: 'Language' }) as HTMLSelectElement;
  const optionTexts = () => [...language().options].map((o) => o.textContent);

  it('the Language select lists System first, then the locales by name, and writes the choice as one field', async () => {
    renderView();
    await vi.waitFor(() => expect(optionTexts()).toEqual(['System (ko-KR)', 'English (United States)', 'French (France)', 'Korean (South Korea)']));
    expect(language().value).toBe('');
    fireEvent.change(language(), { target: { value: 'en-US' } });
    await vi.waitFor(() => expect(b.sets).toEqual([{ voice: { locale: 'en-US' } }]));
    expect(language().value).toBe('en-US');
    await vi.waitFor(() => expect(b.calls).toContainEqual({ name: 'voice.status', input: { locale: 'en-US' } })); // re-probed for the choice
    fireEvent.change(language(), { target: { value: '' } });
    await vi.waitFor(() => expect(b.sets.at(-1)).toEqual({ voice: { locale: null } }));
    expect(settings().voice).toEqual({ locale: null });
  });

  it('keeps a saved language the probe does not list, and offers System alone when the helper could not be probed', async () => {
    renderView({ ...SETTINGS_DEFAULTS_V21, voice: { locale: 'de-DE' } }, null, {
      'voice.status': status({ helper: { state: 'missing', path: VOICE_HELPER }, permission: null, systemLocale: null, supportsOnDevice: null, locales: [] }),
    });
    await vi.waitFor(() => expect(row('Helper').textContent).toContain('Not found'));
    expect(optionTexts()).toEqual(['System', 'German (Germany)']);
    expect(language().value).toBe('de-DE');
  });

  it('a denied microphone shows the denial with a button that opens its System Settings pane', async () => {
    renderView(SETTINGS_DEFAULTS_V21, null, { 'voice.status': status({ permission: { microphone: 'denied', speech: 'restricted' } }) });
    await vi.waitFor(() => expect(row('Microphone').textContent).toContain('Off for MAWS'));
    expect(row('Speech recognition').textContent).toContain('Off for MAWS and cannot be turned on here');
    fireEvent.click(within(row('Microphone')).getByRole('button', { name: 'Open System Settings' }));
    await vi.waitFor(() => expect(b.calls).toContainEqual({ name: 'voice.openPrivacySettings', input: { pane: 'microphone' } }));
    fireEvent.click(within(row('Speech recognition')).getByRole('button', { name: 'Open System Settings' }));
    await vi.waitFor(() => expect(b.calls).toContainEqual({ name: 'voice.openPrivacySettings', input: { pane: 'speech' } }));
  });
});
// E9 end

// E4a start: Settings › Browser (E4a execution document, Design §9 and §16; settings version 11): a saved profile the list
// lost stays in the select, marked, and the search template is written only when it is an http(s) address with %s.
describe('settings tab: Browser', () => {
  const listed = (profileDir: string, name: string) => ({ profileDir, name, gaiaName: null, userName: null, avatar: { kind: 'initials', letter: name[0]! } }); // cua #90
  const profiles = { 'browser.profiles.list': () => ({ profiles: [listed('Profile 2', 'Work'), listed('Default', 'Home')] }) };
  const select = () => within(row('Profile')).getByRole('combobox', { name: 'Profile' }) as HTMLSelectElement;
  const search = () => within(row('Search engine')).getByRole('textbox', { name: 'Search engine' }) as HTMLInputElement;

  it('a saved profile reads as its directory until the list answers, then, if the list lacks it, as not found', async () => {
    renderView({ ...SETTINGS_DEFAULTS_V21, browser: { ...SETTINGS_DEFAULTS_V21.browser, profile: 'Profile 9' } }, null, profiles);
    expect([...select().options].map((o) => o.textContent)).toEqual(['Default', 'Profile 9']); // not yet answered
    await vi.waitFor(() => expect(select().options).toHaveLength(4));
    expect(select().value).toBe('Profile 9');
    expect(select().selectedOptions[0]!.textContent).toBe('Profile 9 · not found');
  });

  it('the search template is written on Enter when it holds %s, refused in words otherwise, and Use default puts Google back', async () => {
    const user = userEvent.setup();
    renderView();
    expect(search().value).toBe('https://www.google.com/search?q=%s');
    expect(within(row('Search engine')).queryByRole('button', { name: 'Use default' })).toBeNull();
    await user.clear(search());
    await user.type(search(), 'https://duckduckgo.com/?q={Enter}');
    await vi.waitFor(() => expect(search().value).toBe('https://www.google.com/search?q=%s'));
    expect(b.sets).toEqual([]);
    expect(useNotices.getState().notices.map((n) => n.text)).toEqual(['Enter an http or https address with %s where the search text goes']);
    await user.clear(search());
    await user.type(search(), 'https://duckduckgo.com/?q=%s{Enter}');
    await vi.waitFor(() => expect(b.sets).toEqual([{ browser: { searchUrl: 'https://duckduckgo.com/?q=%s' } }]));
    await user.click(within(row('Search engine')).getByRole('button', { name: 'Use default' }));
    await vi.waitFor(() => expect(b.sets.at(-1)).toEqual({ browser: { searchUrl: 'https://www.google.com/search?q=%s' } }));
    expect(search().value).toBe('https://www.google.com/search?q=%s');
  });
});
// E4a end
