// Z7's neutral types (the hosted store's H7, M1): a press's standing narrows by its state, and an answered one by what
// answered it, so a card can draw each case apart.
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { PressEnd, PressRefusal } from 'org-protocol';
import type { PressStanding } from './host';

/** What a card would draw of a standing: every case named, and the compiler holds that none is left over. */
function drawn(standing: PressStanding): string {
  switch (standing.state) {
    case 'unknown':
    case 'waiting':
    case 'handed':
      return standing.state;
    case 'answered':
      if ('end' in standing) {
        expectTypeOf(standing.end).toEqualTypeOf<PressEnd>();
        return `end ${standing.end}`;
      }
      if ('refusal' in standing) {
        expectTypeOf(standing.refusal).toEqualTypeOf<PressRefusal>();
        return `refusal ${standing.refusal}`;
      }
      expectTypeOf(standing.receipt).toEqualTypeOf<Record<string, unknown>>();
      expectTypeOf(standing.verdicts).toEqualTypeOf<Record<string, Record<string, unknown>>>();
      return `receipt ${Object.keys(standing.verdicts).length}`;
    default: {
      const none: never = standing;
      return none;
    }
  }
}

describe('PressStanding', () => {
  it('narrows by state, and an answer by the hub, a machine or a door', () => {
    const at = '2026-12-05T10:00:00.000Z';
    const standings: PressStanding[] = [
      { state: 'unknown' },
      { state: 'waiting' },
      { state: 'handed' },
      { key: 'p1', state: 'answered', at, end: 'cancelled' },
      { key: 'p1', state: 'answered', at, refusal: 'read-only' },
      { key: 'p1', state: 'answered', at, receipt: { ok: true }, verdicts: { l1: { verdict: 'applied' } } },
    ];
    expect(standings.map(drawn)).toEqual(['unknown', 'waiting', 'handed', 'end cancelled', 'refusal read-only', 'receipt 1']);
  });
});
