// P3-C M5 (docs/doperpowers/plans/2026-10-12-p3-c-presentations.md, D8 "Transform layer"): what a click, shift-click and
// double-click select on a slide's tree. Pure; named .dom.test.tsx so the web project
// typechecks it (M4's Decision Log 17(h)).
import { describe, expect, it } from 'vitest';
import { newDoc, transact } from '../../../yjs';
import { importSlide, writeDeckKeys } from '../../model';
import { loadSlide } from '../../parse';
import { cellAt, cellGrid, childAt, deepestText, drill, pick, slideTree } from './selection';

const SLIDE = `<section id="s" style="background:#ffffff; padding:128px">
<h2 id="title" style="font-size:64px">Title</h2>
<div id="card" style="padding:32px; background:#eeeeee"><h3 id="ct" style="font-size:44px">Card</h3><p id="cp" style="font-size:28px">Body</p></div>
<div id="badge" style="position:absolute; left:100px; top:100px; width:100px; height:100px; background:#ff0000"></div>
</section>`;
function tree() {
  const doc = newDoc();
  const l = loadSlide(SLIDE);
  if (!l.ok) throw new Error('fixture');
  transact(doc, () => {
    writeDeckKeys(doc, { v: 4, title: 'T', order: ['s'] });
    importSlide(doc, l.slide, 'a0');
  });
  return slideTree(doc, 's');
}

describe('picking', () => {
  it('a click inside the selection keeps it (a multi-selection drags together)', () => {
    const t = tree();
    expect(pick(t, ['cp', 'card'], ['title', 'card'])).toEqual({ target: 'card', selection: ['title', 'card'] });
  });

  it('a click picks at the selection’s level once inside a container', () => {
    const t = tree();
    expect(pick(t, ['cp', 'card'], ['ct']).selection).toEqual(['cp']);
    expect(pick(t, ['title'], ['ct']).selection).toEqual(['title']); // outside the card: the slide's level
  });

  it('shift adds and removes siblings; a pick at another level replaces', () => {
    const t = tree();
    expect(pick(t, ['badge'], ['title'], { toggle: true }).selection).toEqual(['title', 'badge']);
    expect(pick(t, ['title'], ['title', 'badge'], { toggle: true }).selection).toEqual(['badge']);
    expect(pick(t, ['ct', 'card'], ['cp'], { toggle: true }).selection).toEqual(['cp', 'ct']);
  });
});

describe('double-click', () => {
  it('double-click goes into a container, and edits a text element', () => {
    const t = tree();
    expect(drill(t, ['cp', 'card'], ['card'])).toEqual(['cp']);
    expect(drill(t, ['title'], ['title'])).toBe('edit');
    expect(drill(t, ['title'], ['card'])).toBeNull();
  });
});

// P4-B2 (docs/doperpowers/plans/2026-10-21-p4-b2-slides-boards.md, D2, D5, D8): the state machine's pure reads. A
// table's cells take ids the loader mints from their row's (`r1/<hash>.0`), so the cases read them from the grid.
describe('P4-B2: what a press reaches past the scope', () => {
  const TABLE = `<section id="s" style="background:#ffffff; padding:128px">
<div id="g" data-group="" style="position:absolute; left:100px; top:100px; width:600px; height:300px"><h2 id="gh" style="position:absolute; left:0px; top:0px; width:600px; font-size:48px">Grouped</h2><div id="g2" data-group="" style="position:absolute; left:0px; top:100px; width:600px; height:100px"><p id="deep" style="position:absolute; left:0px; top:0px; width:600px; font-size:32px">Deep</p></div></div>
<table id="t" style="position:absolute; left:800px; top:100px; width:600px; font-size:24px"><tr id="r1"><th>A</th><th>B</th><th>C</th></tr><tr id="r2"><td>1</td><td>2</td><td>3</td></tr></table>
<div id="cover" style="position:absolute; left:0px; top:0px; width:1920px; height:1080px; background:#000000"></div>
</section>`;
  function tableTree() {
    const doc = newDoc();
    const l = loadSlide(TABLE);
    if (!l.ok) throw new Error(l.held.reasons.join('; '));
    transact(doc, () => {
      writeDeckKeys(doc, { v: 4, title: 'T', order: ['s'] });
      importSlide(doc, l.slide, 'a0');
    });
    const t = slideTree(doc, 's');
    const [[a1, b1, c1], [a2, b2, c2]] = cellGrid(t, 't') as [string[], string[]];
    return { t, a1: a1!, b1: b1!, c1: c1!, a2: a2!, b2: b2!, c2: c2! };
  }

  it('what a press reaches past the scope is the frontmost element’s, never a covered one’s (the M1 review’s P2)', () => {
    const { t, b2 } = tableTree();
    // an opaque cover painted over the heading and the table: the hits are the whole stack, front first
    expect(deepestText(t, ['cover', 'deep', 'g2', 'g'])).toBeNull();
    expect(childAt(t, ['cover', 'deep', 'g2', 'g'], 'g')).toBeNull();
    expect(cellAt(t, ['cover', b2, 'r2', 't'], 't')).toBeNull();
    expect(cellAt(t, [b2, 'r2', 't', 'cover'], 't')).toBe(b2);
  });
});
