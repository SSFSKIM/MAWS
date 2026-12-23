// The table a live drawing's tree is held to (the mod client repair's U5).
import { describe, expect, it } from 'vitest';
import { CLIENT_LIMITS, parseClientTree } from './client-tree';

const read = (tree: unknown) => parseClientTree(JSON.stringify(tree), 'board');
const nest = (levels: number): unknown => (levels === 0 ? 'deep' : { type: 'Box', children: [nest(levels - 1)] });

describe('parseClientTree', () => {
  it('gives each control the frame’s number for its handler under the plugin MAWS knows, whatever the tree says', () => {
    const drawn = read({ type: 'Box', props: { flexDirection: 'column' }, press: { plugin: 'other', handle: 1 }, children: [
      'plain',
      { type: 'Button', props: { key: 'add', label: 'Add one' }, held: 4, press: { plugin: 'other', handle: 9 }, plugin: 'other' },
      { type: 'Input', props: { key: 'name', label: 'Name', value: '' }, held: 5 },
    ] })!;
    expect(drawn.handles).toEqual([4, 5]);
    const controls = (drawn.tree as { children: { press?: unknown }[] }).children;
    expect(controls.map((child) => (typeof child === 'string' ? child : child.press))).toEqual(['plain', { plugin: 'board', handle: 4 }, { plugin: 'board', handle: 5 }]);
  });

  it('refuses the whole of a tree that leaves the table', () => {
    const around = (node: unknown) => read({ type: 'Box', children: ['fine', node] });
    expect(around({ type: 'Text', children: ['fine'] })).not.toBeNull();
    for (const node of [
      { type: 'engine', ref: 0 },
      { type: 'Client', props: { key: 'a', module: 'b' }, client: { plugin: 'other' } },
      { type: 'Image', props: { source: 'https://example.com/a.png' } },
      { type: 'Raster', props: {} }, { type: 'Progress', props: {} }, { type: 'div', children: [] }, { type: 'script', children: ['1'] }, { type: 1 }, 3, null, [],
      { type: 'Button', props: { key: 'a', label: 'b' } },
      { type: 'Button', props: { key: 'a', label: 'b' }, press: { plugin: 'board', handle: 1 } },
      { type: 'Select', props: { key: 'a', options: [] }, held: '4' },
    ]) expect(around(node), JSON.stringify(node)).toBeNull();
    expect(parseClientTree('{"type":"Box"', 'board')).toBeNull();
  });

  it('draws up to the engine’s bounds and refuses past them', () => {
    expect(read(nest(CLIENT_LIMITS.depth + 1))).not.toBeNull();
    expect(read(nest(CLIENT_LIMITS.depth + 2))).toBeNull();
    const many = (count: number) => ({ type: 'Box', children: Array.from({ length: count }, () => ({ type: 'Box' })) });
    expect(JSON.stringify(many(5_000)).length).toBeLessThanOrEqual(CLIENT_LIMITS.chars);
    expect(read(many(5_000))).not.toBeNull();
    expect(read({ type: 'Box', children: [{ type: 'Text', children: ['x'.repeat(CLIENT_LIMITS.chars)] }] })).toBeNull();
  });
});
