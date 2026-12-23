import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { _resetIOSDetectionForTests } from '@tanstack/react-virtual';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Row, RowId } from '../model/rows';
import { TranscriptList, type TranscriptListHandle, type TranscriptListProps } from './Transcript';
import { scrollSignature, type TranscriptScroll } from './scroll-carry';
import { compactingRow } from './compacting'; // UX wave U3b (M4)
import { LIST_COMMANDED } from '../../lane-a/view/reader-intent';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  _resetIOSDetectionForTests();
});

const resizeEntry = (target: Element, height: number): ResizeObserverEntry => ({
  target,
  borderBoxSize: [{ blockSize: height, inlineSize: 390 }],
  contentBoxSize: [{ blockSize: height, inlineSize: 390 }],
  devicePixelContentBoxSize: [{ blockSize: height, inlineSize: 390 }],
  contentRect: new DOMRectReadOnly(0, 0, 390, height),
});

// Only layout is supplied: the real list and virtualizer decide what to scroll and when to follow. Browser coverage
// in desk-web/e2e/stream-scroll.spec.ts exercises actual wheel/touch-like input and measured streaming Markdown.
async function scene(ios = false, observedMeasurements = ios) {
  const observers = new Set<{ targets: Set<Element>; callback: ResizeObserverCallback; observer: ResizeObserver }>();
  const heights = new WeakMap<Element, number>();
  if (ios) {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone');
    _resetIOSDetectionForTests();
  }
  if (observedMeasurements) {
    vi.stubGlobal('ResizeObserver', class {
      private readonly entry: { targets: Set<Element>; callback: ResizeObserverCallback; observer: ResizeObserver };
      constructor(callback: ResizeObserverCallback) {
        this.entry = { targets: new Set(), callback, observer: this as unknown as ResizeObserver };
        observers.add(this.entry);
      }
      observe(target: Element) { this.entry.targets.add(target); }
      unobserve(target: Element) { this.entry.targets.delete(target); }
      disconnect() { observers.delete(this.entry); }
    });
  }
  let top = 0;
  let frozenSize: number | null = null;
  let pendingContentSize: string | null = null;
  let overflow = 0;
  let rowsReach = false; // the rows' own bottoms reach past the sizer, as placed and sized now
  let endShortfall = 0;
  const writes: number[] = [];
  const rowsBottom = (el: HTMLElement) => !rowsReach ? 0 : Math.max(0, ...[...el.querySelectorAll<HTMLElement>('[data-index]')].map((row) => Number.parseFloat(row.style.top) + (heights.get(row) ?? 56)));
  const size = (el: HTMLElement) => frozenSize !== null && el.hasAttribute('data-transcript-scroller') ? frozenSize : Math.max((Number.parseFloat((el.firstElementChild as HTMLElement | null)?.style.height ?? '0') || 0) + overflow, rowsBottom(el));
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-transcript-scroller') ? 200 : this.hasAttribute('data-index') ? heights.get(this) ?? 56 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) { return size(this); });
  vi.spyOn(HTMLElement.prototype, 'scrollTop', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-transcript-scroller')) top = Math.max(0, Math.min(top, size(this) - 200 - endShortfall));
    return top;
  });
  vi.spyOn(HTMLElement.prototype, 'scrollTo').mockImplementation(function (this: HTMLElement, options?: ScrollToOptions | number) {
    if (typeof options === 'object' && options.top !== undefined) {
      top = Math.max(0, Math.min(options.top, size(this) - 200 - endShortfall));
      writes.push(top);
    }
  });
  const rows: Row[] = Array.from({ length: 60 }, (_, i) => ({ id: `scroll-row-${i}` as RowId, turnId: null, at: '', kind: 'time', label: `Line ${i}` }));
  const handle = createRef<TranscriptListHandle>();
  const changed = vi.fn();
  const moved = vi.fn(); // UX wave U3b, landing 2 (M7's review)
  const draw = (next: Row[]) => <TranscriptList rows={next} renderRow={(row) => <div>{row.id}</div>} handle={handle} onFollowChange={changed} onMoved={moved} />;
  const view = render(draw(rows));
  await waitFor(() => expect(top).toBeGreaterThan(1000));
  const scroller = handle.current!.scrollElement!;
  act(() => { fireEvent.scroll(scroller); });
  writes.length = 0;
  changed.mockClear();
  moved.mockClear();
  return {
    handle, changed, moved, writes, scroller,
    freezeDOMSize: () => { frozenSize = size(scroller); },
    commitDOMSize: () => {
      frozenSize = null;
      if (pendingContentSize !== null) (scroller.firstElementChild as HTMLElement).style.height = pendingContentSize;
      pendingContentSize = null;
    },
    extendDOMEnd: (pixels: number) => { overflow = pixels; },
    rowsReachDOMEnd: () => { rowsReach = true; },
    roundDOMEnd: (pixels: number) => { endShortfall = pixels; },
    reportContentSize: () => act(() => {
      const content = scroller.firstElementChild!;
      for (const { targets, callback, observer } of observers) {
        if (targets.has(content)) callback([resizeEntry(content, size(scroller))], observer);
      }
    }),
    resizeRow: (edge: 'first' | 'last' | HTMLElement, delta = 40) => {
      const mounted = [...scroller.querySelectorAll<HTMLElement>('[data-index]')];
      const row = edge === 'first' ? mounted[0] : edge === 'last' ? mounted.at(-1)! : edge;
      const height = (heights.get(row) ?? 56) + delta;
      heights.set(row, height);
      act(() => {
        for (const { targets, callback, observer } of observers) {
          if (targets.has(row)) callback([resizeEntry(row, height)], observer);
        }
      });
      if (frozenSize !== null) {
        const style = (scroller.firstElementChild as HTMLElement).style;
        pendingContentSize = style.height;
        style.height = `${frozenSize}px`;
      }
    },
    // The observers' delivery of a row's growth as the browser runs it, outside React's act: the virtualiser's own
    // re-render waits for a later task, so only what the list commits in the delivery's microtasks reaches the DOM.
    growUnacted: (row: HTMLElement, delta: number) => {
      const height = (heights.get(row) ?? 56) + delta;
      heights.set(row, height);
      const acting = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
      for (const { targets, callback, observer } of observers) {
        if (targets.has(row)) callback([resizeEntry(row, height)], observer);
      }
      return Promise.resolve().then(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = acting; });
    },
    move: (by: number, report = true) => act(() => {
      top += by;
      if (report) fireEvent.scroll(scroller);
    }),
    readerMove: (by: number, report = true) => act(() => {
      fireEvent.wheel(scroller, { deltaY: by });
      top += by;
      if (report) fireEvent.scroll(scroller);
    }),
    stream: () => view.rerender(draw([...rows, { id: 'new-stream-row' as RowId, turnId: null, at: '', kind: 'time', label: 'Incoming answer' }])),
    rows,
    redraw: (next: readonly Row[]) => view.rerender(draw([...next])), // UX wave U3b (M4): a list the view composed
  };
}

for (const [input, up] of [
  ['wheel', (el: HTMLElement) => fireEvent.wheel(el, { deltaY: -1 })],
  ['touch drag', (el: HTMLElement) => {
    fireEvent.touchStart(el, { touches: [{ identifier: 1, clientY: 100 }] });
    fireEvent.touchMove(el, { touches: [{ identifier: 1, clientY: 101 }] });
  }],
] as const) {
  it(`${input} scroll-up intent stops following before any scroll event or incoming row`, async () => {
    const s = await scene();
    act(() => { up(s.scroller); });
    expect(s.handle.current!.following).toBe(false);
    s.stream();
    expect(s.handle.current!.following).toBe(false);
    expect(s.writes).toEqual([]);
  });
}

it('a scroll-capable key does not release a list that did not move', async () => {
  const s = await scene();
  act(() => { fireEvent.keyDown(s.scroller, { key: 'ArrowUp' }); });
  s.stream();
  expect(s.handle.current!.following).toBe(true);
  expect(s.changed.mock.calls).toEqual([]);
});

