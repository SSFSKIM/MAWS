// How the board's service runs `sminos` (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §8, P6, P22).
// The command is the one C3's locator finds and proves (src/services/sheet/locate.ts), run as the sheet's door runs it:
// `execFile`, no shell, the input on standard input, a bound after which it is ended. Two things are the board's own.
// Its output bound: a reader prints the whole board, which 500 open tasks with bodies near their limit can make far
// larger than the sheet door's 4 MiB, so a reader's answer may be up to 32 MiB, and past that it is not read at all (no
// board anyone keeps comes near it; the cap keeps one read from holding the daemon's memory without limit). And its
// environment: the door refuses a caller that is a session (`CLAUDE_CODE_SESSION_ID` set; exit 3), and a daemon
// started from a session's shell hands that session's variables on, through its own environment and through the login
// shell it captured, so every variable of PARENT_SESSION_VARIABLES is removed from what the locator is given to run the
// command with, for the probe and the readers as for the door.
import { execFile } from 'node:child_process';
import { countSpawn, probing } from '@shared/perf/load-probe'; // perf-under-load M0
import { PARENT_SESSION_VARIABLES } from '@shared/host/session-variables';
import type { SminosCli, SminosRun } from '../sheet/door';

/** A reader's answer past this many bytes is not read: the board is too large to read (P22). */
export const BOARD_OUTPUT_MAX = 32 * 1024 * 1024;

const parentSession = new Set<string>(PARENT_SESSION_VARIABLES);

/** An environment without the parent session's variables: the `shell` the locator is given (P6). */
export function boardEnvironment(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) if (value !== undefined && !parentSession.has(name)) out[name] = value;
  return out;
}

/** What a run of the command came to; a started run says whether its output passed `BOARD_OUTPUT_MAX`. */
export type BoardRun = Extract<SminosRun, { started: false }> | (Extract<SminosRun, { started: true }> & { overflowed: boolean });

const KILL_GRACE_MS = 500; // after the bound's SIGTERM, how long the command has before SIGKILL
const OVERFLOW = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';

/**
 * Runs the command once, with `input` on standard input, as `runSminos` does: at `timeoutMs` it answers timed out
 * whatever the command does, sends it SIGTERM, and SIGKILL after a short grace. An output past `BOARD_OUTPUT_MAX` ends
 * the command and is answered `overflowed`, its output not kept. Never rejects.
 */
export function runBoard(cli: Pick<SminosCli, 'path' | 'env'>, args: readonly string[], input: string, timeoutMs: number): Promise<BoardRun> {
  const started = probing() ? performance.now() : null; // perf-under-load M0: measured only while the probe is on
  return new Promise((resolve) => {
    let settled = false; // `settle` runs only from callbacks, after `bound` is set
    const settle = (run: BoardRun) => {
      if (settled) return;
      settled = true;
      clearTimeout(bound);
      if (started !== null && run.started) countSpawn('sminos', performance.now() - started); // perf-under-load M0: the board's CLI, whatever its path
      resolve(run);
    };
    const child = execFile(cli.path, args, { env: cli.env, maxBuffer: BOARD_OUTPUT_MAX, encoding: 'utf8', windowsHide: true }, (error, stdout, stderr) => {
      if (error === null) return settle({ started: true, code: 0, timedOut: false, overflowed: false, stdout, stderr });
      const code = (error as NodeJS.ErrnoException & { code?: unknown }).code;
      if (code === OVERFLOW) return settle({ started: true, code: null, timedOut: false, overflowed: true, stdout: '', stderr: '' });
      // A spawn failure carries the system's code (`ENOENT`, `EACCES`); an exit, its number.
      if (typeof code === 'string' && child.pid === undefined) return settle({ started: false });
      settle({ started: true, code: typeof code === 'number' ? code : null, timedOut: false, overflowed: false, stdout, stderr });
    });
    const bound = setTimeout(() => {
      settle({ started: true, code: null, timedOut: true, overflowed: false, stdout: '', stderr: '' });
      child.kill('SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, KILL_GRACE_MS).unref();
    }, timeoutMs);
    child.stdin?.on('error', () => {}); // a command that exits before reading its input closes the pipe: its exit says why
    child.stdin?.end(input);
  });
}
