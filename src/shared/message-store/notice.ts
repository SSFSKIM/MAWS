// What a message's notice is (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS6; the owner's ruling
// of 2026-12-06, "one with a bold-italic only"): a message notifies only where its text holds bold italics, as the
// transcript draws them, and its notification's line is the sentence that holds the first of them.
//
// The reading is the transcript's own (src/renderer/src/transcript/view/markdown/): micromark with CommonMark's two HTML
// constructs switched off (`remarkLiteralHtml`), so a tag is text and what follows it is Markdown. Bold italics are a
// `text` node that is not all white space under both a `strong` and an `emphasis`, which takes every spelling that
// draws the same (`***x***`, `**_x_**`, an emphasis inside a longer strong run) and leaves out what does not draw so: a
// code span's or block's text is `inlineCode` or `code`, and a line of stars is a `thematicBreak`. No GFM or math syntax
// is read (the package has neither), so a table is a paragraph and display math is Markdown (the document's Limits).
//
// Pure: no Node builtin and no DOM, so Fleet Web can mark the same words. Whether a message is news, and its alias, are
// the journal's caller's, not this module's.
import { fromMarkdown } from 'mdast-util-from-markdown';

/** What a notice's line is cut to (`isStoreNotice`): UTF-16 units. */
export const NOTICE_LINE_MAX = 240;

const NO_HTML = [{ disable: { null: ['htmlFlow', 'htmlText'] } }];

/**
 * A node as this module reads it. Not mdast's own union: a project that builds this module may add node types of its
 * own to mdast's content maps (the renderer's task tags do), which no walk over the union can name.
 */
type MdNode = { type: string; value?: unknown; alt?: unknown; children?: MdNode[] };
type MdText = MdNode & { value: string };

const WHITE = /\s/;
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });

/** `text` cut to `max` UTF-16 units, never through a surrogate pair (as the board's `cutTitle`). */
export function cutUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  const high = text.charCodeAt(max - 1);
  return text.slice(0, high >= 0xd800 && high <= 0xdbff ? max - 1 : max);
}

/**
 * The first `text` node in document order that is not all white space under a `strong` and an `emphasis`, with its block.
 * A walk with a stack of its own, as `flatten`'s is: valid Markdown can nest deeper than the call stack.
 */
function firstBoldItalic(root: MdNode): { node: MdText; block: MdNode } | null {
  type Frame = { node: MdNode; strong: boolean; emphasis: boolean; block: MdNode | null };
  const stack: Frame[] = [{ node: root, strong: false, emphasis: false, block: null }];
  while (stack.length > 0) {
    const { node, strong, emphasis, block } = stack.pop()!;
    if (node.type === 'text') {
      if (strong && emphasis && typeof node.value === 'string' && /\S/.test(node.value)) return { node: node as MdText, block: block ?? node };
      continue;
    }
    if (node.children === undefined) continue;
    const inner = {
      strong: strong || node.type === 'strong',
      emphasis: emphasis || node.type === 'emphasis',
      block: node.type === 'paragraph' || node.type === 'heading' ? node : block,
    };
    for (let i = node.children.length - 1; i >= 0; i--) stack.push({ node: node.children[i]!, ...inner });
  }
  return null;
}

/**
 * The block as plain text (MS6): `text` and `inlineCode` values, an image's `alt`, a `break` as one space, everything
 * else by its children; runs of white space made one space and the ends trimmed. `at` is where the node's first
 * character that is not white space lands in that text.
 */
function flatten(block: MdNode, node: MdText): { text: string; at: number } {
  let raw = '';
  let target = -1;
  const stack: MdNode[] = [block];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n === node) target = raw.length + node.value.search(/\S/);
    if ((n.type === 'text' || n.type === 'inlineCode') && typeof n.value === 'string') raw += n.value;
    else if (n.type === 'image' || n.type === 'imageReference') raw += typeof n.alt === 'string' ? n.alt : '';
    else if (n.type === 'break') raw += ' ';
    else if (n.children !== undefined) for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]!);
  }
  let text = '';
  let at = 0;
  for (let i = 0; i < raw.length; ) {
    if (WHITE.test(raw[i]!)) {
      while (i < raw.length && WHITE.test(raw[i]!)) i++;
      text += ' ';
    } else {
      if (i === target) at = text.length;
      text += raw[i];
      i++;
    }
  }
  const lead = text.length - text.trimStart().length;
  return { text: text.trim(), at: at - lead };
}

/** MS6: the line of the sentence that holds the text's first bold italics; null where it holds none. */
export function messageNotice(text: string): { line: string } | null {
  const found = firstBoldItalic(fromMarkdown(text, { extensions: NO_HTML }) as unknown as MdNode);
  if (found === null) return null;
  const block = flatten(found.block, found.node);
  for (const { segment, index } of sentences.segment(block.text)) {
    if (block.at >= index && block.at < index + segment.length) return { line: cutUnits(segment.trim(), NOTICE_LINE_MAX) };
  }
  return null;
}
