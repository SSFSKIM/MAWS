// Board ticket 789: the clicked turn line keeps its place on screen while the work above it opens or folds, also when
// that work pushes it out of the list's window for a frame, for its time.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepInPlace } from './keep-in-place';

afterEach(() => { document.body.innerHTML = ''; });

function scene() {
  const scroller = document.createElement('div');
  const row = document.createElement('div');
  scroller.append(row);
  document.body.append(scroller);
  let offset = 900;
  Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => offset, set: (value: number) => { offset = value; } });
  let top = 300; // the row's place in the viewport, before the scroll's correction
  vi.spyOn(row, 'getBoundingClientRect').mockImplementation(() => ({ top: top - (offset - 900) }) as DOMRect);
  vi.spyOn(scroller, 'getBoundingClientRect').mockImplementation(() => ({ top: 0 }) as DOMRect);
  const frames: (() => void)[] = [];
  const frame = (step: () => void) => frames.push(step);
  const scrolls: number[] = [];
  const scrollTo = (value: number) => { scrolls.push(value); offset = value; };
  return { scroller, row, frames, frame, scrolls, scrollTo, grow: (by: number) => { top += by; }, get offset() { return offset; } };
}

describe('keepInPlace', () => {
  it('places a row the list no longer mounts by the list’s offset for it, and refines once it is mounted again', () => {
    const s = scene();
    let mounted = true;
    let start = 1200; // the row's offset in the list's content: 300 below the scroll's top
    keepInPlace(s.scroller, 500, { element: () => (mounted ? s.row : null), start: () => start, frame: s.frame, scrollTo: s.scrollTo });
    mounted = false;
    start = 3200; // the work that opened above it pushed it out of the window
    s.frames.shift()!();
    expect(s.scrolls).toEqual([2900]);
    mounted = true;
    s.grow(2000 + 16); // mounted again, 16 px off what the list's estimate put it at
    s.frames.shift()!();
    expect(s.scrolls).toEqual([2900, 2916]);
    expect(s.row.getBoundingClientRect().top).toBe(300);
  });

  // UX wave U3b, landing 2 (Mac shake-out 1): a jump's row is kept where the jump put it, not where a frame later finds it
  it('keeps a row at the place it is given, where the row stands off it, within what the list can scroll', () => {
    const s = scene();
    Object.defineProperty(s.scroller, 'scrollHeight', { configurable: true, value: 5000 });
    Object.defineProperty(s.scroller, 'clientHeight', { configurable: true, value: 200 });
    keepInPlace(s.scroller, 500, { element: () => s.row, place: 20, frame: s.frame, scrollTo: s.scrollTo });
    s.frames.shift()!(); // the row stands at 300, 280 under its place
    expect(s.scrolls).toEqual([1180]);
    expect(s.row.getBoundingClientRect().top).toBe(20);
    s.frames.shift()!(); // held: nothing to do
    expect(s.scrolls).toEqual([1180]);
    s.grow(5000); // pushed further than the list can scroll: as far as it goes, once
    s.frames.shift()!();
    s.frames.shift()!();
    expect(s.scrolls).toEqual([1180, 4800]);
  });

  it.each([['a jump’s', { place: 300 }], ['a clicked turn’s', {}]])('keeps %s row where it was on screen as a line above the list comes', (_whose, how) => {
    const s = scene();
    Object.defineProperty(s.scroller, 'scrollHeight', { configurable: true, value: 5000 });
    Object.defineProperty(s.scroller, 'clientHeight', { configurable: true, value: 200 });
    let above = 0;
    keepInPlace(s.scroller, 500, { element: () => s.row, ...how, above: () => above, frame: s.frame, scrollTo: s.scrollTo });
    s.frames.shift()!();
    above = 31;
    s.frames.shift()!();
    expect(s.scrolls).toEqual([931]);
  });

  it('checks the carried position against the new row height as a line over the list comes and goes', () => {
    const s = scene();
    Object.defineProperty(s.scroller, 'scrollHeight', { configurable: true, value: 5000 });
    Object.defineProperty(s.scroller, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(s.row, 'offsetHeight', { configurable: true, value: 120 });
    let above = 31;
    keepInPlace(s.scroller, 500, { element: () => s.row, place: -130, carried: true, above: () => above, frame: s.frame, scrollTo: s.scrollTo });
    s.frames.shift()!();
    expect(s.row.getBoundingClientRect().top).toBe(0);
    above = 0;
    s.frames.shift()!();
    expect(s.row.getBoundingClientRect().top).toBe(-99); // without the line, the old position fits
    above = 31;
    s.frames.shift()!();
    expect(s.row.getBoundingClientRect().top).toBe(0);
  });

  it('a frame that runs past its time reads and writes nothing (a frame delayed in a hidden window never snaps back)', () => {
    const s = scene();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    keepInPlace(s.scroller, 500, { element: () => s.row, frame: s.frame, scrollTo: s.scrollTo });
    s.grow(240);
    now += 2000;
    s.frames.shift()!();
    expect(s.scrolls).toEqual([]);
    expect(s.frames).toEqual([]);
  });
});
