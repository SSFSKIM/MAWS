// @vitest-environment happy-dom
// Comment mode's preload (E4d execution document, Design §3; Acceptance "the unit suites … browser-comment"): armed, a
// shield takes the page's input and forwards the wheel, a pick sends main one report two frames after the hover UI is
// hidden, disarm leaves nothing behind, and the picked element is kept in view as the viewport shrinks. The hover's look,
// the page hearing nothing, the area pick, the context menu's pick and the card's close are e2e/browser-comment.spec.ts's.
// happy-dom has no hit testing and no `elementsFromPoint`, so the suite stubs both (each element's rect, and the stack at
// a point, the shield on top while it is up), dispatches events as the browser would after its hit test (on the shield),
// and runs `requestAnimationFrame` one frame at a time.
import type { CSSStyleDeclaration, Document as HappyDocument, Element as HappyElement, Event as HappyEvent, Window as HappyWindow } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PickRefusedSchema, PickReportSchema } from '@shared/browser/comment';
import { COMMENT_CHANNEL, COMMENT_NODES, PICK_GRACE_MS, type PreloadMessage, type ToPreload } from '@shared/browser/comment-protocol';
import { installCommentMode, type CommentPage, type PreloadIpc } from './browser-comment';

const win = (): HappyWindow => globalThis as unknown as HappyWindow;
const doc = (): HappyDocument => win().document;
const OPEN = String.fromCharCode(0x201c);
const CLOSE = String.fromCharCode(0x201d);
const quoted = (head: string, name: string) => `${head} ${OPEN}${name}${CLOSE}`;

type Box = { left: number; top: number; width: number; height: number };
const boxes = new Map<HappyElement, Box>();
function place(el: HappyElement, box: Box) {
  boxes.set(el, box);
  (el as unknown as { getBoundingClientRect: () => unknown }).getBoundingClientRect = () => {
    const now = boxes.get(el)!;
    return { ...now, x: now.left, y: now.top, right: now.left + now.width, bottom: now.top + now.height };
  };
}
const inside = (box: Box, x: number, y: number) => x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height;
const depth = (el: HappyElement) => {
  let n = 0;
  for (let node: HappyElement | null = el; node !== null; node = node.parentElement) n += 1;
  return n;
};
const shield = () => doc().querySelector(COMMENT_NODES.shield);
const overlay = () => doc().querySelector(COMMENT_NODES.overlay);
const styleOf = (el: HappyElement | null) => (el as unknown as { style: CSSStyleDeclaration }).style;
const shown = (el: HappyElement | null) => el !== null && styleOf(el).display !== 'none';

// The browser's hit test: the shield first while it is up (its `pointer-events: auto` covers the viewport), then the
// placed elements under the point, deepest first, then the root. MAWS's overlay is `pointer-events: none`: never listed.
function elementsFromPoint(x: number, y: number): HappyElement[] {
  const under = [...boxes.entries()].filter(([el, box]) => el.isConnected && inside(box, x, y)).map(([el]) => el);
  under.sort((a, b) => depth(b) - depth(a));
  const top = shield();
  return [...(top ? [top] : []), ...under, doc().documentElement];
}

let frames: Array<() => void> = [];
function frame() {
  const due = frames;
  frames = [];
  due.forEach((callback) => callback());
}

function fakeIpc() {
  const listeners = new Map<string, (event: unknown, message: unknown) => void>();
  const ipc = {
    on: vi.fn((channel: string, listener: (event: unknown, message: unknown) => void) => listeners.set(channel, listener)),
    removeListener: vi.fn((channel: string) => listeners.delete(channel)),
    send: vi.fn<(channel: string, message: PreloadMessage) => void>(),
  };
  const deliver = (message: ToPreload | unknown) => listeners.get(COMMENT_CHANNEL.toPreload)?.({}, message);
  // the reports and refusals; the arm's acknowledgements apart (Decision Log 34)
  const sent = () => ipc.send.mock.calls.map(([channel, message]) => {
    expect(channel).toBe(COMMENT_CHANNEL.fromPreload);
    return message;
  }).filter((message) => message.type !== 'armed');
  return { ipc: ipc as PreloadIpc, deliver, sent };
}