for (const key of ['PageUp', 'Home']) {
  it(`${key} from a short editor witnesses outer-list movement before its scroll event`, async () => {
    const s = await scene();
    const editor = document.createElement('textarea');
    editor.className = 'transcript-peer-input';
    s.scroller.querySelector('[data-index]')!.appendChild(editor);
    act(() => { fireEvent.keyDown(editor, { key }); });
    s.move(-40, false);
    s.stream();
    expect(s.handle.current!.following).toBe(false);
    expect(s.writes).toEqual([]);
  });

  it(`${key} targeted at body after a gutter click witnesses this list's upward movement`, async () => {
    const s = await scene();
    const gutter = document.createElement('div');
    s.scroller.appendChild(gutter);
    act(() => {
      fireEvent.pointerDown(gutter, { pointerType: 'mouse', button: 0, pointerId: 7 });
      fireEvent.pointerUp(window, { pointerType: 'mouse', button: 0, pointerId: 7 });
      fireEvent.keyDown(document.body, { key });
    });
    s.move(-40, false);
    s.stream();
    expect(s.handle.current!.following).toBe(false);
    expect(s.writes).toEqual([]);
  });
}

it('Home from a contained group at its top can witness the outer movement WebKit actually performs', async () => {
  const s = await scene();
  const group = document.createElement('div');
  group.className = 'transcript-group-cells';
  group.style.overflowY = 'auto';
  group.style.overscrollBehaviorY = 'contain';
  Object.defineProperties(group, { scrollHeight: { value: 600 }, clientHeight: { value: 224 }, scrollTop: { value: 0 } });
  s.scroller.querySelector('[data-index]')!.appendChild(group);
  act(() => { fireEvent.keyDown(group, { key: 'Home' }); });
  s.move(-40, false);
  s.stream();
  expect(s.handle.current!.following).toBe(false);
  expect(s.writes).toEqual([]);
});

for (const key of ['a', 'Enter']) {
  it(`${key} does not witness a replacement or clamp as reader scrolling`, async () => {
    const s = await scene();
    act(() => { fireEvent.keyDown(document.body, { key }); });
    s.move(-40, false);
    s.stream();
    expect(s.handle.current!.following).toBe(true);
  });
}

for (const origin of ['consumed-editor', 'other-pane'] as const) {
  for (const report of [false, true]) {
    for (const pendingSizer of [false, true]) {
      it(`a ${origin} key and ${pendingSizer ? 'pending-sizer' : 'committed'} shrink keep following through ${report ? 'native scroll' : 'witness expiry'}`, async () => {
        const s = await scene(false, true);
        const editor = document.createElement('textarea');
        Object.defineProperties(editor, { scrollHeight: { value: 1000 }, clientHeight: { value: 200 }, scrollTop: { value: 500 } });
        (origin === 'consumed-editor' ? s.scroller.querySelector('[data-index]')! : s.scroller.parentElement!).appendChild(editor);
        act(() => { fireEvent.keyDown(editor, { key: origin === 'consumed-editor' ? 'PageUp' : 'Home' }); });
        if (pendingSizer) s.freezeDOMSize();
        s.resizeRow('last', -40);
        if (pendingSizer) s.move(-40, false); // the native clamp has reached the measured end before the smaller sizer commits
        else void s.scroller.scrollTop; // let the browser clamp to its newly committed maximum
        if (report) act(() => { fireEvent.scroll(s.scroller); });
        else await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
        expect(s.handle.current!.following).toBe(true);
        expect(s.changed.mock.calls).toEqual([]);
        if (pendingSizer) s.commitDOMSize();
        s.reportContentSize();
        s.resizeRow('last', 40);
        s.reportContentSize();
        expect(s.handle.current!.following).toBe(true);
        expect(s.scroller.scrollHeight - s.scroller.clientHeight - s.scroller.scrollTop).toBe(0);
      });
    }
  }
}

it('a quiet keyboard witness expires before a later unwitnessed clamp', async () => {
  const s = await scene();
  act(() => { fireEvent.keyDown(document.body, { key: 'PageUp' }); });
  await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
  s.move(-40, false);
  s.stream();
  expect(s.handle.current!.following).toBe(true);
});

for (const report of [false, true]) {
  it(`an upward position change without input does not release following (native event reported: ${report})`, async () => {
    const s = await scene();
    s.move(-40, report); // a clamp, replacement, focus or other browser movement is not witnessed reader intent
    s.stream();
    expect(s.handle.current!.following).toBe(true);
    expect(s.changed.mock.calls).toEqual([]);
    expect(s.scroller.scrollHeight - s.scroller.clientHeight - s.scroller.scrollTop).toBe(0);
  });
}

it('a primary pointer press on the scroller gives a scrollbar drag ownership before its scroll event', async () => {
  const s = await scene();
  act(() => { fireEvent.pointerDown(s.scroller, { pointerType: 'mouse', button: 0 }); });
  expect(s.handle.current!.following).toBe(false);
  s.move(-20, false);
  s.stream();
  expect(s.writes).toEqual([]);
});

it('a scrollbar drag that reaches bottom and reverses releases following again before its next move', async () => {
  const s = await scene();
  act(() => { fireEvent.pointerDown(s.scroller, { pointerType: 'mouse', button: 0 }); });
  s.move(-20);
  s.move(20);
  expect(s.handle.current!.following).toBe(true);
  act(() => { fireEvent.pointerMove(s.scroller, { pointerType: 'mouse', buttons: 1 }); });
  s.move(-20, false);
  s.writes.length = 0;
  s.stream();
  expect(s.handle.current!.following).toBe(false);
  expect(s.writes).toEqual([]);
});

for (const report of [false, true]) {
  it(`a final upward offset after pointerup retains its scrollbar witness (native event reported: ${report})`, async () => {
    const s = await scene();
    act(() => { fireEvent.pointerDown(s.scroller, { pointerType: 'mouse', button: 0, pointerId: 1 }); });
    s.move(-20);
    s.move(20);
    expect(s.handle.current!.following).toBe(true);
    act(() => { fireEvent.pointerUp(window, { pointerType: 'mouse', button: 0, pointerId: 1 }); });
    s.move(-20, report); // Chromium/WebKit can apply this after pointerup has already been delivered
    if (!report) await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    s.writes.length = 0;
    s.stream();
    expect(s.handle.current!.following).toBe(false);
    expect(s.writes).toEqual([]);
  });
}

it('a pointer press on row content is not a scrollbar drag even if it moves across the scroller', async () => {
  const s = await scene();
  act(() => {
    fireEvent.pointerDown(s.scroller.querySelector('[data-index]')!, { pointerType: 'mouse', button: 0, pointerId: 1 });
    fireEvent.pointerMove(s.scroller, { pointerType: 'mouse', buttons: 1, pointerId: 1 });
  });
  expect(s.handle.current!.following).toBe(true);
});

it('ending a scrollbar drag retires its input ownership', async () => {
  const s = await scene();
  act(() => { fireEvent.pointerDown(s.scroller, { pointerType: 'mouse', button: 0, pointerId: 1 }); });
  s.move(-20);
  act(() => { fireEvent.pointerUp(window, { pointerType: 'mouse', button: 0, pointerId: 1 }); });
  s.move(20);
  expect(s.handle.current!.following).toBe(true);
  await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
  s.move(-10); // after the trailing native movement window, a later clamp is no longer scrollbar input
  s.stream();
  expect(s.handle.current!.following).toBe(true);
});

it('a touch press on empty scroller space does not release following before a drag', async () => {
  const s = await scene();
  act(() => { fireEvent.pointerDown(s.scroller, { pointerType: 'touch', button: 0 }); });
  expect(s.handle.current!.following).toBe(true);
});

it('a small upward scroll releases follow mode before the next streamed row, even inside the old end threshold', async () => {
  const s = await scene();
  s.readerMove(-20);
  expect(s.changed.mock.calls).toEqual([[false]]);
  expect(s.handle.current!.following).toBe(false);
  s.stream();
  expect(s.handle.current!.following).toBe(false);
  expect(s.changed.mock.calls).toEqual([[false]]);
  expect(s.writes).toEqual([]);
});

