// The side column's strip (UX wave U8b, M2; its execution document's decision 5): the arrows along the
// tabs, a strip too narrow for its tabs (the tabs not in view go to their icons, the rightmost first, then the tab in view
// is cut down to 72 px, and only then the row scrolls), a tab's menu, a file's unsaved mark, and the selected tab in view.
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { useLayout } from '../stores/layout';
import { useViewer, type ViewerEntry } from '../tools/code/viewer/viewer-store';
import { accessibleDescription } from '../test-support/accessible-text';
import { A, B, probeTool, ref, resetPanelStores, type ProbeState } from '../test-support/panel';
import type { PanelTool } from './tool';
import { installResizeObserver } from '../test-support/resize';
import { panelHost, registerPanelTool } from './host';
import { sideGroups, surfaceTabs } from './surface-model';
import { SPACE_COPY } from '../shell/copy';
import { allTabs } from '../stores/layout-model';
import { ICON_TAB_PX, TabStrip } from './TabStrip';
import { tabFocusSettled } from '../test-support/tab-focus';

const offs: (() => void)[] = [];
beforeEach(() => resetPanelStores());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  offs.splice(0).forEach((off) => off());
});

const register = (...tools: PanelTool<ProbeState, unknown>[]) => tools.forEach((tool) => offs.push(registerPanelTool(tool)));
// A strip over the upper group's tabs, as the column draws it from the store.
function Strip() {
  const { upper } = sideGroups(useLayout(), A);
  return <TabStrip appSessionId={A} group="upper" tabs={upper.tabs} activeTabId={upper.shown?.id ?? null} bodyId="body-upper" />;
}

