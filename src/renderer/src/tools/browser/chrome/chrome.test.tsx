// E4a (Task 3.3): the chrome (Design §4): the control slot's three states, the zoom chip's presence rule, the address
// field's display and its suggestions under the keyboard (the typed address first, history after it, the newest query's
// answer only, a refused scheme's line, the cover held while the list shows), the find bar's messages and its session
// with main, the notice lines and their dismissal, the tab strip per surface, the overflow menu, main's chrome commands
// for the owning chrome only, and the extras slot.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { BrowserTab } from '@shared/browser/tab';
import type { AppSessionId } from '@shared/graph/ids';
import { LAYOUT_DEFAULTS } from '@shared/ipc/schema/layout';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { record } from '../../../../../../test/support/builders';
import { at } from '../../../../../../test/support/machine';
import { useFloatingCard } from '../../../shell/floating';
import { useLayout } from '../../../stores/layout';
import { useSessions } from '../../../stores/sessions';
import { useZoom } from '../../../stores/zoom'; // UX wave U6b-5b
import { browserTab, T1, T2 } from '../../../test-support/browser';
import { deferred, installFakeMain, ok, type Handler } from '../../../test-support/code';
import { mainShowing } from '../../../test-support/panel';
import { BROWSER_COPY } from '../copy';
import { coverPane, resetCovering } from '../covering';
import { registerChromeExtra, type ChromeExtraProps } from '../extras';
import { panelHost } from '../../../panel/host';
import { PanelRegion } from '../../../panel/PanelRegion'; // P3-F (F-shell)
import { registerSlot, resetSlots } from '../../../app/slots'; // P3-F (F-shell)
import { browser, connectBrowser, onShowRequest, raiseNotice, resetBrowser } from '../store';
import { Chrome, type ChromeProps } from './Chrome';
import { accessibleDescription, accessibleText } from '../../../test-support/accessible-text';
import { keyboardFocus } from '../../../test-support/keyboard-focus';
import { showing } from '../../../test-support/spaces';

// P5 O6 M2: the page's ids are addresses; main (installFakeMain) is asked and answers with the bare MAIN_A.
const MAIN_A = 'app-a' as AppSessionId;
const A = at(MAIN_A);
const B = at('app-b' as AppSessionId);
const SEARCH = SETTINGS_DEFAULTS_V21.browser.searchUrl;

let main: ReturnType<typeof installFakeMain>;
let disconnect: () => void;
let suggest: Handler = () => ok({ suggestions: [] });
let copyScreenshot: Handler = () => ok({ copied: true }); // U12a
let setViewport: Handler = () => ok(); // U12a
const calls = (name: Parameters<typeof main.callsOf>[0]) => main.callsOf(name);
const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

beforeEach(() => {
  resetBrowser();
  resetCovering();
  useLayout.setState({ regions: LAYOUT_DEFAULTS.regions, ...showing(LAYOUT_DEFAULTS.main), overviewOpen: false });
  suggest = () => ok({ suggestions: [] });
  copyScreenshot = () => ok({ copied: true });
  setViewport = () => ok();
  main = installFakeMain((name, input) => {
    switch (name) {
      case 'browser.view.copyScreenshot': // U12a
        return copyScreenshot(name, input);
      case 'browser.tabs.setViewport': // U12a
        return setViewport(name, input);
      case 'browser.tabs.list':
        return ok({ tabs: [], selected: {} });
      case 'browser.history.suggest':
        return suggest(name, input);
      case 'browser.tabs.navigate':
        return ok({ accepted: true });
      case 'browser.tabs.zoom':
        return ok({ zoom: 1 });
      case 'browser.tabs.open':
        return ok({ tab: browserTab(T2, MAIN_A, { url: '' }), reused: false });
      case 'browser.profiles.list': // cua #90: with the account's names and the avatar
        return ok({ profiles: [{ profileDir: 'Profile1', name: 'Work', gaiaName: null, userName: null, avatar: { kind: 'initials', letter: 'W' } }] });
      case 'browser.tabs.revealDownload':
        return ok({ revealed: true });
      default:
        return ok();
    }
  });
  disconnect = connectBrowser(); // relays main's chrome commands, through the app's client over the fake main
});
afterEach(() => {
  disconnect();
  cleanup();
  resetCovering();
  vi.restoreAllMocks();
});

const tab = (over: Partial<BrowserTab> = {}) => browserTab(T1, A, over);
const ROOM = { width: 1000, height: 900 }; // U12a: the room of the pane that holds the view
const show = (props: Partial<ChromeProps> & { tab: BrowserTab | null }) =>
  render(<Chrome appSessionId={A} surface="panel" tabs={props.tab ? [props.tab] : []} {...props} />);

describe('the control slot', () => {
  it('keeps a separate human ownership strip visible past 3 s, until control is handed back or resumes', async () => {
    vi.useFakeTimers();
    try {
      const { rerender } = show({ tab: tab({ control: 'human' }) });
      const strip = () => document.querySelector('[data-browser-control="human"]');
      expect(strip()?.parentElement?.matches('[data-browser-chrome]')).toBe(true);
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(screen.getByRole('button', { name: BROWSER_COPY.control.handBack })).toBeTruthy();
      rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ control: 'agent' })} tabs={[]} />);
      expect(strip()).toBeNull();
      rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ control: 'human' })} tabs={[]} />);
      rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ control: 'idle' })} tabs={[]} />);
      expect(strip()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('at 379 px keeps the ownership icon and usable Hand back, without the long label', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ width: 379, height: 36 }));
    show({ tab: tab({ control: 'human' }) });
    expect(screen.queryByText(BROWSER_COPY.control.humanHasPage)).toBeNull();
    expect(document.querySelector('[data-browser-control="human"] svg')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: BROWSER_COPY.control.handBack }));
    await wait(0);
    expect(calls('browser.control.handBack')).toEqual([{ tabId: T1 }]);
  });

  it('is empty while idle, says the agent is browsing, and offers Hand back while the human has the page', async () => {
    const { rerender } = show({ tab: tab() });
    expect(document.querySelector('[data-browser-control]')).toBeNull();
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ control: 'agent' })} tabs={[]} />);
    expect(screen.getByText(BROWSER_COPY.control.agentBrowsing)).toBeTruthy();
    expect(screen.queryByRole('button', { name: BROWSER_COPY.control.handBack })).toBeNull();
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ control: 'human' })} tabs={[]} />);
    expect(screen.getByText(BROWSER_COPY.control.humanHasPage)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: BROWSER_COPY.control.handBack }));
    await wait(0);
    expect(calls('browser.control.handBack')).toEqual([{ tabId: T1 }]);
  });
});

