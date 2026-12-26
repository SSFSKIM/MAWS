import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { LAYOUT_DEFAULTS, storedMain } from '@shared/ipc/schema/layout';
import { createLayoutStore, registerElsewhere, useLayout } from '../stores/layout';
import { persistLayout } from '../stores/layout-persist';
import { activeTab } from '../stores/layout-model';
import {
  A,
  B,
  C,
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
  spyLayout,
  TestHost,
} from '../test-support/panel';
import type { PanelTool } from './tool';
import { connectPanelHost, instanceOf, panelHost, pendingAdds, registerPanelTool, togglePinned, usePanelHost } from './host';
import { editorHostOf, registerEditorHost } from './editor-host'; // P3-G

const cleanups: (() => void)[] = [];
const connect = () => cleanups.push(connectPanelHost());
const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const show = (id: AppSessionId | null) => act(() => useLayout.getState().goTo(id));
const register = (...tools: PanelTool<ProbeState, unknown>[]) => tools.map((t) => registerPanelTool(t));
beforeEach(() => resetPanelStores());
afterEach(() => {
  cleanup();
  cleanups.splice(0).forEach((off) => off());
});

describe('panel host registry and instances', () => {
  it('creates state once per tab across re-renders, visibility, session switches under a pin and a pin toggle, and renders the same object', () => {
    connect();
    const { tool, probe } = probeTool('t');
    register(tool);
    const { rerender } = render(<TestHost />);
    let id = '';
    act(() => void (id = panelHost.addTool('t', { appSessionId: A })));
    for (let i = 0; i < 40; i += 1) rerender(<TestHost />);
    for (let i = 0; i < 3; i += 1) {
      act(() => useLayout.getState().setPanel({ collapsed: true }));
      act(() => useLayout.getState().setPanel({ collapsed: false }));
    }
    act(() => togglePinned(id));
    show(B);
    act(() => panelHost.selectTab(id));
    show(A);
    act(() => togglePinned(id));
    expect(probe.created).toHaveLength(1);
    // Every re-render reaches the tool uncompiled; the React Compiler (the app's build, project renderer-compiled) skips
    // the unchanged ones, so there only some do.
    expect(probe.rendered.length).toBeGreaterThan(process.env.MAWS_REACT_COMPILER === '1' ? 1 : 40);
    expect(probe.rendered.every((state) => state === probe.rendered[0])).toBe(true);
  });

  it('unregistering closes every tab of the tool through closeTab: a veto keeps the tab and its instance on the old declaration, an instance-less ref goes', async () => {
    connect();
    const { tool, probe } = probeTool('t');
    const [off] = register(tool);
    useLayout.setState({
      panelPinned: [ref('t:pinned01', true)],
      panelBySession: new Map([
        [A, { tabs: [ref('t:aaaaaaaa')], activeTabId: 't:aaaaaaaa' }],
        [B, { tabs: [ref('t:bbbbbbbb')], activeTabId: null }],
      ]),
    });
    render(<TestHost />);
    expect(probe.created.map((i) => i.instanceId)).toEqual(['t:pinned01', 't:aaaaaaaa']);
    expect(probe.created.map((i) => i.restored)).toEqual([true, true]); // E10: shown restored refs say so
    probe.veto = (id) => id === 't:aaaaaaaa';
    act(() => off());
    await settle();
    expect(panelHost.tools()).toEqual([]);
    expect(probe.beforeClose.sort()).toEqual(['t:aaaaaaaa', 't:pinned01']);
    expect(probe.disposed).toEqual(['t:pinned01']);
    expect(pinIds()).toEqual([]);
    expect(panelOf(B)!.tabs).toEqual([]);
    expect(panelOf(A)!.tabs.map((r) => r.id)).toEqual(['t:aaaaaaaa']);
    expect(screen.getByTestId('body:t:aaaaaaaa')).toBeTruthy(); // the old declaration still renders it
    probe.veto = () => false;
    await act(async () => void expect(await panelHost.closeTab('t:aaaaaaaa')).toBe(true));
    expect(probe.disposed).toEqual(['t:pinned01', 't:aaaaaaaa']);
    expect(panelOf(A)!.tabs).toEqual([]);
  });

  it('disposes an instance whose ref left every list once the store changes, without beforeClose (a removed session)', () => {
    connect();
    const { tool, probe } = probeTool('t');
    register(tool);
    let own = '';
    let pin = '';
    act(() => void (own = panelHost.addTool('t', { appSessionId: A, activate: false })));
    act(() => void (pin = panelHost.addTool('t', { appSessionId: A, pin: true, activate: false })));
    act(() => useLayout.getState().dropSession(A));
    expect(probe.disposed).toEqual([own]);
    expect(probe.beforeClose).toEqual([]);
    expect(pinIds()).toEqual([pin]);
  });

  it('a pinned tab’s context follows the shown session and reads no session on the Overview', () => {
    register(probeTool('t').tool);
    render(<TestHost />);
    let id = '';
    act(() => void (id = panelHost.addTool('t', { appSessionId: A, pin: true })));
    expect(screen.getByTestId(`body:${id}`).textContent).toBe(`t · ${A} · pinned · visible · focus 1`);
    show(B);
    act(() => panelHost.selectTab(id));
    expect(screen.getByTestId(`body:${id}`).textContent).toContain(`t · ${B} · pinned`);
    show(null);
    act(() => panelHost.selectTab(id));
    expect(screen.getByTestId(`body:${id}`).textContent).toContain('t · no session · pinned');
  });

  // P4-B3x: leaving an Expand that folded the panel opens it again; the dock hands the keyboard to the session's composer,
  // so no tool is asked for it then. The owner opening the panel while expanded is an opening like any other.
  it('the panel opening as an Expand that folded it ends asks no tool for the keyboard; the owner opening it does', () => {
    connect();
    register(probeTool('t').tool);
    render(<TestHost />);
    let id = '';
    act(() => void (id = panelHost.addTool('t', { appSessionId: A })));
    expect(screen.getByTestId(`body:${id}`).textContent).toMatch(/visible · focus 1$/);
    const S = mainShowing(A).panes[0];
    const split = { ...LAYOUT_DEFAULTS.main, panes: [S, { tabs: [{ id: 'diagnostics', kind: 'diagnostics' as const, pinned: false }], activeTabId: 'diagnostics' }] as [typeof S, typeof S], focusedPane: 0 as const, splitRatio: 0.5 };
    act(() => useLayout.setState({ main: split }));
    const expand = () => act(() => useLayout.getState().floatSplit(S.activeTabId, { foldPanel: true }));
    expand();
    expect(useLayout.getState().regions.panel.collapsed).toBe(true);
    act(() => useLayout.getState().dockSplit());
    expect(useLayout.getState().regions.panel.collapsed).toBe(false);
    expect(screen.getByTestId(`body:${id}`).textContent).toMatch(/visible · focus 1$/);
    expand();
    act(() => useLayout.getState().setPanel({ collapsed: false }));
    expect(screen.getByTestId(`body:${id}`).textContent).toMatch(/visible · focus 2$/);
  });

  it('passive selection keeps a collapsed panel and keyboard focus; user selection reveals it', () => {
    connect();
    register(probeTool('t').tool);
    render(<TestHost />);
    let first = '';
    act(() => void (first = panelHost.addTool('t', { appSessionId: A })));
    act(() => void panelHost.addTool('t', { appSessionId: A }));
    act(() => useLayout.getState().setPanel({ collapsed: true }));
    const keyboard = document.body.appendChild(document.createElement('textarea'));
    keyboard.focus();
    act(() => panelHost.selectTab(first, { focus: false }));
    expect(useLayout.getState().regions.panel.collapsed).toBe(true);
    expect(screen.getByTestId(`body:${first}`).textContent).toMatch(/hidden · focus 1$/);
    expect(document.activeElement).toBe(keyboard);
    act(() => panelHost.selectTab(first));
    expect(useLayout.getState().regions.panel.collapsed).toBe(false);
    expect(screen.getByTestId(`body:${first}`).textContent).toMatch(/visible · focus [23]$/);
    keyboard.remove();
  });

  // UX wave U7b (§N): behind a page the side column is not on screen; its tools are told so, and stay the same instances.
  it('a tool’s visible goes false when a page opens and true at Back, its instance the same object', () => {
    register(probeTool('t').tool);
    render(<TestHost />);
    let id = '';
    act(() => void (id = panelHost.addTool('t', { appSessionId: A })));
    const instance = instanceOf(id);
    expect(screen.getByTestId(`body:${id}`).textContent).toMatch(/ · visible · /);
    act(() => useLayout.getState().openDestination({ kind: 'library' }));
    expect(screen.getByTestId(`body:${id}`).textContent).toMatch(/ · hidden · /);
    act(() => useLayout.getState().closeDestination());
    expect(screen.getByTestId(`body:${id}`).textContent).toMatch(/ · visible · /);
    expect(instanceOf(id)).toBe(instance);
  });

  // W4: the receipt's Review changes added an invisible tab while the panel was hidden (⌘⇧B).
  it('a tool added with activate opens a hidden panel, focused on the new tab; one added without it leaves the panel hidden', () => {
    connect();
    register(probeTool('t', { multiInstance: true }).tool);
    render(<TestHost />);
    act(() => useLayout.getState().setPanel({ collapsed: true }));
    let quiet = '';
    act(() => void (quiet = panelHost.addTool('t', { appSessionId: A, activate: false })));
    expect(useLayout.getState().regions.panel.collapsed).toBe(true);
    let shown = '';
    act(() => void (shown = panelHost.addTool('t', { appSessionId: A })));
    expect(useLayout.getState().regions.panel.collapsed).toBe(false);
    expect(screen.getByTestId(`body:${shown}`).textContent).toMatch(/visible · focus \d+$/);
    expect(screen.queryByTestId(`body:${quiet}`)).toBeNull();
  });
});

