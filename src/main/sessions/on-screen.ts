// What the app's pages draw now (perf-under-load M12: docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-52;
// taken from M14's on-screen set without its attention half): from each page's `attention.onScreen`, `shown`, this
// machine's sessions a page draws while it is not hidden, focused or not. Main's interest report sends it beside its set
// (interest.ts), so the engine host lets go of a quiet follow whose session no page draws. A page's set ends with the page.
import type { AppSessionId } from '@shared/graph/ids';
import type { ClientRef } from '@shared/ipc/client';
import type { CommandInput } from '@shared/ipc/schema';

export interface OnScreen {
  report(page: ClientRef, input: CommandInput<'attention.onScreen'>): void;
  shown(): ReadonlySet<AppSessionId>;
  onChange(listener: () => void): () => void; // a page's set changed, or a page ended
}

export function createOnScreen(): OnScreen {
  const pages = new Map<string, { shown: ReadonlySet<AppSessionId>; key: string }>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of [...listeners]) listener();
  };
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
      pages.set(page.id, { shown: new Set(shown as AppSessionId[]), key });
      changed();
    },
    shown() {
      const all = new Set<AppSessionId>();
      for (const entry of pages.values()) for (const id of entry.shown) all.add(id);
      return all;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
