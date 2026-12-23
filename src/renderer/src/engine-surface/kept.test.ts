// The drawings kept for sessions at rest (kept.ts): what is worth keeping, and that they stay within their bound.
import { describe, expect, it } from 'vitest';
import { KeptDrawings, pressNodes, worthKeeping } from './kept';
import type { SiteAnswer } from './registry';

const answer = (text: string): SiteAnswer => ({ tree: { type: 'Text', props: {}, children: [text] }, hooked: true, props: {}, rewritten: false });
const kept = (length: number) => ({ answer: answer('x'.repeat(length)), viewport: undefined });

describe('kept drawings', () => {
  it('lets the oldest transcript marks go first, then the oldest places, and never passes its bound', () => {
    const drawings = new KeptDrawings(11_000);
    expect(drawings.keep('band', kept(3000), false)).toEqual([]);
    expect(drawings.keep('row1', kept(2000), true)).toEqual([]);
    expect(drawings.keep('row2', kept(2000), true)).toEqual([]);
    expect(drawings.keep('pane', kept(5000), false)).toEqual(['row1', 'row2']);
    expect(drawings.keep('pane2', kept(4000), false)).toEqual(['band']);
    expect([drawings.get('pane'), drawings.get('pane2')].every(Boolean)).toBe(true);
    drawings.keep('pane', kept(10), false); // the same place again: once, at its new size
    expect(drawings.keep('row3', kept(5000), true)).toEqual([]);
  });

  it('keeps what shows something of a mod’s, and nothing of a failure or of MAWS’s own drawing', () => {
    expect(worthKeeping(answer('hi'))).toBe(true);
    expect(worthKeeping({ ...answer(''), tree: { type: 'engine', ref: 0 }, rewritten: true })).toBe(true);
    expect(worthKeeping({ ...answer(''), tree: { type: 'engine', ref: 0 } })).toBe(false);
    expect(worthKeeping({ ...answer('hi'), hooked: false })).toBe(false);
    expect(worthKeeping({ ...answer(''), tree: null, failed: 'timed out' })).toBe(false);
  });

  it('finds every element a person can act on, a button’s own children among them', () => {
    const press = { plugin: 'p', handle: 1 };
    const tree = { type: 'Box', props: {}, children: [{ type: 'Button', props: { key: 'a', label: 'A' }, press, children: [{ type: 'Text', props: {}, children: ['x'] }] }, { type: 'Markdown', props: { text: 't' } }, { type: 'Input', props: { key: 'b' }, press }] };
    expect(pressNodes(tree).map((node) => node.props.key)).toEqual(['a', 'b']);
  });
});
