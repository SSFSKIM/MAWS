// The frame's own action handlers: the region toggles, panel maximize and the appearance (M2), the tab and pane
// actions and Help › Diagnostics (M4), and the session actions the shell answers itself (the opens, pin).
// The ⌘K palette's toggle is here too (M5); ⌘⇧J is registered with the attention wiring (`attention/navigation.ts`).
import type { MawsBridge } from '@shared/ipc/schema';
import { ipc } from '../ipc/client';
import { registerAction, requestCloseTab } from '../keymap/actions-runtime';
import { focusPaneElement } from '../main/pane-dom';
import { focusOverview } from '../overview/OverviewPanel';
import { togglePalette } from '../palette/CommandPalette';
import { tabOnScreen, useLayout } from '../stores/layout';
import { currentSet, floatingPane } from '../stores/layout-model';
import { useSessions } from '../stores/sessions';
import { useSettings } from '../stores/settings';
import { expandPane, focusSplitCard, togglePanelFloat } from '../shell/floating'; // P3-G; P4-B3: expandPane, focusSplitCard
import { startMarkup } from '../markup/session'; // P3-G
import { openArtifacts } from '../main/artifacts'; // P3-G
import { reopenTab } from '../shell/reopen';
import { moveFrontTab, openHere } from '../shell/transfer';
import { frontIn } from '../stores/spaces';
import { stepRecent } from '../keymap/RecentSwitcher';
import { panelInMain } from './regions';
import { setSessionUnread, visibleSessionStep } from '../keymap/session-navigation';
import { registerSessionAction } from './session-actions';
import { isRemoteLaneB } from '../lane-b/remote-session'; // P5 O8 M6a
import { pinRemote } from '../lane-b/remote-reading'; // P5 O8 M6a
import { focusRegion, focusSidebar, stepTab } from '../keymap/shell-navigation';
import { toggleKeyboardShortcuts } from '../keymap/KeyboardShortcuts';
import { toggleSidebar } from './shell-view';
import { archive, complete } from '../triage/acts';
import { toggleSessionCards, toggleSurface } from '../panel/SurfaceRow';

