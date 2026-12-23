// Select All with no text field focused. Chromium's command (Edit ▸ Select All and ⌘A, src/main/menu.ts) then selects the
// whole document, the sidebar and the toolbars included, and says so first with a cancelable `selectstart` on the body. A
// field, an editor or a terminal's textarea is its own editing root, whose event is on that element, and a selection a
// pointer starts is on what is under it, so neither comes here: only the document's own select-all is answered, with the
// text the person is reading.
import { currentSet } from '../stores/layout-model';
import { useLayout } from '../stores/layout';
import { paneDomId } from '../main/pane-dom';

const TRANSCRIPT = '[data-transcript-scroller]';
// What a select-all from inside it takes: a conversation, wherever one is drawn, Review's diff, or another tool's body
const SURFACE = `${TRANSCRIPT}, .review-diff, [data-surface]`;

const elementOf = (node: Node | null): Element | null => (node instanceof Element ? node : (node?.parentElement ?? null));
const usable = (element: Element | null | undefined): element is Element => element != null && element.closest('[inert]') === null;

/** What Select All takes now: the surface that holds the keyboard, else the selection, else the focused pane's conversation, or its body where it shows none; null where nothing but the app's own controls would be. */
export function selectAllScope(): Element | null {
  const { destination, settings, overviewOpen, main } = useLayout.getState();
  if (settings !== null || overviewOpen || document.querySelector('[aria-modal="true"], [data-scrim]') !== null) return null;
  const focused = document.activeElement === document.body ? null : document.activeElement;
  const held = [focused, elementOf(document.getSelection()?.anchorNode ?? null)].map((element) => element?.closest(SURFACE)).find(usable);
  if (held) return held;
  if (destination !== null) return null;
  const body = document.getElementById(paneDomId(currentSet(main).focusedPane))?.querySelector('[role="tabpanel"]');
  if (!usable(body)) return null;
  const transcript = body.querySelector(TRANSCRIPT);
  if (transcript !== null) return transcript;
  return body.querySelector('[data-composer], [data-session-loading]') === null ? body : null; // a new chat has nothing to read
}

export function connectSelectAll(): () => void {
  const onSelectStart = (event: Event) => {
    if (event.target !== document.body && event.target !== document) return;
    event.preventDefault();
    const scope = selectAllScope();
    if (scope !== null) document.getSelection()?.selectAllChildren(scope);
  };
  document.addEventListener('selectstart', onSelectStart);
  return () => document.removeEventListener('selectstart', onSelectStart);
}
