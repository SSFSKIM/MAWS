import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureTime, separatorLabel, sinceWords } from './time';

const NOW = '2026-09-28T15:00:00.000Z';

afterEach(() => configureTime(null));

describe('time separators', () => {
  it('labels today, yesterday, a weekday within six days, else the date, each followed by the time', () => {
    configureTime({ now: NOW, timeZone: 'UTC' });
    expect(separatorLabel('2026-09-28T01:12:00.000Z')).toBe('Today 1:12 AM');
    expect(separatorLabel('2026-09-27T23:45:00.000Z')).toBe('Yesterday 11:45 PM');
    expect(separatorLabel('2026-09-24T09:05:00.000Z')).toBe('Thursday 9:05 AM'); // four days back
    expect(separatorLabel('2026-09-22T09:05:00.000Z')).toBe('Tuesday 9:05 AM'); // six days back, still a weekday
    expect(separatorLabel('2026-09-21T09:05:00.000Z')).toBe('Sep 21, 2026 9:05 AM'); // seven days back
    expect(separatorLabel('2025-12-31T18:30:00.000Z')).toBe('Dec 31, 2025 6:30 PM');
  });

  it('says since when something stands by the time today, else by the day alone', () => {
    configureTime({ now: NOW, timeZone: 'UTC' });
    expect(['2026-09-28T01:12:00.000Z', '2026-09-27T23:45:00.000Z', '2026-09-24T09:05:00.000Z', '2026-09-21T09:05:00.000Z'].map(sinceWords)).toEqual(['1:12 AM', 'yesterday', 'Thursday', 'Sep 21, 2026']);
  });

  // Every flatten of the row list labels every separator (hundreds on a long transcript), so a label must not build
  // formatters: building four per label cost about 12 ms per flatten of synthetic/500, several times in one frame when
  // receipts mount (M6 profile).
  it('reuses its formatters across labels', () => {
    configureTime({ now: NOW, timeZone: 'UTC' });
    separatorLabel('2026-09-28T01:12:00.000Z'); // warm
    const spy = vi.spyOn(Intl, 'DateTimeFormat');
    for (let i = 0; i < 500; i += 1) separatorLabel(new Date(Date.parse('2026-09-20T00:00:00.000Z') + i * 1_800_000).toISOString());
    expect(spy.mock.calls.length).toBeLessThanOrEqual(4);
    spy.mockRestore();
  });

  // English throughout (P4 Decision Log 4): this suite runs under the owner's Korean system locale (vitest.config.ts),
  // and the app's own clock and zone, unconfigured, still write the day, the weekday, the date and the time in English.
  it('writes its words in English under a Korean system locale', () => {
    expect(new Intl.DateTimeFormat().resolvedOptions().locale).toBe('ko-KR');
    vi.useFakeTimers({ now: new Date(2026, 8, 28, 15, 0) }); // a Monday, local
    try {
      const local = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString();
      const plain = (s: string) => s.replace(/\s/g, ' ');
      expect(plain(separatorLabel(local(2026, 8, 28, 1, 12)))).toBe('Today 1:12 AM');
      expect(plain(separatorLabel(local(2026, 8, 27, 23, 45)))).toBe('Yesterday 11:45 PM');
      expect(plain(separatorLabel(local(2026, 8, 25, 9, 5)))).toBe('Friday 9:05 AM');
      expect(plain(separatorLabel(local(2026, 7, 29, 18, 30)))).toBe('Aug 29, 2026 6:30 PM');
    } finally {
      vi.useRealTimers();
    }
  });
});
