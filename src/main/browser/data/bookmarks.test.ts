// An imported profile's bookmarks (cua board #90's spec, "Storage"; index migration 7, the browser's own database since
// P5 O3-A): one row per node, keyed per partition, replaced whole at every sync, read back as the tree, matched for the
// address field, removed per partition and by the boot sweep. Its schema and its wait on the index are index.test.ts's.
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emptyBookmarkTree, type BookmarkFolder, type BookmarkNode, type BookmarkTree } from '@shared/browser/bookmarks';
import { browserDataFile, browserDataIn } from '../../../../test/support/browser-data';
import { tempDir } from '../../../../test/support/index-fixture';
import type { BrowserData } from './index';

const P = 'persist:maws-chrome-Default';
const W = 'persist:maws-chrome-Profile 1';

let next = 1000; // the decoder's placeholder ids, which the store never keeps
const u = (name: string, url: string, addedAt: number | null = 1_700_000_000_000): BookmarkNode => ({ kind: 'url', id: next++, name, url, addedAt });
const f = (name: string, children: BookmarkNode[]): BookmarkFolder => ({ kind: 'folder', id: next++, name, children });
const tree = (bar: BookmarkNode[], other: BookmarkNode[] = [], mobile: BookmarkNode[] = []): BookmarkTree => ({
  bar: f('Bookmarks bar', bar),
  other: f('Other bookmarks', other),
  mobile: f('Mobile bookmarks', mobile),
});
const SAMPLE = tree(
  [u('A', 'https://a.example/'), u('B', 'https://b.example/'), f('F', [u('F1', 'https://f1.example/'), u('F2', 'https://f2.example/'), f('G', [u('G1', 'https://g1.example/')])])],
  [u('O1', 'https://o1.example/', null)],
);

// The tree without ids, which `replace` reassigns.
type Shape = string | [string, Shape[]];
const shapeOf = (node: BookmarkNode): Shape => (node.kind === 'url' ? `${node.name} ${node.url} ${node.addedAt}` : [node.name, node.children.map(shapeOf)]);
const shapes = (t: BookmarkTree) => [shapeOf(t.bar), shapeOf(t.other), shapeOf(t.mobile)];
const ids = (t: BookmarkTree): number[] => {
  const all: number[] = [];
  const walk = (node: BookmarkNode) => {
    all.push(node.id);
    if (node.kind === 'folder') node.children.forEach(walk);
  };
  [t.bar, t.other, t.mobile].forEach(walk);
  return all;
};

describe('BrowserBookmarksStore', () => {
  let dir: ReturnType<typeof tempDir>;
  let path: string;
  let data: BrowserData;
  const raw = <T,>(sql: string, ...params: (string | number)[]): T[] => {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return db.prepare(sql).all(...params) as T[];
    } finally {
      db.close();
    }
  };
  const rowsOf = (partition: string) => raw<{ n: number }>('SELECT count(*) AS n FROM browser_bookmarks WHERE partition = ?', partition)[0]!.n;

  beforeEach(() => {
    dir = tempDir();
    path = browserDataFile(dir.path);
    data = browserDataIn(dir.path);
  });
  afterEach(() => {
    data.close();
    dir.dispose();
  });

  it('is idempotent: the same tree twice leaves the same rows and the same tree, with ids reassigned', () => {
    data.bookmarks.replace(P, SAMPLE);
    const first = data.bookmarks.tree(P);
    data.bookmarks.replace(P, SAMPLE);
    const second = data.bookmarks.tree(P);
    expect(shapes(second)).toEqual(shapes(first));
    expect(rowsOf(P)).toBe(11);
    expect(new Set(ids(second)).size).toBe(ids(second).length);
    expect(ids(second).some((id) => ids(first).includes(id))).toBe(false); // ids are stable only until the next sync
    expect(ids(second).some((id) => id >= 1000)).toBe(false); // never the decoder's placeholders
  });

  it('keeps partitions apart: replacing or removing one leaves the other', () => {
    data.bookmarks.replace(P, SAMPLE);
    data.bookmarks.replace(W, tree([u('W1', 'https://w1.example/')]));
    expect(shapeOf(data.bookmarks.tree(W).bar)).toEqual(['Bookmarks bar', ['W1 https://w1.example/ 1700000000000']]);
    data.bookmarks.replace(P, tree([u('A2', 'https://a.example/')]));
    expect(shapeOf(data.bookmarks.tree(W).bar)).toEqual(['Bookmarks bar', ['W1 https://w1.example/ 1700000000000']]);
    data.bookmarks.removePartition(P);
    expect(rowsOf(P)).toBe(0);
    expect(data.bookmarks.tree(P)).toEqual(emptyBookmarkTree());
    expect(rowsOf(W)).toBe(4);
  });

  it('replaces in one transaction: a tree that fails part-way leaves the previous rows', () => {
    data.bookmarks.replace(P, SAMPLE);
    const broken = tree([u('ok', 'https://ok.example/'), { kind: 'url', id: 1, name: null as unknown as string, url: 'https://bad.example/', addedAt: null }]); // name's NOT NULL fails
    expect(() => data.bookmarks.replace(P, broken)).toThrow();
    expect(shapes(data.bookmarks.tree(P))).toEqual(shapes(SAMPLE));
  });

  it('suggests URL bookmarks whose name or URL holds the query, in document order, each URL once', () => {
    data.bookmarks.replace(P, tree([u('Alpha', 'https://alpha.example/'), f('F', [u('Fun', 'https://fun.example/'), u('Alpha again', 'https://alpha.example/')])], [u('fan', 'https://x.example/f')]));
    data.bookmarks.replace(W, tree([u('Fun', 'https://fun.example/')]));
    expect(data.bookmarks.suggest(P, 'f', 8)).toEqual([
      { url: 'https://fun.example/', title: 'Fun' },
      { url: 'https://x.example/f', title: 'fan' },
    ]);
    expect(data.bookmarks.suggest(P, 'ALPHA', 8)).toEqual([{ url: 'https://alpha.example/', title: 'Alpha' }]);
    expect(data.bookmarks.suggest(P, 'example', 2)).toHaveLength(2);
    expect(data.bookmarks.suggest(P, '%', 8)).toEqual([]); // LIKE's wildcards are text
    expect(data.bookmarks.suggest(P, '', 8)).toEqual([]); // an empty field suggests history only
  });

  // cua #90 M1b: Chrome's omnibox ranks a title match over a URL match; a URL's random path must not crowd out the
  // bookmark whose name the person typed (the field shows at most 3)
  it('ranks a name that starts with the query, then a name that holds it, then a URL that holds it, each in document order', () => {
    data.bookmarks.replace(P, tree([u('A', 'https://a.example/x-f1'), u('B', 'https://b.example/'), u('Of1', 'https://c.example/'), u('F1', 'https://d.example/'), u('f1 again', 'https://e.example/')]));
    expect(data.bookmarks.suggest(P, 'f1', 3).map(({ title }) => title)).toEqual(['F1', 'f1 again', 'Of1']);
    expect(data.bookmarks.suggest(P, 'f1', 8).map(({ title }) => title)).toEqual(['F1', 'f1 again', 'Of1', 'A']);
  });

  it('the boot sweep removes every partition it is not given', () => {
    data.bookmarks.replace(P, SAMPLE);
    data.bookmarks.replace(W, tree([u('W1', 'https://w1.example/')]));
    expect(data.bookmarks.removeExcept([W])).toBe(11);
    expect(rowsOf(P)).toBe(0);
    expect(rowsOf(W)).toBe(4);
    expect(data.bookmarks.removeExcept([])).toBe(4);
  });
});
