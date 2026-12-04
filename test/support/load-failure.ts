// A failed reading as the load scene's uploaded files say it (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md,
// M1; DL-12): the operation that failed, by a fixed name, and a code from a closed form: a system error's own code
// (ENOENT, ESRCH, ENOBUFS, ...) or `failed`. An error's message can carry a path or a process's command line, so it
// never leaves.
export type FailedOperation = 'app-metrics' | 'process-table' | 'footprints' | 'write';

export function failureOf(operation: FailedOperation, error: unknown): { operation: FailedOperation; code: string } {
  const code = typeof error === 'object' && error !== null && 'code' in error ? (error as { code: unknown }).code : null;
  return { operation, code: typeof code === 'string' && /^E[A-Z0-9]{1,15}$/.test(code) ? code : 'failed' };
}
