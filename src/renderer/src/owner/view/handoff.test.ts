// The record line's focus hand-off (UX wave U2b, M1 decision (j)): a press asks focus for the other line of its
// stretch; the request lapses at the next frame, so a line the list mounts later (scrolled to, or in a pane mounted
// after) is not handed focus. That a press focuses its own pane's other line is `report/report-view.test.tsx`'s.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { handFocus, takesFocus } from './handoff';

let frames: FrameRequestCallback[] = [];
beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
});
afterEach(() => vi.unstubAllGlobals());
const nextFrame = () => frames.splice(0).forEach((callback) => callback(0));

it('lapses at the next frame when its line was not drawn by then', () => {
  handFocus('transcriptA', 'record-fold:open:s1');
  nextFrame();
  expect(takesFocus('transcriptA', 'record-fold:open:s1')).toBe(false);
});
