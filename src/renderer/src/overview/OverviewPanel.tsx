// The floating Overview (§5.2 as amended 2026-10-01, W5; owner's ruling, Claude Desktop's floating side chat as the
// pattern): the board in a panel over the main area, not a tab. The toolbar's button toggles it; ⌘0, the View menu and
// the palette open it (or bring focus back to it); Esc, the button and its close control close it. It is dragged by its
// header and resized from its corner, kept inside the main area, and its rect persists in `regions.overview`. The
// session behind it stays mounted and live. Opening moves focus to the panel itself, not to a card: a focused card
// answers its request with Enter and declines it with Esc, and Esc must first mean "close" (ArrowDown or Tab then
// reach the cards). Closing returns focus where it was; a layout change made from inside the panel (a card opening its
// session or moving it into the split, its request's Open session) closes it and leaves focus with the focused pane.
// The board inside is the Overview unchanged.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { OverviewRect } from '@shared/ipc/schema/layout';
import { focusPaneElement } from '../main/pane-dom';
import { useLayout } from '../stores/layout';
import { currentSet } from '../stores/layout-model';
import { Overview } from './Overview';
import { HiddenHeading } from '../ui/hidden-heading';
import { NamedGlyph } from '../ui/glyph';

const MIN = { width: 360, height: 240 };
// The first place: under the tab strip (40px) with a 12px gap, 16px clear of the sides and the bottom.
const DEFAULT = { width: 880, height: 640, top: 52, margin: 16 };
const PANEL_SELECTOR = '[data-overview-panel]';

// Focus onto the open panel.
export function focusOverview(): void {
  document.querySelector<HTMLElement>(PANEL_SELECTOR)?.focus();
}

// The rect inside an area of `bounds`: no smaller than the minimum (unless the area is), no larger than the area, and
// wholly inside it. With nothing stored, centred under the tab strip.
export function placeRect(stored: OverviewRect | null, bounds: { width: number; height: number }): OverviewRect {
  const fit = (value: number, min: number, max: number) => Math.round(Math.max(Math.min(min, max), Math.min(value, max)));
  const base = stored ?? firstPlace(bounds);
  const width = fit(base.width, MIN.width, bounds.width);
  const height = fit(base.height, MIN.height, bounds.height);
  return { width, height, x: fit(base.x, 0, bounds.width - width), y: fit(base.y, 0, bounds.height - height) };
}

function firstPlace(bounds: { width: number; height: number }): OverviewRect {
  const width = Math.min(DEFAULT.width, bounds.width - 2 * DEFAULT.margin);
  const height = Math.min(DEFAULT.height, bounds.height - DEFAULT.top - DEFAULT.margin);
  return { width, height, x: Math.round((bounds.width - width) / 2), y: DEFAULT.top };
}

