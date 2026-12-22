// Whether each page's native window is the focused one, told to that page (ticket 979): a page cannot read it for
// itself, since its document reports no focus while the in-app browser, a view of its own in the same window, holds the
// keys. The signal is the one `attended` reads (../sessions/on-screen.ts, `WindowFocus`). A page asks once it listens and
// is told of every change from then on; the focus passing between its document and the browser's view changes nothing
// here, so it is told nothing.
import type { ClientRef } from '@shared/ipc/client';
import type { WindowFocus } from '../sessions/on-screen';

export function tellWindowFocus(focus: WindowFocus, tell: (page: ClientRef, focused: boolean) => void): (page: ClientRef) => { focused: boolean } {
  const pages = new Map<string, { page: ClientRef; focused: boolean }>();
  focus.onChange(() => {
    for (const entry of pages.values()) {
      const now = focus.focused(entry.page);
      if (now === entry.focused) continue;
      entry.focused = now;
      tell(entry.page, now);
    }
  });
  return (page) => {
    const focused = focus.focused(page);
    const known = pages.has(page.id);
    pages.set(page.id, { page, focused });
    if (!known) page.onGone(() => void pages.delete(page.id)); // at once for a page already gone
    return { focused };
  };
}
