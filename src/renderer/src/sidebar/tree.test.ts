import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { neighbourOf, treeCommand, type TreeNode } from './tree';

const row = (name: string, parent: string): TreeNode => ({ id: `s:${name}`, kind: 'row', session: name as AppSessionId, parent });
const nodes: TreeNode[] = [
  { id: 'list:attention', kind: 'head', expanded: true, parent: null },
  row('a', 'list:attention'),
  row('b', 'list:attention'),
  { id: 'list:working', kind: 'head', expanded: true, parent: null },
  row('c', 'list:working'),
  row('thread', 's:c'),
  { id: 'more:working', kind: 'more', parent: 'list:working' },
  { id: 'list:completed', kind: 'head', expanded: false, parent: null },
];
const press = (id: string, key: string) => treeCommand(nodes, id, key);

describe('the keys', () => {
  it('walk headings and rows in one order, to the ends and no further', () => {
    expect(press('s:b', 'ArrowDown')).toEqual({ kind: 'focus', id: 'list:working' });
    expect(press('list:working', 'ArrowUp')).toEqual({ kind: 'focus', id: 's:b' });
    expect(press('list:completed', 'ArrowDown')).toBeNull();
    expect(press('s:b', 'Home')).toEqual({ kind: 'focus', id: 'list:attention' });
    expect(press('s:b', 'End')).toEqual({ kind: 'focus', id: 'list:completed' });
  });

  it('stay on an open heading that holds nothing: what follows it is beside it', () => {
    const empty: TreeNode[] = [{ id: 'list:attention', kind: 'head', expanded: true, parent: null }, { id: 'list:working', kind: 'head', expanded: false, parent: null }];
    expect(treeCommand(empty, 'list:attention', 'ArrowRight')).toBeNull();
  });

  it('open and close a heading, step into it and out of a row', () => {
    expect(press('list:completed', 'ArrowRight')).toEqual({ kind: 'toggle', id: 'list:completed' });
    expect(press('list:working', 'ArrowRight')).toEqual({ kind: 'focus', id: 's:c' });
    expect(press('list:working', 'ArrowLeft')).toEqual({ kind: 'toggle', id: 'list:working' });
    expect(press('list:completed', 'ArrowLeft')).toBeNull();
    expect(press('s:thread', 'ArrowLeft')).toEqual({ kind: 'focus', id: 's:c' });
    for (const key of ['Enter', ' ']) {
      expect(press('list:working', key)).toEqual({ kind: 'toggle', id: 'list:working' });
      expect(press('more:working', key)).toEqual({ kind: 'more', id: 'more:working' });
      expect(press('s:a', key), 'a row answers its own').toBeNull();
    }
  });
});

describe('where the keyboard goes when its item leaves', () => {
  const without = (...ids: string[]) => nodes.filter((node) => !ids.includes(node.id));

  it('goes to the next row of the list, then the one before it, then on', () => {
    expect(neighbourOf(nodes, without('s:a'), 's:a')).toBe('s:b');
    expect(neighbourOf(nodes, without('s:b'), 's:b')).toBe('s:a');
    expect(neighbourOf(nodes, without('s:a', 's:b'), 's:b')).toBe('list:working');
  });

  it('counts the item itself as gone though it stands elsewhere, and answers null with nothing left', () => {
    expect(neighbourOf(nodes, nodes, 's:a')).toBe('s:b');
    expect(neighbourOf(nodes, [], 's:a')).toBeNull();
  });
});
