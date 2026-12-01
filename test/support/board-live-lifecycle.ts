// The Task Board's live run's processes (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md, M5's
// Decisions: the woken session is the run's to end, nothing is left running, and the scratch goes only after): which
// processes are the run's, how one is ended and seen to exit, the sweep of every process that carries the scratch's
// marks, and whether the scratch may then be removed. A scan that failed is never read as one that found nothing, and
// a process is let go only once its exit is seen. Every effect goes through ProcessOps, so the unit project drives each
// failure path with a fake (board-live-lifecycle.test.ts); processOps, at the end, is the account's own `ps` and signals.
import { spawnSync } from 'node:child_process';

/** A process as `ps -E -ww -o pid=,lstart=,command=` shows it: its pid, its start, and its command followed by its environment. */
export interface Proc {
  pid: number;
  line: string;
  start?: string; // `lstart`, read with the line: with the pid, this process and no later one of that pid
}

export interface ProcessOps {
  /** Every process of the account but the run's own, null when the scan failed: no answer is not "none". */
  scan(): Proc[] | null;
  /** One process's line, null when it does not run or its line cannot be read. */
  line(pid: number): string | null;
  /** Whether the pid is in use (signal 0: false only for no such process). */
  alive(pid: number): boolean;
  /**
   * The process's start time (`ps -o lstart=`), null when it cannot be read: with the pid, what makes it this process
   * and no later one. Never its command, which an `exec` changes in the same process (the barrier's, a door's).
   */
  identity(pid: number): string | null;
  signal(pid: number, name: 'SIGTERM' | 'SIGKILL'): void;
  sleep(ms: number): Promise<void>;
  now(): number;
}

/** A process taken for the run's: its pid and the start that makes it this process and no later one of that pid. */
export interface Held {
  pid: number;
  identity: string;
  command: string;
}

/** The command of a line, without the environment after it (which may hold a credential). */
export const commandOf = (line: string): string => line.trimStart().split(' ')[0] ?? '';

/** Whether a line's environment carries one of the run's marks (each `KEY=value`, held by the run's processes alone). */
export const marked = (line: string, marks: string[]): boolean => marks.some((mark) => line.includes(` ${mark} `) || line.endsWith(` ${mark}`));

/** Whether a held process has exited: its pid is free, or another process with a later start holds it. */
export function exited(ops: ProcessOps, held: Held): boolean {
  if (!ops.alive(held.pid)) return true;
  const now = ops.identity(held.pid);
  return now !== null && now !== held.identity;
}

/** Waits until `done`, checking every `every` ms for at most `ms`: whether it came. */
export async function waitFor(ops: ProcessOps, done: () => boolean, ms: number, every = 100): Promise<boolean> {
  for (const end = ops.now() + ms; ; await ops.sleep(every)) {
    if (done()) return true;
    if (ops.now() >= end) return false;
  }
}

export type Taken = { state: 'held'; held: Held } | { state: 'gone' } | { state: 'foreign'; why: string };

/**
 * The woken session's process taken for the run's to end, or why not: it must run, its start and its environment must
 * be readable, and its environment must carry one of the run's scratch paths (`marks`, unique to the run: whatever
 * carries one, the run started, and nothing of it may be left running). Whether it ran with both scratch homes and the
 * run's model is the evidence's question (wokenSessionProblems, daemonVerdict), a fault of the setup when it did not,
 * and it is ended all the same.
 */
export function takeWoken(ops: ProcessOps, pid: number, marks: string[]): Taken {
  if (!ops.alive(pid)) return { state: 'gone' };
  const line = ops.line(pid);
  const identity = ops.identity(pid);
  if (line === null || identity === null) return ops.alive(pid) ? { state: 'foreign', why: 'its environment or its start cannot be read' } : { state: 'gone' };
  if (!marked(line, marks)) return { state: 'foreign', why: 'its environment carries none of the run’s scratch paths' };
  return { state: 'held', held: { pid, identity, command: commandOf(line) } };
}

