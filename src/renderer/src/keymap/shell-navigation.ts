// Shell keyboard navigation uses the mounted DOM, not just persisted layout state: a narrow window, maximized
// surface or collapsed split can leave its content mounted but inert/hidden. Never move the keyboard into it.
import { useLayout } from '../stores/layout';
import { currentSet } from '../stores/layout-model';
import { focusPaneElement, focusSideElement } from '../main/pane-dom';
import { showSidebar } from '../app/shell-view';

// UX wave U6b-5a (M1, Interfaces §B): exported, for the attach of a terminal's selection (M2).
export function available(element: HTMLElement): boolean {
  for (let at: HTMLElement | null = element; at !== null; at = at.parentElement) {
    if (at.hidden || at.hasAttribute('inert') || at.getAttribute('aria-hidden') === 'true') return false;
    const style = getComputedStyle(at);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  }
  return true;
}

const FOCUSABLE = 'button, a[href], input:not([type="hidden"]), textarea, select, [tabindex], [contenteditable="true"]';

function firstControl(root: HTMLElement): HTMLElement | null {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)]
    .find((element) => element.tabIndex >= 0 && !element.matches(':disabled, [role="separator"]') && available(element)) ?? null;
}

function focus(element: HTMLElement): void {
  // An empty pane still needs a focus stop. Programmatic-only tabindex does not add an extra Tab stop.
  if (!element.matches(FOCUSABLE)) element.tabIndex = -1;
  element.focus({ preventScroll: true });
}

// UX wave U3b, landing 2 (M7, Interfaces §I): exported, the transcript keys' dialog case (`transcript/keys.ts`); by role, never
// by name (Settings' dialog has none)
export function modalOwnsFocus(): boolean {
  return document.activeElement?.closest('[role="dialog"][data-state="open"]:not([data-hover-card]), [role="alertdialog"][data-state="open"], [aria-modal="true"]') !== null;
}

interface FocusStop { root: HTMLElement; target: HTMLElement }
function stop(root: HTMLElement): FocusStop | null {
  if (!available(root)) return null;
  return { root, target: firstControl(root) ?? root };
}

function regionStops(): FocusStop[] {
  const sidebar = document.getElementById('region-sidebar');
  const main = document.getElementById('region-main');
  const panel = document.getElementById('region-panel');
  const result: FocusStop[] = [];
  const add = (root: HTMLElement | null) => {
    const next = root && stop(root);
    if (next) result.push(next);
  };
  add(sidebar);
  // UX wave U7b (M5, decision 8): an open page is the stop after the sidebar. The main area and the side column it covers
  // are inert and invisible, so the stops below pass over them as over any such region.
  add(document.getElementById('region-page'));
  if (main) {
    // The tab strip and pane body are distinct destinations. The chrome's portaled strips live outside region-main;
    // pair them with their pane, without treating tabs inside a tool's content as shell destinations.
    const panes = main.querySelectorAll<HTMLElement>('[data-pane]');
    if (panes.length === 0) add(main);
    for (const pane of panes) {
      const index = pane.getAttribute('data-pane');
      const strip = document.querySelector<HTMLElement>(`[data-chrome-pane="${index}"] [role="tablist"]`) ?? pane.querySelector<HTMLElement>('[data-pane-strip] [role="tablist"]');
      if (strip) {
        const next = stop(strip);
        const selected = strip.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
        if (next) result.push(selected && available(selected) ? { root: strip, target: selected } : next);
      }
      add(pane.querySelector<HTMLElement>('[role="tabpanel"]'));
    }
  }
  add(main?.querySelector<HTMLElement>('[data-region="cards"]') ?? null);
  if (panel && available(panel)) {
    // UX wave U8b (M2, decision 7): each group of the side column is two stops, its strip (its selected tab) and then
    // its tool's content, as a main pane's strip and body are. The strip's stop is its whole row, so focus on "+" or the
    // region's controls past the tabs is in it (fix round 1).
    const groups = panel.querySelectorAll<HTMLElement>('section[data-side-group]');
    if (groups.length > 0) {
      for (const group of groups) {
        const strip = group.querySelector<HTMLElement>('[role="tablist"]');
        const row = strip?.closest<HTMLElement>('[data-side-strip]') ?? strip;
        const tabs = strip && stop(strip);
        const selected = strip?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
        if (row && tabs) result.push({ root: row, target: selected && available(selected) ? selected : tabs.target });
        const next = contentStop(group);
        if (next) result.push(next);
      }
    } else {
      const next = stop(panel.querySelector<HTMLElement>('[data-panel-content]') ?? panel);
      if (next) result.push({ root: panel, target: next.target });
    }
  }
  return result;
}