describe('panel host transitions', () => {
  it('closeTab awaits beforeClose: a veto keeps the tab, true disposes it and removes the ref, and a second caller gets the same promise', async () => {
    const { tool, probe } = probeTool('t');
    register(tool);
    render(<TestHost />);
    let id = '';
    act(() => void (id = panelHost.addTool('t', { appSessionId: A })));
    probe.veto = () => true;
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => {
      first = panelHost.closeTab(id);
      second = panelHost.closeTab(id);
    });
    expect(second).toBe(first);
    await act(async () => void expect(await first).toBe(false));
    expect(probe.beforeClose).toEqual([id]);
    expect(panelOf(A)!.tabs.map((r) => r.id)).toEqual([id]);
    expect(probe.disposed).toEqual([]);
    probe.veto = () => false;
    await act(async () => void expect(await panelHost.closeTab(id)).toBe(true));
    expect(panelOf(A)!.tabs).toEqual([]);
    expect(probe.disposed).toEqual([id]);
  });

  // P3-G (§D2.3): an editor's X32 closeGuard is asked before the tool's beforeClose; either false vetoes, and a disposed
  // instance's registration goes with it.
  it('closeTab asks the tab’s editor-host closeGuard before beforeClose; disposal clears the registration', async () => {
    const { tool, probe } = probeTool('t');
    register(tool);
    const id = panelHost.addTool('t', { appSessionId: A });
    const scope = { surface: 'panel', tabId: id } as const;
    let answer = false;
    registerEditorHost(scope, { title: 'Doc', closeGuard: async () => answer });
    expect(await panelHost.closeTab(id)).toBe(false);
    expect(probe.beforeClose, 'the guard’s veto stops before the tool is asked').toEqual([]);
    expect(panelOf(A)!.tabs.map((r) => r.id)).toEqual([id]);
    expect(usePanelHost.getState().closing.has(id)).toBe(false);
    answer = true;
    probe.veto = () => true;
    expect(await panelHost.closeTab(id)).toBe(false);
    expect(probe.beforeClose, 'past the guard the tool still vetoes').toEqual([id]);
    probe.veto = () => false;
    expect(await panelHost.closeTab(id)).toBe(true);
    expect(probe.disposed).toEqual([id]);
    expect(editorHostOf(scope)).toBeNull();
  });

  it('a beforeClose that throws keeps the tab', async () => {
    const { tool, probe } = probeTool('t');
    register(tool);
    const id = panelHost.addTool('t', { appSessionId: A });
    probe.throwOnClose = true;
    const errors = console.error;
    console.error = () => {};
    try {
      expect(await panelHost.closeTab(id)).toBe(false);
    } finally {
      console.error = errors;
    }
    expect(panelOf(A)!.tabs.map((r) => r.id)).toEqual([id]);
  });

  it('closing the active tab selects the next to its right, then the last, then the summary', async () => {
    register(probeTool('t').tool);
    render(<TestHost />);
    const ids: string[] = [];
    act(() => {
      for (let i = 0; i < 3; i += 1) ids.push(panelHost.addTool('t', { appSessionId: A }));
    });
    const [x, y, z] = ids;
    act(() => panelHost.selectTab(y));
    await act(() => panelHost.closeTab(y));
    expect(panelOf(A)!.activeTabId).toBe(z);
    await act(() => panelHost.closeTab(z));
    expect(panelOf(A)!.activeTabId).toBe(x);
    await act(() => panelHost.closeTab(x));
    expect(panelOf(A)!.activeTabId).toBeNull();
    expect(screen.queryByRole('tabpanel')).toBeNull(); // the last surface yields; summary cards belong to main (D1/D3)
  });

  it('a single-instance addTool re-targets the tab in the target’s list or the pins, never one in another session’s list', () => {
    const { tool, probe } = probeTool('s', { multiInstance: false });
    connect();
    register(tool);
    const a = panelHost.addTool('s', { appSessionId: A, params: 1, activate: false });
    expect(panelHost.addTool('s', { appSessionId: A, params: 2, activate: false })).toBe(a);
    expect(probe.opens).toEqual([{ id: a, params: 2 }]);
    const b = panelHost.addTool('s', { appSessionId: B, params: 3, activate: false });
    expect(b).not.toBe(a);
    const pin = panelHost.addTool('s', { appSessionId: C, pin: true, activate: false });
    expect(panelHost.addTool('s', { appSessionId: C, params: 4, activate: false })).toBe(pin);
    // Session tabs, Binding 6: a request for C through a tool shown in every session applies when C is shown
    expect(probe.opens).toEqual([{ id: a, params: 2 }]);
    show(C);
    expect(probe.opens).toEqual([
      { id: a, params: 2 },
      { id: pin, params: 4 },
    ]);
    expect(probe.created.map((i) => [i.instanceId, i.params, i.restored])).toEqual([
      [a, 1, undefined],
      [b, 3, undefined],
      [pin, undefined, undefined], // E10: no params, and still not restored
    ]);
  });

  // P4-B3 (its Decision Log 22; X5 as amended): a restored tab's state is created with what its tool persisted for it
  // (`setPanelParams`), shown or re-targeted first; a tab its tool persisted nothing for gets no params, as before.
  it('creates a restored tab’s state with the params its tool persisted for it, shown or re-targeted first', () => {
    const { tool, probe } = probeTool('s', { multiInstance: false });
    const pinned = probeTool('p');
    register(tool, pinned.tool);
    useLayout.setState({
      panelPinned: [ref('p:pinned01', true)],
      panelBySession: new Map([
        [A, { tabs: [ref('s:aaaaaaaa')], activeTabId: 's:aaaaaaaa' }],
        [B, { tabs: [ref('s:bbbbbbbb')], activeTabId: null }],
      ]),
      panelParams: { 's:aaaaaaaa': { target: 'a' }, 's:bbbbbbbb': { target: 'b' } },
    });
    render(<TestHost />);
    expect(pinned.probe.created).toEqual([expect.objectContaining({ instanceId: 'p:pinned01', params: undefined, restored: true })]);
    expect(probe.created).toEqual([expect.objectContaining({ instanceId: 's:aaaaaaaa', params: { target: 'a' }, restored: true })]);
    act(() => void panelHost.addTool('s', { appSessionId: B, params: 'p', activate: false }));
    expect(probe.created.at(-1)).toEqual(expect.objectContaining({ instanceId: 's:bbbbbbbb', params: { target: 'b' }, restored: true }));
    expect(probe.opens.at(-1)).toEqual({ id: 's:bbbbbbbb', params: 'p' });
  });

  it('activate: false adds to a target not shown with the pins kept, and switches nothing', () => {
    register(probeTool('t').tool);
    useLayout.setState({ panelPinned: [ref('t:pin00000', true)] });
    render(<TestHost />);
    const spies = spyLayout();
    const main = useLayout.getState().main;
    let id = '';
    act(() => void (id = panelHost.addTool('t', { appSessionId: B, activate: false })));
    expect(useLayout.getState().main).toBe(main);
    expect(spies.openSession).not.toHaveBeenCalled();
    expect(pinIds()).toEqual(['t:pin00000']);
    expect(panelOf(B)).toEqual({ tabs: [{ id, toolId: 't', pinned: false }], activeTabId: null });
    expect(panelOf(A)).toBeUndefined();
  });

  // Session tabs, Binding 6 (X5's activation rule as amended): the host opened the target's session before
  it('activate for a target not shown puts the new tab in view in that session’s space, brings nothing forward and says where it went', () => {
    connect();
    register(probeTool('t').tool);
    render(<TestHost />);
    act(() => useLayout.getState().setPanel({ collapsed: true }));
    const { main, regions } = useLayout.getState();
    const told: AppSessionId[] = [];
    cleanups.push(registerElsewhere((session) => told.push(session)));
    let id = '';
    act(() => void (id = panelHost.addTool('t', { appSessionId: B })));
    expect(useLayout.getState()).toMatchObject({ shown: A, main, regions });
    expect(told).toEqual([B]);
    expect(panelOf(B)!.activeTabId).toBe(id);
    expect(screen.queryByTestId(`body:${id}`)).toBeNull();
    expect(usePanelHost.getState().focus[id], 'the keyboard stays with what is on screen').toBeUndefined();
    show(B);
    expect(useLayout.getState().regions.panel.collapsed).toBe(false);
    expect(screen.getByTestId(`body:${id}`).textContent).toContain(`t · ${B} · unpinned · visible`);
  });

  it('says where nothing went that is on screen, was not brought into view or was not the person’s', () => {
    register(probeTool('t').tool);
    const told: AppSessionId[] = [];
    cleanups.push(registerElsewhere((session) => told.push(session)));
    panelHost.addTool('t', { appSessionId: A });
    panelHost.addTool('t', { appSessionId: B, activate: false });
    panelHost.addTool('t', { appSessionId: B, asked: 'agent' });
    expect(told).toEqual([]);
  });

  // Session tabs: tabs of one tool are told apart by a number, the lowest free one as the tab comes, kept wherever it goes
  it('numbers a tool’s tabs by space, keeps the number through a move, and frees it as the tab closes', async () => {
    connect();
    register(probeTool('t').tool, probeTool('u').tool);
    const numbers = (...ids: string[]) => ids.map((id) => usePanelHost.getState().numbers[id]);
    const add = (toolId: string, appSessionId: AppSessionId) => panelHost.addTool(toolId, { appSessionId });
    const [one, two, three] = [add('t', A), add('t', A), add('t', A)];
    const other = add('u', A);
    const elsewhere = add('t', B);
    expect(numbers(one, two, three, other, elsewhere)).toEqual([1, 2, 3, 1, 1]);
    useLayout.getState().moveTo(two, { place: 'main' });
    expect(numbers(one, two, three)).toEqual([1, 2, 3]);
    await panelHost.closeTab(one);
    expect(numbers(two, three)).toEqual([2, 3]);
    expect(numbers(add('t', A))).toEqual([1]);
  });

  // Session tabs, Binding 1: what keeps an instance is that some space holds its tab, in either place, shown or not
  it('a tab moved to the main area and back, and its space left, keeps its instance; nothing of it is asked or disposed', () => {
    connect();
    const { tool, probe } = probeTool('t');
    register(tool);
    render(<TestHost />);
    let id = '';
    act(() => void (id = panelHost.addTool('t', { appSessionId: A })));
    const instance = instanceOf(id);
    act(() => void useLayout.getState().moveTo(id, { place: 'main' }));
    show(B);
    show(A);
    act(() => void useLayout.getState().moveTo(id, { place: 'side' }));
    expect(instanceOf(id)).toBe(instance);
    expect(probe.created).toHaveLength(1);
    expect([probe.beforeClose, probe.disposed]).toEqual([[], []]);
    expect(useLayout.getState().main.closedTabs).toEqual([]);
  });

  it('selecting a tab that stands in the main area brings it forward there, and leaves the sidebar as it is', () => {
    connect();
    register(probeTool('t').tool);
    let id = '';
    act(() => void (id = panelHost.addTool('t', { appSessionId: A, at: { place: 'main' }, activate: false })));
    act(() => useLayout.getState().setPanel({ collapsed: true }));
    expect(activeTab(useLayout.getState().main)?.id).toBe(`session:${A}`);
    act(() => panelHost.selectTab(id));
    expect(activeTab(useLayout.getState().main)?.id).toBe(id);
    expect(useLayout.getState().regions.panel.collapsed).toBe(true);
  });

  describe('the hydration barrier', () => {
    beforeEach(() => resetPanelStores({ hydrated: false }));

    it('holds an addTool made before hydration and lands it after the restored refs, a restored singleton replaced in place', async () => {
      connect();
      const terminal = probeTool('terminal');
      const info = probeTool('session-info', { multiInstance: false });
      register(terminal.tool, info.tool);
      const bridge = heldBridge(
        persisted({
          'panel.pinned': [ref('terminal:restpin0', true)],
          [`panel.${A}`]: { tabs: [ref('session-info:restored'), ref('other:aaaaaaaa')], activeTabId: 'other:aaaaaaaa' },
        }),
      );
      let t = '';
      let s = '';
      await hydrateHeld(bridge, () => {
        t = panelHost.addTool('terminal', { appSessionId: A, pin: true, params: { cwd: '/x' }, activate: false });
        s = panelHost.addTool('session-info', { appSessionId: A, params: 'p', activate: false });
        expect(t).toMatch(/^terminal:[0-9a-z]{8}$/);
        expect(s).toMatch(/^session-info:[0-9a-z]{8}$/);
        expect(pendingAdds().map((p) => p.id)).toEqual([t, s]);
        expect(terminal.probe.created).toEqual([]);
        expect(pinIds()).toEqual([]);
        expect(panelOf(A)).toBeUndefined();
      });
      expect(pinIds()).toEqual(['terminal:restpin0', t]);
      expect(panelOf(A)).toEqual({ tabs: [ref(s), ref('other:aaaaaaaa')], activeTabId: 'other:aaaaaaaa' });
      expect(terminal.probe.created).toEqual([expect.objectContaining({ appSessionId: A, instanceId: t, params: { cwd: '/x' } })]);
      expect(info.probe.created).toEqual([expect.objectContaining({ appSessionId: A, instanceId: s, params: 'p' })]);
      expect(info.probe.opens).toEqual([]);
      expect(pendingAdds()).toEqual([]);
    });

    it('with persistence subscribed before the host, a pending pinned add is written at the barrier and restores into a fresh store', async () => {
      const bridge = heldBridge({ regions: LAYOUT_DEFAULTS.regions, 'main.tabs': storedMain(LAYOUT_DEFAULTS.main) }); // a first launch: no panel.pinned yet
      const stopPersistence = persistLayout(bridge.client);
      connect();
      register(probeTool('terminal').tool);
      let id = '';
      await hydrateHeld(bridge, () => void (id = panelHost.addTool('terminal', { appSessionId: null, pin: true })));
      stopPersistence(); // flushes what is pending
      const pinned = bridge.sets.filter((s) => s.key === 'panel.pinned');
      expect(pinned.at(-1)!.value).toEqual([{ id, toolId: 'terminal', pinned: true }]);
      const fresh = createLayoutStore();
      const replay = heldBridge(Object.fromEntries(bridge.sets.map((s) => [s.key, s.value])));
      replay.release();
      await fresh.getState().hydrate(replay.client, () => true);
      expect(fresh.getState().panelPinned).toEqual([{ id, toolId: 'terminal', pinned: true }]);
    });

    it('two pre-hydration calls for a singleton share one id, in the restored one’s place: createState takes the first params, open the second', async () => {
      connect();
      const { tool, probe } = probeTool('session-info', { multiInstance: false });
      register(tool);
      const bridge = heldBridge(persisted({ [`panel.${A}`]: { tabs: [ref('session-info:restored')], activeTabId: null } }));
      let one = '';
      await hydrateHeld(bridge, () => {
        one = panelHost.addTool('session-info', { appSessionId: A, params: 'p1', activate: false });
        expect(panelHost.addTool('session-info', { appSessionId: A, params: 'p2', activate: false })).toBe(one);
      });
      expect(probe.created).toEqual([expect.objectContaining({ instanceId: one, params: 'p1' })]);
      expect(probe.opens).toEqual([{ id: one, params: 'p2' }]);
      expect(panelOf(A)!.tabs).toEqual([ref(one)]);
    });

    it('drops every restored Log before anything is drawn, and keeps one opened after the barrier', async () => {
      connect();
      const log = probeTool('log', { pinnable: false });
      register(log.tool, probeTool('t').tool);
      const bridge = heldBridge(
        persisted({
          [`panel.${A}`]: { tabs: [ref('log:aaaaaaaa'), ref('t:aaaaaaaa'), ref('log:bbbbbbbb')], activeTabId: 'log:aaaaaaaa' },
          [`panel.${B}`]: { tabs: [ref('log:cccccccc')], activeTabId: null },
        }),
      );
      await hydrateHeld(bridge);
      expect(panelOf(A)).toEqual({ tabs: [ref('t:aaaaaaaa')], activeTabId: 't:aaaaaaaa' }); // the view goes to its neighbour
      expect(panelOf(B)).toEqual({ tabs: [], activeTabId: null });
      render(<TestHost />);
      expect(log.probe.created).toEqual([]);

      let fresh = '';
      act(() => void (fresh = panelHost.addTool('log', { appSessionId: A })));
      show(B);
      show(A);
      expect(panelOf(A)!.tabs.map((r) => r.id)).toEqual(['t:aaaaaaaa', fresh]);
      expect(log.probe.created.map((i) => i.instanceId)).toEqual([fresh]);
      expect(log.probe.disposed).toEqual([]);
      expect(screen.getByTestId(`body:${fresh}`)).toBeTruthy();
    });

    it('drops a restored Log that was in front in the main area: the chat is, and nothing is left to reopen', async () => {
      connect();
      register(probeTool('log', { pinnable: false }).tool);
      const inMain = { id: 'log:aaaaaaaa', kind: 'tool', toolId: 'log', pinned: false } as const;
      useLayout.setState({ main: { ...mainShowing(A), panes: [{ tabs: [...mainShowing(A).panes[0].tabs, inMain], activeTabId: inMain.id }] } });
      act(() => useLayout.setState({ hydrated: true })); // as hydration lands its state
      expect(useLayout.getState().main.panes[0]).toEqual(mainShowing(A).panes[0]);
      expect(useLayout.getState().main.closedTabs).toEqual([]);
    });

    it('a request for B through a restored pin nothing has drawn is made as B is shown', async () => {
      connect();
      const { tool, probe } = probeTool('session-info', { multiInstance: false });
      register(tool);
      await hydrateHeld(heldBridge(persisted({ 'panel.pinned': [ref('session-info:restored', true)] })));
      act(() => useLayout.getState().setPanel({ collapsed: true }));
      act(() => void panelHost.addTool('session-info', { appSessionId: B, params: 'p' }));
      expect(probe.created).toEqual([]);
      show(B);
      expect(probe.created).toEqual([expect.objectContaining({ appSessionId: B, instanceId: 'session-info:restored', restored: true })]);
      expect(probe.opens).toEqual([{ id: 'session-info:restored', params: 'p' }]);
      expect(panelOf(B)!.activeTabId).toBe('session-info:restored');
      expect(usePanelHost.getState().focus['session-info:restored'], 'the request’s activation, kept until B is on screen').toBeGreaterThan(0);
    });

    it('a pending singleton replacing a restored pinned ref moves A’s, B’s and the no-session selection to the new id, activating nothing', async () => {
      connect();
      const { tool, probe } = probeTool('session-info', { multiInstance: false });
      register(tool, probeTool('t').tool);
      const bridge = heldBridge(
        persisted({
          'panel.pinned': [ref('session-info:restored', true), ref('t:pin00000', true)],
          [`panel.${A}`]: { tabs: [], activeTabId: 'session-info:restored' },
          [`panel.${B}`]: { tabs: [ref('t:bbbbbbbb')], activeTabId: 'session-info:restored' },
          [`panel.${C}`]: { tabs: [], activeTabId: 't:pin00000' },
          'panelTools.activeNoSession': { version: 1, activeTabId: 'session-info:restored' }, // selected in the home space before the relaunch
        }),
      );
      const spies = spyLayout();
      let id = '';
      await hydrateHeld(bridge, () => void (id = panelHost.addTool('session-info', { appSessionId: A, params: 'p', activate: false })));
      expect(pinIds()).toEqual([id, 't:pin00000']);
      expect(panelOf(A)!.activeTabId).toBe(id);
      expect(panelOf(B)!.activeTabId).toBe(id);
      expect(panelOf(C)!.activeTabId).toBe('t:pin00000');
      expect(useLayout.getState().panelActiveNoSession).toBe(id);
      expect(probe.created).toEqual([expect.objectContaining({ instanceId: id, params: 'p' })]);
      expect(spies.openSession).not.toHaveBeenCalled();
      expect(usePanelHost.getState().focus[id]).toBeUndefined();
    });
  });
});
