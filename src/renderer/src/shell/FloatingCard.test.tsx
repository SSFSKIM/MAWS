// P3-G (§D1.4): the floating card inside C5's real Shell. The composer slot is a probe that registers a focus target as
// C7's composer does. The card's walk through float, Close, the bar and Dock is e2e/panel.spec.ts's.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { record } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { registerShellActions } from '../app/shell-actions';
import { Shell } from '../app/Shell';
import { registerSlot, resetSlots } from '../app/slots';
import { DockedCardFrame } from '../composer/docked/DockedCardFrame';
import { registerFocusTarget, useComposerStore } from '../stores/composer';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { mainShowing } from '../test-support/panel';
import { resetShellStores } from '../test-support/shell-stores';
import { dockPanel, floatPanel, useColumnWidth, useFloatingCard } from './floating';
import { ChromePill } from './FloatingPill'; // P3-F (F-shell)
import { resetMarkup, useMarkup } from '../markup/session'; // P3-G (M4)
import { resetMarkupSurfaces, useRegionMarkupSurface } from '../markup/surface'; // P3-G (M4)
import { EditorHostScopeContext } from '../panel/editor-host'; // P3-G (M4)
import { RegionControls, StripControls } from '../panel/PanelHeader';
import { CommentCardHost } from '../side/card/CardHost'; // P3-G (M4)
import { fail, installFakeMain, ok } from '../test-support/code'; // P3-G (M4)
import { showing as spaceShowing } from '../test-support/spaces';

vi.mock('../app/Diagnostics', () => ({ Diagnostics: () => <section aria-label="Diagnostics">diagnostics</section> }));

// The region's controls as the side column's first strip draws them (UX wave U8b, M2), in a header row as before; over a
// tab, its Mark up first.
const PanelControls = ({ tabId }: { tabId?: string }) => (
  <div data-editor-header>
    {tabId === undefined ? <RegionControls hide={() => {}} /> : <StripControls tab={{ id: tabId, toolId: tabId.split(':')[0], pinned: false }} hide={() => {}} />}
  </div>
);

const A = at('app-a' as AppSessionId); // P5 O6 M2: the page's ids are addresses
const B = at('app-b' as AppSessionId);
const SURFACE = { id: 'files:probe', toolId: 'files', pinned: true };

function ProbeComposer({ appSessionId }: { appSessionId: AppSessionId; paneIndex: 0 | 1 }) {
  useEffect(
    () =>
      registerFocusTarget(appSessionId, {
        focusFrame: () => {},
      } as unknown as Parameters<typeof registerFocusTarget>[1]),
    [appSessionId],
  );
  return <div data-testid="composer" data-session={appSessionId} />;
}

const region = (name: string) => document.querySelector<HTMLElement>(`[data-region="${name}"]`)!;
const card = () => screen.queryByRole('region', { name: 'Session card' });
const bar = () => screen.queryByRole('region', { name: 'Chat' }); // UX wave U10b (§F.4): the float's bar
// happy-dom lays nothing out: the panel body is 1000 × 700, and a probe column (the browser pane's spacer) lies at
// (300, 220) in the window, `columnWidth()` wide and 560 high, under a layer at (300, 180).
function mockColumnLayout(columnWidth: () => number): void {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const r = this.hasAttribute('data-probe-column')
      ? { left: 300, top: 220, width: columnWidth(), height: 560 }
      : this.hasAttribute('data-floating-layer')
        ? { left: 300, top: 180, width: 1000, height: 700 }
        : { left: 0, top: 0, width: 0, height: 0 };
    return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => ({}) } as DOMRect;
  });
}
function probeColumn(): HTMLElement {
  const column = document.body.appendChild(document.createElement('div'));
  column.setAttribute('data-probe-column', '');
  return column;
}
const setWindowWidth = (width: number) => (window as unknown as { happyDOM: { setWindowSize(size: { width: number }): void } }).happyDOM.setWindowSize({ width });

