// Bytes saved as a download (the Task Board's B9, docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §52,
// K63): the one way a surface saves a linked copy, the page's and the app's alike. An object URL of the bytes typed as
// plain bytes, pressed through an anchor of the copy's name that stands in no document, so no navigation, no tab and no
// type a browser would run, and revoked once the press has been handed on.

/** The bytes as a download under `name`, through an anchor in no document, its object URL revoked after the press. */
export function saveBytes(name: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.rel = 'noopener';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