it('a streamed row cannot overwrite an upward scroll whose browser event has not arrived yet', async () => {
  const s = await scene();
  s.readerMove(-200, false);
  s.stream();
  expect(s.handle.current!.following).toBe(false);
  expect(s.writes).toEqual([]);
});

it('scrolling downward near the end does not resume following until the reader reaches the bottom', async () => {
  const s = await scene();
  s.readerMove(-200);
  s.readerMove(180); // twenty pixels from the bottom is still the reader's place
  expect(s.handle.current!.following).toBe(false);
  s.readerMove(20);
  expect(s.handle.current!.following).toBe(true);
  s.stream();
  expect(s.writes.length).toBeGreaterThan(0);
  expect(s.changed.mock.calls).toEqual([[false], [true]]);
});

// Chrome's reachable maximum sits up to 1.73px below the integer end at 110% zoom, 2px at 80% or 50% (DOM_END_SLACK).
for (const shortfall of [0.25, 0.75, 1, 1.75, 2]) {
  it(`returning to the browser's fractional maximum resumes following with a ${shortfall}px rounded bottom gap`, async () => {
    const s = await scene();
    s.readerMove(-200);
    expect(s.handle.current!.following).toBe(false);
    s.roundDOMEnd(shortfall); // zoom/DPR can leave an integer scrollHeight above the reachable maximum scrollTop
    s.readerMove(1000);
    expect(s.scroller.scrollHeight - s.scroller.clientHeight - s.scroller.scrollTop).toBe(shortfall);
    expect(s.handle.current!.following).toBe(true);
    s.stream();
    expect(s.scroller.scrollHeight - s.scroller.clientHeight - s.scroller.scrollTop).toBe(shortfall);
    expect(s.changed.mock.calls).toEqual([[false], [true]]);
  });
}

it('a small upward wheel after an unread return to the end keeps the reader released', async () => {
  const s = await scene();
  s.readerMove(-200);
  s.move(200, false); // back at the end, its scroll event not yet delivered
  s.readerMove(-2.5); // turned back up within the DOM-end slack; one event reports both moves
  s.stream();
  expect(s.handle.current!.following).toBe(false);
  expect(s.writes).toEqual([]);
});

for (const report of [false, true]) {
  it(`an animated key scroll's first 2px frame releases following before a streamed row (native event reported: ${report})`, async () => {
    const s = await scene();
    act(() => { fireEvent.keyDown(document.body, { key: 'ArrowUp' }); });
    s.move(-2, report); // Chromium's ArrowUp animation reports 2-3px before the rest of its 40px
    s.stream();
    expect(s.handle.current!.following).toBe(false);
    expect(s.writes).toEqual([]);
  });
}

it('a native return to the last observed end resumes following when new DOM growth precedes its scroll event', async () => {
  const s = await scene();
  s.readerMove(-200);
  s.readerMove(200, false); // reached the physical end before this next streamed layout
  s.extendDOMEnd(40); // rendered overflow grows before ResizeObserver and the queued native scroll event
  act(() => { fireEvent.scroll(s.scroller); });
  expect(s.handle.current!.following).toBe(true);
  s.stream();
  expect(s.scroller.scrollHeight - s.scroller.clientHeight - s.scroller.scrollTop).toBe(0);
});

it('a downward gesture observes a newly grown end rather than resuming at the obsolete one', async () => {
  const s = await scene();
  s.readerMove(-200);
  s.extendDOMEnd(40); // an asynchronous block grew before the gesture, not after it
  act(() => { fireEvent.wheel(s.scroller, { deltaY: 200 }); });
  s.readerMove(200);
  expect(s.handle.current!.following).toBe(false);
  s.readerMove(40);
  expect(s.handle.current!.following).toBe(true);
});

it('a clamped compensation from the end is not re-issued over a reader who scrolled away before their scroll event', async () => {
  const s = await scene(false, true);
  s.freezeDOMSize();
  s.resizeRow('first', 40); // above the reader at the end: the virtualizer's compensation clamps at the frozen end
  s.readerMove(-200, false); // the reader leaves; the browser has not delivered the scroll event yet
  const held = s.scroller.scrollTop;
  s.commitDOMSize(); // a commit lands first and grows the sizer the clamped write was waiting for
  s.stream();
  expect(s.handle.current!.following).toBe(false);
  expect(s.scroller.scrollTop).toBe(held);
});

it('a released reader near the end keeps a clamped anchor correction through a later release', async () => {
  const s = await scene(false, true);
  s.readerMove(-199);
  s.readerMove(1); // a forward direction lets the virtualizer anchor a re-measured row above the reader
  const at = s.scroller.scrollTop;
  s.freezeDOMSize();
  s.resizeRow('first', 400); // more than the distance to the old end: the anchoring write clamps there
  act(() => { fireEvent.pointerDown(s.scroller, { pointerType: 'mouse', button: 0, pointerId: 3 }); }); // a press, no drag yet
  s.commitDOMSize();
  s.stream();
  expect(s.scroller.scrollTop).toBe(at + 400);
  expect(s.handle.current!.following).toBe(false);
});

it('a reader reaching the bottom is noticed before a pending measurement moves that bottom again', async () => {
  const s = await scene(true);
  s.readerMove(-200);
  s.readerMove(1); // real virtual-core may compensate a newly measured row above the reader while moving forward
  s.move(199, false); // the reader reached the old end, but the browser has not delivered its scroll event
  s.resizeRow('first');
  s.reportContentSize();
  expect(s.handle.current!.following).toBe(true);
  expect(s.scroller.scrollHeight - s.scroller.clientHeight - s.scroller.scrollTop).toBe(0);
});

it('Jump to latest resumes following even without a browser scroll event to acknowledge the jump', async () => {
  const s = await scene();
  act(() => { fireEvent.wheel(s.scroller, { deltaY: -1 }); });
  expect(s.handle.current!.following).toBe(false);
  act(() => { s.handle.current!.scrollToEnd(); });
  expect(s.handle.current!.following).toBe(true);
  s.stream();
  expect(s.writes.length).toBeGreaterThan(0);
  expect(s.changed.mock.calls).toEqual([[false], [true]]);
});

for (const initialReport of [false, true]) {
  it(`follows committed measured growth without a row update, but not after reader input (initial size reported: ${initialReport})`, async () => {
    const s = await scene(true);
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    if (initialReport) s.reportContentSize();
    s.resizeRow('last');
    s.reportContentSize();
    expect(s.scroller.scrollHeight - s.scroller.clientHeight - s.scroller.scrollTop).toBe(0);
    s.readerMove(-200);
    const held = s.scroller.scrollTop;
    s.writes.length = 0;
    s.resizeRow('last');
    s.reportContentSize();
    expect(s.scroller.scrollTop).toBe(held);
    expect(s.writes).toEqual([]);
  });
}

// The streamed answer grows inside the last row: its content overflows the sizer at once, but the sizer's height commits
// only after the virtualizer re-renders, a frame or two later. The end is followed in the observer pass that measured
// the growth, before that frame paints, never left behind until the sizer commits (e2e: transcript.spec.ts, painted
// frames while following).
for (const grow of [24, 182]) {
  it(`a following list pins a measured ${grow}px growth of the last row before its sizer commits`, async () => {
    const s = await scene(false, true);
    s.extendDOMEnd(grow); // the grown row overflows the sizer React has not re-rendered yet
    s.resizeRow('last', grow);
    await act(async () => {}); // the observer's delivery is done
    s.extendDOMEnd(0); // the sizer has committed: the row no longer overflows it
    expect(s.writes.length).toBeGreaterThan(0);
    expect(s.scroller.scrollHeight - s.scroller.clientHeight - s.scroller.scrollTop).toBe(0);
    expect(s.handle.current!.following).toBe(true);
    expect(s.changed.mock.calls).toEqual([]);
  });
}

