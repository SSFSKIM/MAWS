// What the app's pages draw now (perf-under-load M14: docs/doperpowers/specs/2026-12-02-perf-under-load-design.md,
// Design §3, Interfaces §G), from each page's `attention.onScreen`: `shown`, this machine's sessions a page draws while
// it is not hidden, focused or not; `attended`, those it draws while it has the focus. Main's interest report sends both
// beside its set (interest.ts), so the engine host's idle release holds the session in front of the person and nothing
// else a tab merely keeps open. A page's sets end with the page.
import type { AppSessionId } from '@shared/graph/ids';
import type { ClientRef } from '@shared/ipc/client';
import type { CommandInput } from '@shared/ipc/schema';

export interface OnScreen {
  report(page: ClientRef, input: CommandInput<'attention.onScreen'>): void;
  shown(): ReadonlySet<AppSessionId>;
  attended(): ReadonlySet<AppSessionId>;
  onChange(listener: () => void): () => void; // a page's sets changed, or ended with it
}

export function createOnScreen(): OnScreen {
  const pages = new Map<string, { shown: ReadonlySet<AppSessionId>; attended: ReadonlySet<AppSessionId>; key: string }>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of [...listeners]) listener();
  };
  const union = (pick: 'shown' | 'attended') => {
    const all = new Set<AppSessionId>();
    for (const page of pages.values()) for (const id of page[pick]) all.add(id);
    return all;
  };
  return {
    report(page, { shown, attended }) {
      const key = JSON.stringify([[...shown].sort(), [...attended].sort()]);
      if (pages.get(page.id)?.key === key) return;
      if (!pages.has(page.id)) {
        let gone = false;
        page.onGone(() => {
          gone = true;
          if (pages.delete(page.id)) changed();
        }); // at once for a page already gone, which then draws nothing
        if (gone) return;
      }
      pages.set(page.id, { shown: new Set(shown as AppSessionId[]), attended: new Set(attended as AppSessionId[]), key });
      changed();
    },
    shown: () => union('shown'),
    attended: () => union('attended'),
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
