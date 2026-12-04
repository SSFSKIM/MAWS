// The document hidden, as a minimized window's or one on another Space is, and shown again (perf-under-load M7, board
// 951): what `useShown` reads from the document. Imported by tests only; a suite that hides it shows it again after.
export function setDocumentHidden(hidden: boolean): void {
  if (hidden) {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  } else {
    delete (document as { visibilityState?: unknown }).visibilityState;
    delete (document as { hidden?: unknown }).hidden;
  }
  document.dispatchEvent(new Event('visibilitychange'));
}
