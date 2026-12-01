// The side chat card's size (the owner, 2026-12-01): over the pane's corner it is resized from its free edges (the left,
// the top, and the corner between them) and stays anchored at its bottom right; at the card column's foot its top edge
// sets its height; it holds to 280 × 200 and to its pane; a double-click or Enter on a handle returns it to the default;
// and one size, kept under `btw.size`, serves every side chat. Where the card stands is `useBtwPlace`'s, set here.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { SideExchange } from '@shared/side/question';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { record, status } from '../../../../test/support/builders';
import { RESIZING_ATTRIBUTE } from '../app/Resizer';
import { useSessions } from '../stores/sessions';
import { A, B, resetPanelStores } from '../test-support/panel';
import { installResizeObserver } from '../test-support/resize';
import { BtwCard } from './BtwCard';
import { resetBtwSize, useBtwSize } from './btw-size';
import { openBtwCard, resetSideQuestions, useSidePane } from './store';

const place = vi.hoisted(() => ({ is: 'pane' as 'pane' | 'foot' }));
vi.mock('./btw-place', () => ({ useBtwPlace: () => place.is }));

const CONTENT = 150; // the card's height drawn to its content, undragged
let fake: FakeClient;
let resize: ReturnType<typeof installResizeObserver>['resize'];

beforeEach(() => {
  resetPanelStores();
  resetSideQuestions();
  resetBtwSize();
  useSidePane.setState({ panes: new Map() });
  place.is = 'pane';
  ({ resize } = installResizeObserver());
  stored(null);
  for (const id of [A, B]) {
    const s = useSessions.getState();
    useSessions.setState({ records: new Map(s.records).set(id, record(id)), engine: new Map(s.engine).set(id, status(id, { process: 'ready' } as never)) });
  }
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete (window as { maws?: unknown }).maws;
});

function stored(value: unknown, exchanges: SideExchange[] = []) {
  fake = fakeClient({ 'side.question.list': { exchanges }, 'layout.get': { value }, 'layout.set': undefined });
  window.maws = fake.client as unknown as PreloadBridge;
}

// The card opened in a pane of `pane` px; happy-dom lays nothing out, so the card's drawn size is its style's, its height
// the content's while it has none, and the pane's is given, then reported as a ResizeObserver would.
async function opened(id: AppSessionId = A, pane = { width: 900, height: 700 }) {
  act(() => openBtwCard(id));
  const view = render(<div data-pane-box="">{<BtwCard appSessionId={id} placement={place.is === 'foot' ? 'foot' : 'corner'} />}</div>);
  const box = view.container.querySelector<HTMLElement>('[data-pane-box]')!;
  const card = () => view.container.querySelector<HTMLElement>('[data-btw-card]')!;
  await waitFor(() => expect(useBtwSize.getState().loaded).toBe(true));
  Object.defineProperties(card(), {
    offsetWidth: { get: () => parseFloat(card().style.width) || 0 },
    offsetHeight: { get: () => parseFloat(card().style.height) || CONTENT },
  });
  const sizePane = (size: { width: number; height: number }) => {
    Object.defineProperties(box, { clientWidth: { value: size.width, configurable: true }, clientHeight: { value: size.height, configurable: true } });
    resize(box, size);
  };
  sizePane(pane);
  return { card, sizePane };
}

const separator = (name: 'width' | 'height') => screen.getByRole('separator', { name: `Resize side chat ${name}` });
const corner = () => document.querySelector<HTMLElement>('[data-btw-resize="corner"]')!;
const aria = (element: HTMLElement) => ['aria-valuenow', 'aria-valuemin', 'aria-valuemax'].map((name) => Number(element.getAttribute(name)));

