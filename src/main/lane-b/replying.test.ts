// RW10 G3: what main follows for a reply field, and for how long.
import { describe, expect, it, vi } from 'vitest';
import type { ClientRef } from '@shared/ipc/client';
import { createReplying } from './replying';

function page(id: string) {
  const gone = new Set<() => void>();
  const client = { id, onGone: (listener: () => void) => (gone.add(listener), () => void gone.delete(listener)) } as unknown as ClientRef;
  return { client, close: () => gone.forEach((listener) => listener()) };
}

describe('the sessions replied to', () => {
  it('are what each window names now, let go with the window', () => {
    const moved = vi.fn();
    const replying = createReplying(moved);
    const one = page('one');
    replying.set(one.client, ['m/a']);
    replying.set(one.client, ['m/a']);
    expect([replying.now(), moved.mock.calls.length]).toEqual([['m/a'], 1]);
    replying.set(one.client, ['m/b']);
    expect(replying.now()).toEqual(['m/b']);
    one.close();
    expect([replying.now(), moved.mock.calls.length]).toEqual([[], 3]);
  });
  it('are two at most, the newest written to, however many windows there are', () => {
    const replying = createReplying(() => {});
    const [one, two, three] = [page('one'), page('two'), page('three')];
    replying.set(one.client, ['m/a']);
    replying.set(two.client, ['m/b', 'm/c']);
    expect(replying.now()).toEqual(['m/c', 'm/b']);
    replying.set(three.client, ['m/d']);
    expect(replying.now()).toEqual(['m/d', 'm/c']);
    replying.set(one.client, ['m/a', 'm/e']);
    expect(replying.now()).toEqual(['m/e', 'm/a']);
  });
});