// Board ticket 789: the running turn's line is the list's last row, so the streamed answer grows in the row above it.
// That growth overflows the sizer only by what passes the line, which keeps its place until the list re-renders: the
// DOM's end stays short of the measured end, by the line's height or more. The list commits the measured sizes in the
// observer pass that measured the growth and follows them, before the frame paints, and the line moves below the grown
// answer in that same frame (e2e: transcript.spec.ts, painted frames while following). The sizer, an ancestor of the
// observed row, keeps its height in that commit (a resize there would leave its own notification undelivered, an error
// on the window) and grows in a later render; the moved line overflows it to the measured end meanwhile.
for (const grow of [24, 182]) {
  it(`a following list pins a measured ${grow}px growth of the row above the last before its sizer commits`, async () => {
    const s = await scene(false, true);
    s.rowsReachDOMEnd();
    const end = s.scroller.scrollHeight;
    const sizer = s.scroller.firstElementChild as HTMLElement;
    const mounted = [...s.scroller.querySelectorAll<HTMLElement>('[data-index]')].sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index));
    const [answer, line] = mounted.slice(-2);
    await s.growUnacted(answer!, grow);
    expect(Number.parseFloat(line!.style.top), 'the line stands below the grown answer').toBe(end - 56 + grow);
    expect(sizer.style.height, 'the sizer is not resized inside the row\'s delivery').toBe(`${end}px`);
    expect(s.scroller.scrollTop, 'the reader is at the measured end').toBe(end + grow - 200);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(sizer.style.height, 'the sizer grows in a later render').toBe(`${end + grow}px`);
    expect(s.scroller.scrollTop, 'the reader stays at the end').toBe(end + grow - 200);
    expect(s.handle.current!.following).toBe(true);
    expect(s.changed.mock.calls).toEqual([]);
  });
}

it('a measured growth after reader input leaves the reader where they are', async () => {
  const s = await scene(false, true);
  s.readerMove(-200);
  const held = s.scroller.scrollTop;
  s.writes.length = 0;
  s.extendDOMEnd(182);
  s.resizeRow('last', 182);
  await act(async () => {});
  s.extendDOMEnd(0);
  expect(s.scroller.scrollTop).toBe(held);
  expect(s.writes).toEqual([]);
  expect(s.handle.current!.following).toBe(false);
});

// Movement the reader made before its native scroll event (a witnessed key, a scrollbar drag reversed after it
// resumed following) is read before a measured growth is followed: the growth does not overwrite it.
for (const key of ['PageUp', 'Home']) {
  it(`${key} movement before its scroll event is kept through a measured growth of the last row`, async () => {
    const s = await scene(false, true);
    act(() => { fireEvent.keyDown(s.scroller, { key }); });
    s.move(-40, false);
    const held = s.scroller.scrollTop;
    s.extendDOMEnd(182);
    s.resizeRow('last', 182);
    await act(async () => {});
    s.extendDOMEnd(0);
    s.reportContentSize();
    expect(s.handle.current!.following).toBe(false);
    expect(s.scroller.scrollTop).toBe(held);
    expect(s.writes).toEqual([]);
  });
}

it('a reversed scrollbar drag before its scroll event is kept through a measured growth of the last row', async () => {
  const s = await scene(false, true);
  act(() => { fireEvent.pointerDown(s.scroller, { pointerType: 'mouse', button: 0, pointerId: 1 }); });
  s.move(-20);
  s.move(20);
  expect(s.handle.current!.following).toBe(true);
  s.move(-40, false);
  const held = s.scroller.scrollTop;
  s.writes.length = 0;
  s.extendDOMEnd(182);
  s.resizeRow('last', 182);
  await act(async () => {});
  s.extendDOMEnd(0);
  s.reportContentSize();
  expect(s.handle.current!.following).toBe(false);
  expect(s.scroller.scrollTop).toBe(held);
  expect(s.writes).toEqual([]);
});

// One observer delivery that grows a row above the reader and the overflowing last row is followed once, against the
// whole delivery's total: the iOS compensation for the row above is not retired early by a partial one. Board ticket
// 789: the follow commits that total before the frame paints, so the end it pins holds the compensation, which is not
// replayed over the reader's drag after it.
it('iOS keeps above-reader compensation when the same delivery grows the last row past the old sizer', async () => {
  const s = await scene(true);
  s.reportContentSize();
  const end = s.scroller.scrollHeight;
  act(() => { fireEvent.touchStart(s.scroller, { touches: [{ identifier: 1, clientY: 100 }] }); });
  let held = 0;
  // One delivery, its microtasks, and the drag, all before the virtualiser's own re-render (the outer act holds it).
  s.rowsReachDOMEnd(); // the rows' bottoms, as placed and sized, are the DOM's end past the sizer
  await act(async () => {
    s.resizeRow('first', 40);
    s.resizeRow('last', 182);
    await Promise.resolve();
    expect(s.scroller.scrollTop, 'the whole delivery is followed').toBe(end + 40 + 182 - 200);
    fireEvent.touchMove(s.scroller, { touches: [{ identifier: 1, clientY: 120 }] });
    s.move(-20);
    held = s.scroller.scrollTop;
  });
  s.reportContentSize();
  act(() => { fireEvent.touchEnd(s.scroller, { touches: [] }); });
  await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
  expect(s.scroller.scrollTop).toBe(held);
});

it('a browser clamp during remeasurement is not reader intent, even before the smaller sizer commits', async () => {
  const s = await scene(true);
  await new Promise((resolve) => setTimeout(resolve, 180)); // the real virtualizer retires its initial scrolling state
  s.move(-40, false); // the browser has clamped the end as a measured row shrinks; its scroll event is still pending
  s.resizeRow('first', -40); // actual virtualizer measurement is smaller while the old DOM scrollHeight still stands
  expect(s.handle.current!.following).toBe(true);
  expect(s.changed.mock.calls).toEqual([]);
  s.stream();
  expect(s.handle.current!.following).toBe(true);
  expect(s.writes.length).toBeGreaterThan(0);
});

it('a desktop shrink and regrowth before its native scroll event do not detach a following reader', async () => {
  const s = await scene(false, true);
  s.resizeRow('last', -40); // the browser clamps to this smaller end before delivering a scroll event
  expect(s.scroller.scrollHeight - s.scroller.clientHeight - s.scroller.scrollTop).toBe(0);
  s.resizeRow('last', 40); // another measurement restores the extent before that native event or content-size report
  s.reportContentSize();
  expect(s.handle.current!.following).toBe(true);
  expect(s.changed.mock.calls).toEqual([]);
  expect(s.scroller.scrollHeight - s.scroller.clientHeight - s.scroller.scrollTop).toBe(0);
});

it('does not retire iOS anchor compensation before its measured extent can commit', async () => {
  const s = await scene(true);
  s.reportContentSize();
  act(() => { fireEvent.touchStart(s.scroller, { touches: [{ identifier: 1, clientY: 100 }] }); });
  s.freezeDOMSize(); // measurement is ahead of the browser's committed scroll extent
  s.resizeRow('first');
  act(() => { s.handle.current!.scrollToEnd(); });
  act(() => { fireEvent.touchMove(s.scroller, { touches: [{ identifier: 1, clientY: 120 }] }); });
  s.move(-20);
  const held = s.scroller.scrollTop;
  s.commitDOMSize();
  s.reportContentSize();
  act(() => { fireEvent.touchEnd(s.scroller, { touches: [] }); });
  await waitFor(() => expect(s.scroller.scrollTop).toBe(held + 40));
});

