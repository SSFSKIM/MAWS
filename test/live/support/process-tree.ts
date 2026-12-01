// What a live rig's teardown ends, and what its end asserts gone (question sheet C6.3 M7). An engine's Bash tool leaves a
// shell and what it runs (a file-wait loop) beside the engine, which a kill of the engine's pid alone does not reach: the
// parent's C5 found fourteen such pairs under its scratch after its runs. So a teardown ends each engine's whole tree:
// every descendant by parent, and every member of a process group a tree member leads, which keeps a child orphaned to
// launchd when its shell died first. Never the runner's own group (a daemon the runner spawned shares it) nor launchd's.
// And the run's end asks the machine what still runs under the scratch root: a command line that names it, or a working
// directory inside it.
import { execFileSync, spawnSync } from 'node:child_process';
import { sep } from 'node:path';

export type ProcessRow = { pid: number; ppid: number; pgid: number; command: string };

/** `ps -axo pid=,ppid=,pgid=,command=`, read. */
export function parseProcessTable(text: string): ProcessRow[] {
  return text.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), command: m[4]! }] : [];
  });
}

export function processTable(): ProcessRow[] {
  return parseProcessTable(execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,pgid=,command='], { encoding: 'utf8', env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' } }));
}

/**
 * The pids a kill of `roots` must reach, in ascending order: each root still in the table, its descendants by parent,
 * and every member of a group one of those leads; widened through no group of `self`'s (the runner) and not launchd's,
 * and never `self` itself.
 */
export function treeOf(table: readonly ProcessRow[], roots: readonly number[], self: { pid: number; pgid: number }): number[] {
  const byPid = new Map(table.map((p) => [p.pid, p]));
  const children = new Map<number, ProcessRow[]>();
  const groups = new Map<number, ProcessRow[]>();
  for (const p of table) {
    children.set(p.ppid, [...(children.get(p.ppid) ?? []), p]);
    groups.set(p.pgid, [...(groups.get(p.pgid) ?? []), p]);
  }
  const taken = new Set<number>();
  const queue = roots.filter((pid) => byPid.has(pid) && pid !== self.pid);
  while (queue.length > 0) {
    const pid = queue.pop()!;
    if (taken.has(pid) || pid === self.pid || pid <= 1) continue;
    taken.add(pid);
    for (const child of children.get(pid) ?? []) queue.push(child.pid);
    const p = byPid.get(pid)!;
    // a group this process leads, the runner's and launchd's never
    if (p.pgid === pid && p.pgid !== self.pgid && p.pgid > 1) for (const member of groups.get(p.pgid) ?? []) queue.push(member.pid);
  }
  return [...taken].sort((a, b) => a - b);
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/** The runner's own pid and group, which no teardown widens through. */
export function selfOf(): { pid: number; pgid: number } {
  const pgid = Number(execFileSync('/bin/ps', ['-o', 'pgid=', '-p', String(process.pid)], { encoding: 'utf8' }).trim());
  return { pid: process.pid, pgid };
}

/**
 * Ends `roots`' whole trees, read from one table taken before anything is signalled (a parent ended first would orphan
 * its children out of the walk): SIGTERM to every pid, SIGKILL to what still runs after `graceMs`. Answers the pids it
 * signalled, each with its command as the table read it.
 */
export async function endTrees(roots: readonly number[], graceMs = 5_000): Promise<{ pid: number; command: string }[]> {
  const table = processTable();
  const pids = treeOf(table, roots, selfOf());
  const signal = (pid: number, sig: NodeJS.Signals) => {
    try {
      process.kill(pid, sig);
    } catch {
      // gone meanwhile
    }
  };
  for (const pid of pids) signal(pid, 'SIGTERM');
  for (const end = Date.now() + graceMs; Date.now() < end && pids.some(alive); ) await new Promise((wake) => setTimeout(wake, 100));
  for (const pid of pids) if (alive(pid)) signal(pid, 'SIGKILL');
  const commands = new Map(table.map((p) => [p.pid, p.command]));
  return pids.map((pid) => ({ pid, command: commands.get(pid) ?? '' }));
}

/** Every process but this one whose command line names `root` or whose working directory lies in it. */
export function processesUnder(root: string): { pid: number; command: string }[] {
  const table = processTable();
  const under = new Set(table.filter((p) => p.command.includes(root)).map((p) => p.pid));
  // working directories, as lsof gives them: `p<pid>` then `n<path>` per process
  const lsof = spawnSync('/usr/sbin/lsof', ['-a', '-d', 'cwd', '-u', String(process.getuid!()), '-Fpn'], { encoding: 'utf8', timeout: 60_000 });
  let pid = 0;
  for (const line of (lsof.stdout ?? '').split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && (line.slice(1) === root || line.slice(1).startsWith(root + sep))) under.add(pid);
  }
  under.delete(process.pid);
  const commands = new Map(table.map((p) => [p.pid, p.command]));
  return [...under].filter(alive).sort((a, b) => a - b).map((p) => ({ pid: p, command: commands.get(p) ?? '' }));
}
