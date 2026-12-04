// The one reading of a task's body (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// §35, Y8; X8): over the Markdown tree the board's own Markdown pass parsed, which of the task's files the body places,
// where, and which it does not. What a card draws in the text and what it draws in the row after the body both come from
// one reading of one tree, so a file stands in exactly one of the two places. The board's own: no neutral part imports it.
import type { Html, Image, Root } from 'mdast';
import { visit } from 'unist-util-visit';
import type { BoardFile } from './model';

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
export type BodyMark = FileMark | FrameMark | TagMark;

export const FRAME_ELEMENTS: ReadonlySet<string> = new Set<string>();
export const INLINE_ELEMENTS = ['span', 'b', 'i', 'em', 'strong', 'u', 's', 'mark', 'sub', 'sup', 'small', 'kbd', 'code', 'br'] as const;
export const INLINE_STYLE = ['color', 'background-color', 'font-weight', 'font-style', 'text-decoration'] as const;

export function opensFrame(block: string): boolean {
  void block;
  return false;
}

export function inlineStyle(style: string): Record<string, string> {
  void style;
  return {};
}

export function giveBack(tree: Root, source: string, parse: (text: string) => Root): void {
  void tree;
  void source;
  void parse;
}

/** What the body places, mark by mark in the tree's order, and the files no mark names, in the task's order. */
export interface BodyReading {
  marks: BodyMark[];
  unplaced: BoardFile[];
}

/** The reading of a body over the tree the Markdown pass parsed (`tree`), for the task's files. */
export function readBody(tree: Root, files: readonly BoardFile[]): BodyReading {
  const marks: BodyMark[] = [];
  if (files.length > 0)
    visit(tree, 'image', (node) => {
      const file = fileOfImage(node.url, files);
      if (file !== null) marks.push({ kind: 'file', node, file });
    });
  const placed = new Set(marks.flatMap((mark) => (mark.kind === 'file' ? [mark.file.name] : [])));
  return { marks, unplaced: files.filter((file) => !placed.has(file.name)) };
}
