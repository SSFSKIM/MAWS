// The physical footprint reader (macOS), shared by e2e:daemon-idle (test/support/daemon-idle.ts) and the load probe's
// once-a-minute machine reading in `mawsd` (./load-probe.ts; docs/doperpowers/specs/2026-12-02-perf-under-load-design.md,
// M0), so both read a process's memory the same way. It spawns nothing itself: each caller runs FOOTPRINT_READER through
// its own python3 and parses what it printed here.

// The footprint reader (macOS): libproc's proc_pid_rusage, which needs no task port, no root and no TCC grant for a
// process of the same user, so it reads a hardened-runtime binary such as Electron's. It runs through the system's python3
// (ctypes, no package), one call for every pid, and prints per pid `<pid> <ri_phys_footprint>
// <ri_resident_size> <ticks> <idle wakeups> <interrupt wakeups> <pageins>`, the sizes in bytes, or `<pid> errno <n>`.
// RUSAGE_INFO_V0's struct is 12 64-bit words: the 16-byte uuid, then user and system time (words 2 and 3, summed as
// ticks: mach absolute time units, which the timebase turns into nanoseconds), idle and interrupt wakeups (4, 5), pageins
// (6), wired size, resident size (8), footprint (9). Before the pids, one `machine` line from the same call: the
// kernel's memory pressure level (kern.memorystatus_vm_pressure_level: 1 normal, 2 warning, 4 critical; `-` when the
// sysctl fails) and mach_timebase_info's numerator and denominator. The fields beyond the two sizes are recorded, read
// by no verdict (the O17 footprint fix: what the machine and each process did while a footprint moved).
export const FOOTPRINT_READER = `
import ctypes, sys
libproc = ctypes.CDLL('/usr/lib/libproc.dylib', use_errno=True)
libc = ctypes.CDLL('/usr/lib/libSystem.B.dylib', use_errno=True)
level = ctypes.c_int(0)
size = ctypes.c_size_t(ctypes.sizeof(level))
read = libc.sysctlbyname(b'kern.memorystatus_vm_pressure_level', ctypes.byref(level), ctypes.byref(size), None, ctypes.c_size_t(0)) == 0
class Timebase(ctypes.Structure): _fields_ = [('numer', ctypes.c_uint32), ('denom', ctypes.c_uint32)]
timebase = Timebase()
libc.mach_timebase_info(ctypes.byref(timebase))
print('machine', level.value if read else '-', timebase.numer, timebase.denom)
for pid in sys.argv[1:]:
    info = (ctypes.c_uint64 * 12)()
    if libproc.proc_pid_rusage(int(pid), 0, info) == 0: print(pid, info[9], info[8], info[2] + info[3], info[4], info[5], info[6])
    else: print(pid, 'errno', ctypes.get_errno())
`;

// What a process did, cumulative since its start, as proc_pid_rusage counts it; recorded per sample, read by no verdict.
export interface ProcessActivity {
  cpuTicks: number; // user and system time in mach absolute time units (× timebase.numer / timebase.denom = ns)
  idleWakeups: number; // package idle wakeups
  interruptWakeups: number;
  pageins: number;
}

export interface Footprint extends ProcessActivity {
  footprintKiB: number;
  residentKiB: number;
}

export interface ReaderMachine {
  pressureLevel: number | null; // kern.memorystatus_vm_pressure_level; null when the sysctl failed
  timebase: { numer: number; denom: number };
}

// The reader's output, by pid: a pid it could not read (gone, or not ours) gives the call's errno. A pid with no line,
// or a line of another form, is the reader failing, and throws quoting what it printed.
export function footprints(text: string, pids: readonly number[]): Map<number, Footprint | { errno: number }> {
  const lines = new Map(text.split('\n').map((line) => [line.split(' ')[0], line] as const));
  return new Map(
    pids.map((pid): [number, Footprint | { errno: number }] => {
      const line = lines.get(String(pid)) ?? '';
      const failed = new RegExp(`^${pid} errno (\\d+)$`).exec(line);
      if (failed) return [pid, { errno: Number(failed[1]) }];
      const match = new RegExp(`^${pid} (\\d+) (\\d+) (\\d+) (\\d+) (\\d+) (\\d+)$`).exec(line);
      if (!match) throw new Error(`the footprint reader printed no line for pid ${pid}: ${JSON.stringify(text)}`);
      const [footprint, resident, cpuTicks, idleWakeups, interruptWakeups, pageins] = match.slice(1).map(Number) as [number, number, number, number, number, number];
      return [pid, { footprintKiB: footprint / 1_024, residentKiB: resident / 1_024, cpuTicks, idleWakeups, interruptWakeups, pageins }];
    }),
  );
}

// The reader's `machine` line. Its absence, or another form, is the reader failing, and throws quoting what it printed.
export function readerMachine(text: string): ReaderMachine {
  const match = /^machine (\d+|-) (\d+) (\d+)$/m.exec(text);
  if (!match) throw new Error(`the footprint reader printed no machine line: ${JSON.stringify(text)}`);
  return { pressureLevel: match[1] === '-' ? null : Number(match[1]), timebase: { numer: Number(match[2]), denom: Number(match[3]) } };
}
