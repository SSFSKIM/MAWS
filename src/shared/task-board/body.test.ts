// The one reading of a body (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §35, Y8;
// M5's Proves): which image names which of the task's files, over trees parsed as the board's Markdown parses them
// (CommonMark with GitHub's tables), and that every file is placed by a mark or stands in `unplaced`, never both or neither.
import type { Root } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { describe, expect, it } from 'vitest';
import { fileOfImage, readBody, type BodyReading } from './body';
import type { BoardFile } from './model';

const file = (name: string, kind: BoardFile['kind'] = 'image/png', n = 1): BoardFile => ({ id: String(n).repeat(64).slice(0, 64), name, kind, bytes: 1000 * n });
const CONSOLE = file('console.png', 'image/png', 1);
const SPACED = file('the run.png', 'image/png', 2);
const RUN = file('run.webm', 'video/webm', 3);
const FILES = [CONSOLE, SPACED, RUN];

const parse = (body: string): Root => fromMarkdown(body, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
const read = (body: string, files: readonly BoardFile[] = FILES): BodyReading => readBody(parse(body), files);
const placed = (reading: BodyReading) => reading.marks.map((mark) => mark.file.name);

// Every file is named by a mark or is unplaced, and never both or neither
function partitions(reading: BodyReading, files: readonly BoardFile[] = FILES): void {
  const named = new Set(placed(reading));
  for (const each of files) expect(named.has(each.name) !== reading.unplaced.includes(each), each.name).toBe(true);
  expect(reading.unplaced).toEqual(files.filter((each) => !named.has(each.name))); // in the task's order
}

describe('fileOfImage (Y8)', () => {
  it.each([
    ['console.png', CONSOLE],
    ['shots/today/console.png', CONSOLE],
    ['./console.png', CONSOLE],
    ['/Users/someone/Desktop/console.png', CONSOLE],
    ['the%20run.png', SPACED],
    ['the run.png', SPACED], // as a destination in angle brackets reads it
    ['run.webm', RUN],
  ])('names the file %s names', (destination, expected) => {
    expect(fileOfImage(destination, FILES)).toBe(expected);
  });

  it.each([
    'https://example.com/console.png',
    'http://example.com/shots/console.png',
    'file:///Users/someone/console.png',
    'data:image/png;base64,iVBORw0KGgo=',
    'maws-image:console.png',
    'Console.png',
    'console.png?raw=1',
    'console.png/',
    'other.png',
    '',
  ])('names no file for %s', (destination) => {
    expect(fileOfImage(destination, FILES)).toBeNull();
  });

  it('compares a segment whose escape does not decode as it is written', () => {
    const percent = file('100%.png', 'image/png', 4);
    expect(fileOfImage('100%.png', [percent])).toBe(percent);
  });
});

describe('readBody (Y8, §35)', () => {
  it('places nothing in a body that names no file, and leaves every file unplaced', () => {
    const reading = read('Log in, then rotate the key.\n\n1. Open the console\n2. Press Rotate');
    expect(reading.marks).toEqual([]);
    expect(reading.unplaced).toEqual(FILES);
    partitions(reading);
  });

  it('places some: the named files by their marks, in the tree’s order, the rest unplaced in the task’s order', () => {
    const reading = read('The page after step 2:\n\n![the console](console.png)\n\nand the recording ![](run.webm).');
    expect(placed(reading)).toEqual(['console.png', 'run.webm']);
    expect(reading.marks[0]!.node.alt).toBe('the console');
    expect(reading.marks.every((mark) => mark.kind === 'file')).toBe(true);
    expect(reading.unplaced).toEqual([SPACED]);
    partitions(reading);
  });

  it('places all of them, one by a path and one in angle brackets', () => {
    const reading = read('![a](shots/console.png) ![b](<the run.png>) ![c](./run.webm)');
    expect(placed(reading)).toEqual(['console.png', 'the run.png', 'run.webm']);
    expect(reading.unplaced).toEqual([]);
    partitions(reading);
  });

  it('places one file twice, with a mark at each place, and leaves it out of the unplaced', () => {
    const reading = read('![first](console.png)\n\nThen again:\n\n![second](console.png)');
    expect(placed(reading)).toEqual(['console.png', 'console.png']);
    expect(reading.marks.map((mark) => mark.node.alt)).toEqual(['first', 'second']);
    expect(reading.unplaced).toEqual([SPACED, RUN]);
    partitions(reading);
  });

  it('places an image inside a list item, between two steps', () => {
    const tree = parse('1. Open the console\n\n   ![the console](console.png)\n\n2. Press Rotate');
    const reading = readBody(tree, FILES);
    expect(placed(reading)).toEqual(['console.png']);
    // the mark's node is the image inside the first item's paragraphs
    const items = (tree.children[0] as { children: { children: { children?: unknown[] }[] }[] }).children;
    expect(items[0]!.children.flatMap((child) => child.children ?? [])).toContain(reading.marks[0]!.node);
    partitions(reading);
  });

  it('places an image inside a table cell', () => {
    const reading = read('| step | what you see |\n| --- | --- |\n| 2 | ![the console](console.png) |');
    expect(placed(reading)).toEqual(['console.png']);
    partitions(reading);
  });

  it('places nothing for an image written inside a code span or a fence, which is no image', () => {
    const reading = read('Write `![the console](console.png)` to place it.\n\n```md\n![the run](run.webm)\n```');
    expect(reading.marks).toEqual([]);
    expect(reading.unplaced).toEqual(FILES);
    partitions(reading);
  });

  it('places nothing for an image of the web or of inline data, or one naming no file of the task', () => {
    const reading = read('![web](https://example.com/console.png) ![data](data:image/png;base64,iVBORw0KGgo=) ![other](other.png)');
    expect(reading.marks).toEqual([]);
    partitions(reading);
  });

  it('reads no mark where the task has no files', () => {
    const reading = read('![the console](console.png)', []);
    expect(reading).toEqual({ marks: [], unplaced: [] });
  });
});
