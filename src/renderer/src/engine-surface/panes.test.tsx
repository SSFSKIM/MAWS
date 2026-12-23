// R2: a plugin's panes as `plugin-pane` panel tabs (panes.ts, PaneTool.tsx): the roster read when a session attaches and
// followed through `plugin.panes`, tabs opened and closed with it, the pane's drawing or Desktop's placeholder, the
// engine told which pane shows and when the person closes one, and the surface overflow listing the available panes.
// The pane's tree is the one 2.1.287 answered in pass3/mods-surface-render-sites.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaneRoster } from '@shared/engine/surface';
import type { SessionEvent } from '@shared/graph/events';
import type { CommandName } from '@shared/ipc/schema';
import { status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { loadJournal } from '../../../../test/support/fixtures';
import { panelHost, usePanelHost } from '../panel/host';
import { SurfaceRow } from '../panel/SurfaceRow';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { registerFocusTarget } from '../stores/composer';
import { banner, toast, useNotices } from '../stores/notices';
import { BannerHost } from '../app/BannerHost';
import { ToastHost } from '../app/ToastHost';
import { A, panelOf, resetPanelStores, TestHost } from '../test-support/panel';
import { connectPluginPanes, PANES_BACK_MS, resetPaneRosters } from './panes';
import { HELD_ANSWER_MS } from './held-panes';
import { PANE_COPY } from './copy';
import { pluginPaneTool } from './PaneTool';
import { requestCloseTab } from '../keymap/actions-runtime';
import { connectEngineSurface } from './site';
import { invalidateSession, isResting, resetSurfaceRegistry, restSession, siteKey } from './registry';
import { useWaking } from './wake';
import { usePaneRosters } from './pane-roster';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { remoteRow } from '../../../../test/support/builders';
import { addressOf } from '@shared/machine/address';
import type { AppSessionId } from '@shared/graph/ids';
import { REMOTE_UNAVAILABLE } from '@shared/ipc/remote-unavailable';
import { mainShowing } from '../test-support/panel';
import { showing } from '../test-support/spaces';

// The Pane answer of the fixture (seq 58).
const PANE_ANSWER = (() => {
  const rows = loadJournal('pass3', 'mods-surface-render-sites');
  const asked = rows.find((r) => r.direction === 'out' && (r.frame as { request?: { component?: string } }).request?.component === 'Pane')!;
  const id = (asked.frame as { request_id: string }).request_id;
  return (rows.find((r) => r.direction === 'in' && (r.frame as { response?: { request_id?: string } }).response?.request_id === id)!.frame as { response: { response: Record<string, unknown> } }).response.response;
})();

const pane = (id: string, title: string) => ({ id, title, plugin: 'mods-probe', closeOnEscape: false, holdToasts: false, rows: null, columns: null });
const roster = (panes: ReturnType<typeof pane>[], shownId: string | null = panes[0]?.id ?? null, over: Partial<PaneRoster> = {}): PaneRoster => ({ panes, shownId, focusedId: null, focusRequestedId: null, ...over });
const push = (fake: FakeClient, value: PaneRoster, seq = 1) =>
  act(() => fake.event('session.eventBatch', { appSessionId: A, events: [{ id: `${A}:L:${seq}:0`, sessionId: 's', at: '2026-10-02T00:00:00.000Z', seq, agentId: null, parentToolUseId: null, kind: 'plugin.panes', ...value } as SessionEvent] }));
const attach = () => act(() => useSessions.getState().applyStatus({ appSessionId: A, status: { ...status(A), uiSurface: { clientId: 'maws-main' } } }, TEST_MACHINE));
const tabs = () => screen.queryAllByRole('tab').map((t) => [t.textContent, t.getAttribute('aria-selected') === 'true']);
const paneTabs = () => (panelOf(A)?.tabs ?? []).filter((t) => t.toolId === 'plugin-pane');

let fake: FakeClient;
let disconnect: () => void;
function connect(answers: Partial<Record<CommandName, unknown>>) {
  fake = fakeClient({ 'session.ui.paneShow': { shownId: null }, 'session.ui.paneFocus': { focusedId: null }, ...answers });
  disconnect = connectPluginPanes(fake.client);
}
beforeEach(() => {
  resetPanelStores();
  resetSurfaceRegistry();
  resetPaneRosters();
  useNotices.setState({ notices: [] });
});
afterEach(() => {
  disconnect();
  cleanup();
  vi.useRealTimers();
});

describe('plugin panes as panel tabs (R2)', () => {
  it('reads the roster when the session attaches, opens the shown pane’s tab with its title, draws its tree, and closes the tab when the pane leaves', async () => {
    connect({ 'session.ui.panes': roster([pane('mods-probe-pane', 'Probe pane')]), 'session.ui.render': PANE_ANSWER });
    render(<TestHost />);
    attach();
    await waitFor(() => expect(tabs()).toEqual([['Probe pane', true]]));
    expect(fake.invoked('session.ui.panes')).toEqual([{ appSessionId: A }]);
    expect(await screen.findByText('MODS_PROBE_PANE picked=one focused=false placement=dock')).toBeTruthy();
    expect(fake.invoked('session.ui.render')[0]).toMatchObject({ appSessionId: A, component: 'Pane', instanceId: 'mods-probe-pane', props: { title: 'Probe pane', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } });
    expect(fake.invoked('session.ui.paneShow')).toEqual([]); // the engine already shows it
    push(fake, roster([], null));
    await waitFor(() => expect(paneTabs()).toEqual([]));
    expect(fake.invoked('session.ui.close')).toEqual([]); // closed engine-side: the engine is not asked
  });

  it('shows Desktop’s placeholder until the plugin draws', async () => {
    connect({ 'session.ui.panes': roster([pane('mods-probe-pane', 'Probe pane')]) });
    render(<TestHost />);
    attach();
    const status = await screen.findByRole('status');
    expect(status.textContent).toBe('mods-probe has not drawn here yet'); // the word cut (P511): one line
  });

  it('a pushed pane the engine does not show gets a tab left unselected; showing it tells the engine', async () => {
    connect({ 'session.ui.panes': roster([pane('one', 'One')]), 'session.ui.render': PANE_ANSWER });
    render(<TestHost />);
    attach();
    await waitFor(() => expect(tabs()).toEqual([['One', true]]));
    push(fake, roster([pane('one', 'One'), pane('two', 'Two')], 'one'));
    await waitFor(() => expect(tabs()).toEqual([['One', true], ['Two', false]]));
    await userEvent.click(screen.getByRole('tab', { name: /Two/ }));
    await waitFor(() => expect(fake.invoked('session.ui.paneShow')).toEqual([{ appSessionId: A, id: 'two' }]));
  });

  it('More surfaces lists the session’s plugin panes; choosing a pane whose tab was closed opens it again', async () => {
    const user = userEvent.setup();
    connect({ 'session.ui.panes': roster([pane('one', 'One'), pane('two', 'Two')], 'one'), 'session.ui.render': PANE_ANSWER });
    render(<><SurfaceRow /><TestHost /></>);
    attach();
    await waitFor(() => expect(paneTabs()).toHaveLength(2));
    // the tab of `two` goes (as a restored tab would, or one closed while the plugin kept the pane)
    const two = paneTabs()[1]!.id;
    act(() => useLayout.getState().updatePanelTabs(A, (refs) => refs.filter((r) => r.id !== two)));
    await user.click(screen.getByRole('button', { name: 'More surfaces' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Onemods-probe', 'Twomods-probe']);
    await user.click(within(menu).getByRole('menuitem', { name: /Two/ }));
    await waitFor(() => expect(tabs()).toEqual([['One', false], ['Two', true]]));
    await waitFor(() => expect(fake.invoked('session.ui.paneShow')).toEqual([{ appSessionId: A, id: 'two' }]));
  });

  it('the person’s close asks the engine, and a plugin that keeps the pane keeps the tab', async () => {
    connect({ 'session.ui.panes': roster([pane('mods-probe-pane', 'Probe pane')]), 'session.ui.render': PANE_ANSWER });
    render(<TestHost />);
    attach();
    await waitFor(() => expect(paneTabs()).toHaveLength(1));
    const id = paneTabs()[0]!.id;
    let closing!: Promise<boolean>;
    act(() => void (closing = panelHost.closeTab(id)));
    await act(() => fake.reply('session.ui.close', { closed: false }));
    expect(await closing).toBe(false);
    expect(paneTabs().map((t) => t.id)).toEqual([id]);
    act(() => void (closing = panelHost.closeTab(id)));
    await act(() => fake.reply('session.ui.close', { closed: true }));
    expect(await closing).toBe(true);
    expect(fake.invoked('session.ui.close')).toEqual([{ appSessionId: A, id: 'mods-probe-pane' }, { appSessionId: A, id: 'mods-probe-pane' }]);
    expect(paneTabs()).toEqual([]);
  });

  it('a standing focus request selects its pane’s tab and answers the engine; one for a session not on screen is refused', async () => {
    connect({ 'session.ui.panes': roster([pane('one', 'One'), pane('two', 'Two')], 'one'), 'session.ui.render': PANE_ANSWER });
    render(<TestHost />);
    attach();
    await waitFor(() => expect(paneTabs()).toHaveLength(2));
    push(fake, roster([pane('one', 'One'), pane('two', 'Two')], 'one', { focusRequestedId: 'two' }));
    await waitFor(() => expect(tabs()).toEqual([['One', false], ['Two', true]]));
    expect(fake.invoked('session.ui.paneFocus')).toContainEqual({ appSessionId: A, id: 'two' });
  });

  // UX wave U7b (§N): behind a page the session is not on screen: the pane the engine shows gets its tab unselected, and
  // a focus request is answered as for a session this window does not show.
  it('behind a page, the shown pane’s tab is added unselected and a focus request is refused', async () => {
    connect({ 'session.ui.panes': roster([pane('one', 'One'), pane('two', 'Two')], 'one'), 'session.ui.render': PANE_ANSWER });
    render(<TestHost />);
    act(() => useLayout.getState().openDestination({ kind: 'projects' }));
    attach();
    await waitFor(() => expect(paneTabs()).toHaveLength(2));
    expect(panelOf(A)?.activeTabId ?? null).toBeNull();
    push(fake, roster([pane('one', 'One'), pane('two', 'Two')], 'one', { focusRequestedId: 'two' }));
    await waitFor(() => expect(fake.invoked('session.ui.paneFocus')).toEqual([{ appSessionId: A, id: null }]));
    expect(panelOf(A)?.activeTabId ?? null).toBeNull();
    expect(useLayout.getState().destination).toEqual({ kind: 'projects' });
  });

  it('a change of the engine’s shown pane selects its existing tab; an unchanged roster leaves the person’s choice', async () => {
    connect({ 'session.ui.panes': roster([pane('one', 'One'), pane('two', 'Two')], 'one'), 'session.ui.render': PANE_ANSWER });
    render(<TestHost />);
    attach();
    await waitFor(() => expect(tabs()).toEqual([['One', true], ['Two', false]]));
    push(fake, roster([pane('one', 'One'), pane('two', 'Two')], 'two'), 2);
    await waitFor(() => expect(tabs()).toEqual([['One', false], ['Two', true]]));
    act(() => panelHost.selectTab(paneTabs()[0]!.id)); // the person goes back to One
    push(fake, roster([pane('one', 'One'), pane('two', 'Two')], 'two'), 3); // the same roster again (another field moved)
    await waitFor(() => expect(tabs()).toEqual([['One', true], ['Two', false]]));
  });

  it('a passive change of the shown pane selects its tab and leaves the keyboard where it is', async () => {
    connect({ 'session.ui.panes': roster([pane('one', 'One'), pane('two', 'Two')], 'one'), 'session.ui.render': PANE_ANSWER });
    render(<TestHost />);
    attach();
    await waitFor(() => expect(paneTabs()).toHaveLength(2));
    const composer = document.body.appendChild(document.createElement('textarea'));
    composer.focus();
    const two = paneTabs()[1]!.id;
    const asked = usePanelHost.getState().focus[two] ?? 0;
    push(fake, roster([pane('one', 'One'), pane('two', 'Two')], 'two'), 2);
    await waitFor(() => expect(tabs()).toEqual([['One', false], ['Two', true]]));
    expect(await screen.findByText('MODS_PROBE_PANE picked=one focused=false placement=dock')).toBeTruthy();
    expect(usePanelHost.getState().focus[two] ?? 0).toBe(asked);
    expect(document.activeElement).toBe(composer);
    composer.remove();
  });

  it.each([false, true])('a newly shown pane selects without taking the composer keyboard or revealing the panel (collapsed=%s)', async (collapsed) => {
    connect({ 'session.ui.panes': roster([pane('one', 'One')]), 'session.ui.render': PANE_ANSWER });
    render(<><textarea aria-label="Composer" /><TestHost /></>);
    attach();
    await waitFor(() => expect(paneTabs()).toHaveLength(1));
    act(() => useLayout.getState().setPanel({ collapsed }));
    const composer = screen.getByRole('textbox', { name: 'Composer' });
    act(() => composer.focus());

    push(fake, roster([pane('one', 'One'), pane('two', 'Two')], 'two'), 2);

    await waitFor(() => expect(tabs()).toEqual([['One', false], ['Two', true]]));
    expect(document.activeElement).toBe(composer);
    expect(useLayout.getState().regions.panel.collapsed).toBe(collapsed);
    expect(fake.invoked('session.ui.paneFocus')).toEqual([]);
  });

  it('an initial shown pane leaves the composer keyboard until the roster requests focus', async () => {
    connect({ 'session.ui.panes': roster([pane('one', 'One')]), 'session.ui.render': PANE_ANSWER });
    render(<><textarea aria-label="Composer" /><TestHost /></>);
    const composer = screen.getByRole('textbox', { name: 'Composer' });
    act(() => composer.focus());
    attach();
    await waitFor(() => expect(tabs()).toEqual([['One', true]]));
    expect(document.activeElement).toBe(composer);
    expect(fake.invoked('session.ui.paneFocus')).toEqual([]);

    push(fake, roster([pane('one', 'One'), pane('two', 'Two')], 'two', { focusRequestedId: 'two' }), 2);
    await waitFor(() => expect(document.activeElement?.getAttribute('data-plugin-pane')).toBe('two'));
    expect(fake.invoked('session.ui.paneFocus')).toContainEqual({ appSessionId: A, id: 'two' });
  });

  it('a roster read still out when the connection goes never applies', async () => {
    connect({ 'session.ui.render': PANE_ANSWER }); // `session.ui.panes` stays unanswered until the test replies
    render(<TestHost />);
    attach();
    await waitFor(() => expect(fake.pending('session.ui.panes')).toBe(1));
    disconnect();
    await act(() => fake.reply('session.ui.panes', roster([pane('stale', 'Stale')])));
    expect(paneTabs()).toEqual([]);
    disconnect = () => {};
  });

  it('forgets the roster when the session’s surface goes, and leaves the tab at rest under its title', async () => {
    connect({ 'session.ui.panes': roster([pane('mods-probe-pane', 'Probe pane')]), 'session.ui.render': PANE_ANSWER });
    render(<TestHost />);
    attach();
    await waitFor(() => expect(paneTabs()).toHaveLength(1));
    const [tab] = paneTabs();
    act(() => useSessions.getState().applyStatus({ appSessionId: A, status: status(A, { process: 'exited' }) }, TEST_MACHINE));
    expect(usePaneRosters.getState().rosters.has(A)).toBe(false);
    expect((await screen.findAllByRole('status')).map((node) => node.textContent)).toContain(PANE_COPY.resting);
    expect(paneTabs()).toEqual([tab]);
    expect(tabs()).toEqual([['Probe pane', true]]);
    expect(fake.invoked('session.ui.close')).toEqual([]);
  });

  it('keeps the pane’s last drawing in its tab at rest, until the person closes the tab', async () => {
    connect({ 'session.ui.panes': roster([pane('mods-probe-pane', 'Probe pane')]), 'session.ui.render': PANE_ANSWER });
    render(<TestHost />);
    attach();
    const drawn = 'MODS_PROBE_PANE picked=one focused=false placement=dock';
    await screen.findByText(drawn);
    act(() => {
      restSession(A); // as App's connection to the surface does when the engine goes
      useSessions.getState().applyStatus({ appSessionId: A, status: status(A, { process: 'exited' }) }, TEST_MACHINE);
    });
    expect(screen.getByText(drawn)).toBeTruthy();
    expect(screen.queryByText(PANE_COPY.resting)).toBeNull();
    const address = { appSessionId: A, component: 'Pane', instanceId: 'mods-probe-pane' } as const;
    expect(isResting(address)).toBe(true);
    await act(() => requestCloseTab(paneTabs()[0]!.id));
    expect(paneTabs()).toEqual([]);
    expect(isResting(address)).toBe(false);
  });

  it('keeps the drawing when the stopping engine calls it stale and can no longer be asked', async () => {
    connect({ 'session.ui.panes': roster([pane('mods-probe-pane', 'Probe pane')]) });
    const off = connectEngineSurface(fake.client);
    render(<TestHost />);
    attach();
    const drawn = 'MODS_PROBE_PANE picked=one focused=false placement=dock';
    await waitFor(() => expect(fake.pending('session.ui.render')).toBe(1));
    await act(() => fake.reply('session.ui.render', PANE_ANSWER));
    expect(await screen.findByText(drawn)).toBeTruthy();
    act(() => invalidateSession(A, [{ component: 'Pane', instanceId: 'mods-probe-pane' }]));
    while (fake.pending('session.ui.render') > 0) await act(() => fake.fail('session.ui.render', 'the engine closed its input'));
    expect(screen.getByText(drawn)).toBeTruthy();
    act(() => useSessions.getState().applyStatus({ appSessionId: A, status: status(A, { process: 'exited' }) }, TEST_MACHINE));
    expect(screen.getByText(drawn)).toBeTruthy();
    off();
  });

  it('keeps the field a person types in, its words and the keyboard, as the engine goes and comes back', async () => {
    let handle = 0;
    const field = () => {
      handle += 1;
      return { tree: { type: 'Input', props: { key: 'name', label: 'Name', value: '' }, press: { plugin: 'mods-probe', handle } }, props: {}, rewritten: false, hooked: true };
    };
    connect({ 'session.ui.panes': roster([pane('mods-probe-pane', 'Probe pane')]), 'session.ui.render': field, 'session.ui.input': { handled: true, element: 'input', value: null } });
    render(<TestHost />);
    attach();
    const input = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Name' });
    await userEvent.type(input, 'ab');
    act(() => {
      restSession(A);
      useSessions.getState().applyStatus({ appSessionId: A, status: status(A, { process: 'exited' }) }, TEST_MACHINE);
    });
    const same = () => [screen.getByRole('textbox', { name: 'Name' }) === input, document.activeElement === input, input.value];
    expect(same()).toEqual([true, true, 'ab']);
    await userEvent.type(input, 'c');
    act(() => useSessions.getState().applyStatus({ appSessionId: A, status: status(A, { process: 'initializing' }) }, TEST_MACHINE));
    push(fake, roster([pane('mods-probe-pane', 'Probe pane')]), 9);
    attach();
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(same()).toEqual([true, true, 'abc']);
    expect(fake.invoked('session.ui.paneFocus').at(-1)).toEqual({ appSessionId: A, id: 'mods-probe-pane' }); // no focus event says so again
  });

  it.each(['exiting', 'exited'] as const)('clears a roster received during initialization when the session becomes %s', async (process) => {
    connect({ 'session.ui.render': PANE_ANSWER });
    render(<TestHost />);
    act(() => useSessions.getState().applyStatus({ appSessionId: A, status: status(A, { process: 'initializing' }) }, TEST_MACHINE));
    push(fake, roster([pane('early', 'Early')]));
    await waitFor(() => expect(paneTabs()).toHaveLength(1));
    // Status can advance while attach's roster read is still awaited, before ready is ever reached.
    act(() => useSessions.getState().applyStatus({ appSessionId: A, status: { ...status(A, { process: 'initializing' }), uiSurface: { clientId: 'maws-main' } } }, TEST_MACHINE));
    expect(usePaneRosters.getState().rosters.has(A)).toBe(true);
    expect(fake.invoked('session.ui.panes')).toEqual([]);

    act(() => useSessions.getState().applyStatus({ appSessionId: A, status: status(A, { process }) }, TEST_MACHINE));
    expect(usePaneRosters.getState().rosters.has(A)).toBe(false);
    expect(paneTabs()).toHaveLength(1); // at rest
    expect(fake.invoked('session.ui.close')).toEqual([]);
  });

  it('forgets a pre-ready roster before hydration can create its tabs, including a late batch after exit', async () => {
    resetPanelStores({ hydrated: false });
    connect({ 'session.ui.render': PANE_ANSWER });
    act(() => useSessions.getState().applyStatus({ appSessionId: A, status: status(A, { process: 'initializing' }) }, TEST_MACHINE));
    push(fake, roster([pane('early', 'Early')]));
    expect(usePaneRosters.getState().rosters.has(A)).toBe(true);
    act(() => useSessions.getState().applyStatus({ appSessionId: A, status: status(A, { process: 'exited' }) }, TEST_MACHINE));
    expect(usePaneRosters.getState().rosters.has(A)).toBe(false);
    push(fake, roster([pane('early', 'Early')]), 2);
    act(() => useLayout.setState({ hydrated: true }));
    render(<TestHost />);
    expect(usePaneRosters.getState().rosters.has(A)).toBe(false);
    expect(paneTabs()).toEqual([]);
  });

  it('Escape asks to close a closeOnEscape pane through the vetoable close path, never deleting a refused pane', async () => {
    connect({ 'session.ui.panes': roster([{ ...pane('dialog', 'Dialog'), closeOnEscape: true }]), 'session.ui.render': PANE_ANSWER });
    render(<TestHost />);
    attach();
    await waitFor(() => expect(paneTabs()).toHaveLength(1));
    const body = document.querySelector<HTMLElement>('[data-plugin-pane="dialog"]')!;
    act(() => body.focus());
    fireEvent.keyDown(body, { key: 'Escape' });
    expect(fake.invoked('session.ui.close')).toEqual([{ appSessionId: A, id: 'dialog' }]);
    await act(() => fake.reply('session.ui.close', { closed: false }));
    expect(paneTabs()).toHaveLength(1);
    fireEvent.keyDown(body, { key: 'Escape' });
    await act(() => fake.reply('session.ui.close', { closed: true }));
    expect(paneTabs()).toEqual([]);
  });

  it('Escape closes a closeOnEscape pane and gives the keyboard to the tab that takes its place', async () => {
    connect({ 'session.ui.panes': roster([pane('one', 'One'), { ...pane('dialog', 'Dialog'), closeOnEscape: true }], 'dialog'), 'session.ui.render': PANE_ANSWER, 'session.ui.close': { closed: true } });
    render(<div id="region-panel" data-region="panel"><TestHost /></div>); // the region the shell draws it in
    attach();
    await waitFor(() => expect(tabs()).toEqual([['One', false], ['Dialog', true]]));
    const body = document.querySelector<HTMLElement>('[data-plugin-pane="dialog"]')!;
    act(() => body.focus());
    fireEvent.keyDown(body, { key: 'Escape' });
    await waitFor(() => expect(tabs()).toEqual([['One', true]]));
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(document.activeElement!.closest('[data-side-group], [role="tab"]')).not.toBeNull();
  });

  it('is called by its title, the plugin in its accessible name', async () => {
    connect({ 'session.ui.panes': roster([pane('one', 'One')]), 'session.ui.render': PANE_ANSWER });
    render(<TestHost />);
    attach();
    expect((await screen.findByRole('tab', { name: 'One · mods-probe' })).textContent).toBe('One');
  });

  it('Escape without closeOnEscape returns keys to the composer and leaves the pane open', async () => {
    connect({ 'session.ui.panes': roster([pane('one', 'One')]), 'session.ui.render': PANE_ANSWER });
    const focusFrame = vi.fn();
    const unregister = registerFocusTarget(A, { focusEditor: vi.fn(), focusFrame, insertText: vi.fn() });
    render(<TestHost />);
    attach();
    await waitFor(() => expect(paneTabs()).toHaveLength(1));
    const body = document.querySelector<HTMLElement>('[data-plugin-pane="one"]')!;
    fireEvent.keyDown(body, { key: 'Escape' });
    expect(focusFrame).toHaveBeenCalledOnce();
    expect(fake.invoked('session.ui.close')).toEqual([]);
    expect(paneTabs()).toHaveLength(1);
    unregister();
  });

  it('leaves Escape to a child control that already handled it or an active IME', async () => {
    connect({ 'session.ui.panes': roster([{ ...pane('dialog', 'Dialog'), closeOnEscape: true }]), 'session.ui.render': PANE_ANSWER });
    render(<TestHost />);
    attach();
    await waitFor(() => expect(paneTabs()).toHaveLength(1));
    const body = document.querySelector<HTMLElement>('[data-plugin-pane="dialog"]')!;
    const child = body.appendChild(document.createElement('input'));
    child.addEventListener('keydown', (event) => event.preventDefault());
    fireEvent.keyDown(child, { key: 'Escape' });
    fireEvent.keyDown(body, { key: 'Escape', isComposing: true });
    expect(fake.invoked('session.ui.close')).toEqual([]);
    expect(paneTabs()).toHaveLength(1);
  });

  it('holds transient toasts only while a holding pane is shown, preserves their duration, and leaves banners visible', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    connect({ 'session.ui.panes': roster([{ ...pane('dialog', 'Dialog'), holdToasts: true }, pane('other', 'Other')]), 'session.ui.render': PANE_ANSWER });
    render(<><TestHost /><ToastHost /><BannerHost /></>);
    attach();
    await waitFor(() => expect(paneTabs()).toHaveLength(2));
    act(() => {
      toast({ id: 'held', level: 'info', text: 'Waiting until the pane yields', actions: [], dismissible: true, durationMs: 1000 });
      banner({ id: 'warning', level: 'warning', text: 'Pinned warning', actions: [], dismissible: false });
    });
    expect(screen.queryByText('Waiting until the pane yields')).toBeNull();
    expect(screen.getByText('Pinned warning')).toBeTruthy();
    await act(async () => vi.advanceTimersByTime(5000));
    expect(useNotices.getState().notices.map((notice) => notice.id)).toEqual(['held', 'warning']);
    act(() => panelHost.selectTab(paneTabs()[1]!.id));
    expect(screen.getByText('Waiting until the pane yields')).toBeTruthy();
    await act(async () => vi.advanceTimersByTime(1200));
    expect(useNotices.getState().notices.map((notice) => notice.id)).toEqual(['warning']);
  });

  it('releases held toasts when the pane closes or loses its holdToasts flag', async () => {
    connect({ 'session.ui.panes': roster([{ ...pane('dialog', 'Dialog'), holdToasts: true }]), 'session.ui.render': PANE_ANSWER });
    render(<><TestHost /><ToastHost /></>);
    attach();
    await waitFor(() => expect(paneTabs()).toHaveLength(1));
    act(() => void toast({ id: 'held', level: 'info', text: 'A held toast', actions: [], dismissible: true }));
    expect(screen.queryByText('A held toast')).toBeNull();
    push(fake, roster([pane('dialog', 'Dialog')]), 2);
    expect(screen.getByText('A held toast')).toBeTruthy();
    push(fake, roster([{ ...pane('dialog', 'Dialog'), holdToasts: true }]), 3);
    expect(screen.queryByText('A held toast')).toBeNull();
    push(fake, roster([], null), 4);
    await waitFor(() => expect(paneTabs()).toEqual([]));
    expect(screen.getByText('A held toast')).toBeTruthy();
  });

});

// P5 O7 M8 review ("The offer audit and its contract"): a session on another machine reached over RL2 forwards its
// `plugin.panes`, but the machine offers none of the pane commands (REMOTE_UNAVAILABLE's `session.ui.*`): its panes show
// as tabs whose body says why, nothing is asked of the machine, and the person's close is this window's alone
describe('plugin panes of a session on another machine', () => {
  const R = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
  const UI: CommandName[] = ['session.ui.panes', 'session.ui.render', 'session.ui.paneShow', 'session.ui.paneFocus', 'session.ui.close'];
  afterEach(() => useSessions.setState({ listed: new Map(), listedMachines: new Set() }));

  it('show the declared reason in their tabs, ask the machine nothing, and close here alone', async () => {
    useSessions.setState({ listed: new Map([[R, { ...remoteRow(OTHER_MACHINE, 'app-r'), appId: R }]]), listedMachines: new Set([OTHER_MACHINE]) });
    act(() => useLayout.setState({ ...showing(mainShowing(R)) }));
    connect({});
    render(<TestHost />);
    act(() => useSessions.getState().applyStatus({ appSessionId: R, status: { ...status(R), uiSurface: { clientId: 'maws-main' } } }, OTHER_MACHINE));
    const one = { ...roster([pane('one', 'One'), pane('two', 'Two')], 'one', { focusRequestedId: 'two' }) };
    act(() => fake.event('session.eventBatch', { appSessionId: R, events: [{ id: `${R}:L:1:0`, sessionId: 's', at: '2026-10-02T00:00:00.000Z', seq: 1, agentId: null, parentToolUseId: null, kind: 'plugin.panes', ...one } as SessionEvent] }));
    const tabsOfR = () => (panelOf(R)?.tabs ?? []).filter((t) => t.toolId === 'plugin-pane');
    await waitFor(() => expect(tabsOfR()).toHaveLength(2));
    expect(await screen.findByText(REMOTE_UNAVAILABLE['session.ui.render']!)).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: /One/ }));
    const body = document.querySelector<HTMLElement>('[data-plugin-pane]');
    if (body) act(() => body.focus());
    let closing!: Promise<boolean>;
    act(() => void (closing = panelHost.closeTab(tabsOfR()[0]!.id)));
    expect(await closing).toBe(true);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    for (const command of UI) expect(fake.invoked(command)).toEqual([]);
  });
});

