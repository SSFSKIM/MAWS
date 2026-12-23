import { describe, expect, it } from 'vitest';
import { foldsActions } from './action-bar';

describe('the action bar\'s fold (cua #90)', () => {
  it('unfolds only when the field keeps 160 px with the icons inline, so one width never flips the bar', () => {
    // three icons inline take 52 px more than the puzzle button
    expect(foldsActions(211, true, 3)).toBe(true);
    expect(foldsActions(212, true, 3)).toBe(false);
    // folded at an inline width W, the field grows by those 52 px; at W + 52 it stays folded
    for (const inline of [100, 159]) expect([foldsActions(inline, false, 3), foldsActions(inline + 52, true, 3)]).toEqual([true, true]);
    // one icon is the puzzle button's own width: the rule is the field's minimum alone
    expect(foldsActions(159, true, 1)).toBe(true);
    expect(foldsActions(160, true, 1)).toBe(false);
  });
});
