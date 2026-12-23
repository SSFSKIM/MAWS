// P3-C M2 (docs/doperpowers/plans/2026-10-12-p3-c-presentations.md, D2, D8): the deck model. S6's round trip (IR → Y.Doc
// → IR → file equals the canonical file) over the whole corpus, the read rules and the repair, the
// z-order writers and duplication.
import { describe, expect, it } from 'vitest';
import { applyV1, diffV1, newDoc, stateVector, transact, type Doc } from '../yjs';
import * as Y from '../yjs/slides';
import { CORPUS } from './fixtures/corpus';
import type { SlideIR } from './ir';
import { deckFiles, duplicateElements, importSlide, readFlat, readSlide, repair, writeDeckKeys, zOrder } from './model';
import { FLOW_LAYER } from './order';
import { loadSlide } from './parse';
import { serializeSlide } from './serialize';

const load = (html: string): SlideIR => {
  const l = loadSlide(html);
  if (!l.ok) throw new Error(l.held.reasons.join('; '));
  return l.slide;
};
const sync = (to: Doc, from: Doc) => applyV1(to, diffV1(from, stateVector(to)));
const ids = (doc: Doc, slide = 's1') => readSlide(doc, slide).children.map((c) => c.id);

const SLIDE = `<section id="s1" style="background:#ffffff; padding:128px">
  <div id="bg" style="position:absolute; left:0px; top:0px; width:1920px; height:1080px; background:#eeeeee"></div>
  <h2 id="title" style="font-size:64px">Title</h2>
  <p id="body">Body</p>
  <div id="g1" style="position:relative; display:flex; gap:8px"><p id="in1">One</p><p id="in2">Two</p></div>
  <p id="e1" style="position:absolute; left:100px; top:300px; width:400px">One</p>
  <p id="e2" style="position:absolute; left:600px; top:300px; width:400px">Two</p>
  <table id="t"><tr id="r1"><th>A</th><th>B</th></tr><tr id="r2"><td>1</td><td>2</td></tr></table>
</section>`;
function deckOf(...slides: string[]): Doc {
  const doc = newDoc();
  transact(doc, () => {
    const irs = slides.map(load);
    writeDeckKeys(doc, { v: 4, title: 'T', order: irs.map((s) => s.id), faces: { lora: { family: 'Lora', src: 'assets/lora.woff2' } }, dsOverrides: { '--ds-color-bg': '#000000' } });
    irs.forEach((ir, i) => importSlide(doc, ir, `a${i}`));
  });
  return doc;
}

describe('the model: S6’s round trip', () => {
  it.each(CORPUS.map((c) => [c.name, c.html]))('%s: IR → Y.Doc → IR → file equals the canonical file', (_, html) => {
    const ir = load(html);
    const canonical = serializeSlide(ir);
    const doc = newDoc();
    transact(doc, () => importSlide(doc, ir, 'a0'));
    expect(serializeSlide(readSlide(doc, ir.id))).toBe(canonical);
    // and through a second replica's sync
    const replica = newDoc();
    sync(replica, doc);
    expect(serializeSlide(readSlide(replica, ir.id))).toBe(canonical);
  });
});

describe('the model: read rules and the repair', () => {
  it('reads an orphan at the section and a cycle’s smallest id at the section; the repair writes those and equal keys once', () => {
    const doc = deckOf(SLIDE);
    transact(doc, () => {
      Y.setElementKey(doc, 's1', 'in1', 'parent', 'gone');
      Y.setElementKey(doc, 's1', 'g1', 'parent', 'in2'); // not a container: the section
      Y.setElementKey(doc, 's1', 'e1', 'z', Y.elementScalars(doc, 's1', 'e2').z as string);
      Y.setSlideKey(doc, 's1', 'order', 'a0');
    });
    expect(ids(doc)).toContain('in1');
    const sv = stateVector(doc);
    // in1's and g1's parents (in2 holds no children), in1's flow key now equal to a section child's, e1/e2's equal z
    expect(repair(doc)).toBe(4);
    expect(readFlat(doc, 's1', false).find((e) => e.id === 'in1')!.parent).toBe('');
    expect(repair(doc)).toBe(0);
    expect(diffV1(doc, sv).length).toBeGreaterThan(0);
  });
});

