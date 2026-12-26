// U11a M10 (l8-settings-06, A7; the execution document's Interfaces §G, "Search"): "Search settings" at the top of the
// index. Results take the sections' place, the first preselected, with Up, Down and Enter; choosing one brings the row
// into view under its section's heading, marks it for a moment, and gives the row itself the keyboard, which opens its
// note (the word cut, G13 to G15: no More), so a second Enter does nothing. ⌘F inside Settings focuses the field; Esc clears it.
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PreloadBridge, Settings } from '@shared/ipc/schema';
import type { AppMcpServer } from '@shared/engine/app-mcp-servers';
import { LAYOUT_DEFAULTS } from '@shared/ipc/schema/layout';
import { machineSettingsDefaults, SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { useGateway } from '../gateway/store';
import { useHosts } from '../stores/hosts';
import { useNotices } from '../stores/notices';
import { useLayout } from '../stores/layout';
import { useSettings } from '../stores/settings';
import { hostStatus } from '../test-support/host-status';
import { settingsBridge, type SettingsBridge } from '../test-support/settings-bridge';
import { resetBrowserImport } from '../tools/browser/import/store';
import { grantsOf, REGISTERED, VIEW } from './org/test-support';
import { scrollTopToLand } from './SettingsSearch';
import { openEngineUpdate } from './engine-update';
import { SettingsView } from './SettingsView';
import { showing } from '../test-support/spaces';

vi.mock('./engine-update', () => ({ openEngineUpdate: vi.fn(() => 'terminal:update') })); // the panel host is not under test here

const NOTES: AppMcpServer = { name: 'notes', type: 'http', url: 'https://mcp.example.com/mcp' };
const ANSWERED = { 'machineSettings.get': () => ({ settings: machineSettingsDefaults(), version: 1 }) };

let b: SettingsBridge;
function renderView(initial: Settings = SETTINGS_DEFAULTS_V21, answers: SettingsBridge['answers'] = {}) {
  b = settingsBridge(initial);
  Object.assign(b.answers, ANSWERED, answers);
  window.maws = b.bridge;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <>
      <button type="button">Outside</button>
      <QueryClientProvider client={client}>
        <SettingsView section={null} />
      </QueryClientProvider>
    </>,
  );
}
const index = () => screen.getByRole('navigation', { name: 'Settings sections' });
const field = () => screen.getByRole('combobox', { name: 'Search settings' }) as HTMLInputElement;
const options = () => within(index()).queryAllByRole('option'); // the index's results, not a select's options in the body
const optionTexts = () => options().map((o) => [...o.children].map((line) => line.textContent).join(' · '));
const row = (label: string) => screen.getByRole('group', { name: label });
const type = (query: string) => fireEvent.change(field(), { target: { value: query } });
const press = (key: string, target: Element = field()) => fireEvent.keyDown(target, { key });
const commandF = (target: Element, extra: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(target, { key: 'f', code: 'KeyF', metaKey: true, ...extra });

beforeEach(() => {
  useGateway.setState({ relay: null, directLogin: new Map() });
  vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetBrowserImport();
  useSettings.setState({ state: null });
  useNotices.setState({ notices: [] });
  useHosts.setState({ supervisor: null, hosts: { engine: null, pty: null } });
  delete (window as { maws?: PreloadBridge }).maws;
  vi.restoreAllMocks();
});

describe('Search settings: the field and its results', () => {
  it('preselects the first result and moves with Down and Up, the keyboard staying in the field', () => {
    renderView();
    field().focus();
    type('mcp');
    const selected = () => options().findIndex((o) => o.getAttribute('aria-selected') === 'true');
    expect(selected()).toBe(0);
    expect(field().getAttribute('aria-activedescendant')).toBe(options()[0]!.id);
    press('ArrowDown');
    press('ArrowDown');
    press('ArrowDown');
    expect(selected()).toBe(3); // perf-under-load M14: four results
    press('ArrowDown'); // the last stays chosen
    expect(selected()).toBe(3);
    press('ArrowUp');
    expect(selected()).toBe(2);
    expect(field().getAttribute('aria-activedescendant')).toBe(options()[2]!.id);
    expect(document.activeElement).toBe(field());
    type('mcp servers'); // a new query preselects its first result again
    expect(selected()).toBe(0);
  });

  // The branch panel's finding 2: the selected result is always the one in view. The reveal follows every change of the
  // selection or of the results, and a query that leaves the results the same (a trailing space) keeps the selection.
  it('keeps the selection and its reveal when a query change leaves the results the same, and reveals the first when they change', () => {
    renderView();
    field().focus();
    type('session');
    const selected = () => options().findIndex((o) => o.getAttribute('aria-selected') === 'true');
    expect(options().length).toBeGreaterThan(4);
    for (let i = 0; i < 4; i += 1) press('ArrowDown');
    expect(selected()).toBe(4);
    const revealed = vi.mocked(HTMLElement.prototype.scrollIntoView);
    const lastRevealed = () => revealed.mock.contexts.at(-1);
    expect(lastRevealed()).toBe(options()[4]);
    revealed.mockClear();
    type('session '); // the search ignores the trailing space: the same results
    expect(selected()).toBe(4);
    expect(field().getAttribute('aria-activedescendant')).toBe(options()[4]!.id);
    expect(revealed.mock.contexts.every((element) => element === options()[4])).toBe(true);
    type('mcp'); // other results: the first is selected and revealed, wherever the list was scrolled
    expect(selected()).toBe(0);
    expect(lastRevealed()).toBe(options()[0]);
  });
});

describe('Search settings: choosing a result', () => {
  it('Enter chooses the first: the row takes the keyboard, no control of it, and a second Enter removes nothing; the query stays', () => {
    renderView({ ...SETTINGS_DEFAULTS_V21, engine: { ...SETTINGS_DEFAULTS_V21.engine, mcpServers: [NOTES] } });
    field().focus();
    type('mcp');
    press('Enter');
    const servers = row('MCP servers');
    expect(document.activeElement).toBe(servers);
    expect(servers.tabIndex).toBe(-1); // a focus stop of its own, out of the Tab order
    press('Enter', servers);
    fireEvent.keyUp(servers, { key: 'Enter' });
    expect(b.sets).toEqual([]);
    expect(within(servers).getByRole('button', { name: 'Remove notes' })).toBeTruthy();
    expect(field().value).toBe('mcp');
    expect(options().length).toBeGreaterThan(0);
  });

  it('finds Update by its words and lands on the Binary row it sits on, so a second Enter starts no update (G126, G127)', async () => {
    vi.mocked(openEngineUpdate).mockClear();
    renderView();
    const binary = row('Binary');
    await within(binary).findByText('2.1.287');
    type('runs claude update');
    expect(optionTexts()).toEqual(['Update · Engine']);
    press('Enter');
    expect(document.activeElement).toBe(binary);
    expect(binary.dataset.settingsMark).toBe('on');
    const user = userEvent.setup();
    await user.keyboard('{Enter}');
    expect(openEngineUpdate).not.toHaveBeenCalled();
    await user.click(within(binary).getByRole('button', { name: 'Update Claude Code…' })); // a deliberate press still runs it
    expect(openEngineUpdate).toHaveBeenCalledOnce();
  });

  it('a word of the row whose tooltip holds the words found takes the landing, so the tooltip shows them (the daemon, G133)', async () => {
    renderView(SETTINGS_DEFAULTS_V21, { 'host.status': () => hostStatus() });
    const status = await within(row('Status')).findByRole('status');
    await vi.waitFor(() => expect(status.textContent).toBe('Running · 3 sessions'));
    type('machine daemon');
    expect(optionTexts()).toEqual(['Status · Supervisor']);
    press('Enter');
    expect(document.activeElement).toBe(status); // a word, not an action
    expect(screen.getByRole('tooltip').textContent).toContain('Machine daemon · This profile only');
    expect(row('Status').dataset.settingsMark).toBe('on');
    type('status'); // found by its own words, the row itself lands
    fireEvent.click(options().find((o) => o.textContent === 'StatusSupervisor')!);
    expect(document.activeElement).toBe(row('Status'));
  });

  it('lands on a section’s heading and on a key binding’s row in the table', () => {
    renderView();
    type('voice');
    expect(optionTexts()[0]).toBe('Voice'); // a section's result is its name alone (G9)
    press('Enter');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Voice' }));
    type('next needs-you');
    expect(optionTexts()).toEqual(['Next Needs-you · Keyboard']);
    press('Enter');
    const binding = screen.getByRole('table', { name: 'Key bindings' }).querySelector('[role="row"][aria-label="Next Needs-you"]');
    expect(document.activeElement).toBe(binding);
    expect(binding!.getAttribute('data-settings-mark')).toBe('on');
  });

  it('opens the Customize page from its result', () => {
    useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main), destination: null, settings: null });
    renderView();
    type('marketplace');
    expect(optionTexts()).toEqual(['Customize · Plugins, skills and connectors']);
    press('Enter');
    expect(useLayout.getState().destination).toEqual({ kind: 'customize', view: 'mine', show: 'all' }); // UX wave U7b: a page, no tab; U11c: All
    expect(useLayout.getState().main).toBe(LAYOUT_DEFAULTS.main);
    expect(b.sets).toEqual([]);
    useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main), destination: null });
  });

  it('lists an Org group the page draws and lands on it; a group it does not draw is no result', async () => {
    renderView(SETTINGS_DEFAULTS_V21, {
      'org.status': () => REGISTERED,
      'org.view': () => VIEW,
      'org.grants.view': (input) => grantsOf((input as { ref: string }).ref),
      'org.provisioningSecret.get': () => null,
    });
    await screen.findByRole('heading', { level: 4, name: 'People' });
    type('people');
    expect(optionTexts()).toEqual(['People · Org']);
    press('Enter');
    expect(document.activeElement).toBe(document.querySelector('[data-org-group="people"]'));
  });
});

