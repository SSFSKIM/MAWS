// The agent's markdown (D1, D7 of docs/doperpowers/plans/2026-10-12-p3-b-documents.md; S4's DocMarkdown, S5's
// milestones): every block kind round-trips, ids are kept where the dialect shows them and minted elsewhere, the chips,
// math, the `:::` blocks and the table row ids have their syntax, overlapping comments read without nesting, text
// that looks like markup survives, and serialize → parse is a fixed point on the fixture.
import type { JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { describe, expect, it } from 'vitest';
import { everyKindJSON } from './fixtures';
import { docMarkdown, stripMilestones } from './markdown';
import { BLOCK_TYPES, schemaFor } from './schema';

const schema = schemaFor();
const md = docMarkdown();
const docOf = (blocks: PMNode[]) => schema.nodes.doc.create(null, blocks);
const counter = () => {
  let n = 0;
  return () => `new${++n}`;
};
/** serialize(parse(x)), the normal form; a fixed point once reached. */
const normal = (markdown: string) => md.serialize(docOf(md.parse(markdown, { generateID: counter() })));
const fixture = () => schema.nodeFromJSON(everyKindJSON());

/** Every id the dialect shows: top-level blocks, textblocks in the doc, quotes and callouts, list items, table rows. */
function visibleIds(json: JSONContent, parent = 'doc', top = true, out: string[] = []): string[] {
  const id = json.attrs?.id as string | undefined;
  const textblock = json.type === 'paragraph' || json.type === 'heading';
  if (id && (top || (textblock && ['doc', 'blockquote', 'callout'].includes(parent)) || ['listItem', 'taskItem', 'tableRow'].includes(json.type ?? ''))) out.push(id);
  for (const child of json.content ?? []) visibleIds(child, json.type ?? '', json.type === 'doc', out);
  return out;
}
/** The doc as stored, but for what a parse cannot know: ids, and comment marks (their threads are elsewhere). */
const stored = (node: PMNode): unknown => schema.nodeFromJSON(withoutIdsAndComments(node.toJSON())).toJSON();
function withoutIdsAndComments(json: unknown): unknown {
  if (Array.isArray(json)) return json.map(withoutIdsAndComments);
  if (json == null || typeof json !== 'object') return json;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(json)) {
    if (key === 'id') continue;
    if (key === 'marks') {
      const marks = (value as Array<{ type: string }>).filter((mark) => mark.type !== 'comment');
      if (marks.length) out.marks = withoutIdsAndComments(marks);
      continue;
    }
    out[key] = withoutIdsAndComments(value);
  }
  return out;
}

/** The JSON with every id removed and comment marks dropped (what a parse cannot know), text runs merged. */
function shape(json: JSONContent): JSONContent {
  const attrs = json.attrs ? Object.fromEntries(Object.entries(json.attrs).filter(([key]) => key !== 'id')) : undefined;
  const marks = json.marks?.filter((mark) => mark.type !== 'comment');
  const content: JSONContent[] = [];
  for (const child of (json.content ?? []).map(shape)) {
    const last = content[content.length - 1];
    if (last?.type === 'text' && child.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(child.marks ?? [])) last.text = `${last.text}${child.text}`;
    else content.push(child);
  }
  const out: JSONContent = { type: json.type, ...(attrs ? { attrs } : {}), ...(json.text != null ? { text: json.text } : {}) };
  if (marks?.length) out.marks = marks;
  if (json.content) out.content = content;
  return out;
}