describe('the partition pill', () => {
  // cua #90: the click opens the profile popover over the chrome; the main area keeps its tabs (no Settings tab)
  it('names the default profile, or the imported one as listed with its initial, and opens the profile popover, the main area unchanged', async () => {
    const openTab = vi.spyOn(useLayout.getState(), 'openTab');
    const pill = () => document.querySelector<HTMLButtonElement>('[data-browser-partition]')!;
    const { rerender } = show({ tab: tab() });
    expect([pill().textContent, accessibleDescription(pill())]).toEqual(['Default', 'Browsing as Default']);
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={queries}>
        <Chrome appSessionId={A} surface="panel" tab={tab({ partition: 'persist:maws-chrome-Profile1' })} tabs={[]} />
      </QueryClientProvider>,
    );
    expect(pill().textContent).toBe('Profile1'); // its directory until the list answers
    await vi.waitFor(() => expect([pill().textContent, accessibleDescription(pill())]).toEqual(['WWork', 'Browsing as Work'])); // the initial, then the name
    const before = useLayout.getState().main;
    fireEvent.click(pill());
    const popover = await screen.findByRole('dialog', { name: 'Profile: Work' });
    expect(popover.dataset.profilePopover).toBe('profile');
    expect(openTab).not.toHaveBeenCalled();
    expect(useLayout.getState().main).toBe(before);
    fireEvent.keyDown(popover, { key: 'Escape' });
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

// the word cut (T452): no zoom row under the navigation row; while the page is not at 100% a chip with the level sits in
// the navigation row beside the size chip, and opens − Reset +, which keep it open while they step
describe('the zoom chip', () => {
  const chip = () => document.querySelector<HTMLElement>('[data-browser-zoom]');
  const steps = () => screen.findAllByRole('menuitem');

  it('is absent at 100%; otherwise the level in the navigation row, before the size chip, opening − Reset +', async () => {
    const user = userEvent.setup();
    const { rerender } = show({ tab: tab(), owns: true, room: ROOM });
    expect(chip()).toBeNull();
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ zoom: 1.25, viewport: { width: 375, height: 812 } })} tabs={[]} owns room={ROOM} />);
    expect(chip()!.textContent).toBe('125%');
    expect(chip()!.closest('[data-browser-nav]')).not.toBeNull();
    expect(chip()!.compareDocumentPosition(document.querySelector('[data-browser-viewport-chip]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Page zoom: 125%' })).toBe(chip());
    expect(screen.queryByRole('group', { name: BROWSER_COPY.zoom.label })).toBeNull(); // the row is gone
    await user.click(chip()!);
    const items = await steps();
    expect(items.map((item) => [item.textContent, item.getAttribute('aria-label')])).toEqual([
      ['−', 'Zoom out'],
      ['Reset', 'Reset zoom'],
      ['+', 'Zoom in'],
    ]);
    for (const item of items) await user.click(item);
    await wait(0);
    expect(screen.getAllByRole('menuitem')).toHaveLength(3); // stepping keeps the steps open
    expect(calls('browser.tabs.zoom')).toEqual([
      { tabId: T1, action: 'out' },
      { tabId: T1, action: 'reset' },
      { tabId: T1, action: 'in' },
    ]);
  });

  // fix round 1: a step that reaches 100% leaves the open steps and their trigger in place; once they close the chip goes
  // and focus lands on Browser options
  it('keeps its steps open through a keyboard Reset to 100%, then gives focus to Browser options as it goes', async () => {
    const user = userEvent.setup();
    const { rerender } = show({ tab: tab({ zoom: 1.25 }), owns: true });
    chip()!.focus();
    await user.keyboard('{Enter}');
    const reset = (await steps())[1]!;
    act(() => reset.focus());
    await user.keyboard('{Enter}');
    await wait(0);
    expect(calls('browser.tabs.zoom')).toEqual([{ tabId: T1, action: 'reset' }]);
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ zoom: 1 })} tabs={[]} owns />); // main's snapshot at 100%
    expect(chip()!.textContent).toBe('100%');
    expect(screen.getAllByRole('menuitem')).toHaveLength(3);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(chip()).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: BROWSER_COPY.options }));
  });

  // fix round 2: a close by a press outside keeps the focus the press set
  it('closed at 100% by a click in the address field, leaves the focus in the field', async () => {
    const user = userEvent.setup();
    const { rerender } = show({ tab: tab({ zoom: 1.25 }), owns: true });
    await user.click(chip()!);
    await user.click((await steps())[1]!);
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ zoom: 1 })} tabs={[]} owns />);
    expect(screen.getAllByRole('menuitem')).toHaveLength(3);
    const field = screen.getByRole<HTMLInputElement>('combobox', { name: BROWSER_COPY.address });
    await user.click(field);
    await waitFor(() => expect(chip()).toBeNull());
    expect(screen.queryAllByRole('menuitem')).toHaveLength(0);
    expect(document.activeElement).toBe(field);
  });

  it('a focused chip whose page reaches 100% another way gives focus to Browser options', () => {
    const { rerender } = show({ tab: tab({ zoom: 1.1 }), owns: true });
    act(() => chip()!.focus());
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ zoom: 1 })} tabs={[]} owns />); // a pinch, say
    expect(chip()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: BROWSER_COPY.options }));
  });

  it('its tooltip reads Page zoom, on pointing or focus', async () => {
    const user = userEvent.setup();
    show({ tab: tab({ zoom: 1.25 }), owns: true });
    expect(chip()!.hasAttribute('title')).toBe(false);
    keyboardFocus(chip()!);
    expect((await screen.findByRole('tooltip')).textContent).toBe(BROWSER_COPY.zoom.label);
    await user.keyboard('{Escape}');
  });

  it('in a chrome whose pane does not hold the view, the level shows but the steps are disabled (as the menu’s zoom row)', async () => {
    const user = userEvent.setup();
    show({ tab: tab({ zoom: 1.25 }), owns: false });
    expect(chip()!.textContent).toBe('125%');
    await user.click(chip()!);
    const items = await steps();
    expect(items.map((item) => item.getAttribute('aria-disabled'))).toEqual(['true', 'true', 'true']);
    for (const item of items) fireEvent.click(item);
    await wait(0);
    expect(calls('browser.tabs.zoom')).toEqual([]);
  });
});

