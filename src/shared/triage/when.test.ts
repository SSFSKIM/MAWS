import { afterEach, describe, expect, it } from 'vitest';
import table from './when-cases.json';
import { evening, nextWeek, parseWhen, tomorrowMorning } from './when';

const zone = process.env.TZ;
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

describe('the snooze grammar', () => {
  it.each(table.cases)('reads "$text" at $now in $zone', ({ text, zone: at, now, ...expected }) => {
    process.env.TZ = at;
    const read = parseWhen(text, Date.parse(now));
    expect(read).toEqual('unreadable' in expected ? { ok: false } : { ok: true, until: expected.until });
  });

  it('gives the menu the same moments', () => {
    process.env.TZ = 'Asia/Seoul';
    const now = Date.parse('2026-12-22T01:00:00Z'); // a Tuesday
    expect(new Date(evening(now)).toISOString()).toBe('2026-12-22T09:00:00.000Z');
    expect(new Date(tomorrowMorning(now)).toISOString()).toBe('2026-12-23T00:00:00.000Z');
    expect(new Date(nextWeek(now)).toISOString()).toBe('2026-12-28T00:00:00.000Z');
    expect(new Date(nextWeek(Date.parse('2026-12-28T01:00:00Z'))).toISOString()).toBe('2027-01-04T00:00:00.000Z'); // from a Monday
  });
});
