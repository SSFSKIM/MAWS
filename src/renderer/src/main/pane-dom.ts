// The panes' DOM handles: each pane's element id, and moving real focus into a pane (its active tab), which is what
// pane-scoped chords follow (they bind to the element that holds focus, not to the remembered focused pane).
export const paneDomId = (index: 0 | 1) => `pane-${index}`;

// A pane with no tab (W5: closing the last tab leaves pane 0 empty) takes focus on its first enabled control, the
// empty pane's Overview, so focus stays inside the pane rather than falling to the page.
export function focusPaneElement(index: 0 | 1): void {
  const pane = document.getElementById(paneDomId(index));
  // A tool can have its own selected tabs. Only the shell strip (portaled, or the legacy pane wrapper) owns this stop.
  const target = document.querySelector<HTMLElement>(`[data-chrome-pane="${index}"] [role="tab"][aria-selected="true"]`)
    ?? pane?.querySelector<HTMLElement>('[data-pane-strip] [role="tab"][aria-selected="true"]')
    ?? pane?.querySelector<HTMLElement>('[role="tabpanel"] button:not(:disabled)');
  target?.focus();
}

/** The keyboard on the tab in view in the right sidebar; false when none is. */
export function focusSideElement(): boolean {
  const tab = document.querySelector<HTMLElement>('#region-panel [data-side-group] [role="tablist"] [role="tab"][aria-selected="true"]');
  tab?.focus();
  return tab !== null;
}

/** The tab as its row draws it, in the main area or the right sidebar. */
export function tabElement(id: string): HTMLElement | null {
  const holder = document.querySelector<HTMLElement>(`[data-tab-id="${id.replace(/["\\]/g, '\\$&')}"]`);
  return holder?.getAttribute('role') === 'tab' ? holder : (holder?.querySelector<HTMLElement>('[role="tab"]') ?? null);
}

/** The keyboard on a tab once its row has drawn it: after a move, whose menu closes and whose first row lets it go. */
export function focusTabElement(id: string): void {
  requestAnimationFrame(() => requestAnimationFrame(() => tabElement(id)?.focus()));
}