describe('the address field', () => {
  const field = () => screen.getByRole<HTMLInputElement>('combobox', { name: BROWSER_COPY.address });
  const display = () => document.querySelector('[data-address-display]');

  it('unfocused: the host apart from the rest behind a lock; http is struck; an empty tab shows the placeholder', () => {
    const { rerender } = show({ tab: tab({ url: 'https://user:pw@example.com/a/b?c=1' }) });
    expect(display()!.querySelector('[data-lock]')!.getAttribute('data-lock')).toBe('secure');
    expect(display()!.querySelector('.text-fg')!.textContent).toBe('example.com');
    expect(display()!.querySelector('.text-fg-muted:not(svg)')!.textContent).toBe('/a/b?c=1');
    expect(display()!.textContent).not.toContain('user');
    expect(field().value).toBe('');
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ url: 'http://example.com/' })} tabs={[]} />);
    expect(display()!.querySelector('[data-lock]')!.getAttribute('data-lock')).toBe('insecure');
    expect(field().getAttribute('aria-description')).toBe(BROWSER_COPY.notSecure);
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ url: '' })} tabs={[]} />);
    expect(display()).toBeNull();
    expect(field().placeholder).toBe(BROWSER_COPY.addressPlaceholder);
  });

  it('focused, it holds the whole URL selected; Esc puts it back and leaves', async () => {
    const user = userEvent.setup();
    show({ tab: tab({ url: 'https://example.com/a' }) });
    await user.click(field());
    expect(field().value).toBe('https://example.com/a');
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 'https://example.com/a'.length]);
    await user.keyboard('zzz');
    expect(field().value).toBe('zzz');
    await user.keyboard('{Escape}');
    expect(document.activeElement).not.toBe(field());
    expect(field().value).toBe('');
    expect(display()!.textContent).toContain('example.com');
  });

  it('typing lists the typed address, then the partition’s history; the arrows move; Enter runs the row as typed', async () => {
    const user = userEvent.setup();
    suggest = () => ok({ suggestions: [{ url: 'https://wikipedia.org/wiki/A', title: 'A', kind: 'history' }] });
    show({ tab: tab() });
    await user.click(field());
    await user.keyboard('wikipedia.org');
    await waitFor(() => {
      expect(calls('browser.history.suggest').at(-1)).toEqual({ partition: 'persist:maws-browser', query: 'wikipedia.org' });
      // the word cut (T433): the typed rows show the address or the query beside their glyph; "Go to" and "Search for"
      // stay their names
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['https://wikipedia.org/', 'wikipedia.org', 'Ahttps://wikipedia.org/wiki/A']);
      expect(screen.getAllByRole('option').map((option) => option.getAttribute('aria-label'))).toEqual([
        'Go to https://wikipedia.org/', 'Search for “wikipedia.org”', null,
      ]);
    });
    const selected = () => field().getAttribute('aria-activedescendant');
    expect(selected()).toBe(screen.getAllByRole('option')[0]!.id);
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(selected()).toBe(screen.getAllByRole('option')[2]!.id);
    await user.keyboard('{ArrowUp}');
    expect(selected()).toBe(screen.getAllByRole('option')[1]!.id);
    await user.keyboard('{Enter}');
    expect(calls('browser.tabs.navigate')).toEqual([{ tabId: T1, to: { url: `${SEARCH.replace('%s', 'wikipedia.org')}`, typed: true } }]);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  // cua #90: an imported profile's bookmarks, first after the typed address, each with the bookmark star
  it('lists the partition’s bookmarks above its history, each with the bookmark glyph, and runs one like any row', async () => {
    const user = userEvent.setup();
    suggest = () =>
      ok({ suggestions: [{ url: 'https://b.test/F1', title: 'F1', kind: 'bookmark' }, { url: 'https://h.test/f1', title: 'f1 history', kind: 'history' }] });
    show({ tab: tab() });
    await user.click(field());
    await user.keyboard('f1');
    await wait(80);
    const options = screen.getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(['f1', 'F1https://b.test/F1', 'f1 historyhttps://h.test/f1']);
    expect(screen.getByRole('option', { name: BROWSER_COPY.searchFor('f1') })).toBe(options[0]);
    expect(options.map((option) => option.querySelector('[data-suggestion-bookmark]') !== null)).toEqual([false, true, false]);
    expect(within(options[1]!).getByRole('img', { name: BROWSER_COPY.bookmarks.suggestion })).toBeTruthy();
    await user.keyboard('{ArrowDown}{Enter}');
    await wait(0);
    expect(calls('browser.tabs.navigate')).toEqual([{ tabId: T1, to: { url: 'https://b.test/F1', typed: true } }]);
  });

  it('Enter with no arrow goes to the typed address as main’s check parses it, and a click runs a row', async () => {
    const user = userEvent.setup();
    suggest = () => ok({ suggestions: [{ url: 'https://b.test/x', title: null, kind: 'history' }] });
    show({ tab: tab() });
    await user.click(field());
    await user.keyboard('localhost:3000{Enter}');
    await wait(0);
    expect(calls('browser.tabs.navigate').at(-1)).toEqual({ tabId: T1, to: { url: 'http://localhost:3000/', typed: true } });
    await user.click(field());
    await user.keyboard('b.t');
    await wait(80);
    fireEvent.mouseDown(screen.getByRole('option', { name: 'https://b.test/x' }));
    await wait(0);
    expect(calls('browser.tabs.navigate').at(-1)).toEqual({ tabId: T1, to: { url: 'https://b.test/x', typed: true } });
  });

  it('only the newest query’s answer is listed', async () => {
    const user = userEvent.setup();
    const answers: ((value: ReturnType<Handler>) => void)[] = [];
    suggest = () => new Promise((resolve) => answers.push(resolve));
    show({ tab: tab() });
    await user.click(field());
    await user.keyboard('a');
    await wait(80);
    await user.keyboard('b');
    await wait(80);
    expect(answers).toHaveLength(2);
    await act(async () => answers[1]!(ok({ suggestions: [{ url: 'https://new.test/', title: 'new', kind: 'history' }] })));
    await act(async () => answers[0]!(ok({ suggestions: [{ url: 'https://old.test/', title: 'old', kind: 'history' }] })));
    const options = screen.getAllByRole('option').map((option) => option.textContent);
    expect(options.some((text) => text?.includes('new.test'))).toBe(true);
    expect(options.some((text) => text?.includes('old.test'))).toBe(false);
  });

  it('a refused scheme loads nothing, keeps the text, and raises the refused-scheme line for the session', async () => {
    const user = userEvent.setup();
    show({ tab: tab() });
    await user.click(field());
    await user.keyboard('file:///etc/hosts{Enter}');
    await wait(0);
    expect(calls('browser.tabs.navigate')).toEqual([]);
    expect(field().value).toBe('file:///etc/hosts');
    expect(browser.getState().notices).toEqual([{ id: expect.any(Number), appSessionId: A, tabId: T1, kind: 'refusedScheme', name: 'file:' }]);
    expect(screen.getByText(BROWSER_COPY.refusedScheme('file:'))).toBeTruthy();
  });

  it('with no tab, the address opens an empty tab of the session and navigates it as typed', async () => {
    const user = userEvent.setup();
    const openTab = vi.spyOn(useLayout.getState(), 'openTab').mockImplementation(() => {});
    show({ tab: null });
    await user.click(field());
    await user.keyboard('example.com{Enter}');
    await wait(0);
    expect(calls('browser.tabs.open')).toEqual([{ appSessionId: MAIN_A, url: null, select: true }]);
    expect(calls('browser.tabs.navigate')).toEqual([{ tabId: T2, to: { url: 'https://example.com/', typed: true } }]);
    expect(openTab).not.toHaveBeenCalled(); // the panel shows the session's selected tab
  });

  it('a main tab with no tab of its own ("That tab was closed") moves to the opened tab’s main tab', async () => {
    const user = userEvent.setup();
    const openTab = vi.spyOn(useLayout.getState(), 'openTab').mockImplementation(() => {});
    render(<Chrome appSessionId={A} surface="main" tab={null} tabs={[]} />);
    await user.click(field());
    await user.keyboard('example.com{Enter}');
    await wait(0);
    expect(calls('browser.tabs.navigate')).toEqual([{ tabId: T2, to: { url: 'https://example.com/', typed: true } }]);
    expect(openTab).toHaveBeenCalledWith({ kind: 'browser', appSessionId: A, browserTabId: T2 });
  });

  it('the list holds the window’s cover while it shows', async () => {
    const user = userEvent.setup();
    const pane = coverPane(() => null);
    show({ tab: tab() });
    await user.click(field());
    await user.keyboard('x');
    expect(calls('browser.view.cover')).toEqual([{ covered: true }]);
    await user.keyboard('{Escape}');
    await wait(0);
    expect(calls('browser.view.cover')).toEqual([{ covered: true }, { covered: false }]);
    pane.release();
  });

  it('main’s focusAddress focuses the owning chrome’s field alone', () => {
    const { rerender } = show({ tab: tab(), owns: false });
    act(() => main.emit('browser.chrome.command', { tabId: T1, command: 'focusAddress' }));
    expect(document.activeElement).not.toBe(field());
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab()} tabs={[]} owns />);
    act(() => main.emit('browser.chrome.command', { tabId: T2, command: 'focusAddress' }));
    expect(document.activeElement).not.toBe(field());
    act(() => main.emit('browser.chrome.command', { tabId: T1, command: 'focusAddress' }));
    expect(document.activeElement).toBe(field());
  });

  // P3-F (F-shell, scalpel-1#1): in the X30 column layout the card lies on the pane's left under the chrome, so the list
  // dropping below the nav row must paint above the card's layer, or its left part is under the card and cannot be
  // clicked. happy-dom paints nothing and loads no stylesheet: the paint order is read off the classes, as the built
  // Tailwind applies them (an element's z-index is its `z-N`, or a `has-[…]:z-N` whose selector matches what it holds).
  it('the open list paints above the floating card’s layer; the closed chrome stays under it', async () => {
    const user = userEvent.setup();
    onTestFinished(resetSlots);
    const zIndex = (el: Element): number | null => {
      let z: number | null = null;
      for (const name of el.classList) {
        const held = /^has-\[(.+)\]:z-(\d+)$/.exec(name);
        if (held && el.querySelector(held[1]!) !== null) return Number(held[2]);
        const plain = /^z-(\d+)$/.exec(name);
        if (plain) z = Number(plain[1]);
      }
      return z;
    };
    // the element whose stacking context `el` paints in: its nearest ancestor with a z-index, else `top`
    const context = (el: Element, top: Element): Element => {
      for (let at = el.parentElement; at !== null && at !== top; at = at.parentElement) if (zIndex(at) !== null) return at;
      return top;
    };
    registerSlot('panelHost', () => <Chrome appSessionId={A} surface="panel" tab={tab()} tabs={[tab()]} owns />);
    useSessions.setState({ records: new Map([[A, record(A)]]) });
    useLayout.setState({ ...showing(mainShowing(A)), panelPinned: [], panelBySession: new Map(), panelSurfaces: { version: 2, stacks: {}, pinnedTools: [], contexts: {} } });
    // UX2 opens the region only for an actual surface; floating alone does not create a panel column.
    useLayout.getState().setPanelTabs(A, { tabs: [{ id: 'browser:chrome', toolId: 'browser', pinned: false }], activeTabId: 'browser:chrome' });
    useLayout.getState().showSurfaceTab(A, 'browser:chrome'); // UX wave U8b: a write of refs shows nothing
    useLayout.getState().setPanel({ collapsed: false, floating: true });
    render(<PanelRegion />);
    const region = document.querySelector('[data-region="panel"]')!;
    const layer = document.querySelector('[data-floating-layer]')!;
    const chrome = document.querySelector('[data-browser-chrome]')!;
    // the chrome and the card's layer stack in one context, the region's: nothing between either and it has a z-index
    expect([context(chrome, region), context(layer, region)]).toEqual([region, region]);
    expect(zIndex(chrome)!, 'closed, the chrome stays under the layer').toBeLessThan(zIndex(layer)!);
    await user.click(field());
    await user.keyboard('wiki');
    const list = await screen.findByRole('listbox', { name: BROWSER_COPY.addressSuggestions });
    expect(context(list, region), 'the list stacks inside the chrome').toBe(chrome);
    expect(zIndex(chrome)!, 'open, the chrome and its list paint above the layer').toBeGreaterThan(zIndex(layer)!);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(zIndex(chrome)!).toBeLessThan(zIndex(layer)!);
  });
});

