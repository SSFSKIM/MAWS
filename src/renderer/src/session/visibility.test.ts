import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { record } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { useLayout } from '../stores/layout';
import { surfaceSession, surfaceTabs } from '../panel/surface-model';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { connectVisibility } from './visibility';
import { connectWindowFocus } from '../app/window-active'; // ticket 979
import { hideSideChild, showSideChild, useSidePane } from '../side/store'; // E3
import { hideCardThread, showCardThread, showPeerThread, useCommentCard } from '../side/card/store'; // P2-E1
import { closeCard, dockSplit, floatSplit, openCard, useFloatingCard } from '../shell/floating'; // P3-G; P4-B3: the split's
import { resetRemoteReadMarks, useRemoteReadMarks } from '../lane-b/read-marks'; // P5 O7 M2
import { heardReaderRows, resetReaderRows } from '../lane-b/reader-rows'; // P5 O8 M6a

const A = at('app-a' as AppSessionId);
const B = at('app-b' as AppSessionId);

let fake: FakeClient;
let stop: () => void;
let focused = true;
let visibility: DocumentVisibilityState = 'visible';

const sent = () => fake.invoked('session.setVisible');
// A surface opened beside the chat: the first in view, a second in the lower group (UX wave U8b: one tab in view per group).
const showSurface = (appSessionId: AppSessionId, toolId: string) => {
  const tab = { id: `${toolId}:probe`, toolId, pinned: false };
  useLayout.getState().setPanelTabs(appSessionId, { tabs: [...useLayout.getState().effectivePanelTabs(appSessionId), tab], activeTabId: tab.id });
  if (surfaceTabs(useLayout.getState(), appSessionId).length === 0) useLayout.getState().showSurfaceTab(appSessionId, tab.id);
  else useLayout.getState().moveSurfaceTab(appSessionId, tab.id, 'lower');
  return tab.id;
};

beforeEach(() => {
  resetShellStores();
  useSessions.setState({ records: new Map([[A, record(A)], [B, record(B)]]) });
  focused = true;
  visibility = 'visible';
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  fake = fakeClient({ 'session.setVisible': undefined, 'attention.onScreen': undefined });
  stop = connectVisibility(fake.client);
});
afterEach(() => {
  stop();
  resetRemoteReadMarks();
  vi.restoreAllMocks();
  useSidePane.setState({ panes: new Map() }); // E3
  useCommentCard.setState({ open: null, shownThread: null }); // P2-E1
  useFloatingCard.setState({ closed: false }); // P3-G
});

