// MAWS #1048: the V8 options of a daemon's or host's launch, decided from its runtime (launch-flags.ts), and the pinned
// Electron taking them as Node, where every unit and host spawn puts them.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { daemonV8Flags, isElectronRuntime, NO_MEMORY_POOL, YOUNG_GENERATION_CAP } from './launch-flags';

const REPO_ROOT = resolve(__dirname, '..', '..', '..');

describe('the V8 options of a launch', () => {
  it('are --no-memory-pool and the young generation’s cap on Electron’s runtime, and nothing on a plain Node', () => {
    expect(NO_MEMORY_POOL).toBe('--no-memory-pool');
    expect(YOUNG_GENERATION_CAP).toBe('--max-semi-space-size=8');
    expect(daemonV8Flags(true)).toEqual(['--no-memory-pool', '--max-semi-space-size=8']);
    expect(daemonV8Flags(false)).toEqual([]);
  });

  it('knows Electron’s runtime by process.versions.electron, which this suite’s plain Node lacks', () => {
    expect(isElectronRuntime({ electron: '44.4.5' })).toBe(true);
    expect(isElectronRuntime({})).toBe(false);
    expect(isElectronRuntime()).toBe(false);
  });

  // An Electron upgrade whose V8 lacks an option would refuse every daemon's and host's start ("bad option"): the
  // pinned binary, as Node, starts with them before the script and holds them in its execArgv
  it.skipIf(process.platform !== 'darwin')('are taken by the pinned Electron run as Node, before the script beside --disable-sigusr1', () => {
    const electron = join(REPO_ROOT, 'node_modules', 'electron', 'dist', readFileSync(join(REPO_ROOT, 'node_modules', 'electron', 'path.txt'), 'utf8').trim());
    const ran = spawnSync(electron, ['--disable-sigusr1', ...daemonV8Flags(true), '-p', 'JSON.stringify([process.versions.electron, process.execArgv])'], { env: { ELECTRON_RUN_AS_NODE: '1', PATH: process.env.PATH ?? '/usr/bin:/bin' }, encoding: 'utf8', timeout: 20_000 });
    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    const [version, execArgv] = JSON.parse(ran.stdout) as [string | undefined, string[]];
    expect(isElectronRuntime({ electron: version })).toBe(true);
    expect(execArgv.slice(0, 3)).toEqual(['--disable-sigusr1', '--no-memory-pool', '--max-semi-space-size=8']);
  });
});
