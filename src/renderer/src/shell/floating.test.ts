// P3-G (§D1.1, §D1.2): the floating state's transitions, through the action table's handlers as the menu and the header
// run them; the card's transient closed state. The float's presentations are proven in FloatingPill.test.tsx,
// SplitCard.test.tsx and e2e/panel.spec.ts.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { LAYOUT_DEFAULTS, tabId, type Strip, type LayoutRegions, type TabRef, storedMain } from '@shared/ipc/schema/layout';
import { fakeClient } from '../../../../test/support/fake-client';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { registerShellActions } from '../app/shell-actions';
import { runAction } from '../keymap/actions-runtime';
import { useComposerStore } from '../stores/composer';
import { useLayout } from '../stores/layout';
import { persistLayout } from '../stores/layout-persist';
import { useNotices } from '../stores/notices'; // P3-F wave S (F6)
import { mainShowing } from '../test-support/panel';
import { resetShellStores } from '../test-support/shell-stores';
import { cardHost, cardSession, closeCard, dockPanel, dockSplit, EXPAND_COPY, FLOAT_COPY, floatPanel, floatSplit, openCard, placeCard, splitFloat, useFloatingCard } from './floating';
import { item, T0 } from '../../../../test/support/builders'; // P4-B3 M2
import { useAttention } from '../stores/attention'; // P4-B3 M2
import { activeTab } from '../stores/layout-model'; // P4-B3 M2
import { recordTranscriptScroll, takeTranscriptCarry } from '../transcript/view/scroll-carry'; // P4-B3 M2
import { showing as spaceShowing } from '../test-support/spaces';

const A = at('app-a' as AppSessionId); // P5 O6 M2: the page's ids are addresses
// P5 O6 M2: an attention item as the page holds it, its id an address
const attention = (...args: Parameters<typeof item>) => { const bare = item(...args); return { ...bare, id: at(bare.id) }; };
type Panel = LayoutRegions['panel'];
type Name = 'docked' | 'maximized' | 'collapsed' | 'floating, card open' | 'floating, pill';

const PANELS: Record<Name, Partial<Panel>> = {
  docked: {},
  maximized: { maximized: true },
  collapsed: { collapsed: true },
  'floating, card open': { floating: true },
  'floating, pill': { floating: true },
};

function enter(name: Name): void {
  useLayout.setState({ regions: { ...LAYOUT_DEFAULTS.regions, panel: { ...LAYOUT_DEFAULTS.regions.panel, width: 444, ...PANELS[name] } } });
  useFloatingCard.setState({ closed: name === 'floating, pill' });
}

function state(): Name {
  const { panel } = useLayout.getState().regions;
  if (panel.floating) return useFloatingCard.getState().closed ? 'floating, pill' : 'floating, card open';
  if (panel.maximized) return 'maximized';
  return panel.collapsed ? 'collapsed' : 'docked';
}

let off: () => void;
beforeEach(() => {
  resetShellStores();
  // Panel floats now require a real tool surface, never the session cards alone.
  useLayout.setState({ ...spaceShowing(mainShowing(A)), panelBySession: new Map([[A, { tabs: [{ id: 'terminal-1', toolId: 'terminal', pinned: false }], activeTabId: 'terminal-1' }]]) });
  useFloatingCard.setState({ closed: false, hidden: false, pillTakesFocus: false, showChatTakesFocus: false, column: null, columnDrag: null, pillHost: null });
  useComposerStore.setState({ focusOnMount: new Set() });
  off = registerShellActions(fakeClient({}).client);
});
afterEach(() => off());

it.each(['maximized', 'collapsed'] as const)('panel.float floats a %s panel with its card open, the width kept', (from) => {
  enter(from);
  runAction('panel.float');
  expect(state()).toBe('floating, card open');
  expect(useLayout.getState().regions.panel.width).toBe(444);
});

