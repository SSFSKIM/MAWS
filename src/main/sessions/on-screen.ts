// What the app's pages draw now (perf-under-load: docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M12's
// DL-52 and M14's Design §3, Interfaces §G), from each page's `attention.onScreen`: `shown`, this machine's sessions a
// page draws while it is not hidden, focused or not. `attended` (M14) is what a page shows while its native window is
// the focused one: main reads that from the window, not the page, because the browser is a view of its own in the same
// window and can hold the keys while the page's document reports no focus (the M14 panel's scalpel-3#2). Main's interest
// report sends both beside its set (interest.ts), so the engine host lets go of a quiet follow whose session no page
// draws (M12), and its idle release holds the session in front of the person and nothing else a tab merely keeps open
// (M14). A page's sets end with the page.
import type { AppSessionId } from '@shared/graph/ids';
import type { ClientRef } from '@shared/ipc/client';
import type { CommandInput } from '@shared/ipc/schema';

export interface OnScreen {
  report(page: ClientRef, input: CommandInput<'attention.onScreen'>): void;
  shown(): ReadonlySet<AppSessionId>;
  attended(): ReadonlySet<AppSessionId>;
  onChange(listener: () => void): () => void; // a page's sets changed, a window's focus moved, or a page ended
}

export interface WindowFocus {
  focused(page: ClientRef): boolean; // the page's native window is the focused window
  onChange(listener: () => void): () => void; // some window gained or lost the focus
}

export function createOnScreen(focus: WindowFocus): OnScreen {
  const pages = new Map<string, { page: ClientRef; shown: ReadonlySet<AppSessionId>; key: string }>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of [...listeners]) listener();
  };
  const union = (pick: (entry: { page: ClientRef }) => boolean) => {
    const all = new Set<AppSessionId>();
    for (const entry of pages.values()) if (pick(entry)) for (const id of entry.shown) all.add(id);
    return all;
  };
  focus.onChange(() => {
    if (pages.size > 0) changed();
  });
  return {
    report(page, { shown }) {
      const key = JSON.stringify([...shown].sort());
      if (pages.get(page.id)?.key === key) return;
      if (!pages.has(page.id)) {
        let gone = false;
        page.onGone(() => {
          gone = true;
          if (pages.delete(page.id)) changed();
        }); // at once for a page already gone, which then draws nothing
        if (gone) return;
      }
      pages.set(page.id, { page, shown: new Set(shown as AppSessionId[]), key });
      changed();
    },
    shown: () => union(() => true),
    attended: () => union(({ page }) => focus.focused(page)),
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
