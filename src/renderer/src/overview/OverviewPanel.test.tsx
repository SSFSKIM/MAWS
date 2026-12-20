import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionEvent } from '@shared/graph/events';
import type { PreloadBridge } from '@shared/ipc/schema';
import { fakeClient } from '../../../../test/support/fake-client';
import { at } from '../../../../test/support/machine';
import { Toolbar } from '../app/Toolbar';
import { registerSessionCreator } from '../keymap/actions-runtime';
import { registerFocusTarget, resetComposerStore } from '../stores/composer';
import { registerReplaceGuard, useLayout } from '../stores/layout';
import { activeTab, currentSet } from '../stores/layout-model';
import { fillStores, pageScenario, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { DestinationPage } from '../destination/DestinationPage';
import { OverviewLayer, placeRect } from './OverviewPanel';
import { accessibleDescription } from '../test-support/accessible-text';

const nine = scenarioFile('nine-sessions');
const NEW = at('app-overview-created' as AppSessionId);
const disposers: (() => void)[] = [];
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const idOf = (title: string) => pageScenario(nine).sessions.find((r) => r.title.text === title)!.appId; // P5 O6 M2: the page's id
const requests: Record<string, SessionEvent> = Object.assign({}, ...nine.attention.map((a) => a.requests));

// happy-dom lays nothing out: the area the panel moves in reads 1000 × 700.
const AREA = { width: 1000, height: 700 };
const sized = (name: 'clientWidth' | 'clientHeight', value: number) =>
  Object.defineProperty(HTMLElement.prototype, name, {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-overview-area') ? value : 0;
    },
  });

function World() {
  return (
    <>
      <button type="button">Somewhere else</button>
      <Toolbar />
      <div style={{ position: 'relative' }}>
        <OverviewLayer />
      </div>
    </>
  );
}

// The mounted composer's boundary: register a real focus target and focus its editor on the next frame, as Tiptap does.
// A selected tab is present too, so a late panel handoff to focusPaneElement would take the keyboard away again.
function NewComposer({ focusFrame }: { focusFrame: () => void }) {
  const main = useLayout((s) => s.main);
  const shown = activeTab(main);
  const mounted = shown?.kind === 'session' && shown.appSessionId === NEW;
  const editor = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!mounted) return;
    return registerFocusTarget(NEW, {
      focusEditor: () => editor.current?.focus(),
      focusFrame: () => {
        focusFrame();
        requestAnimationFrame(() => editor.current?.focus());
      },
      insertText: () => {},
    });
  }, [mounted, focusFrame]);
  return mounted ? (
    <div id="pane-0">
      <button type="button" role="tab" aria-selected="true">
        New chat
      </button>
      <input ref={editor} aria-label="Message" />
    </div>
  ) : null;
}

const panel = () => screen.getByRole('dialog', { name: 'Overview' });
const button = () => screen.getByRole('button', { name: /^Overview/ });

