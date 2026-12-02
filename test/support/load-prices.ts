// The *prices* diagnostic (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1): each command form
// the services spawn, run under `/usr/bin/time -l` in the scene's checkout, priced as user plus system time per run. The
// runs go in timed loops of 20, since the tool prints to a hundredth of a second and a quick form reads zero on its own;
// three loops give the price's median and spread. A run that fails refuses the price: a failing form costs another
// amount than the one the services pay. `sminos` is priced at the cost map's measured 0.135 s, since the scene's board is
// the Node stand-in. The counted scene's spawns by form times this list is M9's entry reading (Design §2).
import { spawnSync } from 'node:child_process';

// The forms as the services run them (src/services/git/service.ts, src/services/files/ignored.ts,
// src/engine-host/holder/descendants.ts, src/engine-host/process-table.ts), keyed by the name the probe counts them under
// (src/services/git/runner.ts `gitSubcommand`: git by its subcommand alone; ps by its read). Where the counter folds two
// forms into one name, each is priced and the name's price is the dearest (`priceName`): the count cannot tell which ran.
// `spawn.ps` is the reads counted under no form (the table's tree and a process's start time): `spawn.ps` less its forms.
export const PRICE_FORMS: Record<string, Record<string, string[]>> = {
  'spawn.git.status': { status: ['git', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal'] },
  'spawn.git.rev-parse': { paths: ['git', 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'] },
  'spawn.git.stash': { list: ['git', 'stash', 'list', '--format=%H'] },
  'spawn.git.remote': { origin: ['git', 'remote', 'get-url', 'origin'] },
  'spawn.git.diff': { numstat: ['git', 'diff', '--numstat', '-z', 'HEAD'], patch: ['git', 'diff', 'HEAD'] },
  'spawn.git.ls-files': { listing: ['git', 'ls-files', '-z', '-c', '-o', '--exclude-standard', '--directory'], ignored: ['git', 'ls-files', '-z', '-o', '-i', '--exclude-standard', '--directory'] },
  'spawn.ps.all': { census: ['ps', '-axo', 'pid=,ppid=,rss='] },
  'spawn.ps.trees': { detail: ['ps', '-o', 'pid=,ppid=,rss=,stat=,lstart=,command=', '-p', '1'] },
  'spawn.ps': { tree: ['ps', '-axo', 'pid=,ppid=,rss=,stat=,lstart=,command='], start: ['ps', '-o', 'lstart=', '-p', '1'] },
};
export const SMINOS_PRICE_S = 0.135;

export function parseTime(stderr: string): { real: number; cpu: number } {
  const match = /(\d+(?:\.\d+)?) real\s+(\d+(?:\.\d+)?) user\s+(\d+(?:\.\d+)?) sys/.exec(stderr);
  if (!match) throw new Error('/usr/bin/time printed no time line');
  return { real: Number(match[1]), cpu: Math.round((Number(match[2]) + Number(match[3])) * 100) / 100 };
}

const quote = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;
const FAILED = 97; // the loop's exit when a run fails
const spreadOf = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return { median: sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2, min: sorted[0]!, max: sorted.at(-1)! };
};
const perRun = (seconds: number, runs: number) => Math.round((seconds * 1_000 * 100) / runs) / 100;

export interface FormPrice {
  runs: number; // per loop
  loops: number;
  cpuMsPerRun: { median: number; min: number; max: number };
  realMsPerRun: { median: number; min: number; max: number };
}

/** One form run `runs` times in `cwd` in each of `loops` timed loops, its output discarded; refused if any run fails. */
export function priceForm(cwd: string, argv: readonly string[], runs = 20, loops = 3): FormPrice {
  const loop = `i=0; while [ $i -lt ${runs} ]; do ${argv.map(quote).join(' ')} >/dev/null 2>&1 || exit ${FAILED}; i=$((i+1)); done`;
  const cpu: number[] = [];
  const real: number[] = [];
  for (let l = 0; l < loops; l += 1) {
    const run = spawnSync('/usr/bin/time', ['-l', '/bin/sh', '-c', loop], { cwd, encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`${argv[0]} ${argv[1] ?? ''}: a run failed (exit ${run.status ?? run.signal})`);
    const time = parseTime(run.stderr);
    cpu.push(perRun(time.cpu, runs));
    real.push(perRun(time.real, runs));
  }
  return { runs, loops, cpuMsPerRun: spreadOf(cpu), realMsPerRun: spreadOf(real) };
}

/** A counted name's price: each of its forms priced, the name at its dearest form's median. */
export function priceName(cwd: string, forms: Record<string, readonly string[]>, runs = 20, loops = 3): { cpuMsPerRun: number; forms: Record<string, FormPrice> } {
  const priced = Object.fromEntries(Object.entries(forms).map(([form, argv]) => [form, priceForm(cwd, argv, runs, loops)]));
  return { cpuMsPerRun: Math.max(...Object.values(priced).map((p) => p.cpuMsPerRun.median)), forms: priced };
}
