// The transcript keys' app side (UX wave U3b, landing 2, M7; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-
// rows-find.md, decisions 20 to 22, Interfaces §I): the one rule for which session pane a key acts on, and the five menu
// rows' handlers, registered from `connectTranscript()`. The rows are menu rows: a region that handles one of the chords
// itself (an editor's search, Settings' field, a document's find, the browser's ⌘F in main) keeps it from the menu, which
// the architect's key check of 2026-12-02 confirmed on a Mac. A key a browser page receives and passes on reaches no
// handler here: main dispatches none of the five from an accelerator while a guest holds the keyboard; a click on the
// menu item comes marked as picked (`src/main/menu.ts`).
import { PICKED_FROM_MENU, type ActionId } from '@shared/keymap/actions';
import { focusedSession } from '../composer/ComposerAppKeys';
import { registerAction } from '../keymap/actions-runtime';
import { modalOwnsFocus } from '../keymap/shell-navigation';
import { paneDomId } from '../main/pane-dom';
import { useLayout } from '../stores/layout';
import { PANE_KEYS, paneControlsHolding, paneControlsIn, type PaneControls } from './view/pane-controls';

// The regions a key pressed from acts on no session pane: the side column, the card column and an open page. Peers M3
// (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §7): one case in the side column, a transcript it mounts (a
// peer's conversation in the Peers tool) answers while the focus is inside it; any other focus there answers none, so
// the browser's own find keeps working there.
const OUTSIDE_PANES = '#region-panel, [data-region="cards"], #region-page';
const SIDE_COLUMN = '#region-panel';

/** The session pane a transcript key acts on now, or null (decision 21): none while a modal dialog owns the focus or the
 *  focus is in a region outside the panes (but a transcript the side column mounts, while the focus is inside it:
 *  Peers M3); else the layout's focused pane, when its tab on screen is a session's and it mounts a transcript. The
 *  focus on the page's body (a click on a transcript's bare area leaves it there) counts as the focused pane's, or, with
 *  the right sidebar used last, as its conversation's. A row `picked` in the menu acts on that pane wherever the focus
 *  sat: the person asked for the session's act, and the focus may be stale where a browser page held the keyboard. */
export function sessionPaneForKeys(picked = false): PaneControls | null {
  if (modalOwnsFocus()) return null;
  const active = document.activeElement;
  if (!picked && active?.closest(SIDE_COLUMN)) return paneControlsHolding(active); // Peers M3
  if (!picked && active?.closest(OUTSIDE_PANES)) return null;
  const pane = document.getElementById(paneDomId(useLayout.getState().main.focusedPane));
  const reading = pane?.querySelector<HTMLElement>('[data-reading]'); // RW10: a conversation read in a tab of its own
  if (reading) return paneControlsIn(reading);
  const session = focusedSession();
  if (session === null) return null;
  const beside = document.querySelector<HTMLElement>(`${SIDE_COLUMN} [data-conversation="${CSS.escape(session)}"]`);
  if (beside !== null) return paneControlsIn(beside);
  return pane === null ? null : paneControlsIn(pane);
}

export function connectTranscriptKeys(): () => void {
  const offs = (Object.keys(PANE_KEYS) as (keyof typeof PANE_KEYS & ActionId)[]).map((id) =>
    registerAction(id, (arg) => {
      const controls = sessionPaneForKeys(arg === PICKED_FROM_MENU);
      if (controls) PANE_KEYS[id](controls);
    }),
  );
  return () => offs.forEach((off) => off());
}