function trusted<T extends HappyEvent>(event: T, isTrusted = true): T {
  Object.defineProperty(event, 'isTrusted', { value: isTrusted });
  return event;
}
type Pointer = { x: number; y: number; trusted?: boolean };
function pointer(type: string, at: Pointer, target: HappyElement | null = shield()) {
  const event = trusted(new (win().PointerEvent)(type, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y }), at.trusted ?? true);
  target!.dispatchEvent(event);
  return event;
}
function mouse(type: string, at: Pointer, target: HappyElement | null = shield()) {
  const event = trusted(new (win().MouseEvent)(type, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y }), at.trusted ?? true);
  target!.dispatchEvent(event);
  return event;
}
function click(at: Pointer) {
  pointer('pointerdown', at);
  mouse('mousedown', at);
  pointer('pointerup', at);
  mouse('mouseup', at);
  mouse('click', at);
}

function wheelAt(at: { x: number; y: number; deltaY: number }) {
  const event = trusted(new (win().WheelEvent)('wheel', { bubbles: true, cancelable: true, deltaY: at.deltaY }));
  // happy-dom's WheelEvent is a UIEvent, not a MouseEvent: no coordinates
  Object.defineProperties(event, { clientX: { value: at.x }, clientY: { value: at.y } });
  shield()!.dispatchEvent(event);
  return event;
}

// happy-dom computes no `overflow` for the root: its computed style answers the given value there.
function rootOverflow(value: string) {
  const computed = win().getComputedStyle.bind(win());
  vi.spyOn(win(), 'getComputedStyle').mockImplementation((element: HappyElement) =>
    element === doc().documentElement ? ({ overflowX: value, overflowY: value } as unknown as ReturnType<typeof computed>) : computed(element),
  );
}
// The instant scroll the preload asks for, so it can read at once whether anything moved.
const step = (left: number, top: number) => ({ left, top, behavior: 'instant' });
// A scroll container as happy-dom cannot lay one out: its extents, and a `scrollBy` that moves it within them (or, with
// `moves: false`, does not move it at all). Undone after each case, since `<html>` and `<body>` are shared.
const undo: Array<() => void> = [];
type Extent = { scrollHeight: number; clientHeight: number; scrollTop: number; moves?: boolean };
function scrollable(el: HappyElement, extent: Extent) {
  let top = extent.scrollTop;
  const scrollBy = vi.fn((to: { top: number }) => {
    if (extent.moves !== false) top = Math.min(Math.max(top + to.top, 0), extent.scrollHeight - extent.clientHeight);
  });
  Object.defineProperties(el, {
    scrollHeight: { value: extent.scrollHeight, configurable: true },
    clientHeight: { value: extent.clientHeight, configurable: true },
    scrollTop: { get: () => top, configurable: true },
    scrollBy: { value: scrollBy, configurable: true },
  });
  undo.push(() => {
    for (const key of ['scrollHeight', 'clientHeight', 'scrollTop', 'scrollBy']) delete (el as unknown as Record<string, unknown>)[key];
  });
  return { scrollBy };
}

const PAGE = `
  <main>
    <section aria-label="A form"><button id="increment">Increment</button></section>
    <section><ul><li><button>One</button></li><li><button>Act</button></li></ul></section>
    <div id="scroller" style="overflow-y: auto; height: 100px"><p id="inner">Lots of text</p></div>
    <button id="long"></button>
  </main>`;
const byId = (id: string) => doc().getElementById(id)!;

// vitest copies the window's properties onto globalThis as plain values; every test ends with `innerHeight` restored
const INNER_HEIGHT = Object.getOwnPropertyDescriptor(globalThis, 'innerHeight')!;

let ipc: ReturnType<typeof fakeIpc>;
let uninstall: () => void;

beforeEach(() => {
  doc().body.innerHTML = PAGE;
  boxes.clear();
  place(doc().body, { left: 0, top: 0, width: 1024, height: 768 });
  place(doc().querySelector('main')!, { left: 0, top: 0, width: 1024, height: 700 });
  const [form, list] = Array.from(doc().querySelectorAll('section'));
  place(form, { left: 0, top: 0, width: 400, height: 100 });
  place(byId('increment'), { left: 248, top: 32, width: 96, height: 30 });
  place(list, { left: 0, top: 100, width: 400, height: 200 });
  const ul = list.querySelector('ul')!;
  place(ul, { left: 20, top: 120, width: 300, height: 120 });
  const [one, two] = Array.from(ul.querySelectorAll('li'));
  place(one, { left: 20, top: 120, width: 300, height: 60 });
  place(two, { left: 20, top: 180, width: 300, height: 60 });
  place(one.querySelector('button')!, { left: 30, top: 130, width: 80, height: 30 });
  place(two.querySelector('button')!, { left: 30, top: 190, width: 80, height: 30 });
  place(byId('scroller'), { left: 500, top: 0, width: 300, height: 100 });
  place(byId('inner'), { left: 500, top: 0, width: 300, height: 100 }); // its overflow is the scroller's `scrollHeight`
  place(byId('long'), { left: 500, top: 600, width: 100, height: 30 });
  (doc() as unknown as { elementsFromPoint: typeof elementsFromPoint }).elementsFromPoint = elementsFromPoint;
  frames = [];
  vi.spyOn(win() as unknown as { requestAnimationFrame(callback: (time: number) => void): number }, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(() => callback(0));
    return frames.length;
  });
  ipc = fakeIpc();
  uninstall = installCommentMode(ipc.ipc, win() as unknown as CommentPage);
});

