// The reader's place through an older page (`keep-place.ts`), with the list's geometry under the suite's control: a
// scroller at the viewport's top and one kept row whose drawn position the suite moves as the list would. The browser
// suite (`e2e/depth.spec.ts`, older rows) proves it against MAWS's real list; these pin the cases a fixture's short
// pages cannot reach.
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Row } from '../../transcript/model/rows';
import type { TranscriptListHandle } from '../../transcript/view/Transcript';
import { useKeepPlaceThroughOlderRows } from './keep-place';
import { LIST_COMMANDED } from './reader-intent';

afterEach(cleanup);

const KEPT = 'assistant:kept';
const rowsOf = (...ids: string[]) => ids.map((id) => ({ id })) as unknown as Row[];
const frames = async (n: number) => {
  for (let i = 0; i < n; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
};

/**
 * The list: a scroller holding the kept row 100 px below the viewport's top; `y` is where the list now draws it. The
 * list draws the rows it is given.
 */
function scene() {
  let y = 100;
  const scroller = document.createElement('div');
  const row = document.createElement('div');
  row.setAttribute('data-row-id', KEPT);
  scroller.append(row);
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: 500 }) as DOMRect;
  let height = 50;
  let above = 0;
  row.getBoundingClientRect = () => ({ top: y, bottom: y + height }) as DOMRect;
  scroller.scrollBy = vi.fn((to: ScrollToOptions) => {
    y -= to.top ?? 0;
  }) as never;
  // An index jump draws the row a frame later, aligned at the top; two frames on, the rows above it measured, the list
  // aligns it at the top again (TanStack's reconcile scrolls again when its target moves).
  const scrollToIndex = vi.fn(() => {
    requestAnimationFrame(() => {
      y = 0;
      scroller.append(row);
      requestAnimationFrame(() => requestAnimationFrame(() => void (y = 0)));
    });
  });
  const handle = { scrollElement: scroller, following: false, scrollToEnd: vi.fn(), scrollToIndex, above: () => above } as unknown as TranscriptListHandle;
  const list = { current: handle };
  const initial = rowsOf('time:turn:e1', KEPT);
  const view = renderHook(({ rows, loading, grew, revision }: { rows: Row[]; loading: boolean; grew?: boolean; revision?: number }) => useKeepPlaceThroughOlderRows(list, rows, loading, (id) => rows.findIndex((r) => r.id === id), grew, revision), {
    initialProps: { rows: initial, loading: false } as { rows: Row[]; loading: boolean; grew?: boolean; revision?: number },
  });
  return { view, initial, row, scroller, handle, at: () => y, moveTo: (to: number) => void (y = to), grow: (to: number) => void (height = to),
    // A line over the list comes or goes: the list's top moves, and the list scrolls so that its rows stay on screen
    line: (to: number) => {
      y -= to - above;
      above = to;
    } };
}