describe('the dialect', () => {
  const text = md.serialize(fixture(), { milestones: new Set(['t1', 't2', 't3']) });

  it('marks one-line blocks at the line’s end and longer top-level blocks on a line after them', () => {
    expect(text).toContain('# Every kind ^h1');
    expect(text).toContain('- First item ^li1\n- Second item with **bold** ^li2\n  - Nested item ^li3\n^ul1');
    expect(text).toContain('3. Third ^li4\n4. Fourth ^li5\n^ol1');
    expect(text).toContain('- [ ] Open task ^ti1\n- [x] Done task ^ti2\n^tl1');
    expect(text).toContain('> A quoted line. ^qp1\n>\n> A second quoted line. ^qp2\n^q1');
    expect(text).toContain('```ts\nconst x = 1\n<c:t3>console.log(x)</c:t3>\n```\n^c1');
    expect(text).toContain('---\n^hr1');
    expect(text.endsWith('The end. ^p9')).toBe(true);
  });

  it('gives each table row a trailing comment, cells positional, the columns aligned', () => {
    expect(text).toContain('| Name  | Value | <!-- ^tr0 -->\n| ----- | ----- |\n| alpha | 1     | <!-- ^tr1 -->\n^tb1');
  });

  it('writes chips, math and the ::: blocks', () => {
    expect(text).toContain('Due <chip kind="date" iso="2026-10-12"/>, owned by <chip kind="mention" type="person" ref="owner" label="Owner"/>');
    expect(text).toContain(`status <chip kind="dropdown" value="Doing" options='["Todo","Doing","Done"]'/>.`);
    expect(text).toContain('Energy $$E = mc^2$$ and a figure ![A figure](https://example.com/figure.png). ^p3');
    expect(text).toContain('$$\n\\int_0^1 x\\,dx = \\tfrac12\n$$\n^mb1');
    expect(text).toContain(':::callout {tone="warn"}\nMind the gap. ^cop1\n:::\n^co1');
    expect(text).toContain(':::diagram\ngraph TD\n  A --> B\n:::\n^dg1');
    expect(text).toContain(`:::chart {spec='{"mark":"bar"}'}\nsales.csv\n:::\n^ch1`);
    expect(text).toContain(':::pending {intent="Write the risks section"} :::\n^pd1');
  });

  it('writes overlapping comments as milestones that name their thread, with no nesting (S5)', () => {
    expect(text).toContain('The plan <c:t1>ships quarterly with <c:t2>design review</c:t1> notes</c:t2>. Owners track the budget. ^p2');
    expect(stripMilestones(text)).toContain('The plan ships quarterly with design review notes. Owners track the budget. ^p2');
  });

  it('writes milestones inside code too (D2 allows the mark there), and only the threads asked for', () => {
    expect(text).toContain('const x = 1\n<c:t3>console.log(x)</c:t3>\n```');
    const some = md.serialize(fixture(), { milestones: new Set(['t2']) });
    expect(some).toContain('The plan ships quarterly with <c:t2>design review notes</c:t2>.');
    expect(some).toContain('const x = 1\nconsole.log(x)\n```');
    const none = md.serialize(fixture());
    expect(stripMilestones(none)).toBe(none);
  });
});

