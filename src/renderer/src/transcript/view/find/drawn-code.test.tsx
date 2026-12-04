// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 27's contract
// and decision 29's units): find's off-screen drawing of a row draws its code blocks unhighlighted and its mermaid fences
// as a fence whose diagram has not loaded, so it starts neither the highlighter nor mermaid's import; and it still reads
// the words the mounted row draws once that row has highlighted and drawn its diagram, scope for scope, match for match
// and in the same order. Its own file, so mermaid's load-once state (view/markdown/plugins.ts) starts unloaded.
// Mermaid itself cannot lay out in happy-dom, so its plugin module is mocked as view/markdown/mermaid.test.tsx mocks it;
// the mock's evaluation is the import starting.
import { cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fold, matchesIn } from '../../model/find';
import type { Row, RowId, TurnId } from '../../model/rows';
import { code } from '../markdown/plugins';
import { parseCacheSize, setParseCache } from '../markdown/parse-cache';
import { renderRow } from '../rows/test-support';
import { FIND_PART, rangesIn, wordsOfScope } from './scope';
import { drawnText } from './test-support';
import { drawnWordsOf } from './words';

const mermaidImported = vi.hoisted(() => vi.fn());
vi.mock('@streamdown/mermaid', () => {
  mermaidImported();
  return {
    createMermaidPlugin: () => ({
      name: 'mermaid',
      type: 'diagram',
      language: 'mermaid',
      getMermaid: () => ({ initialize: () => {}, render: async () => ({ svg: '<svg data-fake-diagram="true"></svg>' }) }),
    }),
  };
});

// Streamdown lays a diagram out once its block has been in view for 300 ms (an IntersectionObserver, which happy-dom
// never fires): every block is in view here.
class InView {
  constructor(private readonly callback: (entries: { isIntersecting: boolean; target: Element }[], observer: InView) => void) {}
  observe(target: Element) {
    this.callback([{ isIntersecting: true, target }], this);
  }
  takeRecords = () => [];
  unobserve() {}
  disconnect() {}
}

