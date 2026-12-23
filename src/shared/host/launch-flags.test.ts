// MAWS #1048: the memory-pool option of a daemon's or host's launch, decided from its runtime (launch-flags.ts), and
// the pinned Electron taking it as Node, where every unit and host spawn puts it.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isElectronRuntime, memoryPoolFlags, NO_MEMORY_POOL } from './launch-flags';

const REPO_ROOT = resolve(__dirname, '..', '..', '..');

describe('the memory-pool option of a launch', () => {
  it('is --no-memory-pool on Electron’s runtime and nothing on a plain Node', () => {
    expect(NO_MEMORY_POOL).toBe('--no-memory-pool');
    expect(memoryPoolFlags(true)).toEqual(['--no-memory-pool']);
    expect(memoryPoolFlags(false)).toEqual([]);
  });

  it('knows Electron’s runtime by process.versions.electron, which this suite’s plain Node lacks', () => {
    expect(isElectronRuntime({ electron: '44.13.3' })).toBe(true);
    expect(isElectronRuntime({})).toBe(false);
    expect(isElectronRuntime()).toBe(false);
  });

  // An Electron upgrade whose V8 lacks the option would refuse every daemon's and host's start ("bad option"): the
  // pinned binary, as Node, starts with it before the script and holds it in its execArgv
  it.skipIf(process.platform !== 'darwin')('is taken by the pinned Electron run as Node, before the script beside --disable-sigusr1', () => {
    const electron = join(REPO_ROOT, 'node_modules', 'electron', 'dist', readFileSync(join(REPO_ROOT, 'node_modules', 'electron', 'path.txt'), 'utf8').trim());
    const ran = spawnSync(electron, ['--disable-sigusr1', NO_MEMORY_POOL, '-p', 'JSON.stringify([process.versions.electron, process.execArgv])'], { env: { ELECTRON_RUN_AS_NODE: '1', PATH: process.env.PATH ?? '/usr/bin:/bin' }, encoding: 'utf8', timeout: 20_000 });
    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    const [version, execArgv] = JSON.parse(ran.stdout) as [string | undefined, string[]];
    expect(isElectronRuntime({ electron: version })).toBe(true);
    expect(execArgv.slice(0, 2)).toEqual(['--disable-sigusr1', '--no-memory-pool']);
  });
});