// The WAI-ARIA tabs pattern with manual activation (U6's strip, as M2 rewrote it; fix round 1): the arrows move focus
// along the tabs and wrap without choosing one.
describe('the keyboard', () => {
  const seed = () => {
    register(probeTool('review', { multiInstance: false }).tool, probeTool('files').tool, probeTool('terminal').tool);
    const tabs = [ref('review:aaaa0001'), ref('files:aaaa0002'), ref('terminal:aaaa0003')];
    useLayout.setState({
      panelBySession: new Map([[A, { tabs, activeTabId: tabs[1].id }]]),
      panelSurfaces: { version: 2, stacks: { [A]: [tabs[1].id] }, pinnedTools: [], contexts: {} },
    });
    render(<Strip />);
    return tabs;
  };
  const inView = () => surfaceTabs(useLayout.getState(), A).map((tab) => tab.id);

  it('ArrowRight and ArrowLeft move focus along the tabs, wrapping at both ends, and choose none', async () => {
    const user = userEvent.setup();
    const [, files] = seed();
    const tabs = screen.getAllByRole('tab');
    act(() => tabs[1].focus());
    const walk = async (key: string) => { await user.keyboard(key); return tabs.indexOf(document.activeElement as HTMLElement); };
    expect([await walk('{ArrowRight}'), await walk('{ArrowRight}'), await walk('{ArrowRight}')]).toEqual([2, 0, 1]);
    expect([await walk('{ArrowLeft}'), await walk('{ArrowLeft}'), await walk('{ArrowLeft}')]).toEqual([0, 2, 1]);
    await walk('{ArrowLeft}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'review' }));
    expect(inView()).toEqual([files.id]);
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('files');
  });
});

describe('a strip too narrow for its tabs (decision 5)', () => {
  // The strip in the DOM: the tablist's room and each tab's width as the layout would give them. Six whole tabs of 100 px
  // and five gaps of 2 px take 610 px.
  function laidOut(width: number) {
    let room = width;
    const { resize } = installResizeObserver();
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('role') === 'tablist' ? room : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.tabId === undefined) return 0;
      if (this.dataset.tabShape === 'icon') return ICON_TAB_PX;
      return this.style.maxWidth ? parseFloat(this.style.maxWidth) : 100;
    });
    return (next: number) => {
      room = next;
      resize(screen.getByRole('tablist'), { width: next, height: 28 });
    };
  }
  const shapes = () => [...document.querySelectorAll<HTMLElement>('[data-tab-id]')].map((tab) => [tab.dataset.tabShape, tab.style.maxWidth || null]);
  const whole = ['whole', null];
  const icon = ['icon', null];

  it('draws each shape in turn as the room narrows, every tab inside the edge until the tab in view is at 72 px', () => {
    register(probeTool('t', { title: 'Tee' }).tool);
    const ids = ['t:aaaa0001', 't:aaaa0002', 't:aaaa0003', 't:aaaa0004', 't:aaaa0005', 't:aaaa0006'];
    useLayout.setState({
      panelBySession: new Map([[A, { tabs: ids.map((id) => ref(id)), activeTabId: ids[1] }]]),
      panelSurfaces: { version: 2, stacks: { [A]: [ids[1]] }, pinnedTools: [], contexts: {} },
    });
    const narrowTo = laidOut(610);
    render(<Strip />);
    expect(shapes()).toEqual([whole, whole, whole, whole, whole, whole]);
    narrowTo(600); // all but one title fit
    expect(shapes()).toEqual([whole, whole, whole, whole, whole, icon]);
    const last = within(screen.getByRole('tablist')).getAllByRole('tab')[5];
    expect([last.getAttribute('aria-label'), last.hasAttribute('title')]).toEqual(['Tee', false]); // its name, and no system tooltip
    act(() => last.focus());
    expect(screen.getByRole('tooltip').textContent, 'its name its tooltip, which focus opens').toBe('Tee');
    act(() => last.blur());
    narrowTo(250); // the tab in view whole beside five icons
    expect(shapes()).toEqual([icon, whole, icon, icon, icon, icon]);
    narrowTo(230); // five icons and 72 px still fit: the tab in view is cut to what is left
    expect(shapes()).toEqual([icon, ['cut', '80px'], icon, icon, icon, icon]);
    narrowTo(150); // narrower: 72 px, and the row scrolls
    expect(shapes()).toEqual([icon, ['cut', '72px'], icon, icon, icon, icon]);
    narrowTo(610);
    expect(shapes()).toEqual([whole, whole, whole, whole, whole, whole]);
  });

  // The branch review's finding 5: a tab folding to its icon takes its Unpin and Close glyphs away; the keyboard on one of
  // them goes to the tab's own button, and a glyph of a tab that does not fold keeps it.
  it('a tab folding to its icon while its Close glyph holds the keyboard hands it to the tab', () => {
    register(probeTool('t', { title: 'Tee' }).tool);
    const ids = ['t:aaaa0001', 't:aaaa0002', 't:aaaa0003', 't:aaaa0004', 't:aaaa0005', 't:aaaa0006'];
    useLayout.setState({
      panelPinned: [ref(ids[0], true)],
      panelBySession: new Map([[A, { tabs: ids.slice(1).map((id) => ref(id)), activeTabId: ids[1] }]]),
      panelSurfaces: { version: 2, stacks: { [A]: [ids[1]] }, pinnedTools: [], contexts: {} },
    });
    const narrowTo = laidOut(610);
    render(<Strip />);
    const tabOf = (id: string) => document.querySelector<HTMLElement>(`[data-tab-id="${id}"]`)!;
    const shownClose = within(tabOf(ids[1])).getByRole('button', { name: 'Close Tee' });
    act(() => within(tabOf(ids[5])).getByRole('button', { name: 'Close Tee' }).focus());
    narrowTo(600);
    expect(tabOf(ids[5]).dataset.tabShape).toBe('icon');
    expect(document.activeElement).toBe(within(tabOf(ids[5])).getByRole('tab'));
    act(() => shownClose.focus()); // the tab in view never folds: its glyph keeps the keyboard
    narrowTo(150);
    expect(document.activeElement).toBe(shownClose);
  });
});