// P3-F wave S (F6, candidate 58; the owner: "a defect, not taste"): the card draws the focused tab's session, so a float
// with none (an artifact, Settings, an empty pane in front) put the panel in main's place with no card: main at 0 px, its
// tab strip gone until Dock. Float is refused there, and a float that meets no session docks.
describe('a float with no session to draw', () => {
  const ARTIFACT: TabRef = { id: tabId({ kind: 'artifact', artifactId: 'deck-1', machine: TEST_MACHINE }), kind: 'artifact', artifactId: 'deck-1', machine: TEST_MACHINE, pinned: false };
  const CHAT: TabRef = { id: tabId({ kind: 'session', appSessionId: A }), kind: 'session', appSessionId: A, pinned: false };
  const strip = (...tabs: TabRef[]): Strip => ({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs, activeTabId: tabs.at(-1)!.id }] });
  const notices = () => useNotices.getState().notices.map((n) => n.text);
  const microtasks = () => new Promise<void>((resolve) => queueMicrotask(resolve));
  beforeEach(() => useNotices.setState({ notices: [] }));

  it.each([
    ['⌥⌘B', () => runAction('panel.float')],
    // The divider's Resizer has written its maximum by the time the drag passes it; the expand hands the drag's start
    [
      'the divider',
      () => {
        useLayout.getState().setPanel({ width: 640 });
        floatPanel({ width: 444 });
      },
    ],
  ])('with an artifact tab in front, %s leaves the panel docked at its width and says why', (_, run) => {
    useLayout.setState({ ...spaceShowing(strip(CHAT, ARTIFACT)) });
    enter('docked');
    run();
    expect(state()).toBe('docked');
    expect(useLayout.getState().regions.panel.width).toBe(444);
    expect(notices()).toEqual([FLOAT_COPY.noSession]);
  });

  it('a tab with no session coming to the front of a floating panel docks it; the Settings dialog over it does not', async () => {
    useLayout.setState({ ...spaceShowing(strip(ARTIFACT, CHAT)) });
    enter('floating, card open');
    useLayout.getState().openSettings(); // UX wave U7b: ⌘, opens a dialog, and no tab comes to the front
    await microtasks();
    expect(state()).toBe('floating, card open');
    useLayout.getState().closeSettings();
    useLayout.getState().openTab({ kind: 'diagnostics' }); // Help › Diagnostics while the card is up
    await microtasks();
    expect(state()).toBe('docked');
    expect(useLayout.getState().regions.panel.width).toBe(444);
  });

  // P3-F wave S (F6 review): the dock reaches layout.json. Written inside the hydration's own notification, persistence
  // would take the docked state for its baseline and never write it, and the float would come back at a later launch.
  it('the dock of a float stored with an artifact tab in front is written to layout.json', async () => {
    const stored = { ...LAYOUT_DEFAULTS.regions, panel: { ...LAYOUT_DEFAULTS.regions.panel, width: 444, floating: true } };
    const values: Record<string, unknown> = { regions: stored, 'main.tabs': storedMain(strip(ARTIFACT)), 'panel.pinned': null };
    const fake = fakeClient({ 'layout.list': { keys: ['regions', 'main.tabs'] }, 'layout.get': (input: unknown) => ({ value: values[(input as { key: string }).key] ?? null }), 'layout.commit': undefined });
    useLayout.setState({ hydrated: false, ...spaceShowing(LAYOUT_DEFAULTS.main), regions: LAYOUT_DEFAULTS.regions });
    const stop = persistLayout(fake.client); // subscribed before hydration, as App.tsx does
    await useLayout.getState().hydrate(fake.client, () => true);
    await microtasks();
    stop(); // writes what is pending at once
    const written = fake.invoked('layout.commit').flatMap((input) => (input as { entries: { key: string; value: unknown }[] }).entries).filter(({ key }) => key === 'regions');
    expect(written.at(-1)).toMatchObject({ value: { panel: { floating: false, width: 444 } } });
  });

  it('a float stored with a session tab in front comes back floating', async () => {
    const stored = { ...LAYOUT_DEFAULTS.regions, panel: { ...LAYOUT_DEFAULTS.regions.panel, floating: true } };
    const values: Record<string, unknown> = { regions: stored, 'main.tabs': storedMain(mainShowing(A)), 'panel.pinned': null, [`panel.${A}`]: { tabs: [{ id: 'terminal-1', toolId: 'terminal', pinned: false }], activeTabId: 'terminal-1' } };
    const { client } = fakeClient({ 'layout.list': { keys: Object.keys(values) }, 'layout.get': (input: unknown) => ({ value: values[(input as { key: string }).key] ?? null }) });
    useLayout.setState({ hydrated: false, ...spaceShowing(LAYOUT_DEFAULTS.main), regions: LAYOUT_DEFAULTS.regions });
    await useLayout.getState().hydrate(client, () => true);
    await microtasks();
    expect(state()).toBe('floating, card open');
  });
});

