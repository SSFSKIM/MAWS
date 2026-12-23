// The `decorate` pair of a task's body (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// §35, §36, Y8, Y28, Y29): what the transcript's Markdown, parsing with CommonMark's HTML constructs on, hands the
// board's own reading of the body, and the trusted stage that draws it after the gates.
//
// The remark stage runs on the tree the pass itself parsed, before the transcript's own stages. It gives every HTML block
// that does not open a frame back to Markdown (`giveBack`, read with the pass's own extensions and the constructs off),
// then calls readBody once, and puts in each mark's place a node of its own that keeps the mark's exact source range:
// - a placed image: a plain span of its alternative text, so the transcript's stage that makes every other image a chip
//   never sees it;
// - a frame's block: an empty div, so the block's source never reaches the tree as text;
// - a pair of tags in a sentence: a plain span around what stood between them (`<br>` alone: a line break).
// Every other `html` node is left for the transcript's own stage, which makes it its literal text. The sanitizer and the
// URL gate then run as they do. After them, the rehype stage finds each such element by its exact source range among the
// reading's marks and draws it from the mark alone:
// - a tag's span becomes the element the mark names, with the mark's style and no other attribute;
// - a frame's div becomes an `img` carrying the frame's number in `data-task-frame` and nothing else: the board's `image`
//   component (TaskMarkdown.tsx), the one element whose drawing the board holds, draws the frame from the reading;
// - a placed image's span becomes an `img` (one inside a link moved to just after the link) carrying the file's name in
//   `data-attached-name` (names are distinct among a task's files, Y5) and its alternative text, and no address.
// Nothing of the agent's markup reaches an element but what the reading marked, and a block's HTML reaches only the
// frame's host.
//
// The reading is handed up, so the card draws its row of unplaced files from the same reading (`readingOf`), and the
// frames from the same marks. A pair is made for one list of files and named for it: Streamdown caches a processor by
// its plugins' function names (message-ink.ts), so a pair's closures must be the only ones under its names. The pairs
// are kept by their files (the latest INKS_KEPT), each made under a name never used before, so one dropped and made again
// is a new processor; within a pair the latest readings are kept by the text they read (READINGS_KEPT), which is the text
// the card handed Markdown (static, one block for the whole body: Markdown's `decorate` mode).
//
// The Task Board's B9 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §52, N24, N25): a pair is made for
// a list of files and a list of linked copies, the card's where its read allows them. An image the reading marks
// `linked` is placed as a file is, its `img` carrying the record's place in that list in `data-linked-place` instead of a
// name: two linked pictures may share a last name. The reading is over the sources as written (an image's `file:` address
// names a copy by its rest, never an attached file by its last name); after it, an inline link or image whose destination
// is a `file:` address naming this machine, and whose rest has a record, is given the path form the window makes of it,
// so the page, which never turns the window's `file:` reading on, finds the copy too; one with no record is left to the
// surface, as before. A comment's words gain that stage alone (`wordsInkFor`), a pair named as the body's are.
import type { Element, Properties, Root as HastRoot } from 'hast';
import type { Node, Root } from 'mdast';
import { fromMarkdown, type Extension as FromMarkdownExtension } from 'mdast-util-from-markdown';
import type { Extension } from 'micromark-util-types';
import type { Plugin, Processor } from 'unified';
import { SKIP, visit } from 'unist-util-visit';
import { fileUrlRest } from '@shared/files/file-url';
import { giveBack, readBody, type BodyMark, type BodyReading, type FileMark, type FrameMark, type LinkedMark, type TagMark } from '@shared/task-board/body';
import { linkedPath, linkOf } from '@shared/task-board/link';
import type { BoardFile, BoardLink } from '@shared/task-board/model';

/** The prop of a placed image's element (`dataAttachedName` in hast) that names the file it draws, by its name. */
export const ATTACHED_NAME_PROP = 'data-attached-name';
/** The prop of a frame's place (`dataTaskFrame` in hast): the frame's number among the body's blocks, from 1. */
export const FRAME_PLACE_PROP = 'data-task-frame';
/** The prop of a placed linked copy's element (`dataLinkedPlace` in hast): its record's place among the links the pair was made for (B9's N24). */
export const LINKED_PLACE_PROP = 'data-linked-place';

