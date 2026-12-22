// The surface's look as a sealed frame is given it (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-
// files-html.md §36, Y30): the six colors of FRAME_VARS, each the surface's token of that name, and its font, the prose's
// size and the interface's family (`--text-prose`, `--font-ui`), read from the document's computed tokens; the scheme
// from its computed `color-scheme`. Read again whenever the root's theme changes (C1's signal is `data-theme` on
// <html>; a class or a style there moves tokens too), so a frame is made again in the new colors. One reading is shared
// by every frame of the window, and the same object is handed out until a value changes.
import { useSyncExternalStore } from 'react';
import { FRAME_VARS, type FrameTheme } from '@shared/sealed-frame/document';

let theme: FrameTheme | null = null;
let observer: MutationObserver | null = null;
const listeners = new Set<() => void>();

function read(): FrameTheme {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const token = (name: string) => style.getPropertyValue(name).trim();
  const vars = Object.fromEntries(FRAME_VARS.map((name) => [name, token(name)])) as FrameTheme['vars'];
  const scheme = /\bdark\b/.test(style.colorScheme) || root.dataset.theme === 'dark' ? 'dark' : 'light';
  return { scheme, font: `${token('--text-prose')} ${token('--font-ui')}`.trim(), vars };
}

const same = (a: FrameTheme, b: FrameTheme) => a.scheme === b.scheme && a.font === b.font && FRAME_VARS.every((name) => a.vars[name] === b.vars[name]);

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (observer === null) {
    observer = new MutationObserver(() => {
      const next = read();
      if (theme !== null && same(theme, next)) return;
      theme = next;
      for (const each of listeners) each();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    observer?.disconnect();
    observer = null;
    theme = null; // read afresh at the next subscription, whatever moved meanwhile
  };
}

// The reading as it stands, made at first ask
function snapshot(): FrameTheme {
  theme ??= read();
  return theme;
}

/** The surface's look for a frame's document, as it changes. */
export function useFrameTheme(): FrameTheme {
  return useSyncExternalStore(subscribe, snapshot);
}