describe('the floating card’s closed state and focus', () => {
  it('resets to open whenever floating changes', () => {
    enter('floating, pill');
    useLayout.getState().setPanel({ floating: false });
    expect(useFloatingCard.getState().closed).toBe(false);
    closeCard();
    expect(useFloatingCard.getState().closed).toBe(true);
    useLayout.getState().setPanel({ floating: true });
    expect(useFloatingCard.getState().closed).toBe(false);
  });

  it('floating and docking hand the session’s next composer the keyboard; docking a file tab of it does not', () => {
    enter('docked');
    runAction('panel.float');
    expect(useComposerStore.getState().focusOnMount.has(A)).toBe(true);
    useComposerStore.setState({ focusOnMount: new Set() });
    runAction('panel.float');
    expect(useComposerStore.getState().focusOnMount.has(A)).toBe(true);
    useComposerStore.setState({ focusOnMount: new Set() });
    useLayout.setState({ ...spaceShowing({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs: [{ id: `file:${TEST_MACHINE}:/x`, kind: 'file', machine: TEST_MACHINE, path: '/x', line: null, appSessionId: A, pinned: false }], activeTabId: `file:${TEST_MACHINE}:/x` }], focusedPane: 0, splitRatio: 0.5 }, A) });
    floatPanel();
    useComposerStore.setState({ focusOnMount: new Set() });
    dockPanel();
    expect(useComposerStore.getState().focusOnMount.size).toBe(0);
  });

  it('a column reservation is the latest element’s, and releasing an earlier one leaves it', () => {
    const one = document.createElement('div');
    const two = document.createElement('div');
    const releaseOne = useFloatingCard.getState().reserveColumn(one);
    const releaseTwo = useFloatingCard.getState().reserveColumn(two);
    releaseOne();
    expect(useFloatingCard.getState().column?.element).toBe(two);
    releaseTwo();
    expect(useFloatingCard.getState().column).toBeNull();
  });
});

// §D1.4: at least 360 × 240, inside the body less 16 px on each side.
describe('the card’s size', () => {
  it('keeps a stored size inside the body less its margins and never under the minimum the body allows', () => {
    expect(placeCard({ w: 900, h: 900 }, { width: 800, height: 700 })).toEqual({ w: 768, h: 668 });
    expect(placeCard({ w: 100, h: 100 }, { width: 800, height: 700 })).toEqual({ w: 360, h: 240 });
    expect(placeCard({ w: 400, h: 300 }, { width: 300, height: 200 })).toEqual({ w: 268, h: 168 }); // a body smaller than the minimum
  });
});