interface AttachedFilePlace extends Node {
  type: 'attachedFilePlace';
}
interface SealedFramePlace extends Node {
  type: 'sealedFramePlace';
}
interface TaskTagPlace extends Node {
  type: 'taskTagPlace';
  children: unknown[];
}
declare module 'mdast' {
  interface PhrasingContentMap {
    attachedFilePlace: AttachedFilePlace;
    taskTagPlace: TaskTagPlace;
  }
  interface BlockContentMap {
    sealedFramePlace: SealedFramePlace;
  }
  interface RootContentMap {
    attachedFilePlace: AttachedFilePlace;
    sealedFramePlace: SealedFramePlace;
    taskTagPlace: TaskTagPlace;
  }
}

export interface BodyInk {
  /** The pair's own name, never another's. */
  name: string;
  decorate: { source: Plugin; decorate: Plugin<[], HastRoot> };
  /** The reading of the pass over `text`, once it has run. */
  readingOf(text: string): BodyReading | undefined;
}

const INKS_KEPT = 32;
const READINGS_KEPT = 8;

// CommonMark's two HTML constructs, switched off for a block given back (as sanitize.ts's remarkLiteralHtml does)
const CONSTRUCTS_OFF: Extension = { disable: { null: ['htmlFlow', 'htmlText'] } };

type Range = { start: { offset?: number }; end: { offset?: number } } | undefined;
const rangeOf = (position: Range): string | null =>
  position?.start.offset === undefined || position.end.offset === undefined ? null : `${position.start.offset}:${position.end.offset}`;
const tagRangeOf = (mark: TagMark): string | null =>
  mark.close === null ? rangeOf(mark.open.position) : rangeOf(mark.open.position) === null || rangeOf(mark.close.position) === null ? null : `${mark.open.position!.start.offset}:${mark.close.position!.end.offset}`;

const named = <T extends object>(name: string, plugin: T): T => Object.defineProperty(plugin, 'name', { value: name });

// A block's source read as the pass reads Markdown, with its extensions and the HTML constructs off
function readerOf(processor: Processor): (text: string) => Root {
  const data = processor.data() as { micromarkExtensions?: Extension[]; fromMarkdownExtensions?: (FromMarkdownExtension | FromMarkdownExtension[])[] };
  return (text) => fromMarkdown(text, { extensions: [...(data.micromarkExtensions ?? []), CONSTRUCTS_OFF], mdastExtensions: data.fromMarkdownExtensions ?? [] });
}

// The marks' places in the parsed tree (the remark stage)
function placeMarks(tree: Root, marks: readonly BodyMark[]): void {
  const parentOf = new Map<unknown, { children: unknown[] }>();
  visit(tree, (node, _index, parent) => void (parent !== undefined && parentOf.set(node, parent as { children: unknown[] })));
  const replace = (node: unknown, by: unknown) => {
    const parent = parentOf.get(node);
    const at = parent?.children.indexOf(node) ?? -1;
    if (parent === undefined || at < 0) return;
    parent.children[at] = by;
    parentOf.set(by, parent);
  };
  for (const mark of marks) {
    if (mark.kind === 'file' || mark.kind === 'linked') replace(mark.node, { type: 'attachedFilePlace', position: mark.node.position, data: { hName: 'span', hChildren: [{ type: 'text', value: mark.node.alt ?? '' }] } } satisfies AttachedFilePlace);
    else if (mark.kind === 'frame') replace(mark.node, { type: 'sealedFramePlace', position: mark.node.position, data: { hName: 'div', hChildren: [] } } satisfies SealedFramePlace);
    else if (tagRangeOf(mark) !== null) {
      if (mark.close === null) {
        replace(mark.open, { type: 'break', position: mark.open.position });
        continue;
      }
      // a pair, inner ones first (readBody's order): what stood between its tags moves into its place
      const parent = parentOf.get(mark.open);
      const from = parent?.children.indexOf(mark.open) ?? -1;
      const to = parent?.children.indexOf(mark.close) ?? -1;
      if (parent === undefined || from < 0 || to < from) continue;
      const between = parent.children.slice(from + 1, to);
      const place: TaskTagPlace = { type: 'taskTagPlace', position: { start: mark.open.position!.start, end: mark.close.position!.end }, children: between, data: { hName: 'span' } };
      parent.children.splice(from, to - from + 1, place);
      parentOf.set(place, parent);
      for (const child of between) parentOf.set(child, place);
    }
  }
}

