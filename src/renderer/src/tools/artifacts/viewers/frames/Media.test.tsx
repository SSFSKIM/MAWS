// The media viewer's pinch zoom over a video, and the position a video or a sound keeps. Its fit and zoom buttons are
// e2e/deliverables.spec.ts's ("a 64 px image and a short video fill the pane").
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installResizeObserver } from '../../../../test-support/resize';
import { Media } from './Media';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Media', () => {
  // The owner, 2026-12-01: a pinch (a wheel with ctrlKey) over a video zooms it as over a picture (MediaZoom.test.tsx).
  it('zooms a video by a pinch, which the page does not get; a plain wheel is left to scroll', () => {
    const { resize } = installResizeObserver();
    render(<Media kind="video" url="maws-artifact://00000000-0000-4000-8000-000000000001/1/clip.webm" />);
    const video = document.querySelector<HTMLVideoElement>('video[data-artifact-media="video"]')!;
    Object.defineProperties(video, { videoWidth: { value: 160 }, videoHeight: { value: 120 } });
    fireEvent.loadedMetadata(video);
    const stage = document.querySelector('[data-zoom-stage]')!;
    resize(stage, { width: 800, height: 450 });
    const wheel = (ctrlKey: boolean) => {
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -20 });
      Object.defineProperty(event, 'ctrlKey', { value: ctrlKey }); // happy-dom's WheelEvent keeps no modifier
      act(() => void stage.dispatchEvent(event));
      return event.defaultPrevented;
    };
    expect(wheel(false)).toBe(false);
    expect(video.style.width).toBe('600px');
    expect(wheel(true)).toBe(true);
    expect(video.style.width).toBe(`${Math.floor(160 * 3.75 * Math.exp(0.2))}px`);
  });

  // UX wave U6b-2 (M5, decision 6): a file's video or sound keeps its position across a move and a hide.
  it.each(['video', 'audio'] as const)('sets the start time once the metadata has loaded and reports the time as it plays (%s)', (kind) => {
    installResizeObserver();
    const play = vi.spyOn(window.HTMLMediaElement.prototype, 'play');
    const onTime = vi.fn();
    render(<Media kind={kind} url="maws-artifact://00000000-0000-4000-8000-000000000001/1/clip.webm" startAt={42.5} onTime={onTime} />);
    const element = document.querySelector<HTMLMediaElement>(`[data-artifact-media="${kind}"]`)!;
    Object.defineProperty(element, 'currentTime', { value: 0, writable: true, configurable: true });
    expect(element.currentTime).toBe(0); // nothing set before the metadata
    fireEvent.loadedMetadata(element);
    expect(element.currentTime).toBe(42.5);
    element.currentTime = 43.25;
    fireEvent.timeUpdate(element);
    expect(onTime).toHaveBeenLastCalledWith(43.25);
    fireEvent.loadedMetadata(element); // set once: a second metadata event moves nothing
    expect(element.currentTime).toBe(43.25);
    expect(play).not.toHaveBeenCalled();
  });
});
