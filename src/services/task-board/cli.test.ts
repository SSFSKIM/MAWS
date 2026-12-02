// perf-under-load M0 (Interfaces §A): the board's CLI call is counted as `spawn.sminos` with its wall milliseconds while the
// probe is on, whatever its path, and only when it started; off, the call reads no clock.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectCounts } from '@shared/perf/load-probe';
import { runBoard } from './cli';

afterEach(() => vi.restoreAllMocks());

describe("the board CLI's spawn count", () => {
  it('counts a started run as spawn.sminos, not one that could not start', async () => {
    const stop = collectCounts();
    await expect(runBoard({ path: '/bin/cat', env: {} }, [], 'board', 5_000)).resolves.toMatchObject({ started: true, code: 0, stdout: 'board' });
    await expect(runBoard({ path: '/nonexistent/sminos', env: {} }, [], '', 5_000)).resolves.toEqual({ started: false });
    const counted = stop();
    expect(counted['spawn.sminos']).toEqual({ n: 1, bytes: null });
    expect(counted['spawn.sminos.ms']!.n).toBeGreaterThanOrEqual(0);
  });

  it('reads no clock while the probe is off', async () => {
    const now = vi.spyOn(performance, 'now');
    await expect(runBoard({ path: '/bin/cat', env: {} }, [], 'board', 5_000)).resolves.toMatchObject({ started: true });
    expect(now).not.toHaveBeenCalled();
  });
});