// A tag's style as its element's one attribute
const styleOf = (style: Record<string, string>): Properties => {
  const declarations = Object.entries(style).map(([name, value]) => `${name}: ${value}`);
  return declarations.length === 0 ? {} : { style: declarations.join('; ') };
};

// The marks drawn after the gates (the rehype stage), each from its mark alone
function drawMarks(tree: HastRoot, reading: BodyReading, links: readonly BoardLink[]): void {
  const fileAt = new Map<string, FileMark | LinkedMark>();
  const frameAt = new Map<string, FrameMark>();
  const tagAt = new Map<string, TagMark>();
  for (const mark of reading.marks) {
    const range = mark.kind === 'tag' ? tagRangeOf(mark) : rangeOf(mark.node.position);
    if (range === null) continue;
    if (mark.kind === 'file' || mark.kind === 'linked') fileAt.set(range, mark);
    else if (mark.kind === 'frame') frameAt.set(range, mark);
    else tagAt.set(range, mark);
  }
  visit(tree, 'element', (node, index, parent) => {
    const range = rangeOf(node.position);
    if (range === null) return;
    const tag = node.tagName === 'span' ? tagAt.get(range) : undefined;
    if (tag !== undefined) {
      node.tagName = tag.element;
      node.properties = styleOf(tag.style);
      return;
    }
    const frame = node.tagName === 'div' ? frameAt.get(range) : undefined;
    if (frame === undefined || parent === undefined || index === undefined) return;
    parent.children[index] = { type: 'element', tagName: 'img', properties: { dataTaskFrame: String(frame.n) }, children: [], position: node.position };
    return SKIP;
  });
  if (fileAt.size === 0) return;
  const markOf = (node: Element) => (node.tagName === 'span' ? fileAt.get(rangeOf(node.position) ?? '') : undefined);
  const imageOf = (mark: FileMark | LinkedMark, place: Element): Element => ({
    type: 'element',
    tagName: 'img',
    properties: mark.kind === 'file' ? { dataAttachedName: mark.file.name, alt: mark.node.alt ?? '' } : { dataLinkedPlace: String(links.indexOf(mark.link)), alt: mark.node.alt ?? '' },
    children: [],
    position: place.position,
  });
  // the words a placed file inside a link leaves there: its alternative text, or its name
  const wordsOf = (mark: FileMark | LinkedMark): string => mark.node.alt || (mark.kind === 'file' ? mark.file.name : mark.link.path.slice(mark.link.path.lastIndexOf('/') + 1));
  visit(tree, 'element', (node, index, parent) => {
    if (parent === undefined || index === undefined) return;
    if (node.tagName === 'a') {
      // A file placed inside a link stands after it, its alternative text (or its name) the link's words: a press on
      // the picture opens it and follows nothing, and the link stays its own action
      const images: Element[] = [];
      visit(node, 'element', (inner, i, holder) => {
        const mark = markOf(inner);
        if (mark === undefined || holder === undefined || i === undefined) return;
        (holder.children as unknown[])[i] = { type: 'text', value: wordsOf(mark) };
        images.push(imageOf(mark, inner));
        return SKIP;
      });
      parent.children.splice(index + 1, 0, ...images);
      return [SKIP, index + 1 + images.length];
    }
    const mark = markOf(node);
    if (mark === undefined) return;
    (parent.children as unknown[])[index] = imageOf(mark, node);
    return SKIP;
  });
}

/**
 * N25: each inline link or image of `tree` whose destination is a `file:` address naming this machine and whose rest has
 * a record in `links` takes that rest as its destination, the path form the window makes of it. An autolink, whose node
 * spans its address and its two brackets alone, stays as it is, as the window reads it; so does every other link.
 */