export function registerShellActions(client: MawsBridge = ipc): () => void {
  const layout = () => useLayout.getState();
  const offs = [
    registerAction('sidebar.toggle', toggleSidebar),
    // Hiding a maximized panel also un-maximizes it; maximizing a hidden one shows it.
    registerAction('panel.toggle', toggleSessionCards),
    ...(['terminal', 'review', 'browser', 'files', 'source-control', 'subagents', 'peers', 'background', 'session-info', 'ask-sheet'] as const).map((id) => registerAction(`surface.${id}`, () => toggleSurface(id))),
    // UX wave U7b (M6, decision 6): with a page open, the side column's acts leave it first, then run as today.
    registerAction('panel.maximize', () => {
      layout().closeDestination();
      layout().setPanel(layout().regions.panel.maximized ? { maximized: false } : { maximized: true, collapsed: false });
    }),
    // P3-G (§D1.2): the floating state; the store's `setPanel` keeps it exclusive with maximized and collapsed.
    registerAction('panel.float', () => {
      layout().closeDestination();
      togglePanelFloat();
    }),
    registerAction('main.expandArtifactPane', () => expandPane()), // P4-B3 (its Decision Log 12)
    registerAction('artifact.moveToPanel', () => moveFrontTab('side')),
    registerAction('artifact.moveToTab', () => moveFrontTab('main')),
    registerAction('markup.start', () => void startMarkup()), // P3-G (§D4.4)
    registerAction('theme.light', () => useSettings.getState().setTheme('light')),
    registerAction('theme.dark', () => useSettings.getState().setTheme('dark')),
    registerAction('theme.system', () => useSettings.getState().setTheme('system')),

    // Tab changes made before the persisted tabs are read are replayed over them by the layout store itself.
    // UX wave U7b (Interfaces §H): ⌘W closes the Settings dialog, else the page, and only then the front tab of the place
    // the keyboard was last in, which on a session's own chat goes back to the session shown before (`leaveChat`).
    registerAction('tab.close', () => {
      if (layout().closeFront()) return;
      const tab = frontIn(layout(), layout().focusedPlace) ?? frontIn(layout(), 'main');
      if (tab) void requestCloseTab(tab.id);
    }),
    ...([1, -1] as const).map((delta) => registerAction(delta === 1 ? 'session.next' : 'session.previous', () => {
      const next = visibleSessionStep(layout().shown, delta);
      if (next !== null) layout().openSession(next);
    })),
    registerAction('session.markUnread', async () => {
      const tab = tabOnScreen(layout()); // UX wave U7b (§N): nothing behind a page
      if (tab?.kind === 'session') await setSessionUnread(tab.appSessionId, true, client);
    }),
    ...([['session.complete', complete], ['session.archive', archive]] as const).map(([id, run]) => registerAction(id, () => {
      const tab = tabOnScreen(layout());
      if (tab?.kind === 'session') void run(tab.appSessionId);
    })),
    registerAction('tab.reopen', reopenTab),
    // W5: ⌘0, the View menu and the palette open the floating Overview, or bring focus back to it when it is open.
    registerAction('tab.overview', () => {
      const before = layout();
      before.setOverviewOpen(true);
      if (before.overviewOpen) {
        // An already-open dialog cannot take focus until React removes main's inert state.
        if (panelInMain(before.regions)) requestAnimationFrame(focusOverview);
        else focusOverview();
      }
    }),
    registerAction('tab.select', (n) => {
      if (n !== null) layout().selectTab(n);
    }),
    registerAction('tab.next', () => stepRecent(1)),
    registerAction('tab.previous', () => stepRecent(-1)),
    registerAction('tab.stripNext', () => stepTab(1)),
    registerAction('tab.stripPrevious', () => stepTab(-1)),
    registerAction('region.focusNext', () => focusRegion(1)),
    registerAction('region.focusPrevious', () => focusRegion(-1)),
    registerAction('sidebar.focus', focusSidebar),
    registerAction('pane.split', () => layout().splitWithActive()),
    // DOM focus moves too, so a pane-scoped chord (bound to the element that holds focus) follows the pane. P4-B3 (its
    // Decision Log 7): a pane that floats is its card's, which opens if it is a pill, its composer taking the keyboard.
    registerAction('pane.focusOther', () => {
      const shown = currentSet(layout().main);
      if (shown.panes.length < 2) return;
      const other = shown.focusedPane === 0 ? 1 : 0;
      if (floatingPane(shown) === other) return focusSplitCard();
      layout().showPane(other); // U13a (rule 7): a pane the person chose
      focusPaneElement(other);
    }),
    registerAction('diagnostics.open', () => layout().openTab({ kind: 'diagnostics' })),
    registerAction('artifacts.open', openArtifacts), // P3-G (§D5); UX wave U7b: the library's page
    registerAction('palette.open', togglePalette),
    registerAction('shortcuts.open', toggleKeyboardShortcuts),

    registerSessionAction('open', (appSessionId) => layout().openSession(appSessionId)),
    registerSessionAction('openHereMain', (appSessionId) => openHere(appSessionId, { place: 'main' }, { focus: true })),
    registerSessionAction('openHereSide', (appSessionId) => openHere(appSessionId, { place: 'side' }, { focus: true })),
    registerSessionAction('pin', async (appSessionId) => {
      const current = useSessions.getState().records.get(appSessionId);
      if (!current) return;
      // P5 O8 M6a: another machine's session is pinned for this member there, never in its owners' record
      if (isRemoteLaneB(appSessionId)) {
        const words = await pinRemote(appSessionId, !current.pinned, client);
        if (words !== null) console.error('[shell] session.reader.update (pin) failed', words);
        return;
      }
      const result = await client.invoke('session.update', { appSessionId, patch: { pinned: !current.pinned } });
      if (!result.ok) console.error('[shell] session.update (pin) failed', result.error);
    }),
  ];
  return () => offs.forEach((off) => off());
}
