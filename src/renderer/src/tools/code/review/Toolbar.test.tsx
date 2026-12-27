// How Review's toolbar wraps (UX wave U5b, M3; the execution document's §F and card 1 at its default): on one line when its
// parts fit and otherwise by measure. happy-dom lays nothing out: the widths are stubbed through the stack's one seam. The
// toolbar's controls are held by review.test.tsx, over the real tool; Wrap and the disabled Split by
// e2e/code-tools.spec.ts.
import { cleanup, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installResizeObserver } from '../../../test-support/resize';
import { reviewLayout } from './measure';
import { Toolbar, totalsWords } from './Toolbar';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// The parts' natural widths and the toolbar's room, by the first selector an element matches.
function widths(table: Record<string, number>): void {
  vi.spyOn(reviewLayout, 'width').mockImplementation((element) => {
    for (const [selector, width] of Object.entries(table)) if (element.matches(selector)) return width;
    return 0;
  });
}
const PARTS = {
  '[data-review-header]': 200, // "12 files · +340 −120"
  '[data-review-toolbar-chip]': 130, // "2 unsent comments"
  '[data-review-collapse]': 80,
  '[data-review-nav]': 250, // the counter, ↑, ↓ and View
};

const props = (over: Partial<ComponentProps<typeof Toolbar>> = {}): ComponentProps<typeof Toolbar> => ({
  totals: totalsWords({ files: 12, added: 340, removed: 120 }),
  allFolded: false,
  onFoldAll: () => {},
  counter: { index: 2, count: 41 },
  onHunk: () => {},
  mode: 'unified',
  splitRoom: true,
  onMode: () => {},
  wrap: false,
  onWrap: () => {},
  ...over,
});
const chip = <span>2 unsent comments</span>;
const lines = () => document.querySelector<HTMLElement>('[data-review-toolbar]')!.dataset.lines;

describe('the toolbar’s lines', () => {
  it('gives the chip a line of its own when it does not fit beside the totals', () => {
    widths({ '[data-review-toolbar]': 300, ...PARTS });
    render(<Toolbar {...props({ chip })} />);
    expect(lines()).toBe('3');
  });

  it('measures its room inside its padding and border', () => {
    const { resize } = installResizeObserver();
    widths({ '[data-review-toolbar]': 546, ...PARTS }); // the parts' one line exactly: 200 + 8 + 80 + 8 + 250
    render(<Toolbar {...props()} />);
    expect(lines()).toBe('1');
    const root = document.querySelector<HTMLElement>('[data-review-toolbar]')!;
    root.style.padding = '0 11px';
    root.style.borderLeft = '1px solid';
    root.style.borderRight = '1px solid';
    resize(root, { width: 522, height: 30 });
    expect(lines()).toBe('2'); // 24 px of the box are not room
  });
});