/** A held process ended: SIGTERM, then SIGKILL, each signal sent only while the pid is still that process. */
export async function end(ops: ProcessOps, held: Held, { termMs = 20_000, killMs = 10_000 } = {}): Promise<'exited' | 'running'> {
  const send = (name: 'SIGTERM' | 'SIGKILL') => {
    if (ops.identity(held.pid) !== held.identity) return; // exited, or its start unreadable: nothing is signalled blind
    try {
      ops.signal(held.pid, name);
    } catch {
      // exited between the look and the signal
    }
  };
  if (exited(ops, held)) return 'exited';
  send('SIGTERM');
  if (await waitFor(ops, () => exited(ops, held), termMs)) return 'exited';
  send('SIGKILL');
  return (await waitFor(ops, () => exited(ops, held), killMs)) ? 'exited' : 'running';
}

/** What a sweep did: whether both its scans answered, what it ended, and what still carries a mark ("pid command"). */
export interface Swept {
  scanned: boolean;
  ended: string[];
  left: string[];
}

const named = (p: { pid: number; command: string }) => `${p.pid} ${p.command}`;

/** Every process that carries a mark ended (end), then the account scanned again for any that still does. */
export async function sweep(ops: ProcessOps, marks: string[], times: { termMs?: number; killMs?: number } = { termMs: 10_000, killMs: 5_000 }): Promise<Swept> {
  const first = ops.scan();
  if (first === null) return { scanned: false, ended: [], left: [] };
  const held = first.filter((p) => marked(p.line, marks)).flatMap((p): Held[] => {
    const identity = p.start ?? ops.identity(p.pid); // the start read with its marks, when the scan gave one
    return identity === null ? [] : [{ pid: p.pid, identity, command: commandOf(p.line) }]; // gone since, or unread: the scan after says which
  });
  const ends = await Promise.all(held.map((h) => end(ops, h, times)));
  const after = ops.scan();
  const ended = held.filter((_, i) => ends[i] === 'exited').map(named);
  if (after === null) return { scanned: false, ended, left: [] };
  return { scanned: true, ended, left: after.filter((p) => marked(p.line, marks)).map((p) => named({ pid: p.pid, command: commandOf(p.line) })) };
}

/**
 * Every process that carries a mark sent SIGKILL at once, with no wait: the spend's cap, passed. Each is signalled only
 * while its pid is still the process the scan saw, its start read again just before the signal (as `end` does), so a pid
 * freed and taken by another process since, or one whose start was not read, is never signalled. What was signalled, or
 * null when the scan failed.
 */
export function killMarked(ops: ProcessOps, marks: string[]): string[] | null {
  const found = ops.scan();
  if (found === null) return null;
  return found.filter((p) => marked(p.line, marks)).flatMap((p) => {
    if (p.start === undefined || ops.identity(p.pid) !== p.start) return [];
    try {
      ops.signal(p.pid, 'SIGKILL');
    } catch {
      // exited meanwhile
    }
    return [named({ pid: p.pid, command: commandOf(p.line) })];
  });
}

/**
 * The held acts (the barrier's pids) given time to finish once released: the pids still running as the run's. Each is
 * held by its start as first seen, so a pid another process took since counts as finished, and one whose environment
 * cannot be read is waited for all the same until its exit is seen; one that is no longer the run's (its environment
 * readable and unmarked) is another process already.
 */
export async function quiesce(ops: ProcessOps, pids: number[], marks: string[], ms = 30_000): Promise<number[]> {
  const held = pids.flatMap((pid): { pid: number; identity: string | null }[] => {
    if (!ops.alive(pid)) return [];
    const line = ops.line(pid);
    if (line !== null && !marked(line, marks)) return [];
    return [{ pid, identity: ops.identity(pid) }];
  });
  const running = () => held.filter((h) => (h.identity === null ? ops.alive(h.pid) : !exited(ops, { pid: h.pid, identity: h.identity, command: '' }))).map((h) => h.pid);
  await waitFor(ops, () => running().length === 0, ms, 200);
  return running();
}

