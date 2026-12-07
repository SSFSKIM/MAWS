// `browser.bookmarks.*`'s handlers (cua board #90's spec, Interfaces "IPC"): the partition's tree, empty when the index
// fails.
import { describe, expect, it, vi } from 'vitest';
import { emptyBookmarkTree, type BookmarkTree } from '@shared/browser/bookmarks';
import type { CommandName } from '@shared/ipc/schema';
import { registerBookmarkHandlers } from './register';

const P = 'persist:maws-chrome-Default';
const TREE: BookmarkTree = {
  ...emptyBookmarkTree(),
  bar: { kind: 'folder', id: 1, name: 'Bookmarks bar', children: [{ kind: 'url', id: 2, name: 'A', url: 'https://a.example/', addedAt: 1_700_000_000_000 }] },
};

function setup() {
  const handlers = new Map<CommandName, (input: unknown) => unknown>();
  const store = { tree: vi.fn((): BookmarkTree => TREE) };
  const sync = { sync: vi.fn(async () => ({ syncedAt: '2026-10-08T12:00:00.000Z', count: 1 })) };
  registerBookmarkHandlers({ store, sync, env: {}, register: (name, handler) => void handlers.set(name, handler as (input: unknown) => unknown) });
  return { store, sync, call: (name: CommandName, input: unknown) => handlers.get(name)!(input) };
}

describe('browser.bookmarks.* handlers', () => {
  it('answers empty roots when the index fails, logging its code only', () => {
    const { call, store } = setup();
    store.tree.mockImplementation(() => {
      throw Object.assign(new Error('database disk image is malformed https://a.example/'), { code: 'ERR_SQLITE_ERROR' });
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(call('browser.bookmarks.tree', { partition: P })).toEqual({ tree: emptyBookmarkTree() });
      expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(['[browser-import] error bookmarks_tree ERR_SQLITE_ERROR']);
    } finally {
      warn.mockRestore();
    }
  });
});
