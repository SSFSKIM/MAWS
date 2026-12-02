// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 27,
// Interfaces §J and §K): the one walk over a searched part's scope. Its words are the scope's text nodes in order, what
// the list below names left out, with a break (`BREAK`, which no query matches) between blocks and where drawn chrome
// stood; the ranges of a query are found by that same walk over the same nodes, so each match counted in a scope's words
// has one range, whose drawn text is the match.
import { BREAK, matchesIn } from '../../model/find';

export const FIND_PART = 'data-find-part'; // a searched part's scope
export const FIND_SKIP = 'data-find-skip'; // chrome inside a scope
export const FIND_CLIP = 'data-find-clip'; // a fold that cuts what is inside it; its value is the disclosure that opens it

// The skip list, whole (§K). Drawn chrome, which stands between the words around it: what a row marks as chrome; the
// markdown library's own markup (a code block's language and its controls, a table's controls); a mermaid diagram and a
// formula, whose drawing is not their source; and the presenter's label of a message to the person, MAWS's label as a
// message line's lead words are. And what is not drawn at all, which stands between nothing: a link's target kept for
// its tip, and the copy control's word for a screen reader.
const CHROME = [
  `[${FIND_SKIP}]`,
  '[data-streamdown="code-block-header"]',
  '[data-streamdown="code-block-actions"]',
  '[data-streamdown="table-wrapper"] > div:first-child:not(:last-child)',
  '.transcript-mermaid',
  '.katex',
  '.owner-message-label',
].join(', ');
const UNDRAWN = '[hidden], output.sr-only';

// What draws as a block of its own: the HTML blocks, and the markdown library's line of code (a span set to block)
const BLOCKS = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIV', 'DL', 'DT', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL']);
const isBlock = (element: Element) => BLOCKS.has(element.tagName) || element.classList.contains('block');

// The walk: each text node with its words, and a break (no node) between blocks and for skipped chrome, never two
// together and none at either end
interface Piece { node: Text | null; text: string; start: number }
function walk(scope: Element): Piece[] {
  const pieces: Piece[] = [];
  let length = 0;
  let broken = true; // at a block's edge: no second break, and none at the start
  const push = (node: Text | null, text: string) => {
    pieces.push({ node, text, start: length });
    length += text.length;
  };
  const lineBreak = () => {
    if (broken) return;
    push(null, BREAK);
    broken = true;
  };
  const visit = (parent: Node) => {
    for (let node = parent.firstChild; node !== null; node = node.nextSibling) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = (node as Text).data;
        if (text === '') continue;
        push(node as Text, text);
        broken = false;
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const element = node as Element;
        if (element.matches(UNDRAWN)) continue;
        if (element.matches(CHROME)) {
          lineBreak(); // chrome stands between the words around it: no match runs through it
          continue;
        }
        if (element.tagName === 'BR') {
          broken = false;
          lineBreak();
          continue;
        }
        const block = isBlock(element);
        if (block) lineBreak();
        visit(element);
        if (block) lineBreak();
      }
    }
  };
  visit(scope);
  if (pieces.at(-1)?.node === null) pieces.pop();
  return pieces;
}

const wordsOf = (pieces: readonly Piece[]) => pieces.map((piece) => piece.text).join('');

/** The words a scope draws: its text nodes in order, with the skipped subtrees left out and a break between blocks (and
 *  where a skipped subtree stood, so that no match runs through chrome). */
export function wordsOfScope(scope: Element): string {
  return wordsOf(walk(scope));
}

/** The ranges of a folded query in a scope, by the same walk: one per match of `matchesIn(wordsOfScope(scope), query)`. */
export function rangesIn(scope: Element, foldedQuery: string): Range[] {
  const pieces = walk(scope);
  const texts = pieces.filter((piece): piece is Piece & { node: Text } => piece.node !== null);
  // A match's start is in the text node that holds its first character, its end in the one that holds its last: a match
  // holds no break, which belongs to no node. The matches come left to right, so one cursor walks the nodes once.
  let at = 0;
  const holding = (offset: number, inclusive: boolean) => {
    while (inclusive ? offset > texts[at].start + texts[at].text.length : offset >= texts[at].start + texts[at].text.length) at += 1;
    return texts[at];
  };
  return matchesIn(wordsOf(pieces), foldedQuery).map(({ start, end }) => {
    const first = holding(start, false);
    const last = holding(end, true);
    const range = scope.ownerDocument.createRange();
    range.setStart(first.node, start - first.start);
    range.setEnd(last.node, end - last.start);
    return range;
  });
}

/** The element under a row that carries a searched part's scope, or null where the row does not draw it (a mod's drawing). */
export function scopeIn(row: Element, scope: string): Element | null {
  return [...row.querySelectorAll(`[${FIND_PART}]`)].find((part) => part.getAttribute(FIND_PART) === scope) ?? null;
}