/**
 * Whether the scratch may be removed: the step the run's stop left running settled (nothing of it can start anything
 * more), every released act seen to exit (quiesce's answer, `acts`), the woken session seen to exit (or never held), and
 * a sweep that scanned and found none left.
 */
export function removal(swept: Swept, woken: 'exited' | 'none' | 'running' | 'foreign', settled = true, acts: number[] = []): { remove: true } | { remove: false; why: string } {
  if (!settled) return { remove: false, why: 'the step the run’s stop left running did not settle, so what it may still start cannot be ruled out' };
  if (acts.length > 0) return { remove: false, why: `the exit of the acts released at the barrier was not seen: ${acts.join(', ')}` };
  if (woken === 'running') return { remove: false, why: 'the woken session’s exit was not seen' };
  if (woken === 'foreign') return { remove: false, why: 'a process holds the session that cannot be shown to be the run’s' };
  if (!swept.scanned) return { remove: false, why: 'the account’s processes could not be scanned, so none can be shown to have ended' };
  if (swept.left.length > 0) return { remove: false, why: `processes of the scratch still run: ${swept.left.join(', ')}` };
  return { remove: true };
}

/** The account's own processes, for the rig: `ps` (macOS's, `-E` for a process's environment) and signals. */
/** `ps -o pid=,lstart=,command=` output read (LC_ALL=C: `lstart` is `Mon Nov 30 10:00:00 2026`, its day space-padded), the reader's own pid left out. */
export function parseScan(stdout: string, self: number): Proc[] {
  return stdout.split('\n').flatMap((row) => {
    const m = /^\s*(\d+)\s+([A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}:\d{2} \d{4})\s+(.*)$/.exec(row);
    return m && Number(m[1]) !== self ? [{ pid: Number(m[1]), start: m[2]!, line: m[3]! }] : [];
  });
}

/**
 * The scratch configuration's engine daemon in one scan: a process whose argv is the engine's `daemon run` (its first
 * word the engine, then `daemon run`), of the run's marks, whose environment names the scratch configuration, held with
 * the start the same read gave, so `end` signals it only while that pid is still this process. Null: none so proven.
 */
export function scratchDaemon(procs: readonly Proc[], config: string, marks: string[]): { held: Held; line: string } | null {
  const p = procs.find((q) => q.start !== undefined && /^\S+ daemon run(\s|$)/.test(q.line) && marked(q.line, marks) && marked(q.line, [`CLAUDE_CONFIG_DIR=${config}`]));
  return p === undefined ? null : { held: { pid: p.pid, identity: p.start!, command: 'claude daemon run' }, line: p.line };
}

export const processOps: ProcessOps = {
  scan(): Proc[] | null {
    // TZ as identity's, so a start read here is the string identity reads for the same process
    const ps = spawnSync('/bin/ps', ['-E', '-ww', '-A', '-o', 'pid=,lstart=,command='], { encoding: 'utf8', env: { LC_ALL: 'C', TZ: 'UTC' }, maxBuffer: 64 * 1024 * 1024, timeout: 15_000 });
    if (ps.status !== 0 || ps.error || !ps.stdout) return null;
    return parseScan(ps.stdout, process.pid);
  },
  line(pid: number): string | null {
    const ps = spawnSync('/bin/ps', ['-E', '-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8', env: { LC_ALL: 'C' }, timeout: 10_000 });
    const line = ps.status === 0 ? ps.stdout.trim() : '';
    return line === '' ? null : line;
  },
  alive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== 'ESRCH';
    }
  },
  identity(pid: number): string | null {
    const ps = spawnSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { LC_ALL: 'C', TZ: 'UTC' }, timeout: 10_000 });
    const start = ps.status === 0 ? ps.stdout.trim() : '';
    return start === '' ? null : start;
  },
  signal: (pid, name) => void process.kill(pid, name),
  sleep: (ms) => new Promise((wake) => setTimeout(wake, ms)),
  now: () => Date.now(),
};
