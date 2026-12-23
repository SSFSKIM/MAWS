// The transcript keys' app side (UX wave U3b, landing 2, M7; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-
// rows-find.md, decision 21, Interfaces §I; the architect's key check of 2026-12-02): which session pane a key acts on,
// and what each of the five rows asks of it. A key pressed while a browser page holds the keyboard never reaches these
// handlers: main does not dispatch it (`src/main/menu.ts`, its test).
import type { AppSessionId } from '@shared/graph/ids';
import { PICKED_FROM_MENU } from '@shared/keymap/actions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isActionEnabled, runAction } from '../keymap/actions-runtime';
import { useLayout } from '../stores/layout';
import { resetShellStores } from '../test-support/shell-stores';
import { connectTranscriptKeys, sessionPaneForKeys } from './keys';
import { registerPaneControls, type PaneControls } from './view/pane-controls';

const SESSION = 'local:s-keys' as AppSessionId;
const FIVE = ['transcript.find', 'transcript.findNext', 'transcript.findPrevious', 'transcript.previousPrompt', 'transcript.nextPrompt'] as const;

// The shell's regions as the keys read them: the focused pane (`pane-0`) holding a transcript and a composer field, the
// side column, the card column and a page.
function shell() {
  document.body.innerHTML = `
    <section id="region-main" data-region="main">
      <div id="pane-0" data-pane="0"><div class="transcript"><div tabindex="-1" data-row="">a row</div></div><textarea aria-label="composer"></textarea></div>
    </section>
    <section id="region-panel" data-region="panel"><input aria-label="find in page" /></section>
    <aside data-region="cards"><button>card</button></aside>
    <section id="region-page" data-region="page"><button>page</button></section>`;
  const root = document.querySelector<HTMLElement>('.transcript')!;
  const find = { open: vi.fn(), step: vi.fn() };
  const controls: PaneControls = { root, prompt: vi.fn(), find };
  const off = registerPaneControls(controls);
  return { controls, find, off, el: (selector: string) => document.querySelector<HTMLElement>(selector)! };
}

