// Ends a scratch daemon's detached hosts (P5 O7 M7's live bench had it as `stop-hosts`; the two-Mac check's host
// half, test/support/rw/two-macs-host.ts, runs it): the engine host and the pty host, as their own locks name them, told
// to exit now through their own sockets under the profile (the hello with the host's token, its answer,
// `{t: 'exit', when: 'now'}`), each waited for.
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { isAlive, isSameProcess, procStartOf, readLock } from '../../src/engine-host/supervisor-files';
import { SOCKET_PROTOCOL } from '@shared/host/socket-protocol';
import { WIRE_MINOR } from '@shared/ipc/wire';

/** A detached host of the scratch daemon's as its lock names it (src/engine-host/supervisor-files.ts's LockFile). */
export interface HostLock {
  pid: number;
  procStart: string;
  socketPath: string;
}
export interface StopHostsDeps {
  lock(dir: string): HostLock | null;
  token(dir: string): string;
  /** whether the lock's process is still that process: its pid alive with the start it recorded */
  alive(lock: HostLock): boolean;
  askExit(socket: string, token: string): Promise<void>;
  sleep(ms: number): Promise<void>;
}

/** The scratch daemon's detached hosts, each in its own directory under the profile (its lock, token and socket there). */
export const scratchHosts = (profile: string) => [
  { name: 'the engine host', dir: `${profile}/supervisor` },
  { name: 'the pty host', dir: `${profile}/mawsd/pty-host` },
];
const HOST_EXIT_MS = 20_000;

/**
 * Each host its lock names still running told to exit now through its own socket, and waited for up to `waitMs`; a lock
 * whose socket is not under the profile is never connected to. The names of those still running.
 */
export async function stopHosts(profile: string, deps: StopHostsDeps, waitMs = HOST_EXIT_MS): Promise<string[]> {
  const asked: { name: string; lock: HostLock }[] = [];
  const left: string[] = [];
  for (const { name, dir } of scratchHosts(profile)) {
    const lock = deps.lock(dir);
    if (lock === null || !deps.alive(lock)) continue;
    if (!lock.socketPath.startsWith(`${profile}/`)) {
      left.push(name);
      continue;
    }
    try {
      await deps.askExit(lock.socketPath, deps.token(dir));
      asked.push({ name, lock });
    } catch {
      left.push(name); // unreachable, or its token refused: the runner's reap decides
    }
  }
  for (const until = Date.now() + waitMs; asked.some(({ lock }) => deps.alive(lock)) && Date.now() < until; ) await deps.sleep(100);
  for (const { name, lock } of asked) if (deps.alive(lock)) left.push(name);
  return scratchHosts(profile).map((host) => host.name).filter((name) => left.includes(name));
}

/**
 * A host told to exit now through its socket: the hello with its token, its answer waited for (a welcome, or a refusal
 * of the wire, after which the host still honours one exit), then `{t: 'exit', when: 'now'}`, resolved once it is written
 * (the host's exit is the caller's to wait for). A refused token rejects.
 */
export function askExit(socket: string, token: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const connection = connect(socket);
    let buffer = '';
    let answered = false;
    const deadline = setTimeout(() => {
      connection.destroy();
      reject(new Error(`no answer on ${socket} within 10 s`));
    }, 10_000);
    connection.on('error', (error) => {
      clearTimeout(deadline);
      reject(error);
    });
    connection.on('close', () => {
      clearTimeout(deadline);
      if (!answered) reject(new Error(`${socket} closed before its answer`));
    });
    connection.once('connect', () => void connection.write(`${JSON.stringify({ t: 'hello', protocol: SOCKET_PROTOCOL, token, minor: WIRE_MINOR, build: 'remote-bench-agent', capabilities: [], appPid: process.pid })}\n`));
    connection.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const at = buffer.indexOf('\n');
      if (answered || at < 0) return;
      const answer = JSON.parse(buffer.slice(0, at)) as { t?: string; reason?: string };
      if (answer.t === 'refuse' && answer.reason === 'token') {
        clearTimeout(deadline);
        connection.destroy();
        return reject(new Error(`${socket} refused its token`));
      }
      answered = true;
      connection.end(`${JSON.stringify({ t: 'exit', when: 'now' })}\n`, () => {
        clearTimeout(deadline);
        resolve();
      });
    });
  });
}

/** stop-hosts' deps over the hosts' own files and this machine's processes. */
export function hostDeps(): StopHostsDeps {
  return {
    lock: (dir) => readLock(dir),
    token: (dir) => readFileSync(`${dir}/host.token`, 'utf8').trim(),
    alive: (lock) => isSameProcess(lock, { isAlive, procStartOf }),
    askExit,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}