it('does not apply an iOS anchor delta twice when following already absorbed it before the reader drags away', async () => {
  const s = await scene(true);
  s.reportContentSize();
  act(() => { fireEvent.touchStart(s.scroller, { touches: [{ identifier: 1, clientY: 100 }] }); });
  s.resizeRow('first'); // above-reader growth is deferred by virtual-core
  s.reportContentSize(); // following now includes that growth in the committed DOM end
  expect(s.scroller.scrollHeight - s.scroller.clientHeight - s.scroller.scrollTop).toBe(0);
  act(() => { fireEvent.touchMove(s.scroller, { touches: [{ identifier: 1, clientY: 120 }] }); });
  s.move(-20);
  const held = s.scroller.scrollTop;
  act(() => { fireEvent.touchEnd(s.scroller, { touches: [] }); });
  await act(() => new Promise((resolve) => setTimeout(resolve, 220)));
  expect(s.scroller.scrollTop).toBe(held);
});

it('does not replay below-reader end-follow growth when an iOS finger turns into an upward drag', async () => {
  const s = await scene(true);
  act(() => { fireEvent.touchStart(s.scroller, { touches: [{ identifier: 1, clientY: 100 }] }); });
  s.resizeRow('last'); // this row is below the viewport's top: its growth is following, not anchor compensation
  act(() => { fireEvent.touchMove(s.scroller, { touches: [{ identifier: 1, clientY: 120 }] }); });
  s.move(-20);
  const held = s.scroller.scrollTop;
  s.writes.length = 0;
  act(() => { fireEvent.touchEnd(s.scroller, { touches: [] }); });
  await act(() => new Promise((resolve) => setTimeout(resolve, 220)));
  expect(s.scroller.scrollTop).toBe(held);
  expect(s.writes).toEqual([]);
});

for (const jumpFirst of [false, true]) {
  it(`preserves iOS above-viewport resize compensation through a drag (${jumpFirst ? 'after Jump to latest' : 'already reading history'})`, async () => {
    const s = await scene(true);
    if (!jumpFirst) {
      s.readerMove(-200);
      s.readerMove(1); // a forward direction allows the real virtualizer to anchor a re-measured row above the viewport
    }
    act(() => {
      if (jumpFirst) s.handle.current!.scrollToEnd();
      fireEvent.touchStart(s.scroller, { touches: [{ identifier: 1, clientY: 100 }] });
    });
    s.writes.length = 0;
    s.resizeRow('first'); // real ResizeObserver -> measureElement -> virtualizer.resizeItem, deferred while touching iOS
    expect(s.writes).toEqual([]);
    act(() => { fireEvent.touchMove(s.scroller, { touches: [{ identifier: 1, clientY: 120 }] }); });
    s.move(-20);
    const held = s.scroller.scrollTop;
    expect(s.writes).toEqual([]);
    act(() => { fireEvent.touchEnd(s.scroller, { touches: [] }); });
    await waitFor(() => expect(s.scroller.scrollTop).toBe(held + 40));
    expect(s.handle.current!.following).toBe(false);
  });
}

for (const [input, up] of [
  ['wheel', (el: HTMLElement) => fireEvent.wheel(el, { deltaY: -32 })],
  ['touch', (el: HTMLElement) => {
    fireEvent.touchStart(el, { touches: [{ identifier: 1, clientY: 100 }] });
    fireEvent.touchMove(el, { touches: [{ identifier: 1, clientY: 120 }] });
  }],
  ['keyboard', (el: HTMLElement) => fireEvent.keyDown(el, { key: 'ArrowUp' })],
] as const) {
  for (const [height, position, containment, consumed] of [[600, 100, 'auto', true], [600, 0, 'contain', true], [600, 0, 'auto', false], [224, 0, 'contain', true], [224, 0, 'none', true], [224, 0, 'auto', false]] as const) {
    it(`${input} belongs to ${height > 224 ? 'overflowing' : 'fitting'} nested group cells at ${position}px with ${containment} overscroll`, async () => {
      const s = await scene();
      const group = document.createElement('div');
      group.className = 'transcript-group-cells';
      group.style.overflowY = 'auto';
      group.style.overscrollBehaviorY = containment;
      Object.defineProperties(group, { scrollHeight: { value: height }, clientHeight: { value: 224 }, scrollTop: { value: position, writable: true } });
      s.scroller.querySelector('[data-index]')!.appendChild(group);
      act(() => { up(group); });
      if (input === 'keyboard' && !consumed) s.move(-32); // the browser chained this key's movement to the outer list
      expect(s.handle.current!.following).toBe(consumed);
      s.stream();
      expect(s.handle.current!.following).toBe(consumed);
      if (consumed) expect(s.writes.length).toBeGreaterThan(0);
      else expect(s.writes).toEqual([]);
    });
  }
}

it('Jump reaches the browser end when rendered content extends past the logical sizer', async () => {
  const s = await scene();
  s.extendDOMEnd(24);
  act(() => { s.handle.current!.scrollToEnd(); });
  expect(s.scroller.scrollHeight - s.scroller.clientHeight - s.scroller.scrollTop).toBe(0);
});

it('scroll-up keys in an editable row belong to its editor, not transcript follow mode', async () => {
  const s = await scene();
  const editor = document.createElement('textarea');
  s.scroller.appendChild(editor);
  act(() => { fireEvent.keyDown(editor, { key: 'ArrowUp' }); });
  expect(s.handle.current!.following).toBe(true);
  expect(s.changed.mock.calls).toEqual([]);
});

// UX wave U3b (M4; the execution document's M4, "What it proves"): the compaction's row is appended to the drawn list
// and taken away from it, and a reader who follows the end stays at the end both times.
it('a following reader stays at the end when the compaction’s row appears and when it goes', async () => {
  // its first guess is the turn line's 40 px and it measures 56 here: the end is followed once the content's new size
  // is observed, as a browser reports it
  const s = await scene(false, true);
  const atEnd = () => s.scroller.scrollHeight - s.scroller.clientHeight - s.scroller.scrollTop;
  s.redraw(compactingRow(s.rows, Date.parse('2026-11-15T10:00:00.000Z')));
  s.reportContentSize();
  expect(s.scroller.querySelector('[data-row-id="activity:compacting"]')).not.toBeNull();
  expect(s.writes.length).toBeGreaterThan(0);
  expect(atEnd()).toBe(0);
  s.redraw(s.rows);
  s.reportContentSize();
  expect(s.scroller.querySelector('[data-row-id="activity:compacting"]')).toBeNull();
  expect(atEnd()).toBe(0);
  expect(s.handle.current!.following).toBe(true);
  expect(s.changed.mock.calls).toEqual([]);
});

// Board ticket 789: a click on a turn's line opens the work above it, and the list keeps the line where the reader saw
// it. Work tall enough to push the line out of the list's window for a frame: the list places it by its own offset
// for the row, the line's distance from the scroller's top kept. The scene anchors a row in view, then opens 40 rows
// above it; `run` plays the frames as a browser runs them: the list's scroll, then the scroll event it raises.
async function anchored() {
  const s = await scene();
  s.readerMove(-600);
  expect(s.handle.current!.following).toBe(false);
  const top = s.scroller.scrollTop;
  const visible = [...s.scroller.querySelectorAll<HTMLElement>('[data-index]')].filter((row) => Number.parseFloat(row.style.top) > top && Number.parseFloat(row.style.top) < top + 200);
  const anchor = visible[1] ?? visible[0]!;
  const id = anchor.getAttribute('data-row-id')!;
  const index = Number(anchor.getAttribute('data-index'));
  const place = () => {
    const element = s.scroller.querySelector<HTMLElement>(`[data-row-id="${id}"]`);
    return element === null ? null : Number.parseFloat(element.style.top) - s.scroller.scrollTop;
  };
  const before = place();
  const frames: (() => void)[] = [];
  vi.stubGlobal('requestAnimationFrame', (step: () => void) => frames.push(step));
  act(() => s.handle.current!.keepInPlace(id, 500));
  const opened: Row[] = Array.from({ length: 40 }, (_, i) => ({ id: `opened-row-${i}` as RowId, turnId: null, at: '', kind: 'time', label: `Opened ${i}` }));
  s.redraw([...s.rows.slice(0, index), ...opened, ...s.rows.slice(index)]);
  expect(place()).toBeNull(); // out of the window: the opened work stands between the reader and it
  const run = () => { for (let i = 0; i < 3 && frames.length > 0; i += 1) act(() => { frames.shift()!(); fireEvent.scroll(s.scroller); }); };
  return { s, place, before, run };
}

