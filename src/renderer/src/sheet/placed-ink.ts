// The sheet's own reading of where a question's Markdown places its files (the question sheet's C9, Track V; its MAWS
// plan's E7, §I5): a `decorate` pair for the transcript's Markdown, as the Task Board's body has (../task-board/
// body-ink.ts), reduced to images. The remark stage runs on the tree the pass parsed, before the transcript's own stages,
// so it sees each Markdown image as written: its destination before the transcript makes it a chip (a `file:` source
// reduced to its path in the window, sanitize.ts), and only a real image, never a link that happens to be written with
// the chip's scheme. An image whose destination `placedOf` names among the files is put in its place as a plain span of
// its alternative text, which keeps its exact source range; every other image is left to the transcript as before. After
// the HTML and URL gates, the rehype stage finds each such span by its range and makes it an `img` carrying the file's
// index among the files in `data-sheet-file` and its alternative text, and no address: the sheet's `image` component
// draws the file from it. One inside a link stands just after the link, its alternative text (or its name) the link's
// words, so a press on it follows nothing and the link stays its own.
//
// Streamdown caches a processor by its plugins' function names, so a pair is made for one list of files under names never
// used before, and kept by that list (the latest INKS_KEPT), as the board's pairs are.
import type { Element, Root as HastRoot } from 'hast';
import type { Image, Node, Root } from 'mdast';
import type { Plugin } from 'unified';
import { SKIP, visit } from 'unist-util-visit';
import type { SheetFile } from '@shared/sheet/model';
import { nameOf, placedOf } from '@shared/sheet/placed';

/** The prop of a placed file's element (`dataSheetFile` in hast): the file's index among the files the pair was made for. */
export const SHEET_FILE_PROP = 'data-sheet-file';

interface SheetFilePlace extends Node {
  type: 'sheetFilePlace';
}
declare module 'mdast' {
  interface PhrasingContentMap {
    sheetFilePlace: SheetFilePlace;
  }
  interface RootContentMap {
    sheetFilePlace: SheetFilePlace;
  }
}

export interface PlacedInk {
  name: string;
  decorate: { source: Plugin; decorate: Plugin<[], HastRoot> };
}

interface Mark {
  index: number; // among the files
  alt: string;
}

const INKS_KEPT = 32;

type Range = { start: { offset?: number }; end: { offset?: number } } | undefined;
const rangeOf = (position: Range): string | null => (position?.start.offset === undefined || position.end.offset === undefined ? null : `${position.start.offset}:${position.end.offset}`);
const named = <T extends object>(name: string, plugin: T): T => Object.defineProperty(plugin, 'name', { value: name });

function makeInk(files: readonly SheetFile[], n: number): PlacedInk {
  const source: Plugin = () => (node, file) => {
    const marks = new Map<string, Mark>();
    visit(node as Root, 'image', (image: Image, index, parent) => {
      if (parent === undefined || index === undefined) return;
      const placed = placedOf(image.url, files);
      const range = rangeOf(image.position);
      if (placed === null || range === null) return;
      marks.set(range, { index: files.indexOf(placed), alt: image.alt ?? '' });
      (parent.children as unknown[])[index] = { type: 'sheetFilePlace', position: image.position, data: { hName: 'span', hChildren: [{ type: 'text', value: image.alt ?? '' }] } } satisfies SheetFilePlace;
    });
    (file.data as { sheetPlaced?: Map<string, Mark> }).sheetPlaced = marks;
  };
  const decorate: Plugin<[], HastRoot> = () => (tree, file) => {
    const marks = (file.data as { sheetPlaced?: Map<string, Mark> }).sheetPlaced;
    if (marks === undefined || marks.size === 0) return;
    const markOf = (node: Element) => (node.tagName === 'span' ? marks.get(rangeOf(node.position) ?? '') : undefined);
    const imageOf = (mark: Mark, place: Element): Element => ({ type: 'element', tagName: 'img', properties: { dataSheetFile: String(mark.index), alt: mark.alt }, children: [], position: place.position });
    visit(tree, 'element', (node, index, parent) => {
      if (parent === undefined || index === undefined) return;
      if (node.tagName === 'a') {
        const images: Element[] = [];
        visit(node, 'element', (inner, i, holder) => {
          const mark = markOf(inner);
          if (mark === undefined || holder === undefined || i === undefined) return;
          (holder.children as unknown[])[i] = { type: 'text', value: mark.alt || nameOf(files[mark.index]!) };
          images.push(imageOf(mark, inner));
          return SKIP;
        });
        (parent.children as unknown[]).splice(index + 1, 0, ...images);
        return [SKIP, index + 1 + images.length];
      }
      const mark = markOf(node);
      if (mark === undefined) return;
      (parent.children as unknown[])[index] = imageOf(mark, node);
      return SKIP;
    });
  };
  return { name: `sheetPlacedInk${n}`, decorate: { source: named(`sheetPlacedSource${n}`, source), decorate: named(`sheetPlacedInk${n}`, decorate) } };
}

/** What decides whether and as what a file is placed: its kind, hash, paths and type. */
export const fileKeyOf = (file: SheetFile): string => [file.kind, file.sha256, file.path, file.abs, file.mediaType ?? ''].join('\u0000');
/** The same for a list of files, in order. */
export const filesKeyOf = (files: readonly SheetFile[]): string => files.map(fileKeyOf).join('\u0001');

const inks = new Map<string, PlacedInk>();
let made = 0;

/** The pair for a list of files: the one kept for an equal list, or one made under names never used before. */
export function placedInkFor(files: readonly SheetFile[]): PlacedInk {
  const key = filesKeyOf(files);
  const kept = inks.get(key);
  inks.delete(key);
  const ink = kept ?? makeInk(files, (made += 1));
  inks.set(key, ink);
  if (inks.size > INKS_KEPT) inks.delete(inks.keys().next().value!);
  return ink;
}