beforeEach(() => {
  resetShellStores();
  resetComposerStore();
  fillStores(nine);
  sized('clientWidth', AREA.width);
  sized('clientHeight', AREA.height);
  window.maws = fakeClient({ 'attention.request': ({ requestId }: { requestId: string }) => ({ event: requests[requestId] ?? null }) }).client as unknown as PreloadBridge;
});
afterEach(() => {
  cleanup();
  disposers.splice(0).forEach((off) => off());
  vi.restoreAllMocks();
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('the floating Overview', () => {
  it('the toolbar’s button toggles it, pressed while open, and carries the waiting count', async () => {
    const user = userEvent.setup();
    render(<World />);
    expect(screen.queryByRole('dialog', { name: 'Overview' })).toBeNull();
    expect(button().getAttribute('aria-label')).toBe('Overview, 3 waiting');
    expect(button().querySelector('[data-tone]')?.textContent).toBe('3');
    expect(accessibleDescription(button()), 'its chord, beside the name (ticket 815: a named glyph)').toBe('⌘0');
    act(() => button().focus());
    expect(screen.getByRole('tooltip').textContent).toBe('Overview, 3 waiting · ⌘0');
    act(() => button().blur());
    await user.click(button());
    expect(useLayout.getState().overviewOpen).toBe(true);
    expect(button().getAttribute('aria-pressed')).toBe('true');
    expect(within(panel()).getByRole('list', { name: 'Overview' })).toBeTruthy(); // the board, unchanged
    expect(within(panel()).getByRole('listitem', { name: 'Needs you' })).toBeTruthy();
    const strip = panel().querySelector<HTMLElement>('[data-overview-header]')!;
    expect(within(strip).getByRole('heading', { level: 2, name: 'Overview' }).classList.contains('sr-only')).toBe(false);
    expect(within(strip).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Close Overview']);
    await user.click(button());
    expect(screen.queryByRole('dialog', { name: 'Overview' })).toBeNull();
  });

  it('takes focus itself when it opens (a focused card would take Esc as a decline), ArrowDown enters the board, and Esc gives focus back', async () => {
    const user = userEvent.setup();
    render(<World />);
    const elsewhere = screen.getByRole('button', { name: 'Somewhere else' });
    elsewhere.focus();
    act(() => useLayout.getState().setOverviewOpen(true));
    expect(document.activeElement).toBe(panel());
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(within(panel()).getByRole('button', { name: 'Fix sidebar drag' }));
    await user.keyboard('{Escape}');
    expect(useLayout.getState().overviewOpen).toBe(false);
    expect(document.activeElement).toBe(elsewhere);
  });

  it.each(['panel', 'editor'] as const)('leaves composing Escape and focus with the %s instead of dismissing Overview', async (where) => {
    const user = userEvent.setup();
    render(<><World /><input aria-label="Korean editor" defaultValue="한" /></>);
    const opener = screen.getByRole('button', { name: 'Somewhere else' });
    opener.focus();
    act(() => useLayout.getState().setOverviewOpen(true));
    const target = where === 'panel' ? panel() : screen.getByRole('textbox', { name: 'Korean editor' });
    target.focus();
    const composing = new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true });
    act(() => target.dispatchEvent(composing));
    expect(useLayout.getState().overviewOpen).toBe(true);
    expect(composing.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(target);
    await user.keyboard('{Escape}');
    expect(useLayout.getState().overviewOpen).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('leaves Esc to a card that handles it (a request’s decline)', async () => {
    const user = userEvent.setup();
    render(<World />);
    act(() => useLayout.getState().setOverviewOpen(true));
    const first = within(panel()).getAllByRole('article')[0];
    first.addEventListener('keydown', (event) => event.preventDefault()); // as the request card's Esc binding does
    first.focus();
    await user.keyboard('{Escape}');
    expect(useLayout.getState().overviewOpen).toBe(true);
  });

  it('closes from its close control', async () => {
    const user = userEvent.setup();
    render(<World />);
    act(() => useLayout.getState().setOverviewOpen(true));
    await user.click(within(panel()).getByRole('button', { name: 'Close Overview' }));
    expect(screen.queryByRole('dialog', { name: 'Overview' })).toBeNull();
  });

  // I2: a card shows its session in place of the focused pane's, which ⌘⇧T brings back.
  it('a card shows its session in place of the active session tab and closes the panel', async () => {
    const user = userEvent.setup();
    useLayout.getState().openSession(idOf('Settings idle probe'));
    render(<World />);
    act(() => useLayout.getState().setOverviewOpen(true));
    await user.click(within(panel()).getByRole('button', { name: 'Charter + research' }));
    expect(useLayout.getState().overviewOpen).toBe(true);
    await user.click(within(panel()).getByRole('button', { name: /Open session/ }));
    expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'session', appSessionId: idOf('Charter + research') });
    expect(currentSet(useLayout.getState().main).panes[0].tabs.map((t) => t.id)).toEqual([`session:${idOf('Charter + research')}`]);
    expect(useLayout.getState().main.closedTabs.map((t) => t.id)).toEqual([`session:${idOf('Settings idle probe')}`]);
    expect(useLayout.getState().overviewOpen).toBe(false);
  });

  // Ticket 497 (UX wave U13a, A4): a delayed New chat opens selected only when nothing else came to the front meanwhile.
  it('a delayed New chat closes the panel without restoring its opener, leaving the new composer with the keyboard', async () => {
    const user = userEvent.setup();
    fillStores(scenarioFile('empty'));
    let resolve!: (id: AppSessionId | null) => void;
    disposers.push(registerSessionCreator(() => new Promise((done) => {
      resolve = done;
    })));
    const focusFrame = vi.fn();
    render(
      <>
        <World />
        <NewComposer focusFrame={focusFrame} />
      </>,
    );
    const opener = screen.getByRole('button', { name: 'Somewhere else' });
    opener.focus();
    act(() => useLayout.getState().setOverviewOpen(true));
    const restoreOpener = vi.spyOn(opener, 'focus');
    await user.click(within(panel()).getByRole('button', { name: 'New chat' }));
    await act(nextTask); // IPC outlives the panel's task-scoped capture flag
    expect(useLayout.getState().overviewOpen).toBe(true);
    expect(focusFrame).not.toHaveBeenCalled();
    await act(async () => resolve(NEW));
    expect(useLayout.getState().overviewOpen).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Overview' })).toBeNull();
    expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'session', appSessionId: NEW });
    await act(nextFrame);
    expect(restoreOpener).not.toHaveBeenCalled();
    expect(focusFrame).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message' }));
  });

  it('a delayed New chat that arrives after another tab came to the front is added unselected, and its composer takes no keyboard', async () => {
    const user = userEvent.setup();
    fillStores(scenarioFile('empty'));
    let resolve!: (id: AppSessionId | null) => void;
    disposers.push(registerSessionCreator(() => new Promise((done) => {
      resolve = done;
    })));
    const focusFrame = vi.fn();
    render(
      <>
        <World />
        <NewComposer focusFrame={focusFrame} />
      </>,
    );
    act(() => useLayout.getState().setOverviewOpen(true));
    await user.click(within(panel()).getByRole('button', { name: 'New chat' }));
    await act(nextTask);
    // Even while the creator is pending, a layout change from elsewhere must not close the panel.
    act(() => useLayout.getState().openSession(idOf('Charter + research')));
    expect(useLayout.getState().overviewOpen).toBe(true);
    await act(async () => resolve(NEW));
    await act(nextFrame);
    expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'session', appSessionId: idOf('Charter + research') });
    expect(currentSet(useLayout.getState().main).panes[0].tabs.map((t) => t.id)).toEqual([`session:${idOf('Charter + research')}`, `session:${NEW}`]);
    expect(focusFrame).not.toHaveBeenCalled();
  });

  it('a New chat completed after its panel was dismissed does not close a reopened Overview or restore its opener', async () => {
    const user = userEvent.setup();
    fillStores(scenarioFile('empty'));
    let resolve!: (id: AppSessionId | null) => void;
    disposers.push(registerSessionCreator(() => new Promise((done) => {
      resolve = done;
    })));
    render(<World />);
    const opener = screen.getByRole('button', { name: 'Somewhere else' });
    opener.focus();
    act(() => useLayout.getState().setOverviewOpen(true));
    await user.click(within(panel()).getByRole('button', { name: 'New chat' }));
    await act(nextTask);
    act(() => useLayout.getState().setOverviewOpen(false));
    expect(document.activeElement).toBe(opener); // this deliberate close still restores focus normally
    act(() => useLayout.getState().setOverviewOpen(true));
    const reopened = panel();
    const restoreOpener = vi.spyOn(opener, 'focus');
    await act(async () => resolve(NEW));
    await act(nextFrame);
    expect(restoreOpener).not.toHaveBeenCalled();
    expect(useLayout.getState().overviewOpen).toBe(true);
    expect(panel()).toBe(reopened);
    expect(document.activeElement).toBe(reopened);
  });

  it('a delayed New chat that answers null leaves the panel open and focus where it was', async () => {
    const user = userEvent.setup();
    fillStores(scenarioFile('empty'));
    let resolve!: (id: AppSessionId | null) => void;
    disposers.push(registerSessionCreator(() => new Promise((done) => {
      resolve = done;
    })));
    render(<World />);
    act(() => useLayout.getState().setOverviewOpen(true));
    const create = within(panel()).getByRole('button', { name: 'New chat' });
    await user.click(create);
    await act(nextTask);
    expect(document.activeElement).toBe(create);
    await act(async () => resolve(null));
    await act(nextFrame);
    expect(useLayout.getState().overviewOpen).toBe(true);
    expect(panel()).toBeTruthy();
    expect(document.activeElement).toBe(create);
    expect(activeTab(useLayout.getState().main)).toBeNull();
  });

  // The review's F4: with an unstarted draft shown, the card's session opens beside it at once (its guard asks after), so
  // the click's own layout change closes the panel.
  it('a card clicked over an unstarted draft opens its session and closes the panel; the draft goes once its guard agrees', async () => {
    const user = userEvent.setup();
    const DRAFT = at('app-new-1' as AppSessionId);
    let release!: (discard: boolean) => void;
    const off = registerReplaceGuard({ unstarted: (id) => id === DRAFT, discard: () => new Promise<boolean>((resolve) => (release = resolve)) });
    try {
      useLayout.getState().openSession(DRAFT, { how: 'tab' });
      render(<World />);
      act(() => useLayout.getState().setOverviewOpen(true));
      await user.click(within(panel()).getByRole('button', { name: 'Charter + research' }));
      expect(useLayout.getState().overviewOpen).toBe(true);
      await user.click(within(panel()).getByRole('button', { name: /Open session/ }));
      expect(useLayout.getState().overviewOpen).toBe(false);
      expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'session', appSessionId: idOf('Charter + research') });
      await act(async () => release(true));
      expect(currentSet(useLayout.getState().main).panes[0].tabs.map((t) => t.id)).toEqual([`session:${idOf('Charter + research')}`]);
    } finally {
      off();
    }
  });

  // Opening changes the layout even when the active tab stays the same (the tab is activated again, or moves pane).
  it('a card of the session already active closes it, by click or Enter', async () => {
    const user = userEvent.setup();
    useLayout.getState().openSession(idOf('Charter + research'));
    render(<World />);
    act(() => useLayout.getState().setOverviewOpen(true));
    await user.click(within(panel()).getByRole('button', { name: 'Charter + research' }));
    expect(useLayout.getState().overviewOpen).toBe(true);
    await user.click(within(panel()).getByRole('button', { name: /Open session/ }));
    expect(useLayout.getState().overviewOpen).toBe(false);
    act(() => useLayout.getState().setOverviewOpen(true));
    within(panel()).getByRole('button', { name: 'Charter + research' }).focus();
    await user.keyboard('{Enter}');
    expect(useLayout.getState().overviewOpen).toBe(false);
    expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'session', appSessionId: idOf('Charter + research') });
  });

  it('a ⌘-click on the active session’s card moves it into the split and closes it', () => {
    useLayout.getState().openSession(idOf('Settings idle probe'));
    useLayout.getState().openSession(idOf('Charter + research'), { how: 'tab' });
    render(<World />);
    act(() => useLayout.getState().setOverviewOpen(true));
    fireEvent.click(within(panel()).getByRole('button', { name: 'Charter + research' }), { metaKey: true });
    expect(currentSet(useLayout.getState().main).panes.map((p) => p.tabs.map((t) => t.id))).toEqual([[`session:${idOf('Settings idle probe')}`], [`session:${idOf('Charter + research')}`]]);
    expect(useLayout.getState().overviewOpen).toBe(false);
  });

  // Where focus is does not matter: a change made elsewhere (a sidebar click, ⌘⇧J, a notification, a background
  // removal) leaves the panel open even while a card holds focus.
  it('a tab opened from outside while it is open leaves it open', () => {
    render(<World />);
    act(() => useLayout.getState().setOverviewOpen(true));
    screen.getByRole('button', { name: 'Somewhere else' }).focus();
    act(() => useLayout.getState().openSession(idOf('Charter + research')));
    expect(useLayout.getState().overviewOpen).toBe(true);
    within(panel()).getAllByRole('article')[0].focus();
    act(() => useLayout.getState().openSession(idOf('Fix sidebar drag')));
    act(() => useLayout.getState().dropSession(idOf('Fix sidebar drag')));
    expect(useLayout.getState().overviewOpen).toBe(true);
  });

  it('opens centred near the top, drags by its header and resizes from its corner, inside the area, and remembers its rect', () => {
    render(<World />);
    act(() => useLayout.getState().setOverviewOpen(true));
    const box = () => ({ left: panel().style.left, top: panel().style.top, width: panel().style.width, height: panel().style.height });
    expect(box()).toEqual({ left: '60px', top: '52px', width: '880px', height: '632px' }); // under the tab strip, 16px off the bottom
    const header = panel().querySelector<HTMLElement>('[data-overview-header]')!;
    fireEvent.pointerDown(header, { button: 0, clientX: 300, clientY: 60, pointerId: 1 });
    fireEvent.pointerMove(header, { clientX: 200, clientY: 30, pointerId: 1 });
    expect(box()).toEqual({ left: '0px', top: '22px', width: '880px', height: '632px' }); // x stops at the edge
    fireEvent.pointerUp(header, { pointerId: 1 });
    expect(useLayout.getState().regions.overview).toEqual({ x: 0, y: 22, width: 880, height: 632 });
    const corner = panel().querySelector<HTMLElement>('[data-overview-resize]')!;
    fireEvent.pointerDown(corner, { button: 0, clientX: 880, clientY: 650, pointerId: 2 });
    fireEvent.pointerMove(corner, { clientX: 300, clientY: 100, pointerId: 2 });
    fireEvent.pointerUp(corner, { pointerId: 2 });
    expect(useLayout.getState().regions.overview).toEqual({ x: 0, y: 22, width: 360, height: 240 }); // the minimum
  });
});