describe('the side chat over the pane’s corner, resized', () => {
  it('draws two separators on its free edges and a handle on the corner between them, and stays anchored at its bottom right', async () => {
    const { card } = await opened();
    expect(card().style.width).toBe('320px'); // the default, as before
    expect(card().style.height).toBe('');
    expect(card().className).toContain('max-h-[min(360px,calc(100%-68px))]');
    expect(card().className).toMatch(/\bright-3\b.*\bbottom-\[56px\]/);
    expect(separator('width').getAttribute('aria-orientation')).toBe('vertical');
    expect(separator('height').getAttribute('aria-orientation')).toBe('horizontal');
    expect(separator('width').getAttribute('aria-controls')).toBe(card().id);
    expect(aria(separator('width'))).toEqual([320, 280, 876]);
    expect(aria(separator('height'))).toEqual([200, 200, 632]); // the content's 150 px, held to the minimum
    expect(corner().getAttribute('aria-hidden')).toBe('true');
    expect(corner().className).toContain('cursor-nwse-resize');
  });

  it('grows leftward and upward by the keys, 8 px a step (32 with Shift), as the pane resizers do', async () => {
    const { card } = await opened();
    const user = userEvent.setup();
    separator('width').focus();
    await user.keyboard('{ArrowLeft}');
    expect(card().style.width).toBe('328px');
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(card().style.width).toBe('296px');
    separator('height').focus();
    await user.keyboard('{ArrowUp}');
    expect(card().style.height).toBe('208px');
    expect(card().className).toContain('max-h-[calc(100%-68px)]');
    expect(useBtwSize.getState()).toMatchObject({ w: 296, h: 208 });
  });

  it('follows a drag of its corner on both sides, captured, marking the window and selecting no text', async () => {
    const { card } = await opened();
    const handle = corner();
    const down = fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 500, clientY: 300 });
    expect(down).toBe(false); // its default (a text selection's start) prevented
    expect(document.documentElement.hasAttribute(RESIZING_ATTRIBUTE)).toBe(true);
    act(() => void fireEvent.pointerMove(handle, { pointerId: 1, clientX: 440, clientY: 220 }));
    expect([card().style.width, card().style.height]).toEqual(['380px', '280px']);
    act(() => void fireEvent.pointerMove(handle, { pointerId: 1, clientX: 900, clientY: 900 })); // past the minimum
    expect([card().style.width, card().style.height]).toEqual(['280px', '200px']);
    act(() => void fireEvent.pointerUp(handle, { pointerId: 1 }));
    expect(document.documentElement.hasAttribute(RESIZING_ATTRIBUTE)).toBe(false);
    act(() => void fireEvent.pointerMove(handle, { pointerId: 1, clientX: 0, clientY: 0 }));
    expect([card().style.width, card().style.height]).toEqual(['280px', '200px']);
  });

  // Review finding 2: the corner writes only the sides its drag moved, so a side held smaller by a narrow pane keeps the
  // size the person gave it
  it('a corner drag along one axis keeps the other side as stored, and an undragged height its content’s', async () => {
    const { sizePane } = await opened();
    act(() => useBtwSize.getState().resize({ w: 700 }));
    sizePane({ width: 500, height: 700 }); // the width drawn at 476
    const handle = corner();
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 300, clientY: 300 });
    act(() => void fireEvent.pointerMove(handle, { pointerId: 1, clientX: 300, clientY: 240 })); // straight up
    act(() => void fireEvent.pointerUp(handle, { pointerId: 1 }));
    expect(useBtwSize.getState()).toMatchObject({ w: 700, h: 260 });
    act(() => useBtwSize.getState().reset());
    fireEvent.pointerDown(handle, { pointerId: 2, button: 0, clientX: 300, clientY: 300 });
    act(() => void fireEvent.pointerMove(handle, { pointerId: 2, clientX: 260, clientY: 300 })); // straight left
    act(() => void fireEvent.pointerUp(handle, { pointerId: 2 }));
    expect(useBtwSize.getState()).toMatchObject({ w: 360, h: null });
  });

  // Review round 2, finding 1: a side is written only once its drawn size moves, so a slip along a side the pane holds at
  // its cap writes nothing there
  it('a corner drag that slips along a side held at the pane’s cap keeps that side as stored', async () => {
    const { sizePane } = await opened();
    act(() => useBtwSize.getState().resize({ w: 700 }));
    sizePane({ width: 500, height: 700 }); // the width drawn at 476, the cap
    const handle = corner();
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 300, clientY: 300 });
    act(() => void fireEvent.pointerMove(handle, { pointerId: 1, clientX: 299, clientY: 240 })); // up, a pixel left
    act(() => void fireEvent.pointerUp(handle, { pointerId: 1 }));
    expect(useBtwSize.getState()).toMatchObject({ w: 700, h: 260 });
  });

  it('holds to its pane less the corner’s insets, and reads the pane again when it shrinks', async () => {
    const { card, sizePane } = await opened();
    const user = userEvent.setup();
    separator('width').focus();
    await user.keyboard('{End}');
    separator('height').focus();
    await user.keyboard('{End}');
    expect([card().style.width, card().style.height]).toEqual(['876px', '632px']);
    sizePane({ width: 500, height: 400 });
    // drawn within the pane by its caps; the separators read what is drawn; the size as dragged is kept for a wider pane
    expect(card().className).toContain('max-w-[calc(100%-24px)]');
    expect(aria(separator('width'))).toEqual([476, 280, 476]);
    expect(aria(separator('height'))).toEqual([332, 200, 332]);
    expect(useBtwSize.getState()).toMatchObject({ w: 876, h: 632 });
    await user.keyboard('{Home}');
    expect(card().style.height).toBe('200px');
  });

  it('returns to the default size on a double-click of any handle, or Enter on an edge', async () => {
    const { card } = await opened();
    const user = userEvent.setup();
    const resized = () => act(() => useBtwSize.getState().resize({ w: 500, h: 400 }));
    const atDefault = () => {
      expect([card().style.width, card().style.height]).toEqual(['320px', '']);
      expect(useBtwSize.getState()).toMatchObject({ w: null, h: null });
    };
    resized();
    await user.dblClick(separator('width'));
    atDefault();
    resized();
    await user.dblClick(separator('height'));
    atDefault();
    resized();
    await user.dblClick(corner());
    atDefault();
    resized();
    separator('height').focus();
    await user.keyboard('{Enter}');
    atDefault();
  });
});

