// The child processes of the SSH connection (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3, A33; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// The master and the evaluation run detached, each the leader of its own process group, so ending one ends what it
// started too: the askpass helpers it runs and the `ssh` of a jump host. Nothing may be left behind (A33), and nothing
// may hold an end open: a process ssh started can outlive it and keep its stderr, so every wait for a child's streams is
// bounded, after which the streams are destroyed.
import type { ChildProcess } from 'node:child_process';
import type { Writable } from 'node:stream';
import type { SshFailure, SshFailureReason } from './types';

export const OUTPUT_LIMIT = 4 * 1024 * 1024; // a command's stdout; past it the command fails rather than hand back a part
export const STDERR_TAIL = 64 * 1024; // the last bytes of a stderr kept, which is where ssh says why it stopped
export const GRACE_MS = 1_000;

export const failure = (reason: SshFailureReason, technical: string): SshFailure => ({ reason, technical });

export function isSshFailure(value: unknown): value is SshFailure {
  return typeof value === 'object' && value !== null && typeof (value as SshFailure).reason === 'string' && typeof (value as SshFailure).technical === 'string';
}

export function exited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function waitExit(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (exited(child) || child.pid === undefined) return resolve();
    child.once('exit', () => resolve());
  });
}

/**
 * Resolves once the child has exited and its streams are closed, or GRACE_MS after its exit with the streams destroyed:
 * a process it started may hold them open for good (a proxy that ignores SIGTERM).
 */
export function closed(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.pid === undefined) return resolve(); // it never started
    const streams = [child.stdin, child.stdout, child.stderr];
    if (exited(child) && [child.stdout, child.stderr].every((stream) => stream === null || stream.closed)) return resolve(); // as 'close' counts
    child.once('close', () => resolve());
    void waitExit(child).then(() => {
      const timer = setTimeout(() => {
        for (const stream of streams) stream?.destroy();
        resolve();
      }, GRACE_MS);
      child.once('close', () => clearTimeout(timer));
    });
  });
}

/** Signals a child, or the group it leads; a process already gone is not an error. */
export function signal(child: ChildProcess, group: boolean, sent: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    if (exited(child)) return; // once reaped, its number can be another process's (its group's too): never signalled
    if (group) process.kill(-child.pid, sent);
    else child.kill(sent);
  } catch {
    // ESRCH: nothing left to signal
  }
}

// Every ssh process started and not yet exited, by whether it leads a process group: what `killHeldNow` ends at exit.
const held = new Map<ChildProcess, boolean>();

/** Tracks a child that leads no group (a channel, a control request) until it exits, for `killHeldNow`. */
export function hold(child: ChildProcess, group = false): void {
  if (child.pid === undefined || exited(child)) return;
  held.set(child, group);
  child.once('exit', () => held.delete(child));
}

/** SIGKILL, synchronously, to every held child, and to the whole group of each that leads one: the app's last step. */
export function killHeldNow(): void {
  for (const [child, group] of held) {
    try {
      if (group) process.kill(-child.pid!, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch {
      // ESRCH: gone already
    }
  }
}

/**
 * A group leader's group is killed the moment the leader exits, however it ends: a process ssh started (a ProxyCommand,
 * a jump's ssh) stays in the group and may ignore SIGTERM, and nothing of the run may outlive it (A33). Safe to signal
 * then: a group id stays reserved while any process is in the group, so the number cannot yet name another's.
 */
export function holdGroup(child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) return;
  hold(child, true);
  child.once('exit', () => {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // ESRCH: the group ended with its leader
    }
  });
}

/** Ends a child (its group while it leads one): SIGTERM, SIGKILL after a grace, then its streams, bounded. */
export async function endProcess(child: ChildProcess, group: boolean): Promise<void> {
  if (child.pid === undefined) return;
  if (!exited(child)) {
    signal(child, group, 'SIGTERM');
    await Promise.race([waitExit(child), delay(GRACE_MS)]);
    if (!exited(child)) {
      signal(child, group, 'SIGKILL');
      await waitExit(child);
    }
  }
  await closed(child);
}

export type Collected = { code: number | null; stdout: string; stdoutClipped: boolean; stderr: string; error: Error | null };

/** Gathers a child's output to its close (bounded as `closed` is): stdout up to OUTPUT_LIMIT, stderr's tail. */
export function collect(child: ChildProcess): Promise<Collected> {
  const out = gather(child.stdout, 'head');
  const err = gather(child.stderr, 'tail');
  return new Promise((resolve) => {
    let error: Error | null = null;
    child.once('error', (spawnError) => {
      error = spawnError;
    });
    void closed(child).then(() => resolve({ code: child.exitCode, stdout: out.text(), stdoutClipped: out.clipped(), stderr: err.text(), error }));
  });
}

/**
 * A stream's text: its head up to OUTPUT_LIMIT (`clipped` past it), or its last STDERR_TAIL bytes from the first line that
 * starts in them: the line the cut fell in is dropped whole, so no fragment of it (an answer the machine echoed, which
 * a scrub of whole answers would miss) is kept.
 */
export function gather(stream: NodeJS.ReadableStream | null, keep: 'head' | 'tail'): { text(): string; clipped(): boolean } {
  const chunks: Buffer[] = [];
  let size = 0;
  let clipped = false;
  stream?.on('data', (chunk: Buffer) => {
    if (keep === 'head') {
      if (size + chunk.length > OUTPUT_LIMIT) clipped = true;
      if (size >= OUTPUT_LIMIT) return;
      const kept = chunk.subarray(0, OUTPUT_LIMIT - size);
      chunks.push(kept);
      size += kept.length;
      return;
    }
    chunks.push(chunk);
    size += chunk.length;
    while (chunks.length > 1 && size - chunks[0]!.length >= STDERR_TAIL) size -= chunks.shift()!.length;
  });
  return {
    text: () => {
      const all = Buffer.concat(chunks);
      if (keep === 'head' || all.length <= STDERR_TAIL) return all.toString('utf8');
      const tail = all.subarray(all.length - STDERR_TAIL);
      const start = tail.indexOf(0x0a);
      return start < 0 ? '' : tail.subarray(start + 1).toString('utf8'); // none: one line longer than the tail, all dropped
    },
    clipped: () => clipped,
  };
}

/**
 * Writes a channel's stdin and ends it. A stream that closes first ends the feeding (an iterator is returned); a source
 * that fails rejects, with stdin cut rather than ended, so the command is not handed a whole-looking input. Each wait for
 * `drain` takes its listeners off again, whichever of `drain` and `close` came.
 */
export async function feed(stdin: Writable, input: Uint8Array | string | AsyncIterable<Uint8Array> | undefined, onProgress?: (bytes: number) => void): Promise<void> {
  stdin.on('error', () => undefined); // EPIPE: the command ended without reading it all
  let sent = 0;
  const source: AsyncIterable<Uint8Array> | Iterable<Uint8Array> =
    input === undefined ? [] : typeof input === 'string' ? [Buffer.from(input)] : input instanceof Uint8Array ? [input] : input;
  try {
    for await (const chunk of source) {
      if (stdin.destroyed) break;
      if (!stdin.write(chunk)) {
        await new Promise<void>((resolve) => {
          const done = () => {
            stdin.off('drain', done);
            stdin.off('close', done);
            resolve();
          };
          stdin.on('drain', done);
          stdin.on('close', done);
        });
      }
      if (stdin.destroyed) break;
      sent += chunk.byteLength;
      onProgress?.(sent);
    }
  } catch (error) {
    stdin.destroy();
    throw error;
  }
  if (!stdin.destroyed) stdin.end();
}
