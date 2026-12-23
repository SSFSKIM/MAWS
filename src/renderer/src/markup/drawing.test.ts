// P3-G (§D4.2, M4's decisions): the drawing model is plain data in surface CSS px. What its marks draw is
// MarkupLayer.test.tsx's and composite.test.ts's.
import { describe, expect, it } from 'vitest';
import { addMark, canClear, canUndo, clearMarks, EMPTY_DRAWING, isDrawn, undoMark, type Mark } from './drawing';

const pen: Mark = { tool: 'pen', ink: 'red', points: [{ x: 1, y: 2 }, { x: 5, y: 6 }, { x: 9, y: 4 }] };
const box: Mark = { tool: 'box', ink: 'blue', from: { x: 10, y: 20 }, to: { x: 40, y: 5 } };
const arrow: Mark = { tool: 'arrow', ink: 'green', from: { x: 0, y: 0 }, to: { x: 100, y: 0 } };
const text: Mark = { tool: 'text', ink: 'white', at: { x: 30, y: 40 }, text: 'Too tight' };

describe('the drawing: marks, undo and clear', () => {
  it('Clear empties the drawing and is itself undoable; clearing nothing changes nothing', () => {
    const two = addMark(addMark(EMPTY_DRAWING, pen), box);
    const cleared = clearMarks(two);
    expect(cleared.marks).toEqual([]);
    expect(canClear(cleared)).toBe(false);
    expect(canUndo(cleared)).toBe(true);
    expect(undoMark(cleared).marks).toEqual([pen, box]);
    expect(clearMarks(EMPTY_DRAWING)).toBe(EMPTY_DRAWING);
  });

  it('keeps a pen dot, and drops a box or an arrow with no extent and empty text', () => {
    expect(isDrawn({ tool: 'pen', ink: 'red', points: [{ x: 3, y: 3 }] })).toBe(true);
    expect(isDrawn({ ...box, to: { x: 10.4, y: 20.4 } })).toBe(false);
    expect(isDrawn({ ...arrow, to: { x: 0.5, y: 0 } })).toBe(false);
    expect(isDrawn({ ...text, text: '   ' })).toBe(false);
    expect(isDrawn(box) && isDrawn(arrow) && isDrawn(text)).toBe(true);
  });
});