describe('the reader’s place through an older page', () => {
  it('the kept row returns to where the reader saw it when the page renames the row above it', () => {
    const s = scene();
    s.view.rerender({ rows: s.initial, loading: true });
    s.moveTo(400); // the list lost its anchor: the page's rows went in above the kept row
    s.view.rerender({ rows: rowsOf('time:turn:u1', 'user:u1', 'divider:turn:u1', KEPT), loading: false });
    expect(s.at()).toBe(100);
  });

  it('a row the page grew at its start is kept by its end, which is what the reader has read down to', () => {
    const s = scene();
    s.view.rerender({ rows: s.initial, loading: true });
    s.grow(950); // the 900 px of the same message before what was held of it
    s.view.rerender({ rows: rowsOf('time:turn:e1', KEPT), loading: false, grew: true });
    expect(s.at()).toBe(-800);
  });

  // RW10 G13: a run or a text across the top edge grows with what the page brings of it
  it('the first row that begins in view stays though the row above it, partly in view, grows under the reader’s top edge', () => {
    const s = scene();
    const above = document.createElement('div');
    above.setAttribute('data-row-id', 'group:above');
    let grown = 0;
    above.getBoundingClientRect = () => ({ top: s.at() - 300 - grown, bottom: s.at() }) as DOMRect;
    s.scroller.prepend(above);
    s.scroller.dispatchEvent(new Event('scroll'));
    const rows = rowsOf('group:above', KEPT);
    s.view.rerender({ rows: s.initial, loading: true });
    grown = 448;
    s.moveTo(548); // the list keeps the start of the row across its top edge
    s.view.rerender({ rows: [...rowsOf('user:u1'), ...rows], loading: false });
    expect(s.at()).toBe(100);
  });

  it('a text a page brought the beginning of is kept by its end, where it is all that is in view', () => {
    const s = scene();
    const text = (words: string) => [{ id: 'time:turn:e1' }, { id: KEPT, kind: 'assistant_text', text: words }] as unknown as Row[];
    s.view.rerender({ rows: text('of it, still being written'), loading: false });
    s.moveTo(-300);
    s.grow(900);
    s.scroller.dispatchEvent(new Event('scroll'));
    s.view.rerender({ rows: text('of it, still being written'), loading: true });
    s.grow(1500);
    s.view.rerender({ rows: text('The beginning of it, still being written'), loading: false });
    expect(s.at()).toBe(-900);
  });

  it('a page another list asked for keeps the place too', () => {
    const s = scene();
    s.view.rerender({ rows: s.initial, loading: false, revision: 1 }); // the source has it; the store installs it later
    s.moveTo(400);
    s.view.rerender({ rows: rowsOf('time:turn:u1', 'user:u1', KEPT), loading: false, revision: 1 });
    expect(s.at()).toBe(100);
  });

  it('a line over the list that goes while the place is held leaves the row where it was on screen', async () => {
    const s = scene();
    s.line(31); // the link is down
    s.scroller.dispatchEvent(new Event('scroll'));
    expect(s.at()).toBe(69);
    s.view.rerender({ rows: s.initial, loading: false, revision: 1 });
    s.moveTo(400);
    s.view.rerender({ rows: rowsOf('user:u1', KEPT), loading: false, revision: 1 }); // up again: the key told anew
    await frames(1);
    expect(s.at()).toBe(69);
    s.line(0);
    await frames(6);
    expect(s.at()).toBe(100);
  });

  it('nor does one that goes between the answer and its rows move it', () => {
    const s = scene();
    s.line(31);
    s.view.rerender({ rows: s.initial, loading: false, revision: 1 });
    s.line(0);
    s.view.rerender({ rows: rowsOf('user:u1', KEPT), loading: false, revision: 1 });
    expect(s.at()).toBe(100);
  });

  it('a live row drawn while the page is on its way does not spend the restoration', () => {
    const s = scene();
    s.view.rerender({ rows: s.initial, loading: true });
    const live = [...s.initial, ...rowsOf('text:live')];
    s.view.rerender({ rows: live, loading: true }); // beneath the reader: nothing moves
    expect(s.at()).toBe(100);
    s.moveTo(400);
    s.view.rerender({ rows: [...rowsOf('time:turn:u1', 'user:u1'), ...live.slice(1)], loading: false });
    expect(s.at()).toBe(100);
  });

  it('the answer and its rows in separate renders restore at the rows', () => {
    const s = scene();
    s.view.rerender({ rows: s.initial, loading: true });
    s.view.rerender({ rows: s.initial, loading: false }); // the controller answered; the store installs the page later
    s.moveTo(400);
    s.view.rerender({ rows: rowsOf('time:turn:u1', 'user:u1', KEPT), loading: false });
    expect(s.at()).toBe(100);
  });

  it('a page longer than the list draws jumps to the row by index and finishes the offset once it is drawn', async () => {
    const s = scene();
    s.view.rerender({ rows: s.initial, loading: true });
    s.row.remove(); // the page put the kept row beyond what the list renders
    const page = [...rowsOf(...Array.from({ length: 100 }, (_, i) => `user:older-${i}`), KEPT)];
    s.view.rerender({ rows: page, loading: false });
    expect(s.handle.scrollToIndex).toHaveBeenCalledWith(100, 'start');
    await frames(12);
    expect(s.at()).toBe(100);
  });

  it('a reader who scrolls while the offset is being finished keeps the place they scrolled to', async () => {
    const s = scene();
    s.view.rerender({ rows: s.initial, loading: true });
    s.row.remove();
    s.view.rerender({ rows: rowsOf(...Array.from({ length: 100 }, (_, i) => `user:older-${i}`), KEPT), loading: false });
    await frames(5); // drawn, realigned by the list, put back each time: the loop now waits for the offset to hold
    expect(s.at()).toBe(100);
    s.scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -40 }));
    s.moveTo(140); // the wheel's scroll moves the kept row down by 40 px
    s.scroller.dispatchEvent(new Event('scroll'));
    await frames(12);
    expect(s.at()).toBe(140);
  });

  it('a jump the list’s handle was asked for (find’s, a prompt’s) stops the correction: the reader is where it took them (the panel’s scalpel-3#2)', async () => {
    const s = scene();
    s.view.rerender({ rows: s.initial, loading: true });
    s.row.remove();
    s.view.rerender({ rows: rowsOf(...Array.from({ length: 100 }, (_, i) => `user:older-${i}`), KEPT), loading: false });
    await frames(5);
    expect(s.at()).toBe(100);
    s.scroller.dispatchEvent(new Event(LIST_COMMANDED));
    s.moveTo(260); // the jump scrolled the list to a match near the kept row, which now sits lower
    s.scroller.dispatchEvent(new Event('scroll'));
    await frames(12);
    expect(s.at()).toBe(260);
  });

  it('the list’s own scroll events, which no reader raised, do not stop the correction', async () => {
    const s = scene();
    s.view.rerender({ rows: s.initial, loading: true });
    s.row.remove();
    s.view.rerender({ rows: rowsOf(...Array.from({ length: 100 }, (_, i) => `user:older-${i}`), KEPT), loading: false });
    await frames(5);
    s.moveTo(60); // the list scrolls again as it measures: a scroll event with no reader's input before it
    s.scroller.dispatchEvent(new Event('scroll'));
    await frames(12);
    expect(s.at()).toBe(100);
  });

  it('a press held down through the answer makes its scrolls the reader’s, with no move event of its own', async () => {
    const s = scene();
    s.view.rerender({ rows: s.initial, loading: true });
    s.scroller.dispatchEvent(new Event('pointerdown')); // a press on the scrollbar, dragged after the page lands
    s.row.remove();
    s.view.rerender({ rows: rowsOf(...Array.from({ length: 100 }, (_, i) => `user:older-${i}`), KEPT), loading: false });
    await frames(3);
    s.moveTo(140);
    s.scroller.dispatchEvent(new Event('scroll'));
    await frames(12);
    expect(s.at()).toBe(140);
    window.dispatchEvent(new Event('pointerup'));
  });

  it('a gesture ended before the answer leaves the list’s own scrolls to the hold', async () => {
    const s = scene();
    s.view.rerender({ rows: s.initial, loading: true });
    s.scroller.dispatchEvent(new Event('pointerdown'));
    window.dispatchEvent(new Event('pointerup'));
    s.row.remove();
    s.view.rerender({ rows: rowsOf(...Array.from({ length: 100 }, (_, i) => `user:older-${i}`), KEPT), loading: false });
    await frames(5);
    s.moveTo(60); // the list scrolls again as it measures
    s.scroller.dispatchEvent(new Event('scroll'));
    await frames(12);
    expect(s.at()).toBe(100);
  });

  it('a reader the list holds at the end is the list’s, and the answered page leaves nothing to restore later', () => {
    const s = scene();
    (s.handle as unknown as { following: boolean }).following = true;
    s.view.rerender({ rows: s.initial, loading: true });
    s.moveTo(400);
    s.view.rerender({ rows: rowsOf('time:turn:u1', KEPT), loading: false });
    expect(s.at()).toBe(400);
    (s.handle as unknown as { following: boolean }).following = false;
    s.view.rerender({ rows: rowsOf('time:turn:u1', KEPT, 'text:live'), loading: false });
    expect(s.at()).toBe(400);
  });
});