// UX wave U3b, landing 2 (Mac shake-out 1): the virtualiser's own reconcile ends after one steady frame, and it does not
// compensate a row that spans the top edge measured again (its growth is below the reader's anchor point); a jump to a
// row's start with a gap holds that row at its gap while the rows above it settle, until the reader moves or the next
// command
async function held() {
  const s = await scene(false, true);
  act(() => { fireEvent.wheel(s.scroller, { deltaY: -1 }); }); // the reader has left the end
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const top = this instanceof HTMLElement && this.hasAttribute('data-index') ? Number.parseFloat(this.style.top) - s.scroller.scrollTop : 0;
    return new DOMRect(0, top, 390, 56);
  });
  const frames: (() => void)[] = [];
  vi.stubGlobal('requestAnimationFrame', (step: () => void) => frames.push(step));
  const run = () => { for (let i = 0; i < 20 && frames.length > 0; i += 1) act(() => { frames.shift()!(); fireEvent.scroll(s.scroller); }); };
  const place = (n = 30) => {
    const element = s.scroller.querySelector<HTMLElement>(`[data-row-id="scroll-row-${n}"]`);
    return element === null ? null : Number.parseFloat(element.style.top) - s.scroller.scrollTop;
  };
  const row = (n: number) => s.scroller.querySelector<HTMLElement>(`[data-row-id="scroll-row-${n}"]`)!;
  // a jump to row 30 at 20 px, settled, and the row above (across the top edge) measured off its guess once, which the
  // virtualiser compensates: from here, that row measuring again is left to the hold
  const jump = () => {
    act(() => s.handle.current!.scrollToIndex(30, 'start', 20));
    act(() => { fireEvent.scroll(s.scroller); });
    run();
    expect(place()).toBe(20);
    s.resizeRow(row(29), 10);
    run();
    expect(place()).toBe(20);
  };
  const remeasure = () => {
    s.resizeRow(row(29), 100);
    run();
  };
  return { s, run, place, row, jump, remeasure };
}

it('a jump to a row’s start with its gap holds the row there while the row above it, across the top edge, measures again', async () => {
  const h = await held();
  h.jump();
  h.remeasure();
  expect(h.place()).toBe(20);
});

// The hold never fights another owner of the scroll (the hold's medium review): it ends at any key, at a focus moved to
// anything in the list but the row it holds, and with the find bar's inset; it is not armed while the list follows its
// end or the reader drags its scroll bar. Each case: the row above measuring again moves the row, as without a hold.
for (const [name, act_] of [
  ['a key (Tab to a row’s action)', () => act(() => { fireEvent.keyDown(document.body, { key: 'Tab' }); })],
  ['a focus moved to a control in the list', (h: Awaited<ReturnType<typeof held>>) => {
    const control = h.row(31).appendChild(document.createElement('button'));
    act(() => { control.focus(); });
  }],
  ['the find bar’s inset', (h: Awaited<ReturnType<typeof held>>) => act(() => h.s.handle.current!.setTopInset(52))],
] as const) {
  it(`the hold ends at ${name}`, async () => {
    const h = await held();
    h.jump();
    const before = h.place()!;
    act_(h);
    const at = h.place()!;
    h.remeasure();
    expect(h.place(), `the row stood at ${before}, then ${at}`).toBe(at + 100);
  });
}

it('the hold is not armed while the reader drags the scroll bar', async () => {
  const h = await held();
  act(() => { fireEvent.pointerDown(h.s.scroller, { button: 0, pointerId: 7, pointerType: 'mouse' }); });
  h.jump();
  h.remeasure();
  expect(h.place()).toBe(120);
});

it('the hold is not armed by a jump the list’s end clamps, which keeps the list following: the end stays followed', async () => {
  const s = await scene(false, true);
  const frames: (() => void)[] = [];
  vi.stubGlobal('requestAnimationFrame', (step: () => void) => frames.push(step));
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const top = this instanceof HTMLElement && this.hasAttribute('data-index') ? Number.parseFloat(this.style.top) - s.scroller.scrollTop : 0;
    return new DOMRect(0, top, 390, 56);
  });
  act(() => s.handle.current!.scrollToIndex(58, 'start', 20)); // the last rows: the end clamps it
  act(() => { fireEvent.scroll(s.scroller); });
  expect(s.handle.current!.following).toBe(true);
  s.resizeRow('last', 200); // the answer at the end grows: followed
  await act(async () => {}); // the observer's delivery is done
  s.reportContentSize();
  for (let i = 0; i < 20 && frames.length > 0; i += 1) act(() => { frames.shift()!(); fireEvent.scroll(s.scroller); });
  expect(s.scroller.scrollHeight - s.scroller.clientHeight - s.scroller.scrollTop).toBe(0);
  expect(s.handle.current!.following).toBe(true);
});

it('keeps an anchored row at its place on screen when rows inserted above push it out of the mounted window', async () => {
  const a = await anchored();
  a.run();
  expect(a.place()).toBe(a.before);
});

// the review's finding: an explicit jump during the fold's motion ends the anchor; the reader goes where they asked
it('Jump to latest during the anchor leaves the reader at the end, following', async () => {
  const a = await anchored();
  act(() => a.s.handle.current!.scrollToEnd());
  a.run();
  expect(a.s.scroller.scrollHeight - a.s.scroller.clientHeight - a.s.scroller.scrollTop).toBe(0);
  expect(a.s.handle.current!.following).toBe(true);
});

it('a jump to a distant row during the anchor leaves the reader at that row', async () => {
  const a = await anchored();
  act(() => a.s.handle.current!.scrollToIndex(0, 'start'));
  a.run();
  expect(a.s.scroller.scrollTop).toBe(0);
});

// the review's finding: only the transcript's own scroll input takes the place back from the anchor
for (const [input, give] of [
  ['typing in the composer', () => {
    const composer = document.createElement('textarea');
    document.body.appendChild(composer);
    for (const key of ['a', ' ', 'ArrowUp', 'PageUp']) fireEvent.keyDown(composer, { key });
    composer.remove();
  }],
  ['a wheel a nested tool output consumes', (scroller: HTMLElement) => {
    const output = document.createElement('div');
    output.style.overflowY = 'auto';
    Object.defineProperties(output, { scrollHeight: { value: 600 }, clientHeight: { value: 224 }, scrollTop: { value: 100 } });
    scroller.appendChild(output);
    fireEvent.wheel(output, { deltaY: -32 });
    fireEvent.wheel(output, { deltaY: 32 });
  }],
] as const) {
  it(`the anchor holds through ${input}`, async () => {
    const a = await anchored();
    act(() => { give(a.s.scroller); });
    a.run();
    expect(a.place()).toBe(a.before);
  });
}

for (const [input, give] of [
  ['a wheel on the transcript', (scroller: HTMLElement) => fireEvent.wheel(scroller, { deltaY: 32 })],
  ['a touch drag on the transcript', (scroller: HTMLElement) => {
    fireEvent.touchStart(scroller, { touches: [{ identifier: 1, clientY: 100 }] });
    fireEvent.touchMove(scroller, { touches: [{ identifier: 1, clientY: 80 }] });
  }],
  ['a press on its scrollbar', (scroller: HTMLElement) => fireEvent.pointerDown(scroller, { pointerType: 'mouse', button: 0, pointerId: 3 })],
  ['a page key', () => fireEvent.keyDown(document.body, { key: 'PageDown' })],
] as const) {
  it(`${input} takes the place back from the anchor`, async () => {
    const a = await anchored();
    act(() => { give(a.s.scroller); });
    a.run();
    expect(a.place()).toBeNull();
  });
}

