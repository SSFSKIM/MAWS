// C8a, M3: the panel host inside C5's real `Shell` (C5's `Shell.test.tsx` is not edited). The region hands the host
// its props exactly as the product does; persistence runs over a fake bridge that records `layout.json`'s writes, and a
// relaunch is a fresh layout store hydrated from those writes. Persistence subscribes before `connectPanelHost`, as in
// `App.tsx`, because the hydration barrier writes inside the hydration notification.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PanelSessionState, PanelTabRef } from '@shared/ipc/schema/layout';
import { LAYOUT_DEFAULTS, storedMain } from '@shared/ipc/schema/layout';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { queryClient } from '../ipc/query';
import { connectPanelHost, instanceIds, panelHost, pendingAdds, registerPanelTool, resetPanelHost } from '../panel/host';
import { PanelHost } from '../panel/PanelHost';
import type { PanelTool } from '../panel/tool';
import { surfaceSession } from '../panel/surface-model';
import { createLayoutStore, useLayout } from '../stores/layout';
import { persistLayout } from '../stores/layout-persist';
import { activeTab, currentSet, sessionOfTab } from '../stores/layout-model';
import { useSessions } from '../stores/sessions';
import {
  A,
  B,
  heldBridge,
  hydrateHeld,
  mainShowing,
  panelOf,
  persisted,
  pinIds,
  probeTool,
  type ProbeState,
  ref,
  resetPanelStores,
} from '../test-support/panel';
import { Shell } from './Shell';
import { registerSlot, resetSlots } from './slots';
import { useShown } from './shown';
import { showing } from '../test-support/spaces';

vi.mock('./Diagnostics', () => ({ Diagnostics: () => <section aria-label="Diagnostics">diagnostics</section> }));

const offs: (() => void)[] = [];
const register = (...tools: PanelTool<ProbeState, unknown>[]) => offs.push(...tools.map((t) => registerPanelTool(t)));
const connect = () => offs.push(connectPanelHost());
// As connectShell does on session.removed (each removal a newer revision: the sessions store keeps a tombstone per id).
let revision = 1000;
const removeA = () => {
  if (useSessions.getState().applyRemoved({ appSessionId: A, revision: (revision += 1) }, TEST_MACHINE)) useLayout.getState().dropSession(A);
};
const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));

const panel = () => document.querySelector<HTMLElement>('[data-region="panel"]')!;
// Refs remain in the session inventory while their surface is closed; only same-tool tabs render a strip.
const effectiveIds = () => {
  const state = useLayout.getState();
  return state.effectivePanelTabs(surfaceSession(state)).map((tab) => tab.id);
};
const selectedId = () => panel().querySelector('[role="tab"][aria-selected="true"]')?.closest<HTMLElement>('[data-tab-id]')?.dataset.tabId ?? null;
const shownSession = () => sessionOfTab(activeTab(useLayout.getState().main)); // as C5's region derives it
const sessionTabs = () => currentSet(useLayout.getState().main).panes.flatMap((p) => p.tabs.filter((t) => t.kind === 'session').map((t) => t.id));

// The product's composition: C8a's host in C5's slot, the whole Shell under TanStack Query's provider (App.tsx).
function renderShell() {
  registerSlot('panelHost', PanelHost);
  return render(
    <QueryClientProvider client={queryClient}>
      <Shell />
    </QueryClientProvider>,
  );
}

const setWindowWidth = (width: number) => (window as unknown as { happyDOM: { setWindowSize(size: { width: number }): void } }).happyDOM.setWindowSize({ width });

beforeEach(() => {
  setWindowWidth(1440);
  resetPanelStores();
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  resetSlots();
});

