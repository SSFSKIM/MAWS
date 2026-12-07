// The one reading of a task's body (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// §35, §36, Y8, Y28; X8): over the Markdown tree the board's own Markdown pass parsed, which of the task's files the body
// places, where, and which it does not; which of its HTML blocks open a frame; and which pairs of tags in a sentence are
// the elements they name. What a card draws in the text and what it draws in the row after the body both come from one
// reading of one tree, so a file stands in exactly one of the two places. The board's own: no neutral part imports it,
// and the question sheet's frames do not take it.
//
// The pass parses with CommonMark's two HTML constructs on, so an HTML block is a node of its own. CommonMark makes a
// block of any tag alone on a line and runs it to the next blank line, so before the body is read, every block that does
// not open a frame is given back (`giveBack`): replaced, in its place, by its own source read again as Markdown with the
// constructs off, which is how the transcript reads every body. Those lines then draw as they do today, a tag as text and
// the rest as Markdown, a picture among them placed.
import type { Html, Image, Root } from 'mdast';
import type { Point, Position } from 'unist';
import { visit } from 'unist-util-visit';
import { isAttachedKind } from '@shared/attached-files/linked';
import { fileUrlRest } from '@shared/files/file-url';
import { linkedPath, linkOf } from './link';
import type { BoardFile, BoardLink } from './model';

const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

/**
 * The file a Markdown image's destination names (Y8): a destination with no scheme whose last path segment,
 * percent-decoded, is exactly the name of one of the files; null for any other. A segment whose escapes do not decode is
 * compared as it is written.
 */
export function fileOfImage(destination: string, files: readonly BoardFile[]): BoardFile | null {
  if (SCHEME.test(destination)) return null;
  const last = destination.slice(destination.lastIndexOf('/') + 1);
  let name = last;
  try {
    name = decodeURIComponent(last);
  } catch {
    // a malformed escape: the segment as written
  }
  return files.find((file) => file.name === name) ?? null;
}

/** An image of the body that names one of the task's files. */
export interface FileMark {
  kind: 'file';
  node: Image;
  file: BoardFile;
}
/** An HTML block that opens a frame, the n-th of the body (from 1), with its source. */
export interface FrameMark {
  kind: 'frame';
  node: Html;
  n: number;
  html: string;
}
export type InlineElement = (typeof INLINE_ELEMENTS)[number];
/** A pair of a listed element's tags in one parent (`<br>` alone, with no closing tag), its style read through inlineStyle. */
export interface TagMark {
  kind: 'tag';
  open: Html;
  close: Html | null;
  element: InlineElement;
  style: Record<string, string>;
}
/**
 * An image of the body that names no file of the task and whose source has a linked copy of a picture or a video (the
 * Task Board's B9, N24): a mark of its own, carrying the record, since a placed file is found again by its name and two
 * linked pictures may share a last name. It is no `file` mark: those are what the card counts for its row of files.
 */
export interface LinkedMark {
  kind: 'linked';
  node: Image;
  link: BoardLink;
}
export type BodyMark = FileMark | FrameMark | TagMark | LinkedMark;

/** The HTML standard's element names, `svg` and `math`: a block whose first tag opens one of them is a frame (Y28). */
export const FRAME_ELEMENTS: ReadonlySet<string> = new Set(
  [
    'a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col colgroup',
    'data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6',
    'head header hgroup hr html i iframe img input ins kbd label legend li link main map mark menu meta meter nav noscript',
    'object ol optgroup option output p picture pre progress q rp rt ruby s samp script search section select slot small',
    'source span strong style sub summary sup table tbody td template textarea tfoot th thead time title tr track u ul var',
    'video wbr svg math',
  ]
    .join(' ')
    .split(' '),
);

/** The text-level elements a pair of tags in a sentence may name (Y28, K36). */
export const INLINE_ELEMENTS = ['span', 'b', 'i', 'em', 'strong', 'u', 's', 'mark', 'sub', 'sup', 'small', 'kbd', 'code', 'br'] as const;
/** The properties a tag's `style` keeps (Y28): of color and type, none of which takes a `url()`. */
export const INLINE_STYLE = ['color', 'background-color', 'font-weight', 'font-style', 'text-decoration'] as const;

