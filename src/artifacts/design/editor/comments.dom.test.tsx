// P3-E1 M4 (docs/doperpowers/plans/2026-10-16-p3-e1-design-workbench.md, M4; the parent's Decision Logs 12, 13 (2) and 20):
// the workbench's comments under happy-dom. Comment with nothing selected anchors the active board; showing a board's
// thread selects its frame, an element's selects it on its board. "Move to board…" moves the selection's roots across
// boards in one undo step, their threads with them, and refuses a move the destination cannot take, writing nothing.
// The board and element comments, their pins through every move, the merged pins and the popover's following of its pin
// are e2e/design-comments.spec.ts's.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accessibleDescription } from '../../../renderer/src/test-support/accessible-text';
import type { CommentOverlayProps, CommentedPassage, DocumentComments } from '../../document/editor/comments/surface';
import { readFlat, ROOT } from '../../slides/model';
import { addThread } from '../../slides/threads';
import { DeckSession } from '../../slides/editor/session';
import { transact } from '../../yjs';
import * as Y from '../../yjs/slides';
import { design, type BoardSeed } from '../fixtures/support';
import { moveOriginOf } from '../move';
import { DesignWorkbench } from './DesignWorkbench';
import { DesignView } from './viewport';

const PINS = Array.from({ length: 23 }, (_, i) => `<div id="p${i}" style="position:absolute; left:${i}px; top:0px; width:10px; height:10px"></div>`).join('');
const BOARDS: BoardSeed[] = [
  { id: 'b1', at: { x: 0, y: 0, w: 390, h: 844 }, title: 'Phone', body: '<h1 id="title" style="font-size:72px">Launch</h1><p id="lede">Ship the first week.</p><div id="cta" style="position:absolute; left:24px; top:740px; width:342px; height:56px"></div><div id="cta2" style="position:absolute; left:24px; top:640px; width:342px; height:56px"></div>' },
  { id: 'b2', at: { x: 500, y: 0, w: 1440, h: 1024 }, title: 'Desktop' },
  { id: 'full', at: { x: 2000, y: 0, w: 800, h: 600 }, title: 'Full', body: PINS },
];

afterEach(cleanup);

function mount() {
  const doc = design(BOARDS);
  const session = new DeckSession(doc, 0);
  const view = new DesignView();
  view.setRoom({ w: 1000, h: 800 });
  view.setViewport({ zoom: 0.5, x: 10, y: 20 });
  let overlay: CommentOverlayProps | null = null;
  const opened = vi.fn<(p: CommentedPassage) => void>();
  const surface: DocumentComments = {
    opened,
    overlay: (props) => {
      overlay = props;
      return null;
    },
  };
  const utils = render(<DesignWorkbench session={session} view={view} assetUrl={() => null} system={null} readOnly={false} comments={surface} />);
  /** The same workbench, read-only now (the replica turned so). */
  const turnReadOnly = () => utils.rerender(<DesignWorkbench session={session} view={view} assetUrl={() => null} system={null} readOnly comments={surface} />);
  return { doc, session, view, opened, overlay: () => overlay!, turnReadOnly, ...utils };
}
const openMenu = (trigger: HTMLElement) => fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });

