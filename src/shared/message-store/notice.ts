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
import type { Nodes, Parents, Root } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';

/** What a notice's line is cut to (`isStoreNotice`): UTF-16 units. */
export const NOTICE_LINE_MAX = 240;

const NO_HTML = [{ disable: { null: ['htmlFlow', 'htmlText'] } }];
const WHITE = /\s/;
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });

/** `text` cut to `max` UTF-16 units, never through a surrogate pair (as the board's `cutTitle`). */
export function cutUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  const high = text.charCodeAt(max - 1);
  return text.slice(0, high >= 0xd800 && high <= 0xdbff ? max - 1 : max);
}

/** The first `text` node in document order that is not all white space under a `strong` and an `emphasis`, with its block. */
function firstBoldItalic(root: Root): { node: Nodes & { value: string }; block: Nodes } | null {
  const ancestors: Parents[] = [];
  let found: { node: Nodes & { value: string }; block: Nodes } | null = null;
  const walk = (node: Nodes): void => {
    if (found !== null) return;
    if (node.type === 'text') {
      if (/\S/.test(node.value) && ancestors.some((a) => a.type === 'strong') && ancestors.some((a) => a.type === 'emphasis')) {
        const block = ancestors.findLast((a) => a.type === 'paragraph' || a.type === 'heading') ?? node;
        found = { node, block };
      }
      return;
    }
    if (!('children' in node)) return;
    ancestors.push(node);
    for (const child of node.children) walk(child);
    ancestors.pop();
  };
  walk(root);
  return found;
}

/**
 * The block as plain text (MS6): `text` and `inlineCode` values, an image's `alt`, a `break` as one space, everything
 * else by its children; runs of white space made one space and the ends trimmed. `at` is where the node's first
 * character that is not white space lands in that text.
 */
function flatten(block: Nodes, node: Nodes & { value: string }): { text: string; at: number } {
  let raw = '';
  let target = -1;
  const walk = (n: Nodes): void => {
    if (n === node) target = raw.length + node.value.search(/\S/);
    if (n.type === 'text' || n.type === 'inlineCode') raw += n.value;
    else if (n.type === 'image' || n.type === 'imageReference') raw += n.alt ?? '';
    else if (n.type === 'break') raw += ' ';
    else if ('children' in n) for (const child of n.children) walk(child);
  };
  walk(block);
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
  const found = firstBoldItalic(fromMarkdown(text, { extensions: NO_HTML }));
  if (found === null) return null;
  const block = flatten(found.block, found.node);
  for (const { segment, index } of sentences.segment(block.text)) {
    if (block.at >= index && block.at < index + segment.length) return { line: cutUnits(segment.trim(), NOTICE_LINE_MAX) };
  }
  return null;
}
