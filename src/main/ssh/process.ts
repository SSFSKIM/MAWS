// The child processes of the SSH connection (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3, A33; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// The master and the evaluation run detached, each the leader of its own process group, so ending one ends what it
// started too: the askpass helpers it runs and the `ssh` of a jump host. Nothing may be left behind (A33).
import type { ChildProcess } from 'node:child_process';
import type { SshFailure, SshFailureReason } from './types';

export const OUTPUT_LIMIT = 4 * 1024 * 1024; // per stream; the rest is dropped

export const failure = (reason: SshFailureReason, technical: string): SshFailure => ({ reason, technical });

export function isSshFailure(value: unknown): value is SshFailure {
  return typeof value === 'object' && value !== null && typeof (value as SshFailure).reason === 'string' && typeof (value as SshFailure).technical === 'string';
}

export function exited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

/** Resolves once the child has exited and its streams are drained. */
export function closed(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (exited(child) && (child.stdout?.readableEnded ?? true) && (child.stderr?.readableEnded ?? true)) return resolve();
    child.once('close', () => resolve());
    child.once('error', () => resolve());
  });
}

/** Signals a child, or the group it leads; a process already gone is not an error. */
export function signal(child: ChildProcess, group: boolean, sent: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    if (exited(child)) return;
    if (group) process.kill(-child.pid, sent);
    else child.kill(sent);
  } catch {
    // ESRCH: nothing left to signal
  }
}

const GRACE_MS = 1_000;

/**
 * Ends a child, and its whole group when it leads one: SIGTERM, then SIGKILL after a grace. The group is signalled only
 * while its leader lives: once the leader is reaped its number can be another process's, and what it started (a helper
 * waiting on the socket, a jump's ssh on its pipes) ends with the socket and the pipes.
 */
export async function endProcess(child: ChildProcess, group: boolean): Promise<void> {
  if (exited(child)) return;
  signal(child, group, 'SIGTERM');
  const timer = setTimeout(() => {
    if (!exited(child)) signal(child, group, 'SIGKILL');
  }, GRACE_MS);
  await closed(child);
  clearTimeout(timer);
}

export type Collected = { code: number | null; stdout: string; stderr: string; error: Error | null };

/** Gathers a child's output to its close, each stream up to OUTPUT_LIMIT. */
export function collect(child: ChildProcess): Promise<Collected> {
  const out = gather(child.stdout);
  const err = gather(child.stderr);
  let error: Error | null = null;
  return new Promise((resolve) => {
    const finish = (code: number | null) => resolve({ code, stdout: out.text(), stderr: err.text(), error });
    child.once('error', (spawnError) => {
      error = spawnError;
      if (child.pid === undefined) finish(null);
    });
    child.once('close', (code) => finish(code));
  });
}

export function gather(stream: NodeJS.ReadableStream | null): { text(): string } {
  const chunks: Buffer[] = [];
  let size = 0;
  stream?.on('data', (chunk: Buffer) => {
    if (size >= OUTPUT_LIMIT) return;
    chunks.push(chunk.subarray(0, OUTPUT_LIMIT - size));
    size += chunk.length;
  });
  return { text: () => Buffer.concat(chunks).toString('utf8') };
}
