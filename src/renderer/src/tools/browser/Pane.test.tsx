// E4a (Task 3.2): the pane's half of the placement protocol (Design §3; Decision Log 22 and 39): a token per mount, the
// claim on mount (with the first real rect when it mounted under 1 px), rounded rects in CSS px, silence once another
// pane owns the tab, "Show here", a claim of its own when the owner lets go, `null` on unmount (an unknown tab's refusal
// swallowed), and the page's picture while covered.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserTab } from '@shared/browser/tab';
import type { AppSessionId } from '@shared/graph/ids';
import { LAYOUT_DEFAULTS } from '@shared/ipc/schema/layout';
import { registerSlot, resetSlots } from '../../app/slots';
import { queryClient } from '../../ipc/query';
import { MainArea } from '../../main/MainArea';
import { panelHost, registerPanelTool } from '../../panel/host';
import { PanelHost } from '../../panel/PanelHost';
import { PanelRegion } from '../../panel/PanelRegion';
import { useFloatingCard } from '../../shell/floating';
import { TabBodies } from '../../shell/tab-bodies';
import { moveTab } from '../../shell/transfer';
import { useLayout } from '../../stores/layout';
import { useZoom } from '../../stores/zoom'; // UX wave U6b-5b
import { browserTab, T1, T2 } from '../../test-support/browser';
import { fail, installFakeMain, ok } from '../../test-support/code';
import { A as HERE, mainShowing, probeTool, resetPanelStores } from '../../test-support/panel';
import { closeCard, openCard, useCommentCard } from '../../side/card/store';
import { dockOf } from './comment/dock';
import { watchPageCard } from './comment/page-card'; // UX wave U5a
import { BROWSER_COPY } from './copy';
import { resetCovering } from './covering';
import { BrowserPane } from './Pane';
import { browser, requestShow, resetBrowser } from './store';
import { showing } from '../../test-support/spaces';

const A = 'app-a' as AppSessionId;
const PLACEHOLDER = 'data:image/jpeg;base64,AAAA';

let box = { left: 10.4, top: 20.6, right: 310.4, bottom: 220.4 };
let main: ReturnType<typeof installFakeMain>;
let refuse = false;
const places = () => main.callsOf('browser.view.place');
const frames = async (n = 2) => {
  for (let i = 0; i < n; i++) await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
};
const resize = async (next: typeof box) => {
  box = next;
  await act(async () => void window.dispatchEvent(new Event('resize')));
};

beforeEach(() => {
  resetBrowser();
  resetCovering();
  refuse = false;
  box = { left: 10.4, top: 20.6, right: 310.4, bottom: 220.4 };
  useLayout.setState({ regions: LAYOUT_DEFAULTS.regions, ...showing(LAYOUT_DEFAULTS.main), overviewOpen: false });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (!this.matches('[data-browser-pane]')) return { left: 0, top: 0, right: 0, bottom: 0, x: 0, y: 0, width: 0, height: 0, toJSON: () => ({}) } as DOMRect;
    return { ...box, x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top, toJSON: () => box } as DOMRect;
  });
  main = installFakeMain((name) => (name === 'browser.view.place' && refuse ? { ok: false, error: { code: 'invalid_input', message: 'unknown browser tab' } } : ok()));
});
afterEach(() => {
  cleanup();
  resetCovering();
  vi.restoreAllMocks();
});

const tab = (over: Partial<BrowserTab> = {}) => browserTab(T1, A, over);

