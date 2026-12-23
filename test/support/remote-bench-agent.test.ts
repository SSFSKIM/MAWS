// The live bench's agent (test/support/remote-bench-agent.ts; P5 O7 M7), as far as it could touch a host that is not the
// bench's: stop-hosts, which the RW rig's paired target also runs.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { hostDeps, stopHosts, type AgentArgs } from './remote-bench-agent';
import { SOCKET_PROTOCOL } from '@shared/host/socket-protocol';

/** A host process: its token written where the daemon's hosts keep it, its socket served; it exits when told to. */
async function startHost(dir: string, children: ChildProcess[]): Promise<ChildProcess> {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(`${dir}/host.token`, 'tok\n', { mode: 0o600 });
  const script = `const net = require('node:net'); const server = net.createServer((s) => { let b = ''; s.on('data', (c) => { b += c; if (b.includes('"hello"') && !s.welcomed) { s.welcomed = true; s.write(JSON.stringify({ t: 'welcome' }) + '\\n'); } if (b.includes('"exit"')) process.exit(0); }); }); server.listen(process.argv[1], () => process.stdout.write('up\\n')); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['-e', script, `${dir}/host.sock`], { stdio: ['ignore', 'pipe', 'ignore'] });
  children.push(child);
  await new Promise((resolve) => child.stdout!.once('data', resolve));
  return child;
}
const lock = (child: ChildProcess, socketPath: string) => JSON.stringify({ pid: child.pid, procStart: '', protocol: SOCKET_PROTOCOL, buildId: 'b', socketPath, startedAt: '' });

it('stop-hosts: a host the profile’s lock names is told to exit through its socket and waited for; a lock naming a socket outside the profile is never connected to, and its host is named', async () => {
  const root = realpathSync(mkdtempSync('/tmp/bra-'));
  const profile = `${root}/p`;
  const a: AgentArgs = { name: 'mini-bench', profile, bench: `${profile}/bench`, head: `${profile}/head`, engineVersion: '2.1.283' };
  const children: ChildProcess[] = [];
  const alive = (child: ChildProcess) => child.exitCode === null && child.signalCode === null;
  try {
    const engine = await startHost(`${profile}/supervisor`, children);
    writeFileSync(`${profile}/supervisor/host.lock`, lock(engine, `${profile}/supervisor/host.sock`));
    const outside = await startHost(`${root}/elsewhere`, children);
    mkdirSync(`${profile}/mawsd/pty-host`, { recursive: true, mode: 0o700 });
    writeFileSync(`${profile}/mawsd/pty-host/host.token`, 'tok\n', { mode: 0o600 });
    writeFileSync(`${profile}/mawsd/pty-host/host.lock`, lock(outside, `${root}/elsewhere/host.sock`));
    expect(await stopHosts(a, hostDeps(), 10_000)).toEqual(['the pty host']);
    await expect.poll(() => alive(engine)).toBe(false);
    expect(alive(outside)).toBe(true);
  } finally {
    for (const child of children) if (alive(child)) child.kill('SIGKILL');
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