describe('a parse', () => {
  it('returns every block kind with the ids the markdown names and fresh ones elsewhere', () => {
    const original = fixture();
    const blocks = md.parse(md.serialize(original, { milestones: new Set(['t1']) }), { generateID: counter() });
    const parsed = docOf(blocks).toJSON() as JSONContent;
    expect(shape(parsed)).toEqual(shape(original.toJSON() as JSONContent));
    expect(visibleIds(parsed)).toEqual(visibleIds(original.toJSON() as JSONContent));
    const all = JSON.stringify(parsed);
    expect(all).toContain('"id":"new1"'); // a nested list's id is not shown, so it is minted
    expect(all).not.toContain('"id":null');
  });

  it('gives back every stored state of the fixture exactly, comments and unshown ids aside (Decision Log 15)', () => {
    const original = fixture();
    for (const milestones of [null, new Set(['t1', 't2', 't3'])]) {
      const parsed = docOf(md.parse(md.serialize(original, { milestones }), { generateID: counter() }));
      expect(stored(parsed)).toEqual(stored(original));
    }
  });

  it('reads a code block’s comment milestones away and its literal ones back, the code as it was', () => {
    const code = schema.nodes.codeBlock.create({ id: 'k1', language: 'xml' }, [
      schema.text('<c:t1>kept</c:t1> <\\c:t2>\n'),
      schema.text('commented', [schema.marks.comment.create({ threadId: 't9' })]),
    ]);
    const read = md.serialize(docOf([code]), { milestones: new Set(['t9']) });
    expect(read).toBe('```xml\n<\\c:t1>kept<\\/c:t1> <\\\\c:t2>\n<c:t9>commented</c:t9>\n```\n^k1');
    const [back] = md.parse(read);
    expect(back.attrs).toEqual({ id: 'k1', language: 'xml' });
    expect(back.textContent).toBe(code.textContent);
  });

  it('takes a marker line only after a block, never inside code', () => {
    const blocks = md.parse('```\nline ^aa\n^bb\n```\n^cc', { generateID: counter() });
    expect(blocks).toHaveLength(1);
    expect(blocks[0].attrs.id).toBe('cc');
    expect(blocks[0].textContent).toBe('line ^aa\n^bb');
  });

  it('stores a link’s address and title without control characters, and the stored link reads back exactly (Decision Log 18)', () => {
    const [block] = md.parse('[Link](<https://example.com/a\u0001b\tc\u007f> "say\u0007 \\"hi\\"\u001f") ^p1');
    const link = { type: 'link', attrs: { href: 'https://example.com/abc', title: 'say "hi"' } };
    expect(block.toJSON()).toEqual({ type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Link', marks: [link] }] });
    expect(md.parse(md.serialize(docOf([block])))[0].toJSON()).toEqual(block.toJSON());
  });

  it('keeps an empty paragraph and its id', () => {
    const doc = docOf([schema.nodes.paragraph.create({ id: 'e1' }), schema.nodes.paragraph.create({ id: 'e2' }, schema.text('after'))]);
    const text = md.serialize(doc);
    expect(md.parse(text).map((block) => block.toJSON())).toEqual(doc.toJSON().content);
  });
});

// Decision Log 15: every state the schema admits reads back as stored, one at a time, ids and comments aside. Each
// state is a top-level block; the probe that found the dialect's gaps, kept as its regression.
/** The private-use characters the dialect's serializer and parser use as sentinels (U+E000 to U+E00F). */
const SENTINEL_ALPHABET = Array.from({ length: 16 }, (_, k) => String.fromCharCode(0xe000 + k));
/** P4 W1-B (tracker L226): markup-like text a comment's edge splits into runs, one paragraph each. */
const COMMENT_SPLITS: Record<string, JSONContent> = (() => {
  const c = (text: string, thread = 't1'): JSONContent => ({ type: 'text', text, marks: [{ type: 'comment', attrs: { threadId: thread } }] });
  const t = (text: string): JSONContent => ({ type: 'text', text });
  const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });
  return {
    commentSplitNumber: p(c('1'), t('. x')),
    commentSplitMarker: p(t('x '), c('^ab')),
    commentSplitHighlight: p(c('a ='), t('=b='), c('=', 't2')),
    commentSplitAfterBreak: p(t('a'), { type: 'hardBreak' }, c('1'), t(')'), c(' b', 't2')),
  };
})();