// P4-B3 M2 (X37; its Decision Log 7, 8, 12, 13, 14): the split's card. S (session A) on the left beside Diagnostics on
// the right, at the ratio 0.4, the right pane focused.
describe('the split’s card', () => {
  const sessionTab = (id: AppSessionId): TabRef => ({ id: tabId({ kind: 'session', appSessionId: id }), kind: 'session', appSessionId: id, pinned: false });
  const DIAGNOSTICS: TabRef = { id: 'diagnostics', kind: 'diagnostics', pinned: false };
  const NOTES: TabRef = { id: `file:${TEST_MACHINE}:/invented/notes.md`, kind: 'file', path: '/invented/notes.md', line: null, appSessionId: null, machine: TEST_MACHINE, pinned: false }; // a tab of no session
  const S = sessionTab(A);
  const splitOf = (left: TabRef = S, right: TabRef = DIAGNOSTICS): Strip => ({
    ...LAYOUT_DEFAULTS.main,
    panes: [{ tabs: [left], activeTabId: left.id }, { tabs: [right], activeTabId: right.id }], focusedPane: 1, splitRatio: 0.4,
  });
  const set = () => useLayout.getState().main;
  const layout = () => useLayout.getState();
  const closed = () => useFloatingCard.getState().closed;
  const marked = () => [...useComposerStore.getState().focusOnMount];
  const unmark = () => useComposerStore.setState({ focusOnMount: new Set() });
  const notices = () => useNotices.getState().notices.map((n) => n.text);
  const pending = (...items: ReturnType<typeof attention>[]) => useAttention.setState({ bySession: new Map([[items[0].appSessionId, items]]) });
  beforeEach(() => {
    useLayout.setState({ ...spaceShowing(splitOf()) });
    useNotices.setState({ notices: [] });
    useAttention.setState({ bySession: new Map() });
  });

  it('cardSession and cardHost: the floating pane’s session in the split, the panel’s shown session when the panel floats, none otherwise', () => {
    expect([cardHost(layout()), cardSession(layout())]).toEqual([null, null]);
    useLayout.getState().floatSplit(S.id);
    expect([cardHost(layout()), cardSession(layout())], 'Diagnostics is focused: no matter').toEqual(['split', A]);
    useLayout.getState().setPanel({ maximized: true });
    expect([cardHost(layout()), cardSession(layout())], 'the main area is at 0 px under a maximized panel').toEqual([null, null]);
    useLayout.getState().setPanel({ maximized: false });
  });

  it('Dock returns the split at its ratio with S focused and its composer marked', () => {
    floatSplit(S.id);
    useLayout.getState().focusPane(1);
    unmark();
    dockSplit();
    expect(set().floating).toBeUndefined();
    expect(set()).toMatchObject({ splitRatio: 0.4, focusedPane: 0 });
    expect(marked()).toEqual([A]);
  });

  it('one card at a time: the panel’s float (its divider past the maximum) docks a floating split first', () => {
    floatSplit(S.id);
    floatPanel({ width: 444 });
    expect(set().floating).toBeUndefined();
    expect(layout().regions.panel).toMatchObject({ floating: true, width: 444 });
    expect([cardHost(layout()), cardSession(layout())]).toEqual(['panel', A]);
  });

  it('the focused pane moving to S while the card is a pill (attention navigation, ⌘⇧\\) opens the card and marks its composer', () => {
    floatSplit(S.id);
    closeCard();
    unmark();
    useLayout.getState().goToChat(A); // a visit for something in the chat: its pane is focused
    expect(closed()).toBe(false);
    expect(marked()).toEqual([A]);
    closeCard();
    runAction('pane.focusOther');
    expect(closed()).toBe(false);
    expect(set().focusedPane).toBe(0);
  });

  it('the pill state resets whenever the split floats or docks', () => {
    floatSplit(S.id);
    closeCard();
    dockSplit();
    expect(closed()).toBe(false);
  });

  // Decision Log 13 (LC-3: Codex keys its exception by the pending input's id)
  it('a new permission request or question raises the pill without the keyboard; one closed while pending stays closed until the next', () => {
    floatSplit(S.id);
    closeCard();
    unmark();
    const permission = attention(A, 'permission', T0);
    pending(attention(A, 'error', T0));
    expect(closed(), 'an error is no request').toBe(true);
    pending(permission);
    expect(closed()).toBe(false);
    expect(marked(), 'the raise never takes the keyboard').toEqual([]);
    closeCard();
    pending({ ...permission, state: 'delivered' });
    expect(closed(), 'the same request, answered: nothing new waits').toBe(true);
    pending(permission, attention(A, 'question', '2026-09-28T10:01:00.000Z'));
    expect(closed()).toBe(false);
  });

  it('Expand folds the conversation to its composer; Restore split docks it; otherwise it says why', () => {
    runAction('main.expandArtifactPane'); // Diagnostics is focused, the session beside it
    expect(set()).toMatchObject({ floating: { sessionTabId: S.id }, splitRatio: 0.4, focusedPane: 0 });
    expect(closed(), 'Expand releases the full conversation column').toBe(true);
    expect(marked(), 'the compressed composer receives the keyboard').toEqual([A]);
    openCard();
    expect(closed(), 'the title reopens the full conversation without restoring the split').toBe(false);
    expect(set().floating?.sessionTabId).toBe(S.id);
    useLayout.getState().focusPane(1);
    runAction('main.expandArtifactPane'); // Restore split
    expect(set().floating).toBeUndefined();
    expect(set().focusedPane).toBe(0);
    expect(notices()).toEqual([]);
    useLayout.setState({ ...spaceShowing(splitOf(DIAGNOSTICS, NOTES)) });
    runAction('main.expandArtifactPane');
    expect(set().floating).toBeUndefined();
    expect(notices()).toEqual([EXPAND_COPY.noSession]);
    useNotices.setState({ notices: [] });
    useLayout.setState({ ...spaceShowing(mainShowing(A)) });
    runAction('main.expandArtifactPane');
    expect(notices()).toEqual([EXPAND_COPY.noSession]);
  });

  // UX wave U7b (A10; its execution document, M5): with a split and a page open, each act that brings a pane to the front
  // closes the page in the write that lands it, and the other pane's tab is in front.
  describe('under a page (A10)', () => {
    const PAGE = { kind: 'projects' } as const;
    const front = () => activeTab(set());

    it('pane.focusOther closes the page and leaves the other pane’s tab in front', () => {
      layout().openDestination(PAGE);
      runAction('pane.focusOther');
      expect(layout().destination).toBeNull();
      expect([set().focusedPane, front()]).toEqual([0, S]);
    });

    it('panel.float, when it docks the split’s card, closes the page and leaves the other pane’s tab in front', () => {
      floatSplit(S.id);
      layout().focusPane(1);
      layout().openDestination(PAGE);
      runAction('panel.float');
      expect(set().floating).toBeUndefined();
      expect(layout().destination).toBeNull();
      expect([set().focusedPane, front()]).toEqual([0, S]);
    });

    it('main.expandArtifactPane closes the page and leaves the other pane’s tab in front', () => {
      layout().openDestination(PAGE);
      runAction('main.expandArtifactPane'); // Diagnostics is focused, the session beside it
      expect(set().floating?.sessionTabId).toBe(S.id);
      expect(layout().destination).toBeNull();
      expect(front()).toEqual(S);
    });
  });

  // P4-B3x (P4 Decision Log 40): Expand also folds the right panel, so an expanded document has the width its margin's
  // cards need; leaving Expand brings back what Expand changed and nothing the owner changed meanwhile.
  describe('Expand folds the right panel', () => {
    const panel = () => layout().regions.panel;
    const OPEN = { width: 444, collapsed: false, maximized: false, floating: false };
    const expand = () => runAction('main.expandArtifactPane'); // Diagnostics is focused, the session beside it
    beforeEach(() => useLayout.setState({ regions: { ...LAYOUT_DEFAULTS.regions, panel: OPEN } }));

    it('Expand folds an open panel with its float, the fold marked on it; Restore split opens the panel as it was', () => {
      expand();
      expect(set().floating).toEqual({ sessionTabId: S.id, foldedPanel: true });
      expect(panel()).toEqual({ ...OPEN, collapsed: true });
      expand(); // Restore split
      expect(set().floating).toBeUndefined();
      expect(panel(), 'the same panel, its width kept').toEqual(OPEN);
    });

    it('over a hidden panel Expand folds nothing, and leaving it leaves the panel hidden', () => {
      useLayout.getState().setPanel({ collapsed: true });
      expand();
      expect(set().floating).toEqual({ sessionTabId: S.id });
      expand();
      expect(panel()).toEqual({ ...OPEN, collapsed: true });
    });

    it('over a maximized or floating panel Expand folds it too; leaving Expand opens it docked beside the split', () => {
      for (const patch of [{ maximized: true }, { floating: true }]) {
        useLayout.setState({ ...spaceShowing(splitOf()), regions: { ...LAYOUT_DEFAULTS.regions, panel: { ...OPEN, ...patch } } });
        expand();
        expect([cardHost(layout()), set().floating, panel()]).toEqual(['split', { sessionTabId: S.id, foldedPanel: true }, { ...OPEN, collapsed: true }]);
        expand();
        expect(panel()).toEqual(OPEN);
      }
    });

    it('the owner reopening and closing the panel again while expanded: Restore split leaves it closed', () => {
      expand();
      useLayout.getState().setPanel({ collapsed: !useLayout.getState().regions.panel.collapsed });
      useLayout.getState().setPanel({ collapsed: !useLayout.getState().regions.panel.collapsed });
      expect(set().floating).toEqual({ sessionTabId: S.id });
      expand();
      expect(panel()).toEqual({ ...OPEN, collapsed: true });
    });

    it('the float ending any other way opens the panel it folded: A’s last tab closing, S’s tab leaving for the sidebar or the other pane', () => {
      const ends: [string, () => void][] = [
        ['A’s last tab closes', () => useLayout.getState().closeTab(DIAGNOSTICS.id)],
        ['S’s tab moves to the right sidebar', () => useLayout.getState().moveTo(S.id, { place: 'side' })],
        ['S’s tab moves to the other pane', () => useLayout.getState().moveTab(S.id, 1, 0)],
      ];
      for (const [name, end] of ends) {
        useLayout.setState({ ...spaceShowing(splitOf()), regions: { ...LAYOUT_DEFAULTS.regions, panel: OPEN } });
        expand();
        expect([name, panel().collapsed]).toEqual([name, true]);
        end();
        expect([name, splitFloat(layout().main), panel()]).toEqual([name, null, OPEN]);
      }
    });
  });

  // Decision Log 14: the card transitions (either card) mark the session's next transcript mount to carry its scroll
  it('floating and docking mark the session’s transcript to carry its scroll; an ordinary tab switch does not', () => {
    const scroll = { following: false, offset: 900, signature: '3:r3', anchor: 'r2' };
    takeTranscriptCarry(A); // a mark an earlier test's transition left (no transcript mounts here to take it)
    recordTranscriptScroll(A, scroll);
    useLayout.getState().activateTab(DIAGNOSTICS.id);
    expect(takeTranscriptCarry(A)).toBeNull();
    floatSplit(S.id);
    expect(takeTranscriptCarry(A)).toEqual(scroll);
    expect(takeTranscriptCarry(A), 'one-shot').toBeNull();
    dockSplit();
    expect(takeTranscriptCarry(A)).toEqual(scroll);
    useLayout.setState({ ...spaceShowing(mainShowing(A)) });
    floatPanel();
    expect(takeTranscriptCarry(A)).toEqual(scroll);
    dockPanel();
    expect(takeTranscriptCarry(A)).toEqual(scroll);
  });
});
