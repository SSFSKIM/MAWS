// A sealed frame drawn at its document's height (the question sheet's C9; B7's frame part, K35): the frame's place takes
// the height the document reports, the frame's element fills its place, and the frame's own window must then be that
// tall and painted to its last line. Layout alone can agree while the frame's window still has its first 16 px, or its
// paint has not caught up, which a picture then shows as a strip cut through the mockup's first line over blank space;
// so the reading is of the four heights and of the pixels where the document's lowest line of text stands.
import { expect, type Locator } from '@playwright/test';
import { FRAME_HEIGHT_MAX, FRAME_HEIGHT_MIN } from '../../src/shared/sealed-frame/document';
import { decodePng } from './png';

/** The frame's heights, in CSS px: its place's, its element's, its window's, and its document's (what it reports). */
export interface FrameReading {
  place: number;
  element: number;
  inner: number;
  content: number;
}

export async function frameReading(frame: Locator): Promise<FrameReading> {
  const outside = await frame.evaluate((element) => ({
    place: Math.round(element.closest('[data-sealed-frame]')!.getBoundingClientRect().height),
    element: Math.round(element.getBoundingClientRect().height),
  }));
  const inside = await frame.contentFrame().locator('html').evaluate(() => ({ inner: window.innerHeight, content: Math.ceil(document.documentElement.getBoundingClientRect().height) }));
  return { ...outside, ...inside };
}

/** Whether the four heights agree: the place at the document's reported height (held to the part's bounds), the element and the window at the place's. */
export const readingAgrees = (r: FrameReading): boolean => r.place === Math.min(FRAME_HEIGHT_MAX, Math.max(FRAME_HEIGHT_MIN, r.content)) && r.element === r.place && r.inner === r.place;

/**
 * How much of the lowest line of text the frame shows is painted: the line is the document's lowest whose box lies in
 * the part of the frame on screen (its scroller, a tall document, may show only its top), and its band is captured from
 * the window as drawn; the ink is the band's pixels that differ from its most common colour (the background). Zero where
 * the frame's paint stops above the line.
 */
export async function lowestLineInk(frame: Locator): Promise<{ line: { top: number; bottom: number } | null; ink: number }> {
  // the frame's box on screen, cut by every ancestor that clips and by the window, in the window's coordinates
  const shown = await frame.evaluate((element) => {
    const box = element.getBoundingClientRect();
    let [top, bottom, left, right] = [Math.max(box.top, 0), Math.min(box.bottom, innerHeight), Math.max(box.left, 0), Math.min(box.right, innerWidth)];
    for (let at = element.parentElement; at !== null; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const clip = at.getBoundingClientRect();
      [top, bottom, left, right] = [Math.max(top, clip.top), Math.min(bottom, clip.bottom), Math.max(left, clip.left), Math.min(right, clip.right)];
    }
    return { frameTop: box.top, top, bottom, left, right };
  });
  if (shown.bottom <= shown.top || shown.right <= shown.left) return { line: null, ink: 0 };
  const line = await frame.contentFrame().locator('html').evaluate((_, within: { top: number; bottom: number }) => {
    let lowest: { top: number; bottom: number } | null = null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if ((node.textContent ?? '').trim() === '') continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length; i++) {
        const rect = rects[i]!;
        if (rect.height > 0 && rect.top >= within.top && rect.bottom <= within.bottom && (lowest === null || rect.bottom > lowest.bottom)) lowest = { top: rect.top, bottom: rect.bottom };
      }
    }
    return lowest;
  }, { top: shown.top - shown.frameTop, bottom: shown.bottom - shown.frameTop });
  if (line === null) return { line, ink: 0 };
  const clip = { x: shown.left, y: shown.frameTop + line.top, width: shown.right - shown.left, height: line.bottom - line.top };
  const { width, height, channels, pixels } = decodePng(await frame.page().screenshot({ clip, animations: 'disabled', caret: 'hide' }));
  const counts = new Map<number, number>();
  for (let at = 0; at < pixels.length; at += channels) {
    const key = (pixels[at]! << 16) | (pixels[at + 1]! << 8) | pixels[at + 2]!;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const background = [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
  const bg = [(background >> 16) & 0xff, (background >> 8) & 0xff, background & 0xff];
  let ink = 0;
  for (let at = 0; at < width * height * channels; at += channels) {
    if (Math.max(Math.abs(pixels[at]! - bg[0]!), Math.abs(pixels[at + 1]! - bg[1]!), Math.abs(pixels[at + 2]! - bg[2]!)) > 48) ink++;
  }
  return { line, ink };
}

const INKED = 20; // device pixels of a line of text: a glyph's stem alone has more

/**
 * Waits until the frame is drawn at its document's height: the four heights agree (`readingAgrees`), and its lowest
 * line of text is painted. Returns what it read and how long it took, for a case's record. Run before a picture.
 */
export async function frameDrawn(frame: Locator, what: string): Promise<{ reading: FrameReading; ink: number; ms: number }> {
  const start = Date.now();
  let reading: FrameReading | null = null;
  // each poll's value is the reading itself where the heights disagree, so a timeout names them
  await expect.poll(async () => (readingAgrees((reading = await frameReading(frame))) ? 'agree' : JSON.stringify(reading)), { timeout: 10_000, message: `${what}: the frame’s place, element and window at its document’s height` }).toBe('agree');
  let ink = 0;
  await expect.poll(async () => (ink = (await lowestLineInk(frame)).ink), { timeout: 10_000, message: `${what}: the frame painted to its lowest line of text (device pixels of ink there)` }).toBeGreaterThanOrEqual(INKED);
  return { reading: reading!, ink, ms: Date.now() - start };
}