describe('the find bar', () => {
  const bar = () => screen.queryByRole('search', { name: BROWSER_COPY.find.label });
  const open = () => act(() => main.emit('browser.chrome.command', { tabId: T1, command: 'openFind' }));

  it('opens on main’s openFind with an empty search, searches each keystroke, steps, and closes with null', async () => {
    const user = userEvent.setup();
    const { rerender } = show({ tab: tab(), owns: true });
    open();
    await wait(0);
    expect(bar()).toBeTruthy();
    expect(document.activeElement).toBe(within(bar()!).getByRole('textbox'));
    await user.keyboard('ne');
    await user.keyboard('{Enter}');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    await wait(0);
    expect(calls('browser.tabs.find')).toEqual([
      { tabId: T1, text: '' },
      { tabId: T1, text: 'n', forward: true, findNext: false, matchCase: false },
      { tabId: T1, text: 'ne', forward: true, findNext: false, matchCase: false },
      { tabId: T1, text: 'ne', forward: true, findNext: true, matchCase: false },
      { tabId: T1, text: 'ne', forward: false, findNext: true, matchCase: false },
    ]);
    // the word cut (T454, T455): the count is the numbers alone; a screen reader hears them with their word
    const count = () => within(bar()!).getByRole('status');
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ find: { active: 2, matches: 7 } })} tabs={[]} owns />);
    expect([count().textContent, accessibleText(count())]).toEqual(['2 / 72 of 7 results', '2 of 7 results']);
    expect(count().querySelector('[aria-hidden]')!.textContent).toBe('2 / 7');
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ find: { active: 0, matches: 0 } })} tabs={[]} owns />);
    expect(count().querySelector('[aria-hidden]')!.textContent).toBe('0');
    expect(accessibleText(count())).toBe('No results');
    await user.keyboard('{Escape}');
    await wait(0);
    expect(bar()).toBeNull();
    expect(calls('browser.tabs.find').at(-1)).toEqual({ tabId: T1, text: null });
  });

  it('closes on main’s closeFind, and says a page with nothing to search cannot be searched', async () => {
    const { rerender } = show({ tab: tab({ suspended: true }), owns: true });
    open();
    expect(within(bar()!).getByRole('status').textContent).toBe(BROWSER_COPY.find.unavailable);
    act(() => main.emit('browser.chrome.command', { tabId: T1, command: 'closeFind' }));
    expect(bar()).toBeNull();
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab()} tabs={[]} owns={false} />);
    open();
    expect(bar()).toBeNull(); // not this chrome's page
  });
});