// Every highlight asked for, and the ones whose tokens have arrived (returned at once from the cache, or through the
// callback Streamdown passes)
const original = code.highlight.bind(code);
let asked: string[] = [];
let arrived: string[] = [];
const highlight = vi.spyOn(code, 'highlight');
beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', InView);
  asked = [];
  arrived = [];
  highlight.mockClear();
  highlight.mockImplementation((options, callback) => {
    asked.push(options.language);
    const ready = original(options, (result) => {
      arrived.push(options.language);
      callback?.(result);
    });
    if (ready) arrived.push(options.language);
    return ready;
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

// Prose around code blocks in four languages and one with none, each holding the query, and a mermaid fence whose
// source holds words of its own
const MARKDOWN = [
  'First we measure the gauge, then plot it.',
  '',
  '```ts',
  'const value = measure(42);',
  'export function plot(points: number[]) { return points.map((p) => p * 2); }',
  '```',
  '',
  '```py',
  'def measure(gauge):',
  '    return gauge.read()  # measure once',
  '```',
  '',
  '```json',
  '{ "measure": true, "count": 3 }',
  '```',
  '',
  '```sh',
  'pnpm measure --watch && echo "done"',
  '```',
  '',
  '```',
  'plain measure line',
  '',
  'after a blank line',
  '```',
  '',
  '```mermaid',
  'flowchart LR',
  '  A[diagramlabel] --> B[othernode]',
  '```',
  '',
  'Last, we measure again.',
].join('\n');
const answer = { id: 'a1' as RowId, turnId: 't1' as TurnId, at: '2026-12-03T10:00:00.000Z', kind: 'assistant_text', messageUuid: null, blockIndex: 0, markdown: MARKDOWN, live: false, phase: 'answer', model: null } as unknown as Row;
const QUERIES = ['measure', 'measure(42)', 'p * 2', 'gauge.read()', '"measure": true', 'after a blank', 'diagramlabel', 'othernode', 'flowchart'];

// Where a range lies: the language of its code block, or the prose
const placeOf = (range: Range) => {
  const block = (range.startContainer.parentElement ?? null)?.closest('[data-streamdown="code-block"]');
  return block ? `code:${block.getAttribute('data-language')}` : 'prose';
};
const scopes = (root: Element) => [...root.querySelectorAll(`[${FIND_PART}]`)];
// A code block drawn from shiki's result: its `pre` carries both themes' ground (Streamdown's plain lines carry none),
// and a block in a language carries coloured tokens too
const highlighted = (block: Element) => block.querySelector('[data-streamdown="code-block-body"] > pre[style*="--shiki-dark-bg"]') !== null;
const coloured = (block: Element) => block.querySelector('[data-streamdown="code-block-body"] code span span[style*="--shiki-dark"]') !== null;

describe('find’s off-screen drawing of code blocks and diagrams (decision 27’s contract, decision 29’s units)', () => {
  it('starts neither the highlighter nor mermaid’s import, and reads what the mounted row draws once highlighted and drawn', async () => {
    // Off screen, before anything has loaded, and again once Streamdown's highlighted body has loaded (a drawing of a
    // loaded body would ask for highlighting at once)
    const first = drawnWordsOf(answer, null);
    await settle();
    const detached = drawnWordsOf(answer, null);
    expect(highlight, 'the off-screen drawing asks for no highlighting').not.toHaveBeenCalled();
    expect(mermaidImported, 'the off-screen drawing starts no import of mermaid').not.toHaveBeenCalled();
    expect(detached).toEqual(first);
    expect([...detached.keys()]).toEqual(['text']);

    // Mounted: every block highlights, and the fence loads mermaid and draws its diagram
    const view = renderRow(answer);
    const root = view.container.querySelector('.transcript-row')!;
    const blocks = [...root.querySelectorAll('[data-streamdown="code-block"]')].filter((block) => block.closest('.transcript-mermaid') === null);
    expect(blocks.map((block) => block.getAttribute('data-language'))).toEqual(['ts', 'py', 'json', 'sh', '']);
    await waitFor(() => {
      expect(new Set(asked), 'every block asks for highlighting').toEqual(new Set(['ts', 'py', 'json', 'sh', '', 'mermaid']));
      expect(new Set(arrived), 'every block’s tokens arrived').toEqual(new Set(asked));
      expect(blocks.filter(highlighted).length, 'every block draws its tokens').toBe(5);
    });
    expect(blocks.map(coloured), 'the blocks in a language draw coloured tokens').toEqual([true, true, true, true, false]);
    await waitFor(() => expect(root.querySelector('.transcript-mermaid[data-drawn] svg[data-fake-diagram]'), 'the diagram is drawn').not.toBeNull());
    expect(mermaidImported).toHaveBeenCalledTimes(1);

    // The same words, scope for scope, and the same matches in the same order
    expect(drawnWordsOf(answer, root)).toEqual(detached);
    for (const scope of scopes(root)) {
      const name = scope.getAttribute(FIND_PART)!;
      const words = detached.get(name)!;
      expect(wordsOfScope(scope), `${name}: the words drawn`).toBe(words);
      for (const query of QUERIES) {
        const folded = fold(query).folded;
        const ranges = rangesIn(scope, folded);
        expect(matchesIn(words, folded), `${name}, “${query}”: the matches counted off screen are the mounted ones`).toEqual(matchesIn(wordsOfScope(scope), folded));
        expect(ranges.length, `${name}, “${query}”: one range per counted match`).toBe(matchesIn(words, folded).length);
        expect(ranges.map((range) => fold(drawnText(range)).folded)).toEqual(ranges.map(() => folded));
      }
    }
    const [scope] = scopes(root);
    expect(rangesIn(scope, 'measure').map(placeOf), 'the nth match is the nth in drawn order').toEqual(['prose', 'code:ts', 'code:py', 'code:py', 'code:json', 'code:sh', 'code:', 'prose']);
    expect(rangesIn(scope, fold('measure(42)').folded).map(placeOf), 'a match across highlighted tokens').toEqual(['code:ts']);
    for (const words of ['diagramlabel', 'othernode', 'flowchart']) expect(matchesIn(detached.get('text')!, words), `a diagram’s source (“${words}”) is not searched`).toEqual([]);

    // Off screen again, with the highlighter warm and mermaid loaded: still neither, and still the same words
    highlight.mockClear();
    expect(drawnWordsOf(answer, null)).toEqual(detached);
    expect(highlight).not.toHaveBeenCalled();
  });

  // The merge with performance under load's landing 2 (M18's parse cache), on the review of 2026-12-04: find reads a
  // finished reply's words off screen and keeps them itself, so its drawing neither reads nor fills the shared cache of
  // parses that mounted rows rely on
  it('neither reads nor fills the parse cache of finished replies', () => {
    setParseCache(true);
    const before = parseCacheSize();
    drawnWordsOf(answer, null);
    drawnWordsOf({ ...answer, id: 'a2' as RowId, markdown: `${MARKDOWN}\n\nOne more line.` } as Row, null);
    expect(parseCacheSize()).toEqual(before);
  });
});