describe('Search settings: the row under its section’s heading', () => {
  it('puts the section’s heading at the body’s top where the row is then in view, and a row farther down in the middle', () => {
    expect(scrollTopToLand({ sectionTop: 400, rowTop: 560, rowHeight: 34, viewHeight: 600 })).toBe(400);
    expect(scrollTopToLand({ sectionTop: 400, rowTop: 966, rowHeight: 34, viewHeight: 600 })).toBe(400); // its bottom on the body's last pixel
    expect(scrollTopToLand({ sectionTop: 400, rowTop: 1200, rowHeight: 40, viewHeight: 600 })).toBe(920); // 1200 - (600 - 40) / 2
  });

  it('lands a row taller than the view at its top, under its heading, never at its middle (the key bindings, scalpel-2#3)', () => {
    expect(scrollTopToLand({ sectionTop: 400, rowTop: 440, rowHeight: 1500, viewHeight: 600 })).toBe(400); // the heading, then the table's top
    expect(scrollTopToLand({ sectionTop: 400, rowTop: 1100, rowHeight: 1500, viewHeight: 600 })).toBe(1100); // too far under its heading: its own top
  });

  it('measures the landed row with the note its focus opens, so a note near the bottom is not left below the fold', () => {
    renderView();
    const body = document.querySelector<HTMLElement>('[data-settings-body]')!;
    const at = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === body) return at(100, 600);
      if (this.matches('section[aria-labelledby="settings-sessions"]')) return at(1100, 900);
      if (this.matches('[data-settings-row="sessions.archive"]')) return at(1500, 34);
      if (this.parentElement?.matches('[data-settings-row="sessions.archive"] [data-row-note][data-open]')) return at(1534, 200); // the opened note's words
      return at(0, 0);
    });
    Object.defineProperty(body, 'clientHeight', { configurable: true, value: 600 });
    type('archive sessions');
    press('Enter');
    // row and note: 1400 to 1634 in the body's content, past the heading's view (1000 to 1600), so the pair is centred
    expect(body.scrollTop).toBe(1400 - (600 - 234) / 2);
  });
});

