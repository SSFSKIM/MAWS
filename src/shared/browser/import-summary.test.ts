import { describe, expect, it } from 'vitest';
import { DONE_REPORT, NO_SKIPS } from '../../../test/support/import-reports';
import { summaryWords } from './import-summary';

describe('summaryWords (E4b Design §10: "N cookies, M history entries, K extensions · J skipped: reasons")', () => {
  it('counts a cookie once: set and confirmed, or skipped', () => {
    const cookies = { ...DONE_REPORT.cookies, imported: 3, partitioned: { imported: 2, verified: 1 }, skipped: { ...NO_SKIPS.cookies, notVerified: 1 }, hosts: {} };
    expect(summaryWords({ ...DONE_REPORT, history: null, extensions: null, cookies })).toBe('4 cookies · 1 skipped: 1 partitioned cookie not confirmed in the partition');
  });

  it('counts an extension that could not be copied or loaded as skipped, not imported', () => {
    const [probe, fails, wallet] = DONE_REPORT.extensions;
    const extensions = [probe, { ...fails, status: 'loadFailed' as const, error: 'Manifest file is missing or unreadable' }, { ...wallet, status: 'copyFailed' as const, error: 'EACCES' }];
    expect(summaryWords({ ...DONE_REPORT, cookies: null, history: null, extensions })).toBe(
      "1 extension · 2 skipped: 1 extension couldn't be copied, 1 extension couldn't load",
    );
  });
});
