// One program run to its end for the pull requests, `gh` or `git`: a fixed argument list and no shell, the input written
// to it, a bound on what is kept and a time after which its whole process group is stopped.
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';

const KILL_AFTER_MS = 2_000;

export type SpawnFn = (program: string, argv: readonly string[], options: { cwd: string; env: Record<string, string>; detached: true; stdio: ['pipe', 'pipe', 'pipe'] }) => ChildProcess;
export type KillFn = (pid: number, signal: NodeJS.Signals) => void;

/** How it ended. `failure`: it was stopped, or never started (its words); `cut`: the start of its output was let go. */
export interface Run { exitCode: number | null; stdout: Buffer; stderr: string; failure: 'timeout' | 'overflow' | (string & {}) | null; cut: boolean; unread?: true /* run before the login shell answered (gh.ts) */ }

export const killGroup: KillFn = (pid, signal) => {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
};

export interface RunInput {
  program: string;
  argv: readonly string[];
  cwd: string;
  env: Record<string, string>;
  input: string | null;
  timeoutMs: number;
  bytes: number;
  keep: 'all' | 'end'; // more than `bytes` ends the run, or leaves its end
  children?: Set<ChildProcess>; // those that run now, for whoever must stop them
  spawn?: SpawnFn | undefined;
  kill?: KillFn | undefined;
}

export function runProgram({ program, argv, cwd, env, input, timeoutMs, bytes, keep, children, spawn = nodeSpawn as SpawnFn, kill = killGroup }: RunInput): Promise<Run> {
  return new Promise((resolve) => {
    const child = spawn(program, argv, { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    children?.add(child);
    let chunks: Buffer[] = [];
    let size = 0;
    let cut = false;
    let stderr = '';
    let failure: string | null = null;
    let settled = false;
    const stop = () => {
      const { pid } = child;
      if (pid === undefined) return;
      kill(pid, 'SIGTERM');
      setTimeout(() => kill(pid, 'SIGKILL'), KILL_AFTER_MS).unref();
    };
    const timer = setTimeout(() => {
      failure = 'timeout';
      stop();
    }, timeoutMs);
    const settle = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      children?.delete(child);
      const stdout = Buffer.concat(chunks);
      const long = keep === 'end' && stdout.length > bytes;
      resolve({ exitCode, stdout: long ? stdout.subarray(stdout.length - bytes) : stdout, stderr, failure, cut: cut || long });
    };
    child.stdout?.on('data', (data: Buffer) => {
      chunks.push(data);
      size += data.length;
      if (keep === 'all' && size > bytes) {
        failure ??= 'overflow';
        chunks = [];
        size = 0;
        stop();
      } else if (keep === 'end') {
        while (chunks.length > 1 && size - chunks[0]!.length >= bytes) {
          size -= chunks.shift()!.length;
          cut = true;
        }
      }
    });
    child.stderr?.on('data', (data: Buffer) => {
      if (stderr.length < 64 * 1024) stderr += data.toString('utf8');
    });
    child.on('error', (error: Error) => {
      failure ??= `could not start ${program.split('/').at(-1)!}: ${error.message}`;
      settle(null);
    });
    child.on('close', (code: number | null) => settle(failure === null ? code : null));
    child.stdin?.on('error', () => {}); // it ended before it read its input: its exit says why
    child.stdin?.end(input ?? '');
  });
}