afterEach(() => {
  uninstall();
  undo.splice(0).forEach((restore) => restore());
  doc().body.removeAttribute('style');
  vi.restoreAllMocks();
  delete (doc() as unknown as { elementsFromPoint?: unknown }).elementsFromPoint;
  Object.defineProperty(win(), 'innerHeight', INNER_HEIGHT);
});

describe('arming', () => {
  it('disarm removes the shield, the overlay and the badge, and the page receives pointer events again', () => {
    ipc.deliver({ type: 'arm', epoch: 1 });
    pointer('pointermove', { x: 250, y: 40 });
    ipc.deliver({ type: 'disarm' });
    expect(doc().querySelectorAll(`[${COMMENT_NODES.marker}]`)).toHaveLength(0);
    const seen = vi.fn();
    win().addEventListener('pointerdown', seen, true);
    pointer('pointerdown', { x: 250, y: 40 }, byId('increment'));
    expect(seen).toHaveBeenCalledTimes(1);
  });
});

describe('hover', () => {
  beforeEach(() => ipc.deliver({ type: 'arm', epoch: 1 }));

  it('re-places the outline when the page scrolls under a still pointer', () => {
    pointer('pointermove', { x: 250, y: 40 });
    place(byId('increment'), { left: 248, top: 12, width: 96, height: 30 });
    win().dispatchEvent(new (win().Event)('scroll'));
    expect(styleOf(overlay()).top).toBe('12px');
  });
});

describe('the shield keeps the page from seeing anything', () => {
  beforeEach(() => ipc.deliver({ type: 'arm', epoch: 1 }));

  it('a mousedown is prevented (no focus change, no selection); a pointerdown is not, so the mousedown still comes', () => {
    expect(mouse('mousedown', { x: 250, y: 40 }).defaultPrevented).toBe(true);
    expect(pointer('pointerdown', { x: 250, y: 40 }).defaultPrevented).toBe(false);
  });

  it('an event the page dispatches itself (not trusted) neither picks nor is taken from the page', () => {
    const seen = vi.fn();
    win().addEventListener('pointerdown', seen, true);
    pointer('pointerdown', { x: 250, y: 40, trusted: false });
    pointer('pointerup', { x: 250, y: 40, trusted: false });
    pointer('pointerdown', { x: 250, y: 40, trusted: false }, byId('increment'));
    pointer('pointerup', { x: 250, y: 40, trusted: false }, byId('increment'));
    frame();
    frame();
    expect(seen).toHaveBeenCalledTimes(2);
    expect(ipc.sent()).toEqual([]);
  });

  it('a wheel is taken from the page and scrolls the nearest scrollable ancestor of what is under the pointer', () => {
    const { scrollBy } = scrollable(byId('scroller'), { scrollHeight: 1000, clientHeight: 100, scrollTop: 0 });
    const windowScroll = vi.spyOn(win(), 'scrollBy').mockImplementation(() => undefined);
    const seen = vi.fn();
    win().addEventListener('wheel', seen, true);
    const inScroller = wheelAt({ x: 600, y: 50, deltaY: 40 });
    expect(inScroller.defaultPrevented).toBe(true);
    expect(scrollBy).toHaveBeenCalledWith(step(0, 40));
    expect(windowScroll).not.toHaveBeenCalled();
    wheelAt({ x: 600, y: 50, deltaY: -60 }); // more than it has: the scroller takes what it can
    expect(scrollBy).toHaveBeenLastCalledWith(step(0, -60));
    wheelAt({ x: 600, y: 50, deltaY: -40 }); // back at the top: the scroller cannot take it, the document does
    expect(windowScroll).toHaveBeenCalledWith(step(0, -40));
    wheelAt({ x: 250, y: 40, deltaY: 25 }); // no scrollable ancestor: the document
    expect(windowScroll).toHaveBeenLastCalledWith(step(0, 25));
    expect(seen).not.toHaveBeenCalled();
  });

  it('a scroller that does not move when asked (a stale measure) passes the wheel on', () => {
    const { scrollBy } = scrollable(byId('scroller'), { scrollHeight: 1000, clientHeight: 100, scrollTop: 0, moves: false });
    const windowScroll = vi.spyOn(win(), 'scrollBy').mockImplementation(() => undefined);
    wheelAt({ x: 600, y: 50, deltaY: 40 });
    expect(scrollBy).toHaveBeenCalledTimes(1);
    expect(windowScroll).toHaveBeenCalledWith(step(0, 40));
  });

  it('a page whose body is its own scroller (the root does not let its overflow through) scrolls the body', () => {
    rootOverflow('hidden');
    doc().body.setAttribute('style', 'overflow-y: auto');
    const { scrollBy } = scrollable(doc().body, { scrollHeight: 2000, clientHeight: 768, scrollTop: 0 });
    const windowScroll = vi.spyOn(win(), 'scrollBy').mockImplementation(() => undefined);
    expect(doc().scrollingElement).toBe(doc().documentElement); // standards mode: the root is the viewport's scroller
    wheelAt({ x: 250, y: 40, deltaY: 30 });
    expect(scrollBy).toHaveBeenCalledWith(step(0, 30));
    expect(windowScroll).not.toHaveBeenCalled();
  });
});