// UX wave U3b, landing 2 (M7's review): what moved the list, for the place a prompt jump keeps (Transcript's chords): the
// reader's own input on it and the handle's commands, never the virtualiser re-aiming at its rows or the list following
describe('what the list tells moved it', () => {
  it('a wheel, a touch, a press on its scroll bar, each on the list itself', async () => {
    const s = await scene();
    act(() => { fireEvent.wheel(s.scroller, { deltaY: -100 }); });
    expect(s.moved).toHaveBeenCalledTimes(1);
    act(() => {
      fireEvent.touchStart(s.scroller, { touches: [{ clientY: 100 }] });
      fireEvent.touchMove(s.scroller, { touches: [{ clientY: 140 }] });
    });
    expect(s.moved).toHaveBeenCalledTimes(2);
    act(() => { fireEvent.pointerDown(s.scroller, { pointerType: 'mouse', button: 0 }); });
    expect(s.moved).toHaveBeenCalledTimes(3);
  });

  it('not a wheel a nested scroller takes, nor a press on a row', async () => {
    const s = await scene();
    const group = document.createElement('div');
    group.style.overflowY = 'auto';
    Object.defineProperties(group, { scrollHeight: { value: 600 }, clientHeight: { value: 224 }, scrollTop: { value: 100 } });
    s.scroller.querySelector('[data-index]')!.appendChild(group);
    act(() => { fireEvent.wheel(group, { deltaY: -100 }); });
    act(() => { fireEvent.pointerDown(s.scroller.querySelector('[data-index]')!, { pointerType: 'mouse', button: 0 }); });
    expect(s.moved).not.toHaveBeenCalled();
  });

  it('a key once the list saw it scroll, and not a key that scrolled nothing here', async () => {
    const s = await scene();
    act(() => { fireEvent.keyDown(document.body, { key: 'PageUp' }); });
    expect(s.moved).not.toHaveBeenCalled(); // the key alone says nothing: it may scroll another list, or none
    s.move(-200);
    expect(s.moved).toHaveBeenCalledTimes(1);
  });

  it('the handle’s commands', async () => {
    const s = await scene();
    act(() => s.handle.current!.scrollToIndex(3, 'start', 20));
    expect(s.moved).toHaveBeenCalledTimes(1);
    act(() => s.handle.current!.scrollToEnd());
    expect(s.moved).toHaveBeenCalledTimes(2);
  });

  it('the handle’s commands that move it tell its scroller, so a place held through an older page gives way (the panel’s scalpel-3#2)', async () => {
    const s = await scene();
    vi.spyOn(s.scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 200));
    const told = vi.fn();
    s.scroller.addEventListener(LIST_COMMANDED, told);
    act(() => s.handle.current!.scrollToIndex(3, 'center'));
    act(() => s.handle.current!.reveal({ top: 50, bottom: 70 })); // inside the band: no move
    expect(told).toHaveBeenCalledTimes(1);
    act(() => s.handle.current!.reveal({ top: -400, bottom: -380 }));
    act(() => s.handle.current!.scrollToEnd());
    expect(told).toHaveBeenCalledTimes(3);
  });

  it('not the virtualiser re-aiming as rows measure, a following list keeping the end, or a key’s window over them', async () => {
    const s = await scene(false, true);
    s.stream(); // followed
    s.resizeRow('last', 40); // followed
    act(() => s.handle.current!.scrollToIndex(10, 'start', 20));
    s.moved.mockClear();
    act(() => { fireEvent.keyDown(document.body, { key: 'ArrowDown', altKey: true, metaKey: true }); }); // a chord's own keydown, which the menu takes
    s.resizeRow('first', 40); // a row above the reader measures taller: the virtualiser keeps them on their row
    act(() => { fireEvent.scroll(s.scroller); });
    expect(s.moved).not.toHaveBeenCalled();
  });
});

// UX wave U3b, landing 2 (M10; Interfaces §G): the list's own step of a find reveal, in the band under the top inset
describe('the handle’s reveal', () => {
  const band = (scroller: HTMLElement) => vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 200));

  it('leaves a rectangle wholly inside the band where it is', async () => {
    const s = await scene();
    band(s.scroller);
    act(() => s.handle.current!.reveal({ top: 50, bottom: 70 }));
    expect(s.writes).toEqual([]);
    expect(s.moved).not.toHaveBeenCalled();
  });

  it('brings one outside it a third down the band, as a command of its own that releases the follow', async () => {
    const s = await scene();
    band(s.scroller);
    const from = s.scroller.scrollTop;
    act(() => s.handle.current!.reveal({ top: -400, bottom: -380 }));
    expect(s.writes.at(-1)).toBeCloseTo(from - 390 - 200 / 3, 0);
    expect(s.moved).toHaveBeenCalledTimes(1);
    expect(s.changed).toHaveBeenLastCalledWith(false);
  });

  it('counts what the top inset covers as outside the band', async () => {
    const s = await scene();
    band(s.scroller);
    act(() => s.handle.current!.setTopInset(52));
    const from = s.scroller.scrollTop;
    act(() => s.handle.current!.reveal({ top: 30, bottom: 40 }));
    expect(s.writes.at(-1)).toBeCloseTo(from + 35 - (52 + 148 / 3), 0);
  });
});

// UX wave U3b, landing 2 (M10's fix wave): while the find bar is open the list keeps clearance of its height at its start,
// so a match in the first rows can be brought out from under the bar; and the list keeps a match clear of what the reveal
// says still covers it (a code block's sticky copy control)
describe('the handle’s top inset and a covered match', () => {
  const band = (scroller: HTMLElement, bottom = 200) => vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, bottom));
  const rowTop = (scroller: HTMLElement, index: number) => Number.parseFloat(scroller.querySelector<HTMLElement>(`[data-index="${index}"]`)!.style.top) - scroller.scrollTop;
  // the list's start, its first row drawn
  const toStart = async (s: Awaited<ReturnType<typeof scene>>) => {
    act(() => s.handle.current!.scrollToIndex(0, 'start'));
    act(() => { fireEvent.scroll(s.scroller); });
    await waitFor(() => expect(s.scroller.querySelector('[data-index="0"]')).not.toBeNull());
  };

  it('a match in the first row, under the bar at the list’s start, is brought out from under it', async () => {
    const s = await scene();
    band(s.scroller);
    await toStart(s);
    expect(s.scroller.scrollTop).toBe(0);
    act(() => s.handle.current!.setTopInset(52));
    const before = rowTop(s.scroller, 0);
    expect(before, 'opening the bar moves nothing the reader sees').toBe(0);
    act(() => s.handle.current!.reveal({ top: before, bottom: before + 20 }));
    expect(rowTop(s.scroller, 0)).toBeGreaterThanOrEqual(52);
  });

  it('opening and closing the bar at the end keeps the list following, and a closed bar leaves no clearance', async () => {
    const s = await scene();
    act(() => s.handle.current!.setTopInset(52));
    act(() => s.handle.current!.setTopInset(0));
    expect(s.changed).not.toHaveBeenCalledWith(false);
    await toStart(s);
    expect(rowTop(s.scroller, 0)).toBe(0);
  });

  it('moves a match clear of what still covers it, though the match lies inside the band', async () => {
    const s = await scene();
    band(s.scroller, 600);
    act(() => s.handle.current!.setTopInset(52));
    const from = s.scroller.scrollTop;
    act(() => s.handle.current!.reveal({ top: 208, bottom: 224 }, { top: 200, bottom: 232 }));
    const by = from - s.scroller.scrollTop; // how far the content moved down
    expect(by).not.toBe(0);
    expect(208 + by, 'below the control').toBeGreaterThanOrEqual(232);
    expect(224 + by, 'and inside the band').toBeLessThanOrEqual(600);
  });

  it('leaves a match inside the band that nothing covers where it is', async () => {
    const s = await scene();
    band(s.scroller, 600);
    act(() => s.handle.current!.setTopInset(52));
    s.writes.length = 0;
    act(() => s.handle.current!.reveal({ top: 300, bottom: 320 }, { top: 200, bottom: 232 }));
    expect(s.writes).toEqual([]);
  });
});

