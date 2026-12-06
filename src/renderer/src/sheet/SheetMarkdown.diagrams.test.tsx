// Diagrams by the host on a question's card (the hosted store's H7, S19, clause 15: docs/doperpowers/plans/2026-12-06-
// hosted-store-h7-components.md): the card hands the host's `markdown` to the sheet's Markdown, so with `{ diagrams:
// false }` a closed Mermaid fence in a question's context and in an option's preview is drawn as code and the diagram's
// module is never requested, and with a host that gives none each draws as a diagram, as today. The mermaid plugin
// module is mocked, as the transcript's own suite mocks it: what is under test is which fences reach it. The module loads
// once for the page, so the cases run in order: none loaded it before the first.
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SheetQuestion } from '@shared/sheet/model';
import type { SheetHost } from './host';
import { QuestionCard } from './QuestionCard';
import { fixtureHost } from './test-support/fixture-host';
import { CLASH } from './test-support/questions';
import { storeSheetHost } from './test-support/store-host';

const loaded = vi.fn();
vi.mock('@streamdown/mermaid', () => ({
  createMermaidPlugin: () => (
    loaded(),
    {
      name: 'mermaid',
      type: 'diagram',
      language: 'mermaid',
      getMermaid: () => ({ initialize: () => {}, render: async () => ({ svg: '<svg data-fake-diagram="true"></svg>' }) }),
    }
  ),
}));

// Streamdown lays a diagram out once its block has been in view (an IntersectionObserver, which happy-dom never fires)
class InView {
  constructor(private readonly callback: (entries: { isIntersecting: boolean; target: Element }[], observer: InView) => void) {}
  observe(target: Element) {
    this.callback([{ isIntersecting: true, target }], this);
  }
  takeRecords = () => [];
  unobserve() {}
  disconnect() {}
}
beforeEach(() => vi.stubGlobal('IntersectionObserver', InView));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const FENCE = (edge: string) => `\`\`\`mermaid\nflowchart LR\n  ${edge}\n\`\`\``;
// The recommended option's preview is drawn beside the options, so both Markdowns of the card are on screen
const QUESTION: SheetQuestion = {
  ...CLASH,
  context: `The berths:\n\n${FENCE('A --> B')}`,
  options: CLASH.options.map((option, i) => (i === 0 ? { ...option, preview: FENCE('C --> D') } : option)),
};

async function draw(host: Pick<SheetHost, 'body' | 'openLink' | 'markdown'>) {
  const view = render(<QuestionCard session="5eed0000-0000-4000-8000-0000000000aa" question={QUESTION} draft={undefined} mark="none" busy={false} host={host} onDraft={() => {}} onDismiss={() => {}} onRetract={() => {}} onAttach={() => {}} />);
  await act(async () => {});
  return view;
}

const diagrams = (root: ParentNode) => root.querySelectorAll('.transcript-mermaid[data-drawn] [data-streamdown="mermaid-block"]').length;
const mermaidCode = (root: ParentNode) => root.querySelectorAll('[data-streamdown="code-block"][data-language="mermaid"]').length;
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

describe('a question’s Markdown and the host’s diagrams (S19)', { timeout: 30_000 }, () => {
  it('with a store’s host that says `diagrams: false`, draws the context’s fence and the preview’s as code and never requests the module', async () => {
    const view = await draw(storeSheetHost({ markdown: { diagrams: false } }));
    await settle();
    expect(view.container.querySelectorAll('[data-sheet-markdown]')).toHaveLength(2);
    expect(mermaidCode(view.container)).toBe(2);
    expect(diagrams(view.container)).toBe(0);
    expect(loaded).not.toHaveBeenCalled();
  });

  it('with a door’s host that gives none, draws each fence as a diagram, as today', async () => {
    const view = await draw(fixtureHost());
    await waitFor(() => expect(diagrams(view.container)).toBe(2), { timeout: 10_000 });
    expect(loaded).toHaveBeenCalledTimes(1);
    expect(mermaidCode(view.container)).toBe(0);
  });

  it('with `diagrams: false`, draws each fence as code once the page has loaded the module too, and `diagrams: true` as a host that gives none', async () => {
    const off = await draw(storeSheetHost({ markdown: { diagrams: false } }));
    await settle();
    expect(mermaidCode(off.container)).toBe(2);
    expect(diagrams(off.container)).toBe(0);
    cleanup();
    const on = await draw(storeSheetHost({ markdown: { diagrams: true } }));
    await waitFor(() => expect(diagrams(on.container)).toBe(2), { timeout: 10_000 });
  });
});