describe('placeRect', () => {
  it('keeps a stored rect inside the area and no smaller than the minimum, unless the area is', () => {
    expect(placeRect(null, { width: 1200, height: 900 })).toEqual({ x: 160, y: 52, width: 880, height: 640 });
    expect(placeRect(null, { width: 600, height: 400 })).toEqual({ x: 16, y: 52, width: 568, height: 332 });
    expect(placeRect({ x: 900, y: 600, width: 500, height: 400 }, { width: 1000, height: 700 })).toEqual({ x: 500, y: 300, width: 500, height: 400 });
    expect(placeRect({ x: -40, y: -10, width: 100, height: 50 }, { width: 1000, height: 700 })).toEqual({ x: 0, y: 0, width: 360, height: 240 });
    expect(placeRect({ x: 0, y: 0, width: 800, height: 800 }, { width: 300, height: 200 })).toEqual({ x: 0, y: 0, width: 300, height: 200 });
  });
});


// UX wave U7b (Interfaces §H, row 7): the Overview is drawn over a page and takes Esc first; one Esc closes it, and the
// page under it stays.
it('with a page open under it, one Esc closes the Overview and the page stays', async () => {
  const user = userEvent.setup();
  render(<><World /><DestinationPage /></>);
  act(() => useLayout.getState().openDestination({ kind: 'library' }));
  act(() => useLayout.getState().setOverviewOpen(true));
  expect(document.activeElement).toBe(panel());
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog', { name: 'Overview' })).toBeNull();
  expect(useLayout.getState().destination).toEqual({ kind: 'library' });
  expect(document.getElementById('region-page')).not.toBeNull();
});