describe('every stored state, one at a time', () => {
  const t = (text: string, marks?: JSONContent['marks']): JSONContent => ({ type: 'text', text, ...(marks ? { marks } : {}) });
  const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });
  const cell = (type: string, attrs: Record<string, unknown>, ...content: JSONContent[]): JSONContent => ({ type, attrs, content });
  const states: Record<string, JSONContent> = {
    multiParaCell: { type: 'table', content: [{ type: 'tableRow', content: [cell('tableHeader', {}, p(t('H')))] }, { type: 'tableRow', content: [cell('tableCell', {}, p(t('First')), p(t('Second')))] }] },
    emptyCell: { type: 'table', content: [{ type: 'tableRow', content: [cell('tableHeader', {}, p(t('H'))), cell('tableHeader', {}, p())] }, { type: 'tableRow', content: [cell('tableCell', {}, p()), cell('tableCell', {}, p(t('x')))] }] },
    hardBreakCell: { type: 'table', content: [{ type: 'tableRow', content: [cell('tableHeader', {}, p(t('a'), { type: 'hardBreak' }, t('b')))] }] },
    imgAsset: p(t('x '), { type: 'image', attrs: { src: 'maws-artifact://a/b.png', alt: 'A', assetId: 'as1' } }),
    imgSrcSpace: p({ type: 'image', attrs: { src: 'https://e.com/a b(1).png', alt: 'x', assetId: null } }),
    hlColor: p(t('a '), t('hi', [{ type: 'highlight', attrs: { color: '#fde68a' } }])),
    linkAdj: p(t('one', [{ type: 'link', attrs: { href: 'https://a.com', title: null } }]), t('two', [{ type: 'link', attrs: { href: 'https://b.com', title: null } }])),
    boldTrailSpace: p(t('a '), t('bold ', [{ type: 'bold' }]), t('x')),
    leadSpace: p(t('  lead and trail  ')),
    doubleSpace: p(t('a  b')),
    nbspOnly: p(t(' ')),
    codeFence: { type: 'codeBlock', attrs: { language: 'md' }, content: [t('```\ninner\n```')] },
    codeEmpty: { type: 'codeBlock', attrs: { language: 'ts' } },
    diagramColon: { type: 'diagram', attrs: { source: 'a\n:::\nb' } },
    diagramEmpty: { type: 'diagram', attrs: { source: '' } },
    chartObj: { type: 'chart', attrs: { source: 's', spec: { mark: 'bar', n: 1 } } },
    chartNull: { type: 'chart', attrs: { source: '', spec: null } },
    mathDollar: { type: 'mathBlock', attrs: { latex: 'a\n$$\nb' } },
    mathInlineNl: p({ type: 'math', attrs: { latex: 'a\nb' } }),
    mathEmpty: p({ type: 'math', attrs: { latex: '' } }),
    mentionNullRef: p({ type: 'mention', attrs: { kind: 'artifact', ref: null, label: '' } }),
    dropdownNull: p({ type: 'dropdown', attrs: { options: [], value: null } }),
    emptyCallout: { type: 'callout', attrs: { tone: 'tip' }, content: [p()] },
    calloutList: { type: 'callout', attrs: { tone: 'danger' }, content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [p(t('x'))] }] }] },
    headingEmpty: { type: 'heading', attrs: { level: 2 } },
    taskNested: { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(t('a')), { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [p(t('b'))] }] }] }] },
    listItemTwoParas: { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('a')), p(t('b'))] }] },
    orderedType: { type: 'orderedList', attrs: { start: 1, type: 'i' }, content: [{ type: 'listItem', content: [p(t('a'))] }] },
    quoteCode: { type: 'blockquote', content: [{ type: 'codeBlock', attrs: { language: null }, content: [t('x')] }] },
    codeTicks: p(t('run `x` now', [{ type: 'code' }])),
    codeEdge: p(t('a'), t(' x ', [{ type: 'code' }]), t('b')),
    codeLead: p(t(' x', [{ type: 'code' }]), t('b')),
    codeBlockLiteralMs: { type: 'codeBlock', attrs: { language: 'xml' }, content: [t('<c:chart>\n</c:chart>\n<\\c:x>')] },
    codeTrailingNl: { type: 'codeBlock', attrs: { language: null }, content: [t('a\n')] },
    linkSpace: p(t('one', [{ type: 'link', attrs: { href: 'file name.pdf', title: null } }])),
    boldPunct: p(t('end.', [{ type: 'bold' }]), t('x')),
    boldItalic: p(t('bo', [{ type: 'bold' }, { type: 'italic' }]), t('ld ', [{ type: 'bold' }]), t('x')),
    hlNested: p(t('x '), t('bold', [{ type: 'highlight', attrs: { color: '#fde68a' } }, { type: 'bold' }]), t(' y', [{ type: 'highlight', attrs: { color: '#fde68a' } }])),
    imgNullSrc: p({ type: 'image', attrs: { src: null, alt: null, assetId: 'as2' } }),
    tableSpans: { type: 'table', content: [{ type: 'tableRow', content: [cell('tableHeader', { colspan: 2, colwidth: [120, 80], align: 'center' }, p(t('Wide')))] }, { type: 'tableRow', content: [cell('tableCell', { rowspan: 2 }, p(t('tall'))), cell('tableCell', {}, p(t('b')))] }, { type: 'tableRow', content: [cell('tableCell', {}, p(t('c')))] }] },
    tableRich: { type: 'table', content: [{ type: 'tableRow', content: [cell('tableHeader', {}, p(t('H')))] }, { type: 'tableRow', content: [cell('tableCell', {}, { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('item'))] }] }, { type: 'callout', attrs: { tone: 'warn' }, content: [p(t('careful'))] }, { type: 'diagram', attrs: { source: 'x\n:::\ny' } }, { type: 'codeBlock', attrs: { language: null }, content: [t(':::\nraw')] })] }] },
    tableNoRows: { type: 'table', content: [] },
    tableSpaceCell: { type: 'table', content: [{ type: 'tableRow', content: [cell('tableHeader', {}, p(t(' padded  text ')))] }] },
    tablePipe: { type: 'table', content: [{ type: 'tableRow', content: [cell('tableHeader', {}, p(t('a|b')))] }, { type: 'tableRow', content: [cell('tableCell', {}, p(t('c')))] }] },
    calloutCode: { type: 'callout', attrs: { tone: 'note' }, content: [{ type: 'codeBlock', attrs: { language: null }, content: [t(':::\n```')] }] },
    textColonLine: p(t(':::')),
    textEntity: p(t('&#32; and &#160; and &amp;')),
    textSep: p(t('<!----> literal')),
    textMarkTag: p(t('<mark color="x">no</mark> <img src="a"/> <math latex="x"/>')),
    pendingQuote: { type: 'pending', attrs: { intent: 'He said "go" & left' } },
    // the whole-branch review's P1: emphasis closing on punctuation or an encoded space, right before a block's ` ^id`
    boldEndPunct: p(t('Hello.', [{ type: 'bold' }])),
    boldEdgeSpaces: p(t('  hello  ', [{ type: 'bold' }])),
    plainTrail: p(t('hello  ')),
    // found beside it: a line of dashes is text, not a thematic break, where the dialect shows no id before it
    textDashes: p(t('---')),
    // P4 W1-B (tracker L225): list punctuation alone on its line is text, not an empty item, and after a hardBreak not a
    // heading's underline either
    textDash: p(t('-')),
    breakDash: p(t('foo'), { type: 'hardBreak' }, t('-')),
    // P4 W1-B (tracker L226): a comment's edge inside markup-like text, the runs written side by side with no mark
    // between them, reads as the text it is
    ...COMMENT_SPLITS,
    // the whole-branch review's P6: the serializer's private-use sentinels are distinct from the same characters as text
    literalInText: p(t('a\uE0050\uE00F b \uE005'), t(' bold\uE005', [{ type: 'bold' }]), t('\uE005end')),
    // a character outside the basic plane (an emoji is a symbol) read whole at an emphasis edge
    boldEmojiClose: p(t('hi🎉', [{ type: 'bold' }]), t('x')),
    // P3-F W-DOC-B (tracker L165): bold applied only to a space
    boldOnlySpace: p(t('a'), t(' ', [{ type: 'bold' }]), t('b')),
    // P3-F W-DOC-B (tracker L166): a bare line ending inside text (an agent's soft break; the editor writes hardBreak)
    // reads back as itself, never as a heading, an underline, a list, a quote, code, a new paragraph or a hard break
    newlineHeading: p(t('a\n# b')),
    newlineSetext: p(t('Title\n---')),
    newlineItem: p(t('a\n- b')),
    newlineFence: p(t('a\n```\nb')),
    newlineBlank: p(t('a\n\nb')),
    newlineEdges: p(t('\na\n')),
    newlineBoldEdges: p(t('a'), t('\nb\n', [{ type: 'bold' }]), t('c')),
    newlineBesideBreak: p(t('a\n'), { type: 'hardBreak' }, t('b')),
    newlineInHeading: { type: 'heading', attrs: { level: 2 }, content: [t('a\n# b')] },
    newlineInCell: { type: 'table', content: [{ type: 'tableRow', content: [cell('tableHeader', {}, p(t('a\n- b')))] }] },
    // the escape beside text that spells it
    newlineLiteralEntity: p(t('&#10;\n&#10;')),
    // P3-F W-DOC-B (the architect's ruling on L166's hardBreak boundary): a hardBreak is written as CommonMark's
    // backslash break, so two in a row and one before markup-like text read back as they were
    breakDouble: p(t('a'), { type: 'hardBreak' }, { type: 'hardBreak' }, t('b')),
    breakBeforeMarkup: p(t('a'), { type: 'hardBreak' }, t('# b'), { type: 'hardBreak' }, t('1. c'), { type: 'hardBreak' }, t('---')),
    literalInCode: { type: 'codeBlock', attrs: { language: null }, content: [t(SENTINEL_ALPHABET.join('1'))] },
    literalInInlineCode: p(t(`x ${SENTINEL_ALPHABET.join('')}`, [{ type: 'code' }])),
    literalInAttributes: p({ type: 'mention', attrs: { kind: 'person', ref: 'r', label: SENTINEL_ALPHABET.join('') } }, { type: 'image', attrs: { src: 'https://e.com/a.png', alt: `x${SENTINEL_ALPHABET.join('')}`, assetId: null } }),
    // the re-review's P3: a chart's opaque spec carries the characters in its property names too
    literalInSpecKeys: { type: 'chart', attrs: { source: 'data', spec: Object.fromEntries(SENTINEL_ALPHABET.map((char, k) => [`k${char}`, { [`${char}in`]: k }])) } },
  };

  it.each(Object.entries(states))('%s', (_name, json) => {
    const doc = docOf([schema.nodeFromJSON(json)]);
    for (const ids of [true, false]) expect(stored(docOf(md.parse(md.serialize(doc, { ids }))))).toEqual(stored(doc));
  });

  // The same states with every block named, so each line the dialect marks ends in its ` ^id` (an unnamed block shows no
  // marker): the marker sits beside the content without changing how it parses (the whole-branch review's P1).
  const BLOCKS = new Set<string>(BLOCK_TYPES);
  const named = (json: JSONContent, n = { at: 0 }): JSONContent => ({
    ...json,
    ...(BLOCKS.has(json.type ?? '') ? { attrs: { ...json.attrs, id: `b${++n.at}` } } : {}),
    ...(json.content ? { content: json.content.map((child) => named(child, n)) } : {}),
  });
  it.each(Object.entries(states))('%s, its blocks named', (_name, json) => {
    const doc = docOf([schema.nodeFromJSON(named(json))]);
    expect(stored(docOf(md.parse(md.serialize(doc))))).toEqual(stored(doc));
  });
});