describe('the session pane a transcript key acts on', () => {
  let offKeys: () => void;
  let scene: ReturnType<typeof shell>;
  beforeEach(() => {
    resetShellStores();
    useLayout.getState().openTab({ kind: 'session', appSessionId: SESSION });
    scene = shell();
    offKeys = connectTranscriptKeys();
  });
  afterEach(() => {
    offKeys();
    scene.off();
    document.body.innerHTML = '';
  });

  it('registers the five, so the menu items are enabled', () => {
    for (const id of FIVE) expect(isActionEnabled(id), id).toBe(true);
  });

  it('is the focused pane’s when the focus is on the page’s body (a click on a transcript’s bare area leaves it there)', () => {
    expect(document.activeElement).toBe(document.body);
    expect(sessionPaneForKeys()).toBe(scene.controls);
    runAction('transcript.previousPrompt');
    runAction('transcript.nextPrompt');
    expect(scene.controls.prompt).toHaveBeenNthCalledWith(1, -1, 'transcript');
    expect(scene.controls.prompt).toHaveBeenNthCalledWith(2, 1, 'transcript');
  });

  it('jumps from the transcript when the focus is in it, and from elsewhere when it is in the pane’s composer', () => {
    scene.el('[data-row]').focus();
    runAction('transcript.nextPrompt');
    scene.el('textarea').focus();
    runAction('transcript.previousPrompt');
    expect(vi.mocked(scene.controls.prompt).mock.calls).toEqual([[1, 'transcript'], [-1, 'elsewhere']]);
  });

  it('asks the pane’s find to open and to step', () => {
    runAction('transcript.find');
    runAction('transcript.findNext');
    runAction('transcript.findPrevious');
    expect(scene.find.open).toHaveBeenCalledTimes(1);
    expect(scene.find.step.mock.calls).toEqual([[1], [-1]]);
  });

  it('does nothing in a pane whose transcript offers no find yet', () => {
    (scene.controls as { find: PaneControls['find'] }).find = null;
    expect(() => FIVE.slice(0, 3).forEach((id) => runAction(id))).not.toThrow();
  });

  for (const [where, selector] of [['the side column (a browser’s find field)', '#region-panel input'], ['the card column', '[data-region="cards"] button'], ['an open page', '#region-page button']] as const) {
    it(`is none with the focus in ${where}`, () => {
      scene.el(selector).focus();
      expect(sessionPaneForKeys()).toBeNull();
      for (const id of FIVE) runAction(id);
      expect(scene.controls.prompt).not.toHaveBeenCalled();
      expect(scene.find.open).not.toHaveBeenCalled();
      expect(scene.find.step).not.toHaveBeenCalled();
    });
  }

  // Peers M3 (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §7): a transcript the side column mounts (a peer's,
  // in the Peers tool's drill-in) answers a key while the focus is inside it; any other focus there still answers none
  it('is the side column’s transcript while the focus is inside it, and its find opens there', () => {
    const panel = scene.el('#region-panel');
    panel.insertAdjacentHTML('beforeend', '<div class="peer-transcript"><div tabindex="-1" data-peer-row="">a peer’s row</div></div>');
    const peer: PaneControls = { root: scene.el('.peer-transcript'), prompt: vi.fn(), find: { open: vi.fn(), step: vi.fn() } };
    const off = registerPaneControls(peer);
    try {
      scene.el('[data-peer-row]').focus();
      expect(sessionPaneForKeys()).toBe(peer);
      runAction('transcript.find');
      expect(peer.find!.open).toHaveBeenCalledOnce();
      expect(scene.find.open).not.toHaveBeenCalled();
      scene.el('#region-panel input').focus();
      expect(sessionPaneForKeys()).toBeNull();
    } finally {
      off();
    }
  });

  // Session tabs, Binding 4: a press on a transcript's text leaves nothing focused, and the place used last says whose it was
  it('is the right sidebar’s conversation with nothing focused and the sidebar used last', () => {
    const GUEST = 'local:s-guest' as AppSessionId;
    useLayout.getState().openSession(GUEST, { here: { place: 'side' } });
    scene.el('#region-panel').insertAdjacentHTML('beforeend', `<div data-conversation="${GUEST}"><div class="guest-transcript"></div></div>`);
    const guest: PaneControls = { root: scene.el('.guest-transcript'), prompt: vi.fn(), find: null };
    const off = registerPaneControls(guest);
    try {
      expect(sessionPaneForKeys()).toBe(guest);
      useLayout.getState().focusPlace('main');
      expect(sessionPaneForKeys()).toBe(scene.controls);
    } finally {
      off();
    }
  });

  // the architect's ruling on a click: main sends a row picked from the menu, and only one, wherever the page's focus sat
  // (a browser page held the keyboard, and the page's own focus is stale in the side column)
  it('is the focused pane’s for a row picked from the menu, the focus in the side column notwithstanding', () => {
    scene.el('#region-panel input').focus();
    expect(sessionPaneForKeys(true)).toBe(scene.controls);
    runAction('transcript.nextPrompt', PICKED_FROM_MENU);
    runAction('transcript.find', PICKED_FROM_MENU);
    expect(scene.controls.prompt).toHaveBeenCalledExactlyOnceWith(1, 'elsewhere');
    expect(scene.find.open).toHaveBeenCalledOnce();
  });

  it('is none for a row picked from the menu while a modal dialog owns the focus', () => {
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('data-state', 'open');
    dialog.appendChild(document.createElement('input')).focus();
    runAction('transcript.nextPrompt', PICKED_FROM_MENU);
    expect(scene.controls.prompt).not.toHaveBeenCalled();
  });

  it('is none while a modal dialog owns the focus, whatever its name (Settings’ has none)', () => {
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('data-state', 'open');
    dialog.appendChild(document.createElement('input')).focus();
    expect(sessionPaneForKeys()).toBeNull();
    runAction('transcript.previousPrompt');
    expect(scene.controls.prompt).not.toHaveBeenCalled();
  });

  it('is none when the focused pane’s tab is not a session’s', () => {
    useLayout.getState().openTab({ kind: 'diagnostics' });
    expect(sessionPaneForKeys()).toBeNull();
    runAction('transcript.nextPrompt');
    expect(scene.controls.prompt).not.toHaveBeenCalled();
  });

  it('is none when the focused pane mounts no transcript', () => {
    scene.off();
    expect(sessionPaneForKeys()).toBeNull();
  });
});
