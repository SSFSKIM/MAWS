// Diagrams by the host (the hosted store's H7, S19, clause 15: docs/doperpowers/plans/2026-12-06-hosted-store-h7-
// components.md): a card hands the host's `markdown` to every Markdown it draws, so with `{ diagrams: false }` a closed
// Mermaid fence in a task's body and in an agent's comment is drawn as code and the diagram's module is never requested,
// and with a host that gives none each draws as a diagram, as today. A sealed HTML block of the body is a frame either
// way. The mermaid plugin module is mocked, as the transcript's own suite mocks it: what is under test is which fences
// reach it. The module loads once for the page, so the cases run in order: none loaded it before the first.
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import type { BoardTask } from '@shared/task-board/model';
import type { TaskBoardHost } from './host';
import { EMPTY_TASK_MEMORY } from './memory';
import { TaskCard } from './TaskCard';
import { pinTask } from './test-support/pin';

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
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

describe('a card’s Markdown and the host’s diagrams (S19)', { timeout: 30_000 }, () => {
  it('with `diagrams: false`, draws the body’s fence and the comment’s as code and never requests the module; the sealed block is still a frame', async () => {
    const { view, minted } = await draw({ diagrams: false });
    await settle();
    const body = view.container.querySelector('[data-task-markdown]')!;
    const comment = view.container.querySelector('[data-task-words]')!;
    expect(mermaidCode(body)).toBe(1);
    expect(mermaidCode(comment)).toBe(1);
    expect(diagrams(view.container)).toBe(0);
    expect(loaded).not.toHaveBeenCalled();
    expect(view.container.querySelectorAll('iframe')).toHaveLength(1);
    expect(minted).toHaveLength(1);
    expect(minted[0]!.endsWith(BLOCK)).toBe(true);
  });

  it('with a host that gives none, draws each fence as a diagram, as today, and the sealed block as a frame', async () => {
    const { view, minted } = await draw();
    await waitFor(() => expect(diagrams(view.container)).toBe(2), { timeout: 10_000 });
    expect(loaded).toHaveBeenCalledTimes(1);
    expect(mermaidCode(view.container)).toBe(0);
    expect(view.container.querySelectorAll('iframe')).toHaveLength(1);
    expect(minted).toHaveLength(1);
  });

  it('with `diagrams: false`, draws each fence as code once the page has loaded the module too, and `diagrams: true` as a host that gives none', async () => {
    const off = await draw({ diagrams: false });
    await settle();
    expect(mermaidCode(off.view.container)).toBe(2);
    expect(diagrams(off.view.container)).toBe(0);
    cleanup();
    const on = await draw({ diagrams: true });
    await waitFor(() => expect(diagrams(on.view.container)).toBe(2), { timeout: 10_000 });
  });
});
