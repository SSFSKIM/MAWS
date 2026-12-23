// English throughout (P4 Decision Log 4): every age, date and time MAWS shows is written in the display locale, whatever
// the system's. This suite runs under the owner's Korean system locale (vitest.config.ts's `node-display` project), so
// each English expectation below is read where the system would have written Korean.
import { describe, expect, it } from 'vitest';
import { dateFormats, formatAgo, formatCalendarDay, formatClock, formatDate, formatDateTime, formatDayTime, formatShortDate, formatUntil, formatWeekdayClock, formatWeekdayHour } from './date-format';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const plain = (s: string) => s.replace(/\s/g, ' '); // Intl's narrow no-break space before AM and PM

describe('the display locale, under a Korean system locale', () => {
  const at = new Date(2026, 9, 6, 14, 5).getTime(); // Tuesday 2026-10-06 14:05 local
  const now = new Date(2026, 9, 9, 9, 0).getTime();

  it('a clock time, a weekday with its clock or hour, a date and the whole date and time, in English', () => {
    expect(plain(formatClock(at))).toBe('2:05 PM');
    expect(plain(formatWeekdayClock(at))).toBe('Tue 2:05 PM');
    expect(plain(formatWeekdayHour(at))).toBe('Tue 2 PM');
    expect(formatDate(at)).toBe('Oct 6, 2026');
    expect(plain(formatDateTime(at))).toBe('Oct 6, 2026, 2:05 PM');
    expect(plain(formatDayTime(at))).toBe('Oct 6, 2:05 PM');
  });

  it('a short date names the year only outside the current one', () => {
    expect(formatShortDate(at, now)).toBe('Oct 6');
    expect(formatShortDate(new Date(2025, 11, 30, 10).getTime(), now)).toBe('Dec 30, 2025');
  });

  it('ages and countdowns, in English', () => {
    expect([0, 2 * MINUTE, 11 * HOUR, 2 * DAY, 15 * DAY].map((ms) => formatAgo(ms))).toEqual(['now', '2 minutes ago', '11 hours ago', '2 days ago', '2 weeks ago']);
    expect(formatAgo(3 * MINUTE, { narrow: true })).toBe('3m ago');
    expect(formatAgo(30_000, { seconds: true })).toBe('30 seconds ago');
    expect([10_000, 3 * MINUTE].map(formatUntil)).toEqual(['in <1m', 'in 3m']);
    expect([dateFormats().day(0), dateFormats().week(1), dateFormats().age(2 * HOUR)]).toEqual(['Today', 'Last week', '2h']);
  });

  it('a calendar day as a medium date, with no zone shift; anything else is not one', () => {
    expect(formatCalendarDay('2026-10-12')).toBe('Oct 12, 2026');
    expect(formatCalendarDay('2026-01-01')).toBe('Jan 1, 2026');
    expect(['2026-10-1', 'soon', ''].map(formatCalendarDay)).toEqual([null, null, null]);
  });
});
