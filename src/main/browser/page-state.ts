// What the unseen suspension keeps of a page, and how its return puts it back (perf-under-load M8,
// docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §4): the page's navigation history with each
// entry's page state (Chromium's scroll and form state) and its scroll offsets, read before the view goes and held in
// memory only (page state carries form contents, so none of it reaches tabs.json). The Electron calls live here; when to
// call them is the tab store's (tabs.ts).
import type { NavigationEntry, WebContents } from 'electron';

export interface PageHistory {
  entries: NavigationEntry[];
  index: number; // the active entry's, within `entries`
  storage?: string; // the partition of the view it was read from (tabs.ts)
}

export interface ScrollOffsets {
  x: number;
  y: number;
}

// The world MAWS reads and sets a page's offsets in, apart from the page's own (0), whose globals the page may have
// replaced, and Electron's preload world (999).
const SCROLL_WORLD_ID = 1000;
export const SCROLL_READ_MS = 1000; // a page that has not answered its offsets by then is suspended without them

/** The page's scroll offsets; null when it did not answer within SCROLL_READ_MS (a hung or frozen renderer) or answered something else. */
export async function readScroll(webContents: WebContents): Promise<ScrollOffsets | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = webContents.executeJavaScriptInIsolatedWorld(SCROLL_WORLD_ID, [{ code: '[scrollX, scrollY]' }]).catch(() => null);
    const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), SCROLL_READ_MS)));
    const answer: unknown = await Promise.race([read, late]);
    if (!Array.isArray(answer) || answer.length !== 2) return null;
    const [x, y] = answer as unknown[];
    return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The page's history; null when its active index names no entry (a page that never committed). */
export function readHistory(webContents: WebContents): PageHistory | null {
  const history = webContents.navigationHistory;
  const entries = history.getAllEntries();
  const index = history.getActiveIndex();
  return entries[index] === undefined ? null : { entries, index };
}

/** The history restored into a fresh page, which loads its active entry with its page state. Throws where Electron refuses the entries; the promise rejects where that load fails. */
export function restoreHistory(webContents: WebContents, { entries, index }: PageHistory): Promise<void> {
  return webContents.navigationHistory.restore({ entries, index });
}

/** Scrolls the page to `scroll` once its next load finishes, if that load is of `url` and is still the one asked for (`current`). */
export function scrollAfterLoad(webContents: WebContents, url: string, scroll: ScrollOffsets, current: () => boolean): void {
  webContents.once('did-finish-load', () => {
    if (webContents.isDestroyed() || !current() || webContents.getURL() !== url) return; // superseded, or not what loaded
    webContents.executeJavaScriptInIsolatedWorld(SCROLL_WORLD_ID, [{ code: `scrollTo(${scroll.x}, ${scroll.y})` }]).catch(() => {});
  });
}

/**
 * After a history restore landed: scrolls the page to `scroll` if it is at `url`, still the one asked for (`current`),
 * and at the top, as a page restoring its own scroll by hand comes back in a fresh view. Once, with one bounded read.
 */
export function scrollIfAtTop(webContents: WebContents, url: string, scroll: ScrollOffsets, current: () => boolean): void {
  const here = () => !webContents.isDestroyed() && current() && webContents.getURL() === url;
  if (!here()) return;
  void readScroll(webContents).then((now) => {
    if (now === null || now.x !== 0 || now.y !== 0 || !here()) return;
    webContents.executeJavaScriptInIsolatedWorld(SCROLL_WORLD_ID, [{ code: `scrollTo(${scroll.x}, ${scroll.y})` }]).catch(() => {});
  });
}