// Review round 2, finding 2: the log keeps the newest answer in view as the card shrinks, when it was at its end
describe('the side chat’s log as the card is resized', () => {
  // The log as a browser holds it: 1000 px of content, a viewport of `height`, its scroll offset held to what the content
  // allows (a write past the end, or a viewport that grows, clamps it, and such a change is heard as a scroll event a frame
  // later); the window's frames run by hand. A resize is its layout (`laidOut`) and then its observer's notice
  // (`noticed`), so a scroll event can come between them, as it does in a drag.
  async function sizedLog() {
    stored(null, [{ id: 'op-1', question: 'What word?', state: 'answered', response: 'ZEBRA', synthetic: false, error: null, askedAt: '2026-11-13T09:59:00.000Z', answeredAt: '2026-11-13T09:59:02.000Z' }]);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', (id: number) => void (frames[id - 1] = () => {}));
    await opened();
    const log = await screen.findByRole('log', { name: 'Side questions' });
    let height = 300;
    let top = 0;
    const end = () => 1000 - height;
    Object.defineProperties(log, {
      scrollHeight: { get: () => 1000 },
      clientHeight: { get: () => height },
      scrollTop: { get: () => top, set: (value: number) => void (top = Math.max(0, Math.min(value, end()))) },
    });
    return {
      log,
      top: () => top,
      scrolled: (to: number) => {
        top = Math.max(0, Math.min(to, end()));
        act(() => void log.dispatchEvent(new Event('scroll')));
      },
      heard: () => act(() => void log.dispatchEvent(new Event('scroll'))), // a scroll event delivered late
      laidOut: (next: number) => {
        height = next;
        top = Math.min(top, end());
      },
      noticed: () => resize(log, { width: 300, height }),
      frame: () => act(() => frames.splice(0).forEach((callback) => callback(performance.now()))),
    };
  }

  it('stays at its end when it was there, and keeps its place when scrolled up to an older exchange', async () => {
    const view = await sizedLog();
    view.scrolled(700); // at its end
    view.laidOut(200);
    view.noticed();
    expect(view.top(), 'the newest answer still in view').toBe(800);
    view.frame();
    view.scrolled(100); // the person scrolls up, to an older exchange
    view.laidOut(150);
    view.noticed();
    expect(view.top(), 'its place kept').toBe(100);
  });

  // Review round 3: only the person's scrolling changes what the log keeps in view; the scroll events of a drag's resizes
  // (the pin written here, a clamp), delivered late, change nothing.
  it('keeps its end across resizes in a row whose scroll events come late', async () => {
    const view = await sizedLog();
    view.scrolled(700);
    view.laidOut(200);
    view.noticed(); // pinned at 800; its scroll event not yet heard
    view.laidOut(150); // the next shrink of the drag laid out first
    view.heard();
    view.noticed();
    expect(view.top(), 'the newest answer still in view').toBe(850);
  });

  it('a log scrolled up stays up across a grow, whose clamp is heard late, and a shrink; the person’s scroll to the end is kept', async () => {
    const view = await sizedLog();
    view.scrolled(300); // the person scrolls up
    view.frame();
    view.laidOut(800); // the card grows: the offset clamped to the end, heard late
    view.noticed();
    view.heard();
    view.laidOut(200); // and shrinks
    view.noticed();
    expect(view.top(), 'not pulled to the newest answer').toBe(200);
    view.frame();
    view.scrolled(800); // the person scrolls to the end, so it is kept there again
    view.frame();
    view.laidOut(150);
    view.noticed();
    expect(view.top()).toBe(850);
  });
});