// A side group's content stop: its surface, entered at the first control of its tool's content, else the content.
function contentStop(group: HTMLElement): FocusStop | null {
  const surface = group.querySelector<HTMLElement>('[data-surface]');
  const content = surface?.querySelector<HTMLElement>('[role="tabpanel"]');
  const next = content && stop(content);
  return surface && next ? { root: surface, target: next.target } : null;
}

// The surface of the side group whose strip has this tab selected, while the side column is on screen; else null.
export function sideSurfaceOf(tabId: string): HTMLElement | null {
  const panel = document.getElementById('region-panel');
  if (!panel || !available(panel)) return null;
  for (const group of panel.querySelectorAll<HTMLElement>('section[data-side-group]')) {
    const selected = group.querySelector<HTMLElement>('[role="tablist"] [role="tab"][aria-selected="true"]')?.closest<HTMLElement>('[data-tab-id]');
    if (selected?.dataset.tabId === tabId) return group.querySelector<HTMLElement>('[data-surface]');
  }
  return null;
}

// UX wave U6b-5a (M1, decision 2): F6's stop of the side group that shows this tab, where a surface's key leaves the
// keyboard when the tool takes none itself. False, and nothing moved, when no group shows the tab or a dialog holds the
// keyboard (as F6 itself).
export function focusSurfaceStop(tabId: string): boolean {
  if (modalOwnsFocus()) return false;
  const group = sideSurfaceOf(tabId)?.closest<HTMLElement>('section[data-side-group]');
  const next = group ? contentStop(group) : null;
  if (!next) return false;
  focus(next.target);
  return true;
}

export function focusRegion(delta: 1 | -1): void {
  if (modalOwnsFocus()) return;
  const stops = regionStops();
  if (stops.length === 0) return;
  const current = stops.findIndex(({ root }) => document.activeElement !== null && root.contains(document.activeElement));
  const index = current === -1 ? (delta === 1 ? 0 : stops.length - 1) : (current + delta + stops.length) % stops.length;
  focus(stops[index].target);
}

export function focusSidebar(): void {
  if (modalOwnsFocus()) return;
  showSidebar();
  const place = () => {
    const sidebar = document.getElementById('region-sidebar');
    const next = sidebar && stop(sidebar);
    if (next) focus(next.target);
    return next !== null;
  };
  // The explicit sidebar action reveals it (including the narrow-window overlay); region stepping never does.
  if (!place()) requestAnimationFrame(place);
}

/** The keyboard on the tab in front of the space shown: the main area's, or the right sidebar's where that lies over it. */
export function focusShownSpace(): void {
  const main = document.getElementById('region-main');
  if (main !== null && !available(main)) focusSideElement();
  else focusPaneElement(currentSet(useLayout.getState().main).focusedPane);
}

/** ⌥⌘] and ⌥⌘[: the tabs of the place the keyboard was last in, which keeps the keyboard. */
export function stepTab(delta: 1 | -1): void {
  const panel = document.getElementById('region-panel');
  if (useLayout.getState().focusedPlace === 'side' && panel && available(panel)) {
    useLayout.getState().cycleTab(delta);
    requestAnimationFrame(() => available(panel) && focusSideElement());
    return;
  }
  const main = document.getElementById('region-main');
  if (main && !available(main)) return;
  const focused = document.activeElement;
  const owner = focused?.closest('[data-chrome-pane]')?.getAttribute('data-chrome-pane') ?? focused?.closest('#region-main [data-pane]')?.getAttribute('data-pane');
  const pane = owner === '0' || owner === '1' ? Number(owner) as 0 | 1 : currentSet(useLayout.getState().main).focusedPane;
  useLayout.getState().focusPane(pane);
  useLayout.getState().cycleTab(delta);
  requestAnimationFrame(() => {
    const region = document.getElementById('region-main');
    const strip = document.querySelector<HTMLElement>(`[data-chrome-pane="${pane}"] [role="tablist"]`) ?? document.getElementById(`pane-${pane}`)?.querySelector<HTMLElement>('[data-pane-strip] [role="tablist"]');
    if (region && available(region) && strip && available(strip)) focusPaneElement(pane);
  });
}