describe('Search settings: the keys', () => {
  it('Esc clears the field and brings the sections back; in an empty field it does nothing', () => {
    renderView();
    type('theme');
    expect(press('Escape')).toBe(false); // taken
    expect(field().value).toBe('');
    expect(within(index()).getByRole('button', { name: 'Appearance' })).toBeTruthy();
    expect(press('Escape')).toBe(true); // left alone
  });

  it('⌘F inside Settings focuses the field and goes no farther; outside Settings, or with Shift, it does nothing', () => {
    renderView();
    const heard = vi.fn();
    window.addEventListener('keydown', heard);
    try {
      const entry = within(index()).getByRole('button', { name: 'Keyboard' });
      entry.focus();
      expect(commandF(entry)).toBe(false);
      expect(document.activeElement).toBe(field());
      expect(heard).not.toHaveBeenCalled();

      const outside = screen.getByRole('button', { name: 'Outside' });
      outside.focus();
      expect(commandF(outside)).toBe(true);
      expect(document.activeElement).toBe(outside);

      entry.focus();
      commandF(entry, { shiftKey: true }); // ⇧⌘F is Files
      expect(document.activeElement).toBe(entry);
    } finally {
      window.removeEventListener('keydown', heard);
    }
  });

  it('⌘F in a sheet opened from Settings stays the sheet’s', () => {
    renderView({ ...SETTINGS_DEFAULTS_V21, keymap: { 'session.new': null } });
    const search = field(); // the modal sheet hides the page from the accessibility tree
    fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    const cancel = within(screen.getByRole('dialog', { name: 'Reset every key binding?' })).getByRole('button', { name: 'Cancel' });
    cancel.focus();
    expect(commandF(cancel)).toBe(true);
    expect(document.activeElement).not.toBe(search);
  });
});
