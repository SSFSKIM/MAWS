// Markdown's `html` (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, J8): a caller
// that passes `html: 'constructs'` has the parser keep CommonMark's HTML block and inline HTML, for its own `decorate`
// stage to read; a caller that passes none keeps today's parser, which its own suites hold (sanitize.test.tsx). Either
// way, what no stage takes is its literal text. And a caller's new `decorate` pair under the same text runs the pass
// again with nothing drawn below it remounted. A parse with the constructs kept never meets the parse cache (perf-under-
// load M18): `cache` is ignored where `html` is passed, so neither mode's parse of a text is served for the other.
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import type { ExtraProps } from 'streamdown';
import type { Root as HastRoot } from 'hast';
import type { Plugin } from 'unified';
import { visit } from 'unist-util-visit';
import { afterEach, describe, expect, it } from 'vitest';
import { Markdown } from './Markdown';
import { parseCacheSize, setParseCache } from './parse-cache';

afterEach(() => {
  cleanup();
  setParseCache(true);
});

const BODY = '<to-human>\nOne paragraph with **bold**\n</to-human>\n\nA <b>tag</b> in a sentence.';

let made = 0;
// A pair that records the types the pass parsed, under names no other pair's (Streamdown caches a processor by them)
function recording() {
  const seen: string[] = [];
  made += 1;
  const source: Plugin = () => (tree) => visit(tree, (node) => void seen.push(node.type));
  const decorate: Plugin<[], HastRoot> = () => () => {};
  Object.defineProperty(source, 'name', { value: `htmlTestSource${made}` });
  Object.defineProperty(decorate, 'name', { value: `htmlTestInk${made}` });
  return { seen, decorate: { source, decorate } };
}

describe('Markdown’s html', () => {
  it('hands a stage the HTML block and the inline HTML with the constructs on, and draws what no stage takes as its text', () => {
    const { seen, decorate } = recording();
    const root = render(<Markdown markdown={BODY} live={false} decorate={decorate} html="constructs" />).container;
    expect(seen.filter((type) => type === 'html').length).toBe(3); // the block, and the sentence's two tags
    expect(root.textContent).toContain('<to-human>');
    expect(root.textContent).toContain('<b>tag</b>');
    expect(root.querySelector('b')).toBeNull();
  });

  it('keeps today’s parser where none is passed: no HTML node, the tag alone on a line its text and the bold a bold', () => {
    const { seen, decorate } = recording();
    const root = render(<Markdown markdown={BODY} live={false} decorate={decorate} />).container;
    expect(seen).not.toContain('html');
    expect(root.querySelector('[data-streamdown="strong"]')!.textContent).toBe('bold');
    expect(root.textContent).toContain('<to-human>');
  });

  it('runs the pass again for a new pair under the same text, with what it drew kept where it was, for a caller that reads HTML', async () => {
    function Counter({ children }: ComponentProps<'a'> & ExtraProps) {
      const [count, setCount] = useState(0);
      return (
        <button type="button" data-count={count} onClick={() => setCount(count + 1)}>
          {children}
        </button>
      );
    }
    const first = recording();
    const view = render(<Markdown markdown="[a link](https://example.com)" live={false} link={Counter} decorate={first.decorate} html="constructs" />);
    fireEvent.click(view.getByRole('button'));
    const button = view.getByRole('button');
    expect(button.getAttribute('data-count')).toBe('1');
    const second = recording();
    view.rerender(<Markdown markdown="[a link](https://example.com)" live={false} link={Counter} decorate={second.decorate} html="constructs" />);
    await act(async () => {});
    expect(second.seen.length).toBeGreaterThan(0);
    expect(view.getByRole('button')).toBe(button);
    expect(button.getAttribute('data-count')).toBe('1');
  });

  it('keeps no parse with the constructs on, and serves none kept without them to a caller that has them on', () => {
    setParseCache(true);
    const plain = recording();
    render(<Markdown markdown={BODY} live={false} decorate={plain.decorate} cache />);
    expect(parseCacheSize().entries).toBe(1); // the transcript's finished text, kept
    expect(plain.seen).not.toContain('html');
    cleanup();
    const kept = recording();
    render(<Markdown markdown={BODY} live={false} decorate={kept.decorate} html="constructs" cache />);
    expect(kept.seen.filter((type) => type === 'html').length).toBe(3); // parsed with the constructs, not the kept tree
    expect(parseCacheSize().entries).toBe(1); // and nothing of it stored
  });
});
