// test/support/load-prices.ts (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1's *prices* diagnostic):
// `/usr/bin/time -l`'s line read; the forms keyed by the names the probe counts them under; a form priced over timed
// loops with its spread, and refused when any run of it fails.
import { describe, expect, test } from 'vitest';
import { gitSubcommand } from '../../src/services/git/runner';
import { PRICE_FORMS, parseTime, priceForm, priceName } from './load-prices';

describe('the price list', () => {
  test('user plus system seconds from /usr/bin/time -l', () => {
    expect(parseTime('        1.20 real         0.31 user         0.12 sys\n   8093696  maximum resident set size\n')).toEqual({ real: 1.2, cpu: 0.43 });
    expect(() => parseTime('time: command terminated abnormally')).toThrow(/no time line/);
  });

  test('keyed as the probe counts the spawns: git by the subcommand its counter reads, ps by its read', () => {
    expect(Object.keys(PRICE_FORMS).sort()).toEqual(['spawn.git.diff', 'spawn.git.ls-files', 'spawn.git.remote', 'spawn.git.rev-parse', 'spawn.git.stash', 'spawn.git.status', 'spawn.ps', 'spawn.ps.all', 'spawn.ps.trees']);
    for (const [name, forms] of Object.entries(PRICE_FORMS)) {
      for (const argv of Object.values(forms)) {
        if (name.startsWith('spawn.git.')) expect(`spawn.git.${gitSubcommand(argv.slice(1))}`).toBe(name); // the runner's own naming
        else expect(argv[0]).toBe('ps');
      }
    }
    expect(Object.keys(PRICE_FORMS['spawn.git.diff']!)).toEqual(['numstat', 'patch']); // one counted name, two forms
  });

  test.runIf(process.platform === 'darwin')('a form priced in ms of CPU per run, its median and spread over the timed loops', () => {
    const price = priceForm(process.cwd(), ['git', 'rev-parse', 'HEAD'], 5, 3);
    expect(price).toMatchObject({ runs: 5, loops: 3 });
    expect(price.cpuMsPerRun.min).toBeLessThanOrEqual(price.cpuMsPerRun.median);
    expect(price.cpuMsPerRun.median).toBeLessThanOrEqual(price.cpuMsPerRun.max);
    expect(price.cpuMsPerRun.max).toBeLessThan(1_000);
  });

  test.runIf(process.platform === 'darwin')('a form any run of which fails is refused, not priced', () => {
    expect(() => priceForm(process.cwd(), ['git', 'rev-parse', '--verify', 'no-such-ref-in-this-repository'], 2, 1)).toThrow(/a run failed/);
  });

  test.runIf(process.platform === 'darwin')('a counted name of two forms is priced at its dearest, each form kept beside it', () => {
    const price = priceName(process.cwd(), { cheap: ['git', 'rev-parse', 'HEAD'], dear: ['git', 'log', '-50', '--stat'] }, 3, 1);
    expect(Object.keys(price.forms)).toEqual(['cheap', 'dear']);
    expect(price.cpuMsPerRun).toBe(Math.max(price.forms.cheap!.cpuMsPerRun.median, price.forms.dear!.cpuMsPerRun.median));
  });
});