// perf-under-load M7, review round 1 (finding 7): the main area is not shown while the side column is maximized or
// floating over it, which leaves it zero-width
describe('what the main area says is shown', () => {
  it('is not shown while the side column is maximized over it; floating, the session’s card in the column stays live', () => {
    register(probeTool('files').tool);
    useLayout.setState({ panelBySession: new Map([[A, { tabs: [ref('files:aaaaaaaa')], activeTabId: 'files:aaaaaaaa' }]]) });
    registerSlot('transcript', () => <output data-testid="main-shown">{useShown() ? 'shown' : 'not shown'}</output>);
    renderShell();
    const probe = () => screen.getByTestId('main-shown');
    expect(probe().textContent).toBe('shown');
    act(() => useLayout.getState().setPanel({ maximized: true }));
    expect(probe().closest('[data-region]')?.getAttribute('data-region')).toBe('main');
    expect(probe().textContent, 'maximized: main is zero-width').toBe('not shown');
    act(() => useLayout.getState().setPanel({ floating: true }));
    expect(probe().closest('[data-floating-layer]'), 'floating: the session draws in the column’s card').not.toBeNull();
    expect(probe().textContent, 'the floating card is on screen').toBe('shown');
    act(() => useLayout.getState().setPanel({ floating: false }));
    expect(probe().textContent).toBe('shown');
  });
});

