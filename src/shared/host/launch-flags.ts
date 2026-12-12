// MAWS #1048 (board 951, performance under load): the V8 options a long-lived MAWS daemon or host (mawsd, the engine
// host, the pty host) is launched with when it runs the Electron binary as Node. Both must be launch arguments (before
// the script, beside `--disable-sigusr1`): V8 sets the pool and the heap's spaces up as it initialises, so
// `v8.setFlagsFromString` at runtime is too late. Electron's V8 alone: a plain Node (Linux's pinned runtime,
// node-floor.ts) refuses a V8 option it lacks ("bad option", exit 9) and the daemon would never start, so each launch
// decides from what its runtime is, not from the platform.

// V8 15's global memory pool keeps the heap pages a major GC frees: V8's heap statistics drop, the pages stay resident,
// and in run-as-node mode neither the pool's timed release (--memory-pool-timeout) nor a last-resort GC ever returns
// them, so a daemon holds hundreds of MiB that V8 no longer counts. With the pool off they go back to the OS at once.
export const NO_MEMORY_POOL = '--no-memory-pool';

// The young generation's cap, in MiB (DL-64, on trial until the A/B load run decides it; drop it from daemonV8Flags to
// undo it). With the pool off, scratch processes still kept about 50 MiB in V8's cage once the heap had dropped to a
// few MiB, mostly in V8-page-sized regions; it tracked the young generation's peak (about 55 MiB at the default, about
// 5 MiB at a 2 MiB cap) and did not accumulate over repeated grow and shrink cycles. The cost is more scavenges (at
// 2 MiB, 14 times as many in a synthetic churn and about 30% more total pause); 8 MiB is the middle being tried. A
// daemon on a real profile holds more outside its heap than one young generation, so this explains part of it at most.
export const YOUNG_GENERATION_CAP = '--max-semi-space-size=8';

// Whether a runtime is Electron's binary: `process.versions.electron` is set in it, run as Node or not, and in no plain
// Node.
export function isElectronRuntime(versions: { readonly electron?: string } = process.versions): boolean {
  return typeof versions.electron === 'string';
}

// The V8 options for a daemon's or host's launch on a runtime that is (`electron`) or is not Electron's binary.
export function daemonV8Flags(electron: boolean): string[] {
  return electron ? [NO_MEMORY_POOL, YOUNG_GENERATION_CAP] : [];
}
