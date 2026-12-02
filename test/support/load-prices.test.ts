// test/support/load-prices.ts (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1's *prices* diagnostic):
// `/usr/bin/time -l`'s line read, and a form priced over its runs in one timed loop.
import { describe, expect, test } from 'vitest';
import { PRICE_FORMS, parseTime, priceForm } from './load-prices';

describe('the price list', () => {
  test('user plus system seconds from /usr/bin/time -l', () => {
    expect(parseTime('        1.20 real         0.31 user         0.12 sys\n   8093696  maximum resident set size\n')).toEqual({ real: 1.2, cpu: 0.43 });
    expect(() => parseTime('time: command terminated abnormally')).toThrow(/no time line/);
  });
  test('the forms the services spawn, git by subcommand, and ps', () => {
    expect(Object.keys(PRICE_FORMS)).toEqual(expect.arrayContaining(['git.status', 'git.rev-parse', 'git.stash', 'git.remote', 'git.diff', 'git.ls-files', 'ps']));
  });
  test.runIf(process.platform === 'darwin')('a form priced in ms of CPU per run over its runs', () => {
    const price = priceForm(process.cwd(), ['git', 'rev-parse', 'HEAD'], 5);
    expect(price.runs).toBe(5);
    expect(price.cpuMsPerRun).toBeGreaterThanOrEqual(0);
    expect(price.cpuMsPerRun).toBeLessThan(1_000);
  });
});
