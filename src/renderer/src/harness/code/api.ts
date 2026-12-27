// The `#panel` harness's code-tools surface, `window.__maws_harness.code` (C8c execution document, Interfaces *Harness
// API*). Types only, so the e2e project can import them. It reads what Review shows (its DOM and the stores behind it)
// and drives it as a reader would, over C8a's page; C8a's `panel` object is untouched.

export type ReviewSurface = 'panel' | 'tab'; // the panel's Review tool, or a diff tab in the page's left column

// UX wave U5b (M3): Review is one stack of sections; `mode` is what the stack draws.
export interface CodeHarnessReview {
  hunks: string[] | null; // the hunk texts, as Review draws them, of the file whose section is at the top of the stack (null: none to draw, or not loaded)
  hunk: { index: number; count: number } | null; // the counter's `data-index` and `data-count` (drawn `<index> / <count>`, grouped), 1-based
  mode: 'unified' | 'split';
  wrap: boolean;
  header: string;
}

export interface CodeHarnessApi {
  // The panel's Review when the panel shows it, else the diff tab in the left column; `surface` picks one.
  review(surface?: ReviewSurface): CodeHarnessReview | null;
  selectFile(path: string, surface?: ReviewSurface): void; // brings the file's section to the top of the stack
  setMode(mode: 'unified' | 'split', surface?: ReviewSurface): void; // through the View menu: read `review().mode` after
  toggleWrap(surface?: ReviewSurface): void; // through the View menu: read `review().wrap` after
}
