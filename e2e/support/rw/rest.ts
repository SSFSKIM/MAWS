// RW10 G12. Cumulative counters at the two edges: no poll of a window, session or endpoint during the quiet stretch.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { appProcesses, labelProcesses, processTable, readSample } from '../load-sampler';
import type { TwoMachines } from './two-machines';

type Count = { cpuMs: number; wakes: Map<string, number> };
type Group = { pid: number; role: string }[];

// Linux has no equivalent of proc_pid_rusage's idle wakeups. Count returns to sleep (voluntary switches)
// on threads seen at both edges. The proxy excludes ephemeral threads; CPU time includes them.
function counters(group: Group): Map<number, Count> {
  if (process.platform === 'darwin') return new Map(readSample(group, Date.now(), null).procs.map(p => {
    assert(p.cpuMs !== null && p.wakeups !== null, 'missing Mac reading for ' + p.role);
    return [p.pid, { cpuMs: p.cpuMs, wakes: new Map([['all', p.wakeups]]) }];
  }));
  assert.equal(process.platform, 'linux');
  const ticks = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }));
  return new Map(group.map(({ pid }) => {
    const path = '/proc/' + pid;
    const stat = readFileSync(path + '/stat', 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const cpuMs = (Number(fields[11]) + Number(fields[12])) * 1000 / ticks;
    const wakes = new Map<string, number>();
    for (const tid of readdirSync(path + '/task')) {
      try {
        const body = readFileSync(path + '/task/' + tid + '/status', 'utf8');
        wakes.set(tid, Number(/^voluntary_ctxt_switches:\s*(\d+)/m.exec(body)![1]));
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    assert(Number.isFinite(cpuMs) && wakes.size);
    return [pid, { cpuMs, wakes }];
  }));
}

export async function atRest(stage: TwoMachines) {
  await wait(30_000);
  const table = processTable();
  const a = labelProcesses(table, stage.a.userData, await appProcesses(stage.a.app));
  const b = labelProcesses(table, stage.b.userData, { metrics: [], contents: [] });
  for (const group of [a, b]) assert(group.some(p => p.role === 'mawsd') && group.some(p => p.role === 'engine-host'), JSON.stringify(group));
  assert(a.some(p => p.role === 'renderer') && b.some(p => p.pid === stage.b.pid));
  const { route } = stage;
  const edge = () => ({ at: performance.now(), rev: route.revision, bytes: route.wireBytes, traffic: route.traffic, counts: counters([...a, ...b]) });
  console.log('RW_REST start', { a, b });
  const start = edge();
  await wait(600_000);
  const end = edge();
  assert.equal(start.rev, end.rev, 'a reconnection during the window');
  const cost = (group: Group) => group.reduce((out, { pid }) => {
    const before = start.counts.get(pid)!;
    const after = end.counts.get(pid)!;
    assert(after.cpuMs >= before.cpuMs);
    out.cpuMs += Math.round(after.cpuMs - before.cpuMs);
    for (const [key, n] of after.wakes) if (before.wakes.has(key)) {
      assert(n >= before.wakes.get(key)!);
      out.wakes += n - before.wakes.get(key)!;
    }
    return out;
  }, { cpuMs: 0, wakes: 0 });
  const { up, down } = end.traffic;
  return { elapsedMs: Math.round(end.at - start.at), wakes: process.platform === 'linux' ? 'voluntary switches' : 'idle + interrupt',
    a: cost(a), b: cost(b), up: up - start.traffic.up, down: down - start.traffic.down, allBytes: end.bytes - start.bytes };
}