// Session tabs, Binding 3 (the owner, 2026-12-22): a pane's tab outlives its session's process, whatever ended it. It goes
// when an engine that is awake does not have the pane, or when the person closes it; a pane opened after that is where it
// was (pane-places.ts).
describe('a pane’s tab while its session rests', () => {
  const stop = () => act(() => useSessions.getState().applyStatus({ appSessionId: A, status: { ...status(A), process: 'exited' } }, TEST_MACHINE));
  const start = () => act(() => useSessions.getState().applyStatus({ appSessionId: A, status: { ...status(A), process: 'starting' } }, TEST_MACHINE));
  const mainIds = () => useLayout.getState().main.panes.flatMap((p) => p.tabs.map((tab) => tab.id));
  const TWO = roster([pane('one', 'One'), pane('two', 'Two')]);
  const quiet = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

  let held: PaneRoster; // what the engine has open when it is asked
  // `one` stands in the main space, in front, and `two` in the sidebar
  async function inBothPlaces(): Promise<string[]> {
    held = TWO;
    connect({ 'session.ui.panes': () => held, ...DRAWING });
    render(<TestHost />);
    attach();
    await waitFor(() => expect(paneTabs()).toHaveLength(2));
    const ids = paneTabs().map((tab) => tab.id);
    act(() => void useLayout.getState().moveTo(ids[0]!, { place: 'main', index: 0 }));
    return ids;
  }

  it.each([
    ['a stop, by hand or idle', stop],
    ['a crash that takes the engine host', () => act(() => useSessions.setState({ engine: new Map() }))],
  ])('%s leaves it in either place, and the woken engine finds it there', async (_, end) => {
    const [one, two] = await inBothPlaces();
    end();
    await quiet();
    expect([mainIds()[0], paneTabs().map((tab) => tab.id)]).toEqual([one, [two]]);
    // the mods open their panes while the engine starts, one after the other: a tab whose pane is yet to come waits
    start();
    push(fake, roster([], null), 5);
    push(fake, roster([pane('two', 'Two')]), 6);
    await quiet();
    expect([mainIds()[0], paneTabs().map((tab) => tab.id)]).toEqual([one, [two]]);
    attach();
    await quiet();
    expect([mainIds()[0], paneTabs().map((tab) => tab.id)], 'the same tabs').toEqual([one, [two]]);
    expect(useLayout.getState().main.panes[0].activeTabId).toBe(one);
    expect(fake.invoked('session.ui.close')).toEqual([]);
  });

  const NOTHING = { tree: { type: 'engine', ref: 0 }, props: {}, rewritten: false, hooked: true };
  // what the woken engine's mods draw in a pane that none of them has opened: all but `two` nothing
  let unopened: 'drawn' | 'not drawn' = 'drawn';
  const nothingUnopened = () => void (unopened = 'not drawn');
  const DRAWING = { 'session.ui.render': ({ instanceId }: { instanceId: string }) => (instanceId === 'two' || unopened === 'drawn' ? PANE_ANSWER : NOTHING) };
  beforeEach(() => void (unopened = 'drawn'));

  it('stays where its mod draws it, though none opens it again, and follows the engine’s word that it is stale', async () => {
    const [one, two] = await inBothPlaces();
    stop();
    const scrolled = fake.invoked('session.ui.scroll').length;
    held = roster([], null);
    attach();
    await act(() => new Promise((resolve) => setTimeout(resolve, PANES_BACK_MS + HELD_ANSWER_MS + 500)));
    expect([mainIds()[0], paneTabs().map((tab) => tab.id)]).toEqual([one, [two]]);
    const asked = fake.invoked('session.ui.render').length;
    act(() => invalidateSession(A));
    await quiet();
    expect(fake.invoked('session.ui.render').length).toBeGreaterThan(asked);
    expect(fake.invoked('session.ui.scroll')).toHaveLength(scrolled); // the engine has no such site to scroll
    // the person's close asks nobody: the engine has no such pane
    await act(async () => void (await panelHost.closeTab(two!)));
    expect(paneTabs()).toEqual([]);
    expect(fake.invoked('session.ui.close')).toEqual([]);
    // a mod's own opening and closing of it count as ever
    push(fake, roster([pane('one', 'One')], 'one'), 7);
    await quiet();
    expect(mainIds()[0]).toBe(one);
    push(fake, roster([], null), 8);
    await waitFor(() => expect(mainIds()).not.toContain(one));
  }, 15_000);

  it('goes where it was a question of its command’s, which Escape closes, though its mod would draw it', async () => {
    const [, two] = await inBothPlaces();
    push(fake, roster([pane('one', 'One'), { ...pane('two', 'Two'), closeOnEscape: true }]), 5);
    await quiet();
    stop();
    held = roster([pane('one', 'One')]);
    attach();
    await act(() => new Promise((resolve) => setTimeout(resolve, PANES_BACK_MS + 500)));
    expect(paneTabs().map((tab) => tab.id)).not.toContain(two);
  }, 15_000);

  it('goes where the woken engine neither has nor draws its pane, and a pane opened after all takes its spot and its front', async () => {
    const [one, two] = await inBothPlaces();
    stop();
    nothingUnopened();
    held = roster([pane('two', 'Two')]);
    attach();
    await waitFor(() => expect(mainIds()).not.toContain(one), { timeout: PANES_BACK_MS + HELD_ANSWER_MS + 2_000 });
    expect(paneTabs().map((tab) => tab.id)).toEqual([two]);
    push(fake, roster([pane('two', 'Two'), pane('one', 'One')], 'two'), 7);
    await waitFor(() => expect(mainIds()).toHaveLength(2));
    const [back] = mainIds();
    expect(usePanelHost.getState().names[back!]).toMatchObject({ title: 'One' });
    expect(useLayout.getState().main.panes[0].activeTabId).toBe(back);
  }, 15_000);

  it('waits where it is while an engine just awake still opens its panes', async () => {
    const [one, two] = await inBothPlaces();
    stop();
    held = roster([], null);
    attach();
    await quiet();
    expect([mainIds()[0], paneTabs().map((tab) => tab.id)]).toEqual([one, [two]]);
    push(fake, roster([pane('two', 'Two'), pane('one', 'One')], 'two'), 7);
    await quiet();
    expect([mainIds()[0], paneTabs().map((tab) => tab.id)], 'the same tabs').toEqual([one, [two]]);
    expect(useLayout.getState().main.panes[0].activeTabId).toBe(one);
  });

  it('keeps in front the pane pressed at rest, whatever the starting mods show; one opened later comes to the front', async () => {
    held = roster([pane('two', 'Two'), pane('one', 'One')], 'one');
    connect({ 'session.ui.panes': () => held, ...DRAWING, 'session.acquire': { status: 'ready' } });
    render(<TestHost />);
    attach();
    await waitFor(() => expect(tabs()).toEqual([['Two', false], ['One', true]]));
    stop();
    nothingUnopened();
    act(() => useWaking.setState(new Set([siteKey({ appSessionId: A, component: 'Pane', instanceId: 'one' })]), true)); // pressed
    start();
    push(fake, roster([], null), 5);
    held = roster([pane('two', 'Two')], 'two');
    push(fake, held, 6);
    attach();
    await act(() => new Promise((resolve) => setTimeout(resolve, PANES_BACK_MS + 200)));
    expect(tabs()).toEqual([['Two', false], ['One', true]]);
    act(() => useWaking.setState(new Set(), true)); // given up: its mod did not open it again
    await waitFor(() => expect(tabs()).toEqual([['Two', true]]), { timeout: HELD_ANSWER_MS + 2_000 });
    push(fake, roster([pane('two', 'Two'), pane('one', 'One')], 'one'), 7);
    await waitFor(() => expect(tabs().find(([title]) => title === 'One')).toEqual(['One', true]));
  }, 15_000);

  it('closes at the person’s word, asking no engine', async () => {
    const [one, two] = await inBothPlaces();
    stop();
    await act(async () => void (await panelHost.closeTab(one!)));
    await act(async () => void (await panelHost.closeTab(two!)));
    expect(mainIds()).not.toContain(one);
    expect(paneTabs()).toEqual([]);
    expect(fake.invoked('session.ui.close')).toEqual([]);
  });

  it('stays in a space that is not shown, through a stop and a waking', async () => {
    const ids = await inBothPlaces();
    act(() => useLayout.getState().goTo(null));
    stop();
    await quiet();
    act(() => useLayout.getState().goTo(A));
    expect([mainIds()[0], paneTabs().map((tab) => tab.id)]).toEqual([ids[0], [ids[1]]]);
    act(() => useLayout.getState().goTo(null));
    attach();
    await quiet();
    act(() => useLayout.getState().goTo(A));
    expect([mainIds()[0], paneTabs().map((tab) => tab.id)]).toEqual([ids[0], [ids[1]]]);
  });

  it('is there under its title after the app starts again, its session still at rest', async () => {
    resetPanelStores({ hydrated: false });
    connect({});
    act(() => {
      useLayout.getState().setPanelTabs(A, { tabs: [{ id: 'plugin-pane:9', toolId: 'plugin-pane', pinned: false }], activeTabId: 'plugin-pane:9' });
      useLayout.getState().showSurfaceTab(A, 'plugin-pane:9');
      useLayout.setState({ hydrated: true, panelParams: { 'plugin-pane:9': { pane: { plugin: 'mods-probe', id: 'one', title: 'One' } } } });
    });
    render(<TestHost />);
    await quiet();
    expect(tabs()).toEqual([['One', true]]);
    expect(screen.getByText(PANE_COPY.resting)).toBeTruthy();
  });
});

describe('closing a plugin pane’s tab', () => {
  it('asks the engine that has the pane, and nobody for one no engine has', async () => {
    connect({});
    const init = { appSessionId: A, session: null, instanceId: 'plugin-pane:1' };
    const dialog = () => pluginPaneTool.createState({ ...init, params: { pane: { plugin: 'mods-probe', id: 'dialog' } } });
    await expect(pluginPaneTool.beforeClose(pluginPaneTool.createState({ ...init, params: undefined, restored: true }))).resolves.toBe(true);
    await expect(pluginPaneTool.beforeClose(dialog())).resolves.toBe(true);
    expect(fake.invoked('session.ui.close')).toEqual([]);
    usePaneRosters.setState({ rosters: new Map([[A, roster([pane('dialog', 'Dialog')])]]) });
    const asked = pluginPaneTool.beforeClose(dialog());
    await waitFor(() => expect(fake.invoked('session.ui.close')).toEqual([{ appSessionId: A, id: 'dialog' }]));
    await act(() => fake.reply('session.ui.close', { closed: true }));
    await expect(asked).resolves.toBe(true);
  });
});