describe('placement', () => {
  it('claims on mount with its rect rounded to whole CSS px, then reports without claiming', async () => {
    render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    const [first] = places();
    expect(first).toEqual({ tabId: T1, paneId: expect.any(String), surface: 'panel', rect: { x: 10, y: 21, width: 300, height: 199 }, claim: true });
    await resize({ left: 10, top: 20, right: 410, bottom: 320 });
    expect(places().at(-1)).toEqual({ tabId: T1, paneId: first!.paneId, surface: 'panel', rect: { x: 10, y: 20, width: 400, height: 300 }, claim: false });
    const count = places().length;
    await resize({ ...box }); // the same rect is not sent again
    expect(places()).toHaveLength(count);
  });

  it('a layout change reports on the next animation frame (a move no ResizeObserver sees)', async () => {
    render(<BrowserPane tab={tab()} surface="main" />);
    await frames();
    box = { left: 50, top: 20, right: 350, bottom: 220 };
    act(() => useLayout.setState({ regions: { ...LAYOUT_DEFAULTS.regions, sidebar: { ...LAYOUT_DEFAULTS.regions.sidebar, collapsed: true } } }));
    expect(places().at(-1)!.rect).toEqual({ x: 10, y: 21, width: 300, height: 199 }); // not yet
    await frames(1);
    expect(places().at(-1)).toMatchObject({ surface: 'main', rect: { x: 50, y: 20, width: 300, height: 200 }, claim: false });
  });

  it('sends null on unmount, and an unknown tab’s refusal of it is swallowed silently (Decision Log 39)', async () => {
    const warn = vi.spyOn(console, 'warn');
    const error = vi.spyOn(console, 'error');
    const { unmount } = render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    refuse = true;
    unmount();
    await frames();
    expect(places().at(-1)).toEqual({ tabId: T1, paneId: places()[0]!.paneId, surface: 'panel', rect: null, claim: false });
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('mounted under 1 px (a collapsed panel) it claims nothing, then claims with its first real rect', async () => {
    box = { left: 0, top: 0, right: 0.4, bottom: 300 };
    render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    expect(places()).toEqual([]);
    await resize({ left: 0, top: 0, right: 380, bottom: 300 });
    expect(places()).toEqual([{ tabId: T1, paneId: expect.any(String), surface: 'panel', rect: { x: 0, y: 0, width: 380, height: 300 }, claim: true }]);
  });

  it('the owner shrinking under 1 px lets go with null, and claims again when it has room', async () => {
    render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    await resize({ left: 0, top: 0, right: 0, bottom: 300 });
    expect(places().at(-1)).toMatchObject({ rect: null, claim: false });
    await resize({ left: 0, top: 0, right: 380, bottom: 300 });
    expect(places().at(-1)).toMatchObject({ rect: { x: 0, y: 0, width: 380, height: 300 }, claim: true });
  });

  it('falls silent when another pane owns the tab, offers Show here, and claims back with it', async () => {
    const { rerender } = render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    const paneId = places()[0]!.paneId as string;
    rerender(<BrowserPane tab={tab({ placedIn: { paneId, surface: 'panel' } })} surface="panel" />);
    rerender(<BrowserPane tab={tab({ placedIn: { paneId: 'other', surface: 'main' } })} surface="panel" />);
    expect(screen.getByText(BROWSER_COPY.shownElsewhere)).toBeTruthy();
    const count = places().length;
    await resize({ left: 0, top: 0, right: 500, bottom: 500 });
    expect(places()).toHaveLength(count);
    fireEvent.click(screen.getByRole('button', { name: BROWSER_COPY.showHere }));
    expect(places().at(-1)).toEqual({ tabId: T1, paneId, surface: 'panel', rect: { x: 0, y: 0, width: 500, height: 500 }, claim: true });
    rerender(<BrowserPane tab={tab({ placedIn: { paneId, surface: 'panel' } })} surface="panel" />);
    expect(screen.queryByText(BROWSER_COPY.shownElsewhere)).toBeNull();
  });

  it('a request to show its tab on its surface claims the view back, as Show here does; any other request is not its own', async () => {
    const { rerender } = render(<BrowserPane tab={tab()} surface="main" />);
    await frames();
    const paneId = places()[0]!.paneId as string;
    rerender(<BrowserPane tab={tab({ placedIn: { paneId, surface: 'main' } })} surface="main" />);
    rerender(<BrowserPane tab={tab({ placedIn: { paneId: 'panel-pane', surface: 'panel' } })} surface="main" />);
    expect(screen.getByText(BROWSER_COPY.shownElsewhere)).toBeTruthy();
    const count = places().length;
    act(() => {
      requestShow(T1, 'panel');
      requestShow('b_000000000009', 'main');
    });
    expect(places()).toHaveLength(count);
    act(() => requestShow(T1, 'main'));
    expect(places().at(-1)).toEqual({ tabId: T1, paneId, surface: 'main', rect: { x: 10, y: 21, width: 300, height: 199 }, claim: true });
    rerender(<BrowserPane tab={tab({ placedIn: { paneId, surface: 'main' } })} surface="main" />);
    expect(screen.queryByText(BROWSER_COPY.shownElsewhere)).toBeNull();
  });

  it('a mount over another pane’s placement claims it, and the stale owner it saw first does not silence it', async () => {
    const { rerender } = render(<BrowserPane tab={tab({ placedIn: { paneId: 'panel-pane', surface: 'panel' } })} surface="main" />);
    await frames();
    expect(places()[0]).toMatchObject({ surface: 'main', claim: true });
    expect(screen.queryByText(BROWSER_COPY.shownElsewhere)).toBeNull();
    rerender(<BrowserPane tab={tab({ placedIn: null })} surface="main" />); // the panel let go before the claim landed
    expect(screen.queryByText(BROWSER_COPY.shownElsewhere)).toBeNull();
    const paneId = places()[0]!.paneId as string;
    rerender(<BrowserPane tab={tab({ placedIn: { paneId, surface: 'main' } })} surface="main" />);
    await resize({ left: 0, top: 0, right: 640, bottom: 480 });
    expect(places().at(-1)).toMatchObject({ paneId, rect: { x: 0, y: 0, width: 640, height: 480 }, claim: false });
  });

  it('claims on its own when the owner elsewhere lets go (the panel moving on from a main tab’s tab)', async () => {
    const { rerender } = render(<BrowserPane tab={tab()} surface="main" />);
    await frames();
    const paneId = places()[0]!.paneId as string;
    rerender(<BrowserPane tab={tab({ placedIn: { paneId: 'panel-pane', surface: 'panel' } })} surface="main" />);
    expect(screen.getByText(BROWSER_COPY.shownElsewhere)).toBeTruthy();
    rerender(<BrowserPane tab={tab({ placedIn: null })} surface="main" />);
    expect(places().at(-1)).toEqual({ tabId: T1, paneId, surface: 'main', rect: { x: 10, y: 21, width: 300, height: 199 }, claim: true });
    expect(screen.queryByText(BROWSER_COPY.shownElsewhere)).toBeNull();
  });

  it('tells its surface whether it holds the view (the chrome’s commands follow it, Task 3.3)', async () => {
    const owns = vi.fn();
    const { rerender, unmount } = render(<BrowserPane tab={tab()} surface="panel" onOwns={owns} />);
    await frames();
    expect(owns).toHaveBeenLastCalledWith(true);
    rerender(<BrowserPane tab={tab({ placedIn: { paneId: 'other', surface: 'main' } })} surface="panel" onOwns={owns} />);
    expect(owns).toHaveBeenLastCalledWith(false);
    rerender(<BrowserPane tab={tab({ placedIn: null })} surface="panel" onOwns={owns} />); // the other let go: this one claims
    expect(owns).toHaveBeenLastCalledWith(true);
    unmount();
    expect(owns).toHaveBeenLastCalledWith(false);
  });

  it('a pane for another tab of the session is a new mount with its own token', async () => {
    const { rerender } = render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    rerender(<BrowserPane tab={browserTab('b_000000000009', A)} surface="panel" />);
    await frames();
    const [first, release, second] = places();
    expect(release).toEqual({ tabId: T1, paneId: first!.paneId, surface: 'panel', rect: null, claim: false });
    expect(second).toMatchObject({ tabId: 'b_000000000009', claim: true });
    expect(second!.paneId).not.toBe(first!.paneId);
  });
});

describe('the placeholder', () => {
  it('draws the page’s picture while the tab is covered, and nothing once uncovered', () => {
    act(() => browser.setState({ placeholders: new Map([[T1, PLACEHOLDER]]) }));
    const { container, rerender } = render(<BrowserPane tab={tab({ covered: true, placedIn: null })} surface="panel" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe(PLACEHOLDER);
    rerender(<BrowserPane tab={tab({ covered: false })} surface="panel" />);
    expect(container.querySelector('img')).toBeNull();
  });
});

// P2-E2: the comment card's dock: a strip under the page's element, registered for the tab while the pane holds its view
describe('the comment card’s dock', () => {
  const ANCHOR = { kind: 'browser-element', locator: '#increment', label: 'button “Increment”', pageUrl: 'https://example.com/', css: '#increment' } as const;
  afterEach(() => act(() => useCommentCard.setState({ open: null })));

  it('registers the pane holding the view as its tab’s dock, and a card opened for it is drawn in the strip under the page', async () => {
    const { container } = render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    const hostId = dockOf(T1);
    expect(hostId).not.toBeNull();
    act(() => openCard(ANCHOR, { appSessionId: A, placement: { kind: 'card', host: 'browser', hostId: hostId! } }));
    const column = container.querySelector('[data-browser-column]')!;
    const [box, strip] = [...column.children] as HTMLElement[];
    const page = box!.firstElementChild!; // U12a: the page box holds the page's element
    expect(box!.matches('[data-browser-page-box]') && page.matches('[data-browser-pane]')).toBe(true);
    expect(strip!.matches('[data-card-dock]')).toBe(true);
    expect(page!.querySelector('[data-comment-card]'), 'nothing over the page').toBeNull();
    expect(strip!.querySelector('[data-comment-card]')!.getAttribute('data-placement')).toBe('strip');
  });

  it('another pane taking the view unmounts the strip and the dock: the card closes', async () => {
    const { rerender, container } = render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    const hostId = dockOf(T1)!;
    act(() => openCard(ANCHOR, { appSessionId: A, placement: { kind: 'card', host: 'browser', hostId } }));
    expect(container.querySelector('[data-comment-card]')).not.toBeNull();
    rerender(<BrowserPane tab={tab({ placedIn: { paneId: 'other', surface: 'main' } })} surface="panel" />);
    await frames();
    expect(container.querySelector('[data-card-dock]')).toBeNull();
    expect(dockOf(T1)).toBeNull();
    expect(useCommentCard.getState().open).toBeNull();
  });

  it('a second pane that claims and unmounts before its echo reaches the first leaves the first pane the dock', async () => {
    const first = render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    const paneA = places()[0]!.paneId as string;
    first.rerender(<BrowserPane tab={tab({ placedIn: { paneId: paneA, surface: 'panel' } })} surface="panel" />);
    const hostA = dockOf(T1);
    expect(hostA).not.toBeNull();
    const second = render(<BrowserPane tab={tab({ placedIn: { paneId: paneA, surface: 'panel' } })} surface="main" />);
    await frames();
    expect(places().at(-1)).toMatchObject({ surface: 'main', claim: true });
    expect(dockOf(T1)).not.toBe(hostA);
    second.unmount();
    await frames();
    // main's listing coalesced: the first pane sees no owner (never the second's name), claims back and stays owner
    first.rerender(<BrowserPane tab={tab({ placedIn: null })} surface="panel" />);
    expect(places().at(-1)).toMatchObject({ paneId: paneA, claim: true });
    expect(dockOf(T1)).toBe(hostA);
  });

  // UX wave U5a (docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, M4, X-216, §G): the page is told when its
  // docked card opens and closes, each opening retired by its own close on the store's transition; a card moving to
  // another comment of the tab is told as an opening, never as a close
  it('tells the tab’s page when its docked card opens, moves to another comment, and closes', async () => {
    const unwatch = watchPageCard();
    try {
      render(<BrowserPane tab={tab()} surface="panel" />);
      await frames();
      const hostId = dockOf(T1)!;
      act(() => openCard(ANCHOR, { appSessionId: A, placement: { kind: 'card', host: 'browser', hostId } }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'Make it bolder' } });
      act(() => openCard({ ...ANCHOR, locator: '#decrement', css: '#decrement' }, { appSessionId: A, placement: { kind: 'card', host: 'browser', hostId } }));
      await frames();
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Comment' }), { key: 'Escape' }); // nothing typed: the card goes
      await frames();
      expect(useCommentCard.getState().open).toBeNull();
      expect(main.callsOf('browser.comment.card')).toEqual([
        { tabId: T1, open: { css: '#increment' } },
        { tabId: T1, open: { css: '#decrement' } },
        { tabId: T1, open: null },
      ]);
    } finally {
      unwatch();
    }
  });

  // M4's review: nothing waits on a committed host, so a batch React draws once still leaves each page told its close
  it('an opening and a close in one batch leave the page told its card closed', async () => {
    const unwatch = watchPageCard();
    try {
      render(<BrowserPane tab={tab()} surface="panel" />);
      await frames();
      const hostId = dockOf(T1)!;
      act(() => {
        openCard(ANCHOR, { appSessionId: A, placement: { kind: 'card', host: 'browser', hostId } });
        closeCard();
      });
      await frames();
      expect(main.callsOf('browser.comment.card')).toEqual([
        { tabId: T1, open: { css: '#increment' } },
        { tabId: T1, open: null },
      ]);
    } finally {
      unwatch();
    }
  });

  it('a card replaced by another tab’s before it was drawn leaves the first tab’s page told its card closed', async () => {
    const unwatch = watchPageCard();
    try {
      render(
        <>
          <BrowserPane tab={tab()} surface="panel" />
          <BrowserPane tab={browserTab(T2, A)} surface="panel" />
        </>,
      );
      await frames();
      const [one, two] = [dockOf(T1)!, dockOf(T2)!];
      expect(two).not.toBeNull();
      act(() => {
        openCard(ANCHOR, { appSessionId: A, placement: { kind: 'card', host: 'browser', hostId: one } });
        openCard({ ...ANCHOR, locator: '#decrement', css: '#decrement' }, { appSessionId: A, placement: { kind: 'card', host: 'browser', hostId: two } });
      });
      await frames();
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Comment' }), { key: 'Escape' });
      await frames();
      expect(main.callsOf('browser.comment.card')).toEqual([
        { tabId: T1, open: { css: '#increment' } },
        { tabId: T1, open: null },
        { tabId: T2, open: { css: '#decrement' } },
        { tabId: T2, open: null },
      ]);
    } finally {
      unwatch();
    }
  });

  it('Close or Escape in the docked card gives focus back to its chrome’s Comment toggle', async () => {
    render(
      <div data-browser-view="panel">
        <button type="button" data-browser-comment="">
          Comment
        </button>
        <BrowserPane tab={tab()} surface="panel" />
      </div>,
    );
    await frames();
    act(() => openCard(ANCHOR, { appSessionId: A, placement: { kind: 'card', host: 'browser', hostId: dockOf(T1)! } }));
    const field = screen.getByRole('textbox', { name: 'Comment' });
    expect(document.activeElement).toBe(field);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(useCommentCard.getState().open).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Comment' }));
  });

  // the toggle greyed as the chrome draws it (board ticket 815): `aria-disabled`, still focusable, its press swallowed
  it('Escape in the docked card gives focus to the chrome’s address field while the Comment toggle is unavailable', async () => {
    render(
      <div data-browser-view="panel">
        <div data-address-box="">
          <input role="combobox" aria-label="Address" />
        </div>
        <button type="button" data-browser-comment="" aria-disabled="true">
          Comment
        </button>
        <BrowserPane tab={tab()} surface="panel" />
      </div>,
    );
    await frames();
    act(() => openCard(ANCHOR, { appSessionId: A, placement: { kind: 'card', host: 'browser', hostId: dockOf(T1)! } }));
    const field = screen.getByRole('textbox', { name: 'Comment' });
    expect(document.activeElement).toBe(field);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(useCommentCard.getState().open).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Address' }));
  });
});

// P3-G (§D3, M2): with the floating card up over a Browser tab in the panel, the pane reserves a column for it: a
// spacer beside the page's column, outside the element the placement measures (so the view's bounds exclude it), and
// registered as the card's column while the pane holds the view. Closed to its pill, the pane leaves nothing: the page
// keeps its whole box (the chrome's row draws the pill, the coordinator's ruling on M2). P4-B3 (parent Decision Log 15.7,
// its Decision Log 9 and 26): the column is at the pane's right, with the card at the bottom right.
describe('the floating card’s column', () => {
  const BROWSER_TAB = 'browser:1';
  const float = (over: Partial<{ closed: boolean }> = {}) =>
    act(() => {
      useLayout.setState({
        ...showing(mainShowing(A)),
        regions: { ...LAYOUT_DEFAULTS.regions, panel: { ...LAYOUT_DEFAULTS.regions.panel, floating: true } },
        panelBySession: new Map([[A, { tabs: [{ id: BROWSER_TAB, toolId: 'browser', pinned: false }], activeTabId: BROWSER_TAB }]]),
      });
      useFloatingCard.setState({ closed: false, columnDrag: null, ...over });
    });
  const spacer = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-browser-reserved-column]');
  beforeEach(() => useFloatingCard.setState({ closed: false, column: null, columnDrag: null }));

  it('reserves a 420 px column beside the page, outside the measured element, the page keeping at least 280 px; registered while it holds the view', async () => {
    float();
    const { container } = render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    const column = spacer(container)!;
    expect(column).not.toBeNull();
    const page = container.querySelector<HTMLElement>('[data-browser-pane]')!;
    expect(page.contains(column) || column.contains(page), 'the placement measures the page alone').toBe(false);
    expect(column.previousElementSibling!.matches('[data-browser-column]'), 'at the pane’s right (parent Decision Log 15.7)').toBe(true);
    expect([column.style.width, column.style.maxWidth]).toEqual(['420px', 'calc(100% - 280px)']);
    expect(places()[0]!.rect).toEqual({ x: 10, y: 21, width: 300, height: 199 }); // the page's box, as before
    expect(useFloatingCard.getState().column?.element).toBe(column);
  });

  it('takes the stored width of the panel tab under the card, and the live width while the column’s edge is dragged', async () => {
    float();
    act(() => useLayout.getState().setFloatingCardSize(BROWSER_TAB, { w: 512, h: 400 }));
    const { container } = render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    expect(spacer(container)!.style.width).toBe('512px');
    const drag = useFloatingCard.getState().startColumnDrag();
    act(() => drag.width(600));
    expect(spacer(container)!.style.width).toBe('600px');
    act(() => drag.end());
    expect(spacer(container)!.style.width).toBe('512px');
  });

  // M2 review: a width stored while the page's floor held the column under the card's minimum comes back to the minimum
  // once there is room (the floor still wins while there is none: the spacer's max-width)
  it('asks for no less than the card’s 360 px minimum, whatever width was stored', async () => {
    float();
    act(() => useLayout.getState().setFloatingCardSize(BROWSER_TAB, { w: 300, h: 400 }));
    const { container } = render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    expect([spacer(container)!.style.width, spacer(container)!.style.maxWidth]).toEqual(['360px', 'calc(100% - 280px)']);
  });

  it('reserves nothing on a main tab, while docked, or with the panel collapsed', async () => {
    float();
    const main = render(<BrowserPane tab={tab()} surface="main" />);
    await frames();
    expect(spacer(main.container)).toBeNull();
    expect(useFloatingCard.getState().column).toBeNull();
    main.unmount();
    const { container } = render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    act(() => useLayout.getState().setPanel({ floating: false }));
    expect(spacer(container)).toBeNull();
    expect(useFloatingCard.getState().column).toBeNull();
    float();
    expect(spacer(container)).not.toBeNull();
    act(() => useLayout.getState().setPanel({ collapsed: true }));
    expect(spacer(container)).toBeNull();
    expect(useFloatingCard.getState().column).toBeNull();
  });

  // P4-B3 (its Decision Log 10): under the main split's card, a main tab's pane reserves the column as the panel's does
  // under the panel's card (the page is a native view the card cannot float over); the panel's pane then reserves none
  it('under the split’s card a main tab reserves the column, at the stored width of the tab the card sits over; the panel’s none', async () => {
    const session = { id: `session:${A}`, kind: 'session', appSessionId: A, pinned: false } as const;
    const beside = { id: 'diagnostics', kind: 'diagnostics', pinned: false } as const;
    act(() => {
      useLayout.setState({
        main: { ...LAYOUT_DEFAULTS.main, panes: [{ tabs: [session], activeTabId: session.id }, { tabs: [beside], activeTabId: beside.id }], focusedPane: 1, splitRatio: 0.5, floating: { sessionTabId: session.id } },
        regions: LAYOUT_DEFAULTS.regions,
      });
      useLayout.getState().setFloatingCardSize('main:diagnostics', { w: 480, h: 400 });
    });
    const main = render(<BrowserPane tab={tab()} surface="main" />);
    await frames();
    const column = spacer(main.container)!;
    expect(column.style.width).toBe('480px');
    expect(useFloatingCard.getState().column?.element).toBe(column);
    main.unmount();
    const panel = render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    expect(spacer(panel.container)).toBeNull();
    expect(useFloatingCard.getState().column).toBeNull();
  });

  it('releases the column when another pane takes the view, and on unmount', async () => {
    float();
    const { container, rerender, unmount } = render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    expect(useFloatingCard.getState().column).not.toBeNull();
    rerender(<BrowserPane tab={tab({ placedIn: { paneId: 'other', surface: 'main' } })} surface="panel" />);
    expect(spacer(container)).toBeNull();
    expect(useFloatingCard.getState().column).toBeNull();
    rerender(<BrowserPane tab={tab({ placedIn: null })} surface="panel" />); // the other let go: this one claims back
    expect(useFloatingCard.getState().column?.element).toBe(spacer(container));
    unmount();
    expect(useFloatingCard.getState().column).toBeNull();
  });

  it('closed to its pill, the column goes and the page keeps its whole column: nothing under it but the comment strip', async () => {
    float({ closed: true });
    const { container } = render(<BrowserPane tab={tab()} surface="panel" />);
    await frames();
    expect(spacer(container)).toBeNull();
    expect(useFloatingCard.getState().column).toBeNull();
    const column = container.querySelector('[data-browser-column]')!;
    expect([...column.children].map((child) => (child.matches('[data-browser-page-box]') ? 'page' : child.matches('[data-card-dock]') ? 'strip' : child.outerHTML))).toEqual(['page', 'strip']); // U12a: the page in its box
    act(() => useFloatingCard.getState().setClosed(false));
    expect(spacer(container)).not.toBeNull();
  });
});

// Session tabs (2026-12-22, Binding 1): a move between the main area and the right sidebar keeps the one pane, so main
// never hears the page let go, and what covers the page goes by the place its tab stands in, not by what draws it.
describe('a change of place', () => {
  const setWindowWidth = (width: number) => (window as unknown as { happyDOM: { setWindowSize(size: { width: number }): void } }).happyDOM.setWindowSize({ width });
  const page = () => document.querySelector('[data-browser-pane]');
  const offs: (() => void)[] = [];
  beforeEach(() => {
    setWindowWidth(1440);
    resetPanelStores(); // puts a main of its own in the window, so the fake one comes after it
    main = installFakeMain((name) => (name.startsWith('browser.') ? ok() : fail(`unexpected ${name}`)));
    registerSlot('panelHost', PanelHost);
    registerSlot('browserTab', () => <BrowserPane tab={browserTab(T1, HERE)} surface="main" />);
    offs.push(registerPanelTool(probeTool('browser', { multiInstance: false, render: () => <BrowserPane tab={browserTab(T1, HERE)} surface="panel" /> }).tool));
    render(<QueryClientProvider client={queryClient}><TabBodies><MainArea /><PanelRegion /></TabBodies></QueryClientProvider>);
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
    resetSlots();
    setWindowWidth(1440);
  });

  it('a Browser moved to the main area and back keeps its element and its hold of the page, placed anew and never let go', async () => {
    let id = '';
    act(() => void (id = panelHost.addTool('browser', { appSessionId: HERE })));
    await frames();
    const element = page();
    expect(element).not.toBeNull();
    for (const [place, left] of [['main', 0], ['side', 900]] as const) {
      box = { left, top: 40, right: left + 500, bottom: 640 };
      act(() => void moveTab(id, { place }));
      await frames();
      expect(page()).toBe(element);
      expect(places().at(-1)).toMatchObject({ rect: { x: left, y: 40, width: 500, height: 600 }, claim: false });
    }
    expect(new Set(places().map((report) => report.paneId)).size).toBe(1);
    expect(places().filter((report) => report.claim)).toHaveLength(1);
    expect(places().every((report) => report.rect !== null)).toBe(true);
  });

  it('a Browser in the main area lets go of the page under a sheet, which the page would cover, and takes it back', async () => {
    const other = probeTool('files');
    offs.push(registerPanelTool(other.tool));
    let id = '';
    act(() => void (id = panelHost.addTool('browser', { appSessionId: HERE })));
    act(() => void moveTab(id, { place: 'main' }));
    act(() => void panelHost.addTool('files', { appSessionId: HERE }));
    await frames();
    expect(places().at(-1)!.rect).not.toBeNull();
    act(() => setWindowWidth(600));
    await frames();
    expect(places().at(-1)!.rect).toBeNull();
    act(() => setWindowWidth(1440));
    await frames();
    expect(places().at(-1)).toMatchObject({ rect: expect.anything(), claim: true });
  });

  it('a page’s own tab in the right sidebar stays placed while the sidebar is maximized or a sheet', async () => {
    act(() => useLayout.getState().openTab({ kind: 'browser', appSessionId: HERE, browserTabId: T1 }));
    act(() => void moveTab(`browser:${HERE}:${T1}`, { place: 'side' }));
    await frames();
    act(() => useLayout.getState().setPanel({ maximized: true }));
    await frames();
    act(() => setWindowWidth(600));
    await frames();
    expect(places().length).toBeGreaterThan(0);
    expect(places().every((report) => report.rect !== null)).toBe(true);
  });
});

// U12a (the UX wave's U12, l9-browser-delivery-06; Interfaces §D): a device size sizes the page's element (and so the
// view, through the placement) inside the page box, centred and top-aligned; the box's size is the room the pane tells
// its surface while it holds the view.
describe('a device size (U12a)', () => {
  const MOBILE = { width: 375, height: 812 };
  let room = { left: 0, top: 40, right: 1000, bottom: 1140 };
  const rectOf = (r: { left: number; top: number; right: number; bottom: number }) =>
    ({ ...r, x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top, toJSON: () => r }) as DOMRect;
  const pageOf = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-browser-pane]')!;
  const boxOf = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-browser-page-box]')!;
  const resizeRoom = async (next: typeof room) => {
    room = next;
    await act(async () => void window.dispatchEvent(new Event('resize')));
    await frames();
  };
  beforeEach(() => {
    room = { left: 0, top: 40, right: 1000, bottom: 1140 };
    // happy-dom lays nothing out: the box is the room; the page's element fills it, or with a size of its own sits as
    // the box's flex centring lays it, top-aligned
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      if (this.matches('[data-browser-page-box]') || this.matches('[data-browser-column]')) return rectOf(room); // the box tops its column
      if (!this.matches('[data-browser-pane]')) return rectOf({ left: 0, top: 0, right: 0, bottom: 0 });
      const width = parseFloat(this.style.width);
      const height = parseFloat(this.style.height);
      if (!Number.isFinite(width)) return rectOf(room);
      const left = room.left + (room.right - room.left - width) / 2;
      return rectOf({ left, top: room.top, right: left + width, bottom: room.top + height });
    });
  });

  it('draws the page at the size, centred and top-aligned in its box, and the placement reports that rect', async () => {
    const { container } = render(<BrowserPane tab={tab({ viewport: MOBILE })} surface="panel" />);
    await frames();
    const page = pageOf(container);
    expect([page.style.width, page.style.height]).toEqual(['375px', '812px']);
    expect(boxOf(container).className).toMatch(/\bjustify-center\b/);
    expect(boxOf(container).className).toMatch(/\bitems-start\b/);
    expect(places().at(-1)).toMatchObject({ rect: { x: 313, y: 40, width: 375, height: 812 } });
  });

  it('at a page zoom the element is that many times as large, and Responsive fills the box again', async () => {
    const { container, rerender } = render(<BrowserPane tab={tab({ viewport: MOBILE, zoom: 1.25 })} surface="panel" />);
    await frames();
    expect([pageOf(container).style.width, pageOf(container).style.height]).toEqual(['469px', '1015px']);
    rerender(<BrowserPane tab={tab({ viewport: null, zoom: 1.25 })} surface="panel" />);
    await frames();
    expect([pageOf(container).style.width, pageOf(container).style.height]).toEqual(['', '']);
    expect(places().at(-1)).toMatchObject({ rect: { x: 0, y: 40, width: 1000, height: 1100 } });
  });

  // UX wave U6b-5b (decision 35): the element is in the window's CSS pixels, so the app window's factor divides it; a change
  // of the factor alone redraws it and reports the new rect
  it('at the app window’s 200 % draws Mobile 188 CSS pixels wide, redrawn by the factor alone', async () => {
    try {
      const { container } = render(<BrowserPane tab={tab({ viewport: MOBILE })} surface="panel" />);
      await frames();
      expect(pageOf(container).style.width).toBe('375px'); // the control: at 100 % the size itself
      act(() => useZoom.setState({ factor: 2 }));
      await frames();
      expect([pageOf(container).style.width, pageOf(container).style.height]).toEqual(['188px', '406px']);
      expect(places().at(-1)).toMatchObject({ rect: { x: 406, y: 40, width: 188, height: 406 } });
    } finally {
      useZoom.setState({ factor: 1 });
    }
  });

  // UX wave U6b-5b (decision 35, decision 27): the room carries the element's rect as the placement sent it, so the chip
  // reads the placed edges: at 125 % Mobile is 300 × 650 CSS pixels, centred at 350 from a top of 158
  it('tells its surface where the page’s element sits, the rect its placement sent main', async () => {
    room = { left: 0, top: 158, right: 1000, bottom: 1258 };
    const onRoom = vi.fn();
    try {
      act(() => useZoom.setState({ factor: 1.25 }));
      render(<BrowserPane tab={tab({ viewport: MOBILE })} surface="panel" onRoom={onRoom} />);
      await frames();
      expect(places().at(-1)).toMatchObject({ rect: { x: 350, y: 158, width: 300, height: 650 } });
      expect(onRoom).toHaveBeenLastCalledWith({ width: 1000, height: 1100, placed: { x: 350, y: 158, width: 300, height: 650 }, scale: 1 });
      act(() => useZoom.setState({ factor: 1 }));
      await frames();
      expect(places().at(-1)).toMatchObject({ rect: { x: 313, y: 158, width: 375, height: 812 } });
      expect(onRoom).toHaveBeenLastCalledWith({ width: 1000, height: 1100, placed: { x: 313, y: 158, width: 375, height: 812 }, scale: 1 }); // it follows the element
    } finally {
      useZoom.setState({ factor: 1 });
    }
  });

  // The branch review (scalpel-3#2): the two edges the pane measured, which main gets, can be a pixel under the nominal
  // size; the room carries that rect, not the origin alone
  it('tells its surface the rect exactly as sent, when its measured edges are a pixel under the nominal size', async () => {
    const onRoom = vi.fn();
    try {
      act(() => useZoom.setState({ factor: 0.8 }));
      const { container } = render(<BrowserPane tab={tab({ viewport: MOBILE, zoom: 0.75 })} surface="panel" onRoom={onRoom} />);
      await frames();
      expect(pageOf(container).style.width).toBe('352px'); // 375 × 0.75 ÷ 0.8, rounded
      vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
        if (this.matches('[data-browser-page-box]') || this.matches('[data-browser-column]')) return rectOf(room);
        // 352 CSS pixels laid out in device pixels' layout units at 80 % (563.2 snapped to 563.1875): 351.99 wide, 351
        // apart once each edge is rounded
        if (this.matches('[data-browser-pane]')) return rectOf({ left: 324.5, top: 40, right: 676.49, bottom: 801 });
        return rectOf({ left: 0, top: 0, right: 0, bottom: 0 });
      });
      await resizeRoom({ ...room });
      const sent = places().at(-1)!.rect;
      expect(sent).toEqual({ x: 325, y: 40, width: 351, height: 761 });
      expect(onRoom).toHaveBeenLastCalledWith({ width: 1000, height: 1100, placed: sent, scale: 1 });
    } finally {
      useZoom.setState({ factor: 1 });
    }
  });

  // The branch review (scalpel-3#1): the page measures its size in device pixels, so the reading needs the display's
  // scale: the window's devicePixelRatio is that scale times the app's factor
  it('tells its surface the display’s scale, the window’s device pixel ratio over the app’s factor', async () => {
    const ratio = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    const onRoom = vi.fn();
    room = { left: 0, top: 40, right: 150, bottom: 340 }; // a room that cuts Mobile at 125 % and at 200 % alike
    try {
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2.5 });
      act(() => useZoom.setState({ factor: 1.25 }));
      render(<BrowserPane tab={tab({ viewport: MOBILE })} surface="panel" onRoom={onRoom} />);
      await frames();
      expect(onRoom).toHaveBeenLastCalledWith(expect.objectContaining({ scale: 2 }));
      // the page's zoom reaches the window before the event: sampled then, the ratio over the old factor is off...
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 4 });
      await resizeRoom({ ...room });
      expect(onRoom).toHaveBeenLastCalledWith(expect.objectContaining({ scale: 3 }));
      // ...and the event's change of factor samples it again, the element and the room unchanged
      act(() => useZoom.setState({ factor: 2 }));
      await frames();
      expect(onRoom).toHaveBeenLastCalledWith(expect.objectContaining({ scale: 2 }));
    } finally {
      if (ratio) Object.defineProperty(window, 'devicePixelRatio', ratio);
      else delete (window as { devicePixelRatio?: number }).devicePixelRatio;
      useZoom.setState({ factor: 1 });
    }
  });

  // The branch review (scalpel-3#3): the pin is in the view's own pixels and the dock draws its caret from the column, so
  // the frame carries the view's inset in the column. A centred device size's inset follows the app's factor: in a room of
  // 375 CSS pixels Mobile fills it at 100 % and is 300 wide at 125 %, 37.5 in from the column's edge (38 once placed)
  it('draws the pin’s caret at the view’s inset in its column, which follows the app’s factor', async () => {
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')!;
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 375 });
    room = { left: 0, top: 40, right: 375, bottom: 1140 };
    try {
      const { container } = render(<BrowserPane tab={tab({ viewport: MOBILE })} surface="panel" />);
      await frames();
      const anchor = { kind: 'browser-element', locator: '#increment', label: 'button “Increment”', pageUrl: 'https://example.com/', css: '#increment' } as const;
      act(() => openCard(anchor, { appSessionId: A, placement: { kind: 'card', host: 'browser', hostId: dockOf(T1)!, rect: { x: 100, y: 200, width: 0, height: 0 } } }));
      const caret = () => container.querySelector('[data-card-caret]')?.getAttribute('data-card-caret');
      expect(caret()).toBe('100'); // the control: at 100 % Mobile fills the room, no inset
      act(() => useZoom.setState({ factor: 1.25 }));
      await frames();
      expect(places().at(-1)).toMatchObject({ rect: { x: 38, width: 300 } });
      expect(caret()).toBe('138');
    } finally {
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', width);
      act(() => useCommentCard.setState({ open: null }));
      useZoom.setState({ factor: 1 });
    }
  });

  // The task review of the fix wave: the pin is in CSS pixels from the view's native origin, which main rounds to a point
  // (decision 27), so the inset is that origin back in CSS pixels. At 50 % in a room of 999, Mobile is 750 wide and sent
  // from 125 (124.5 rounded); main places it at 63 points (62.5 rounded), which is 126 CSS pixels, not 125
  it('draws the pin’s caret from the view’s native origin as main rounds it, back in CSS pixels', async () => {
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')!;
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 999 });
    room = { left: 0, top: 40, right: 999, bottom: 1140 };
    try {
      act(() => useZoom.setState({ factor: 0.5 }));
      const { container } = render(<BrowserPane tab={tab({ viewport: MOBILE })} surface="panel" />);
      await frames();
      expect(places().at(-1)).toMatchObject({ rect: { x: 125, width: 750 } });
      const anchor = { kind: 'browser-element', locator: '#increment', label: 'button “Increment”', pageUrl: 'https://example.com/', css: '#increment' } as const;
      act(() => openCard(anchor, { appSessionId: A, placement: { kind: 'card', host: 'browser', hostId: dockOf(T1)!, rect: { x: 100, y: 200, width: 0, height: 0 } } }));
      expect(container.querySelector('[data-card-caret]')?.getAttribute('data-card-caret')).toBe('226');
    } finally {
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', width);
      act(() => useCommentCard.setState({ open: null }));
      useZoom.setState({ factor: 1 });
    }
  });

  it('a pane made narrower narrows the page, and widening it restores the size', async () => {
    const { container } = render(<BrowserPane tab={tab({ viewport: MOBILE })} surface="panel" />);
    await frames();
    await resizeRoom({ left: 0, top: 40, right: 300, bottom: 1140 });
    expect(pageOf(container).style.width).toBe('300px');
    expect(places().at(-1)).toMatchObject({ rect: { x: 0, y: 40, width: 300, height: 812 } });
    await resizeRoom({ left: 0, top: 40, right: 1000, bottom: 1140 });
    expect(pageOf(container).style.width).toBe('375px');
    expect(places().at(-1)).toMatchObject({ rect: { x: 313, y: 40, width: 375, height: 812 } });
  });

  it('the comment strip stays the column’s last child, under the box, and the floating card’s column beside the column', async () => {
    act(() => {
      useLayout.setState({
        ...showing(mainShowing(A)),
        regions: { ...LAYOUT_DEFAULTS.regions, panel: { ...LAYOUT_DEFAULTS.regions.panel, floating: true } },
        panelBySession: new Map([[A, { tabs: [{ id: 'browser:1', toolId: 'browser', pinned: false }], activeTabId: 'browser:1' }]]),
      });
      useFloatingCard.setState({ closed: false, column: null, columnDrag: null });
    });
    const { container } = render(<BrowserPane tab={tab({ viewport: MOBILE })} surface="panel" />);
    await frames();
    const column = container.querySelector('[data-browser-column]')!;
    expect([...column.children].map((child) => (child.matches('[data-browser-page-box]') ? 'box' : child.matches('[data-card-dock]') ? 'strip' : child.outerHTML))).toEqual(['box', 'strip']);
    expect([...boxOf(container).children]).toEqual([pageOf(container)]);
    expect(column.nextElementSibling!.matches('[data-browser-reserved-column]')).toBe(true);
  });

  it('tells its surface the box’s size while it holds the view; null once another pane takes it, and at unmount', async () => {
    const onRoom = vi.fn();
    const { rerender, unmount } = render(<BrowserPane tab={tab()} surface="panel" onRoom={onRoom} />);
    await frames();
    expect(onRoom).toHaveBeenLastCalledWith({ width: 1000, height: 1100, placed: { x: 0, y: 40, width: 1000, height: 1100 }, scale: 1 });
    await resizeRoom({ left: 0, top: 40, right: 700.6, bottom: 1140 });
    expect(onRoom).toHaveBeenLastCalledWith({ width: 700, height: 1100, placed: { x: 0, y: 40, width: 701, height: 1100 }, scale: 1 }); // whole points, never more than the box
    rerender(<BrowserPane tab={tab({ placedIn: { paneId: 'other', surface: 'main' } })} surface="panel" onRoom={onRoom} />);
    expect(onRoom).toHaveBeenLastCalledWith(null);
    rerender(<BrowserPane tab={tab({ placedIn: null })} surface="panel" onRoom={onRoom} />); // the other let go: this one claims
    expect(onRoom).toHaveBeenLastCalledWith({ width: 700, height: 1100, placed: { x: 0, y: 40, width: 701, height: 1100 }, scale: 1 });
    unmount();
    expect(onRoom).toHaveBeenLastCalledWith(null);
  });

  it('a pane showing “Shown in another pane” draws no size: its element fills the box', async () => {
    const { container, rerender } = render(<BrowserPane tab={tab({ viewport: MOBILE })} surface="panel" />);
    await frames();
    const paneId = places()[0]!.paneId as string;
    rerender(<BrowserPane tab={tab({ viewport: MOBILE, placedIn: { paneId, surface: 'panel' } })} surface="panel" />);
    rerender(<BrowserPane tab={tab({ viewport: MOBILE, placedIn: { paneId: 'other', surface: 'main' } })} surface="panel" />);
    expect(screen.getByText(BROWSER_COPY.shownElsewhere)).toBeTruthy();
    expect([pageOf(container).style.width, pageOf(container).style.height]).toEqual(['', '']);
  });
});
