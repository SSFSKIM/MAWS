// The Task Board toolbar as a browser drew it, judged against the plan's K19 as the owner ruled it on 2026-12-02 (docs/
// doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md): two rows, the search alone at full width, then
// Project, Priority, Tag and the sort, each value cut with "…" where it does not fit and read whole on hover, the sort
// on a line of its own when the row is full, every control one press away, K24's line below. The page's pictures
// (apps/sheet-page/e2e/board-drawn.spec.ts) and the app's (e2e/lane-a.spec.ts) read the boxes and assert no problem.

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface ToolbarDrawn {
  toolbar: Box;
  search: Box;
  // project, class, tag and sort, in that order; `cut`: its text is wider than its box; `title`: what hover reads
  controls: { name: string; box: Box; cut: boolean; title: string | null }[];
  hidden: Box | null; // K24's line, while the view hides any task
}

// A cut control narrower than this shows too few characters to read: a value's first five or so, then "…"
const MIN_CUT = 48;
const SLACK = 1;

/** What in the drawn toolbar breaks K19's two rows; [] for nothing. The toolbar's padding is taken as even on both sides. */
export function toolbarRowsProblems(d: ToolbarDrawn): string[] {
  const problems: string[] = [];
  const width = (b: Box) => b.right - b.left;
  const row = width(d.toolbar) - 2 * (d.search.left - d.toolbar.left);
  if (width(d.search) < row - SLACK) problems.push(`the search is ${Math.round(width(d.search))} px of the row’s ${Math.round(row)}`);
  for (const c of d.controls) if (c.box.top < d.search.bottom - SLACK) problems.push(`${c.name} stands on the search’s row`);
  const filters = d.controls.filter((c) => c.name !== 'sort');
  if (Math.max(...filters.map((c) => c.box.top)) >= Math.min(...filters.map((c) => c.box.bottom))) problems.push('the filters stand on more than one line');
  const sort = d.controls.find((c) => c.name === 'sort');
  if (sort !== undefined && sort.box.top < Math.min(...filters.map((c) => c.box.top)) - SLACK) problems.push('the sort stands above the filters');
  for (const c of d.controls) {
    if (c.box.left < d.toolbar.left - SLACK || c.box.right > d.toolbar.right + SLACK) problems.push(`${c.name} runs out of the toolbar`);
    if (c.cut && width(c.box) < MIN_CUT) problems.push(`${c.name} is cut to ${Math.round(width(c.box))} px, past reading`);
    if (c.cut && !c.title) problems.push(`${c.name} is cut with no title to read it whole`);
  }
  if (d.hidden !== null && d.hidden.top < d.toolbar.bottom - SLACK) problems.push('K24’s line is not below the toolbar');
  return problems;
}

/** As much of a DOM element as drawnToolbar reads: the support's own projects carry no DOM library. */
interface DrawnNode {
  getBoundingClientRect(): Box;
  querySelector(selector: string): DrawnNode | null;
  getAttribute(name: string): string | null;
  scrollWidth: number;
  clientWidth: number;
  ownerDocument: { querySelector(selector: string): DrawnNode | null };
}

/**
 * The toolbar's boxes as its document drew them, for toolbarRowsProblems: run in the page on the toolbar's element
 * (Playwright's `locator.evaluate`), so it names nothing outside itself. A control is cut when its text's own span is
 * wider than the span's box.
 */
export function drawnToolbar(toolbar: DrawnNode): ToolbarDrawn {
  const rect = (e: DrawnNode | null): Box | null => {
    if (e === null) return null;
    const r = e.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  };
  return {
    toolbar: rect(toolbar)!,
    search: rect(toolbar.querySelector('input[type="search"]'))!,
    controls: ['project', 'class', 'tag', 'sort'].map((name) => {
      const control = toolbar.querySelector(`[data-task-view="${name}"]`)!;
      const text = control.querySelector('span') ?? control;
      return { name, box: rect(control)!, cut: text.scrollWidth > text.clientWidth + 1, title: control.getAttribute('title') };
    }),
    hidden: rect(toolbar.ownerDocument.querySelector('[data-task-hidden]')),
  };
}