// The Task Board's B3 (N9, the branch's Mac run): a page opened by an action inside the panel (a task line's Open)
// closes it, so the page is not drawn under it, and the page takes the keyboard; one opened from outside leaves it open.
it('a page opened from inside the panel closes it and the page takes the keyboard; one opened from outside leaves it open', async () => {
  render(<><World /><DestinationPage /></>);
  act(() => useLayout.getState().setOverviewOpen(true));
  act(() => useLayout.getState().openDestination({ kind: 'library' }));
  expect(useLayout.getState().overviewOpen).toBe(true);
  act(() => useLayout.getState().closeDestination());
  fireEvent.click(panel());
  act(() => useLayout.getState().openDestination({ kind: 'library' }));
  expect(screen.queryByRole('dialog', { name: 'Overview' })).toBeNull();
  expect(useLayout.getState().destination).toEqual({ kind: 'library' });
  expect(document.activeElement).toBe(document.getElementById('region-page'));
});

it('Escape dismisses the Overview even after focus moves outside it', async () => {
  const user = userEvent.setup();
  render(<World />);
  await user.click(screen.getByRole('button', { name: /^Overview/ }));
  expect(screen.getByRole('dialog', { name: 'Overview' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Somewhere else' }));
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog', { name: 'Overview' })).toBeNull();
});