const INLINE = new Set<string>(INLINE_ELEMENTS);
const STYLED = new Set<string>(INLINE_STYLE);
const STYLE_VALUE = /^[#A-Za-z0-9 (),.%-]{1,64}$/;
const FIRST_TAG = /^[ \t]*<([A-Za-z][A-Za-z0-9-]*)(?=[\s/>]|$)/;
// The parents whose `html` children are blocks; any other parent's are tags in a sentence
const FLOW_PARENTS = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition']);

/** Whether an HTML block opens a frame (Y28): its first tag is an opening tag of one of FRAME_ELEMENTS. */
export function opensFrame(block: string): boolean {
  const first = FIRST_TAG.exec(block);
  return first !== null && FRAME_ELEMENTS.has(first[1]!.toLowerCase());
}

/**
 * The listed properties of a tag's `style` (Y28) whose value is 1 to 64 of `[#A-Za-z0-9 (),.%-]` and holds no `url` and
 * no `expression`, by their names in lower case; a later declaration of a property wins, and a property any of whose
 * declarations is refused is not kept at all.
 */
export function inlineStyle(style: string): Record<string, string> {
  const kept = new Map<string, string>();
  const refused = new Set<string>();
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const name = declaration.slice(0, colon).trim().toLowerCase();
    if (!STYLED.has(name)) continue;
    const value = declaration.slice(colon + 1).trim();
    if (STYLE_VALUE.test(value) && !/url|expression/i.test(value)) kept.set(name, value);
    else refused.add(name);
  }
  for (const name of refused) kept.delete(name);
  return Object.fromEntries(kept);
}

// A tag in a sentence as the pairing reads it: an opening tag with no attribute but one `style`, a closing tag, or `<br>`
const OPENING = /^<([A-Za-z][A-Za-z0-9]*)((?:\s+[^>]*)?)>$/;
const STYLE_ONLY = /^\s+style\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))\s*$/i;
const CLOSING = /^<\/([A-Za-z][A-Za-z0-9]*)\s*>$/;
const BREAK = /^<br\s*\/?>$/i;

// The pairs among one parent's children, each emitted at its closing tag (so an inner pair before the one around it).
// An opening tag of a listed element with any other attribute still pairs with its closing tag, and that pair is no mark;
// a closing tag that is not the innermost open one's ends every pair still open, as in the transcript's own reading.
function pairsIn(children: readonly unknown[], marks: BodyMark[]): void {
  const open: { node: Html; element: InlineElement; style: Record<string, string> | null }[] = [];
  for (const child of children) {
    const node = child as Html;
    if (node.type !== 'html') continue;
    const value = node.value;
    if (BREAK.test(value)) {
      marks.push({ kind: 'tag', open: node, close: null, element: 'br', style: {} });
      continue;
    }
    const opening = OPENING.exec(value);
    if (opening !== null) {
      const element = opening[1]!.toLowerCase();
      if (!INLINE.has(element) || element === 'br') continue;
      const attributes = opening[2] ?? '';
      const style = attributes === '' ? {} : (() => {
        const only = STYLE_ONLY.exec(attributes);
        return only === null ? null : inlineStyle(only[1] ?? only[2] ?? only[3] ?? '');
      })();
      open.push({ node, element: element as InlineElement, style });
      continue;
    }
    const closing = CLOSING.exec(value);
    if (closing === null) continue;
    const element = closing[1]!.toLowerCase();
    if (!INLINE.has(element)) continue;
    const last = open.at(-1);
    if (last === undefined || last.element !== element) {
      open.length = 0;
      continue;
    }
    open.pop();
    if (last.style !== null) marks.push({ kind: 'tag', open: last.node, close: node, element: last.element, style: last.style });
  }
}

/**
 * The linked copy of a picture or a video a Markdown image's source names (N24): the record `linkOf` finds by the source's
 * path, as the window's click reads it (a `file:` address naming this machine read as its rest, N25), where its kind is
 * one of the seven; null for any other. The source is the one written: B7's lookup of an attached file by its last name
 * (`fileOfImage`) refuses the `file:` address that this one reads.
 */
export function linkOfImage(source: string, links: readonly BoardLink[]): BoardLink | null {
  if (links.length === 0) return null;
  const path = fileUrlRest(source) ?? (SCHEME.test(source) ? null : source);
  if (path === null) return null;
  const link = linkOf(linkedPath(path), links);
  return link !== null && isAttachedKind(link.kind) ? link : null;
}

/**
 * The reading of a body over the tree the Markdown pass parsed (`tree`), for the task's files and, where its read allows
 * them, its linked copies (B9's N24): an image that names a file is that file's mark (B7's rule first), and one that names
 * none and whose source has a picture's or a video's copy is a `linked` mark.
 */
export function readBody(tree: Root, files: readonly BoardFile[], links: readonly BoardLink[] = []): BodyReading {
  const marks: BodyMark[] = [];
  if (files.length > 0 || links.length > 0)
    visit(tree, 'image', (node) => {
      // an image with no place in the body's source cannot be drawn by its range, so its file stays in the row
      if (node.position?.start.offset === undefined || node.position.end.offset === undefined) return;
      const file = fileOfImage(node.url, files);
      if (file !== null) return void marks.push({ kind: 'file', node, file });
      const link = linkOfImage(node.url, links);
      if (link !== null) marks.push({ kind: 'linked', node, link });
    });
  let frames = 0;
  visit(tree, (node, _index, parent) => {
    if (node.type === 'html' && parent !== undefined && FLOW_PARENTS.has(parent.type) && opensFrame(node.value)) marks.push({ kind: 'frame', node, n: (frames += 1), html: node.value });
    if ('children' in node && !FLOW_PARENTS.has(node.type)) pairsIn(node.children, marks);
  });
  const placed = new Set(marks.flatMap((mark) => (mark.kind === 'file' ? [mark.file.name] : [])));
  return { marks, unplaced: files.filter((file) => !placed.has(file.name)) };
}

