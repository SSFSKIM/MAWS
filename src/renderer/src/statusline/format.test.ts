import { describe, expect, it } from 'vitest';
import { resetsIn, resetsInCompact } from './format';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('status line time copy', () => {
  it('reads a reset countdown in days and hours, hours and minutes, or minutes, in English under the Korean system locale', () => {
    expect(resetsIn(5 * DAY + 21 * HOUR + 12 * MIN)).toBe('5d 21h');
    expect(resetsIn(2 * HOUR + 37 * MIN + 59_000)).toBe('2h 37m');
    expect(resetsIn(16 * MIN + 5_000)).toBe('16m');
    expect(resetsIn(20_000)).toBe('<1m');
    expect(resetsInCompact(5 * DAY + 21 * HOUR)).toBe('5d21h');
    expect(resetsInCompact(2 * HOUR + 37 * MIN)).toBe('2h37m');
    expect(resetsInCompact(16 * MIN)).toBe('16m');
    expect(resetsInCompact(20_000)).toBe('<1m');
  });
});