describe('the model: the editor’s writers', () => {
  it('moves a pinned element through the stack front, back, forward and backward, the flow layer one step', () => {
    const doc = deckOf(SLIDE);
    expect(ids(doc).filter((id) => ['bg', 'e1', 'e2'].includes(id))).toEqual(['bg', 'e1', 'e2']);
    const order = () => ids(doc).join(',');
    zOrder(doc, 's1', 'bg', 'forward'); // under → the first over the flow layer
    expect(order()).toBe('title,body,g1,t,bg,e1,e2');
    zOrder(doc, 's1', 'bg', 'forward');
    expect(order()).toBe('title,body,g1,t,e1,bg,e2');
    zOrder(doc, 's1', 'e2', 'back');
    expect(order()).toBe('e2,title,body,g1,t,e1,bg');
    zOrder(doc, 's1', 'e2', 'backward'); // already at the bottom
    expect(order()).toBe('e2,title,body,g1,t,e1,bg');
    zOrder(doc, 's1', 'e1', 'front');
    expect(order()).toBe('e2,title,body,g1,t,bg,e1');
    zOrder(doc, 's1', 'bg', 'backward'); // over → just under the flow layer
    expect(order()).toBe('e2,bg,title,body,g1,t,e1');
    zOrder(doc, 's1', 'bg', 'backward');
    expect(order()).toBe('bg,e2,title,body,g1,t,e1');
    expect(() => zOrder(doc, 's1', 'title', 'front')).toThrow(/pinned/);
  });

  it('keeps the stack inside the over layer when the host has no flow child: nothing to be under (P3-F slide-model scalpel-3#1)', () => {
    const pin = (id: string, left: number) => `<div id="${id}" style="position:absolute; left:${left}px; top:0px; width:10px; height:10px"></div>`;
    const doc = deckOf(`<section id="s1">${pin('a', 0)}${pin('b', 10)}${pin('c', 20)}</section>`);
    const z = (id: string) => readFlat(doc, 's1', false).find((e) => e.id === id)!.z!;
    zOrder(doc, 's1', 'c', 'back');
    expect(ids(doc)).toEqual(['c', 'a', 'b']);
    zOrder(doc, 's1', 'b', 'backward');
    expect(ids(doc)).toEqual(['c', 'b', 'a']);
    zOrder(doc, 's1', 'b', 'backward');
    expect(ids(doc)).toEqual(['b', 'c', 'a']);
    zOrder(doc, 's1', 'b', 'backward'); // the bottom: no flow layer to cross
    expect(ids(doc)).toEqual(['b', 'c', 'a']);
    for (const id of ['a', 'b', 'c']) expect(z(id) > FLOW_LAYER, `${id} over the flow layer`).toBe(true);
    expect(loadSlide(deckFiles(doc)['project/slides/s1.html']!)).toMatchObject({ ok: true, slide: { children: [{ id: 'b' }, { id: 'c' }, { id: 'a' }] } });
  });

  it('duplicates elements with fresh ids, a container with its children and a table with its cells', () => {
    const doc = deckOf(SLIDE);
    const copies = duplicateElements(doc, 's1', ['g1', 'in1', 'e1', 't'], { offset: 24 });
    expect([...copies.keys()]).toEqual(['g1', 'e1', 't']); // in1 goes with g1
    const slide = readSlide(doc, 's1');
    const top = slide.children.map((c) => c.id);
    expect(top.indexOf(copies.get('g1')!)).toBe(top.indexOf('g1') + 1);
    expect(top.at(-1)).toBe(copies.get('e1')); // a pinned copy at the front
    const g1copy = slide.children.find((c) => c.id === copies.get('g1'))!;
    expect(g1copy.children.map((c) => c.text)).toEqual(slide.children.find((c) => c.id === 'g1')!.children.map((c) => c.text));
    expect(g1copy.children.every((c) => !['in1', 'in2'].includes(c.id))).toBe(true);
    expect(slide.children.find((c) => c.id === copies.get('e1'))!.style).toMatchObject({ left: '124px', top: '324px' });
    const file = deckFiles(doc)['project/slides/s1.html']!;
    expect(file.match(/<th>A<\/th>/g)).toHaveLength(2);
    expect(loadSlide(file).ok).toBe(true);
  });
});
