// The owner, 2026-12-01: a trackpad pinch over a picture zooms it continuously, as a ⌘ or Ctrl scroll wheel does, around the
// point under the pointer; the page takes no such wheel, and every other wheel is left alone. `useMediaZoom` serves the
// file viewer's image and the video frame alike; a picture stands in for both here, its natural size 100 × 50 in a
// 400 × 200 stage, so fit is 4.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installResizeObserver } from '../../../test-support/resize';
import { useMediaZoom, ZoomControls, ZoomStage, zoomedMedia } from './MediaZoom';
import { ZOOM_STEPS } from './zoom';

function Picture() {
  const zoom = useMediaZoom('picture');
  const { className, style } = zoomedMedia(zoom);
  return (
    <>
      <ZoomControls zoom={zoom} />
      <ZoomStage zoom={zoom}>
        <img alt="picture" style={style} className={className} onLoad={() => zoom.setMedia({ width: 100, height: 50 })} />
      </ZoomStage>
    </>
  );
}

const PAD = 16; // the stage's padding: the picture's box starts there, less the scroll
let stage: HTMLElement;
let picture: HTMLImageElement;
beforeEach(() => {
  const { resize } = installResizeObserver();
  render(<Picture />);
  stage = document.querySelector<HTMLElement>('[data-zoom-stage]')!;
  picture = screen.getByRole('img', { name: 'picture' }) as HTMLImageElement;
  fireEvent.load(picture);
  resize(stage, { width: 400, height: 200 });
  // happy-dom lays nothing out: the picture's box is where the stage's padding and scroll put it, at its drawn size
  picture.getBoundingClientRect = () => {
    const [width, height] = [parseFloat(picture.style.width), parseFloat(picture.style.height)];
    return { left: PAD - stage.scrollLeft, top: PAD - stage.scrollTop, width, height, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const percent = () => document.querySelector('[data-zoom-percent]')?.textContent;
const level = () => stage.getAttribute('data-zoom');
// happy-dom's WheelEvent keeps no modifier and no pointer, which Chromium's carries: they are set on the event as given
function wheelEvent(init: WheelEventInit): WheelEvent {
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
  const carried = { ctrlKey: false, metaKey: false, shiftKey: false, clientX: PAD + 100, clientY: PAD + 50, ...init };
  for (const name of ['ctrlKey', 'metaKey', 'shiftKey', 'clientX', 'clientY'] as const) Object.defineProperty(event, name, { value: carried[name] });
  return event;
}
function wheel(init: WheelEventInit): WheelEvent {
  const event = wheelEvent(init);
  act(() => void stage.dispatchEvent(event));
  return event;
}

describe('a pinch over a picture', () => {
  it('zooms continuously from fit and is taken from the page; the scale reads rounded, live', () => {
    expect([level(), percent(), picture.style.width]).toEqual(['fit', '400%', '400px']);
    const event = wheel({ ctrlKey: true, deltaY: -10 });
    expect(event.defaultPrevented).toBe(true);
    expect(Number(level())).toBeCloseTo(4 * Math.exp(0.1), 10);
    expect(percent()).toBe('442%');
    expect(picture.style.width).toBe('442px');
    wheel({ ctrlKey: true, deltaY: 25 });
    expect(percent()).toBe('344%');
  });

  it('takes only a ⌘ or Ctrl wheel: a plain scroll, which pans the stage, and a Shift one are left alone', () => {
    expect(wheel({ deltaY: 30 }).defaultPrevented).toBe(false);
    expect(wheel({ deltaX: 30, shiftKey: true }).defaultPrevented).toBe(false);
    expect([level(), percent()]).toEqual(['fit', '400%']);
    expect(wheel({ ctrlKey: true, deltaY: 30 }).defaultPrevented).toBe(true);
    expect(level()).not.toBe('fit');
  });

  it('zooms with ⌘ and a scroll wheel too, a notch moving it by at most e^0.5', () => {
    const event = wheel({ metaKey: true, deltaY: 100 });
    expect(event.defaultPrevented).toBe(true);
    expect(Number(level())).toBeCloseTo(4 * Math.exp(-0.5), 10);
    expect(percent()).toBe('243%');
  });

  it('compounds the events of one frame', () => {
    act(() => {
      for (let i = 0; i < 2; i++) stage.dispatchEvent(wheelEvent({ ctrlKey: true, deltaY: -10 }));
    });
    expect(Number(level())).toBeCloseTo(4 * Math.exp(0.2), 10);
  });

  it('holds within the ladder’s ends, where the buttons stop too', () => {
    for (let i = 0; i < 20; i++) wheel({ ctrlKey: true, deltaY: -50 });
    expect([Number(level()), percent()]).toEqual([ZOOM_STEPS.at(-1), '1600%']);
    expect(screen.getByRole('button', { name: 'Zoom in' })).toHaveProperty('disabled', true);
    expect(wheel({ ctrlKey: true, deltaY: -50 }).defaultPrevented).toBe(true); // still taken at the end, so nothing else zooms
    for (let i = 0; i < 40; i++) wheel({ ctrlKey: true, deltaY: 50 });
    expect([Number(level()), percent()]).toEqual([ZOOM_STEPS[0], '10%']);
  });

  it('keeps the point under the pointer under it', () => {
    const under = () => {
      const box = picture.getBoundingClientRect();
      return [(PAD + 100 - box.left) / box.width, (PAD + 50 - box.top) / box.height];
    };
    expect(under()).toEqual([0.25, 0.25]);
    wheel({ ctrlKey: true, deltaY: -40 });
    expect(stage.scrollLeft).toBeGreaterThan(0);
    const [x, y] = under();
    // within the half pixel the drawn size is floored by
    expect(Math.abs(x - 0.25) * parseFloat(picture.style.width)).toBeLessThan(1);
    expect(Math.abs(y - 0.25) * parseFloat(picture.style.height)).toBeLessThan(1);
  });

  // Review finding 3: two events of one frame that end at the scale they began from leave no pointer behind for the next
  // gesture to scroll toward
  it('drops a gesture’s pointer once its zoom has drawn, even one that ends at the scale it began from', () => {
    for (let i = 0; i < 20; i++) wheel({ ctrlKey: true, deltaY: -50 });
    expect(Number(level())).toBe(ZOOM_STEPS.at(-1));
    act(() => {
      stage.dispatchEvent(wheelEvent({ ctrlKey: true, deltaY: 10 })); // out, at the first pointer
      stage.dispatchEvent(wheelEvent({ ctrlKey: true, deltaY: -50 })); // and in again, to the top rung
    });
    expect(Number(level())).toBe(ZOOM_STEPS.at(-1));
    const pointer = { clientX: PAD + 300, clientY: PAD + 150 };
    const under = () => {
      const box = picture.getBoundingClientRect();
      return { x: (pointer.clientX - box.left) / box.width, y: (pointer.clientY - box.top) / box.height, box };
    };
    const before = under();
    wheel({ ctrlKey: true, deltaY: 30, ...pointer });
    const after = under();
    expect(Math.abs(after.x - before.x) * after.box.width).toBeLessThan(1);
    expect(Math.abs(after.y - before.y) * after.box.height).toBeLessThan(1);
  });

  it('leaves fit; − and + then go to the next rung, and Fit and Actual size are as before', () => {
    wheel({ ctrlKey: true, deltaY: -10 });
    expect(percent()).toBe('442%'); // between the rungs 4 and 6
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(level()).toBe('6');
    wheel({ ctrlKey: true, deltaY: 10 });
    expect(percent()).toBe('543%');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(level()).toBe('4');
    fireEvent.click(screen.getByRole('button', { name: 'Actual size' }));
    expect([level(), percent()]).toEqual(['1', '100%']);
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }));
    expect([level(), percent()]).toEqual(['fit', '400%']);
  });
});