describe('the notice lines', () => {
  const line = (kind: string) => document.querySelector(`[data-browser-notice="${kind}"]`) as HTMLElement | null;
  const dismissIn = (kind: string) => fireEvent.click(within(line(kind)!).getByRole('button', { name: BROWSER_COPY.dismiss }));

  it('the tab’s denied permissions, download, unresponsive page and blocked pop-ups, each dismissed through main', async () => {
    show({
      tab: tab({
        denied: [
          { host: 'a.test', permission: 'notifications' },
          { host: 'a.test', permission: 'idle-weird' },
        ],
        download: { name: 'f.bin', state: 'done', received: 4096, total: 4096, path: '/tmp/f.bin' },
        unresponsive: true,
        blockedPopups: 10,
      }),
    });
    expect(line('denied')!.textContent).toContain('a.test asked to show notifications · blocked');
    expect(line('denied')!.textContent).toContain('a.test asked to use idle-weird · blocked');
    expect(line('download')!.textContent).toContain(BROWSER_COPY.downloadDone('f.bin'));
    expect(line('popups')!.textContent).toContain('10 pop-ups blocked');
    fireEvent.click(within(line('download')!).getByRole('button', { name: BROWSER_COPY.revealInFinder }));
    fireEvent.click(within(line('unresponsive')!).getByRole('button', { name: BROWSER_COPY.stopPage }));
    for (const kind of ['denied', 'download', 'unresponsive', 'popups']) dismissIn(kind);
    await wait(0);
    expect(calls('browser.tabs.revealDownload')).toEqual([{ tabId: T1 }]);
    expect(calls('browser.tabs.navigate')).toEqual([{ tabId: T1, to: 'stop' }]);
    expect(calls('browser.tabs.dismiss').map((input) => input.notice)).toEqual(['denied', 'download', 'unresponsive', 'popups']);
  });

  it('a download in progress shows its percent and cannot be dismissed', () => {
    show({ tab: tab({ download: { name: 'f.bin', state: 'progressing', received: 1024, total: 4096, path: null } }) });
    expect(line('download')!.textContent).toContain('Downloading f.bin · 25%');
    expect(within(line('download')!).queryByRole('button')).toBeNull();
  });

  // the word cut (T462): a tab the memory cap unloaded draws no line (its chip is greyed); a page the count cap left
  // suspended does (its Load did nothing), as do an extension's options tab the cap closed and one refused at the cap
  // (T463). T464: a copy reads Copied. The refused page's line is that page's (the next case): another tab's draws none here.
  it('the session’s transient notices, routed by session, each with its sentence and Dismiss', () => {
    show({ tab: tab() });
    act(() => {
      raiseNotice({ appSessionId: A, tabId: T2, kind: 'tabsCap', count: 12 });
      raiseNotice({ appSessionId: A, tabId: T2, kind: 'tabsCap' });
      raiseNotice({ appSessionId: A, tabId: null, kind: 'tabsCap', count: 12, name: 'uBlock' });
      raiseNotice({ appSessionId: A, tabId: null, kind: 'tabsCap', count: 12 });
      raiseNotice({ appSessionId: A, tabId: null, kind: 'urlCopied' });
      raiseNotice({ appSessionId: A, tabId: null, kind: 'partitionFallback', name: 'Work' });
      raiseNotice({ appSessionId: B, tabId: null, kind: 'tabsFileBroken' });
    });
    const texts = [...document.querySelectorAll('[data-browser-notice]')].map((element) => element.textContent);
    expect(texts).toEqual(['Too many pages are loaded to open uBlock’s options', 'Closed: too many pages open', 'Copied', BROWSER_COPY.partitionFallback('Work')]);
    fireEvent.click(within(line('urlCopied')!).getByRole('button', { name: BROWSER_COPY.dismiss }));
    expect(line('urlCopied')).toBeNull();
    expect(browser.getState().notices.map((notice) => notice.kind)).toEqual(['tabsCap', 'tabsCap', 'tabsCap', 'tabsCap', 'partitionFallback', 'tabsFileBroken']);
  });

  // The word cut's M3 fix wave review: the count cap's refusal says why one page's Load did nothing, so it stands in the
  // chrome showing that page while the page is still not loaded; a sibling shown meanwhile, or the page once a retry
  // loaded it, draws none.
  it('a page the count cap left unloaded says so only on that page, until it loads', () => {
    const refused = tab({ suspended: true });
    const sibling = browserTab(T2, A, { title: 'Page B' });
    const chromeOn = (shown: BrowserTab) => <Chrome appSessionId={A} surface="panel" tab={shown} tabs={[refused, sibling]} />;
    const { rerender } = render(chromeOn(refused));
    act(() => raiseNotice({ appSessionId: A, tabId: T1, kind: 'tabsCap', count: 12 }));
    expect(line('tabsCap')?.textContent).toBe('Not loaded: too many pages open');
    rerender(chromeOn(sibling));
    expect(line('tabsCap')).toBeNull();
    rerender(chromeOn(refused));
    expect(line('tabsCap')?.textContent).toBe('Not loaded: too many pages open');
    rerender(chromeOn(tab({ suspended: false })));
    expect(line('tabsCap')).toBeNull();
  });
});

describe('the tab strip', () => {
  const tabs = () => [tab({ title: 'Page A' }), browserTab(T2, A, { title: '', url: 'https://b.test/x', suspended: true })];

  it('in the panel a chip selects its tab; a closed chip closes its tab; "+" opens an empty one', async () => {
    render(<Chrome appSessionId={A} surface="panel" tab={tabs()[0]!} tabs={tabs()} />);
    const chips = screen.getAllByRole('tab');
    expect(chips.map((chip) => [chip.textContent, chip.getAttribute('aria-selected')])).toEqual([
      ['Page A', 'true'],
      ['b.test', 'false'],
    ]);
    expect(document.querySelector(`[data-browser-chip="${T2}"]`)!.hasAttribute('data-suspended')).toBe(true);
    fireEvent.click(chips[1]!);
    const close = screen.getByRole('button', { name: BROWSER_COPY.closeTabNamed('b.test') });
    act(() => close.focus());
    expect(screen.getByRole('tooltip').textContent).toBe('Close'); // the word cut (T426): the tooltip is the word; the name keeps the tab
    fireEvent.click(close);
    fireEvent.click(screen.getByRole('button', { name: BROWSER_COPY.newTabAction }));
    await wait(0);
    expect(calls('browser.tabs.select')).toEqual([{ appSessionId: MAIN_A, tabId: T2 }]);
    expect(calls('browser.tabs.close')).toEqual([{ tabId: T2 }]);
    expect(calls('browser.tabs.open')).toEqual([{ appSessionId: MAIN_A, url: null, select: true }]);
  });

  it('after a failed load a chip names the failed host, not the last page’s title', () => {
    const failed = tab({ title: 'Page A', url: 'http://127.0.0.1:1/', loadError: { url: 'http://127.0.0.1:1/', host: '127.0.0.1', kind: 'refused', code: -102, description: 'ERR_CONNECTION_REFUSED' } });
    render(<Chrome appSessionId={A} surface="panel" tab={failed} tabs={[failed]} />);
    expect(screen.getByRole('tab').textContent).toBe('127.0.0.1');
  });

  it('in a main tab a chip opens that tab’s own main tab, and "+" moves to the new tab’s', async () => {
    // the new tab is in the store by the time its main tab opens, so that tab never reads "That tab was closed"
    const listedAtOpen: (string[] | undefined)[] = [];
    const openTab = vi.spyOn(useLayout.getState(), 'openTab').mockImplementation(() => {
      listedAtOpen.push(browser.getState().sessions.get(A)?.tabs.map((listed) => listed.tabId));
    });
    render(<Chrome appSessionId={A} surface="main" tab={tabs()[0]!} tabs={tabs()} />);
    fireEvent.click(screen.getAllByRole('tab')[1]!);
    fireEvent.click(screen.getByRole('button', { name: BROWSER_COPY.newTabAction }));
    await wait(0);
    expect(calls('browser.tabs.select')).toEqual([]);
    expect(openTab.mock.calls.map(([ref]) => ref)).toEqual([
      { kind: 'browser', appSessionId: A, browserTabId: T2 },
      { kind: 'browser', appSessionId: A, browserTabId: T2 },
    ]);
    expect(listedAtOpen[1]).toContain(T2);
  });

  // P3-G (M2, the coordinator's ruling): the page is a native view, so a pill floating over it could not be seen; while
  // the card is closed, the panel's chrome whose pane holds the page draws the pill at its tab row's right end
  describe('the floating card’s pill', () => {
    const pill = () => screen.queryByRole('button', { name: 'Show session card' });
    beforeEach(() => {
      useLayout.setState({ ...showing(mainShowing(A)), regions: { ...LAYOUT_DEFAULTS.regions, panel: { ...LAYOUT_DEFAULTS.regions.panel, floating: true } } });
      useFloatingCard.setState({ closed: true, column: null, columnDrag: null, pillHost: null });
    });

    it('sits at the tab row’s right end with the session’s title, hosts it while shown, and a click reopens the card', () => {
      useSessions.setState({ records: new Map([[A, { ...record(A), title: { text: 'Alpha session', source: 'user' }, unread: true }]]) });
      const { unmount } = show({ tab: tab(), owns: true });
      const shown = pill()!;
      expect(shown.textContent).toBe('Alpha session');
      expect(shown.querySelector('[aria-label="Unread"]')).not.toBeNull();
      expect(shown.parentElement!.parentElement, 'in the tab row, after "+"').toBe(screen.getByRole('button', { name: BROWSER_COPY.newTabAction }).parentElement);
      expect(useFloatingCard.getState().pillHost).not.toBeNull();
      fireEvent.click(shown);
      expect(useFloatingCard.getState().closed).toBe(false);
      expect(pill()).toBeNull();
      expect(useFloatingCard.getState().pillHost).toBeNull();
      act(() => useFloatingCard.getState().setClosed(true));
      expect(pill()).not.toBeNull();
      unmount();
      expect(useFloatingCard.getState().pillHost).toBeNull();
    });

    it('is not drawn by a chrome whose pane does not hold the page, by a main tab’s chrome, or while docked', () => {
      const elsewhere = show({ tab: tab(), owns: false });
      expect(pill()).toBeNull();
      elsewhere.unmount();
      const main = show({ tab: tab(), owns: true, surface: 'main' });
      expect(pill()).toBeNull();
      main.unmount();
      show({ tab: tab(), owns: true });
      act(() => useLayout.getState().setPanel({ floating: false }));
      expect(pill()).toBeNull();
      expect(useFloatingCard.getState().pillHost).toBeNull();
    });
  });
});

