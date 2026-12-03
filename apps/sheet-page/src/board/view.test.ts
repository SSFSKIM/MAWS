// The page's kept view (the Task Board's B6, M4; docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md
// §27, W17): one value under the page's prefix holding each tab's class and sort and nothing the board sent, read back
// as the default view where it cannot be read, and gone at the person's Unpair with every key of the prefix.
import { describe, expect, it } from 'vitest';
import { DEFAULT_BOARD_VIEW, type BoardView } from '@shared/task-board/view';
import { forgetEverything, STORAGE_PREFIX } from '../credential';
import { BOARD_VIEW_KEY, keepView, readKeptView } from './view';

// A Storage over a Map, as the browser's own behaves for these calls
function memoryStorage(): Storage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  };
}

const CHOSEN: BoardView = { open: { filters: { project: 'quayside', class: 'needed', tag: 'keys' }, sort: 'newest' }, closed: { filters: { project: 'harbour', class: 'blocking', tag: 'fare' }, sort: 'oldest' } };

describe('the page’s kept view (W17)', () => {
  it('is one key under the page’s prefix, of no memory kind', () => {
    expect(BOARD_VIEW_KEY).toBe('maws.sheet.board-view');
    expect(BOARD_VIEW_KEY.startsWith(STORAGE_PREFIX)).toBe(true);
  });

  it('holds a version, each tab’s class and sort, and no project, tag, id or text the board sent', () => {
    const storage = memoryStorage();
    keepView(CHOSEN, storage);
    expect([...storage.map.keys()]).toEqual([BOARD_VIEW_KEY]);
    expect(JSON.parse(storage.getItem(BOARD_VIEW_KEY)!)).toEqual({ version: 1, open: { class: 'needed', sort: 'newest' }, closed: { class: 'blocking', sort: 'oldest' } });
    for (const sent of ['quayside', 'harbour', 'keys', 'fare']) expect(storage.getItem(BOARD_VIEW_KEY)).not.toContain(sent);
  });

  it('reads back each tab’s class and sort, its project and tag filters empty', () => {
    const storage = memoryStorage();
    keepView(CHOSEN, storage);
    expect(readKeptView(storage)).toEqual({ open: { filters: { project: null, class: 'needed', tag: null }, sort: 'newest' }, closed: { filters: { project: null, class: 'blocking', tag: null }, sort: 'oldest' } });
  });

  it('reads nothing kept, a value that is not JSON and a value of another shape as the default view, with no error', () => {
    const storage = memoryStorage();
    expect(readKeptView(storage)).toEqual(DEFAULT_BOARD_VIEW);
    for (const text of ['{', 'null', '"newest"', JSON.stringify({ version: 2, open: { class: null, sort: 'board' }, closed: { class: null, sort: 'closed' } })]) {
      storage.setItem(BOARD_VIEW_KEY, text);
      expect(readKeptView(storage), text).toEqual(DEFAULT_BOARD_VIEW);
    }
  });

  it('a storage that refuses to read or to write leaves the default view and the page as it was', () => {
    const refusing = { ...memoryStorage(), getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
    expect(readKeptView(refusing)).toEqual(DEFAULT_BOARD_VIEW);
    expect(() => keepView(CHOSEN, refusing)).not.toThrow();
    expect(readKeptView(null), 'no storage at all').toEqual(DEFAULT_BOARD_VIEW);
  });

  it('a browser whose storage itself is denied, its getter throwing, leaves the default view and the page as it was', () => {
    const own = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new DOMException('denied', 'SecurityError'); } });
    try {
      expect(readKeptView()).toEqual(DEFAULT_BOARD_VIEW);
      expect(() => keepView(CHOSEN)).not.toThrow();
    } finally {
      if (own) Object.defineProperty(globalThis, 'localStorage', own);
      else delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });

  it('is gone at the person’s Unpair, with every key of the page’s prefix', () => {
    const storage = memoryStorage();
    keepView(CHOSEN, storage);
    storage.setItem('elsewhere.kept', '1');
    forgetEverything(storage);
    expect([...storage.map.keys()]).toEqual(['elsewhere.kept']);
  });
});
