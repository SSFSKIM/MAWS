// The shared disclosure motion (W8, T3) under happy-dom, which has no layout: the content's height is stubbed, and the
// motion's start is read at the layout it forces, the moment before the transition is set.
import { act, cleanup, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DisclosureBody, useDisclosureMotion } from './disclosure';

const CONTENT_PX = 120;
let starts: { height: string; opacity: string; transform: string; transition: string }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  starts = [];
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => CONTENT_PX });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const { height, opacity, transform, transition } = this.style;
    starts.push({ height, opacity, transform, transition });
    return new DOMRect();
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight');
});

const body = () => screen.queryByTestId('body');
const Body = ({ open }: { open: boolean }) => (
  <DisclosureBody open={open} data-testid="body">
    <p>content</p>
  </DisclosureBody>
);

describe('DisclosureBody', () => {
  it('closes over Codex’s 150 ms back to height 0, keeping its content until then, and unmounts it at the end', () => {
    const view = render(<Body open />);
    expect(starts).toEqual([]); // mounted open: no motion
    view.rerender(<Body open={false} />);
    expect(starts).toEqual([{ height: `${CONTENT_PX}px`, opacity: '', transform: '', transition: 'none' }]);
    const style = body()!.style;
    expect(style.height).toBe('0px');
    expect(style.opacity).toBe('0');
    expect(style.transform).toBe('translateY(-8px)');
    expect(style.transition).toContain('height 150ms cubic-bezier(0.23, 1, 0.32, 1)');
    expect(body()!.textContent).toBe('content');
    act(() => vi.advanceTimersByTime(149));
    expect(body()).not.toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(body()).toBeNull();
  });

  it('reversed mid-motion, runs the new one from where the old one got to, without a reset', () => {
    const view = render(<Body open />);
    view.rerender(<Body open={false} />);
    act(() => vi.advanceTimersByTime(80));
    view.rerender(<Body open />);
    expect(starts).toHaveLength(1); // only the close started from rest
    expect(body()!.style.height).toBe(`${CONTENT_PX}px`);
    expect(body()!.style.transition).toContain('height 300ms');
    act(() => vi.advanceTimersByTime(150)); // the close's end has passed: it was called off
    expect(body()).not.toBeNull();
    act(() => vi.advanceTimersByTime(150));
    expect(body()!.getAttribute('style')).toBe('display: flow-root;');
  });

  it('under prefers-reduced-motion, opens and closes at once with no motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)', addEventListener: () => {}, removeEventListener: () => {} }));
    const view = render(<Body open={false} />);
    view.rerender(<Body open />);
    expect(body()!.getAttribute('style')).toBe('display: flow-root;');
    view.rerender(<Body open={false} />);
    expect(body()).toBeNull();
    expect(starts).toEqual([]);
  });
});

describe('reduced motion turning on mid-motion', () => {
  function switchable() {
    const listeners = new Set<() => void>();
    const query = {
      matches: false,
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    };
    vi.stubGlobal('matchMedia', () => query);
    return (matches: boolean) => {
      query.matches = matches;
      act(() => listeners.forEach((listener) => listener()));
    };
  }

  it('ends a closing at once, its content gone for good', () => {
    const reduce = switchable();
    const view = render(<Body open />);
    view.rerender(<Body open={false} />);
    expect(body()).not.toBeNull();
    reduce(true);
    expect(body()).toBeNull();
    act(() => vi.advanceTimersByTime(0));
    reduce(false);
    expect(body()).toBeNull();
  });
});

describe('useDisclosureMotion', () => {
  // tech debt (L228): StrictMode (the dev servers) unmounts and remounts every effect once, clearing the motion's timer;
  // the re-run layout effect arms it again, so the row still moves and then rests at its own height
  describe('under StrictMode', () => {
    function Appearing() {
      const { ref } = useDisclosureMotion<HTMLDivElement>(true, { appear: true });
      return <div ref={ref} data-testid="body" />;
    }

    it('a row that mounts in its opening motion runs it, then rests with no inline height or overflow', () => {
      render(
        <StrictMode>
          <Appearing />
        </StrictMode>,
      );
      expect(starts).toHaveLength(1);
      expect(body()!.style.height).toBe(`${CONTENT_PX}px`);
      expect(body()!.style.transition).toContain('height 300ms');
      act(() => vi.advanceTimersByTime(300));
      expect(body()!.getAttribute('style')).toBeNull();
    });
  });
});
