import { EventEmitter } from 'node:events';
import type { WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { clientOf, clientOfId, pageOf } from './clients';

// A fake page: Electron's WebContents is an EventEmitter with an id; `destroy` stands for the window closing.
let nextId = 100;
function fakePage() {
  const emitter = new EventEmitter() as EventEmitter & { id: number; destroyed: boolean; isDestroyed(): boolean };
  emitter.id = nextId++;
  emitter.destroyed = false;
  emitter.isDestroyed = () => emitter.destroyed;
  const contents = emitter as unknown as WebContents;
  return {
    contents,
    destroy() {
      emitter.destroyed = true;
      emitter.emit('destroyed');
    },
    crash: () => emitter.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 }),
    navigate: (details: { isMainFrame: boolean; isSameDocument: boolean }) => emitter.emit('did-start-navigation', details),
  };
}

describe('clientOf: one ClientRef per page instance', () => {
  // P5 O3-D M5b: the id mawsd's client port names back resolves to the live instance, and to nothing once it ended
  it('finds the live instance by its id, and none once it ended', () => {
    const page = fakePage();
    const client = clientOf(page.contents);
    expect(clientOfId(client.id)).toBe(client);
    page.navigate({ isMainFrame: true, isSameDocument: false });
    expect(clientOfId(client.id)).toBeNull();
    expect(clientOfId('page:0.0')).toBeNull();
  });

  it.each([
    ['a destroy', (page: ReturnType<typeof fakePage>) => page.destroy()],
    ['a renderer crash', (page: ReturnType<typeof fakePage>) => page.crash()],
    ['a main-frame cross-document navigation', (page: ReturnType<typeof fakePage>) => page.navigate({ isMainFrame: true, isSameDocument: false })],
  ])('ends exactly once on %s, and pageOf answers null after', (_label, end) => {
    const page = fakePage();
    const client = clientOf(page.contents);
    const gone = vi.fn();
    client.onGone(gone);
    end(page);
    end(page);
    expect(gone).toHaveBeenCalledTimes(1);
    expect(pageOf(client)).toBeNull();
  });

  it('is not ended by a subframe navigation or a same-document navigation', () => {
    const page = fakePage();
    const client = clientOf(page.contents);
    const gone = vi.fn();
    client.onGone(gone);
    page.navigate({ isMainFrame: false, isSameDocument: false });
    page.navigate({ isMainFrame: true, isSameDocument: true });
    expect(gone).not.toHaveBeenCalled();
    expect(clientOf(page.contents)).toBe(client);
    expect(pageOf(client)).toBe(page.contents);
  });

  it('answers a destroyed page with a ref that is already gone', () => {
    const page = fakePage();
    page.destroy();
    const client = clientOf(page.contents);
    const gone = vi.fn();
    client.onGone(gone);
    expect(gone).toHaveBeenCalledTimes(1);
    expect(pageOf(client)).toBeNull();
  });
});