// Where each line of `text` starts, and where it ends before its line ending
function linesOf(text: string): { start: number; end: number }[] {
  const lines: { start: number; end: number }[] = [];
  const ending = /\r\n|\r|\n/g;
  let start = 0;
  for (let found = ending.exec(text); found !== null; found = ending.exec(text)) {
    lines.push({ start, end: found.index });
    start = found.index + found[0].length;
  }
  lines.push({ start, end: text.length });
  return lines;
}

// Moves every position in `given`, a block's own source read again, to where that source stands in the whole body. A
// block's value is its lines with their container's markers taken off, so each of its lines is the end of the body's
// line it came from; a line that is not (a tab the container's indent split) leaves the nodes it touches unplaced.
function placeIn(given: Root, block: Html, source: string, body: { start: number; end: number }[]): void {
  const own = linesOf(block.value);
  const first = (block.position?.start.line ?? 0) - 1;
  const bases = own.map((line, i) => {
    const at = body[first + i];
    const text = block.value.slice(line.start, line.end);
    return at !== undefined && first >= 0 && source.slice(at.start, at.end).endsWith(text) ? { line: first + i + 1, offset: at.end - text.length, column: at.end - text.length - at.start + 1 } : null;
  });
  const moved = (point: Point): Point | null => {
    const offset = point.offset ?? -1;
    let i = own.length - 1;
    while (i > 0 && own[i]!.start > offset) i -= 1;
    const base = bases[i];
    if (base === null || base === undefined || offset < own[i]!.start) return null;
    const column = offset - own[i]!.start;
    return { line: base.line, column: base.column + column, offset: base.offset + column };
  };
  visit(given, (node) => {
    if (node.position === undefined) return;
    const start = moved(node.position.start);
    const end = moved(node.position.end);
    if (start === null || end === null) delete node.position;
    else node.position = { start, end } satisfies Position;
  });
}

// The body's definitions as a prefix a block given back is read after: the label of each link's and footnote's, so a
// reference in the block forms as it does in the whole body's parse (where it formed, the later stages resolve it by
// the definition the tree itself holds)
function definitionsOf(tree: Root): string {
  const lines: string[] = [];
  visit(tree, (node) => {
    if (node.type === 'definition' && typeof node.label === 'string') lines.push(`[${node.label}]: #`);
    else if (node.type === 'footnoteDefinition' && typeof node.label === 'string') lines.push(`[^${node.label}]: #`);
  });
  return lines.length === 0 ? '' : `${lines.join('\n\n')}\n\n`;
}

// Takes `prefix`, read before a block's own source, off what was read: its nodes dropped, and every position moved back
// to the block's own
function dropPrefix(given: Root, prefix: string): void {
  if (prefix === '') return;
  const length = prefix.length;
  const lines = linesOf(prefix).length - 1;
  given.children = given.children.filter((node) => (node.position?.start.offset ?? -1) >= length);
  visit(given, (node) => {
    if (node.position === undefined) return;
    const back = (point: Point): Point => ({ line: point.line - lines, column: point.column, offset: point.offset === undefined ? undefined : point.offset - length });
    node.position = { start: back(node.position.start), end: back(node.position.end) };
  });
}

/**
 * Gives back to Markdown every HTML block of `tree` that does not open a frame (Y28): each is replaced, in its place, by
 * the nodes `parse` reads from its own source with CommonMark's HTML constructs off, with the body's definitions in
 * scope, their positions those of `source`, the whole body the tree was parsed from.
 */
export function giveBack(tree: Root, source: string, parse: (text: string) => Root): void {
  const body = linesOf(source);
  const prefix = definitionsOf(tree);
  visit(tree, 'html', (node, index, parent) => {
    if (parent === undefined || index === undefined || !FLOW_PARENTS.has(parent.type) || opensFrame(node.value)) return;
    const given = parse(prefix + node.value);
    dropPrefix(given, prefix);
    placeIn(given, node, source, body);
    (parent.children as unknown[]).splice(index, 1, ...given.children);
    return index + given.children.length;
  });
}

/** What the body places, mark by mark (the files', the frames', the tags' and the linked copies', each in the tree's order), and the files no mark names, in the task's order. */
export interface BodyReading {
  marks: BodyMark[];
  unplaced: BoardFile[];
}