describe('comments on a design', () => {
  it('with nothing selected the active board is the target; ⌥⌘M comments it too', () => {
    const { session, opened, container } = mount();
    act(() => session.show('b2'));
    fireEvent.keyDown(container.querySelector('[data-design-comment-frame]')!, { code: 'KeyM', altKey: true, metaKey: true });
    expect(opened.mock.calls[0]![0]).toMatchObject({ tabId: 'b2', tabTitle: 'Desktop', quote: 'Desktop', artifactTarget: 'board' });
  });

  it('showing a board’s thread selects its frame; an element’s activates its board and selects it', async () => {
    const { doc, session, view } = mount();
    addThread(doc, { threadId: 'tb', slideId: 'b2', elementId: ROOT, quote: 'Desktop', by: { kind: 'human' }, at: 1 }, 'deck-comments');
    addThread(doc, { threadId: 'te', slideId: 'b1', elementId: 'lede', quote: 'Ship the first week.', by: { kind: 'human' }, at: 1 }, 'deck-comments');
    act(() => session.toggleRail('comments')); // the word cut (G512): the header's Comments opens it
    const rail = await screen.findByRole('complementary', { name: 'Comments' });
    await act(async () => new Promise((r) => setTimeout(r, 80)));
    fireEvent.click(within(rail).getByRole('button', { name: 'Show board: Desktop' }));
    expect([session.snapshot().currentSlide, session.snapshot().selection, view.snapshot().frame]).toEqual(['b2', [], 'b2']);
    fireEvent.click(within(rail).getByRole('button', { name: 'Show element: Ship the first week.' }));
    expect([session.snapshot().currentSlide, session.snapshot().selection, view.snapshot().frame]).toEqual(['b1', ['lede'], null]);
  });
});

/** happy-dom lays nothing out: a board's elements report their style's box (C's comments test's way). */
function fakeLayout(container: HTMLElement, boardId: string): void {
  const root = container.querySelector<HTMLElement>(`[data-board-id="${boardId}"] .maws-slide`)!;
  const px = (n: HTMLElement, k: string) => Number.parseFloat(n.style.getPropertyValue(k)) || 0;
  for (const n of root.querySelectorAll<HTMLElement>('[data-eid]')) {
    Object.defineProperty(n, 'offsetLeft', { configurable: true, get: () => px(n, 'left') });
    Object.defineProperty(n, 'offsetTop', { configurable: true, get: () => px(n, 'top') });
    Object.defineProperty(n, 'offsetWidth', { configurable: true, get: () => px(n, 'width') });
    Object.defineProperty(n, 'offsetHeight', { configurable: true, get: () => px(n, 'height') });
    Object.defineProperty(n, 'offsetParent', { configurable: true, get: () => root });
  }
}