// P4 W1-B (tracker L226): the agent's read shows the comments, so the escape a split construct needs sits inside the
// milestone with the character it escapes, the milestones where the comment's edges are, and the line's id after them
describe('a comment’s edge inside markup-like text, its milestones shown', () => {
  const milestones = new Set(['t1', 't2']);
  it.each(Object.entries(COMMENT_SPLITS))('%s', (_name, json) => {
    for (const block of [json, { ...json, attrs: { id: 'p1' } }]) {
      const doc = docOf([schema.nodeFromJSON(block)]);
      for (const ids of [true, false]) expect(stored(docOf(md.parse(md.serialize(doc, { ids, milestones }))))).toEqual(stored(doc));
    }
  });
});

// Decision Log 18: raw content (code, display math, a diagram's source) inside a quote or a list item stays literal; the
// id and milestone preprocessing reads each line past its containers' prefixes (`> `, an item's indentation, nested).
describe('raw content inside containers', () => {
  const t = (text: string): JSONContent => ({ type: 'text', text });
  const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });
  // id-looking, marker-looking, milestone-like and fence-like lines
  const literal = 'one ^bb\n^cc\n<c:literal>\n</c:x>\n:::\n```';
  const code: JSONContent = { type: 'codeBlock', attrs: { language: 'md' }, content: [t(literal)] };
  const quote = (...content: JSONContent[]): JSONContent => ({ type: 'blockquote', content });
  const item = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content });
  const states: Record<string, JSONContent> = {
    codeInQuote: quote(code),
    // Tiptap's ordered-list tokenizer cut continuation lines a column short: the code gained a leading space
    codeInOrderedItems: { type: 'orderedList', attrs: { start: 9 }, content: [item(p(t('a')), code), item(p(t('b')), code)] },
    codeInLetteredItems: { type: 'orderedList', attrs: { start: 1, type: 'i' }, content: [item(p(t('a')), code), item(p(t('b')), { type: 'orderedList', attrs: { start: 1, type: 'a' }, content: [item(p(t('c')), code)] })] },
    codeWithItemLinesInLettered: { type: 'orderedList', attrs: { start: 1, type: 'a' }, content: [item(p(t('steps')), { type: 'codeBlock', attrs: { language: null }, content: [t('1. first\nb.  second\n  ii.  third\nc) x')] }), item(p(t('next')))] },
    codeInQuoteInItem: { type: 'bulletList', content: [item(p(t('a')), quote(p(t('q')), code))] },
    rawInQuote: quote({ type: 'diagram', attrs: { source: 'x ^bb\n^cc\n:::' } }, { type: 'mathBlock', attrs: { latex: 'y ^dd\n^ee' } }, { type: 'chart', attrs: { source: 'z ^ff\n^gg', spec: null } }),
  };

  it.each(Object.entries(states))('%s', (_name, json) => {
    const doc = docOf([schema.nodeFromJSON(json)]);
    for (const ids of [true, false]) expect(stored(docOf(md.parse(md.serialize(doc, { ids }))))).toEqual(stored(doc));
  });

  it('reads comment milestones away inside quoted and listed code, the code as it was', () => {
    const commented = (): JSONContent => ({ type: 'codeBlock', attrs: { language: null }, content: [t('kept <c:x> '), { type: 'text', text: 'noted', marks: [{ type: 'comment', attrs: { threadId: 't1' } }] }] });
    const doc = docOf([schema.nodeFromJSON(quote(quote(commented()))), schema.nodeFromJSON({ type: 'bulletList', content: [item(p(t('a')), commented())] })]);
    const read = md.serialize(doc, { milestones: new Set(['t1']) });
    expect(read).toContain('> > kept <\\c:x> <c:t1>noted</c:t1>');
    expect(read).toContain('  kept <\\c:x> <c:t1>noted</c:t1>');
    expect(stored(docOf(md.parse(read)))).toEqual(stored(doc));
  });
});

