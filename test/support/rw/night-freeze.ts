// Freeze only this slot's Electron or private daemon, and the children seen under it.
// The driver, control connection, SSH, test hub and clocks keep running.
import { execFileSync, type ChildProcess } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

interface Saved { pid: number; parent: number; started: string; stopped: boolean }
function snapshot() {
  const rows = new Map<number, Saved>();
  const table = execFileSync('ps', ['-axo', 'pid=,ppid=,lstart=,stat='], {
    env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, encoding: 'utf8',
  });
  for (const line of table.split('\n')) {
    const fields = line.trim().split(/\s+/);
    if (fields.length !== 8 || fields[7]!.startsWith('Z')) continue;
    const pid = Number(fields[0]);
    rows.set(pid, { pid, parent: Number(fields[1]), started: fields.slice(2, 7).join(' '), stopped: fields[7]!.includes('T') });
  }
  return rows;
}

export async function freezeTree(child: ChildProcess) {
  const before = snapshot();
  const root = child.pid && before.get(child.pid);
  if (!root || root.parent !== process.pid || child.exitCode !== null || child.signalCode !== null)
    throw new Error('test process no longer ours');
  const family = new Map([[root.pid, root]]);
  for (const { pid } of family.values()) {
    for (const row of before.values()) if (row.parent === pid) family.set(row.pid, row);
  }
  const stopped: Saved[] = [];
  const thaw = () => {
    const now = snapshot();
    for (const row of [...stopped].reverse()) {
      if (now.get(row.pid)?.started !== row.started) continue;
      try { process.kill(row.pid, 'SIGCONT'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
    }
    stopped.length = 0;
  };
  try {
    const now = snapshot();
    for (const row of family.values()) {
      if (row.stopped || now.get(row.pid)?.started !== row.started || now.get(row.pid)?.parent !== row.parent) continue;
      try { process.kill(row.pid, 'SIGSTOP'); stopped.push(row); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
    }
    await wait(40);
    const during = snapshot();
    if (!stopped.includes(root) || stopped.some(row => {
      const live = during.get(row.pid);
      return (!live && row === root) || (live && (!live.stopped || live.started !== row.started));
    })) throw new Error('test processes did not freeze');
    return () => {
      const live = snapshot().get(root.pid);
      thaw();
      if (live?.started !== root.started || !live.stopped) throw new Error('test process did not stay frozen');
    };
  } catch (error) { thaw(); throw error; }
}
