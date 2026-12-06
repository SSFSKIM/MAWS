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
 * How much of the document's lowest line of text is painted in a capture of the frame's element: the pixels of that
 * line's band that differ from the capture's most common colour (its background). Zero where the frame's paint stops
 * above the line.
 */
export async function lowestLineInk(frame: Locator): Promise<{ line: { top: number; bottom: number } | null; ink: number }> {
  const line = await frame.contentFrame().locator('html').evaluate(() => {
    let lowest: { top: number; bottom: number } | null = null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if ((node.textContent ?? '').trim() === '') continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) if (rect.height > 0 && (lowest === null || rect.bottom > lowest.bottom)) lowest = { top: rect.top, bottom: rect.bottom };
    }
    return lowest;
  });
  if (line === null) return { line, ink: 0 };
  const box = (await frame.boundingBox())!;
  const { width, height, channels, pixels } = decodePng(await frame.screenshot({ animations: 'disabled', caret: 'hide' }));
  const scale = height / box.height;
  const counts = new Map<number, number>();
  for (let at = 0; at < pixels.length; at += channels) {
    const key = (pixels[at]! << 16) | (pixels[at + 1]! << 8) | pixels[at + 2]!;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const background = [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
  const bg = [(background >> 16) & 0xff, (background >> 8) & 0xff, background & 0xff];
  let ink = 0;
  for (let y = Math.max(0, Math.floor(line.top * scale)); y < Math.min(height, Math.ceil(line.bottom * scale)); y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * channels;
      if (Math.max(Math.abs(pixels[at]! - bg[0]!), Math.abs(pixels[at + 1]! - bg[1]!), Math.abs(pixels[at + 2]! - bg[2]!)) > 48) ink++;
    }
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