describe('the overflow menu', () => {
  const menu = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: BROWSER_COPY.options }));
    return screen.findAllByRole('menuitem');
  };

  it('Copy URL writes the address and raises the chrome’s own notice; Open in tab opens the main tab', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(() => Promise.resolve());
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    onTestFinished(() => {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    });
    const openTab = vi.spyOn(useLayout.getState(), 'openTab').mockImplementation(() => {});
    show({ tab: tab({ url: 'https://example.com/a' }) });
    await menu(user);
    await user.click(screen.getByRole('menuitem', { name: BROWSER_COPY.menu.copyUrl }));
    await wait(0);
    expect(writeText).toHaveBeenCalledWith('https://example.com/a');
    expect(browser.getState().notices.map((notice) => notice.kind)).toEqual(['urlCopied']);
    const shows: unknown[] = [];
    onTestFinished(onShowRequest((request) => shows.push(request)));
    openTab.mockImplementation(() => void shows.push('openTab'));
    await menu(user);
    await user.click(screen.getByRole('menuitem', { name: BROWSER_COPY.menu.openInTab }));
    expect(openTab).toHaveBeenCalledWith({ kind: 'browser', appSessionId: A, browserTabId: T1 });
    // a main tab already showing the tab elsewhere ("Shown in another pane") takes the page: the request follows the open
    expect(shows).toEqual(['openTab', { tabId: T1, surface: 'main' }]);
  });

  it('Show in panel adds the Browser tool on the tab, then asks the panel’s pane to take the page', async () => {
    const user = userEvent.setup();
    const shows: unknown[] = [];
    onTestFinished(onShowRequest((request) => shows.push(request)));
    const addTool = vi.spyOn(panelHost, 'addTool').mockImplementation(() => {
      shows.push('addTool');
      return 'tool';
    });
    show({ tab: tab(), surface: 'main' });
    await menu(user);
    await user.click(screen.getByRole('menuitem', { name: BROWSER_COPY.menu.showInPanel }));
    expect(addTool).toHaveBeenCalledWith('browser', { appSessionId: A, params: { tabId: T1, appSessionId: A } });
    expect(shows).toEqual(['addTool', { tabId: T1, surface: 'panel' }]);
  });

  const disabledItems = async (user: ReturnType<typeof userEvent.setup>) =>
    (await menu(user)).filter((item) => item.getAttribute('aria-disabled') === 'true').map((item) => item.getAttribute('aria-label') ?? item.textContent);
  const ZOOM = (level: string) => ['Zoom out', `Reset zoom, ${level}`, 'Zoom in'];

  // the word cut (T444, T446): one Zoom row, − level +, whose level resets and whose steps keep the menu open; no Close tab
  it('has one Zoom row, − level +, stepping with the menu kept open; Close tab is the tab’s ×', async () => {
    const user = userEvent.setup();
    show({ tab: tab({ zoom: 1.25 }), owns: true, room: ROOM });
    const items = await menu(user);
    expect(items.map((item) => item.textContent)).not.toContain('Close tab');
    const row = screen.getByRole('group', { name: 'Zoom' });
    expect(row.textContent).toBe('Zoom−125%+');
    expect(within(row).getAllByRole('menuitem').map((item) => item.getAttribute('aria-label'))).toEqual(ZOOM('125%'));
    for (const name of ZOOM('125%')) await user.click(within(row).getByRole('menuitem', { name }));
    await wait(0);
    expect(screen.getByRole('group', { name: 'Zoom' })).toBeTruthy(); // still open
    expect(calls('browser.tabs.zoom')).toEqual([
      { tabId: T1, action: 'out' },
      { tabId: T1, action: 'reset' },
      { tabId: T1, action: 'in' },
    ]);
  });

  it('a chrome whose pane does not hold the view offers neither find nor zoom (they act on the page it does not show)', async () => {
    const user = userEvent.setup();
    const { rerender } = show({ tab: tab({ zoom: 1.25 }), owns: false });
    expect(await disabledItems(user)).toEqual([BROWSER_COPY.menu.find, ...ZOOM('125%'), BROWSER_COPY.menu.viewport, BROWSER_COPY.menu.copyScreenshot]);
    await user.keyboard('{Escape}');
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ zoom: 1.25 })} tabs={[]} owns room={ROOM} />);
    expect(await disabledItems(user)).toEqual([]);
  });

  it('a suspended tab offers no page actions; Find in page opens the bar on a live one', async () => {
    const user = userEvent.setup();
    const { rerender } = show({ tab: tab({ suspended: true }), owns: true });
    expect(await disabledItems(user)).toEqual([BROWSER_COPY.menu.find, ...ZOOM('100%'), BROWSER_COPY.menu.viewport, BROWSER_COPY.menu.copyScreenshot, BROWSER_COPY.menu.inspect]);
    await user.keyboard('{Escape}');
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab()} tabs={[]} owns />);
    await menu(user);
    await user.click(screen.getByRole('menuitem', { name: BROWSER_COPY.menu.find }));
    await wait(10);
    expect(screen.getByRole('search', { name: BROWSER_COPY.find.label })).toBeTruthy();
    expect(calls('browser.tabs.find')).toEqual([{ tabId: T1, text: '' }]);
  });
});