describe('the side chat’s size, one for every side chat and kept', () => {
  it('opens at the size kept under btw.size, for any session, and writes a new size there', async () => {
    stored({ version: 1, w: 420, h: 300 });
    const { card } = await opened(A);
    expect([card().style.width, card().style.height]).toEqual(['420px', '300px']);
    cleanup();
    const other = await opened(B);
    expect([other.card().style.width, other.card().style.height]).toEqual(['420px', '300px']);
    expect(fake.invoked('layout.get')).toEqual([{ key: 'btw.size' }]); // read once in the window
    separator('width').focus();
    await userEvent.setup().keyboard('{ArrowLeft}');
    await waitFor(() => expect(fake.invoked('layout.set')).toEqual([{ key: 'btw.size', value: { version: 1, w: 428, h: 300 } }]), { timeout: 2_000 });
  });
});

describe('the side chat at the card column’s foot', () => {
  it('keeps the column’s width; its top edge sets its height, up to the column’s half; a double-click returns it', async () => {
    place.is = 'foot';
    const { card } = await opened();
    expect(card().className).toContain('w-full');
    expect(card().style.width).toBe('');
    expect(screen.queryByRole('separator', { name: 'Resize side chat width' })).toBeNull();
    expect(corner()).toBeNull();
    const user = userEvent.setup();
    separator('height').focus();
    await user.keyboard('{ArrowUp}');
    expect(card().style.height).toBe('208px');
    expect(card().className).toContain('max-h-[50vh]');
    await user.keyboard('{End}');
    expect(card().style.height).toBe(`${Math.floor(window.innerHeight / 2)}px`);
    await user.dblClick(separator('height'));
    expect(card().style.height).toBe('');
    expect(card().className).toContain('max-h-[min(360px,50vh)]');
  });
});
