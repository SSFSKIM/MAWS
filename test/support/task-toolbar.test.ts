// The Task Board toolbar's two rows (the plan's K19, the owner's ruling of 2026-12-02), judged from what a browser drew:
// test/support/task-toolbar.ts, which the page's and the app's pictures share.
import { describe, expect, it } from 'vitest';
import { toolbarRowsProblems, type ToolbarDrawn } from './task-toolbar';

const box = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height });
// The list's 340 px column: the search alone at full width, then three filters and the sort, which wrapped to its own line
const drawn = (): ToolbarDrawn => ({
  toolbar: box(0, 80, 340, 64),
  search: box(8, 82, 324, 24),
  controls: [
    { name: 'project', box: box(8, 110, 96, 24), cut: true, title: 'harbour-office-north-quayside' },
    { name: 'class', box: box(106, 110, 60, 24), cut: false, title: 'Needed' },
    { name: 'tag', box: box(168, 110, 96, 24), cut: true, title: 'quarterly-compliance-review' },
    { name: 'sort', box: box(188, 136, 144, 24), cut: true, title: 'Sort: Recently updated' },
  ],
  hidden: box(0, 146, 340, 20),
});

describe('the toolbar’s two rows', () => {
  it('holds a toolbar whose search stands alone at full width, its filters on one line, the sort there or below, K24’s line under it', () => {
    expect(toolbarRowsProblems(drawn())).toEqual([]);
    const oneLine = drawn();
    oneLine.controls[3]!.box = box(268, 110, 64, 24);
    expect(toolbarRowsProblems(oneLine), 'the sort at the filters’ line’s end').toEqual([]);
    expect(toolbarRowsProblems({ ...drawn(), hidden: null }), 'nothing hidden, no line').toEqual([]);
  });

  it('names a control beside the search, a search short of the width, filters on two lines and a sort above them', () => {
    const beside = drawn();
    beside.controls[0]!.box = box(250, 82, 80, 24);
    expect(toolbarRowsProblems(beside)).toContain('project stands on the search’s row');
    expect(toolbarRowsProblems({ ...drawn(), search: box(8, 82, 200, 24) })).toEqual(['the search is 200 px of the row’s 324']);
    const split = drawn();
    split.controls[2]!.box = box(8, 136, 96, 24);
    expect(toolbarRowsProblems(split)).toContain('the filters stand on more than one line');
    const above = drawn();
    above.controls[3]!.box = box(188, 104, 144, 4);
    expect(toolbarRowsProblems(above)).toContain('the sort stands above the filters');
  });

  it('names a control cut past reading, one cut with no title to read it whole, one out of the toolbar, and K24’s line above it', () => {
    const narrow = drawn();
    narrow.controls[1] = { name: 'class', box: box(106, 110, 30, 24), cut: true, title: 'Needed' };
    expect(toolbarRowsProblems(narrow)).toEqual(['class is cut to 30 px, past reading']);
    const untitled = drawn();
    untitled.controls[0]!.title = null;
    expect(toolbarRowsProblems(untitled)).toEqual(['project is cut with no title to read it whole']);
    const out = drawn();
    out.controls[3]!.box = box(250, 136, 144, 24);
    expect(toolbarRowsProblems(out)).toEqual(['sort runs out of the toolbar']);
    expect(toolbarRowsProblems({ ...drawn(), hidden: box(0, 120, 340, 20) })).toEqual(['K24’s line is not below the toolbar']);
  });
});