// U12a (the UX wave's U12, l9-browser-delivery-06; Interfaces §D, §G): Browser options › Viewport, the chip in the
// navigation row, and Copy screenshot
describe('device sizes and Copy screenshot (U12a)', () => {
  const MOBILE = { width: 375, height: 812 };
  const V = BROWSER_COPY.viewport;
  const options = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: BROWSER_COPY.options }));
    await user.click(await screen.findByRole('menuitem', { name: BROWSER_COPY.menu.viewport }));
    return screen.findAllByRole('menuitemradio');
  };
  const read = (items: HTMLElement[]) =>
    items.map((item) => ({ viewport: item.getAttribute('data-viewport'), text: item.textContent, checked: item.getAttribute('aria-checked'), disabled: item.getAttribute('aria-disabled') === 'true' }));
  const chip = () => document.querySelector<HTMLElement>('[data-browser-viewport-chip]');

  it('Viewport offers Responsive, Mobile and Tablet with the section’s hints, the mark on the tab’s own choice', async () => {
    const user = userEvent.setup();
    const { rerender } = show({ tab: tab(), owns: true, room: ROOM });
    expect(read(await options(user))).toEqual([
      { viewport: 'responsive', text: V.responsive, checked: 'true', disabled: false },
      { viewport: 'mobile', text: `${V.mobile}375 × 812`, checked: 'false', disabled: false },
      { viewport: 'tablet', text: `${V.tablet}768 × 1024`, checked: 'false', disabled: false },
    ]);
    await user.keyboard('{Escape}');
    await user.keyboard('{Escape}');
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ viewport: MOBILE })} tabs={[]} owns room={ROOM} />);
    expect(read(await options(user)).map((item) => item.checked)).toEqual(['false', 'true', 'false']);
  });

  it('a size wider than the pane, at the page’s zoom, is disabled with “Wider than this pane”', async () => {
    const user = userEvent.setup();
    const { rerender } = show({ tab: tab(), owns: true, room: { width: 767, height: 900 } });
    expect(read(await options(user)).map(({ text, disabled }) => [text, disabled])).toEqual([
      [V.responsive, false],
      [`${V.mobile}375 × 812`, false],
      [`${V.tablet}${V.tooWide}`, true],
    ]);
    await user.keyboard('{Escape}');
    await user.keyboard('{Escape}');
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ zoom: 1.25 })} tabs={[]} owns room={{ width: 959, height: 900 }} />);
    expect(read(await options(user)).map(({ disabled }) => disabled)).toEqual([false, false, true]);
    await user.keyboard('{Escape}');
    await user.keyboard('{Escape}');
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ zoom: 1.25 })} tabs={[]} owns room={{ width: 960, height: 900 }} />);
    expect(read(await options(user)).map(({ disabled }) => disabled)).toEqual([false, false, false]);
  });

  it('a choice sends main the tab’s size, and the mark moves only when main’s change arrives', async () => {
    const user = userEvent.setup();
    const held = deferred<ReturnType<typeof ok>>();
    setViewport = () => held.promise;
    const { rerender } = show({ tab: tab(), owns: true, room: ROOM });
    const mobile = (await options(user)).find((item) => item.getAttribute('data-viewport') === 'mobile')!;
    fireEvent.click(mobile); // happy-dom lays out no submenu, so a pointer's way into it is not modelled: the item's own click
    await wait(0);
    expect(calls('browser.tabs.setViewport')).toEqual([{ tabId: T1, viewport: MOBILE }]);
    expect(read(await options(user)).map((item) => item.checked)).toEqual(['true', 'false', 'false']); // unanswered: no change yet
    await act(async () => held.resolve(ok()));
    expect(read(screen.getAllByRole('menuitemradio')).map((item) => item.checked)).toEqual(['true', 'false', 'false']); // answered, but main has not listed it
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ viewport: MOBILE })} tabs={[]} owns room={ROOM} />);
    expect(read(screen.getAllByRole('menuitemradio')).map((item) => item.checked)).toEqual(['false', 'true', 'false']);
    fireEvent.click(screen.getAllByRole('menuitemradio')[0]!);
    expect(calls('browser.tabs.setViewport').at(-1)).toEqual({ tabId: T1, viewport: null });
  });

  it('offers no size in a chrome with no room, nor on an extension’s options tab; Copy screenshot is offered where find is', async () => {
    const user = userEvent.setup();
    const disabled = async () => {
      await user.click(screen.getByRole('button', { name: BROWSER_COPY.options }));
      const items = await screen.findAllByRole('menuitem');
      const names = items.filter((item) => item.getAttribute('aria-disabled') === 'true').map((item) => item.getAttribute('aria-label') ?? item.textContent);
      await user.keyboard('{Escape}');
      return names;
    };
    const { rerender } = show({ tab: tab(), owns: true, room: null });
    expect(await disabled()).toEqual(['Reset zoom, 100%', BROWSER_COPY.menu.viewport]); // at 100%: nothing to reset
    const internal = { kind: 'extension' as const, extensionId: 'nenbjdahllkkbfanbpfmmdacjencdfpg', title: 'Probe · Options' };
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ url: `chrome-extension://${internal.extensionId}/options.html`, internal })} tabs={[]} owns room={ROOM} />);
    expect(await disabled()).toEqual([BROWSER_COPY.menu.openExternal, 'Reset zoom, 100%', BROWSER_COPY.menu.viewport, BROWSER_COPY.menu.copyUrl]);
  });

  it('the chip: absent in Responsive and without room; with a size, the page’s real size, before the options menu, opening the three choices', async () => {
    const user = userEvent.setup();
    const { rerender } = show({ tab: tab(), owns: true, room: ROOM });
    expect(chip()).toBeNull();
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ viewport: MOBILE })} tabs={[]} owns room={null} />);
    expect(chip()).toBeNull();
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ viewport: MOBILE })} tabs={[]} owns room={{ width: 1000, height: 600 }} />);
    expect(chip()!.textContent).toBe('375 × 600'); // a pane under 812 tall: the view's real size
    expect(chip()!.getAttribute('aria-label')).toBe('Viewport: 375 × 600');
    // the word cut (T441): its tooltip is Viewport, which the keyboard reaches; the size is on the chip and in its name
    expect(chip()!.hasAttribute('title')).toBe(false);
    chip()!.focus();
    expect((await screen.findByRole('tooltip')).textContent).toBe('Viewport');
    const trigger = screen.getByRole('button', { name: BROWSER_COPY.options });
    expect(chip()!.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chip()!.closest('[data-browser-nav]')).not.toBeNull();
    await user.click(chip()!);
    const items = await screen.findAllByRole('menuitemradio');
    expect(read(items).map(({ viewport, checked }) => [viewport, checked])).toEqual([['responsive', 'false'], ['mobile', 'true'], ['tablet', 'false']]);
    await user.click(items[0]!);
    expect(calls('browser.tabs.setViewport')).toEqual([{ tabId: T1, viewport: null }]);
  });

  // UX wave U6b-5b (decision 35; finding 8): the room is in the window's CSS pixels, so at the app window's 200 % Mobile
  // needs 188 of it, and the page then reads 376; a change of the factor alone redraws the chip and the choices
  it('at the app window’s 200 % offers Mobile in a room of 300, and the chip says what the page reads: 376', async () => {
    const user = userEvent.setup();
    onTestFinished(() => useZoom.setState({ factor: 1 }));
    const { rerender } = show({ tab: tab(), owns: true, room: { width: 300, height: 900 } });
    expect(read(await options(user)).map(({ disabled }) => disabled)).toEqual([false, true, true]); // the control, at 100 %
    await user.keyboard('{Escape}');
    await user.keyboard('{Escape}');
    act(() => useZoom.setState({ factor: 2 }));
    expect(read(await options(user)).map(({ disabled }) => disabled)).toEqual([false, false, true]);
    await user.keyboard('{Escape}');
    await user.keyboard('{Escape}');
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ viewport: MOBILE })} tabs={[]} owns room={{ width: 1000, height: 600 }} />);
    expect(chip()!.textContent).toBe('376 × 812');
    act(() => useZoom.setState({ factor: 1 }));
    expect(chip()!.textContent).toBe('375 × 600');
  });

  // UX wave U6b-5b (decision 35, decision 27): the chip reads the element's placed edges, the rect the pane sent main, so
  // at 125 % Mobile's 650 CSS pixels from a top of 158 read 812, the page's own height, and from a top of 0, 813
  it('at the app window’s 125 % the chip says what the page reads from where the element sits: 812 from a top of 158', () => {
    onTestFinished(() => useZoom.setState({ factor: 1 }));
    act(() => useZoom.setState({ factor: 1.25 }));
    const { rerender } = show({ tab: tab({ viewport: MOBILE }), owns: true, room: { width: 1000, height: 1100, placed: { x: 350, y: 158, width: 300, height: 650 } } });
    expect(chip()!.textContent).toBe('375 × 812');
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab({ viewport: MOBILE })} tabs={[]} owns room={{ width: 1000, height: 1100, placed: { x: 350, y: 0, width: 300, height: 650 } }} />);
    expect(chip()!.textContent).toBe('375 × 813'); // the control: the same element from the window's top edge
  });

  it('Copy screenshot asks main for the tab, and says what came of it once main answers', async () => {
    const user = userEvent.setup();
    const held = deferred<ReturnType<typeof ok>>();
    copyScreenshot = () => held.promise;
    show({ tab: tab(), owns: true, room: ROOM });
    const kinds = () => browser.getState().notices.map((notice) => notice.kind);
    const copy = async () => {
      await user.click(screen.getByRole('button', { name: BROWSER_COPY.options }));
      await user.click(await screen.findByRole('menuitem', { name: BROWSER_COPY.menu.copyScreenshot }));
    };
    await copy();
    expect(calls('browser.view.copyScreenshot')).toEqual([{ tabId: T1 }]);
    await wait(0);
    expect(kinds()).toEqual([]); // unanswered: nothing said
    await act(async () => held.resolve(ok({ copied: true })));
    expect(kinds()).toEqual(['screenshotCopied']);
    expect(screen.getByText(BROWSER_COPY.screenshotCopied).closest('[data-browser-notice]')!.className).toContain('border-l-info');
    copyScreenshot = () => ok({ copied: false });
    await copy();
    await wait(0);
    expect(kinds()).toEqual(['screenshotCopied', 'screenshotFailed']);
    expect(screen.getByText(BROWSER_COPY.screenshotFailed).closest('[data-browser-notice]')!.className).toContain('border-l-warning');
    copyScreenshot = () => ({ ok: false, error: { code: 'invalid_input', message: 'browser tab b_000000000001 is not placed in this window' } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await copy();
    await wait(0);
    expect(kinds()).toEqual(['screenshotCopied', 'screenshotFailed', 'screenshotFailed']);
    expect(warn).toHaveBeenCalled();
  });
});

