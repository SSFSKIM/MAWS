// An exclusive lock on a file, as flock(1) takes it (P5 O5 M6's render install, `render-install.ts`; board ticket 934's
// `mawsd install` of a Linux release, `install.ts`). flock(1) is util-linux's: the locks are Linux's, and stock macOS has
// none, so nothing on a Mac's path takes one.
// Spec: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M1.
// Charter: docs/charter.md, parent pin blob 254d00aa419ca4504aa17c4582d583837fca6990 at master 5fc131cb7.
import { spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';

const CONTENDED = 1; // flock's exit when another holds the lock: at once under --nonblock, or past --wait

// An exclusive lock on `path`, resolved once held, with its release; `waiting` is called once if another holder makes it
// wait. With `timeoutMs`, a wait longer than that rejects with LockTimeout and leaves the lock to its holder (board
// ticket 934: `mawsd install --if-newer`, which the app runs over SSH and which must not activate long after a cancel;
// the render install waits as long as it takes).
export type FileLock = (path: string, waiting: () => void, options?: { timeoutMs?: number }) => Promise<() => void>;

export class LockTimeout extends Error {
  constructor(
    readonly path: string,
    readonly timeoutMs: number,
  ) {
    super(`another holder kept ${path} for ${Math.ceil(timeoutMs / 1000)} s`);
    this.name = 'LockTimeout';
  }
}

// The lock as flock(1) takes it (util-linux; the runtime is Linux's): on this process's own open file description of the
// lock file, handed to `flock` as its fd 3 and to no other child (Node opens files close-on-exec; only that spawn's
// stdio carries it). A flock(2) lock belongs to the description, so it outlives the `flock` child and lasts until the
// release closes the fd or this process ends; nothing else can drop it mid-transaction. Tried without blocking first,
// so a wait is said once.
export async function flockFile(path: string, waiting: () => void, options: { timeoutMs?: number } = {}): Promise<() => void> {
  const fd = openSync(path, 'a', 0o600);
  try {
    if (!(await flockOn(fd, path, { nonblock: true }))) {
      waiting();
      if (!(await flockOn(fd, path, { waitS: options.timeoutMs === undefined ? null : Math.max(1, Math.ceil(options.timeoutMs / 1000)) }))) throw new LockTimeout(path, options.timeoutMs!);
    }
  } catch (error) {
    closeSync(fd);
    throw error;
  }
  return () => closeSync(fd);
}

// `flock --exclusive [--nonblock | --wait <s>] 3` on `fd`: whether it took the lock (false: another holds it, without
// blocking or past the wait; flock exits 1 for both)
function flockOn(fd: number, path: string, how: { nonblock: true } | { waitS: number | null }): Promise<boolean> {
  const nonblock = 'nonblock' in how;
  const bounded = !nonblock && how.waitS !== null;
  return new Promise((resolve, reject) => {
    const child = spawn('flock', ['--exclusive', ...(nonblock ? ['--nonblock'] : bounded ? ['--wait', String(how.waitS)] : []), '3'], { stdio: ['ignore', 'ignore', 'pipe', fd] });
    let err = '';
    child.stderr!.setEncoding('utf8').on('data', (chunk: string) => (err += chunk)); // stdio[2] is a pipe
    child.once('error', (error) => reject(new Error(`cannot lock ${path}: flock (util-linux) did not run (${error.message})`, { cause: error })));
    child.once('close', (code, signal) => {
      if (code === 0) resolve(true);
      else if ((nonblock || bounded) && code === CONTENDED) resolve(false);
      else reject(new Error(`cannot lock ${path}: flock exited ${code ?? signal}${err.trim() === '' ? '' : `: ${err.trim()}`}`));
    });
  });
}
