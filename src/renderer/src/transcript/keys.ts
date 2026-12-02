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
import { paneControlsIn, type PaneControls } from './view/pane-controls';

// The regions a key pressed from acts on no session pane: the side column, the card column and an open page.
const OUTSIDE_PANES = '#region-panel, [data-region="cards"], #region-page';

/** The session pane a transcript key acts on now, or null (decision 21): none while a modal dialog owns the focus or the
 *  focus is in a region outside the panes; else the layout's focused pane, when its tab on screen is a session's and it
 *  mounts a transcript. The focus on the page's body (a click on a transcript's bare area leaves it there) counts as the
 *  focused pane's. A row `picked` in the menu acts on that pane wherever the focus sat: the person asked for the
 *  session's act, and the focus may be stale where a browser page held the keyboard. */
export function sessionPaneForKeys(picked = false): PaneControls | null {
  if (modalOwnsFocus()) return null;
  if (!picked && document.activeElement?.closest(OUTSIDE_PANES)) return null;
  if (focusedSession() === null) return null;
  const pane = document.getElementById(paneDomId(useLayout.getState().main.focusedPane));
  return pane === null ? null : paneControlsIn(pane);
}

// Where the keyboard was: in the transcript, or on nothing (the page itself), or elsewhere in the pane (its composer).
const fromOf = (controls: PaneControls): 'transcript' | 'elsewhere' => {
  const active = document.activeElement;
  return active === null || active === document.body || controls.root.contains(active) ? 'transcript' : 'elsewhere';
};

const HANDLERS: Record<'transcript.find' | 'transcript.findNext' | 'transcript.findPrevious' | 'transcript.previousPrompt' | 'transcript.nextPrompt', (controls: PaneControls) => void> = {
  'transcript.find': (controls) => controls.find?.open(),
  'transcript.findNext': (controls) => controls.find?.step(1),
  'transcript.findPrevious': (controls) => controls.find?.step(-1),
  'transcript.previousPrompt': (controls) => controls.prompt(-1, fromOf(controls)),
  'transcript.nextPrompt': (controls) => controls.prompt(1, fromOf(controls)),
};

export function connectTranscriptKeys(): () => void {
  const offs = (Object.keys(HANDLERS) as (keyof typeof HANDLERS & ActionId)[]).map((id) =>
    registerAction(id, (arg) => {
      const controls = sessionPaneForKeys(arg === PICKED_FROM_MENU);
      if (controls) HANDLERS[id](controls);
    }),
  );
  return () => offs.forEach((off) => off());
}