describe('the pick', () => {
  beforeEach(() => ipc.deliver({ type: 'arm', epoch: 7 }));

  it('a click sends one report two frames after the hover UI is hidden, with the rect measured then', () => {
    pointer('pointermove', { x: 250, y: 40 });
    click({ x: 250, y: 40 });
    expect(shown(overlay())).toBe(false); // hidden before the frames that the crop will read
    expect(shield()).not.toBeNull(); // the shield stays until main disarms
    place(byId('increment'), { left: 250, top: 34, width: 96, height: 30 }); // the page re-laid out meanwhile
    expect(ipc.sent()).toEqual([]);
    frame();
    expect(ipc.sent()).toEqual([]);
    frame();
    const [report] = ipc.sent();
    expect(PickReportSchema.parse(report)).toEqual({
      type: 'picked',
      epoch: 7,
      requestId: null,
      mode: 'click',
      description: { css: '#increment', role: 'button', name: 'Increment', a11y: `main > region ${OPEN}A form${CLOSE} > ${quoted('button', 'Increment')}`, tag: 'button', confident: true },
      nameOverLong: false,
      rect: { x: 250, y: 34, width: 96, height: 30 },
      scroll: { x: 0, y: 0 },
      viewport: { width: win().innerWidth, height: win().innerHeight },
    });
  });

  it('a marquee dragged backwards and past the viewport is normalised and clamped to it', () => {
    pointer('pointerdown', { x: 300, y: 230 });
    pointer('pointermove', { x: -50, y: 110 });
    pointer('pointerup', { x: -50, y: 110 });
    frame();
    frame();
    expect(ipc.sent()[0]).toMatchObject({ mode: 'area', rect: { x: 0, y: 110, width: 300, height: 120 } });
  });

  it('an element detached during the wait is reported at its rect from the pointer-up', () => {
    const picked = byId('increment');
    click({ x: 250, y: 40 });
    picked.remove();
    place(picked, { left: 0, top: 0, width: 0, height: 0 }); // what a detached element measures
    frame();
    frame();
    expect(ipc.sent()[0]).toMatchObject({ description: { css: '#increment' }, rect: { x: 248, y: 32, width: 96, height: 30 } });
  });

  it('an element no css can name is refused as tooDeep', () => {
    let deep = byId('inner');
    for (let i = 0; i < 400; i += 1) {
      const child = doc().createElement('div');
      deep.appendChild(child);
      deep = child as unknown as typeof deep;
    }
    place(deep, { left: 510, top: 10, width: 10, height: 10 });
    click({ x: 512, y: 12 });
    frame();
    frame();
    expect(PickRefusedSchema.parse(ipc.sent()[0])).toEqual({ type: 'refused', epoch: 7, requestId: null, reason: 'tooDeep' });
  });
});

