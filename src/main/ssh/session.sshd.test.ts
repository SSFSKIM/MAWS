// The SSH connection against real sshds (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3, "Against real sshds"; Acceptance 1, 3 and 4 at the module's level, and the connection rows of §12).
//
// The test starts /usr/sbin/sshd as itself on loopback ports with scratch host keys and scratch user keys, and drives
// the real /usr/bin/ssh through the module with a scratch config. Nothing of the person's is used: every config the
// master and the evaluation read is the scratch one, naming scratch known_hosts files and scratch keys only
// (IdentitiesOnly), and SSH_AUTH_SOCK is unset so no agent signs. Channels and control requests run with `-F /dev/null`
// by design and never sign in (args.ts). The scratch root is MAWS_SSH_TEST_SCRATCH, else the system temporary directory;
// the sessions' own private directories are under the system temporary directory, as in the product, where the control
// socket's path stays under the Unix limit.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { channelArgs } from './args';
import { listConfigHosts } from './config-hosts';
import { openSshSession, SSH_PROGRAM } from './session';
import type { SshAsk, SshPrompt, SshSession, SshTarget } from './types';

const SSHD = '/usr/sbin/sshd';
const PASSPHRASE = 'pass phrase';

// macOS: the product's ssh is /usr/bin/ssh, and macOS's sshd runs unprivileged for the test
describe.skipIf(process.platform !== 'darwin')('the SSH connection against real sshds', { timeout: 60_000 }, () => {
  let root = '';
  let runs = ''; // the sessions' temporary root, under the system temporary directory
  const servers: Array<{ child: ChildProcess }> = [];
  const listeners: Server[] = [];
  const ports = { destination: 0, jump: 0, closed: 0, silent: 0 };
  const fingerprints: Record<string, string> = {};
  let personKnownHosts: number | null = null;
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.SSH_AUTH_SOCK;

  const path = (name: string) => join(root, name);
  const keygen = (name: string, passphrase = '') => {
    const made = spawnSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', passphrase, '-C', 'maws-test', '-f', path(name)], { stdio: 'ignore' });
    expect(made.status).toBe(0);
    fingerprints[name] = spawnSync('/usr/bin/ssh-keygen', ['-lf', `${path(name)}.pub`], { encoding: 'utf8' }).stdout.split(' ')[1]!;
  };

  async function startSshd(name: string, hostKey: string): Promise<number> {
    const port = await freePort();
    writeFileSync(
      path(`${name}.sshd`),
      [
        `Port ${port}`, 'ListenAddress 127.0.0.1', `HostKey ${path(hostKey)}`, 'PidFile none', `AuthorizedKeysFile ${path('authorized_keys')}`,
        'StrictModes no', 'UsePAM no', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no', 'PubkeyAuthentication yes', '',
      ].join('\n'),
    );
    const child = spawn(SSHD, ['-D', '-e', '-f', path(`${name}.sshd`)], { stdio: ['ignore', 'ignore', 'pipe'] });
    servers.push({ child });
    await new Promise<void>((resolve, reject) => {
      let text = '';
      child.stderr!.on('data', (chunk: Buffer) => {
        text += chunk.toString();
        if (text.includes('Server listening')) resolve();
      });
      child.once('exit', () => reject(new Error(`sshd ${name} exited: ${text}`)));
    });
    return port;
  }

  beforeAll(async () => {
    const scratch = process.env.MAWS_SSH_TEST_SCRATCH ?? tmpdir();
    mkdirSync(scratch, { recursive: true });
    root = mkdtempSync(join(scratch, 'sshd-'));
    runs = mkdtempSync(join(tmpdir(), 'st-'));
    personKnownHosts = mtimeOf(join(homedir(), '.ssh', 'known_hosts'));
    keygen('host-a');
    keygen('host-a-replaced');
    keygen('host-b');
    keygen('user');
    keygen('user-locked', PASSPHRASE);
    keygen('user-stranger');
    writeFileSync(path('authorized_keys'), readFileSync(path('user.pub'), 'utf8') + readFileSync(path('user-locked.pub'), 'utf8'));
    ports.destination = await startSshd('destination', 'host-a');
    ports.jump = await startSshd('jump', 'host-b');
    ports.closed = await freePort();
    const silent = createServer(() => undefined); // accepts, and never says a word
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    listeners.push(silent);
    ports.silent = (silent.address() as { port: number }).port;
  }, 60_000);

  afterAll(async () => {
    for (const { child } of servers) child.kill('SIGTERM');
    for (const server of listeners) server.close();
    if (root) rmSync(root, { recursive: true, force: true });
    if (runs) rmSync(runs, { recursive: true, force: true });
  });

  const sessions: SshSession[] = [];
  afterEach(async () => {
    for (const session of sessions.splice(0)) await session.close();
    expect(readdirSync(runs)).toEqual([]); // every run's directory removed
    expect(processesUnder(runs)).toEqual([]); // and every ssh and helper ended
    expect(processesUnder(root).filter((line) => !line.includes('.sshd'))).toEqual([]); // a jump's ssh, which names the config
  });

  afterAll(() => {
    expect(mtimeOf(join(homedir(), '.ssh', 'known_hosts'))).toBe(personKnownHosts); // the person's known_hosts untouched
  });

  let configs = 0;
  // A scratch config: build-box is the destination sshd, jump-1 the second one, via-jump the destination through it.
  function config(options: { knownHosts?: string; identity?: string; before?: string[]; destination?: string[] } = {}) {
    const name = `config-${++configs}`;
    const knownHosts = options.knownHosts ?? path(`${name}.known_hosts`);
    writeFileSync(
      path(name),
      [
        ...(options.before ?? []),
        'Host build-box', '  HostName 127.0.0.1', `  Port ${ports.destination}`, ...(options.destination ?? []),
        'Host via-jump', '  HostName 127.0.0.1', `  Port ${ports.destination}`, '  ProxyJump jump-1',
        'Host jump-1', '  HostName 127.0.0.1', `  Port ${ports.jump}`,
        'Host closed-port', '  HostName 127.0.0.1', `  Port ${ports.closed}`,
        'Host silent', '  HostName 127.0.0.1', `  Port ${ports.silent}`,
        'Host nowhere', '  HostName no-such-host.invalid',
        'Host *', `  User ${userInfo().username}`, `  UserKnownHostsFile ${knownHosts}`, `  GlobalKnownHostsFile ${path('global_known_hosts')}`,
        `  IdentityFile ${path(options.identity ?? 'user')}`, '  IdentitiesOnly yes', '',
      ].join('\n'),
    );
    return { file: path(name), knownHosts };
  }

  const deps = (configFile: string) => ({ program: SSH_PROGRAM, configFile, spawn, env, tmpDir: runs });
  const alias = (name: string): SshTarget => ({ kind: 'alias', alias: name });
  const recording = (...answers: Array<string | null>): SshAsk & { asked: SshPrompt[] } => {
    const asked: SshPrompt[] = [];
    return Object.assign(
      async (prompt: SshPrompt) => {
        asked.push(prompt);
        return answers.shift() ?? null;
      },
      { asked },
    );
  };
  const never = new AbortController().signal;
  async function open(target: SshTarget, configFile: string, ask: SshAsk, signal = never) {
    const session = await openSshSession(target, deps(configFile), ask, signal);
    sessions.push(session);
    return session;
  }
  const destinationName = () => `[127.0.0.1]:${ports.destination}`;
  const knownLine = (key: string) => `${destinationName()} ${readFileSync(path(`${key}.pub`), 'utf8').split(' ').slice(0, 2).join(' ')}\n`;

  it('a first contact asks with the real fingerprint; yes lets ssh write known_hosts, no ends `host-key-refused` with nothing written', async () => {
    const trusted = config();
    const ask = recording('yes');
    const session = await open(alias('build-box'), trusted.file, ask);
    expect(ask.asked).toEqual([
      expect.objectContaining({ kind: 'host-key', origin: { kind: 'host', host: destinationName(), destination: true }, keyType: 'ED25519', fingerprint: fingerprints['host-a'], kept: true }),
    ]);
    expect(readFileSync(trusted.knownHosts, 'utf8')).toContain(destinationName());
    expect(await session.run({ sh: 'echo connected' })).toEqual({ code: 0, stdout: 'connected\n', stderr: '' });

    const refused = config();
    await expect(open(alias('build-box'), refused.file, recording(null))).rejects.toMatchObject({ reason: 'host-key-refused' });
    expect(existsSync(refused.knownHosts) ? readFileSync(refused.knownHosts, 'utf8') : '').toBe('');
  });

  it('asks the same first contact under StrictHostKeyChecking no and accept-new, and ends `host-key-strict` with no question under yes', async () => {
    for (const setting of ['no', 'accept-new']) {
      const weak = config({ destination: [`  StrictHostKeyChecking ${setting}`] });
      const ask = recording(null);
      await expect(open(alias('build-box'), weak.file, ask)).rejects.toMatchObject({ reason: 'host-key-refused' });
      expect(ask.asked).toEqual([expect.objectContaining({ kind: 'host-key', fingerprint: fingerprints['host-a'] })]);
      expect(existsSync(weak.knownHosts)).toBe(false);
    }
    const strict = config({ destination: ['  StrictHostKeyChecking yes'] });
    const ask = recording('yes');
    await expect(open(alias('build-box'), strict.file, ask)).rejects.toMatchObject({ reason: 'host-key-strict' });
    expect(ask.asked).toEqual([]);
  });

  it('follows the host check that applies to the master’s own command, and refuses a changed key under either', async () => {
    // The host block says yes and the Match for a connection that runs no session says no: the master's is no, so `ask`.
    const relaxedForMaster = { before: ['Match sessiontype none', '  StrictHostKeyChecking no'], destination: ['  StrictHostKeyChecking yes'] };
    const first = config(relaxedForMaster);
    const asked = recording(null);
    await expect(open(alias('build-box'), first.file, asked)).rejects.toMatchObject({ reason: 'host-key-refused' });
    expect(asked.asked).toHaveLength(1);
    // The reverse: the master's is yes.
    const strictForMaster = { before: ['Match sessiontype none', '  StrictHostKeyChecking yes'], destination: ['  StrictHostKeyChecking no'] };
    const second = config(strictForMaster);
    const notAsked = recording('yes');
    await expect(open(alias('build-box'), second.file, notAsked)).rejects.toMatchObject({ reason: 'host-key-strict' });
    expect(notAsked.asked).toEqual([]);
    for (const options of [relaxedForMaster, strictForMaster]) {
      const changed = config(options);
      writeFileSync(changed.knownHosts, knownLine('host-a-replaced'));
      const ask = recording('yes');
      await expect(open(alias('build-box'), changed.file, ask)).rejects.toMatchObject({ reason: 'host-key-changed' });
      expect(ask.asked).toEqual([]);
    }
  });

  it('ends a replaced host key `host-key-changed` with no question, under the default, no and accept-new', async () => {
    for (const destination of [[], ['  StrictHostKeyChecking no'], ['  StrictHostKeyChecking accept-new']]) {
      const changed = config({ destination });
      writeFileSync(changed.knownHosts, knownLine('host-a-replaced'));
      const ask = recording('yes');
      await expect(open(alias('build-box'), changed.file, ask)).rejects.toMatchObject({ reason: 'host-key-changed', technical: expect.stringContaining('has changed') });
      expect(ask.asked).toEqual([]);
      expect(readFileSync(changed.knownHosts, 'utf8')).toBe(knownLine('host-a-replaced'));
    }
  });

  it('says the key is not kept where known_hosts is /dev/null, and asks again on the next connection', async () => {
    const unkept = config({ knownHosts: '/dev/null' });
    for (let round = 0; round < 2; round++) {
      const ask = recording('yes');
      const session = await open(alias('build-box'), unkept.file, ask);
      expect(session.resolved.keepsHostKeys).toBe(false);
      expect(ask.asked).toEqual([expect.objectContaining({ kind: 'host-key', kept: false })]);
      await session.close();
    }
  });

  it('names each host of a jump chain as the origin of its own first contact', async () => {
    const chain = config();
    const ask = recording('yes', 'yes');
    const session = await open(alias('via-jump'), chain.file, ask);
    expect(session.resolved.proxyJump).toBe('jump-1');
    expect(ask.asked).toEqual([
      expect.objectContaining({ kind: 'host-key', origin: { kind: 'host', host: `[127.0.0.1]:${ports.jump}`, destination: false }, fingerprint: fingerprints['host-b'], kept: null }),
      expect.objectContaining({ kind: 'host-key', origin: { kind: 'host', host: destinationName(), destination: true }, fingerprint: fingerprints['host-a'], kept: true }),
    ]);
    expect(await session.run({ sh: 'echo through' })).toMatchObject({ code: 0, stdout: 'through\n' });
  });

  it('asks a locked key’s passphrase, again after a wrong one, and the answer signs in', async () => {
    const locked = config({ identity: 'user-locked' });
    writeFileSync(locked.knownHosts, knownLine('host-a'));
    const ask = recording('wrong', PASSPHRASE);
    const session = await open(alias('build-box'), locked.file, ask);
    expect(ask.asked).toEqual([
      { kind: 'passphrase', origin: { kind: 'this-mac' }, key: path('user-locked'), again: false },
      { kind: 'passphrase', origin: { kind: 'this-mac' }, key: path('user-locked'), again: true },
    ]);
    expect(await session.run({ sh: 'echo in' })).toMatchObject({ code: 0, stdout: 'in\n' });
  });

  it('names an unknown key `auth`, a closed port `refused-port` and a name that does not resolve `no-such-host`', async () => {
    const stranger = config({ identity: 'user-stranger' });
    writeFileSync(stranger.knownHosts, knownLine('host-a'));
    await expect(open(alias('build-box'), stranger.file, recording())).rejects.toMatchObject({ reason: 'auth' });
    const plain = config();
    await expect(open(alias('closed-port'), plain.file, recording())).rejects.toMatchObject({ reason: 'refused-port' });
    await expect(open(alias('nowhere'), plain.file, recording())).rejects.toMatchObject({ reason: 'no-such-host' });
  });

  it('runs two channels through one master: stdin arrives and a remote exit code comes back', async () => {
    const known = config();
    writeFileSync(known.knownHosts, knownLine('host-a'));
    const session = await open(alias('build-box'), known.file, recording());
    const bytes = new Uint8Array(256 * 1024).map((_, i) => i % 251);
    const [counted, four] = await Promise.all([session.run({ sh: 'wc -c' }, { stdin: bytes }), session.run({ sh: 'exit 4' })]);
    expect(counted.stdout.trim()).toBe(String(bytes.length));
    expect(four.code).toBe(4);
    expect(await session.run({ script: 'printf "%s" "$0"; exit 7\n' })).toEqual({ code: 7, stdout: 'sh', stderr: '' });
  });

  it('fails a channel closed when the master is gone: `connection-lost`, and its command never ran on the server', async () => {
    const known = config();
    writeFileSync(known.knownHosts, knownLine('host-a'));
    const session = await open(alias('build-box'), known.file, recording());
    const lost = new Promise((resolve) => session.onLost(resolve));
    const socket = join(runs, readdirSync(runs)[0]!, 'm');
    const master = masterPid(socket);
    process.kill(master, 'SIGKILL');
    // The channel's list against the dead master's socket, with what a fresh connection would need to succeed put
    // within its reach (scratch options only, after the channel's own, which ssh takes first): it still connects
    // nowhere. The same list without ProxyCommand=false does sign in afresh and runs its command, so the guard is what
    // stopped it.
    const typed: SshTarget = { kind: 'typed', user: userInfo().username, host: '127.0.0.1', port: null };
    const reach = [
      `Port=${ports.destination}`, `IdentityFile=${path('user')}`, 'IdentitiesOnly=yes', `UserKnownHostsFile=${known.knownHosts}`,
      `GlobalKnownHostsFile=${path('global_known_hosts')}`, 'StrictHostKeyChecking=no',
    ].flatMap((option) => ['-o', option]);
    const channel = (command: string, guarded: boolean) => {
      const args = channelArgs(typed, socket, command);
      const options = guarded ? args : args.filter((arg, i) => arg !== 'ProxyCommand=false' && args[i + 1] !== 'ProxyCommand=false');
      const dash = options.indexOf('--');
      return spawnSync(SSH_PROGRAM, [...options.slice(0, dash), ...reach, ...options.slice(dash)], { env, encoding: 'utf8' });
    };
    expect(channel(`touch '${path('ran-guarded')}'`, true).status).toBe(255);
    expect(existsSync(path('ran-guarded'))).toBe(false);
    expect(channel(`touch '${path('ran-unguarded')}'`, false).status).toBe(0);
    expect(existsSync(path('ran-unguarded'))).toBe(true);
    expect(await lost).toMatchObject({ reason: 'connection-lost' });
    await expect(session.run({ sh: `touch '${path('ran')}'` })).rejects.toMatchObject({ reason: 'connection-lost' });
    expect(existsSync(path('ran'))).toBe(false);
  });

  it('stops while the master connects to a port that never answers, leaving no process, socket or directory', async () => {
    const plain = config();
    const stop = new AbortController();
    const opening = open(alias('silent'), plain.file, recording(), stop.signal);
    await until(() => readdirSync(runs).length === 1 && processesUnder(runs).some((line) => line.includes(' -M ')));
    stop.abort();
    await expect(opening).rejects.toMatchObject({ reason: 'cancelled' });
  });

  it('stops while a question waits: the question withdrawn, nothing written, nothing left', async () => {
    const pending = config();
    const stop = new AbortController();
    const question: { withdrawn: AbortSignal | null } = { withdrawn: null };
    const opening = open(alias('build-box'), pending.file, (_prompt, signal) => {
      question.withdrawn = signal;
      return new Promise(() => undefined);
    }, stop.signal);
    await until(() => question.withdrawn !== null);
    expect(processesUnder(runs).some((line) => line.includes('a.cjs'))).toBe(true); // the helper is waiting
    stop.abort();
    await expect(opening).rejects.toMatchObject({ reason: 'cancelled' });
    expect(question.withdrawn!.aborted).toBe(true);
    expect(existsSync(pending.knownHosts)).toBe(false);
  });

  it('lists a config whose Match exec would create a marker, and no marker exists', () => {
    const home = path('home');
    mkdirSync(join(home, '.ssh'), { recursive: true });
    const marker = path('match-exec-ran');
    writeFileSync(join(home, '.ssh', 'config'), `Host build-box\n  HostName 127.0.0.1\nMatch exec "touch '${marker}'"\n  User matched\nHost gpu-1\n`);
    const before = readFileSync(join(home, '.ssh', 'config'));
    expect(listConfigHosts({ fs: { readFileSync, readdirSync }, home }).hosts.map((host) => host.alias)).toEqual(['build-box', 'gpu-1']);
    expect(existsSync(marker)).toBe(false);
    expect(readFileSync(join(home, '.ssh', 'config'))).toEqual(before);
  });
});

function mtimeOf(file: string): number | null {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer((socket: Socket) => socket.destroy());
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

function processesUnder(dir: string): string[] {
  const listed = spawnSync('/bin/ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' }).stdout;
  return listed.split('\n').filter((line) => line.includes(dir) && !line.includes('/bin/ps'));
}

function masterPid(socket: string): number {
  const line = processesUnder(socket).find((entry) => entry.includes(' -M '));
  if (!line) throw new Error('no master');
  return Number(line.trim().split(/\s+/)[0]);
}

async function until(condition: () => boolean): Promise<void> {
  while (!condition()) await new Promise((resolve) => setTimeout(resolve, 20));
}
