// P5 O2 M7 (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M7 "The suites"; the architect's rulings on
// e2e:daemon-unit): the launchd group loads LaunchAgents into the account it runs in, so it refuses to start outside CI,
// in its package script and in its spec, before anything reaches launchd, and wherever the owner's own unit lives.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ciRefusal, HOME_INSTANCE_RUNNER, homeInstanceRefusal } from '../../e2e/support/daemon-unit-guard.mjs';

const GUARD = join(__dirname, '../../e2e/support/daemon-unit-guard.mjs');

describe('the CI guard', () => {
  it('as a command, exits 1 with the refusal on stderr outside CI and 0 in CI, writing nothing else', () => {
    const run = (env: Record<string, string>) => spawnSync(process.execPath, [GUARD], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...env } });
    const outside = run({});
    expect([outside.status, outside.stdout, outside.stderr]).toEqual([1, '', `${ciRefusal({})}\n`]);
    const inside = run({ GITHUB_ACTIONS: 'true' });
    expect([inside.status, inside.stdout, inside.stderr]).toEqual([0, '', '']);
    const home = run({ GITHUB_ACTIONS: 'true', RUNNER_NAME: HOME_INSTANCE_RUNNER }); // P5 O5 M6: the mini's home instance
    expect([home.status, home.stdout, home.stderr]).toEqual([1, '', `${homeInstanceRefusal({ RUNNER_NAME: HOME_INSTANCE_RUNNER }, false)}\n`]);
  });
});

// P5 O5 M4 (the architect's ruling): no group that installs a unit mawsd runs on the mini's home instance
describe('the home instance’s refusal', () => {
  it('refuses where the owner’s dev.maws.mawsd is loaded, whatever the runner', () => {
    expect(homeInstanceRefusal({ RUNNER_NAME: 'GitHub Actions 1000001' }, true)).not.toBeNull();
    expect(homeInstanceRefusal({}, true)).not.toBeNull();
  });
});
