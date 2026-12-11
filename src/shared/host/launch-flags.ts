// MAWS #1048 (board 951, performance under load): the V8 option a long-lived MAWS daemon or host (mawsd, the engine
// host, the pty host) is launched with when it runs the Electron binary as Node. V8 15's global memory pool keeps the
// heap pages a major GC frees: V8's heap statistics drop, the pages stay resident, and in run-as-node mode neither the
// pool's timed release (--memory-pool-timeout) nor a last-resort GC ever returns them, so a daemon holds hundreds of
// MiB that V8 no longer counts. With the pool off they go back to the OS at once. It must be a launch argument (before
// the script, beside `--disable-sigusr1`): the pool is set up as V8 initialises, so `v8.setFlagsFromString` at runtime
// is too late. Electron's V8 alone: a plain Node (Linux's pinned runtime, node-floor.ts) refuses a V8 option its V8
// lacks ("bad option", exit 9) and the daemon would never start, so each launch decides from what its runtime is, not
// from the platform.
export const NO_MEMORY_POOL = '--no-memory-pool';

// Whether a runtime is Electron's binary: `process.versions.electron` is set in it, run as Node or not, and in no plain
// Node.
export function isElectronRuntime(versions: { readonly electron?: string } = process.versions): boolean {
  return typeof versions.electron === 'string';
}

// The V8 options for a daemon's or host's launch on a runtime that is (`electron`) or is not Electron's binary.
export function memoryPoolFlags(electron: boolean): string[] {
  return electron ? [NO_MEMORY_POOL] : [];
}
