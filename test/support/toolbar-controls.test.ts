// P3-F wave S, F3: what e2e/support/toolbar-controls.ts's squeezedControls counts as a squeezed control, judged from the
// page's measurements (e2e/support/toolbar-judge.ts). The document's toolbar at the panel's 280 px holds two scrolling
// strips side by side: a control scrolled out of its strip's view keeps a layout box under the next strip's controls,
// and is not squeezed; nor does the part of a control its strip clips overlap anything. The deck's defect the owner saw
// (labels a letter a line, Comment over Comments, the zoom reading "Fi", a control past the panel) is still named.
import { describe, expect, it } from 'vitest';
import { squeezed, type Box, type MeasuredControl } from '../../e2e/support/toolbar-judge';

const box = (left: number, right: number, top = 8, bottom = 36): Box => ({ left, right, top, bottom });
/** A control laid out at left–right whose label is one 16 px line inside it, shown whole unless `shown` says otherwise. */
function control(name: string, left: number, right: number, extra: Partial<MeasuredControl> = {}): MeasuredControl {
  const b = box(left, right);
  return { name, select: false, box: b, shown: b, clientWidth: right - left, clientHeight: 28, scrollWidth: right - left, scrollHeight: 28, label: [box(left + 6, right - 6, 14, 30)], ...extra };
}
const NARROW = { within: { x: 0, width: 280 }, maxHeight: 36, minSelect: 56 };

describe('a toolbar control is squeezed', () => {
  it('still for the deck’s defect: a label a letter a line, Comment over Comments, the zoom select at 22 px, a control past the panel', () => {
    const letters = Array.from('Text style', (_, i) => box(210, 216, 14 + 16 * i, 30 + 16 * i)); // one line box per letter
    const found = squeezed(
      [
        control('Undo', 8, 34),
        control('Text style', 200, 226, { label: letters }),
        control('Comment', 228, 254),
        control('Comments (3 open)', 250, 276),
        control('Zoom', 278, 300, { select: true, label: [] }),
      ],
      NARROW,
    );
    expect(found).toEqual([
      'Text style: label 10 lines, text 210–216 in 200–226',
      'Comment overlaps Comments (3 open)',
      'Zoom: a select 22 px wide',
      'Zoom: 278–300 past 0–280',
    ]);
  });
});
