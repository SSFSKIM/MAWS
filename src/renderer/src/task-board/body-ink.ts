// The `decorate` pair of a task's body (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// §35, Y8, Y29): what the transcript's Markdown hands the board's own reading of the body, and the trusted stage that
// draws it after the gates.
//
// The remark stage calls readBody (@shared/task-board/body) on the tree the pass itself parsed, once, before the
// transcript's own stages run, and puts in each marked image's place a plain span of its alternative text that keeps the
// image's source position, so the transcript's stage that makes every other image a chip never sees it. The sanitizer and
// the URL gate then run as they do. After them, the rehype stage finds each such span by its exact source range among
// the reading's marks and makes it an `img` (one inside a link moved to just after the link) that carries the file's name
// in `data-attached-name` (names are distinct among a task's files, Y5) and its alternative text, and no address: the
// board's `image` component (TaskMarkdown.tsx) draws the file from that, through the surface's host.
// Nothing of the agent's markup reaches an element but what the reading marked, and it decorates from the marks alone.
//
// The reading is handed up, so the card draws its row of unplaced files from the same reading (`readingOf`). A pair is
// made for one list of files and named for it: Streamdown caches a processor by its plugins' function names
// (message-ink.ts), so a pair's closures must be the only ones under its names. The pairs are kept by their files (the
// latest INKS_KEPT), each made under a name never used before, so one dropped and made again is a new processor; within a
// pair the latest readings are kept by the text they read (READINGS_KEPT), which is the text the card handed Markdown
// (static, one block for the whole body: Markdown's `decorate` mode).
import type { Element, Root as HastRoot } from 'hast';
import type { Node, Root } from 'mdast';
import type { Plugin } from 'unified';
import { SKIP, visit } from 'unist-util-visit';
import { readBody, type BodyReading, type FileMark } from '@shared/task-board/body';
import type { BoardFile } from '@shared/task-board/model';

/** The prop of a placed image's element (`dataAttachedName` in hast) that names the file it draws, by its name. */
export const ATTACHED_NAME_PROP = 'data-attached-name';

interface AttachedFilePlace extends Node {
  type: 'attachedFilePlace';
}
declare module 'mdast' {
  interface PhrasingContentMap {
    attachedFilePlace: AttachedFilePlace;
  }
  interface RootContentMap {
    attachedFilePlace: AttachedFilePlace;
  }
}

export interface BodyInk {
  /** The pair's own name, never another's: Streamdown's memo compares no plugin, so a surface keys Markdown by it. */
  name: string;
  decorate: { source: Plugin; decorate: Plugin<[], HastRoot> };
  /** The reading of the pass over `text`, once it has run. */
  readingOf(text: string): BodyReading | undefined;
}

const INKS_KEPT = 32;
const READINGS_KEPT = 8;

type Range = { start: { offset?: number }; end: { offset?: number } } | undefined;
const rangeOf = (position: Range): string | null =>
  position?.start.offset === undefined || position.end.offset === undefined ? null : `${position.start.offset}:${position.end.offset}`;

const named = <T extends object>(name: string, plugin: T): T => Object.defineProperty(plugin, 'name', { value: name });

function makeInk(files: readonly BoardFile[], n: number): BodyInk {
  const readings = new Map<string, BodyReading>();
  const keep = (text: string, reading: BodyReading) => {
    readings.delete(text);
    readings.set(text, reading);
    if (readings.size > READINGS_KEPT) readings.delete(readings.keys().next().value!);
  };
  const source: Plugin = () => (node, file) => {
    const tree = node as Root;
    const reading = readBody(tree, files);
    (file.data as { bodyReading?: BodyReading }).bodyReading = reading;
    keep(String(file.value), reading);
    const marked = new Set(reading.marks.flatMap((mark) => (mark.kind === 'file' ? [mark.node] : [])));
    visit(tree, 'image', (node, index, parent) => {
      if (!marked.has(node) || parent === undefined || index === undefined) return;
      const place: AttachedFilePlace = { type: 'attachedFilePlace', position: node.position, data: { hName: 'span', hChildren: [{ type: 'text', value: node.alt ?? '' }] } };
      (parent.children as unknown[])[index] = place;
      return SKIP;
    });
  };
  const decorate: Plugin<[], HastRoot> = () => (tree, file) => {
    const reading = (file.data as { bodyReading?: BodyReading }).bodyReading;
    if (reading === undefined || reading.marks.length === 0) return;
    const at = new Map(reading.marks.flatMap((mark) => {
      if (mark.kind !== 'file') return [];
      const range = rangeOf(mark.node.position);
      return range === null ? [] : [[range, mark] as const];
    }));
    const markOf = (node: Element) => (node.tagName === 'span' ? at.get(rangeOf(node.position) ?? '') : undefined);
    const imageOf = (mark: FileMark, place: Element): Element => ({ type: 'element', tagName: 'img', properties: { dataAttachedName: mark.file.name, alt: mark.node.alt ?? '' }, children: [], position: place.position });
    visit(tree, 'element', (node, index, parent) => {
      if (parent === undefined || index === undefined) return;
      if (node.tagName === 'a') {
        // A file placed inside a link stands after it, its alternative text (or its name) the link's words: a press on
        // the picture opens it and follows nothing, and the link stays its own action
        const images: Element[] = [];
        visit(node, 'element', (inner, i, holder) => {
          const mark = markOf(inner);
          if (mark === undefined || holder === undefined || i === undefined) return;
          (holder.children as unknown[])[i] = { type: 'text', value: mark.node.alt || mark.file.name };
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
  };
  return {
    name: `taskBodyInk${n}`,
    decorate: { source: named(`taskBodySource${n}`, source), decorate: named(`taskBodyInk${n}`, decorate) },
    readingOf: (text) => readings.get(text),
  };
}

// A list of files as a key: each record's id, kind, size and name, the name last (a name holds no `/`, Y5)
const keyOf = (files: readonly BoardFile[]): string => files.map((file) => `${file.id}:${file.kind}:${file.bytes}:${file.name}`).join('/');

const inks = new Map<string, BodyInk>();
let made = 0;

/** The pair for a list of files: the one kept for an equal list, or one made under names never used before. */
export function bodyInkFor(files: readonly BoardFile[]): BodyInk {
  const key = keyOf(files);
  const kept = inks.get(key);
  inks.delete(key);
  const ink = kept ?? makeInk(files, (made += 1));
  inks.set(key, ink);
  if (inks.size > INKS_KEPT) inks.delete(inks.keys().next().value!);
  return ink;
}
