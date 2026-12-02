// The transcript keys' app side (UX wave U3b, landing 2: docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md,
// M7; Interfaces §I). SPIKE (decision 22; Probes, 1; Proof, 7): the five menu rows' handlers only write one console line
// each, so a person pressing the real keys in a built app can tell which side answered a press: the focused region's own
// search, or the menu row (its line). They are registered unconditionally, so the five menu items are enabled. The rest of
// M7 replaces them with `sessionPaneForKeys` and the real handlers once the architect reports the check's answer.
import type { ActionId } from '@shared/keymap/actions';
import { registerAction } from '../keymap/actions-runtime';

export const SPIKE_PREFIX = '[u3b2-keys]';

const SPIKE_IDS = ['transcript.find', 'transcript.findNext', 'transcript.findPrevious', 'transcript.previousPrompt', 'transcript.nextPrompt'] as const satisfies readonly ActionId[];

// An element as a short selector: its tag, its id and its first two classes.
const short = (element: Element) => {
  const id = element.id ? `#${element.id}` : '';
  const classes = Array.from(element.classList).slice(0, 2).map((name) => `.${name}`).join('');
  return `${element.tagName.toLowerCase()}${id}${classes}`;
};

// The landmarks around an element, innermost first: the ones that say which region holds the focus.
const LANDMARKS: readonly [string, (element: Element) => string][] = [
  ['.cm-editor', () => 'codemirror'],
  ['[data-file-viewer]', (element) => `file-viewer(editable=${element.getAttribute('data-editable') ?? '?'})`],
  ['.ProseMirror', () => 'prosemirror'],
  ['[data-composer]', () => 'composer'],
  ['.transcript', () => 'transcript'],
  ['[data-artifact-tab]', () => 'artifact-tab'],
  ['[data-browser-view]', (element) => `browser-view(${element.getAttribute('data-browser-view') ?? ''})`],
  ['[role="dialog"]', (element) => `dialog(${element.getAttribute('aria-label') ?? ''})`],
  ['[id^="pane-"]', (element) => element.id],
  ['[data-region]', (element) => `region=${element.getAttribute('data-region') ?? ''}`],
];

function landmarks(element: Element | null): string[] {
  const found: string[] = [];
  for (let at = element; at !== null; at = at.parentElement)
    for (const [selector, name] of LANDMARKS) if (at.matches(selector)) found.push(name(at));
  return found;
}

/** The spike's line for one press: the action, the focused element, the landmarks around it, and whether this window holds the keyboard. */
export function spikeLine(id: ActionId, doc: Document = document): string {
  const active = doc.activeElement;
  return `${SPIKE_PREFIX} ${id} active=${active ? short(active) : 'none'} in=[${landmarks(active).join(' < ')}] hasFocus=${doc.hasFocus()}`;
}

export function connectTranscriptKeys(): () => void {
  const offs = SPIKE_IDS.map((id) => registerAction(id, () => console.info(spikeLine(id))));
  return () => offs.forEach((off) => off());
}

// UX wave U3b, landing 2 (M7), red: the pane rule, stubbed until the implementation.
export function sessionPaneForKeys(): import('./view/pane-controls').PaneControls | null {
  return null;
}
