// Diagrams by the host (the hosted store's H7, S19, clause 15: docs/doperpowers/plans/2026-12-06-hosted-store-h7-
// components.md): a card hands the host's `markdown` to every Markdown it draws, so with `{ diagrams: false }` a closed
// Mermaid fence in a task's body and in an agent's comment is drawn as code and the diagram's module is never requested,
// and with a host that gives none each draws as a diagram, as today. A sealed HTML block of the body is a frame either
// way. The mermaid plugin module is mocked, as the transcript's own suite mocks it: what is under test is whether it is
// requested, which its mock's factory records. The module is requested once for the page, so one case runs the three
// steps in order: off before anything requested it, on, and off again once it has been loaded.
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import type { BoardTask } from '@shared/task-board/model';
import type { TaskBoardHost } from './host';
import { EMPTY_TASK_MEMORY } from './memory';
import { TaskCard } from './TaskCard';
import { pinTask } from './test-support/pin';

const requested = vi.hoisted(() => ({ count: 0 }));
vi.mock('@streamdown/mermaid', () => {
  requested.count += 1; // the module's factory runs at its first import, which is the request
  return {
    createMermaidPlugin: () => ({
      name: 'mermaid',
      type: 'diagram',
      language: 'mermaid',
      getMermaid: () => ({ initialize: () => {}, render: async () => ({ svg: '<svg data-fake-diagram="true"></svg>' }) }),
    }),
  };
});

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
// A frame's address is taken, never loaded: happy-dom's child frames do not navigate
beforeAll(() => {
  (window as unknown as { happyDOM: { settings: { navigation: { disableChildFrameNavigation: boolean } } } }).happyDOM.settings.navigation.disableChildFrameNavigation = true;
});
beforeEach(() => vi.stubGlobal('IntersectionObserver', InView));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ASKER = '5eed0000-0000-4000-8000-0000000000a1';
const FENCE = (edge: string) => `\`\`\`mermaid\nflowchart LR\n  ${edge}\n\`\`\``;
const BLOCK = '<div id="from-the-agent"><b>a block</b></div>';
const TASK: BoardTask = pinTask({
  body: `The plan:\n\n${FENCE('A --> B')}\n\n${BLOCK}\n\nAfter.`,
  files: [],
  comments: [{ n: 1, seq: 3, by: { session: ASKER, alias: 'importer', agent: null }, at: '2026-11-27T16:10:00.000Z', text: `Revised:\n\n${FENCE('C --> D')}`, outcome: null }],
  outcomes: [],
});

async function draw(markdown?: TaskBoardHost['markdown']) {
  const minted: string[] = [];
  const frame: SealedFrameHost['frame'] = (document) => (minted.push(document), Promise.resolve({ ok: true as const, url: `https://frame.test/ticket-${minted.length}`, release: () => {} }));
  const host: TaskBoardHost = {
    newKey: () => '00000000-0000-4000-8000-000000000001',
    act: () => Promise.resolve({ ok: false, why: 'failed', message: 'not in this test' }),
    current: () => true,
    wakesMawsSessions: false,
    takesReopen: false,
    takesFiles: false,
    openLink: () => {},
    frame,
    open: () => {},
    ...(markdown !== undefined && { markdown }),
  };
  const props = { memory: EMPTY_TASK_MEMORY, host, current: true, set: 7, updated: false, since: 0, cannot: null, trouble: null, now: Date.parse('2026-11-28T10:00:00.000Z'), onNote: () => {}, onWake: () => {}, onAct: () => {}, onAgain: () => {}, onTag: () => {} };
  const view = render(<TaskCard task={TASK} {...props} />);
  await act(async () => {});
  return { view, minted };
}

const diagrams = (root: ParentNode) => root.querySelectorAll('.transcript-mermaid[data-drawn] [data-streamdown="mermaid-block"]').length;
const mermaidCode = (root: ParentNode) => root.querySelectorAll('[data-streamdown="code-block"][data-language="mermaid"]').length;
const settle = () => act(() => vi.dynamicImportSettled()); // every dynamic import the drawing started has resolved

describe('a card’s Markdown and the host’s diagrams (S19)', { timeout: 30_000 }, () => {
  it('draws the body’s fence and the comment’s as code with `diagrams: false`, never requesting the module, then as diagrams with none, then as code again; the sealed block a frame each time', async () => {
    // off, before anything requested the module
    const cold = await draw({ diagrams: false });
    await settle();
    expect(mermaidCode(cold.view.container.querySelector('[data-task-markdown]')!)).toBe(1);
    expect(mermaidCode(cold.view.container.querySelector('[data-task-words]')!)).toBe(1);
    expect(diagrams(cold.view.container)).toBe(0);
    expect(requested.count).toBe(0);
    expect(cold.view.container.querySelectorAll('iframe')).toHaveLength(1);
    expect(cold.minted).toHaveLength(1);
    expect(cold.minted[0]!.endsWith(BLOCK)).toBe(true);
    cleanup();

    // a host that gives none: diagrams, as today
    const on = await draw();
    await waitFor(() => expect(diagrams(on.view.container)).toBe(2), { timeout: 10_000 });
    expect(requested.count).toBe(1);
    expect(mermaidCode(on.view.container)).toBe(0);
    expect(on.view.container.querySelectorAll('iframe')).toHaveLength(1);
    cleanup();

    // off again, the module loaded for the page
    const warm = await draw({ diagrams: false });
    await settle();
    expect(mermaidCode(warm.view.container)).toBe(2);
    expect(diagrams(warm.view.container)).toBe(0);
    expect(warm.view.container.querySelectorAll('iframe')).toHaveLength(1);
    cleanup();

    // `diagrams: true` draws as a host that gives none
    const shown = await draw({ diagrams: true });
    await waitFor(() => expect(diagrams(shown.view.container)).toBe(2), { timeout: 10_000 });
  });
});
