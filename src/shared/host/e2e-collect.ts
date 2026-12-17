// The load scene's collection trigger (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-67). P-mem reads
// each process's footprint after one memory-reducing collection at `cool`'s end, so the reading follows what the process
// still holds rather than whether V8 happened to release pages during `stream`. The scene collects main and the
// renderers from outside (Playwright's handle, CDP); a detached Node host (mawsd, the engine host, the pty host) has no
// such handle, so it collects itself on a signal, armed here.
//
// Armed under MAWS_E2E=1 alone, and only when the launch names a directory (MAWS_E2E_COLLECT_DIR): never in the
// product. Armed, it costs nothing while idle: a signal listener runs no timer and watches nothing, so it adds none of
// the wakeups the scene reads. The signal is SIGWINCH, whose default action is to ignore it, so one that reaches a
// process without the listener does nothing (an unhandled SIGUSR2 would end a Node process, and SIGUSR1 opens an
// inspector); no other listener in these processes shares it, unlike SIGUSR2's (the probe's, mawsd's e2e report).
//
// The listener states its own capability: once it is installed, `<dir>/<role>-<pid>.armed` names the role, the pid and
// the signal, and the scene signals only a pid whose file it finds, so a build without this module is never signalled
// and its reading stays unavailable. Each signal runs V8's last-resort collection (the idle collector's, which these
// processes already load) and answers with `<dir>/<role>-<pid>.<n>.json`: the count, how long it took and the heap
// before and after, or why it failed. A file is written whole and then renamed into place, so the scene never reads a
// part of one; a write that fails is dropped, never fatal. A capability that cannot be stated removes the listener again:
// a host the scene counts as unarmed never collects on a signal.
import { renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { getHeapStatistics } from 'node:v8';
import { lastResortCollect } from './idle-collect';

export const E2E_COLLECT_DIR_ENV = 'MAWS_E2E_COLLECT_DIR';
export const E2E_COLLECT_SIGNAL = 'SIGWINCH';

/** The file a process writes once its listener is installed: the capability the scene reads before it signals. */
export const collectArmedFile = (dir: string, role: string, pid: number): string => join(dir, `${role}-${pid}.armed`);
/** The answer to a process's `n`th signal, from 1. */
export const collectAnswerFile = (dir: string, role: string, pid: number, n: number): string => join(dir, `${role}-${pid}.${n}.json`);

export interface CollectArmed {
  role: string;
  pid: number;
  signal: string;
}
export type CollectAnswer = { role: string; pid: number; n: number; at: number } & ({ ms: number; heap: { before: HeapReading; after: HeapReading } } | { failed: string });
export interface HeapReading {
  used: number; // V8's used_heap_size, bytes
  physical: number; // V8's total_physical_size, bytes
}

export interface E2eCollectDeps {
  env?: Record<string, string | undefined>; // process.env
  pid?: number; // process.pid
  listen?(signal: string, run: () => void): () => void; // process.on, answering its removal
  collect?(): void; // lastResortCollect
  heap?(): HeapReading; // getHeapStatistics
  write?(path: string, text: string): void; // whole, then renamed into place
  now?(): number; // Date.now
}

const heapNow = (): HeapReading => {
  const { used_heap_size: used, total_physical_size: physical } = getHeapStatistics();
  return { used, physical };
};

const writeWhole = (path: string, text: string): void => {
  writeFileSync(`${path}.partial`, text);
  renameSync(`${path}.partial`, path);
};

/** Arms the trigger for `role` when the launch asks for it (see the header); answers whether it did. */
export function armE2eCollect(role: string, deps: E2eCollectDeps = {}): boolean {
  const env = deps.env ?? process.env;
  const dir = env[E2E_COLLECT_DIR_ENV];
  if (env.MAWS_E2E !== '1' || !dir || !isAbsolute(dir)) return false;
  const pid = deps.pid ?? process.pid;
  const collect = deps.collect ?? lastResortCollect;
  const heap = deps.heap ?? heapNow;
  const write = deps.write ?? writeWhole;
  const now = deps.now ?? Date.now;
  const listen =
    deps.listen ??
    ((signal: string, run: () => void) => {
      process.on(signal as NodeJS.Signals, run);
      return () => void process.removeListener(signal as NodeJS.Signals, run);
    });
  let n = 0;
  const answer = (body: CollectAnswer) => {
    try {
      write(collectAnswerFile(dir, role, pid, body.n), JSON.stringify(body));
    } catch {
      // never fatal: the scene reads a missing answer as no collection
    }
  };
  let live = true;
  const unlisten = listen(E2E_COLLECT_SIGNAL, () => {
    if (!live) return;
    n += 1;
    const at = now();
    try {
      const before = heap();
      const started = performance.now();
      collect();
      const ms = Math.round((performance.now() - started) * 100) / 100;
      answer({ role, pid, n, at, ms, heap: { before, after: heap() } });
    } catch (error) {
      answer({ role, pid, n, at, failed: error instanceof Error ? error.message : String(error) });
    }
  });
  // stated only once the listener is installed: the scene signals no process that has not written this
  try {
    write(collectArmedFile(dir, role, pid), JSON.stringify({ role, pid, signal: E2E_COLLECT_SIGNAL } satisfies CollectArmed));
  } catch {
    // unstated: the scene will not signal it, and a stray signal collects nothing
    live = false;
    unlisten();
    return false;
  }
  return true;
}