describe('Move to board…', () => {
  it('moves the selected elements’ roots across boards in one undo step, their threads with them, the moved ones selected there', () => {
    const { doc, session } = mount();
    addThread(doc, { threadId: 't1', slideId: 'b1', elementId: 'cta', quote: '', by: { kind: 'human' }, at: 1 }, 'deck-comments');
    act(() => {
      session.show('b1');
      session.select(['cta', 'lede']);
    });
    openMenu(screen.getByRole('button', { name: 'Move to board…' }));
    const menu = screen.getByRole('menu', { name: 'Move to board…' });
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Desktop', 'Full']); // not the board it is on
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Desktop' }));
    const { currentSlide, selection } = session.snapshot();
    expect(currentSlide).toBe('b2');
    expect(selection).toHaveLength(2);
    for (const id of selection) expect(Y.hasElement(doc, 'b2', id)).toBe(true);
    expect(selection.map((id) => moveOriginOf(doc, 'b2', id)!.element).sort()).toEqual(['cta', 'lede']);
    expect(Y.hasElement(doc, 'b1', 'cta') || Y.hasElement(doc, 'b1', 'lede')).toBe(false);
    const moved = selection.find((id) => moveOriginOf(doc, 'b2', id)!.element === 'cta')!;
    expect(Y.threadScalars(doc, 't1')).toMatchObject({ slideId: 'b2', elementId: moved });
    // a pinned element keeps its place on the destination
    expect(readFlat(doc, 'b2').find((e) => e.id === moved)!.style).toMatchObject({ left: '24px', top: '740px' });
    act(() => session.undoStep());
    expect(Y.hasElement(doc, 'b1', 'cta') && Y.hasElement(doc, 'b1', 'lede')).toBe(true);
    expect(Y.threadScalars(doc, 't1')).toMatchObject({ slideId: 'b1', elementId: 'cta' });
  });

  it('an open menu writes nothing once its choice no longer holds: read-only, writes held, the selection or a board gone', () => {
    const cases: [string, (m: ReturnType<typeof mount>) => void][] = [
      ['the replica turned read-only', (m) => m.turnReadOnly()],
      ['writes held (a version shown)', (m) => m.session.holdWrites(true)],
      ['the selection cleared', (m) => m.session.select([])],
      ['the selected element deleted elsewhere', (m) => transact(m.doc, () => Y.deleteElement(m.doc, 'b1', 'cta'), 'remote')],
      ['the destination deleted elsewhere', (m) => transact(m.doc, () => Y.deleteSlide(m.doc, 'b2'), 'remote')],
      ['the destination held elsewhere', (m) => transact(m.doc, () => Y.setSlideKey(m.doc, 'b2', 'held', { source: '<section id="b2"></section>', reasons: ['broken'] }), 'remote')],
    ];
    for (const [what, turn] of cases) {
      const m = mount();
      addThread(m.doc, { threadId: 't1', slideId: 'b1', elementId: 'cta', quote: '', by: { kind: 'human' }, at: 1 }, 'deck-comments');
      act(() => {
        m.session.show('b1');
        m.session.select(['cta']);
      });
      openMenu(screen.getByRole('button', { name: 'Move to board…' }));
      const item = screen.getByRole('menuitem', { name: 'Desktop' });
      const state = () => ({ b1: Y.elementIds(m.doc, 'b1').sort(), b2: Y.hasSlide(m.doc, 'b2') ? Y.elementIds(m.doc, 'b2').sort() : null, thread: { ...Y.threadScalars(m.doc, 't1') } });
      act(() => turn(m));
      const before = state(); // as the change left it
      if (item.isConnected) fireEvent.click(item);
      expect(state(), what).toEqual(before);
      expect(m.session.snapshot().canUndo, what).toBe(false);
      cleanup();
    }
  });

  it('refuses a move the destination cannot take whole, writing nothing, and says why', () => {
    const { doc, session, container } = mount();
    act(() => {
      session.show('b1');
      session.select(['cta', 'cta2']); // the full board holds 23 pinned children: the second would pass its 24
    });
    const before = Y.elementIds(doc, 'full').length;
    openMenu(screen.getByRole('button', { name: 'Move to board…' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Full' }));
    expect(Y.elementIds(doc, 'full')).toHaveLength(before);
    expect(Y.hasElement(doc, 'b1', 'cta') && Y.hasElement(doc, 'b1', 'cta2')).toBe(true);
    // the word cut (G518): the notice in a person's words, the model's reason its description
    const notice = container.querySelector<HTMLElement>('[data-deck-notice]')!;
    expect(notice.textContent).toBe('Can’t move these elements there');
    expect(accessibleDescription(notice)).toMatch(/board full/);
    expect(session.snapshot().canUndo).toBe(false);
  });
});

describe('the comment frame’s cost while the world pans (DL39’s bounded wave)', () => {
  it('with no pin and no card on screen a pan or a zoom asks nothing of the card host; a pin follows every pan; a card on screen is located again on every pan', async () => {
    const { doc, view, overlay, container } = mount();
    // each render of the frame hands the card host a new set of props: the same object means no render asked it
    const asked = overlay();
    act(() => view.setViewport({ zoom: 0.5, x: 40, y: 20 }));
    act(() => view.setViewport({ zoom: 0.25, x: 40, y: 20 }));
    expect(overlay()).toBe(asked);
    // a board's open thread pins it: its pin follows the pan
    act(() => void addThread(doc, { threadId: 't1', slideId: 'b1', elementId: ROOT, quote: 'Phone', by: { kind: 'human' }, at: 1 }, 'deck-comments'));
    await act(async () => new Promise((r) => setTimeout(r, 80)));
    act(() => view.setViewport({ zoom: 0.5, x: 70, y: 20 }));
    const pin = container.querySelector<HTMLElement>('[data-board-pin="b1"]')!;
    expect([pin.style.left, pin.style.top]).toEqual([`${70 + 390 * 0.5}px`, '20px']);
    // a card on screen (its thread active): every pan moves its layout key, so the host locates it again
    act(() => overlay().setActive('t1'));
    const key = overlay().layoutKey;
    act(() => view.setViewport({ zoom: 0.5, x: 90, y: 25 }));
    expect(overlay().layoutKey).not.toBe(key);
  });
});

// P4-B2 (D16 of docs/doperpowers/plans/2026-10-21-p4-b2-slides-boards.md; the prior art's V6, V11, V15): the pin popover on
// a world of boards. The frame and the world at the window's top-left, 1000 × 800; a pin where its style puts it, its
// 20 px box above its corner (comments.css's margin).
describe('the pin popover over the world', () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });
  const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  function fakeRects(container: HTMLElement): void {
    const frame = container.querySelector<HTMLElement>('[data-design-comment-frame]')!;
    const world = container.querySelector<HTMLElement>('[data-stage-surface]')!;
    Object.defineProperty(frame, 'clientWidth', { configurable: true, get: () => 1000 });
    Object.defineProperty(frame, 'clientHeight', { configurable: true, get: () => 800 });
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this === frame || this === world) return box(0, 0, 1000, 800);
      if (this instanceof HTMLElement && this.classList.contains('deck-comment-pin')) return box(Number.parseFloat(this.style.left) + 2, Number.parseFloat(this.style.top) - 20, 20, 20);
      return box(0, 0, 0, 0);
    });
    restore = () => spy.mockRestore();
  }
  const settle = () => act(async () => new Promise((r) => setTimeout(r, 80)));
  const popover = () => document.querySelector<HTMLElement>('[data-pin-popover]');

  // the review's P2: cancelling the closing press's pointerdown does not cancel the click its gesture ends in
  it('the closing press on another board’s title selects nothing, its click included; the next click is the title’s again', async () => {
    const { doc, view, session, container } = mount();
    addThread(doc, { threadId: 't1', slideId: 'b1', elementId: 'cta', quote: 'Buy', by: { kind: 'human' }, at: 1, body: 'Bigger?' }, 'deck-comments');
    act(() => session.show('b1'));
    fakeLayout(container, 'b1');
    fakeRects(container);
    await settle();
    fireEvent.click(container.querySelector<HTMLElement>('[data-comment-pin="cta"]')!);
    const title = container.querySelector<HTMLElement>('[data-board-title="b2"]')!;
    fireEvent.pointerDown(title, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(title, { button: 0, pointerId: 1 });
    fireEvent.click(title, { detail: 1 });
    expect(popover()).toBeNull();
    expect([view.snapshot().frame, session.snapshot().currentSlide]).toEqual([null, 'b1']);
    await settle(); // the gesture over: its click is no longer swallowed
    fireEvent.click(title, { detail: 1 });
    expect([view.snapshot().frame, session.snapshot().currentSlide]).toEqual(['b2', 'b2']);
  });

  it('a pointer whose end never arrives: the next press anywhere removes the swallower, so a later real click is the title’s', async () => {
    const { doc, view, session, container } = mount();
    addThread(doc, { threadId: 't1', slideId: 'b1', elementId: 'cta', quote: 'Buy', by: { kind: 'human' }, at: 1, body: 'Bigger?' }, 'deck-comments');
    act(() => session.show('b1'));
    fakeLayout(container, 'b1');
    fakeRects(container);
    await settle();
    const title = container.querySelector<HTMLElement>('[data-board-title="b2"]')!;
    fireEvent.click(container.querySelector<HTMLElement>('[data-comment-pin="cta"]')!, { detail: 1 });
    fireEvent.pointerDown(title, { button: 0, pointerId: 1 }); // consumed; no pointerup, no pointercancel, no click
    expect(popover()).toBeNull();
    fireEvent.pointerDown(container.querySelector<HTMLElement>('[data-comment-pin="cta"]')!, { button: 0, pointerId: 2 }); // the next press, anywhere (the title's own selects on a press): the swallower goes with it
    fireEvent.click(title, { detail: 1 });
    expect([view.snapshot().frame, session.snapshot().currentSlide]).toEqual(['b2', 'b2']);
  });

  it('a board’s own pin opens its popover; the rail’s Show of a board’s thread does too (V11)', async () => {
    const { doc, session, container } = mount();
    addThread(doc, { threadId: 'tb', slideId: 'b2', elementId: ROOT, quote: 'Desktop', by: { kind: 'human' }, at: 1, body: 'Wider?' }, 'deck-comments');
    fakeRects(container);
    await settle();
    fireEvent.click(container.querySelector<HTMLElement>('[data-board-pin="b2"]')!);
    expect(screen.getByRole('dialog', { name: 'Comments on “Desktop”' })).toBeTruthy();
    fireEvent.click(container.querySelector<HTMLElement>('[data-board-pin="b2"]')!);
    expect(popover()).toBeNull();
    act(() => session.toggleRail('comments')); // the word cut (G512): the header's Comments opens it
    await settle();
    fireEvent.click(within(screen.getByRole('complementary', { name: 'Comments' })).getByRole('button', { name: 'Show board: Desktop' }));
    expect(popover()!.querySelector('[data-thread="tb"]')!.getAttribute('aria-current')).toBe('true');
  });

  // the review's P2: a popover's pin merged into a count would leave the popover nowhere to stand
  it('the open popover’s pin is never merged: a zoom-out while open, and the rail’s Show of a merged pin’s thread', async () => {
    const { doc, session, view, container } = mount();
    addThread(doc, { threadId: 'a', slideId: 'b1', elementId: 'cta', quote: 'Buy', by: { kind: 'human' }, at: 1, body: 'One' }, 'deck-comments');
    addThread(doc, { threadId: 'b', slideId: 'b1', elementId: 'cta2', quote: 'Also', by: { kind: 'human' }, at: 2, body: 'Two' }, 'deck-comments');
    fakeLayout(container, 'b1');
    fakeRects(container);
    await settle();
    fireEvent.click(container.querySelector<HTMLElement>('[data-comment-pin="cta"]')!);
    act(() => view.setViewport({ zoom: 0.25, x: 10, y: 20 })); // 25 px apart: they would merge
    await settle();
    expect(container.querySelector('[data-pin-cluster]')).toBeNull();
    expect(container.querySelectorAll('[data-comment-pin="cta"], [data-comment-pin="cta2"]')).toHaveLength(2); // the other a pin of its own
    expect(popover()!.style.visibility).toBe('');
    // closed, the keyboard off its pin: they merge; the rail's Show of one's thread opens its popover on its own pin
    fireEvent.keyDown(popover()!.querySelector('textarea')!, { key: 'Escape' });
    await settle();
    act(() => (container.querySelector<HTMLElement>('[data-comment-pin="cta"]')!.blur()));
    await settle();
    expect(container.querySelector('[data-pin-cluster]')).not.toBeNull();
    act(() => session.toggleRail('comments')); // the word cut (G512): the header's Comments opens it
    await settle();
    fireEvent.click(screen.getByRole('complementary', { name: 'Comments' }).querySelector<HTMLElement>('article[data-thread="b"] .deck-thread-quote')!);
    await settle();
    expect(container.querySelector('[data-comment-pin="cta2"]')).not.toBeNull();
    expect(popover()!.querySelector('[data-thread="b"]')!.getAttribute('aria-current')).toBe('true');
    expect(popover()!.style.visibility).toBe('');
  });
});
