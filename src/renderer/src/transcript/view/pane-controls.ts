// What a mounted session transcript offers the transcript keys, and the one registry the app's side finds it in by the
// pane that holds it (UX wave U3b, landing 2, M7; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md,
// Interfaces §I). The transcript's side: it imports nothing of the app's, so the desk's mounts register too, and nothing
// there ever asks.

export interface PaneControls {
  readonly root: HTMLElement; // the mounted transcript's root
  /** The previous (-1) or next (1) prompt brought to the pane's top; `from` says where the keyboard was (decision 24). */
  prompt(direction: -1 | 1, from: 'transcript' | 'elsewhere'): void;
  find: { open(): void; step(direction: -1 | 1): void } | null; // M10: the mount's lazy find host (view/find-host.tsx)
}

const registered: PaneControls[] = [];

export function registerPaneControls(controls: PaneControls): () => void {
  registered.push(controls);
  return () => {
    const at = registered.indexOf(controls);
    if (at !== -1) registered.splice(at, 1);
  };
}

/** The registered transcript inside that pane, the latest registered when two are; null when none is in the document. */
export function paneControlsIn(pane: HTMLElement): PaneControls | null {
  const inside = registered.filter((controls) => controls.root.isConnected && pane.contains(controls.root));
  return inside.findLast((controls) => controls.root.closest('[inert]') === null) ?? inside.at(-1) ?? null; // RW10: the one a far window covers is not the one in view
}

/** The registered transcript whose root holds `element`, the latest registered when two do; null when none (Peers M3). */
export function paneControlsHolding(element: Element): PaneControls | null {
  return registered.findLast((controls) => controls.root.isConnected && controls.root.contains(element)) ?? null;
}

// What each of the five keys does to the pane it acts on (decisions 20, 24 and 32). One table, which the app's handlers
// run once they have picked the pane (`transcript/keys.ts`) and which the transcript harness runs on its one transcript.
export type PaneKey = 'transcript.find' | 'transcript.findNext' | 'transcript.findPrevious' | 'transcript.previousPrompt' | 'transcript.nextPrompt';

const TEXT_INPUTS = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number']);
// A field a person types in: a text input, a textarea, or editable content (an inline editor's)
const isField = (element: Element): boolean =>
  element instanceof HTMLTextAreaElement ||
  (element instanceof HTMLInputElement ? TEXT_INPUTS.has(element.getAttribute('type')?.toLowerCase() ?? '') : element.closest('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]') !== null);

// Where the keyboard was: in the transcript, or on nothing (the page itself), or elsewhere: in a field, the find bar's
// and an inline editor's inside the transcript included, or elsewhere in the pane (its composer). Decision 24 keeps the
// caret in a field.
const fromOf = (controls: PaneControls): 'transcript' | 'elsewhere' => {
  const active = document.activeElement;
  if (active === null || active === document.body) return 'transcript';
  return controls.root.contains(active) && !isField(active) ? 'transcript' : 'elsewhere';
};

export const PANE_KEYS: Readonly<Record<PaneKey, (controls: PaneControls) => void>> = {
  'transcript.find': (controls) => controls.find?.open(),
  'transcript.findNext': (controls) => controls.find?.step(1),
  'transcript.findPrevious': (controls) => controls.find?.step(-1),
  'transcript.previousPrompt': (controls) => controls.prompt(-1, fromOf(controls)),
  'transcript.nextPrompt': (controls) => controls.prompt(1, fromOf(controls)),
};
