// P3-G (§D2.3, §D2.4): X32 in a main tab: the body learns its scope from the pane, a registered body gets the header row
// above its content (no region controls), an unregistered one draws nothing new, and the main close path asks the
// registration's closeGuard before the kind's guard, an inactive tab's included (a registration lives as long as its tab);
// the tab going from its space clears its registration, whatever made it, and its space going out of sight does not.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MawsBridge, PreloadBridge } from '@shared/ipc/schema';
import { fakeClient } from '../../../../test/support/fake-client';
import { registerShellActions } from '../app/shell-actions';
import { Shell } from '../app/Shell';
import { registerSlot, resetSlots } from '../app/slots';
import { registerCloseGuard, requestCloseTab } from '../keymap/actions-runtime';
import { editorHostOf, registerEditorHost, resetEditorHosts, useEditorHost, useEditorHostScope, type EditorHostScope } from '../panel/editor-host';
import { useLayout } from '../stores/layout';
import { allTabs } from '../stores/layout-model';
import { fillStores, pageScenario, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { HOME } from '@shared/layout/spaces';

vi.mock('../app/Diagnostics', () => ({ Diagnostics: () => <section aria-label="Diagnostics">diagnostics</section> }));

const offs: (() => void)[] = [];
const main = () => document.querySelector<HTMLElement>('[data-region="main"]')!;
const mainHeader = () => main().querySelector<HTMLElement>('[data-editor-header]');
// UX wave U7b: a file tab stands for a main tab whose body a later child registers (the Settings tab retired).
const PREFS = { kind: 'file', path: '/invented/prefs.md', line: null, appSessionId: null, machine: TEST_MACHINE } as const;
const PREFS_ID = `file:${TEST_MACHINE}:/invented/prefs.md`;
const prefsOpen = () => allTabs(useLayout.getState().main).some((t) => t.id === PREFS_ID);
const nine = scenarioFile('nine-sessions');
const idOf = (title: string) => pageScenario(nine).sessions.find((r) => r.title.text === title)!.appId; // P5 O6 M2: the page's id

beforeEach(() => {
  resetShellStores();
  resetEditorHosts();
  fillStores(nine);
  offs.push(registerShellActions({ invoke: vi.fn(async () => ({ ok: true, value: undefined })), on: vi.fn(() => () => {}) } as unknown as MawsBridge));
  window.maws = fakeClient({ 'attention.request': { event: null } }).client as unknown as PreloadBridge;
});
afterEach(() => {
  cleanup();
  delete (window as { maws?: PreloadBridge }).maws;
  resetSlots();
  offs.splice(0).forEach((off) => off());
});

describe('X32 in a main tab', () => {
  it('a registered body gets the header row above its content; the guard is asked before the kind’s; unregistered, nothing new', async () => {
    let scope: EditorHostScope | null = null;
    let allow = false;
    let registers = true;
    const kindGuard = vi.fn(async () => true);
    offs.push(registerCloseGuard('file', kindGuard));
    registerSlot('fileTab', function FileEditor() {
      scope = useEditorHostScope();
      return registers ? <Registered /> : <p>plain settings</p>;
    });
    function Registered() {
      useEditorHost(useEditorHostScope(), { title: 'Preferences', breadcrumb: ['Settings'], saved: 'saved', closeGuard: async () => allow });
      return <p>settings body</p>;
    }

    render(<Shell />);
    act(() => useLayout.getState().openTab(PREFS));
    expect(scope).toEqual({ surface: 'main', space: HOME, tabId: PREFS_ID });
    const row = mainHeader()!;
    expect(row.querySelector('[data-header-title]')!.textContent).toBe('Preferences');
    expect(row.textContent).toContain('All changes saved');
    expect(within(row).queryByRole('button', { name: /right panel|Float/ }), 'no region controls in a main tab').toBeNull();
    // The row sits above the content, inside the tab panel.
    const panel = within(main()).getByRole('tabpanel');
    expect(panel.contains(row)).toBe(true);
    expect(row.compareDocumentPosition(screen.getByText('settings body')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await act(() => requestCloseTab(PREFS_ID));
    expect(prefsOpen(), 'the registration’s guard keeps the tab').toBe(true);
    expect(kindGuard).not.toHaveBeenCalled();
    allow = true;
    await act(() => requestCloseTab(PREFS_ID));
    expect(kindGuard).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(prefsOpen()).toBe(false));

    registers = false;
    act(() => useLayout.getState().openTab(PREFS));
    expect(screen.getByText('plain settings')).toBeTruthy();
    expect(mainHeader(), 'an unregistered main tab draws no header').toBeNull();
  });

  it('Delete on an inactive guarded tab asks its guard: the registration outlives the unmounted body', async () => {
    const user = userEvent.setup();
    let allow = false;
    const kindGuard = vi.fn(async () => true);
    offs.push(registerCloseGuard('file', kindGuard));
    registerSlot('fileTab', function FileEditor() {
      useEditorHost(useEditorHostScope(), { title: 'Preferences', closeGuard: async () => allow });
      return <p>settings body</p>;
    });

    render(<Shell />);
    act(() => useLayout.getState().openTab(PREFS));
    act(() => useLayout.getState().openSession(idOf('Charter + research'), { here: true }));
    expect(screen.queryByText('settings body'), 'the tab is inactive: its body is unmounted').toBeNull();
    within(document.querySelector<HTMLElement>('[data-chrome-tabs]')!).getByRole('tab', { name: /prefs\.md/ }).focus();
    await user.keyboard('{Delete}');
    expect(prefsOpen(), 'the inactive tab’s guard vetoes').toBe(true);
    expect(kindGuard).not.toHaveBeenCalled();
    allow = true;
    await user.keyboard('{Delete}');
    await waitFor(() => expect(prefsOpen()).toBe(false));
    expect(editorHostOf({ surface: 'main', space: HOME, tabId: PREFS_ID }), 'closed, its registration goes').toBeNull();
  });

  it('a tab closing clears its registration, a direct registerEditorHost included; its space not being shown keeps it, its session’s removal does not', async () => {
    render(<Shell />);
    act(() => useLayout.getState().openTab({ kind: 'diagnostics' }));
    act(() => void registerEditorHost({ surface: 'main', space: HOME, tabId: 'diagnostics' }, { title: 'Logs' }));
    expect(mainHeader()?.querySelector('[data-header-title]')?.textContent).toBe('Logs');
    await act(() => requestCloseTab('diagnostics'));
    expect(editorHostOf({ surface: 'main', space: HOME, tabId: 'diagnostics' }), 'closed').toBeNull();
    act(() => useLayout.getState().openTab({ kind: 'diagnostics' }));
    expect(mainHeader(), 'reopened, the tab starts with no registration').toBeNull();

    // Session tabs, Binding 1: what a space holds stays alive though another is shown; the space gone, it goes.
    const first = idOf('Charter + research');
    act(() => useLayout.getState().openSession(first));
    const scope: EditorHostScope = { surface: 'main', space: first, tabId: `session:${first}` };
    act(() => void registerEditorHost(scope, { title: 'Charter notes' }));
    act(() => useLayout.getState().openSession(idOf('Fix sidebar drag')));
    expect(editorHostOf(scope)?.title, 'its space is only not shown').toBe('Charter notes');
    act(() => useLayout.getState().dropSession(first));
    expect(editorHostOf(scope), 'its space gone, its registration goes').toBeNull();
  });
});