let off: () => void;
beforeEach(() => {
  setWindowWidth(1440);
  resetShellStores();
  useSessions.setState({ records: new Map([[A, { ...record(A), title: { text: 'Alpha session', source: 'user' } }], [B, record(B)]]) });
  // A real open surface earns the panel column; absent stacks derive these legacy selections.
  useLayout.setState({ ...spaceShowing(mainShowing(A)), panelPinned: [SURFACE], panelActiveNoSession: SURFACE.id, panelBySession: new Map([[A, { tabs: [], activeTabId: SURFACE.id }]]) });
  registerSlot('panelHost', () => <PanelControls />);
  useFloatingCard.setState({ closed: false, column: null, columnDrag: null, pillHost: null });
  useComposerStore.setState({ focusTargets: new Map(), focusOnMount: new Set() });
  registerSlot('composer', ProbeComposer);
  off = registerShellActions(fakeClient({}).client);
});
afterEach(() => {
  cleanup();
  off();
  resetSlots();
  vi.restoreAllMocks();
});

describe('the floating card in the Shell', () => {
  it('offers a visible grip that also resizes with the keyboard', () => {
    mockColumnLayout(() => 420);
    useLayout.getState().setPanel({ floating: true });
    render(<Shell />);
    const before = Number.parseInt(card()!.style.width);
    const grip = screen.getByRole('button', { name: 'Resize session card top-left' });
    expect(grip.querySelector('svg')).not.toBeNull();
    fireEvent.keyDown(grip, { key: 'ArrowLeft' });
    expect(Number.parseInt(card()!.style.width)).toBe(before + 20);
  });

  // P3-F (F-shell, scalpel-4#5): Close unmounts the focused Close button with the card; what it leaves takes the
  // keyboard, so focus never drops to the body: here the chip a browser chrome's row hosts, in place of the bar (whose
  // own case is e2e/panel.spec.ts's)
  it('after Close, a browser chrome’s row’s chip has the keyboard', async () => {
    const user = userEvent.setup();
    registerSlot('panelHost', () => <ChromePill surface="panel" />);
    useLayout.getState().setPanel({ floating: true });
    render(<Shell />);
    await user.click(within(card()!).getByRole('button', { name: 'Close session card' }));
    expect(card()).toBeNull();
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show session card' }));
  });

  it('a drag of the divider 40 px past the maximum floats the panel, the drag’s start kept as its width', () => {
    render(<Shell />);
    const divider = within(region('panel')).getByRole('separator', { name: 'Resize right panel' });
    const max = Number(divider.getAttribute('aria-valuemax'));
    const start = Number(divider.getAttribute('aria-valuenow'));
    const remembered = useLayout.getState().regions.panel.width;
    act(() => void fireEvent.pointerDown(divider, { pointerId: 1, button: 0, clientX: 1000 }));
    act(() => void fireEvent.pointerMove(divider, { pointerId: 1, clientX: 1000 - (max - start) - 39 }));
    expect(useLayout.getState().regions.panel).toMatchObject({ floating: false, width: max });
    act(() => void fireEvent.pointerMove(divider, { pointerId: 1, clientX: 1000 - (max - start) - 40 }));
    expect(useLayout.getState().regions.panel).toMatchObject({ floating: true, width: remembered });
    expect(card()).not.toBeNull();
  });

  // M1 review: the card's session surface is a pane-focus boundary as the main pane is, so a request arriving while the
  // card's composer holds the keyboard takes it (DockedCardFrame reads the nearest `[data-pane]`), and Enter answers it.
  it('a docked request arriving while the card’s composer has focus takes the keyboard', () => {
    let arrive = () => {};
    function RequestProbe({ appSessionId }: { appSessionId: AppSessionId; paneIndex: 0 | 1 }) {
      const [pending, setPending] = useState(false);
      useEffect(() => void (arrive = () => setPending(true)), []);
      return (
        <div>
          <input aria-label="Message" hidden={pending} />
          {pending && (
            <DockedCardFrame appSessionId={appSessionId} title="Permission" onAccept={() => {}} onDecline={() => {}}>
              A request
            </DockedCardFrame>
          )}
        </div>
      );
    }
    registerSlot('composer', RequestProbe);
    useLayout.getState().setPanel({ floating: true });
    render(<Shell />);
    within(card()!).getByRole('textbox', { name: 'Message' }).focus();
    act(() => arrive());
    expect(document.activeElement).toBe(within(card()!).getByRole('group', { name: 'Permission' }));
  });

  // M2 (§D3): a pane over a native view (the browser's) reserves a column; the card lies on the column's rect, full
  // height, and is resized by its inner edge only. The live width goes to the store the pane reads (the page moves with
  // the drag); on release the column's measured width (what the page's floor left it) is written for the panel tab.
  // P4-B3 (parent Decision Log 15.7, its Decision Log 9 and 26): the column is on the right, its inner edge the left one.
  it('over a reserved column the card lies on the column’s rect and resizes from its left edge only', () => {
    let columnWidth = 430;
    mockColumnLayout(() => columnWidth);
    const column = probeColumn();
    let release = () => {};
    act(() => void (release = useFloatingCard.getState().reserveColumn(column)));
    useLayout.getState().setPanel({ floating: true });
    render(<Shell />);
    const shown = card()!;
    expect([shown.style.left, shown.style.top, shown.style.width, shown.style.height]).toEqual(['0px', '40px', '430px', '560px']);
    expect([...shown.querySelectorAll<HTMLElement>('[data-card-resize]')].map((handle) => handle.dataset.cardResize)).toEqual(['left']);
    expect(shown.classList).toContain('border-l');

    const edge = shown.querySelector<HTMLElement>('[data-card-resize="left"]')!;
    act(() => void fireEvent.pointerDown(edge, { pointerId: 1, button: 0, clientX: 730, clientY: 500 }));
    act(() => void fireEvent.pointerMove(edge, { pointerId: 1, clientX: 670, clientY: 400 }));
    expect(useFloatingCard.getState().columnDrag).toBe(490);
    act(() => void fireEvent.pointerMove(edge, { pointerId: 1, clientX: 960, clientY: 400 }));
    expect(useFloatingCard.getState().columnDrag, 'no narrower than the card’s minimum').toBe(360);
    act(() => void fireEvent.pointerMove(edge, { pointerId: 1, clientX: 670, clientY: 400 }));
    expect(useLayout.getState().regions.floatingCard).toEqual({});
    columnWidth = 470; // the page's 280 px floor held the column narrower than the drag
    act(() => void fireEvent.pointerUp(edge, { pointerId: 1, clientX: 670, clientY: 400 }));
    expect(useFloatingCard.getState().columnDrag).toBeNull();
    expect(useLayout.getState().regions.floatingCard).toEqual({ [SURFACE.id]: { w: 470, h: 420 } }); // the height kept for a floating card

    act(() => release());
    expect([card()!.style.right, card()!.style.bottom]).toEqual(['16px', '16px']);
    column.remove();
  });
  // M2 review: a column is layout only. A reservation arriving re-lays the card before paint, the card and its session
  // subtree stay mounted, and the composer that had the keyboard keeps it.
  it('a reservation arriving re-lays the open card in place: its composer stays mounted, with the keyboard', () => {
    function FocusComposer({ appSessionId }: { appSessionId: AppSessionId; paneIndex: 0 | 1 }) {
      const field = useRef<HTMLInputElement>(null);
      useEffect(
        () => registerFocusTarget(appSessionId, { focusFrame: () => field.current?.focus() } as unknown as Parameters<typeof registerFocusTarget>[1]),
        [appSessionId],
      );
      return <input ref={field} aria-label="Probe composer" />;
    }
    registerSlot('composer', FocusComposer);
    mockColumnLayout(() => 420);
    render(<Shell />);
    act(() => floatPanel());
    const original = screen.getByRole('textbox', { name: 'Probe composer' });
    expect(document.activeElement).toBe(original);
    const column = probeColumn();
    act(() => void useFloatingCard.getState().reserveColumn(column));
    expect(card()!.dataset.floatingCard).toBe('column');
    expect(screen.getByRole('textbox', { name: 'Probe composer' }), 'the same editor, never remounted').toBe(original);
    expect(document.activeElement).toBe(original);
    column.remove();
  });

  // M2 review: a column drag the card loses is abandoned, unwritten, and its live width never outlives it
  it('a column drag lost mid-way (the column released, the panel tab changed, the card docked) leaves the stored width in force', () => {
    mockColumnLayout(() => 430);
    const tabs = [
      { id: 'browser:1', toolId: 'browser', pinned: false },
      { id: 'browser:2', toolId: 'browser', pinned: false },
    ];
    useLayout.setState({ panelBySession: new Map([[A, { tabs, activeTabId: 'browser:1' }]]) });
    useLayout.getState().setFloatingCardSize('browser:2', { w: 512, h: 400 });
    useLayout.getState().setPanel({ floating: true });
    const width = renderHook(() => useColumnWidth('panel'));
    render(<Shell />);
    const drag = () => {
      const edge = card()!.querySelector<HTMLElement>('[data-card-resize="left"]')!; // P4-B3: the column's inner edge (parent Decision Log 15.7)
      act(() => void fireEvent.pointerDown(edge, { pointerId: 1, button: 0, clientX: 730, clientY: 500 }));
      act(() => void fireEvent.pointerMove(edge, { pointerId: 1, clientX: 670, clientY: 500 }));
      expect(useFloatingCard.getState().columnDrag).toBe(490);
      return edge;
    };
    const column = probeColumn();

    // the column released mid-drag (another pane took the page): the drag ends, and a late release writes nothing
    let release = () => {};
    act(() => void (release = useFloatingCard.getState().reserveColumn(column)));
    const edge = drag();
    act(() => release());
    expect(useFloatingCard.getState().columnDrag).toBeNull();
    act(() => void fireEvent.pointerUp(edge, { pointerId: 1, clientX: 670, clientY: 500 }));
    expect(useLayout.getState().regions.floatingCard).toEqual({ 'browser:2': { w: 512, h: 400 } });

    // the panel tab under the card changed mid-drag: over the other Browser tab its stored width wins
    act(() => void (release = useFloatingCard.getState().reserveColumn(column)));
    drag();
    act(() => useLayout.setState({ panelBySession: new Map([[A, { tabs, activeTabId: 'browser:2' }]]) }));
    expect(useFloatingCard.getState().columnDrag).toBeNull();
    expect(width.result.current).toBe(512);

    // docked by the keyboard mid-drag: the card unmounts, and floating again finds the stored width
    drag();
    act(() => dockPanel());
    expect(card()).toBeNull();
    expect(useFloatingCard.getState().columnDrag).toBeNull();
    act(() => floatPanel());
    expect(width.result.current).toBe(512);
    expect(useLayout.getState().regions.floatingCard).toEqual({ 'browser:2': { w: 512, h: 400 } });
    act(() => release());
    column.remove();
  });
});