function useSize(ref: RefObject<HTMLElement | null>): { width: number; height: number } | null {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

// Mounted over the main area (the element it fills is the area the panel moves in).
export function OverviewLayer() {
  const open = useLayout((s) => s.overviewOpen);
  const area = useRef<HTMLDivElement>(null);
  const bounds = useSize(area);
  return (
    <div ref={area} data-overview-area aria-hidden={!open || undefined} className="pointer-events-none absolute inset-0 z-30">
      {open && bounds && <OverviewPanel bounds={bounds} />}
    </div>
  );
}

type Gesture = { kind: 'move' | 'resize'; pointerX: number; pointerY: number; start: OverviewRect };

// UX wave U6b-5a (the branch panel's fix wave, sweep#6 and scalpel-2#3): Back and Forward name the element the
// Overview gives the keyboard back to when it closes, the tab of the place a step put under it (`keymap/visits.ts`).
// Named while it is open, it replaces the opener; named before it opens, it is the opener of that opening.
let openerOfMounted: { current: Element | null } | null = null;
let openerNamed: Element | null = null;
export function returnOverviewFocusTo(element: Element): void {
  if (openerOfMounted !== null) openerOfMounted.current = element;
  else openerNamed = element;
}

function OverviewPanel({ bounds }: { bounds: { width: number; height: number } }) {
  const stored = useLayout((s) => s.regions.overview);
  const paneIndex = useLayout((s) => currentSet(s.main).focusedPane);
  const panel = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<OverviewRect | null>(null); // the rect while a drag or resize moves it
  const gesture = useRef<Gesture | null>(null);
  const rect = live ?? placeRect(stored, bounds);

  // Focus comes in on open and goes back where it was on close, unless a session opened from inside took the stage.
  const opener = useRef<Element | null>(null);
  const restoreFocus = useRef(true);
  useEffect(() => {
    opener.current = openerNamed ?? document.activeElement;
    openerNamed = null;
    openerOfMounted = opener;
    focusOverview();
    return () => {
      if (openerOfMounted === opener) openerOfMounted = null;
      if (!restoreFocus.current) return;
      const back = opener.current;
      const usable = back instanceof HTMLElement && back.isConnected && back !== document.body;
      // UX wave U7b (the branch review): what a page opened meanwhile covers, the opener or the panes, cannot take the
      // keyboard; the page does.
      const page = document.querySelector<HTMLElement>('[data-region="page"]');
      if (page !== null && !(usable && back.closest('[inert], [hidden], [aria-hidden="true"]') === null)) page.focus({ preventScroll: true });
      else if (usable) back.focus();
      else focusPaneElement(currentSet(useLayout.getState().main).focusedPane);
    };
  }, []);

  // Whether a click or a key inside the panel is being dispatched. The panel's capture handlers set it and the next task
  // clears it: React runs the card's own bubble-phase handler from a separate native listener, and a microtask reset
  // would clear it before then. Where focus is cannot tell this: a background change can come while a card holds it.
  const acting = useRef(false);
  const markAction = () => {
    acting.current = true;
    setTimeout(() => {
      acting.current = false;
    }, 0);
  };

  // Any layout change an action inside the panel causes closes it and hands focus to the focused pane: a card's click or
  // Enter, a ⌘-click or ⌘Enter into the split, its request's Open session, the session already active included (that
  // reactivates or moves a tab without changing which one is active). A page opened from inside (a task line's Open, the
  // Task Board's B3 N9) closes it too, and the page takes the keyboard (the cleanup above). A change caused elsewhere (a
  // sidebar click, ⌘⇧J, a notification, a background removal) leaves it open.
  useEffect(
    () =>
      useLayout.subscribe((state, previous) => {
        if (!acting.current || !state.overviewOpen) return;
        if (state.main !== previous.main) {
          restoreFocus.current = false;
          state.setOverviewOpen(false);
          requestAnimationFrame(() => focusPaneElement(currentSet(useLayout.getState().main).focusedPane));
        } else if (state.destination !== null && state.destination !== previous.destination) state.setOverviewOpen(false);
      }),
    [],
  );

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      // An Overview behind a surface sheet or another hidden main region does not own this key.
      if (panel.current?.closest('[inert], [hidden], [aria-hidden="true"]')) return;
      // A nested modal or menu gets the first opportunity to consume Escape.
      if (document.querySelector('[aria-modal="true"], [role="menu"][data-state="open"]')) return;
      event.preventDefault();
      useLayout.getState().setOverviewOpen(false);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, []);

  const close = () => useLayout.getState().setOverviewOpen(false);
  const sessionCreated = () => {
    // Completion belongs to this panel's lifetime, not a replacement opened after it was dismissed.
    if (!panel.current) return;
    // The creator may outlive acting's task. Its new composer owns focus: neither the opener nor a pane-focus rAF
    // should take it back. Pending creation must not mark unrelated layout changes as actions inside this panel.
    restoreFocus.current = false;
    close();
  };

  const begin = (kind: Gesture['kind'], event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (kind === 'move' && (event.target as HTMLElement).closest('button'))) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId); // as the Resizer does: happy-dom has none
    gesture.current = { kind, pointerX: event.clientX, pointerY: event.clientY, start: rect };
  };
  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g) return;
    const dx = event.clientX - g.pointerX;
    const dy = event.clientY - g.pointerY;
    const next =
      g.kind === 'move'
        ? { ...g.start, x: g.start.x + dx, y: g.start.y + dy }
        : { ...g.start, width: g.start.width + dx, height: g.start.height + dy };
    setLive(placeRect(next, bounds));
  };
  const end = () => {
    if (!gesture.current) return;
    gesture.current = null;
    if (live) useLayout.getState().setOverviewRect(live);
    setLive(null);
  };

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label="Overview"
      data-overview-panel
      tabIndex={-1}
      onClickCapture={markAction}
      onKeyDownCapture={markAction}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        // From the panel itself, ArrowDown enters the board at its tab stop.
        if (event.key === 'ArrowDown' && event.target === event.currentTarget) {
          event.preventDefault();
          panel.current?.querySelector<HTMLElement>('[data-card][tabindex="0"]')?.focus();
          return;
        }
        // A card's request takes Esc first (its decline); only a key nobody handled closes the panel.
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        close();
      }}
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      className="pointer-events-auto absolute flex flex-col overflow-hidden rounded-lg border border-border-strong bg-bg shadow-float outline-none"
    >
      <div
        data-overview-header
        onPointerDown={(event) => begin('move', event)}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        className="flex h-9 shrink-0 cursor-grab items-center gap-2 border-b border-border bg-bg-raised pr-1.5 pl-4 select-none active:cursor-grabbing"
      >
        <HiddenHeading level={2}>Overview</HiddenHeading>{/* the word cut (W102): the strip is the layer's handle and its × */}
        {/* board ticket 815: the named glyph, its tooltip `Close · Esc`, which keyboard focus opens */}
        <NamedGlyph label="Close Overview" tip="Close" shortcut="Esc" onClick={close} className="ml-auto inline-flex size-6 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
          <span aria-hidden className="text-ui leading-none">
            ×
          </span>
        </NamedGlyph>
      </div>
      <div className="min-h-0 flex-1">
        <Overview paneIndex={paneIndex} onSessionCreated={sessionCreated} />
      </div>
      <div
        aria-hidden
        data-overview-resize
        onPointerDown={(event) => begin('resize', event)}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        className="absolute right-0 bottom-0 size-4 cursor-nwse-resize"
      />
    </div>
  );
}