describe('a viewport that shrinks under the picked element (P2-F L147: the comment strip opening under the page)', () => {
  // the view's height in CSS px, as main's `setBounds` changes it: the page sees its viewport resize
  const viewport = (height: number) => {
    Object.defineProperty(win(), 'innerHeight', { value: height, configurable: true });
    win().dispatchEvent(new (win().Event)('resize'));
  };
  // a scroll moves the page's every placed box up by as much
  const moveUp = (by: number) => {
    for (const [el, box] of boxes) if (el !== doc().body) box.top -= by;
  };
  let scrollBy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    viewport(768);
    scrollBy = vi.spyOn(win() as unknown as CommentPage, 'scrollBy').mockImplementation((to) => moveUp((to as { top: number }).top)) as unknown as ReturnType<typeof vi.fn>;
  });
  const pickAt = (x: number, y: number) => ipc.deliver({ type: 'pickAt', x, y, requestId: 'r', epoch: 1 });

  it('scrolls the page by the least that brings an element picked with the pointer back into view, once its report is sent', () => {
    ipc.deliver({ type: 'arm', epoch: 2 });
    click({ x: 510, y: 610 });
    frame();
    frame();
    ipc.deliver({ type: 'disarm' }); // main disarms after the pick; the card opens after
    viewport(600);
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith(step(0, 30));
  });

  it('does not chase an element that was out of view before the shrink', () => {
    place(byId('long'), { left: 500, top: 900, width: 100, height: 30 }); // below the viewport (a pick past it, as a test can)
    pickAt(510, 910);
    viewport(568);
    place(byId('long'), { left: 500, top: -60, width: 100, height: 30 }); // and above it
    viewport(400);
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it('brings back what showed of an element that ran past the bottom, never its top above the viewport', () => {
    place(byId('long'), { left: 500, top: 700, width: 100, height: 200 }); // 700 to 900: 68 px showed
    pickAt(510, 710);
    viewport(568);
    expect(scrollBy).toHaveBeenLastCalledWith(step(0, 200)); // the showing part's bottom (768) back at the viewport's
    place(byId('long'), { left: 500, top: 100, width: 100, height: 600 }); // taller than the viewport that remains
    win().dispatchEvent(new (win().Event)('scroll')); // the page scrolled it there
    viewport(400);
    expect(scrollBy).toHaveBeenLastCalledWith(step(0, 100)); // its top at the viewport's top
  });

  it('keeps the pick a subject while its card is open, the strip’s height changing', () => {
    pickAt(510, 610); // #long: 600 to 630
    ipc.deliver({ type: 'card', open: true, css: '#long' }); // UX wave U5a: the card opened on it
    viewport(568); // the strip opens
    viewport(668); // it shrinks (a sent comment's field cleared): the page grows, still short of its height at the pick
    place(byId('long'), { left: 500, top: 640, width: 100, height: 30 }); // and its content moved meanwhile
    win().dispatchEvent(new (win().Event)('scroll'));
    viewport(568); // it grows again (a reply arrived)
    expect(scrollBy.mock.calls).toEqual([[step(0, 62)], [step(0, 100)]]); // what showed before (down to 668) back in view
  });

  // UX wave U5a (docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, M4, X-216, Interfaces §G): the page is
  // told when its card opens (with the open comment's css) and closes, and keeps an element in view only from the pick
  // for PICK_GRACE_MS, and beyond that only while it has been told a card is open. Nothing is read from the viewport's
  // height any more.
  describe('the card’s opening and closing, told by main (UX wave U5a M4, §G)', () => {
    const card = (css: string) => ipc.deliver({ type: 'card', open: true, css });
    beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
    afterEach(() => {
      uninstall(); // its timer cleared under the fake clock that set it
      uninstall = () => undefined;
      vi.useRealTimers();
    });

    it('a pick that opens no card (the sheet) is forgotten after PICK_GRACE_MS', () => {
      pickAt(510, 610);
      vi.advanceTimersByTime(PICK_GRACE_MS);
      viewport(568);
      expect(scrollBy).not.toHaveBeenCalled();
    });

    it('the subject is the element the open comment’s css finds: another comment’s element when the card moves to it', () => {
      pickAt(250, 40); // #increment
      card('#long'); // the card opened on an earlier comment of the pass
      viewport(568);
      expect(scrollBy).toHaveBeenCalledExactlyOnceWith(step(0, 62));
    });

    it('an area pick keeps its marquee when the css names the element holding it', () => {
      ipc.deliver({ type: 'arm', epoch: 2 });
      pointer('pointerdown', { x: 22, y: 122 });
      pointer('pointermove', { x: 200, y: 230 });
      pointer('pointerup', { x: 200, y: 230 });
      frame();
      frame();
      card('body > main > section:nth-of-type(2) > ul');
      vi.advanceTimersByTime(PICK_GRACE_MS);
      viewport(200); // the marquee runs from 122 to 230 (the list, 120 to 240, would need 40)
      expect(scrollBy).toHaveBeenCalledExactlyOnceWith(step(0, 30));
    });
  });
});
