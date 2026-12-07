// The one reading of a body (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §35, Y8;
// M5's Proves): which image names which of the task's files, over trees parsed as the board's Markdown parses them
// (CommonMark with GitHub's tables), and that every file is placed by a mark or stands in `unplaced`, never both or neither.
import type { Html, Root } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { describe, expect, it } from 'vitest';
import { visit } from 'unist-util-visit';
import { FRAME_ELEMENTS, fileOfImage, giveBack, inlineStyle, INLINE_ELEMENTS, INLINE_STYLE, opensFrame, readBody, type BodyReading, type FileMark, type FrameMark, type LinkedMark, type TagMark } from './body';
import type { BoardFile, BoardLink } from './model';

const file = (name: string, kind: BoardFile['kind'] = 'image/png', n = 1): BoardFile => ({ id: String(n).repeat(64).slice(0, 64), name, kind, bytes: 1000 * n });
const CONSOLE = file('console.png', 'image/png', 1);
const SPACED = file('the run.png', 'image/png', 2);
const RUN = file('run.webm', 'video/webm', 3);
const FILES = [CONSOLE, SPACED, RUN];

const parse = (body: string): Root => fromMarkdown(body, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
const read = (body: string, files: readonly BoardFile[] = FILES): BodyReading => readBody(parse(body), files);
const fileMarks = (reading: BodyReading): FileMark[] => reading.marks.filter((mark): mark is FileMark => mark.kind === 'file');
const placed = (reading: BodyReading) => fileMarks(reading).map((mark) => mark.file.name);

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
    expect(fileMarks(reading)[0]!.node.alt).toBe('the console');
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
    expect(fileMarks(reading).map((mark) => mark.node.alt)).toEqual(['first', 'second']);
    expect(reading.unplaced).toEqual([SPACED, RUN]);
    partitions(reading);
  });

  it('places an image inside a list item, between two steps', () => {
    const tree = parse('1. Open the console\n\n   ![the console](console.png)\n\n2. Press Rotate');
    const reading = readBody(tree, FILES);
    expect(placed(reading)).toEqual(['console.png']);
    // the mark's node is the image inside the first item's paragraphs
    const items = (tree.children[0] as { children: { children: { children?: unknown[] }[] }[] }).children;
    expect(items[0]!.children.flatMap((child) => child.children ?? [])).toContain(fileMarks(reading)[0]!.node);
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

// The Task Board's B9 (§52, N24; M3's Proves): an image of no file whose source has a picture's or a video's linked copy
// is a `linked` mark of its own, carrying its record; it is never a `file` mark and never in `unplaced`.
describe('readBody’s linked copies (N24)', () => {
  const link = (path: string, kind: BoardLink['kind'], n: number): BoardLink => ({ path, id: n.toString(16).repeat(64).slice(0, 64), kind, bytes: 100 * n, at: '2026-12-06T14:02:00.000Z' });
  const linkedMarks = (reading: BodyReading): LinkedMark[] => reading.marks.filter((mark): mark is LinkedMark => mark.kind === 'linked');
  const withLinks = (body: string, files: readonly BoardFile[], links: readonly BoardLink[]) => readBody(parse(body), files, links);

  it('places an image that names an attached file by B7’s rule; one whose source has a picture’s copy by a linked mark; one whose source has a text copy not at all', () => {
    const SHOT = link('shots/today.png', 'image/png', 5);
    const NOTES = link('docs/notes.md', 'text/plain', 6);
    const CLIP = link('/scratch/clip.webm', 'video/webm', 7);
    const reading = withLinks('![c](console.png) ![t](shots/today.png) ![n](docs/notes.md) ![v](/scratch/clip.webm)', [CONSOLE], [SHOT, NOTES, CLIP]);
    expect(placed(reading)).toEqual(['console.png']);
    expect(linkedMarks(reading).map((mark) => [mark.node.alt, mark.link])).toEqual([['t', SHOT], ['v', CLIP]]);
    expect(reading.unplaced).toEqual([]);
  });

  it('lets the attached file win where both rules match', () => {
    const reading = withLinks('![c](shots/console.png)', [CONSOLE], [link('shots/console.png', 'image/png', 5)]);
    expect(placed(reading)).toEqual(['console.png']);
    expect(linkedMarks(reading)).toEqual([]);
  });

  it('gives two images of one last name, each with a picture’s copy of other bytes, a mark each with its own record, and leaves the attached file the body does not place in `unplaced`', () => {
    const BEFORE = link('before/view.png', 'image/png', 8);
    const AFTER = link('after/view.png', 'image/png', 9);
    const reading = withLinks('![before](before/view.png)\n\n![after](after/view.png)', [CONSOLE], [BEFORE, AFTER]);
    expect(linkedMarks(reading).map((mark) => mark.link)).toEqual([BEFORE, AFTER]);
    expect(fileMarks(reading)).toEqual([]);
    expect(reading.unplaced).toEqual([CONSOLE]);
    partitions(reading, [CONSOLE]);
  });

  it('finds a source by its path as the click reads it, exactly: percent-decoded, its line suffix off, nothing normalized', () => {
    const SPACE = link('shots/the view.png', 'image/png', 10);
    expect(linkedMarks(withLinks('![s](shots/the%20view.png)', [], [SPACE])).map((mark) => mark.link)).toEqual([SPACE]);
    expect(linkedMarks(withLinks('![s](<shots/the view.png>)', [], [SPACE])).map((mark) => mark.link)).toEqual([SPACE]);
    expect(linkedMarks(withLinks('![s](./shots/the%20view.png)', [], [SPACE]))).toEqual([]);
    expect(linkedMarks(withLinks('![s](https://example.com/shots/the%20view.png)', [], [SPACE]))).toEqual([]);
  });

  it('reads a `file:` image naming this machine by its rest for a copy alone (N25): with its own copy, an attached file of the same last name is not placed by it and stays unplaced', () => {
    const SCRATCH = link('/scratch/console.png', 'image/png', 11); // other bytes than the attached console.png's
    for (const source of ['file:///scratch/console.png', 'file://localhost/scratch/console.png']) {
      const reading = withLinks(`![the scratch console](${source})`, [CONSOLE], [SCRATCH]);
      expect(linkedMarks(reading).map((mark) => mark.link), source).toEqual([SCRATCH]);
      expect(fileMarks(reading), source).toEqual([]);
      expect(reading.unplaced, source).toEqual([CONSOLE]);
    }
    // with no copy, the attached file is still not named by a `file:` address (B7's rule), nor one of another machine
    expect(withLinks('![c](file:///scratch/console.png)', [CONSOLE], []).unplaced).toEqual([CONSOLE]);
    expect(linkedMarks(withLinks('![c](file://elsewhere/scratch/console.png)', [CONSOLE], [SCRATCH]))).toEqual([]);
  });

  it('reads no linked mark where no links are handed (a read that does not allow them)', () => {
    expect(readBody(parse('![t](shots/today.png)'), [])).toEqual({ marks: [], unplaced: [] });
  });
});

// The Task Board's B7, M6 (§36, Y28; M6's Proves): which HTML is a frame and which a tag in a sentence, over trees parsed
// with CommonMark's two HTML constructs on, as the board's pass parses them; and the blocks the board does not take,
// given back to Markdown read with the constructs off, in their place and at their own offsets.
const offParse = (text: string): Root => fromMarkdown(text, { extensions: [gfm(), { disable: { null: ['htmlFlow', 'htmlText'] } }], mdastExtensions: [gfmFromMarkdown()] });
const frameMarks = (reading: BodyReading): FrameMark[] => reading.marks.filter((mark): mark is FrameMark => mark.kind === 'frame');
const tagMarks = (reading: BodyReading): TagMark[] => reading.marks.filter((mark): mark is TagMark => mark.kind === 'tag');
const given = (body: string): Root => {
  const tree = parse(body);
  giveBack(tree, body, offParse);
  return tree;
};
const typesIn = (tree: Root): string[] => {
  const types: string[] = [];
  visit(tree, (node) => void types.push(node.type));
  return types;
};

describe('opensFrame (Y28)', () => {
  it.each(['<div>', '<div class="states">\n<b>ok</b>\n</div>', '<table>\n<tr><td>1</td></tr>\n</table>', '<script>\ndocument.body.append(1)\n</script>', '<svg viewBox="0 0 10 10"><circle r="4"/></svg>', '<DIV>', '  <section>', '<details open>', '<math><mi>x</mi></math>', '<canvas id="c"></canvas>', '<p>'])('opens a frame for %j', (block) => {
    expect(opensFrame(block)).toBe(true);
  });

  it.each(['</div>', '<!-- a note -->', '<!DOCTYPE html>', '<?xml version="1.0"?>', '<![CDATA[x]]>', '<your-token>', '<x-thing>a</x-thing>', '<to-human>', 'div', '', '<>', '< div>'])('opens none for %j', (block) => {
    expect(opensFrame(block)).toBe(false);
  });

  it('knows the HTML standard’s elements, svg and math, and no custom element', () => {
    for (const name of ['div', 'table', 'script', 'style', 'span', 'b', 'iframe', 'svg', 'math', 'template', 'search']) expect(FRAME_ELEMENTS.has(name), name).toBe(true);
    for (const name of ['your-token', 'x-thing', 'to-human', 'message', 'foo']) expect(FRAME_ELEMENTS.has(name), name).toBe(false);
  });
});

describe('inlineStyle (Y28)', () => {
  it('keeps the five properties, each value in its form', () => {
    expect(INLINE_STYLE).toEqual(['color', 'background-color', 'font-weight', 'font-style', 'text-decoration']);
    expect(inlineStyle('color: #c00; background-color: rgba(255, 0, 0, 0.2); font-weight: 600; font-style: italic; text-decoration: underline dotted')).toEqual({
      color: '#c00',
      'background-color': 'rgba(255, 0, 0, 0.2)',
      'font-weight': '600',
      'font-style': 'italic',
      'text-decoration': 'underline dotted',
    });
    expect(inlineStyle(' COLOR : Red ;')).toEqual({ color: 'Red' });
  });

  it('passes var(--fg) and the other five frame names', () => {
    for (const name of ['--fg', '--fg-muted', '--bg', '--bg-raised', '--border', '--accent']) expect(inlineStyle(`color: var(${name})`)).toEqual({ color: `var(${name})` });
  });

  it('drops position, a url, an expression, a value past 64 characters, and a property written twice with a bad second value', () => {
    expect(inlineStyle('color: #c00; position: fixed')).toEqual({ color: '#c00' });
    expect(inlineStyle('background: url(https://example.com/x.png)')).toEqual({});
    expect(inlineStyle('background-color: url(x.png)')).toEqual({});
    expect(inlineStyle('color: expression(alert(1))')).toEqual({});
    expect(inlineStyle(`color: ${'a'.repeat(65)}`)).toEqual({});
    expect(inlineStyle(`color: ${'a'.repeat(64)}`)).toEqual({ color: 'a'.repeat(64) });
    expect(inlineStyle('color: red; color: url(x)')).toEqual({});
    expect(inlineStyle('color: red; color: blue')).toEqual({ color: 'blue' });
    expect(inlineStyle('color: "red"; font-weight: bold !important; text-decoration: x/y; font-style:')).toEqual({});
    expect(inlineStyle('')).toEqual({});
  });
});

describe('readBody’s frames and tags (Y28, §36)', () => {
  it('marks each block that opens a frame, numbered from 1 in the tree’s order, with its source; a block inside a list item where it stands', () => {
    const body = '<div id="a">\n<b>one</b>\n</div>\n\n1. a step\n\n   <table><tr><td>2</td></tr></table>\n\n<script>\nlet x = 1;\n</script>';
    const reading = read(body);
    const frames = frameMarks(reading);
    expect(frames.map((mark) => [mark.n, mark.html])).toEqual([
      [1, '<div id="a">\n<b>one</b>\n</div>'],
      [2, '<table><tr><td>2</td></tr></table>'],
      [3, '<script>\nlet x = 1;\n</script>'],
    ]);
    expect(frames.every((mark) => mark.node.type === 'html' && mark.html === mark.node.value)).toBe(true);
    partitions(reading);
  });

  it('marks no frame for a comment, a declaration, a closing tag or a tag of no element on its own line', () => {
    expect(frameMarks(read('<!-- a note -->\n\n<your-token>\n\n<x-thing>a</x-thing>\n\n</div>\n\n<!DOCTYPE html>'))).toEqual([]);
  });

  it('marks a pair of the listed elements in one parent, with its style read through inlineStyle, and `<br>` alone', () => {
    const reading = read('Text with <span style="color: #c00; position: fixed">red</span> and <b>bold</b>,<br>then <em><code>x</code></em>.');
    const tags = tagMarks(reading);
    expect(tags.map((mark) => [mark.element, mark.style, mark.open.value, mark.close?.value ?? null])).toEqual([
      ['span', { color: '#c00' }, '<span style="color: #c00; position: fixed">', '</span>'],
      ['b', {}, '<b>', '</b>'],
      ['br', {}, '<br>', null],
      ['code', {}, '<code>', '</code>'],
      ['em', {}, '<em>', '</em>'],
    ]);
    expect(INLINE_ELEMENTS).toEqual(['span', 'b', 'i', 'em', 'strong', 'u', 's', 'mark', 'sub', 'sup', 'small', 'kbd', 'code', 'br']);
  });

  it('marks no tag with an attribute other than style, of an element not listed, unclosed, crossing, or split across parents', () => {
    const body = 'a <span onclick="x()">b</span> <img src="https://example.com/x.png"> <a href="https://example.com">c</a> <div>d</div> <b>open <i>cross</b> it</i> <u>e\n\nf</u> <span style="color: red" class="x">g</span> <B>h</B>';
    const tags = tagMarks(read(body));
    expect(tags.map((mark) => mark.element)).toEqual(['b']); // `<B>…</B>`: a name's case is not its meaning
  });

  it('marks a pair nested in another, and one inside a link and a table cell', () => {
    const tags = tagMarks(read('<b>bold <i>both</i></b> [<mark>m</mark>](https://example.com)\n\n| a |\n| --- |\n| <sub>2</sub> |'));
    expect(tags.map((mark) => mark.element).sort()).toEqual(['b', 'i', 'mark', 'sub']);
  });

  it('reads an unquoted style through the same list: a listed property kept, any other dropped', () => {
    const tags = tagMarks(read('a <span style=color:red>red</span> and <span style=position:fixed>still</span>'));
    expect(tags.map((mark) => [mark.element, mark.style])).toEqual([
      ['span', { color: 'red' }],
      ['span', {}],
    ]);
  });

  it('marks a block whose first tag is a listed inline element alone on its line as a frame, as any element of the standard (Y28)', () => {
    const reading = read('<b>\nbold words\n</b>\n\n<span>\na span\n</span>');
    expect(frameMarks(reading).map((mark) => [mark.n, mark.html])).toEqual([
      [1, '<b>\nbold words\n</b>'],
      [2, '<span>\na span\n</span>'],
    ]);
    expect(tagMarks(reading)).toEqual([]);
  });
});

describe('giveBack (Y28)', () => {
  const htmlNodes = (tree: Root): Html[] => {
    const found: Html[] = [];
    visit(tree, 'html', (node) => void found.push(node));
    return found;
  };

  it('gives a block the board does not take back to Markdown: the tags as text, a bold a bold, and both paragraphs', () => {
    const one = '<to-human>\nOne paragraph with **bold**\n</to-human>';
    const tree = given(one);
    expect(htmlNodes(tree)).toEqual([]);
    expect(typesIn(tree)).toContain('strong');
    const strong: { position?: { start: { offset?: number } } }[] = [];
    visit(tree, 'strong', (node) => void strong.push(node));
    expect(strong[0]!.position!.start.offset).toBe(one.indexOf('**bold**'));
    const texts: string[] = [];
    visit(tree, 'text', (node) => void texts.push(node.value));
    expect(texts.join('')).toContain('<to-human>');
    expect(texts.join('')).toContain('</to-human>');

    // the second paragraph's closing tag is a tag in its sentence, which the transcript's own rule draws as its text
    const two = given('<to-human>\nPara1\n\nPara2\n</to-human>');
    expect(two.children.map((node) => node.type)).toEqual(['paragraph', 'paragraph']);
    expect(htmlNodes(two).map((node) => node.value)).toEqual(['</to-human>']);
  });

  it('keeps a block that opens a frame as it is, to its blank line, and what follows is Markdown', () => {
    const body = '<div>\nrow **one**\n\n**after**';
    const tree = given(body);
    expect(htmlNodes(tree).map((node) => node.value)).toEqual(['<div>\nrow **one**']);
    expect(tree.children.map((node) => node.type)).toEqual(['html', 'paragraph']);
    expect(typesIn(tree).filter((type) => type === 'strong')).toHaveLength(1);
  });

  it('gives back a placeholder followed directly by a list item and a picture: the tag as text, the item a list, the picture placed at its own offset', () => {
    const body = '<your-token>\n- the item\n![the console](console.png)';
    const tree = given(body);
    expect(htmlNodes(tree)).toEqual([]);
    expect(typesIn(tree)).toContain('list');
    const reading = readBody(tree, FILES);
    expect(placed(reading)).toEqual(['console.png']);
    expect(fileMarks(reading)[0]!.node.position!.start.offset).toBe(body.indexOf('!['));
    expect(reading.unplaced).toEqual([SPACED, RUN]);
    partitions(reading);
  });

  it('gives back a block inside a list item and a quote, each node at its offset in the whole body', () => {
    const body = 'Intro\n\n- a step\n\n  <your-token>\n  then **b**\n\n> <x-thing>\n> and *c*';
    const tree = given(body);
    expect(htmlNodes(tree)).toEqual([]);
    const at = (type: 'strong' | 'emphasis') => {
      const found: number[] = [];
      visit(tree, type, (node) => void found.push(node.position!.start.offset!));
      return found;
    };
    expect(at('strong')).toEqual([body.indexOf('**b**')]);
    expect(at('emphasis')).toEqual([body.indexOf('*c*')]);
  });

  it('resolves a reference in a given-back block whose definition stands elsewhere in the body, as the whole body’s parse does', () => {
    const body = '<your-token>\nsee [the docs][docs], [docs] and the note[^1]\n\n[docs]: https://example.com/docs\n\n[^1]: a note';
    const tree = given(body);
    expect(htmlNodes(tree)).toEqual([]);
    const references: string[] = [];
    visit(tree, (node) => void ((node.type === 'linkReference' || node.type === 'footnoteReference') && references.push(`${node.type} ${node.identifier}`)));
    expect(references).toEqual(['linkReference docs', 'linkReference docs', 'footnoteReference 1']);
    const at: number[] = [];
    visit(tree, 'linkReference', (node) => void at.push(node.position!.start.offset!));
    expect(at).toEqual([body.indexOf('[the docs]'), body.indexOf('[docs] and')]);
    expect(tree.children.map((node) => node.type)).toEqual(['paragraph', 'definition', 'footnoteDefinition']);
  });

  it('keeps in the row a file whose image has no place in the body’s source (a position the give-back could not map)', () => {
    const tree = parse('A picture: ![the console](console.png) and ![](run.webm)');
    visit(tree, 'image', (node) => void (node.url === 'console.png' && delete node.position));
    const reading = readBody(tree, FILES);
    expect(placed(reading)).toEqual(['run.webm']);
    expect(reading.unplaced).toEqual([CONSOLE, SPACED]);
    partitions(reading);
  });

  it('leaves a body with no block it does not take as it was', () => {
    const body = 'Plain **text**, a <b>tag</b> in a sentence, and\n\n<div>\na frame\n</div>';
    const before = JSON.stringify(parse(body));
    expect(JSON.stringify(given(body))).toBe(before);
  });
});
