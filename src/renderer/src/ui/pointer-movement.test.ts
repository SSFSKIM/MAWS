// The pointer's movements (board 939): one tracker per document, whichever copy of the module reads it.
import { afterEach, expect, it, vi } from 'vitest';
import { pointerMoved } from './pointer-movement';

afterEach(() => vi.restoreAllMocks());

const moveAt = (x: number, y: number) => {
  const event = new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true });
  document.body.dispatchEvent(event);
  return event;
};

it('adds no second set of listeners when imported again (a suite’s vi.resetModules), and the copy reads the same movements', async () => {
  const add = vi.spyOn(document, 'addEventListener');
  vi.resetModules();
  const again = await import('./pointer-movement');
  expect(add).not.toHaveBeenCalled();
  const moved = moveAt(11, 12);
  expect([pointerMoved(moved), again.pointerMoved(moved)]).toEqual([true, true]);
  const still = moveAt(11, 12);
  expect([pointerMoved(still), again.pointerMoved(still)]).toEqual([false, false]);
});