// Decision Log 19: a letter or roman marker opens a list item only when two or more spaces follow it (Pandoc's rule,
// generalised); with one space the line is text. Numbered markers keep CommonMark's one space.
describe('lettered and roman lists', () => {
  const t = (text: string): JSONContent => ({ type: 'text', text });
  const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });
  const list = (type: string, start: number, ...texts: Array<string | JSONContent[]>): JSONContent => ({
    type: 'orderedList',
    attrs: { start, type },
    content: texts.map((text) => ({ type: 'listItem', content: typeof text === 'string' ? [p(t(text))] : text })),
  });

  it.each(['Dr. Smith said so.', 'iv) the fourth'])(
    'reads the agent’s `%s` as a paragraph',
    (markdown) => {
      const blocks = md.parse(markdown);
      expect(blocks.map((block) => block.type.name)).toEqual(['paragraph']);
      expect(blocks[0].textContent).toBe(markdown);
    },
  );

  it('reads a marker followed by two spaces as an item', () => {
    const [block] = md.parse('a.  one\nb.  two\n\nIV)  four');
    expect(block.toJSON()).toMatchObject({ type: 'orderedList', attrs: { start: 1, type: 'a' } });
    expect(block.childCount).toBe(2);
    expect(md.parse('IV)  four')[0].toJSON()).toMatchObject({ type: 'orderedList', attrs: { start: 4, type: 'I' } });
    expect(md.parse('a.  one\nI.  two').map((list) => list.attrs.type)).toEqual(['a', 'I']); // another style, another list
    expect(md.parse('vv.  not roman').map((block) => block.type.name)).toEqual(['orderedList']); // two letters: lettered
    expect(md.parse('iiii.  neither').map((block) => block.type.name)).toEqual(['paragraph']);
  });

  const lists: Record<string, JSONContent> = {
    alpha: list('a', 1, 'one', 'two', 'three'),
    alphaFromI: list('a', 9, 'nine', 'ten'),
    alphaPastZ: list('a', 26, 'z', 'aa', 'ab'),
    roman: list('i', 1, 'one', 'two', 'three', 'four'),
    nested: list('a', 1, [p(t('outer')), list('i', 1, 'inner one', 'inner two')], 'second'),
    letteredInNumbered: { type: 'orderedList', attrs: { start: 1, type: null }, content: [{ type: 'listItem', content: [p(t('n')), list('a', 1, 'x', 'y')] }] },
  };
  it.each([
    ['a', 1],
    ['I', 4],
  ])('keeps whitespace-only lines of code in an item of a `%s` list exactly', (type, start) => {
    const code = 'one\n\ntwo\n  \nthree\n\t\nfour\n \t ';
    const doc = docOf([schema.nodeFromJSON(list(type as string, start as number, [p(t('steps')), { type: 'codeBlock', attrs: { language: 'ts' }, content: [t(code)] }], 'next'))]);
    const [back] = md.parse(md.serialize(doc));
    expect(back.child(0).child(1).textContent).toBe(code);
    expect(stored(docOf([back]))).toEqual(stored(doc));
  });

  it.each(Object.entries(lists))('reads the serializer’s %s back as the same list', (_name, json) => {
    const doc = docOf([schema.nodeFromJSON(json)]);
    for (const ids of [true, false]) expect(stored(docOf(md.parse(md.serialize(doc, { ids }))))).toEqual(stored(doc));
  });
});

