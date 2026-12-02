// UX wave U3b, landing 2 (M10; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 31,
// Interfaces §K's marks): a mounted row's matches marked in its scopes' drawn text, by the walk and the fold the count
// used, in two named highlights (every match; the current one). The marks follow the drawing: a scope that appears under
// the row (a mod's answer that leaves MAWS's drawing) is marked, and a scope whose nodes change (a code block's
// highlighting arriving late) is marked again. `CSS.highlights` does not exist here: the registry is a fake.
import { afterEach, describe, expect, it } from 'vitest';
import { fold } from '../../model/find';
import type { FindMatch } from './controller';
import { MARK, MARK_CURRENT, registerRowMarks, type MarkRegistry } from './marks';
import { FIND_PART } from './scope';
import { drawnText } from './test-support';

function registry() {
  const sets = new Map<string, Set<Range>>([[MARK, new Set()], [MARK_CURRENT, new Set()]]);
  const fake: MarkRegistry = {
    add: (name, range) => void sets.get(name)!.add(range),
    remove: (name, range) => void sets.get(name)!.delete(range),
  };
  return { fake, marked: (name: string) => [...sets.get(name)!].map(drawnText), size: (name: string) => sets.get(name)!.size };
}

const rows: HTMLElement[] = [];
afterEach(() => rows.splice(0).forEach((row) => row.remove()));
function row(html: string): HTMLElement {
  const element = document.body.appendChild(document.createElement('div'));
  element.innerHTML = html;
  rows.push(element);
  return element;
}
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0)); // a MutationObserver's records are delivered
const match = (scope: string, start: number, end: number, current = false): FindMatch => ({ scope, start, end, current });
const q = (query: string) => fold(query).folded;

describe('registerRowMarks', () => {
  it('in a closed report head, which draws only its message, marks each shown match by its place in that drawing (the confirming review)', () => {
    // the open text: “Checking the gauge.” then the message “Mind the gauge.”; closed, the message alone
    const element = row(`<div ${FIND_PART}="text"><p>Mind the gauge.</p></div>`);
    const r = registry();
    registerRowMarks(element, [{ ...match('text', 13, 18), closed: null }, { ...match('text', 29, 34, true), closed: 0 }], q('gauge'), r.fake);
    expect(r.marked(MARK_CURRENT)).toEqual(['gauge']);
    expect(r.size(MARK)).toBe(0);
  });

  it('marks each match of each scope, the current one in its own highlight', () => {
    const element = row(`<p ${FIND_PART}="text">The offset, an <code>offset</code> and offsets</p><div ${FIND_PART}="line:c1">read offset.ts</div>`);
    const r = registry();
    registerRowMarks(element, [match('text', 4, 10), match('text', 15, 21, true), match('text', 26, 32), match('line:c1', 5, 11)], q('offset'), r.fake);
    expect(r.marked(MARK)).toEqual(['offset', 'offset', 'offset']);
    expect(r.marked(MARK_CURRENT)).toEqual(['offset']);
    expect(r.size(MARK) + r.size(MARK_CURRENT)).toBe(4);
  });

  it('marks nothing and watches nothing for a row with no match', async () => {
    const element = row(`<p ${FIND_PART}="text">offset</p>`);
    const r = registry();
    const dispose = registerRowMarks(element, [], q('offset'), r.fake);
    element.querySelector('p')!.textContent = 'offset offset';
    await settled();
    expect(r.size(MARK)).toBe(0);
    dispose();
  });

  it('marks a scope that appears under the row once a mod’s answer leaves MAWS’s drawing', async () => {
    const element = row('<p>offset</p>'); // drawn by a mod: no scope
    const r = registry();
    const dispose = registerRowMarks(element, [match('text', 0, 6, true)], q('offset'), r.fake);
    expect(r.size(MARK_CURRENT)).toBe(0);
    element.querySelector('p')!.setAttribute(FIND_PART, 'text');
    await settled();
    expect(r.marked(MARK_CURRENT)).toEqual(['offset']);
    element.innerHTML = '<p>offset</p>'; // and a rewritten drawing takes it away again
    await settled();
    expect(r.size(MARK_CURRENT)).toBe(0);
    dispose();
  });

  it('marks again when a scope’s nodes change, its old ranges let go', async () => {
    const element = row(`<pre ${FIND_PART}="text"><code>const offset = 1;</code></pre>`);
    const r = registry();
    const dispose = registerRowMarks(element, [match('text', 6, 12)], q('offset'), r.fake);
    const before = [...r.marked(MARK)];
    element.querySelector('code')!.innerHTML = '<span>const</span> <span>offset</span> = 1;'; // the highlighted body: the same text
    await settled();
    expect(before).toEqual(['offset']);
    expect(r.size(MARK)).toBe(1);
    expect(r.marked(MARK)).toEqual(['offset']);
    dispose();
  });

  it('lets every mark go, and stops watching, when disposed', async () => {
    const element = row(`<p ${FIND_PART}="text">offset and offset</p>`);
    const r = registry();
    const dispose = registerRowMarks(element, [match('text', 0, 6), match('text', 11, 17, true)], q('offset'), r.fake);
    dispose();
    expect(r.size(MARK) + r.size(MARK_CURRENT)).toBe(0);
    element.querySelector('p')!.textContent = 'offset offset';
    await settled();
    expect(r.size(MARK) + r.size(MARK_CURRENT)).toBe(0);
  });

  it('marks no more ranges than the drawing holds where it changed under the count', () => {
    const element = row(`<p ${FIND_PART}="text">offset</p>`);
    const r = registry();
    registerRowMarks(element, [match('text', 0, 6), match('text', 7, 13, true)], q('offset'), r.fake);
    expect(r.marked(MARK)).toEqual(['offset']);
    expect(r.size(MARK_CURRENT)).toBe(0);
  });
});