describe('shell renders the panel host in the region', () => {
  it('keeps pins first in the inventory, shows every tab in one strip with the selected one in view, and the pin glyph moves its ref', async () => {
    const user = userEvent.setup();
    register(probeTool('terminal').tool, probeTool('files').tool);
    useLayout.setState({
      panelPinned: [ref('terminal:pin00000', true)],
      panelBySession: new Map([[A, { tabs: [ref('files:aaaaaaaa')], activeTabId: 'files:aaaaaaaa' }]]),
    });
    renderShell();
    expect(effectiveIds()).toEqual(['terminal:pin00000', 'files:aaaaaaaa']);
    expect(selectedId()).toBe('files:aaaaaaaa');
    expect(within(panel()).getAllByRole('tablist')).toHaveLength(1);
    expect(within(panel()).getAllByRole('tab').map((tab) => [tab.textContent, tab.getAttribute('aria-selected')])).toEqual([['terminal', 'false'], ['files', 'true']]);
    expect(screen.getByTestId('body:files:aaaaaaaa').textContent).toContain(`${A} · unpinned · visible`);
    expect(screen.queryByRole('complementary', { name: 'Session cards' })).toBeNull();

    await user.click(within(panel()).getByRole('button', { name: 'Pin files' }));
    expect(pinIds()).toEqual(['terminal:pin00000', 'files:aaaaaaaa']);
    expect(panelOf(A)).toEqual({ tabs: [], activeTabId: 'files:aaaaaaaa' });
    expect(effectiveIds()).toEqual(['terminal:pin00000', 'files:aaaaaaaa']);
  });

  it('a restored tab whose tool registers after hydration gets its instance at the registration', () => {
    useLayout.setState({ panelBySession: new Map([[A, { tabs: [ref('files:aaaaaaaa')], activeTabId: 'files:aaaaaaaa' }]]) });
    renderShell();
    expect(within(panel()).getByText('files is not available')).toBeTruthy();
    const files = probeTool('files');
    act(() => void register(files.tool));
    expect(files.probe.created).toEqual([{ appSessionId: A, session: expect.objectContaining({ appId: A }), instanceId: 'files:aaaaaaaa', params: undefined, restored: true }]);
    expect(screen.getByTestId('body:files:aaaaaaaa').textContent).toBe(`files · ${A} · unpinned · visible · focus 0`);
  });

  it('dropSession disposes the removed session’s instances without beforeClose and keeps the pin’s', () => {
    connect();
    const { tool, probe } = probeTool('terminal');
    register(tool);
    useLayout.setState({
      panelPinned: [ref('terminal:pin00000', true)],
      panelBySession: new Map([[A, { tabs: [ref('terminal:aaaaaaaa')], activeTabId: 'terminal:aaaaaaaa' }]]),
    });
    renderShell();
    expect(instanceIds().sort()).toEqual(['terminal:aaaaaaaa', 'terminal:pin00000']);
    act(removeA);
    expect(probe.disposed).toEqual(['terminal:aaaaaaaa']);
    expect(probe.beforeClose).toEqual([]);
    expect(instanceIds()).toEqual(['terminal:pin00000']);
    expect(shownSession()).toBeNull(); // the home space, which holds the pin alone
    expect(effectiveIds()).toEqual(['terminal:pin00000']);
    expect(panel().inert).toBe(false); // session tabs: shown in every session, so in view in a space that never held anything
    expect(selectedId()).toBe('terminal:pin00000');
  });

  it('addTool for a session with activate: false while the Overview is focused writes that session’s list and switches nothing', () => {
    const { tool, probe } = probeTool('terminal');
    register(tool);
    useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main), panelPinned: [ref('terminal:pin00000', true)], panelActiveNoSession: 'terminal:pin00000' });
    renderShell();
    const main = useLayout.getState().main;
    let id = '';
    act(() => void (id = panelHost.addTool('terminal', { appSessionId: A, activate: false })));
    expect(panelOf(A)).toEqual({ tabs: [ref(id)], activeTabId: null });
    expect(pinIds()).toEqual(['terminal:pin00000']);
    expect(useLayout.getState().panelActiveNoSession).toBe('terminal:pin00000');
    expect(useLayout.getState().main).toBe(main);
    expect(effectiveIds()).toEqual(['terminal:pin00000']);
    expect(selectedId()).toBe('terminal:pin00000');
    expect(probe.created.at(-1)).toMatchObject({ appSessionId: A, instanceId: id });
  });

  // Session tabs (Binding 6; X5 as amended): it lands in the session's space and brings nothing forward.
  it('the same call with activate defaulted selects the new tab in that session’s space, which is not brought forward', () => {
    register(probeTool('terminal').tool);
    useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main), panelPinned: [ref('terminal:pin00000', true)], panelActiveNoSession: 'terminal:pin00000' });
    renderShell();
    let id = '';
    act(() => void (id = panelHost.addTool('terminal', { appSessionId: A })));
    expect(shownSession()).toBeNull();
    expect(selectedId()).toBe('terminal:pin00000');
    expect(panelOf(A)).toEqual({ tabs: [ref(id)], activeTabId: id });
    act(() => useLayout.getState().goTo(A));
    expect(effectiveIds()).toEqual(['terminal:pin00000', id]);
    expect(selectedId()).toBe(id);
    expect(screen.getByTestId(`body:${id}`).textContent).toContain(`terminal · ${A} · unpinned · visible`);
  });

  it('keeps the session’s surface icons on a document tab and opens the tool for the session whose space it is in, not a document-only scope', async () => {
    const user = userEvent.setup();
    const terminal = probeTool('terminal', { title: 'Terminal' });
    register(terminal.tool);
    useLayout.setState({ ...showing(mainShowing(A, B), A) });
    useLayout.getState().openTab({ kind: 'artifact', artifactId: 'document-a', machine: TEST_MACHINE });
    renderShell();
    const row = within(screen.getByRole('toolbar', { name: 'Session surfaces' }));
    // a document of A's space is in front: the cards are A's still, as the icons are
    expect(row.getByRole('button', { name: 'Session cards' }).getAttribute('aria-disabled')).toBeNull();
    await user.click(row.getByRole('button', { name: 'Terminal' }));
    const id = panelOf(A)!.activeTabId!;
    expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'artifact', artifactId: 'document-a', machine: TEST_MACHINE });
    expect(terminal.probe.created).toEqual([expect.objectContaining({ appSessionId: A, instanceId: id })]);
    expect(panelOf(B)).toBeUndefined();
    expect(screen.getByTestId(`body:${id}`).textContent).toContain(`${A} · unpinned · visible`);
    expect(within(panel()).getByRole('tablist', { name: 'Right sidebar tabs' })).toBeTruthy();
  });

  describe('over a held hydration and a recorded layout.json', () => {
    beforeEach(() => resetPanelStores({ hydrated: false }));

    it('an addTool before hydration writes nothing, lands after it, is persisted, and a relaunch from the writes shows the tab', async () => {
      const bridge = heldBridge(persisted({ 'main.tabs': storedMain(mainShowing(B)) }));
      const stopPersistence = persistLayout(bridge.client);
      connect();
      const terminal = probeTool('terminal');
      register(terminal.tool);
      renderShell();
      let own = '';
      let pin = '';
      await hydrateHeld(bridge, () => {
        own = panelHost.addTool('terminal', { appSessionId: A, activate: false });
        pin = panelHost.addTool('terminal', { appSessionId: null, pin: true, activate: false });
        expect(pendingAdds().map((p) => p.id)).toEqual([own, pin]);
        expect(terminal.probe.created).toEqual([]);
        expect([pinIds(), panelOf(A)]).toEqual([[], undefined]);
        expect(bridge.sets).toEqual([]);
      });
      expect(shownSession()).toBe(B);
      expect(panelOf(A)!.tabs).toEqual([ref(own)]);
      expect(pinIds()).toEqual([pin]);
      expect(effectiveIds()).toEqual([pin]); // B on screen: the pin alone
      stopPersistence(); // flushes what is pending
      expect(bridge.written(`panel.${A}`)).toEqual({ tabs: [ref(own)], activeTabId: null });
      expect(bridge.written('panel.pinned')).toEqual([ref(pin, true)]);

      // The relaunch: a fresh store hydrated from layout.json as written, then the Shell over it with A shown.
      const relaunched = createLayoutStore();
      const replay = heldBridge(Object.fromEntries(bridge.sets.map((s) => [s.key, s.value])));
      replay.release();
      await relaunched.getState().hydrate(replay.client, (id) => useSessions.getState().records.has(id));
      cleanup();
      resetPanelHost();
      register(probeTool('terminal').tool);
      const { panelPinned, panelBySession } = relaunched.getState();
      useLayout.setState({ panelPinned, panelBySession, ...showing(mainShowing(A)), hydrated: true });
      renderShell();
      expect(effectiveIds()).toEqual([pin, own]);
      expect(instanceIds().sort()).toEqual([own, pin].sort());
      expect(panel().inert).toBe(true); // activate:false restores refs without opening a surface
      expect(within(panel()).queryByRole('tabpanel')).toBeNull();
    });

    it('a pending add for a session removed before the barrier lands nothing under either activation or as a pin; a sessionless pin lands', async () => {
      const bridge = heldBridge(persisted({ 'main.tabs': storedMain(mainShowing(B)) }));
      const stopPersistence = persistLayout(bridge.client);
      connect();
      const terminal = probeTool('terminal');
      const info = probeTool('session-info', { multiInstance: false });
      register(terminal.tool, info.tool);
      renderShell();
      let kept = '';
      await hydrateHeld(bridge, () => {
        panelHost.addTool('terminal', { appSessionId: A, activate: false });
        panelHost.addTool('terminal', { appSessionId: A });
        panelHost.addTool('session-info', { appSessionId: A, pin: true });
        kept = panelHost.addTool('terminal', { appSessionId: null, pin: true, activate: false });
        removeA();
      });
      stopPersistence();
      expect(terminal.probe.created.map((i) => i.instanceId)).toEqual([kept]);
      expect(info.probe.created).toEqual([]);
      expect(instanceIds()).toEqual([kept]);
      expect(sessionTabs()).toEqual([`session:${B}`]); // no tab opened for A
      expect(panelOf(A)).toBeUndefined();
      expect(bridge.written(`panel.${A}`)).toBeUndefined();
      expect(bridge.written('panel.pinned')).toEqual([ref(kept, true)]);
      expect(effectiveIds()).toEqual([kept]);
    });

    it('a restored pinned log that B selected is pruned from the strip and from panel.pinned once A is shown, and panel.B names a surviving ref', async () => {
      const bridge = heldBridge(
        persisted({
          'panel.pinned': [ref('log:pinned00', true), ref('t:pin00000', true)],
          [`panel.${A}`]: { tabs: [ref('t:aaaaaaaa')], activeTabId: 't:aaaaaaaa' },
          [`panel.${B}`]: { tabs: [], activeTabId: 'log:pinned00' },
        }),
      );
      const stopPersistence = persistLayout(bridge.client);
      connect();
      register(probeTool('log', { pinnable: false }).tool, probeTool('t').tool);
      renderShell();
      await hydrateHeld(bridge);
      expect(shownSession()).toBe(A);
      expect(effectiveIds()).toEqual(['t:pin00000', 't:aaaaaaaa']);
      expect(instanceIds()).not.toContain('log:pinned00');
      stopPersistence();
      expect(bridge.written('panel.pinned')).toEqual([ref('t:pin00000', true)]);
      expect(bridge.written(`panel.${B}`)).toEqual({ tabs: [], activeTabId: 't:pin00000' });
      // The prune writes the shown list back once through onChange; A's own tab and selection are unchanged, so what the
      // file holds of them stays as it was.
      expect(panelOf(A)).toEqual({ tabs: [ref('t:aaaaaaaa')], activeTabId: 't:aaaaaaaa' });
      expect(bridge.written(`panel.${A}`)).toBeUndefined();
    });

    it('a pending singleton replacing a restored pinned ref carries A’s, B’s and the no-session selection to the new id, opening nothing', async () => {
      const bridge = heldBridge(
        persisted({
          'main.tabs': storedMain(LAYOUT_DEFAULTS.main), // the Overview: no session shown
          'panel.pinned': [ref('session-info:restored', true), ref('t:pin00000', true)],
          [`panel.${A}`]: { tabs: [], activeTabId: 'session-info:restored' },
          [`panel.${B}`]: { tabs: [ref('t:bbbbbbbb')], activeTabId: 'session-info:restored' },
        }),
      );
      // A pin selected on the Overview earlier in this launch, before the layout is read (it holds no
      // `panelTools.activeNoSession`, so this selection is the one hydration keeps).
      useLayout.getState().showSurfaceTab(null, 'session-info:restored');
      const stopPersistence = persistLayout(bridge.client);
      connect();
      const info = probeTool('session-info', { multiInstance: false });
      register(info.tool, probeTool('t').tool);
      renderShell();
      let id = '';
      await hydrateHeld(bridge, () => void (id = panelHost.addTool('session-info', { appSessionId: null, pin: true, params: 'p', activate: false })));
      stopPersistence();
      expect(bridge.written('panel.pinned')).toEqual([ref(id, true), ref('t:pin00000', true)]);
      expect((bridge.written(`panel.${A}`) as PanelSessionState).activeTabId).toBe(id);
      expect((bridge.written(`panel.${B}`) as PanelSessionState).activeTabId).toBe(id);
      expect(useLayout.getState().panelActiveNoSession).toBe(id);
      expect(sessionTabs()).toEqual([]);
      expect(effectiveIds()).toEqual([id, 't:pin00000']);
      expect(within(panel()).getByRole('tabpanel', { name: 'session-info' })).toBeTruthy();
      const singleton = within(panel()).getByRole('region', { name: 'session-info' });
      expect(within(singleton).getAllByRole('tab').map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false']); // one strip, the pins
      expect(info.probe.created).toEqual([expect.objectContaining({ instanceId: id, params: 'p' })]);
    });
  });

  it('closing a pin from the strip while B selected it leaves B on a surviving ref, and layout.json’s panel.B agrees', async () => {
    const user = userEvent.setup();
    const bridge = heldBridge({});
    bridge.release();
    const stopPersistence = persistLayout(bridge.client); // the store is hydrated: this state is the baseline
    connect();
    const p = probeTool('p');
    register(p.tool, probeTool('q').tool);
    const pins: PanelTabRef[] = [ref('p:pin00000', true), ref('q:pin00001', true)];
    useLayout.setState({
      panelPinned: pins,
      panelBySession: new Map([
        [A, { tabs: [], activeTabId: 'p:pin00000' }],
        [B, { tabs: [], activeTabId: 'p:pin00000' }],
      ]),
    });
    renderShell();
    await user.click(within(panel()).getByRole('button', { name: 'Close p' }));
    await settle();
    expect(p.probe.disposed).toEqual(['p:pin00000']);
    expect(effectiveIds()).toEqual(['q:pin00001']);
    expect(selectedId()).toBe('q:pin00001');
    expect(panelOf(B)!.activeTabId).toBe('q:pin00001');
    stopPersistence();
    expect(bridge.written('panel.pinned')).toEqual([ref('q:pin00001', true)]);
    expect(bridge.written(`panel.${A}`)).toEqual({ tabs: [], activeTabId: 'q:pin00001' });
    expect(bridge.written(`panel.${B}`)).toEqual({ tabs: [], activeTabId: 'q:pin00001' });
  });
});