describe('a tab dragged along the row', () => {
  it('dropped past the last tab, lands last', () => {
    register(probeTool('review').tool, probeTool('files').tool, probeTool('terminal').tool);
    const tabs = [ref('review:aaaa0001'), ref('files:aaaa0002'), ref('terminal:aaaa0003')];
    useLayout.setState({
      panelBySession: new Map([[A, { tabs, activeTabId: tabs[0].id }]]),
      panelSurfaces: { version: 2, stacks: { [A]: [tabs[0].id] }, pinnedTools: [], contexts: {} },
    });
    // tabs of 100 px from x = 0
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const left = this.dataset.tabId === undefined ? 0 : [...this.parentElement!.children].indexOf(this) * 100;
      return { left, right: left + 100, width: 100, top: 0, bottom: 28, height: 28, x: left, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    render(<Strip />);
    const names = () => screen.getAllByRole('tab').map((tab) => tab.textContent);
    expect(names()).toEqual(['review', 'files', 'terminal']);
    const carried = new Map<string, string>();
    const dataTransfer = { effectAllowed: 'all', dropEffect: 'none', setData: (type: string, value: string) => void carried.set(type, value), getData: (type: string) => carried.get(type) ?? '', setDragImage: () => {} };
    fireEvent.dragStart(screen.getByRole('tab', { name: 'review' }), { dataTransfer });
    // happy-dom's DragEvent carries no pointer position
    const drop = createEvent.drop(screen.getByRole('tablist'), { dataTransfer });
    Object.defineProperty(drop, 'clientX', { value: 290 });
    fireEvent(screen.getByRole('tablist'), drop);
    expect(names()).toEqual(['files', 'terminal', 'review']);
  });
});

// Session tabs (2026-12-22): both rows have the one menu (`main/TabMenu.tsx`), which makes every move a drag makes.
describe('a side tab’s menu', () => {
  afterEach(tabFocusSettled);
  const tabOf = (id: string) => document.querySelector<HTMLElement>(`[data-tab-id="${id}"]`)!;
  const menuOf = async (id: string) => {
    fireEvent.contextMenu(tabOf(id));
    return screen.findByRole('menu');
  };
  const labels = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map((item) => item.getAttribute('aria-label') ?? item.textContent);
  const itemOf = (menu: HTMLElement, name: string) => within(menu).getByRole('menuitem', { name });
  const closed = () => waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  const mainIds = () => allTabs(useLayout.getState().main).map((tab) => tab.id);

  it('never closes the session’s own chat, which moves back; a guest here has the way to its own space', async () => {
    register(probeTool('terminal', { title: 'Terminal' }).tool);
    act(() => {
      panelHost.addTool('terminal', { appSessionId: A, at: { place: 'main' } });
      useLayout.getState().moveTo(`session:${A}`, { place: 'side' });
      useLayout.getState().openSession(B, { here: { place: 'side' } });
    });
    render(<Strip />);
    const own = await menuOf(`session:${A}`);
    expect(labels(own)).not.toContain(SPACE_COPY.goTo);
    const close = itemOf(own, SPACE_COPY.close);
    expect(close.getAttribute('aria-disabled')).toBe('true');
    expect(accessibleDescription(close)).toBe(SPACE_COPY.chatStays);
    expect(within(tabOf(`session:${A}`)).queryByRole('button', { name: /^Close / })).toBeNull();
    fireEvent.click(itemOf(own, SPACE_COPY.toMain));
    expect(mainIds()).toContain(`session:${A}`);
    await closed();
    fireEvent.click(itemOf(await menuOf(`session:${B}`), SPACE_COPY.goTo));
    expect(useLayout.getState().shown).toBe(B);
  });
});

// UX wave U6b-1 (M2): a file's side tab carries the unsaved mark a main file tab carries, read from the viewer's entry
// under the file's key.
describe('a file’s unsaved mark', () => {
  afterEach(() => useViewer.getState().reset());

  it('shows the dot and data-dirty on a side tab whose file has unsaved edits, and on no other tab', () => {
    register(probeTool('files').tool, probeTool('review', { multiInstance: false }).tool);
    const app = ref('files:aaaa0001');
    const lib = ref('files:aaaa0002');
    const review = ref('review:aaaa0003');
    useLayout.setState({
      panelBySession: new Map([[A, { tabs: [app, lib, review], activeTabId: app.id }]]),
      panelParams: { [app.id]: { file: '/r/app.ts', line: null }, [lib.id]: { file: '/r/lib.ts', line: null, preview: true } },
      panelSurfaces: { version: 2, stacks: { [A]: [app.id] }, pinnedTools: [], contexts: {} },
    });
    const entries = (dirty: boolean) => new Map([
      [`file:${TEST_MACHINE}:/r/app.ts`, { dirty } as ViewerEntry],
      [`file:${TEST_MACHINE}:/r/lib.ts`, { dirty: false } as ViewerEntry],
    ]);
    useViewer.setState({ entries: entries(true) });
    render(<Strip />);
    const tabOf = (id: string) => document.querySelector(`[data-tab-id="${id}"]`) as HTMLElement;
    expect(tabOf(app.id).getAttribute('data-dirty')).toBe('true');
    expect(within(tabOf(app.id)).getByRole('img', { name: 'Unsaved changes' }).textContent).toBe('•');
    for (const other of [lib.id, review.id]) {
      expect(tabOf(other).hasAttribute('data-dirty')).toBe(false);
      expect(within(tabOf(other)).queryByRole('img', { name: 'Unsaved changes' })).toBeNull();
    }
    act(() => useViewer.setState({ entries: entries(false) })); // saved
    expect(tabOf(app.id).hasAttribute('data-dirty')).toBe(false);
    expect(within(tabOf(app.id)).queryByRole('img', { name: 'Unsaved changes' })).toBeNull();
  });
});

// UX wave U6b-1 (M4; U8b's §C.3, "What U6b's reveal must cover"): the selected tab of a strip that scrolls is brought into
// view, the nearest way, whether the host selected it, a click did, or an opener added it; the strip itself scrolls, and
// nothing else (`keymap/shell-navigation.test.tsx` holds the F6 stop).
describe('the selected tab kept in view', () => {
  // Tabs of 100 px in a row 150 px wide that scrolls: tab i spans i × 100 − scroll to i × 100 + 100 − scroll.
  function scrolling(room = 150) {
    let scroll = 0;
    const rect = (left: number, width: number) => ({ left, right: left + width, width, top: 0, bottom: 28, height: 28, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('role') === 'tablist') return rect(0, room);
      if (this.dataset.tabId === undefined) return rect(0, 0);
      return rect([...this.parentElement!.children].indexOf(this) * 100 - scroll, 100);
    });
    return {
      install: () => Object.defineProperty(screen.getByRole('tablist'), 'scrollLeft', { configurable: true, get: () => scroll, set: (value: number) => void (scroll = value) }),
      get scroll() {
        return scroll;
      },
      set scroll(value: number) {
        scroll = value;
      },
    };
  }
  const ids = ['t:aaaa0001', 't:aaaa0002', 't:aaaa0003', 't:aaaa0004', 't:aaaa0005', 't:aaaa0006'];
  const seed = () => {
    register(probeTool('t', { title: 'Tee' }).tool);
    useLayout.setState({
      panelBySession: new Map([[A, { tabs: ids.map((id) => ref(id)), activeTabId: ids[0] }]]),
      panelSurfaces: { version: 2, stacks: { [A]: [ids[0]] }, pinnedTools: [], contexts: {} },
    });
  };

  it('a tab the host selects is scrolled into view, rightwards and leftwards, the nearest way', () => {
    seed();
    const strip = scrolling();
    render(<Strip />);
    strip.install();
    expect(strip.scroll).toBe(0);
    act(() => panelHost.selectTab(ids[5]));
    expect(strip.scroll).toBe(450); // its right edge at the strip's
    act(() => panelHost.selectTab(ids[1]));
    expect(strip.scroll).toBe(100); // its left edge at the strip's
    act(() => panelHost.selectTab(ids[2]));
    expect(strip.scroll).toBe(150);
    act(() => panelHost.selectTab(ids[2]));
    expect(strip.scroll).toBe(150); // in view already: nothing moves
  });
});
