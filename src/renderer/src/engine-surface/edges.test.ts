// Mod client repair, U4: which side of a transcript row a mod's own drawing stands at, over MAWS's own drawing in it.
import { describe, expect, it } from 'vitest';
import { modEdges } from './edges';
import type { StyleProps, SurfaceNode } from './tree';

const native: SurfaceNode = { type: 'engine', ref: 0 };
const mark: SurfaceNode = { type: 'Text', props: {}, children: ['mark'] };
const box = (props: StyleProps, ...children: SurfaceNode[]): SurfaceNode => ({ type: 'Box', props, children });
const column = (...children: SurfaceNode[]) => box({ flexDirection: 'column' }, ...children);
const edges = (tree: SurfaceNode | null) => Object.keys(modEdges(tree)).map((name) => name.replace('data-mod-', '')).join(' ');

describe('the edges of a row a mod drew on', () => {
  it('are the mod’s where its line is the last thing there', () => {
    expect(edges(column(native, mark))).toBe('foot');
    expect(edges(column(mark, native))).toBe('head');
    expect(edges(column(mark, native, mark))).toBe('head foot');
    expect(edges(box({ flexDirection: 'column-reverse' }, native, mark))).toBe('head');
    expect(edges(column(column(native, mark), box({ marginTop: 1 })))).toBe('foot'); // an empty Box after it is nothing
  });

  it('are the mod’s on both sides where it stands beside MAWS’s drawing, frames it or takes its place', () => {
    expect(edges(box({}, native, mark))).toBe('head foot');
    expect(edges(box({ borderStyle: 'round' }, native))).toBe('head foot');
    expect(edges(column(mark))).toBe('head foot');
  });

  it('are MAWS’s own where the mod drew nothing there', () => {
    expect(edges(null)).toBe('');
    expect(edges(native)).toBe('');
    expect(edges(box({ paddingLeft: 2 }, native))).toBe('');
    expect(edges(box({}))).toBe('');
    // a mark laid over the drawing takes no room, but at its foot it is where the actions stand
    expect(edges(box({}, native, box({ position: 'absolute', top: 0, right: 0 }, mark)))).toBe('');
    expect(edges(box({}, native, box({ position: 'absolute', bottom: 0, right: 0 }, mark)))).toBe('foot');
  });
});
