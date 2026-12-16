// e2e/support/load-keep.ts: what the load diagnostics keep of each launch past the scene root's removal. The probe
// directory also holds raw captures (heap snapshots, CPU profiles, memory readings) and their partial files, which a run
// whose output is uploaded must never carry (DL-12): only the probe's per-role, per-PID lines are kept.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { daemonPaths } from '@shared/daemon/files';
import { isProbeLines, keepSceneLines } from '../../e2e/support/load-keep';

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function scene() {
  const root = mkdtempSync(join(tmpdir(), 'load-keep-'));
  roots.push(root);
  const launch = join(root, 'diag-release');
  const probe = join(launch, 'probe');
  mkdirSync(join(launch, 'ud'), { recursive: true });
  mkdirSync(probe);
  return { root, launch, probe, out: join(root, 'out') };
}

describe('keepSceneLines', () => {
  test("only the probe's per-role, per-PID lines are kept: no raw or partial capture, request file or other file", () => {
    const { root, probe, out } = scene();
    const kept = ['engine-host-4242.jsonl', 'mawsd-17.jsonl', 'main-9.jsonl', 'pty-host-3.jsonl', 'render-host-55.jsonl'];
    const left = [
      'engine-host-4242-1.heapsnapshot',
      'engine-host-4242-2.heapsnapshot.partial',
      'engine-host-4242-3.cpuprofile',
      'engine-host-4242-4.cpuprofile.partial',
      'mawsd-17-1.memory.json',
      'mawsd-17-2.ask-1.memory.json.partial',
      'snapshot-request-engine-host',
      '.index-evict-request-engine-host.partial',
      'engine-host-4242.jsonl.partial',
      'stranger-1.jsonl',
      'engine-host-x.jsonl',
    ];
    for (const name of [...kept, ...left]) writeFileSync(join(probe, name), '{"secret":"raw"}\n');
    mkdirSync(join(probe, 'engine-host-5.jsonl')); // a directory under a line file's name is no line file
    symlinkSync(join(probe, 'engine-host-4242-1.heapsnapshot'), join(probe, 'main-10.jsonl')); // nor a link to a capture
    keepSceneLines(root, out);
    expect(readdirSync(join(out, 'kept', 'diag-release', 'probe')).sort()).toEqual([...kept].sort());
  });

  test('the names a line file may have', () => {
    expect(isProbeLines('engine-host-4242.jsonl')).toBe(true);
    expect(isProbeLines('engine-host-4242-1.heapsnapshot')).toBe(false);
    expect(isProbeLines('engine-host-4242.jsonl.partial')).toBe(false);
    expect(isProbeLines('../engine-host-4242.jsonl')).toBe(false);
  });

  test("the daemons' logs are kept off GitHub Actions only", () => {
    const { root, launch, probe, out } = scene();
    writeFileSync(join(probe, 'engine-host-4242.jsonl'), '{}\n');
    const log = daemonPaths(join(launch, 'ud')).log;
    mkdirSync(join(log, '..'), { recursive: true });
    writeFileSync(log, 'a log line\n');
    vi.stubEnv('GITHUB_ACTIONS', 'true');
    keepSceneLines(root, out);
    expect(readdirSync(join(out, 'kept', 'diag-release'))).toEqual(['probe']);
    vi.stubEnv('GITHUB_ACTIONS', '');
    keepSceneLines(root, out);
    expect(readdirSync(join(out, 'kept', 'diag-release')).sort()).toEqual(['mawsd.log', 'probe']);
  });
});
