// What a right-click in the transcript was on, read from the drawing (mod client repair, U4): the row of the list, the
// call inside a run, the link, the code and the selected words. The props are the `ContextMenu` site's own, in the
// engine's names and within its bounds: a part that is too long to hand over whole is left out.
import type { Row } from '../../model/rows';

export interface MenuProps {
  row?: { component: string; requestId: string };
  link?: { href: string; text?: string };
  selection?: { text: string; requestId?: string };
  code?: { text: string; isBlock: boolean };
}
export interface MenuTarget {
  row: Row;
  cell: string | null; // the call's cell the point was in, by its id
  path: string | null; // the file a path link or an image's chip names
  at: { x: number; y: number };
  props: MenuProps;
}
/** The words selected as the pointer went down, and where they are drawn: the system's own right-click may select the word under it afterwards. */
export interface Selected {
  range: Range;
  text: string;
  rects: readonly { left: number; right: number; top: number; bottom: number }[];
}

const TEXT_MAX = 65_536;
const HREF_MAX = 2048;
const ID_MAX = 256;
const fits = (text: string): boolean => text !== '' && text.length <= TEXT_MAX;
/** Where the person types, the system's keys and the field's own ways apply. */
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

export function selectedNow(root: HTMLElement): Selected | null {
  const selection = root.ownerDocument.getSelection();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const text = selection.toString();
  return text.trim() === '' || !root.contains(range.commonAncestorContainer) ? null : { range: range.cloneRange(), text, rects: Array.from(range.getClientRects()) };
}
const on = ({ rects }: Selected, x: number, y: number): boolean => rects.some((rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);

// The call a cell's id names (keys.ts, `cellId`): a merged read's, its first; a thought's, none
const callOf = (cell: string): string | null => (cell.startsWith('cell:think:') ? null : (/^cell:(?:reads:)?(.+)$/.exec(cell)?.[1] ?? null));

/** The row as a mod's own hook knows it, from the innermost site the element is drawn by (`SurfaceRow`). A call is a
 *  `ToolUse` by its own id wherever MAWS draws it: it can stand in a run, or alone, under the run's site. */
export function siteOf(element: Element): MenuProps['row'] {
  const site = element.closest<HTMLElement>('[data-surface-row][data-request-id]');
  const cell = element.closest<HTMLElement>('[data-cell-id]');
  const call = cell === null || (site !== null && cell.contains(site)) ? null : callOf(cell.dataset.cellId!);
  const row = call !== null ? { component: 'ToolUse', requestId: call } : site === null ? undefined : { component: site.dataset.surfaceRow!, requestId: site.dataset.requestId! };
  return row === undefined || row.requestId.length > ID_MAX ? undefined : row;
}

function linkOf(element: Element): MenuProps['link'] {
  const link = element.closest<HTMLAnchorElement>('a[href]');
  if (link === null || !/^https?:/i.test(link.href) || link.href.length > HREF_MAX) return undefined;
  const text = link.textContent.trim();
  return { href: link.href, ...(fits(text) && { text }) };
}

function codeOf(element: Element): MenuProps['code'] {
  const block = element.closest('[data-streamdown="code-block"]');
  const code = block === null ? element.closest('code') : block.querySelector('pre code');
  if (code === null) return undefined;
  // a highlighted block draws each line as an element of its own, with no line end between them
  const text = block === null ? code.textContent : code.children.length > 0 ? Array.from(code.children, (line) => line.textContent.replace(/\n$/, '')).join('\n') : code.textContent;
  return fits(text) ? { text, isBlock: block !== null } : undefined;
}

export function menuTarget(root: HTMLElement, element: Element, at: MenuTarget['at'], selected: Selected | null, pointed: boolean, rows: readonly Row[]): MenuTarget | null {
  if (element.closest(FIELD) !== null) return null;
  const holder = element.closest<HTMLElement>('[data-row-id]');
  const row = holder === null || !root.contains(holder) ? undefined : rows.find((drawn) => drawn.id === holder.dataset.rowId);
  if (row === undefined) return null;
  const site = siteOf(element);
  const link = linkOf(element);
  const code = codeOf(element);
  const words = selected !== null && fits(selected.text) && (!pointed || on(selected, at.x, at.y)) ? selected : null;
  const whole = words === null ? null : elementOf(words.range.commonAncestorContainer);
  const within = whole === null || whole.closest('[data-row-id]') === null ? undefined : siteOf(whole);
  return {
    row, at,
    cell: element.closest<HTMLElement>('[data-cell-id]')?.dataset.cellId ?? null,
    path: element.closest<HTMLElement>('[data-path]')?.dataset.path ?? null,
    props: {
      ...(site && { row: site }),
      ...(link && { link }),
      ...(words && { selection: { text: words.text, ...(within && { requestId: within.requestId }) } }),
      ...(code && { code }),
    },
  };
}
const elementOf = (node: Node): Element | null => (node instanceof Element ? node : node.parentElement);