// P3-G (§D4.1, the M4 review's ruling 2): the DOM route's still is the surface alone. The Shell's layers over panel
// content (the card's layer, the comment card's host) are hidden for the capture, never unmounted, and shown after it.
describe('a mark-up still taken under the open card', () => {
  const TAB = 'artifacts:1';
  const still = { mediaType: 'image/png', data: 'c3RpbGw=', width: 800, height: 500 } as const;
  afterEach(() => {
    resetMarkup();
    resetMarkupSurfaces();
    delete (window as { maws?: unknown }).maws;
  });

  // a viewer as the artifact viewer draws one: its body registered through the DOM route, the comment card's host in it
  function ViewerProbe() {
    const body = useRef<HTMLDivElement>(null);
    useRegionMarkupSurface(body, 'Sales dashboard', true);
    return (
      <div ref={body} data-probe-viewer>
        <CommentCardHost subject="subject-1" hostId="viewer" host="artifact-page" mode="panel" layout="anchored" accepts={() => false} frame={{ scale: 1, offset: { x: 0, y: 0 }, key: 'v2' }} visible />
      </div>
    );
  }

  it('hides the card’s layer and the comment card’s host while main takes the still, keeps both mounted, and shows them after', async () => {
    registerSlot('panelHost', () => (
      <>
        <PanelControls tabId={TAB} />
        <EditorHostScopeContext.Provider value={{ surface: 'panel', tabId: TAB }}>
          <ViewerProbe />
        </EditorHostScopeContext.Provider>
      </>
    ));
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const r = this.hasAttribute('data-probe-viewer') ? { left: 300, top: 180, width: 800, height: 500 } : { left: 0, top: 0, width: 0, height: 0 };
      return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => ({}) } as DOMRect;
    });
    useLayout.setState({ panelBySession: new Map([[A, { tabs: [{ id: TAB, toolId: 'artifacts', pinned: false }], activeTabId: TAB }]]) });
    useLayout.getState().setPanel({ floating: true });
    render(<Shell />);
    const shown = card()!;
    const occluders = () => [...document.querySelectorAll<HTMLElement>('[data-markup-occluder]')];
    const named = () =>
      occluders().map((el) =>
        el.hasAttribute('data-floating-layer') ? 'card layer' : el.hasAttribute('data-card-host') ? 'comment card host' : el.hasAttribute('data-toast-viewport') ? 'toast viewport' : el.tagName,
      );
    expect(named()).toEqual(['toast viewport', 'comment card host', 'card layer']); // P3-F (F-shell): the toasts too

    const during: { visibility: string[]; card: HTMLElement | null; rect: unknown }[] = [];
    installFakeMain((name, input) => {
      if (name !== 'layout.captureRegion') return fail(`unexpected ${name}`);
      during.push({ visibility: occluders().map((el) => el.style.visibility), card: document.querySelector('[data-floating-card]'), rect: input.rect }); // hidden, so no role query finds it
      return ok({ image: still });
    });
    await userEvent.click(within(region('panel')).getByRole('button', { name: 'Mark up' }));
    await waitFor(() => expect(useMarkup.getState().session).not.toBeNull());

    expect(during).toEqual([{ visibility: ['hidden', 'hidden', 'hidden'], card: shown, rect: { x: 300, y: 180, width: 800, height: 500 } }]);
    expect(occluders().map((el) => el.style.visibility)).toEqual(['', '', '']);
    expect(card()).toBe(shown);
  });

  it('shows them again when the capture fails', async () => {
    registerSlot('panelHost', () => (
      <>
        <PanelControls tabId={TAB} />
        <EditorHostScopeContext.Provider value={{ surface: 'panel', tabId: TAB }}>
          <ViewerProbe />
        </EditorHostScopeContext.Provider>
      </>
    ));
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const r = this.hasAttribute('data-probe-viewer') ? { left: 300, top: 180, width: 800, height: 500 } : { left: 0, top: 0, width: 0, height: 0 };
      return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => ({}) } as DOMRect;
    });
    useLayout.setState({ panelBySession: new Map([[A, { tabs: [{ id: TAB, toolId: 'artifacts', pinned: false }], activeTabId: TAB }]]) });
    useLayout.getState().setPanel({ floating: true });
    render(<Shell />);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.maws = {
      localMachine: TEST_MACHINE,
      invoke: async () => {
        throw new Error('the window went');
      },
      on: () => () => {},
    } as unknown as typeof window.maws;
    await userEvent.click(within(region('panel')).getByRole('button', { name: 'Mark up' }));
    await waitFor(() => expect(warn).toHaveBeenCalledWith('[markup] the still was not taken:', 'the window went'));
    expect(useMarkup.getState().session).toBeNull();
    expect([...document.querySelectorAll<HTMLElement>('[data-markup-occluder]')].map((el) => el.style.visibility)).toEqual(['', '', '']);
  });
});