// UX wave U3b, landing 2 (M10's re-review): the bar's room is taken back from the offset the reader had before the list
// shrank, not from the one the browser clamped it to
describe('closing the bar near the end', () => {
  const end = (scroller: HTMLElement) => scroller.scrollHeight - 200;

  it('leaves a follower at the true end', async () => {
    const s = await scene();
    act(() => s.handle.current!.setTopInset(52));
    expect(s.scroller.scrollTop).toBe(end(s.scroller));
    act(() => s.handle.current!.setTopInset(0));
    expect(s.scroller.scrollTop).toBe(end(s.scroller));
    expect(s.changed).not.toHaveBeenCalledWith(false);
  });

  it('keeps a paused reader within one inset of the end where they were, through open and close', async () => {
    const s = await scene();
    s.readerMove(-10);
    const at = s.scroller.scrollTop;
    expect(at).toBe(end(s.scroller) - 10);
    act(() => s.handle.current!.setTopInset(52));
    expect(s.scroller.scrollTop).toBe(at + 52);
    act(() => s.handle.current!.setTopInset(0));
    expect(s.scroller.scrollTop).toBe(at);
  });
});

// Ticket 1046: a list opens at its end or at a carried place, so the rows drawn on the way there are the ones it stays
// at: none of the list's first rows is mounted only to be taken away once the browser reports the scroll.
describe('the rows a list mounts as it opens', () => {
  const ROW = 120; // taller than a `time` row's guess
  const PANE = 600;
  // Layout alone is supplied, and no scroll event: what is mounted before the browser reports one is what is asked
  function layout({ pane = PANE, row = () => ROW }: { pane?: number; row?: (index: number) => number } = {}) {
    let top = 0;
    const size = (el: HTMLElement) => Number.parseFloat((el.firstElementChild as HTMLElement | null)?.style.height ?? '0') || 0;
    const scroller = (el: HTMLElement) => el.hasAttribute('data-transcript-scroller');
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return scroller(this) ? pane : this.hasAttribute('data-index') ? row(Number(this.getAttribute('data-index'))) : 0; });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(pane);
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) { return size(this); });
    vi.spyOn(HTMLElement.prototype, 'scrollTop', 'get').mockImplementation(function (this: HTMLElement) { return scroller(this) ? (top = Math.max(0, Math.min(top, size(this) - pane))) : 0; });
    vi.spyOn(HTMLElement.prototype, 'scrollTo').mockImplementation(function (this: HTMLElement, options?: ScrollToOptions | number) {
      if (scroller(this) && typeof options === 'object' && options.top !== undefined) top = Math.max(0, Math.min(options.top, size(this) - pane));
    });
  }
  const rows: Row[] = Array.from({ length: 200 }, (_, i) => ({ id: `row-${i}` as RowId, turnId: null, at: '', kind: 'time', label: `Line ${i}` }));
  const at = (id: string) => Number(id.slice('row-'.length));
  function open(first: Row[], props: Partial<TranscriptListProps> = {}) {
    const drawn: number[] = [];
    const list = (next: Row[]) => <TranscriptList rows={next} renderRow={(row) => { drawn.push(at(row.id)); return <div>{row.id}</div>; }} {...props} />;
    const view = render(list(first));
    return { drawn, draw: (next: Row[]) => view.rerender(list(next)), unmount: view.unmount };
  }
  const mounted = () => [...document.querySelectorAll('[data-row-id]')].map((row) => at(row.getAttribute('data-row-id')!));

  it('at the end: the last rows alone', () => {
    layout();
    const { drawn } = open(rows);
    expect(mounted()).toContain(199);
    expect(Math.min(...drawn)).toBeGreaterThan(170);
  });

  it('empty first, then with its history: the last rows alone', () => {
    layout();
    const { drawn, draw } = open([]);
    draw(rows);
    expect(mounted()).toContain(199);
    expect(Math.min(...drawn)).toBeGreaterThan(170);
  });

  // The pixels of the pane, from its bottom up, that the mounted rows leave bare as the browser would first paint them:
  // before any scroll event, at the end the list is pinned to
  const bare = (pane: number) => {
    const el = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const boxes = [...el.querySelectorAll<HTMLElement>('[data-index]')].map((row) => ({ from: Number.parseFloat(row.style.top) - el.scrollTop, height: row.offsetHeight }));
    const covered = boxes.reduce((sum, { from, height }) => sum + Math.max(0, Math.min(pane, from + height) - Math.max(0, from)), 0);
    return { bare: Math.round(pane - covered), fromEnd: el.scrollHeight - pane - el.scrollTop, last: boxes.length === 0 ? null : mounted().at(-1) };
  };
  const whole = { bare: 0, fromEnd: 0, last: 199 };

  it.each([
    [1200, 500], [900, 900], [1200, 900], [1600, 2000],
  ])('at the end, in a %i px pane whose last rows measure %i px and were guessed at 140: the pane is full before any scroll event', (pane, height) => {
    layout({ pane, row: () => height });
    const estimate = () => 140;
    const { unmount } = open(rows, { estimate });
    expect(bare(pane)).toEqual(whole);
    unmount();
    const { draw } = open([], { estimate });
    draw(rows);
    expect(bare(pane)).toEqual(whole);
  });

  it('at the end, with last rows shorter than their guess: the pane is full too', () => {
    layout({ pane: 1200, row: () => 24 });
    open(rows, { estimate: () => 220 });
    expect(bare(1200)).toEqual(whole);
  });

  it('at a carried place: the rows there alone, the place kept', () => {
    layout();
    const changed = vi.fn();
    const { drawn } = open(rows, { onFollowChange: changed, takeCarried: () => ({ following: false, offset: 0, signature: scrollSignature(rows), anchor: 'row-100' }) });
    expect(mounted()).toContain(100);
    expect(Math.min(...drawn)).toBeGreaterThan(85);
    expect(Math.max(...drawn)).toBeLessThan(130);
    expect(changed.mock.calls).toEqual([[false]]);
  });

  it('a list that lost its rows while the reader had left the end does not open at the end', () => {
    layout();
    const { draw } = open(rows);
    fireEvent.wheel(document.querySelector('[data-transcript-scroller]')!, { deltaY: -1 });
    draw([]);
    fireEvent.scroll(document.querySelector('[data-transcript-scroller]')!); // the browser's clamp to the empty list
    draw(rows);
    expect(mounted()).toContain(0);
  });

  it('a jump, or the reader’s own move, in the first frame is not taken back to the end', () => {
    layout({ pane: 1200, row: () => 500 });
    const handle = createRef<TranscriptListHandle>();
    const estimate = () => 140;
    const { draw } = open(rows, { handle, estimate });
    act(() => handle.current!.scrollToIndex(20, 'start'));
    const at = handle.current!.scrollElement!.scrollTop;
    expect(at).toBeLessThan(20 * 500);
    draw([...rows]);
    expect(handle.current!.scrollElement!.scrollTop).toBe(at);
    expect(handle.current!.following).toBe(false);
  });

  it('keeps no height of a row measured while the list is not displayed', () => {
    layout({ row: () => 0 });
    const leave = vi.fn<(scroll: TranscriptScroll, sizes: ReadonlyMap<string, number>) => void>();
    const { unmount } = open(rows, { onLeave: leave });
    expect(mounted().length).toBeGreaterThan(0);
    unmount();
    expect([...leave.mock.calls[0]![1]]).toEqual([]);
  });

  it('with the heights an earlier mount measured, it guesses no row it has seen', () => {
    layout();
    const leave = vi.fn<(scroll: TranscriptScroll, sizes: ReadonlyMap<string, number>) => void>();
    const first = open(rows, { onLeave: leave });
    const seen = mounted();
    first.unmount();
    const sizes = leave.mock.calls[0]![1];
    expect(seen.every((index) => sizes.get(`row-${index}`) === ROW)).toBe(true);
    const guess = vi.fn<(row: Row) => number>(() => 40);
    open(rows, { sizes, estimate: guess });
    expect(guess.mock.calls.map(([row]) => at(row.id)).filter((index) => seen.includes(index))).toEqual([]);
  });
});
