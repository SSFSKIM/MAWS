// UX wave U3b, landing 2 (M8; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 27,
// Interfaces §J and §K's skip list): the one walk over a searched part's scope. Its words are the scope's text nodes in
// order, chrome named one by one left out, a line break between blocks; the ranges of a query are found by the same walk,
// so each counted match has a range and each range's text is the match.
import { describe, expect, it } from 'vitest';
import { BREAK, fold, matchesIn } from '../../model/find';
import { FIND_PART, FIND_SKIP, rangesIn, wordsOfScope } from './scope';
import { drawnText } from './test-support';

function scope(html: string): HTMLElement {
  const element = document.createElement('div');
  element.setAttribute(FIND_PART, 'text');
  element.innerHTML = html;
  return element;
}
const ranges = (element: Element, query: string) => rangesIn(element, fold(query).folded).map(drawnText);
const lines = (...words: string[]) => words.join(BREAK); // the walk's break between blocks, which no query matches

describe('a scope’s words', () => {
  it('joins inline runs as drawn and puts one line break between blocks', () => {
    const element = scope('<p>Some <strong>bold</strong> and <code>code</code> and <a href="https://example.test/">a link</a>.</p><ul><li>one</li><li>two</li></ul><pre><code><span class="block">const a = 1;</span><span class="block">const b = 2;</span></code></pre>');
    expect(wordsOfScope(element)).toBe(lines('Some bold and code and a link.', 'one', 'two', 'const a = 1;', 'const b = 2;'));
  });

  it('gives a table cell a line of its own, so no match runs from one cell into the next', () => {
    expect(wordsOfScope(scope('<table><tr><th>ab</th><th>cd</th></tr><tr><td>1</td><td>2</td></tr></table>'))).toBe(lines('ab', 'cd', '1', '2'));
    expect(ranges(scope('<table><tr><td>ab</td><td>cd</td></tr></table>'), 'abcd')).toEqual([]);
  });

  it('leaves out what is marked chrome, what is hidden, and the markdown library’s own controls, and nothing else', () => {
    const element = scope([
      `<p>kept <span ${FIND_SKIP}="">skipped chrome</span>words</p>`,
      '<p><a href="https://example.test/target">link text</a><span hidden="">https://example.test/target</span></p>',
      '<div data-streamdown="code-block"><div data-streamdown="code-block-header"><span>ts</span></div><div><div data-streamdown="code-block-actions"><button>Copy Code</button></div></div><div data-streamdown="code-block-body"><pre><code>body()</code></pre></div></div>',
      '<div data-streamdown="table-wrapper"><div><div><button>Copy table</button></div></div><div><table><tr><td>cell</td></tr></table></div></div>',
      '<output class="sr-only">Copied</output>',
      '<div class="transcript-mermaid"><pre>graph TD</pre></div>',
      '<p>a formula <span class="katex"><span class="katex-mathml">x squared</span><span class="katex-html">x2</span></span> here</p>',
      '<div class="owner-message-ink"><div class="owner-message-label"><span>●</span>message</div><p>the message’s words</p></div>',
      '<p><button type="button">a button that holds words</button></p>',
    ].join(''));
    expect(wordsOfScope(element)).toBe(lines('kept ', 'words', 'link text', 'body()', 'cell', 'a formula ', ' here', 'the message’s words', 'a button that holds words'));
  });
});

describe('the ranges of a query in a scope', () => {
  it('finds a phrase that runs across inline code, bold and a link’s text, as one range over several text nodes', () => {
    const element = scope('<p>run <code>pnpm</code> <strong>test now</strong> in <a href="https://example.test/">the repo</a><span hidden="">https://example.test/</span> today</p>');
    expect(ranges(element, 'pnpm test now in the')).toEqual(['pnpm test now in the']);
    expect(ranges(element, 'the repo today')).toEqual(['the repo today']);
    const [range] = rangesIn(element, fold('pnpm test now in the').folded);
    expect(range.startContainer.parentElement?.tagName).toBe('CODE');
    expect(range.endContainer.parentElement?.tagName).toBe('A');
  });

  it('gives one range per match of the scope’s words, in order, each folding to the query', () => {
    const element = scope('<p>Gauge north</p><p>the <em>GAUGE</em> south</p><p>gau<b>ge</b></p>');
    const query = fold('gauge').folded;
    const found = rangesIn(element, query);
    expect(found.map(drawnText)).toEqual(['Gauge', 'GAUGE', 'gauge']);
    expect(found.every((range) => fold(range.toString()).folded === query)).toBe(true);
  });

  it('never runs a match across a block’s edge, and never into or through chrome', () => {
    expect(ranges(scope('<p>end of one</p><p>start of two</p>'), 'one start')).toEqual([]);
    expect(ranges(scope(`<p>keep <span ${FIND_SKIP}="">Copy</span>going</p>`), 'copy')).toEqual([]);
    expect(ranges(scope(`<p>keep <span ${FIND_SKIP}="">Copy</span>going</p>`), 'keep going')).toEqual([]);
    expect(ranges(scope(`<p>keep <span ${FIND_SKIP}="">Copy</span>going</p>`), 'going')).toEqual(['going']);
  });

  it('matches no break between blocks or where chrome stood, in the count and in the ranges alike, and a text’s own line end', () => {
    const counted = (element: Element, query: string) => matchesIn(wordsOfScope(element), fold(query).folded).length;
    const paragraphs = scope('<p>first</p><p>second</p>');
    expect([counted(paragraphs, '\nsecond'), ranges(paragraphs, '\nsecond')]).toEqual([0, []]);
    expect([counted(paragraphs, `${BREAK}second`), ranges(paragraphs, `${BREAK}second`)]).toEqual([0, []]);
    const chrome = scope(`<p>one<span ${FIND_SKIP}="">Copy</span>two</p>`);
    expect([counted(chrome, 'one\ntwo'), ranges(chrome, 'one\ntwo')]).toEqual([0, []]);
    const preformatted = scope('<pre>one\ntwo</pre>');
    expect([counted(preformatted, 'one\ntwo'), ranges(preformatted, 'one\ntwo')]).toEqual([1, ['one\ntwo']]);
  });

  it('maps many matches over many text nodes, each to its own nodes', () => {
    const element = scope(Array.from({ length: 300 }, (_, i) => `<p>row ${i} <b>gau</b>ge <i>x</i></p>`).join(''));
    const found = rangesIn(element, fold('gauge x').folded);
    expect(found).toHaveLength(300);
    expect(found.every((range) => drawnText(range) === 'gauge x')).toBe(true);
    expect(found.map((range) => range.startContainer.parentElement?.closest('p')?.textContent)).toEqual(Array.from({ length: 300 }, (_, i) => `row ${i} gauge x`));
  });

  it('maps a match in decomposed text to the characters drawn', () => {
    const element = scope('<p>un café noir</p>');
    expect(ranges(element, 'café')).toEqual(['café']);
  });

  it('finds nothing for a URL that is only a link’s target', () => {
    expect(ranges(scope('<p><a href="https://example.test/only-here">the docs</a><span hidden="">https://example.test/only-here</span></p>'), 'only-here')).toEqual([]);
  });
});
