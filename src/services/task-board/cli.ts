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
//
// The Task Board's B7 (M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32, Y19, Y20): `stage` reads a
// file's bytes on its standard input, handed from a descriptor of the service's own (an upload's nameless file), and
// `file` writes a file's bytes on its standard output, which are written into such a file as they come and bounded.
import { execFile, spawn } from 'node:child_process';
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

/**
 * What a run of the command came to; a started run says whether its output passed its bound (`BOARD_OUTPUT_MAX`, or a
 * sink's `max`), and, where its output went to a sink, how many bytes were written there.
 */
export type BoardRun = Extract<SminosRun, { started: false }> | (Extract<SminosRun, { started: true }> & { overflowed: boolean; written?: number; aborted?: true });

/** The command's standard input: a text, or a descriptor it reads from where it stands (an upload's nameless file). */
export type BoardInput = string | { fd: number };

/**
 * Where a run's standard output goes instead of being kept as text (B7): each piece written at its offset, in order,
 * the next read only once the last is written. Past `max` bytes the command is ended and the run is `overflowed`. Such a
 * run's time bound is on its silence: each piece starts it again, so a large file is not ended for being large.
 */
export interface BoardSink {
  max: number;
  write(piece: Uint8Array, at: number): Promise<unknown>;
}

const STDERR_MAX = 64 * 1024; // what is kept of a byte run's standard error: a refusal's sentence

const KILL_GRACE_MS = 500; // after the bound's SIGTERM, how long the command has before SIGKILL
const OVERFLOW = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';

/**
 * Runs the command once, with `input` on standard input, as `runSminos` does: at `timeoutMs` it answers timed out
 * whatever the command does, sends it SIGTERM, and SIGKILL after a short grace. An output past `BOARD_OUTPUT_MAX` ends
 * the command and is answered `overflowed`, its output not kept. Never rejects. With a descriptor for its input or a
 * sink for its output (B7), the bytes go between the command and the service's own files, never through memory whole.
 * An `abort` that fires ends the command as the bound does and answers `aborted` at once; one already fired starts none.
 */
export function runBoard(cli: Pick<SminosCli, 'path' | 'env'>, args: readonly string[], input: BoardInput, timeoutMs: number, sink?: BoardSink, abort?: AbortSignal): Promise<BoardRun> {
  if (abort?.aborted) return Promise.resolve({ started: false });
  if (typeof input !== 'string' || sink !== undefined) return runBytes(cli, args, input, timeoutMs, sink, abort);
  const started = probing() ? performance.now() : null; // perf-under-load M0: measured only while the probe is on
  return new Promise((resolve) => {
    let settled = false; // `settle` runs only from callbacks, after `bound` is set
    const settle = (run: BoardRun) => {
      if (settled) return;
      settled = true;
      clearTimeout(bound);
      abort?.removeEventListener('abort', aborted);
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
    const end = () => {
      child.kill('SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, KILL_GRACE_MS).unref();
    };
    const bound = setTimeout(() => {
      settle({ started: true, code: null, timedOut: true, overflowed: false, stdout: '', stderr: '' });
      end();
    }, timeoutMs);
    function aborted() {
      settle({ started: true, code: null, timedOut: false, overflowed: false, stdout: '', stderr: '', aborted: true });
      end();
    }
    abort?.addEventListener('abort', aborted, { once: true });
    child.stdin?.on('error', () => {}); // a command that exits before reading its input closes the pipe: its exit says why
    child.stdin?.end(input);
  });
}

// A run whose input is a descriptor or whose output goes to a sink: spawned, its standard output read piece by piece.
function runBytes(cli: Pick<SminosCli, 'path' | 'env'>, args: readonly string[], input: BoardInput, timeoutMs: number, sink: BoardSink | undefined, abort: AbortSignal | undefined): Promise<BoardRun> {
  const started = probing() ? performance.now() : null; // perf-under-load M0
  return new Promise((resolve) => {
    let settled = false; // `settle` runs only from callbacks, after `bound` is set
    const settle = (run: BoardRun) => {
      if (settled) return;
      settled = true;
      clearTimeout(bound);
      abort?.removeEventListener('abort', aborted);
      if (started !== null && run.started) countSpawn('sminos', performance.now() - started); // perf-under-load M0
      resolve(run);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(cli.path, [...args], { env: cli.env, stdio: [typeof input === 'string' ? 'pipe' : input.fd, 'pipe', 'pipe'], windowsHide: true });
    } catch {
      return resolve({ started: false });
    }
    const end = () => {
      child.kill('SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, KILL_GRACE_MS).unref();
    };
    let overflowed = false;
    let broken = false; // a piece the sink could not take
    let written = 0;
    let copying: Promise<unknown> = Promise.resolve();
    const text: Buffer[] = [];
    let textBytes = 0;
    const errors: Buffer[] = [];
    let errorBytes = 0;
    child.on('error', () => {
      if (child.pid === undefined) settle({ started: false });
    });
    child.stdout!.on('data', (piece: Buffer) => {
      if (overflowed || broken) return;
      if (sink === undefined) {
        textBytes += piece.length;
        if (textBytes > BOARD_OUTPUT_MAX) {
          overflowed = true;
          return end();
        }
        text.push(piece);
        return;
      }
      if (written + piece.length > sink.max) {
        overflowed = true;
        return end();
      }
      const at = written;
      written += piece.length;
      clearTimeout(bound);
      bound = setTimeout(late, timeoutMs);
      child.stdout!.pause(); // the next piece is read once this one is written
      copying = copying
        .then(() => sink.write(piece, at))
        .then(
          () => child.stdout!.resume(),
          () => {
            broken = true;
            child.stdout!.resume();
            end();
          },
        );
    });
    child.stderr!.on('data', (piece: Buffer) => {
      if (errorBytes >= STDERR_MAX) return;
      errors.push(piece.subarray(0, STDERR_MAX - errorBytes));
      errorBytes += piece.length;
    });
    child.on('close', (code) => {
      if (child.pid === undefined) return settle({ started: false });
      void copying.then(() => {
        if (overflowed) return settle({ started: true, code: null, timedOut: false, overflowed: true, stdout: '', stderr: '' });
        const stderr = Buffer.concat(errors).toString('utf8');
        settle({ started: true, code: broken ? null : code, timedOut: false, overflowed: false, stdout: Buffer.concat(text).toString('utf8'), stderr, ...(sink !== undefined && { written }) });
      });
    });
    const late = () => {
      settle({ started: true, code: null, timedOut: true, overflowed: false, stdout: '', stderr: '' });
      end();
    };
    let bound = setTimeout(late, timeoutMs);
    function aborted() {
      settle({ started: true, code: null, timedOut: false, overflowed: false, stdout: '', stderr: '', aborted: true });
      end();
    }
    abort?.addEventListener('abort', aborted, { once: true });
    if (typeof input === 'string') {
      child.stdin!.on('error', () => {}); // a command that exits before reading its input closes the pipe
      child.stdin!.end(input);
    }
  });
}
