// Whether the outline is open (F9). At 1120 px of window and above it stands beside the column, and whether it is open
// there is remembered in the browser's storage for the page's origin under the page's own `key`, one value for the page and not per session, so a
// person who opened it finds it open on every sheet; closed on a first visit. Below 1120 px it is a drawer over the
// sheet, open only until a line is chosen, Escape, the scrim or the button closes it, and that changes nothing of what
// is remembered for wide windows.
import { useEffect, useState, type RefObject } from 'react';

const WIDE_QUERY = '(min-width: 1120px)';

export interface Outline {
  wide: boolean; // beside the column; else a drawer
  open: boolean; // the panel shows now
  toggle(): void; // the bar's button
  close(): void; // the drawer's: a line chosen, Escape, the scrim
}

function remembered(key: string): boolean {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as { open?: unknown } | null)?.open === true;
  } catch {
    return false;
  }
}

export function useOutline(key: string): Outline {
  const [wide, setWide] = useState(() => matchMedia(WIDE_QUERY).matches);
  const [beside, setBeside] = useState(() => remembered(key));
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    const query = matchMedia(WIDE_QUERY);
    const changed = () => {
      setWide(query.matches);
      setDrawer(false);
    };
    query.addEventListener('change', changed);
    return () => query.removeEventListener('change', changed);
  }, []);
  return {
    wide,
    open: wide ? beside : drawer,
    toggle() {
      if (!wide) return setDrawer(!drawer);
      setBeside(!beside);
      try {
        localStorage.setItem(key, JSON.stringify({ v: 1, open: !beside }));
      } catch {
        // a full store: the panel still opens, and is not remembered
      }
    },
    close: () => setDrawer(false),
  };
}

// The keys that scroll a column, and where they do something else (a caret, a choice, a press)
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
const FIELDS = 'input, textarea, select, button, [contenteditable], [role="radio"], [role="checkbox"], [role="option"]';

/**
 * The line chosen, held above the panel so it stays the outline's one lit row while the panel is closed and reopened and
 * while the person presses and types in the card, until they scroll the column themselves: a wheel, a touch that moves, a
 * press on the scroller itself (its scrollbar), or a scrolling key outside a field or control. `holder`: what holds the sheet.
 */
export function useChosenLine(holder: RefObject<HTMLElement | null>): readonly [string | null, (id: string | null) => void] {
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => {
    const scroller = holder.current?.querySelector<HTMLElement>('[data-sheet-scroll]');
    if (!scroller || chosen === null) return;
    const release = () => setChosen(null);
    const pressed = (event: PointerEvent) => event.target === scroller && release();
    const keyed = (event: KeyboardEvent) => SCROLL_KEYS.has(event.key) && !(event.target as Element).closest(FIELDS) && release();
    scroller.addEventListener('wheel', release, { passive: true });
    scroller.addEventListener('touchmove', release, { passive: true });
    scroller.addEventListener('pointerdown', pressed);
    scroller.addEventListener('keydown', keyed);
    return () => {
      scroller.removeEventListener('wheel', release);
      scroller.removeEventListener('touchmove', release);
      scroller.removeEventListener('pointerdown', pressed);
      scroller.removeEventListener('keydown', keyed);
    };
  }, [holder, chosen]);
  return [chosen, setChosen];
}
