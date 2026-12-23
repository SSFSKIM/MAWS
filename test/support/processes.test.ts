// The supervisor specs' process cleanup (E11 W-E; e2e/support/processes.ts): every process naming the scratch root or
// working in it is killed, and none that does neither. Runs real Node children, and never touches a process it did not
// start.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { endProfileProcesses, isAlive, killProfileProcessesNow, killScratchProcesses, processesNaming, ps, untilExited, type ProcessIdentity } from '../../e2e/support/processes';

const roots: string[] = [];
const children: ChildProcess[] = [];
const groups: number[] = []; // process groups a case started, killed whole so no grandchild outlives it
afterEach(async () => {
  const started = children.splice(0);
  for (const child of started) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  await Promise.all(started.map(exited));
  for (const group of groups.splice(0)) {
    try {
      process.kill(-group, 'SIGKILL');
    } catch {
      // the group has gone
    }
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// A process whose command line names `root`, as a supervisor's `--detached <dir>` does (an idle Node given the root as
// an argument), once it has started.
async function namedChild(root: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)', root], { stdio: 'ignore' });
  children.push(child);
  await new Promise<void>((resolve) => child.once('spawn', () => resolve()));
  return child;
}
const exited = (child: ChildProcess) => new Promise<void>((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : child.once('exit', () => resolve())));

// The signal sender is synchronous: let the other process finish its side of the race before it returns.
function waitSynchronously(check: () => boolean): void {
  const deadline = Date.now() + 3_000;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  while (!check()) {
    if (Date.now() >= deadline) throw new Error('subprocess did not reach the cleanup race checkpoint');
    Atomics.wait(pause, 0, 0, 10);
  }
}

describe('killScratchProcesses', () => {
  it('kills a scratch writer whose cwd, but not command line, names the root; leaves a neighbouring cwd alone', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-processes-')));
    const other = `${root}-other`;
    // The engine's process title carries no scratch path; its cwd still identifies the scene it can write into.
    const script = `process.title = 'maws-scratch-writer'; const fs = require('node:fs'); fs.writeFileSync('ready', ''); setInterval(() => fs.writeFileSync('writing', ''), 10);`;
    roots.push(root, other);
    mkdirSync(other);
    const writer = spawn(process.execPath, ['-e', script], { cwd: root, stdio: 'ignore' });
    const neighbour = spawn(process.execPath, ['-e', script], { cwd: other, stdio: 'ignore' });
    children.push(writer, neighbour);
    await expect.poll(() => existsSync(join(root, 'ready')) && existsSync(join(other, 'ready'))).toBe(true);
    expect(processesNaming(root)).toEqual([]);
    await killScratchProcesses(root, []);
    await expect.poll(() => writer.signalCode, { timeout: 1_000 }).toBe('SIGKILL');
    expect(isAlive(neighbour.pid!)).toBe(true);
  });

  it('sweeps again after the tracked parent exits, catching a cwd-only child spawned after discovery', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-processes-')));
    roots.push(root);
    const writerScript = `process.title = 'maws-late-scratch-writer'; const fs = require('node:fs'); fs.writeFileSync('writer-ready', String(process.pid)); setInterval(() => fs.writeFileSync('writing', ''), 10);`;
    const parentScript = `const { spawn } = require('node:child_process'); const fs = require('node:fs');
process.once('SIGUSR2', () => spawn(process.execPath, ['-e', ${JSON.stringify(writerScript)}], { stdio: 'ignore' }));
fs.writeFileSync('parent-ready', ''); setInterval(() => {}, 1_000);`;
    const parent = spawn(process.execPath, ['-e', parentScript, root], { cwd: root, stdio: 'ignore', detached: true });
    children.push(parent);
    groups.push(parent.pid!);
    await expect.poll(() => existsSync(join(root, 'parent-ready'))).toBe(true);
    let writer: ProcessIdentity | undefined;
    await killScratchProcesses(root, [], { kill: (pid) => {
      if (pid === parent.pid && !writer) {
        process.kill(pid, 'SIGUSR2');
        waitSynchronously(() => existsSync(join(root, 'writer-ready')) && /^\d+$/.test(readFileSync(join(root, 'writer-ready'), 'utf8')));
        const writerPid = Number(readFileSync(join(root, 'writer-ready'), 'utf8'));
        writer = { pid: writerPid, started: ps(writerPid, 'lstart') };
        expect(writer.started).not.toBe('');
        expect(processesNaming(root).some((p) => p.pid === writerPid)).toBe(false);
      }
      process.kill(pid, 'SIGKILL');
      // Force the original tracked identity to be gone before cleanup checks it, rather than winning by a slow exit.
      waitSynchronously(() => { const status = ps(pid, 'stat'); return status === '' || status.startsWith('Z'); });
    } });
    expect(writer).toBeDefined();
    expect(await untilExited([writer!], 1_000)).toEqual([]);
  });

  it('leaves a recorded pid alone once it no longer names the root (a reused pid)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'maws-processes-'));
    const other = mkdtempSync(join(tmpdir(), 'maws-processes-other-'));
    roots.push(root, other);
    const stranger = await namedChild(other);
    await killScratchProcesses(root, [stranger.pid!]);
    expect(isAlive(stranger.pid!)).toBe(true);
  });
});

// P5 O3-B: what the daemon shape leaves on a launch's profile once the app has gone (a private mawsd and its hosts, each
// naming a path under the profile) is ended at the launch's cleanup, never a process of a profile this one's path prefixes
describe('endProfileProcesses', () => {
  // A daemon names the profile in the spelling main was given; a reused profile may be cleaned through another. On macOS
  // tmpdir() is under /var, a symlink to /private/var; on Linux the two spellings are one.
  const spellings = { given: (path: string) => path, resolved: (path: string) => realpathSync(path) };
  for (const [end, started, cleaned] of [[endProfileProcesses, 'given', 'resolved'], [killProfileProcessesNow, 'resolved', 'given']] as const) {
    it(`${end.name}: ends a process naming the profile's ${started} path when cleaned through its ${cleaned} path, and none of a profile it prefixes`, async () => {
      const root = mkdtempSync(join(tmpdir(), 'maws-profile-'));
      roots.push(root);
      const [profile, longer] = [join(root, 'ud'), join(root, 'ud2')];
      for (const dir of [profile, longer]) mkdirSync(join(dir, 'mawsd'), { recursive: true });
      const mawsd = await namedChild(join(spellings[started](profile), 'mawsd'));
      const other = await namedChild(join(spellings[started](longer), 'mawsd'));
      await end(spellings[cleaned](profile));
      await expect.poll(() => mawsd.signalCode, { timeout: 1_000 }).toBe('SIGKILL');
      expect(isAlive(other.pid!), 'the other profile’s process runs').toBe(true);
    });
  }
});
