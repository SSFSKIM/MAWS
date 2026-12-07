// A sealed frame drawn at its document's height (the question sheet's C9; B7's frame part, K35): the frame's place takes
// the height the document reports, the frame's element fills its place, and the frame's own window must then be that
// tall and painted to its last line. Layout alone can agree while the frame's window still has its first 16 px, or its
// paint has not caught up, which a picture then shows as a strip cut through the mockup's first line over blank space;
// so the reading is of the four heights and of the pixels where the document's lowest line of text stands.
import { expect, type Locator } from '@playwright/test';
import { FRAME_HEIGHT_MAX, FRAME_HEIGHT_MIN } from '../../src/shared/sealed-frame/document';
import { decodePng, inkWithin } from './png';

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
 * How much of the frame's lowest line of text is painted, read inside that text's own box against the box's own
 * background (a coloured button or a border elsewhere on its band counts for nothing). The line is the document's lowest
 * whose box lies in the part of the frame on screen (its scroller may show only a tall document's top); with `whole`,
 * the document's lowest line of all, and none where the frame does not stand wholly on screen. Zero where the frame's
 * paint stops above the line.
 */
export async function lowestLineInk(frame: Locator, { whole = false } = {}): Promise<{ line: TextBox | null; ink: number }> {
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
    return { box: { top: box.top, bottom: box.bottom, left: box.left, right: box.right }, top, bottom, left, right };
  });
  if (shown.bottom <= shown.top || shown.right <= shown.left) return { line: null, ink: 0 };
  // a frame wholly on screen, where `whole` asks for it (a pixel's rounding allowed)
  if (whole && (shown.top > shown.box.top + 1 || shown.bottom < shown.box.bottom - 1)) return { line: null, ink: 0 };
  const within = whole ? { top: -1e9, bottom: 1e9 } : { top: shown.top - shown.box.top, bottom: shown.bottom - shown.box.top };
  const line = await frame.contentFrame().locator('html').evaluate((_, w: { top: number; bottom: number }) => {
    let lowest: { top: number; bottom: number; left: number; right: number } | null = null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if ((node.textContent ?? '').trim() === '') continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length; i++) {
        const rect = rects[i]!;
        if (rect.height > 0 && rect.width > 0 && rect.top >= w.top && rect.bottom <= w.bottom && (lowest === null || rect.bottom > lowest.bottom)) lowest = { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
      }
    }
    return lowest;
  }, within);
  if (line === null) return { line, ink: 0 };
  // the line's band captured across the frame's part on screen; the ink read inside the text's own box, on screen
  const clip = { x: shown.left, y: shown.box.top + line.top, width: shown.right - shown.left, height: line.bottom - line.top };
  const picture = await frame.page().screenshot({ clip, animations: 'disabled', caret: 'hide' });
  const scale = decodePng(picture).width / clip.width;
  const left = Math.max(shown.box.left + line.left, shown.left) - clip.x;
  const right = Math.min(shown.box.left + line.right, shown.right) - clip.x;
  return { line, ink: inkWithin(picture, { x: left * scale, y: 0, width: (right - left) * scale, height: clip.height * scale }) };
}

type TextBox = { top: number; bottom: number; left: number; right: number };

const INKED = 20; // device pixels of a line of text: a glyph's stem alone has more

/**
 * Waits until the frame is drawn at its document's height: the four heights agree (`readingAgrees`), and its lowest
 * line of text is painted. With `whole` (a document that fits its scroller, as the live scenes' do), the frame's place
 * is first scrolled wholly into view and the line read is the document's last, so a picture holds the whole preview;
 * without, the lowest line on screen (a tall mockup runs past its scroller). Returns what it read and how long it took,
 * for a case's record. Run before a picture.
 */
export async function frameDrawn(frame: Locator, what: string, { whole = false } = {}): Promise<{ reading: FrameReading; ink: number; ms: number }> {
  const start = Date.now();
  // a document that fits is brought wholly into its scroller's view: its place scrolled to, once more on each read below
  const inView = () => frame.evaluate((element) => element.closest('[data-sealed-frame]')!.scrollIntoView({ block: 'nearest' }));
  if (whole) await inView();
  let reading: FrameReading | null = null;
  // each poll's value is the reading itself where the heights disagree, so a timeout names them
  await expect.poll(async () => (readingAgrees((reading = await frameReading(frame))) ? 'agree' : JSON.stringify(reading)), { timeout: 10_000, message: `${what}: the frame’s place, element and window at its document’s height` }).toBe('agree');
  let ink = 0;
  await expect
    .poll(
      async () => {
        if (whole) await inView();
        return (ink = (await lowestLineInk(frame, { whole })).ink);
      },
      { timeout: 10_000, message: `${what}: the frame painted to its lowest line of text${whole ? ', the frame wholly in view' : ''} (device pixels of ink there)` },
    )
    .toBeGreaterThanOrEqual(INKED);
  return { reading: reading!, ink, ms: Date.now() - start };
}
