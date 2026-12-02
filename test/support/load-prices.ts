// The *prices* diagnostic (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1): each command form
// the services spawn, run 20 times under `/usr/bin/time -l` in the scene's checkout, priced as user plus system time per
// run. The 20 runs go in one timed loop, since the tool prints to a hundredth of a second and a quick form reads zero on
// its own. `sminos` is priced at the cost map's measured 0.135 s, since the scene's board is the Node stand-in. The
// counted scene's spawns by form times this list is M9's entry reading (Design §2).
import { spawnSync } from 'node:child_process';

// The forms as the services run them (src/services/git/service.ts, src/services/files/ignored.ts,
// src/engine-host/process-table.ts), keyed as the probe counts them (`spawn.<binary>.<form>`).
export const PRICE_FORMS: Record<string, string[]> = {
  'git.status': ['git', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal'],
  'git.rev-parse': ['git', 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'],
  'git.stash': ['git', 'stash', 'list', '--format=%H'],
  'git.remote': ['git', 'remote', 'get-url', 'origin'],
  'git.diff': ['git', 'diff', '--numstat', '-z', 'HEAD'],
  'git.diff.patch': ['git', 'diff', 'HEAD'],
  'git.ls-files': ['git', 'ls-files', '-z', '-c', '-o', '--exclude-standard', '--directory'],
  'git.ls-files.ignored': ['git', 'ls-files', '-z', '-o', '-i', '--exclude-standard', '--directory'],
  ps: ['ps', '-axo', 'pid=,ppid=,rss='],
};
export const SMINOS_PRICE_S = 0.135;

export function parseTime(stderr: string): { real: number; cpu: number } {
  const match = /(\d+(?:\.\d+)?) real\s+(\d+(?:\.\d+)?) user\s+(\d+(?:\.\d+)?) sys/.exec(stderr);
  if (!match) throw new Error(`/usr/bin/time printed no time line: ${stderr.slice(0, 200)}`);
  return { real: Number(match[1]), cpu: Math.round((Number(match[2]) + Number(match[3])) * 100) / 100 };
}

const quote = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/** One form run `runs` times in `cwd` inside one `/usr/bin/time -l`, its output discarded. */
export function priceForm(cwd: string, argv: readonly string[], runs = 20): { runs: number; cpuMsPerRun: number; realMsPerRun: number } {
  const loop = `i=0; while [ $i -lt ${runs} ]; do ${argv.map(quote).join(' ')} >/dev/null 2>&1; i=$((i+1)); done`;
  const run = spawnSync('/usr/bin/time', ['-l', '/bin/sh', '-c', loop], { cwd, encoding: 'utf8' });
  const { real, cpu } = parseTime(run.stderr);
  return { runs, cpuMsPerRun: Math.round((cpu * 1_000 * 100) / runs) / 100, realMsPerRun: Math.round((real * 1_000 * 100) / runs) / 100 };
}
