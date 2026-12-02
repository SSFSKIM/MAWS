// The load probe's footprint reader (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M0): each process's
// physical footprint, the kernel's `phys_footprint` ledger that e2e:daemon-idle reads through proc_pid_rusage
// (test/support/daemon-idle.ts), here read with tools every Mac ships. `footprint --noCategories -f bytes` prints, per pid
// it found, a header `<name> [<pid>]: … Footprint: <n> B …` and under "Auxiliary data" `phys_footprint: <n> B`, that
// ledger's value; a pid it cannot find is a line on stderr and no section. `sysctl -n kern.memorystatus_vm_pressure_level`
// prints the kernel's memory pressure level (1 normal, 2 warning, 4 critical). Neither needs the developer tools, whose
// absence makes the system's python3 a stub that opens an install dialog on the person's screen.

export const FOOTPRINT_TOOL = '/usr/bin/footprint';
export const SYSCTL_TOOL = '/usr/sbin/sysctl';
export const PRESSURE_ARGS = ['-n', 'kern.memorystatus_vm_pressure_level'];

export const footprintArgs = (pids: readonly number[]): string[] => ['--noCategories', '-f', 'bytes', ...pids.flatMap((pid) => ['-p', String(pid)])];

/** `phys_footprint` in bytes by pid, for each pid `footprint` printed a section for. */
export function parseFootprint(text: string): Map<number, number> {
  const read = new Map<number, number>();
  let pid: number | null = null;
  for (const line of text.split('\n')) {
    const header = /\[(\d+)\]:.*Footprint:/.exec(line);
    if (header) {
      pid = Number(header[1]);
      continue;
    }
    const ledger = /^\s*phys_footprint:\s*(\d+) B\s*$/.exec(line);
    if (ledger && pid !== null && !read.has(pid)) read.set(pid, Number(ledger[1]));
  }
  return read;
}

/** The pressure level `sysctl -n` printed, or null for anything else. */
export function parsePressure(text: string): number | null {
  const level = Number(text.trim());
  return text.trim() !== '' && Number.isInteger(level) ? level : null;
}