describe('text that reads as markup', () => {
  const tricky = [
    '2*3*4 and _under_ but snake_case',
    '[not a link](x) and `not code` and ~~not struck~~',
    '# not a heading',
    '- not a list',
    '1. not a list either',
    '> not a quote',
    ':::callout not a callout',
    'cost $$5 and <chip kind="date"/> and <b>tags</b>',
    '==not highlighted== and ++not underlined++',
    'an entity &amp; a backslash \\ here',
    'ends like a marker ^ab12',
    'A.  Lincoln, two spaces after',
    '회의는 분기마다 열리고 **디자인 리뷰**를 포함한다',
  ];
  it.each(tricky)('survives a round trip: %s', (value) => {
    const doc = docOf([schema.nodes.paragraph.create({ id: 'x1' }, schema.text(value))]);
    expect(md.parse(md.serialize(doc)).map((block) => block.toJSON())).toEqual(doc.toJSON().content);
  });
});

// P3-F W-DOC-B (tracker L166): the canonical form (the agent's read, ids on or off) writes a bare line ending as `&#10;`,
// code keeping its raw line ends; the agent's own soft break and that escape parse alike; a literal `&#10;` and a
// hardBreak read as before. A reader's Markdown (an export) is export/markdown.test.ts's.
describe('a line ending inside text', () => {
  const para = (id: string, ...content: PMNode[]) => schema.nodes.paragraph.create({ id }, content);
  const hardBreak = () => schema.nodes.hardBreak.create();

  it('reads back alike from an agent’s soft break and from &#10;; a literal &#10; as before, a hardBreak as a backslash break', () => {
    const inline = (markdown: string) => md.parse(markdown)[0].toJSON().content;
    expect(inline('one\ntwo ^p1')).toEqual([{ type: 'text', text: 'one\ntwo' }]);
    expect(inline('one&#10;two ^p1')).toEqual([{ type: 'text', text: 'one\ntwo' }]);
    expect(inline('one &amp;#10; two ^p1')).toEqual([{ type: 'text', text: 'one &#10; two' }]);
    expect(md.serialize(docOf([para('p1', schema.text('a'), hardBreak(), schema.text('b'))]))).toBe('a\\\nb ^p1');
  });
});

describe('the fixed point (serialize → parse)', () => {
  it('holds on the fixture', () => {
    const once = md.serialize(fixture());
    expect(normal(once)).toBe(once);
  });
});
