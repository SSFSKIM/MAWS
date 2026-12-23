// The sealed frame's document (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §36;
// Y27, Y30): what a surface hands its host for one block of HTML, and the two messages a frame's own script posts to
// its parent. Neutral: it imports nothing, and names nothing of the board or the question sheet, which both frame by it.
//
// The document is, in this order: the doctype; the charset; one style that sets the scheme, the surface's six colors as
// variables on `:root`, and on `html, body` no margin, no background of its own, the surface's text color and font; one
// script; then the block, as written, as the body. Nothing else is added to a block and nothing is taken from it. A
// value of the theme is written only where it is 1 to 64 of the characters a color or a font list needs, so no value
// can end the style or the element (`<`, `;`, `{`, `}`, `/` and `:` are none of them); one that is not is left out.
//
// The script reports the height of the document's element whenever it changes (a ResizeObserver, observed as the
// document opens, and once more at load), and takes every press on a link: it stops the frame following it and posts
// the link's address, resolved, for the parent to open on the press (Y27). Each post is `{ sealedFrame: n, … }` to the
// parent with `'*'`: the frame's origin is opaque, so no narrower target names the parent, and nothing it posts is a
// secret. The parent takes a post only from that frame's own window, and only in the two shapes `readMessage` reads.
//
// A frame can load before it is laid out: before its page has given it a width, where it would measure its words one
// under another, or, the first frame of a new process, with a width and still measuring 0. In view, the observer tells
// it when that has passed; out of view Chromium runs no ResizeObserver, and the frame's place kept that first measure
// (16 px for the 0) for as long as it stayed there. So a frame not laid out posts a height of 0, which says only that
// it runs, and measures again by itself until it is; once the observer has run (`seen`) a 0 is its height, posted as 1.
// The width is read from the element: a block's own scripts share the page's names, and a chart's top-level
// `const innerWidth` would stand in for the window's.

export const FRAME_VARS = ['--fg', '--fg-muted', '--bg', '--bg-raised', '--border', '--accent'] as const;
export type FrameVar = (typeof FRAME_VARS)[number];

/** The surface's look as a frame is given it: its scheme, a CSS `font` value (a size and the family), and the six colors. */
export interface FrameTheme {
  scheme: 'light' | 'dark';
  font: string;
  vars: Record<FrameVar, string>;
}

/** The least and the most a frame is drawn tall, in CSS pixels (Y30). */
export const FRAME_HEIGHT_MIN = 16;
export const FRAME_HEIGHT_MAX = 1200;

// A theme's value as the style may hold it: these characters alone, and room for a font with its whole family list
const WRITABLE = /^[#A-Za-z0-9 (),.%'"-]{1,128}$/;

// The frame's own script: its height, and its links (Y27, Y30), its posts naming the frame by `n`.
const script = (n: number) => `(() => {
  const post = (data) => parent.postMessage(Object.assign({ sealedFrame: ${JSON.stringify(n)} }, data), '*');
  let last = -1;
  let seen = false;
  let wait = 25;
  let again;
  const report = () => {
    clearTimeout(again);
    const height = document.documentElement.clientWidth === 0 ? 0 : Math.max(seen ? 1 : 0, Math.ceil(document.documentElement.getBoundingClientRect().height));
    if (height === 0) again = setTimeout(report, (wait = Math.min(wait * 2, 1000)));
    if (height === last) return;
    last = height;
    post({ height });
  };
  new ResizeObserver(() => {
    seen = document.documentElement.clientWidth > 0;
    report();
  }).observe(document.documentElement);
  addEventListener('load', report);
  addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href], area[href]') : null;
    if (link === null) return;
    event.preventDefault();
    const href = link.href;
    post({ open: typeof href === 'string' ? href : new URL(href.baseVal, document.baseURI).href });
  }, true);
})();`;

/** The document a surface frames for one block of HTML, its frame named `n` in what its script posts. */
export function sealedDocument(html: string, theme: FrameTheme, n: number): string {
  const vars = FRAME_VARS.filter((name) => WRITABLE.test(theme.vars[name])).map((name) => ` ${name}: ${theme.vars[name]};`).join('');
  const font = WRITABLE.test(theme.font) ? ` font: ${theme.font};` : '';
  const scheme = theme.scheme === 'dark' ? 'dark' : 'light';
  const style = `:root { color-scheme: ${scheme};${vars} } html, body { margin: 0; background: transparent; color: var(--fg);${font} }`;
  return `<!doctype html>\n<meta charset="utf-8">\n<style>${style}</style>\n<script>${script(n)}</script>\n${html}`;
}

// A message as an object of its own members, or null
const recordOf = (data: unknown): Record<string, unknown> | null => (typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : null);

/** The height a frame's own message reports, held to FRAME_HEIGHT_MIN to FRAME_HEIGHT_MAX, or 0 from a frame not laid out yet; null for any other message. */
export function readHeight(data: unknown, n: number): number | null {
  const message = recordOf(data);
  if (message === null || message.sealedFrame !== n || typeof message.height !== 'number' || !Number.isFinite(message.height)) return null;
  if (message.height === 0) return 0;
  return Math.min(FRAME_HEIGHT_MAX, Math.max(FRAME_HEIGHT_MIN, Math.ceil(message.height)));
}

/** A frame's own message in one of its two shapes, a height or an address to open; null for anything else. */
export function readMessage(data: unknown, n: number): { height: number } | { open: string } | null {
  const message = recordOf(data);
  if (message === null || message.sealedFrame !== n || Object.keys(message).length !== 2) return null;
  if ('height' in message) {
    const height = readHeight(message, n);
    return height === null ? null : { height };
  }
  return typeof message.open === 'string' ? { open: message.open } : null;
}
