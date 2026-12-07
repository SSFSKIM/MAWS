// The word cut on the design workbench (docs/doperpowers/specs/2026-11-16-word-cut-design.md, M5 task 4; the rows of
// editors.md whose place is "Design workbench"): what the toolbar, the boards rail, the canvas titles, the banners, the
// board inspector, the comments and the version preview say now, under happy-dom. What is drawn is the pictures'.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatChord } from '@shared/keymap/chord';
import { accessibleDescription } from '../../../renderer/src/test-support/accessible-text';
import type { DocumentComments } from '../../document/editor/comments/surface';
import { DeckSession } from '../../slides/editor/session';
import { transact, type Doc } from '../../yjs';
import * as Y from '../../yjs/slides';
import { design, type BoardSeed } from '../fixtures/support';
import { DesignWorkbench } from './DesignWorkbench';
import { DesignView } from './viewport';

const BOARDS: BoardSeed[] = [
  { id: 'b1', at: { x: 0, y: 0, w: 390, h: 844 }, title: 'Phone', body: '<h1 id="title">Launch</h1><p id="lede">Ship the first week.</p>' },
  { id: 'b2', at: { x: 500, y: 0, w: 1440, h: 1024 }, title: 'Desktop' },
];
const COMMENT_CHORD = formatChord('Cmd+Alt+M');

afterEach(cleanup);

const surface: DocumentComments = { opened: () => {}, overlay: () => null };
function mount(options: { doc?: Doc; comments?: boolean } = {}) {
  const doc = options.doc ?? design(BOARDS);
  const session = new DeckSession(doc, 0);
  const view = new DesignView();
  view.setRoom({ w: 1000, h: 800 });
  view.setViewport({ zoom: 1, x: 0, y: 0 });
  const utils = render(<DesignWorkbench session={session} view={view} assetUrl={() => null} system={null} readOnly={false} comments={options.comments === false ? undefined : surface} />);
  return { doc, session, view, ...utils };
}
const toolbar = () => screen.getByRole('toolbar', { name: 'Design' });
const title = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-board-title="${id}"]`)!;

describe('the toolbar', () => {
  it('G513: with several elements selected, Add comment is greyed with its reason and keeps the keyboard', () => {
    const { session } = mount();
    act(() => {
      session.show('b1');
      session.select(['title', 'lede']);
    });
    const comment = within(toolbar()).getByRole('button', { name: 'Add comment' });
    expect(comment.getAttribute('aria-disabled')).toBe('true');
    expect(comment.hasAttribute('disabled')).toBe(false);
    expect(accessibleDescription(comment)).toBe(`Select one element or a board to comment on · ${COMMENT_CHORD}`);
  });
});

describe('the banners', () => {
  // M5 task 4's review: the fold is the board's, so moving straight from one held board to another starts it closed
  it('G534: a fold opened on one held board is closed on the next', () => {
    const doc = design(BOARDS);
    transact(doc, () => {
      Y.setSlideKey(doc, 'b2', 'held', { source: '<section id="b2"><blink>x</blink></section>', reasons: ['an unknown tag <blink>'] });
      Y.setSlideKey(doc, 'b1', 'held', { source: '<section id="b1"><marquee>x</marquee></section>', reasons: ['an unknown tag <marquee>'] });
    });
    const { container, session } = mount({ doc });
    act(() => session.show('b2'));
    const fold = () => container.querySelector<HTMLDetailsElement>('[data-held-banner] details')!;
    fold().open = true;
    act(() => session.show('b1'));
    expect(fold().querySelector('li')!.textContent).toBe('an unknown tag <marquee>');
    expect(fold().open).toBe(false);
  });
});

describe('the board inspector', () => {
  it('G536, G538, G539: keeps its board heading, “Board” and “Board name”; the size caption reads “Size”; a refused size reads its limit', () => {
    const { container } = mount();
    fireEvent.click(title(container, 'b1'));
    const inspector = container.querySelector<HTMLElement>('[data-board-inspector="b1"]')!;
    expect(inspector.querySelector('h2')!.textContent).toBe('Phone');
    expect(within(inspector).getByText('Board')).toBeTruthy();
    expect(within(inspector).getByText('Board name')).toBeTruthy();
    const size = within(inspector).getByRole('combobox', { name: 'Board size' });
    expect(size.closest('.deck-inspector-row')!.querySelector('.deck-inspector-caption')!.textContent).toBe('Size');
    const width = within(inspector).getByRole('textbox', { name: 'Board width' });
    fireEvent.change(width, { target: { value: '20000' } });
    fireEvent.keyDown(width, { key: 'Enter' });
    expect(within(inspector).getByRole('alert').textContent).toBe('At most 16,384 px a side');
  });
});

describe('the toolbar notice for a refused board edit (G518)', () => {
  it('a resize past the cap reads its limit, with no board id', () => {
    const { container } = mount();
    fireEvent.click(title(container, 'b2'));
    const world = container.querySelector<HTMLElement>('[data-design-world]')!;
    fireEvent.pointerDown(container.querySelector('[data-board-handle="s"]')!, { button: 0, buttons: 1, clientX: 600, clientY: 1024, pointerId: 1 });
    fireEvent.pointerMove(world, { buttons: 1, clientX: 600, clientY: 1024 + 16_000, pointerId: 1 });
    fireEvent.pointerUp(world, { button: 0, clientX: 600, clientY: 1024 + 16_000, pointerId: 1 });
    expect(container.querySelector('[data-deck-notice]')!.textContent).toBe('At most 16,384 px a side');
  });
});