export function pathFormOfFileLinks(tree: Root, links: readonly BoardLink[]): void {
  if (links.length === 0) return;
  visit(tree, (node) => {
    if (node.type !== 'link' && node.type !== 'image') return;
    const rest = fileUrlRest(node.url);
    if (rest === null) return;
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (typeof start !== 'number' || typeof end !== 'number' || (node.type === 'link' && end - start === node.url.length + 2)) return;
    if (linkOf(linkedPath(rest), links) !== null) node.url = rest;
  });
}

function makeInk(files: readonly BoardFile[], links: readonly BoardLink[], n: number): BodyInk {
  const readings = new Map<string, BodyReading>();
  const keep = (text: string, reading: BodyReading) => {
    readings.delete(text);
    readings.set(text, reading);
    if (readings.size > READINGS_KEPT) readings.delete(readings.keys().next().value!);
  };
  const source: Plugin = function (this: Processor) {
    const read = readerOf(this);
    return (node, file) => {
      const tree = node as Root;
      const text = String(file.value);
      giveBack(tree, text, read);
      // read over the sources as written, so a `file:` image never names an attached file by its last name (B7's rule
      // refuses a scheme), and only then each `file:` link and image with a copy given its path form (N25)
      const reading = readBody(tree, files, links);
      pathFormOfFileLinks(tree, links);
      (file.data as { bodyReading?: BodyReading }).bodyReading = reading;
      keep(text, reading);
      placeMarks(tree, reading.marks);
    };
  };
  const decorate: Plugin<[], HastRoot> = () => (tree, file) => {
    const reading = (file.data as { bodyReading?: BodyReading }).bodyReading;
    if (reading !== undefined && reading.marks.length > 0) drawMarks(tree, reading, links);
  };
  return {
    name: `taskBodyInk${n}`,
    decorate: { source: named(`taskBodySource${n}`, source), decorate: named(`taskBodyInk${n}`, decorate) },
    readingOf: (text) => readings.get(text),
  };
}

// A list of files as a key: each record's id, kind, size and name, the name last (a name holds no `/`, Y5); and a list of
// linked copies, each record whole (a path may hold any character)
const keyOf = (files: readonly BoardFile[], links: readonly BoardLink[]): string =>
  `${files.map((file) => `${file.id}:${file.kind}:${file.bytes}:${file.name}`).join('/')}${links.length === 0 ? '' : `\n${JSON.stringify(links.map((link) => [link.path, link.id, link.kind, link.bytes, link.at]))}`}`;

const inks = new Map<string, BodyInk>();
let made = 0;

const NO_LINKS: readonly BoardLink[] = [];

/** The pair for a list of files and of linked copies (none among them): the one kept for equal lists, or one made under names never used before. */
export function bodyInkFor(files: readonly BoardFile[], links: readonly BoardLink[] = NO_LINKS): BodyInk {
  const key = keyOf(files, links);
  const kept = inks.get(key);
  inks.delete(key);
  const ink = kept ?? makeInk(files, links, (made += 1));
  inks.set(key, ink);
  if (inks.size > INKS_KEPT) inks.delete(inks.keys().next().value!);
  return ink;
}

/** A comment's pair (B9's N25): the `file:` stage alone, for its linked copies, named as no other pair is. */
export interface WordsInk {
  name: string;
  decorate: { source: Plugin; decorate: Plugin<[], HastRoot> };
}

const wordsInks = new Map<string, WordsInk>();

function makeWordsInk(links: readonly BoardLink[], n: number): WordsInk {
  const source: Plugin = () => (node) => pathFormOfFileLinks(node as Root, links);
  const decorate: Plugin<[], HastRoot> = () => () => {};
  return { name: `taskWordsInk${n}`, decorate: { source: named(`taskWordsSource${n}`, source), decorate: named(`taskWordsInk${n}`, decorate) } };
}

/** The pair for a comment's linked copies (at least one): the one kept for an equal list, or one made under names never used before. */
export function wordsInkFor(links: readonly BoardLink[]): WordsInk {
  const key = keyOf([], links);
  const kept = wordsInks.get(key);
  wordsInks.delete(key);
  const ink = kept ?? makeWordsInk(links, (made += 1));
  wordsInks.set(key, ink);
  if (wordsInks.size > INKS_KEPT) wordsInks.delete(wordsInks.keys().next().value!);
  return ink;
}