describe('the extras slot', () => {
  it('renders each registered extra with the shown tab, before the overflow menu, until it is removed', () => {
    const seen: ChromeExtraProps[] = [];
    const Extra = (props: ChromeExtraProps) => {
      seen.push(props);
      return <button type="button">Comment</button>;
    };
    const remove = registerChromeExtra(Extra);
    const { rerender } = show({ tab: tab() });
    const buttons = screen.getAllByRole('button').map((button) => button.textContent || button.getAttribute('aria-label'));
    expect(buttons.indexOf('Comment')).toBe(buttons.indexOf(BROWSER_COPY.options) - 1);
    expect(seen.at(-1)).toEqual({ tab: tab(), appSessionId: A, surface: 'panel' });
    act(() => remove());
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab()} tabs={[]} />);
    expect(screen.queryByRole('button', { name: 'Comment' })).toBeNull();
  });
});

// E4c start: the acting tab (E4c execution document, Design §9, Task 3.2): the chip of a tab the agent holds shows a
// small accent dot before its title, named for assistive tech and titled; a tab the person holds or nobody holds shows
// none. The chip's own text stays the title.
describe('the acting dot', () => {
  it('marks the chip of the tab under control: agent, and only that one', () => {
    const { rerender } = render(<Chrome appSessionId={A} surface="panel" tab={tab()} tabs={[tab({ title: 'Page A', control: 'agent' }), browserTab(T2, A, { title: 'Page B' })]} />);
    const dot = () => document.querySelectorAll('[data-browser-acting]');
    expect(dot()).toHaveLength(1);
    const chip = document.querySelector(`[data-browser-chip="${T1}"]`)!;
    expect(chip.contains(dot()[0]!)).toBe(true);
    expect(screen.getByRole('img', { name: BROWSER_COPY.acting })).toBe(dot()[0]);
    // its words a line of the chip's tooltip, which keyboard focus opens (board ticket 815)
    keyboardFocus(within(chip as HTMLElement).getByRole('tab'));
    expect([...screen.getByRole('tooltip').querySelectorAll('span')].map((line) => line.textContent)).toContain(BROWSER_COPY.acting);
    expect(dot()[0]!.className).toContain('bg-accent');
    expect(dot()[0]!.textContent).toBe('');
    // before the title, after the page's icon
    const title = within(chip as HTMLElement).getByText('Page A');
    expect(dot()[0]!.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const control of ['human', 'idle'] as const) {
      rerender(<Chrome appSessionId={A} surface="panel" tab={tab()} tabs={[tab({ title: 'Page A', control }), browserTab(T2, A, { title: 'Page B' })]} />);
      expect(dot()).toHaveLength(0);
    }
  });
});
// E4c end

// E13 (the in-app browser spec of 2026-10-08; acceptance 2): a tab an agent created through cua carries a small badge
// beside its title, with the text main gives it ("agent", or the name the agent gave its session).
describe('the agent badge', () => {
  it('marks the chip of a tab an agent opened, with its text, and no other chip', () => {
    const { rerender } = render(<Chrome appSessionId={A} surface="panel" tab={tab()} tabs={[tab({ title: 'Page A' }), browserTab(T2, A, { title: 'Features', agentBadge: 'agent' })]} />);
    const badges = () => [...document.querySelectorAll('[data-agent-badge]')];
    expect(badges()).toHaveLength(1);
    const chip = document.querySelector(`[data-browser-chip="${T2}"]`) as HTMLElement;
    expect(chip.contains(badges()[0]!)).toBe(true);
    expect(badges()[0]!.textContent).toBe('agent');
    expect(accessibleDescription(within(chip).getByRole('tab'))).toContain(BROWSER_COPY.agentBadge); // the chip's description (board ticket 815)
    expect(badges()[0]!.className).toContain('bg-accent-soft');
    // after the title
    const title = within(chip).getByText('Features');
    expect(title.compareDocumentPosition(badges()[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab()} tabs={[tab({ title: 'Page A' }), browserTab(T2, A, { title: 'Features', agentBadge: 'checkout run' })]} />);
    expect(badges()[0]!.textContent).toBe('checkout run');
    rerender(<Chrome appSessionId={A} surface="panel" tab={tab()} tabs={[tab({ title: 'Page A' }), browserTab(T2, A, { title: 'Features', agentBadge: null })]} />);
    expect(badges()).toHaveLength(0);
  });
});