describe('session visibility', () => {
  it('does not read the conversation behind Overview, but keeps it mounted until return', () => {
    useLayout.getState().openSession(A);
    useLayout.getState().setOverviewOpen(true);
    expect(sent().at(-1)).toEqual({ appSessionId: A, visible: false });
    expect(fake.invoked('attention.viewing').at(-1)).toEqual({ appSessionId: null });
    expect(fake.invoked('attention.onScreen').at(-1)).toEqual({ shown: [A] });
    useSessions.setState({ records: new Map([[A, record(A, { unread: true })]]) });
    expect(sent()).toHaveLength(2);
    useLayout.getState().setOverviewOpen(false);
    expect(sent().at(-1)).toEqual({ appSessionId: A, visible: true });
    expect(fake.invoked('attention.viewing').at(-1)).toEqual({ appSessionId: A });
  });

  it('keeps a split conversation floated in its open card mounted under Overview without reading it', () => {
    useLayout.getState().openSession(A);
    useLayout.getState().openSession(B, { here: { place: 'main', pane: 'other' } });
    floatSplit(`session:${A}`);
    expect(sent()).toHaveLength(2);
    useLayout.getState().setOverviewOpen(true);
    expect(sent().slice(2)).toEqual(expect.arrayContaining([
      { appSessionId: A, visible: false },
      { appSessionId: B, visible: false },
    ]));
    expect(sent()).toHaveLength(4);
    expect(fake.invoked('attention.onScreen').at(-1)).toEqual({ shown: [A, B].sort() });
    useSessions.setState({ records: new Map([[A, record(A, { unread: true })], [B, record(B)]]) });
    expect(sent()).toHaveLength(4);
    useLayout.getState().setOverviewOpen(false);
    expect(sent().slice(4)).toEqual(expect.arrayContaining([
      { appSessionId: A, visible: true },
      { appSessionId: B, visible: true },
    ]));
    expect(sent()).toHaveLength(6);
  });

  // Opening Overview docks a maximized or floating side column in the same write that covers main, so no subscriber
  // sees main uncovered for a moment and a conversation hidden throughout is never reported read.
  it('reports nothing transient when Overview opens over a maximized side column or a floating chat pill', () => {
    useLayout.getState().openSession(A);
    showSurface(A, 'terminal');
    useLayout.getState().setPanel({ maximized: true });
    expect(sent()).toEqual([
      { appSessionId: A, visible: true },
      { appSessionId: A, visible: false },
    ]);
    const viewing = fake.invoked('attention.viewing').length;
    useLayout.getState().setOverviewOpen(true);
    expect(useLayout.getState().regions.panel.maximized).toBe(false);
    expect(sent()).toHaveLength(2);
    expect(fake.invoked('attention.viewing')).toHaveLength(viewing);
    useLayout.getState().setOverviewOpen(false);
    expect(sent().slice(2)).toEqual([{ appSessionId: A, visible: true }]);

    useLayout.getState().setPanel({ floating: true });
    closeCard();
    expect(sent().slice(3)).toEqual([{ appSessionId: A, visible: false }]);
    useLayout.getState().setOverviewOpen(true);
    expect(useLayout.getState().regions.panel.floating).toBe(false);
    expect(sent()).toHaveLength(4);
  });

  it('leaves a remote arrival unread while reviewing requests', () => {
    const remote = addressOf(OTHER_MACHINE, 'app-overview' as AppSessionId);
    useSessions.setState({ records: new Map([[remote, record(remote)]]), listedMachines: new Set([OTHER_MACHINE]) });
    useLayout.getState().openSession(remote);
    useLayout.getState().setOverviewOpen(true);
    useSessions.setState({ records: new Map([[remote, record(remote, { unread: true })]]) });
    expect(useRemoteReadMarks.getState().visible.has(remote)).toBe(false);
    useLayout.getState().setOverviewOpen(false);
    expect(useRemoteReadMarks.getState().visible.has(remote)).toBe(true);
  });

  it('tracks a Side slot in remembered document context and re-reports when only the surface stack changes', () => {
    const CHILD = at('app-child' as AppSessionId);
    useSessions.setState({ records: new Map([[A, record(A)], [CHILD, record(CHILD)]]) });
    useLayout.getState().openSession(A);
    const side = showSurface(A, 'side');
    const terminal = showSurface(A, 'terminal');
    useLayout.getState().openTab({ kind: 'artifact', artifactId: 'doc', machine: TEST_MACHINE });
    showSideChild(A, CHILD);
    expect(sent().at(-1)).toEqual({ appSessionId: CHILD, visible: true });
    const before = sent().length;
    useLayout.getState().moveSurfaceTab(A, terminal, 'upper'); // the terminal alone in view
    expect(sent().slice(before)).toEqual([{ appSessionId: CHILD, visible: false }]);
    useLayout.getState().moveSurfaceTab(A, terminal, 'lower'); // Side above, the terminal below
    expect(surfaceTabs(useLayout.getState(), A).map((tab) => tab.id)).toEqual([side, terminal]);
    expect(sent().at(-1)).toEqual({ appSessionId: CHILD, visible: true });
  });

  it('is sent true once when a session is shown, and false when another one is gone to', () => {
    expect(sent()).toEqual([]);
    useLayout.getState().openSession(A);
    expect(sent()).toEqual([{ appSessionId: A, visible: true }]);
    useLayout.getState().setSidebar({ width: 260 }); // an unrelated change sends nothing
    useLayout.getState().activateTab(`session:${A}`);
    expect(sent()).toHaveLength(1);
    useLayout.getState().openSession(B);
    expect(sent().slice(1)).toEqual([
      { appSessionId: A, visible: false },
      { appSessionId: B, visible: true },
    ]);
  });

  // P5 O7 M2: another machine's lane B session's read marks are the owner's on its machine's index (O8 M6 keys them per
  // member), and `session.setVisible` is not offered over RL2: its visibility marks it in this app's memory instead.
  it('reports nothing for a lane B session on another machine, marking it on screen in this app’s memory', () => {
    const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    useSessions.setState({ records: new Map([[A, record(A)], [REMOTE, record(REMOTE)]]), listed: new Map(), listedMachines: new Set([OTHER_MACHINE]) });
    useLayout.getState().openSession(REMOTE);
    expect(sent()).toEqual([]);
    expect(useRemoteReadMarks.getState()).toMatchObject({ visible: new Set([REMOTE]), unread: new Map([[REMOTE, false]]) });
    useLayout.getState().openSession(A);
    expect(sent()).toEqual([{ appSessionId: A, visible: true }]);
    expect(useRemoteReadMarks.getState().visible.has(REMOTE)).toBe(false);
    resetRemoteReadMarks();
  });

  // P5 O8 M6a, Task 3's review H2: opening an unread remote session on a machine that keeps the member's reading marks it
  // seen there once, though showing it read changes the records this connection follows
  it('marks an unread remote session seen once as it comes on screen', async () => {
    const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    const reading = { appSessionId: REMOTE, pinned: false, unread: false, lastSeen: { messageUuid: null, at: null } };
    useSessions.setState({ records: new Map([[A, record(A)], [REMOTE, record(REMOTE, { unread: true })]]), listed: new Map(), listedMachines: new Set([OTHER_MACHINE]) });
    heardReaderRows(REMOTE, { ok: true, value: reading }); // the machine keeps it
    stop();
    fake = fakeClient({ 'session.setVisible': undefined, 'session.reader.update': () => reading });
    stop = connectVisibility(fake.client);
    useLayout.getState().openSession(REMOTE);
    await Promise.resolve();
    expect(fake.invoked('session.reader.update')).toHaveLength(1);
    expect(useSessions.getState().records.get(REMOTE)?.unread).toBe(false);
    resetRemoteReadMarks();
    resetReaderRows();
  });

  it('is false for every visible session when the window blurs, and true again on focus', () => {
    useLayout.getState().openSession(A);
    useLayout.getState().openSession(B, { here: { place: 'main', pane: 'other' } });
    expect(sent()).toEqual([
      { appSessionId: A, visible: true },
      { appSessionId: B, visible: true },
    ]);
    focused = false;
    window.dispatchEvent(new Event('blur'));
    expect(sent().slice(2)).toEqual([
      { appSessionId: A, visible: false },
      { appSessionId: B, visible: false },
    ]);
    focused = true;
    window.dispatchEvent(new Event('focus'));
    expect(sent().slice(4)).toEqual([
      { appSessionId: A, visible: true },
      { appSessionId: B, visible: true },
    ]);
  });

  // Ticket 979: the in-app browser is a view of its own in the same window; while it holds the keys the page's document
  // reports no focus, and the session beside it is still the one being read. Main says whose window has the native focus.
  describe('while the in-app browser holds the keys', () => {
    const viewing = () => fake.invoked('attention.viewing');
    let offFocus: () => void;
    beforeEach(async () => {
      stop();
      fake = fakeClient({ 'session.setVisible': undefined, 'attention.onScreen': undefined, 'attention.windowFocus': { focused: true } });
      offFocus = connectWindowFocus(fake.client);
      await Promise.resolve();
      stop = connectVisibility(fake.client);
      useLayout.getState().openSession(A);
      expect([sent(), viewing()]).toEqual([[{ appSessionId: A, visible: true }], [{ appSessionId: A }]]);
    });
    afterEach(() => offFocus());
    const keysTo = (where: 'page' | 'browser') => {
      focused = where === 'page';
      window.dispatchEvent(new Event(focused ? 'focus' : 'blur'));
    };

    it('keeps the session visible and viewed as the keys pass to the browser and back, with nothing sent between', () => {
      keysTo('browser');
      keysTo('page');
      keysTo('browser');
      expect([sent(), viewing()]).toEqual([[{ appSessionId: A, visible: true }], [{ appSessionId: A }]]);
    });

    it('sends false and viewing none once the window itself loses the focus, and both again when it comes back to the browser', () => {
      keysTo('browser');
      fake.event('attention.windowFocusChanged', { focused: false });
      expect([sent().slice(1), viewing().slice(1)]).toEqual([[{ appSessionId: A, visible: false }], [{ appSessionId: null }]]);
      fake.event('attention.windowFocusChanged', { focused: true });
      expect([sent().slice(2), viewing().slice(2)]).toEqual([[{ appSessionId: A, visible: true }], [{ appSessionId: A }]]);
    });

    // Below 700 px the side column is a sheet over main, which is mounted, inert and covered (shell-view.ts,
    // `mainAreaOnScreen`); the document's focus no longer says so while the sheet's own page holds the keys
    describe('and the side column is a sheet over a narrow window', () => {
      const width = window.innerWidth;
      const resizeTo = (to: number) => {
        window.innerWidth = to;
        window.dispatchEvent(new Event('resize'));
      };
      afterEach(() => void (window.innerWidth = width));

      it('the session it covers is neither visible, viewed nor on screen, and is all three again once the window is wide enough', () => {
        const onScreen = () => fake.invoked('attention.onScreen').at(-1);
        useLayout.getState().setPanel({ collapsed: false });
        showSurface(A, 'browser');
        keysTo('browser');
        expect([sent().slice(1), onScreen()]).toEqual([[], { shown: [A] }]);
        resizeTo(699);
        expect([sent().slice(1), viewing().at(-1), onScreen()]).toEqual([[{ appSessionId: A, visible: false }], { appSessionId: null }, { shown: [] }]);
        resizeTo(700);
        expect([sent().slice(2), viewing().at(-1), onScreen()]).toEqual([[{ appSessionId: A, visible: true }], { appSessionId: A }, { shown: [A] }]);
      });

      it('covers the split’s open card with the panes, and not a thread the sheet itself draws', () => {
        useLayout.getState().openSession(B, { here: { place: 'main', pane: 'other' } });
        floatSplit(`session:${A}`);
        const CHILD = at('app-child' as AppSessionId);
        useSessions.setState({ records: new Map([[A, record(A)], [B, record(B)], [CHILD, record(CHILD)]]) });
        useLayout.getState().setPanel({ collapsed: false });
        const parent = surfaceSession(useLayout.getState())!; // the session whose space is shown
        showSurface(parent, 'side');
        showSideChild(parent, CHILD);
        const visible = () => {
          const last = new Map((sent() as { appSessionId: AppSessionId; visible: boolean }[]).map((entry) => [entry.appSessionId, entry.visible]));
          return [...last].filter(([, shown]) => shown).map(([id]) => id).sort();
        };
        expect(visible()).toEqual([A, B, CHILD].sort());
        resizeTo(699);
        expect(visible()).toEqual([CHILD]);
      });
    });

    it('is false while the page is hidden, whatever main says of the window', () => {
      keysTo('browser');
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      expect([sent().slice(1), viewing().slice(1)]).toEqual([[{ appSessionId: A, visible: false }], [{ appSessionId: null }]]);
    });
  });

  // perf-under-load M12 (board 951): what the page draws goes to main for the engine host's release of a quiet follow,
  // and M14's idle release: shown while the page is not hidden, focused or not (main reads attention from the native
  // window); this machine's sessions alone
  it('reports what it draws as shown, whatever the document’s focus', () => {
    const onScreen = () => fake.invoked('attention.onScreen');
    useLayout.getState().openSession(A);
    expect(onScreen().at(-1)).toEqual({ shown: [A] });
    const count = onScreen().length;
    focused = false;
    window.dispatchEvent(new Event('blur')); // another app took the focus, or the browser view took the keys: still drawn
    expect(onScreen()).toHaveLength(count);
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onScreen().at(-1)).toEqual({ shown: [] });
    const hidden = onScreen().length;
    document.dispatchEvent(new Event('visibilitychange')); // nothing changed: nothing sent
    expect(onScreen()).toHaveLength(hidden);
  });

  it('reports no session of another machine as shown', () => {
    const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    useSessions.setState({ records: new Map([[A, record(A)], [REMOTE, record(REMOTE)]]), listed: new Map(), listedMachines: new Set([OTHER_MACHINE]) });
    useLayout.getState().openSession(A);
    useLayout.getState().openSession(REMOTE, { here: { place: 'main', pane: 'other' } });
    expect(fake.invoked('attention.onScreen').at(-1)).toEqual({ shown: [A] });
    resetRemoteReadMarks();
  });

  it('is false when the page hides', () => {
    useLayout.getState().openSession(A);
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(sent()).toEqual([
      { appSessionId: A, visible: true },
      { appSessionId: A, visible: false },
    ]);
  });

  // UX wave U7b (§N): behind a page nothing is on screen; behind the Settings dialog everything stays on screen.
  it('a page opening sends false and viewing none; Back sends them true again; the Settings dialog sends nothing', () => {
    useLayout.getState().openSession(A);
    const viewing = () => fake.invoked('attention.viewing');
    expect([sent(), viewing().at(-1)]).toEqual([[{ appSessionId: A, visible: true }], { appSessionId: A }]);
    useLayout.getState().openDestination({ kind: 'projects' });
    expect([sent().at(-1), viewing().at(-1)]).toEqual([{ appSessionId: A, visible: false }, { appSessionId: null }]);
    useLayout.getState().closeDestination();
    expect([sent().at(-1), viewing().at(-1)]).toEqual([{ appSessionId: A, visible: true }, { appSessionId: A }]);
    const [sentBefore, viewingBefore] = [sent().length, viewing().length];
    useLayout.getState().openSettings();
    useLayout.getState().closeSettings();
    expect([sent().length, viewing().length]).toEqual([sentBefore, viewingBefore]);
  });

  it('is false while the right panel is maximized over the main region', () => {
    useLayout.getState().openSession(A);
    showSurface(A, 'terminal');
    useLayout.getState().setPanel({ maximized: true });
    expect(sent().at(-1)).toEqual({ appSessionId: A, visible: false });
  });

  // P3-G (§D1.3): the floating panel covers the main area as a maximized one does; the open card draws the shown session
  // on screen, the pill does not (so a turn ending behind it marks it unread).
  it('counts the floating card’s session while the card is open, not as a pill, and the main pane again once collapsed', () => {
    useLayout.getState().openSession(A);
    useLayout.getState().openSession(B, { here: { place: 'main', pane: 'other' } });
    expect(sent()).toEqual([
      { appSessionId: A, visible: true },
      { appSessionId: B, visible: true },
    ]);
    showSurface(A, 'terminal');
    useLayout.getState().setPanel({ floating: true }); // the guest's pane is focused: the card draws B
    expect(sent().slice(2)).toEqual([{ appSessionId: A, visible: false }]);
    closeCard();
    expect(sent().slice(3)).toEqual([{ appSessionId: B, visible: false }]);
    openCard();
    expect(sent().slice(4)).toEqual([{ appSessionId: B, visible: true }]);
    useLayout.getState().setPanel({ collapsed: true }); // floating ends; both panes show again
    expect(sent().slice(5)).toEqual([{ appSessionId: A, visible: true }]);
  });

  // P4-B3 (its Decision Log 11): a pane that yielded into the split's card keeps its tab active but is not on screen; its
  // card is while open, not as a pill. The session beside it in the other pane stays on screen throughout.
  it('counts the split card’s session while the card is open, not its hidden pane’s tab, and the pane again once docked', () => {
    useLayout.getState().openSession(A);
    useLayout.getState().openSession(B, { here: { place: 'main', pane: 'other' } });
    expect(sent()).toHaveLength(2);
    floatSplit(`session:${A}`);
    expect(sent().slice(2)).toEqual([]); // A moved from its pane into the open card: on screen throughout
    closeCard();
    expect(sent().slice(2)).toEqual([{ appSessionId: A, visible: false }]);
    openCard();
    expect(sent().slice(3)).toEqual([{ appSessionId: A, visible: true }]);
    closeCard();
    dockSplit();
    expect(sent().slice(4)).toEqual([
      { appSessionId: A, visible: false },
      { appSessionId: A, visible: true },
    ]);
  });

  it('reports an unstarted session only once its record arrives', () => {
    const NEW = at('app-new' as AppSessionId);
    useLayout.getState().openSession(NEW);
    expect(sent()).toEqual([]);
    useSessions.getState().applyChanged({ record: record(NEW), cause: 'live', revision: 5 } as never, TEST_MACHINE);
    expect(sent()).toEqual([{ appSessionId: NEW, visible: true }]);
  });

  // Session tabs, Binding 4: a guest in view is looked at as the space's own chat is; one behind another tab, and a chat
  // that waits in its own space, are not.
  it('counts a guest while it is in view, in either place, and not while another tab or a closed column hides it', () => {
    useLayout.getState().openSession(A);
    useLayout.getState().openSession(B, { here: true }); // a tab of A's space, in front of A's chat
    expect(sent()).toEqual([
      { appSessionId: A, visible: true },
      { appSessionId: A, visible: false },
      { appSessionId: B, visible: true },
    ]);
    expect(fake.invoked('attention.viewing').at(-1)).toEqual({ appSessionId: B });
    useLayout.getState().activateTab(`session:${A}`);
    expect(sent().slice(3)).toEqual([
      { appSessionId: B, visible: false },
      { appSessionId: A, visible: true },
    ]);
    useLayout.getState().openSession(B, { here: { place: 'side' } }); // to the right sidebar: both in view
    expect(sent().slice(5)).toEqual([{ appSessionId: B, visible: true }]);
    expect(fake.invoked('attention.viewing').at(-1)).toEqual({ appSessionId: B });
    useLayout.getState().setPanel({ collapsed: true });
    expect(sent().slice(6)).toEqual([{ appSessionId: B, visible: false }]);
  });

  it('counts no chat that stands behind a tool in its own space, nor one in a space not shown', () => {
    useLayout.getState().openSession(A);
    useLayout.getState().openTab({ kind: 'diagnostics' });
    expect(sent().at(-1)).toEqual({ appSessionId: A, visible: false });
    const before = sent().length;
    useLayout.getState().openSession(B);
    useLayout.getState().openSession(A); // back to its space, the tool still in front
    expect(sent().slice(before)).toEqual([
      { appSessionId: B, visible: true },
      { appSessionId: B, visible: false },
    ]);
    useLayout.getState().goToChat(A); // a visit for the conversation itself
    expect(sent().at(-1)).toEqual({ appSessionId: A, visible: true });
  });

  it('views the chat that has the keyboard, following it from one chat of the sidebar to the other with the layout as it was', async () => {
    const C = at('app-c' as AppSessionId);
    useSessions.setState({ records: new Map([[A, record(A)], [B, record(B)], [C, record(C)]]) });
    useLayout.getState().openSession(A);
    useLayout.getState().openSession(B, { here: { place: 'side' } });
    useLayout.getState().openSession(C, { here: { place: 'side', group: 'lower' } });
    document.body.innerHTML = [A, B, C].map((id) => `<div data-conversation="${id}"><button>${id}</button></div>`).join('');
    const focusIn = async (id: AppSessionId) => {
      document.querySelector<HTMLElement>(`[data-conversation="${id}"] button`)!.focus();
      await Promise.resolve();
    };
    const viewing = () => fake.invoked('attention.viewing').at(-1);
    try {
      await focusIn(B);
      expect(viewing()).toEqual({ appSessionId: B });
      await focusIn(C);
      expect(viewing()).toEqual({ appSessionId: C });
      await focusIn(A);
      expect(viewing()).toEqual({ appSessionId: A });
    } finally {
      document.body.innerHTML = '';
    }
  });

  // A thread in a tool is read where the tool stands: the Overview covers the main area, and not the right sidebar.
  describe('a thread the Side or the Peers tool draws', () => {
    const CHILD = at('app-child' as AppSessionId);
    const draws = {
      side: () => { showSideChild(A, CHILD); return () => hideSideChild(A, CHILD); },
      peers: () => showPeerThread(CHILD),
    };
    it.each(['side', 'peers'] as const)('%s: not read under the Overview in the main area, kept mounted, and read in the sidebar beside it', (toolId) => {
      useSessions.setState({ records: new Map([[A, record(A)], [CHILD, record(CHILD)]]) });
      useLayout.getState().openSession(A);
      const id = showSurface(A, toolId);
      const stops = draws[toolId]();
      const read = () => (sent() as { appSessionId: AppSessionId; visible: boolean }[]).findLast((entry) => entry.appSessionId === CHILD)?.visible;
      const onScreen = () => (fake.invoked('attention.onScreen').at(-1) as { shown: AppSessionId[] }).shown;
      useLayout.getState().setOverviewOpen(true);
      expect([read(), onScreen().includes(CHILD)]).toEqual([true, true]);
      useLayout.getState().setOverviewOpen(false);
      useLayout.getState().moveTo(id, { place: 'main' });
      expect(read()).toBe(true);
      useLayout.getState().setOverviewOpen(true);
      expect([read(), onScreen().includes(CHILD)]).toEqual([false, true]);
      stops();
    });
  });

  // E3: a side thread the Side pane draws counts as on screen while the panel is open beside its visible parent
  it('counts the side pane’s child while the panel is open and its parent shown; not when the panel collapses or the pane stops', () => {
    const CHILD = at('app-child' as AppSessionId);
    useSessions.setState({ records: new Map([[A, record(A)], [B, record(B)], [CHILD, record(CHILD)]]) });
    useLayout.getState().setPanel({ collapsed: false });
    useLayout.getState().openSession(A);
    showSurface(A, 'side');
    showSideChild(A, CHILD);
    expect(sent()).toEqual([
      { appSessionId: A, visible: true },
      { appSessionId: CHILD, visible: true },
    ]);
    useLayout.getState().setPanel({ collapsed: true });
    expect(sent().slice(2)).toEqual([{ appSessionId: CHILD, visible: false }]);
    useLayout.getState().setPanel({ collapsed: false });
    expect(sent().slice(3)).toEqual([{ appSessionId: CHILD, visible: true }]);
    showSideChild(B, CHILD); // B's pane draws it, but B is not shown: nothing changes
    hideSideChild(A, CHILD);
    expect(sent().slice(4)).toEqual([{ appSessionId: CHILD, visible: false }]);
  });

  // M3's review (M4): a maximized panel covers the main area but shows the pane, so the child it draws is on screen
  it('counts the side pane’s child while the panel is maximized (its parent covered), and drops it when the panel collapses', () => {
    const CHILD = at('app-child' as AppSessionId);
    useSessions.setState({ records: new Map([[A, record(A)], [CHILD, record(CHILD)]]) });
    useLayout.getState().setPanel({ collapsed: false });
    useLayout.getState().openSession(A);
    showSurface(A, 'side');
    showSideChild(A, CHILD);
    expect(sent()).toEqual([
      { appSessionId: A, visible: true },
      { appSessionId: CHILD, visible: true },
    ]);
    useLayout.getState().setPanel({ maximized: true });
    expect(sent().slice(2)).toEqual([{ appSessionId: A, visible: false }]);
    useLayout.getState().setPanel({ collapsed: true }); // the main area shows again; the pane does not
    expect(sent().slice(3)).toEqual([
      { appSessionId: CHILD, visible: false },
      { appSessionId: A, visible: true },
    ]);
  });

  it('counts the side pane’s child while a file tab of its parent is the shown tab (the panel shows that session)', () => {
    const CHILD = at('app-child' as AppSessionId);
    useSessions.setState({ records: new Map([[A, record(A)], [CHILD, record(CHILD)]]) });
    useLayout.getState().openSession(A);
    useLayout.getState().openTab({ kind: 'file', path: '/work/a.ts', line: null, appSessionId: A, machine: TEST_MACHINE });
    showSurface(A, 'side');
    showSideChild(A, CHILD);
    expect(sent()).toEqual([
      { appSessionId: A, visible: true },
      { appSessionId: A, visible: false },
      { appSessionId: CHILD, visible: true },
    ]);
  });

  // P2-E1: a thread a comment card shows (published while its host is on screen) is on screen, so its unread mark clears
  // as the Side pane's does; the window's focus still rules
  it('counts the thread a comment card shows while the card publishes it, and not once it stops or the window blurs', () => {
    const CHILD = at('app-child' as AppSessionId);
    useSessions.setState({ records: new Map([[A, record(A)], [CHILD, record(CHILD)]]) });
    showCardThread(A, CHILD, 'panel');
    expect(sent()).toEqual([{ appSessionId: CHILD, visible: true }]);
    focused = false;
    window.dispatchEvent(new Event('blur'));
    expect(sent().slice(1)).toEqual([{ appSessionId: CHILD, visible: false }]);
    focused = true;
    window.dispatchEvent(new Event('focus'));
    expect(sent().slice(2)).toEqual([{ appSessionId: CHILD, visible: true }]);
    hideCardThread(CHILD);
    expect(sent().slice(3)).toEqual([{ appSessionId: CHILD, visible: false }]);
  });

  // A card on an artifact in a main tab is drawn in the main region Overview covers: kept mounted there, not read until
  // return. A card in the side column is not covered, so its thread is still read.
  it('keeps a main tab card thread mounted under Overview without reading it, and still reads a side column card thread', () => {
    const CHILD = at('app-child' as AppSessionId);
    const onScreen = () => fake.invoked('attention.onScreen');
    useSessions.setState({ records: new Map([[A, record(A)], [CHILD, record(CHILD)]]) });
    showCardThread(A, CHILD, 'tab');
    expect(sent()).toEqual([{ appSessionId: CHILD, visible: true }]);
    useLayout.getState().setOverviewOpen(true);
    expect(sent().slice(1)).toEqual([{ appSessionId: CHILD, visible: false }]);
    expect(onScreen().at(-1)).toEqual({ shown: [CHILD] });
    useLayout.getState().setOverviewOpen(false);
    expect(sent().slice(2)).toEqual([{ appSessionId: CHILD, visible: true }]);
    hideCardThread(CHILD);
    showCardThread(A, CHILD, 'panel');
    useLayout.getState().setOverviewOpen(true);
    expect(sent().slice(3)).toEqual([{ appSessionId: CHILD, visible: false }, { appSessionId: CHILD, visible: true }]);
  });
});
