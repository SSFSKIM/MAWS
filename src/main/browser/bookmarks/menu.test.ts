// The bookmarks bar's native menus (cua board #90's spec, "The bar"): one builder for a folder's menu and the » menu, and
// the presenter that pops a built menu on a window or, under the e2e, records it as a tree of stable ids that `pick`
// chooses from by id path (bar.test.ts drives that seam).
import { describe, expect, it, vi } from 'vitest';
import type { BookmarkFolder, BookmarkNode, BookmarkTree } from '@shared/browser/bookmarks';
import { bookmarkMenu, NativeMenus, toNodes, toTemplate, type MenuSpec } from './menu';

let nextId = 1;
const url = (name: string): BookmarkNode => ({ kind: 'url', id: nextId++, name, url: `https://b.example/${name}`, addedAt: null });
const folder = (name: string, children: BookmarkNode[]): BookmarkFolder => ({ kind: 'folder', id: nextId++, name, children });

// The fixture's shape: A, B, F (F1, F2, G (G1)), N01 to N05; Other bookmarks: O1; Mobile bookmarks: empty.
function fixture(): BookmarkTree {
  nextId = 1;
  const bar = folder('Bookmarks bar', [url('A'), url('B'), folder('F', [url('F1'), url('F2'), folder('G', [url('G1')])]), ...['N01', 'N02', 'N03', 'N04', 'N05'].map(url)]);
  return { bar, other: folder('Other bookmarks', [url('O1')]), mobile: folder('Mobile bookmarks', []) };
}
const idOf = (tree: BookmarkTree, name: string): number => {
  const walk = (nodes: BookmarkNode[]): number | null => {
    for (const node of nodes) {
      if (node.name === name) return node.id;
      if (node.kind === 'folder') {
        const found = walk(node.children);
        if (found !== null) return found;
      }
    }
    return null;
  };
  return walk([tree.bar, tree.other, tree.mobile])!;
};
const actions = () => ({ open: vi.fn(), openAll: vi.fn() });
// A built menu as labels: an item its label, a submenu `[label, items]`, a separator '—'.
type Shape = string | [string, Shape[]];
const shape = (items: MenuSpec[]): Shape[] => items.map((item) => ('separator' in item ? '—' : item.submenu ? [item.label, shape(item.submenu)] : item.label));

describe('bookmarkMenu: a folder', () => {
  it('lists the folder in Chrome\'s order, nested folders as submenus, and ends each level holding URLs with a separator and Open all (n)', () => {
    const tree = fixture();
    const menu = bookmarkMenu(tree, { kind: 'folder', nodeId: idOf(tree, 'F') }, actions())!;
    expect(shape(menu)).toEqual(['F1', 'F2', ['G', ['G1', '—', 'Open all (1)']], '—', 'Open all (2)']);
    expect(toNodes(menu)).toEqual([
      { id: `bookmark:${idOf(tree, 'F1')}`, label: 'F1' },
      { id: `bookmark:${idOf(tree, 'F2')}`, label: 'F2' },
      { id: `folder:${idOf(tree, 'G')}`, label: 'G', children: [{ id: `bookmark:${idOf(tree, 'G1')}`, label: 'G1' }, { separator: true }, { id: 'open-all', label: 'Open all (1)' }] },
      { separator: true },
      { id: 'open-all', label: 'Open all (2)' },
    ]);
  });

  it('shows an empty folder as one disabled line, a folder of folders without Open all, and an unnamed bookmark by its URL', () => {
    nextId = 100;
    const empty = folder('E', []);
    const ofFolders = folder('H', [empty]);
    const unnamed: BookmarkNode = { kind: 'url', id: nextId++, name: '', url: 'https://nameless.example/', addedAt: null };
    const tree: BookmarkTree = { bar: folder('Bookmarks bar', [ofFolders, folder('U', [unnamed])]), other: folder('Other bookmarks', []), mobile: folder('Mobile bookmarks', []) };
    expect(toNodes(bookmarkMenu(tree, { kind: 'folder', nodeId: empty.id }, actions())!)).toEqual([{ id: 'empty', label: '(empty)', enabled: false }]);
    expect(shape(bookmarkMenu(tree, { kind: 'folder', nodeId: ofFolders.id }, actions())!)).toEqual([['E', ['(empty)']]]);
    expect(shape(bookmarkMenu(tree, { kind: 'folder', nodeId: idOf(tree, 'U') }, actions())!)).toEqual(['https://nameless.example/', '—', 'Open all (1)']);
  });
});

describe('bookmarkMenu: the » overflow', () => {
  it('lists the bar from the first hidden chip, then after a separator the other roots that hold anything', () => {
    const tree = fixture();
    const menu = bookmarkMenu(tree, { kind: 'overflow', hiddenFrom: 5 }, actions())!;
    expect(shape(menu)).toEqual(['N03', 'N04', 'N05', '—', ['Other bookmarks', ['O1', '—', 'Open all (1)']]]);
    expect(toNodes(menu).at(-1)).toMatchObject({ id: 'root:other', label: 'Other bookmarks' });
  });
});

describe('NativeMenus: the presenter and its e2e seam', () => {
  const built = () => {
    const tree = fixture();
    const act = actions();
    return { act, menu: bookmarkMenu(tree, { kind: 'folder', nodeId: idOf(tree, 'F') }, act)! };
  };
  const at = { window: { id: 1 } as never, x: 10, y: 30 };

  it('pops the menu natively at the anchor, an Electron template with the same ids and clicks', () => {
    const { menu, act } = built();
    const popup = vi.fn();
    const menus = new NativeMenus({ e2e: false, popup });
    menus.present(menu, at);
    expect(popup).toHaveBeenCalledTimes(1);
    expect(popup.mock.calls[0]![1]).toBe(at);
    const template = popup.mock.calls[0]![0] as ReturnType<typeof toTemplate>;
    expect(template.map((item) => (item.type === 'separator' ? '—' : item.id))).toEqual(toNodes(menu).map((node) => ('id' in node ? node.id : '—')));
    expect(template[2]!.submenu).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'open-all', label: 'Open all (1)' })]));
    (template[4]!.click as () => void)();
    expect(act.openAll).toHaveBeenCalledTimes(1);
    expect(menus.seam.last()).toBeNull(); // only the e2e records
  });

  // UX wave U6b-5b (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5b-zoom.md, placement 3): the anchor arrives in the
  // window's CSS pixels and the menu is popped in window points. The Mac's numbers: the bookmarks folder's chip corner,
  // and where it should be handed.
  it.each([
    [0.8, { x: 332, y: 136 }, { x: 266, y: 109 }],
    [2, { x: 332, y: 136 }, { x: 664, y: 272 }],
  ])('at %s hands the point %o to the presenter as %o in window points, which the e2e records', (factor, point, points) => {
    const { menu } = built();
    const window = { id: 1 } as never;
    const popup = vi.fn();
    new NativeMenus({ e2e: false, popup, zoomOf: (win) => (win === window ? factor : 1) }).present(menu, { window, ...point });
    expect(popup.mock.calls[0]![1]).toEqual({ window, ...points });
    const recorded = new NativeMenus({ e2e: true, zoomOf: () => factor });
    recorded.present(menu, { window, ...point });
    expect(recorded.seam.at()).toEqual(points);
  });
});
