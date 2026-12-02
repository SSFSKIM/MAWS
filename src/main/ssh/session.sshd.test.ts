// The SSH connection against real sshds (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3, "Against real sshds"; Acceptance 1, 3 and 4 at the module's level, and the connection rows of §12; the root spec
// docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// The test starts /usr/sbin/sshd as itself on loopback ports with scratch host keys and scratch user keys, and drives
// the real /usr/bin/ssh through the module with a scratch config. Nothing of the home of the account it runs as is
// used, on either end:
// - the servers (SERVER_CONFIG): host keys, authorized keys and every per-user file a default would look for under the
//   home point into scratch or are off, and the remote shell is given a scratch HOME (and ZDOTDIR), so its startup files
//   are the scratch home's; sshd still starts a session's command in the account's home directory, which it always does;
// - the client: every config the master and the evaluation read is a scratch one, naming scratch known_hosts files and
//   scratch keys only (IdentitiesOnly, IdentityAgent none), and SSH_AUTH_SOCK is unset. Channels and control requests run
//   with `-F /dev/null` by design and never sign in (args.ts); the one fresh connection a case makes on purpose is given
//   scratch options.
// The scratch root is MAWS_SSH_TEST_SCRATCH, else the system temporary directory; the sessions' own private directories
// are under the system temporary directory, as in the product, where the control socket's path stays under the Unix
// limit.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { channelArgs, readSshVersion } from './args';
import { listConfigHosts } from './config-hosts';
import { openSshSession, SSH_PROGRAM } from './session';
import type { SshAsk, SshPrompt, SshSession, SshTarget } from './types';

const SSHD = '/usr/sbin/sshd';

// From OpenSSH 9.8 sshd refuses a source address for a while after it failed to sign in, and this file fails sign-ins
// from 127.0.0.1 on purpose; an older sshd does not know the option and refuses it as fatal. macOS's sshd and ssh are
// one OpenSSH build, so the client's version stands for the server's.
function penalties(): string[] {
  const version = readSshVersion(spawnSync(SSH_PROGRAM, ['-V'], { encoding: 'utf8' }).stderr);
  return version !== null && (version.major > 9 || (version.major === 9 && version.minor >= 8)) ? ['PerSourcePenalties no'] : [];
}

// Everything sshd_config(5) would otherwise look for under the account's home, pointed into scratch or turned off.
function serverConfig(path: (name: string) => string, forwarding: 'no' | 'local'): string[] {
  return [
    'PidFile none',
    `AuthorizedKeysFile ${path('authorized_keys')}`, // default .ssh/authorized_keys .ssh/authorized_keys2, under the home
    'AuthorizedKeysCommand none',
    'AuthorizedPrincipalsFile none',
    'AuthorizedPrincipalsCommand none',
    'TrustedUserCAKeys none',
    'RevokedKeys none',
    'Banner none',
    'StrictModes no', // it checks the modes of the files and directories above the keys, here scratch ones
    'UsePAM no',
    'PasswordAuthentication no',
    'KbdInteractiveAuthentication no',
    'PubkeyAuthentication yes',
    'HostbasedAuthentication no', // ~/.shosts, ~/.rhosts, ~/.ssh/known_hosts
    'IgnoreRhosts yes',
    'IgnoreUserKnownHosts yes',
    'PermitUserEnvironment no', // ~/.ssh/environment
    'PermitUserRC no', // ~/.ssh/rc
    'X11Forwarding no', // xauth and ~/.Xauthority
    'AllowAgentForwarding no',
    `AllowTcpForwarding ${forwarding}`, // the jump host carries the destination's bytes (-W), which is a local forward
    'PermitTTY no',
    'PrintMotd no',
    'PrintLastLog no', // and with no TTY, ~/.hushlogin is never looked for
    `SetEnv HOME=${path('remote-home')} ZDOTDIR=${path('remote-home')}`, // the remote shell's startup files
  ];
}
const PASSPHRASE = 'pass phrase';

// macOS: the product's ssh is /usr/bin/ssh, and macOS's sshd runs unprivileged for the test
describe.skipIf(process.platform !== 'darwin')('the SSH connection against real sshds', { timeout: 60_000 }, () => {
  let root = '';
  let runs = ''; // the sessions' temporary root, under the system temporary directory
  const servers: Array<{ child: ChildProcess }> = [];
  const listeners: Server[] = [];
  const ports = { destination: 0, jump: 0, closed: 0, silent: 0 };
  const fingerprints: Record<string, string> = {};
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
        `Port ${port}`, 'ListenAddress 127.0.0.1', `HostKey ${path(hostKey)}`, ...serverConfig(path, name === 'jump' ? 'local' : 'no'), ...penalties(), '',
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
    keygen('host-a');
    keygen('host-a-replaced');
    keygen('host-b');
    keygen('user');
    keygen('user-locked', PASSPHRASE);
    keygen('user-stranger');
    writeFileSync(path('authorized_keys'), readFileSync(path('user.pub'), 'utf8') + readFileSync(path('user-locked.pub'), 'utf8'));
    mkdirSync(path('remote-home'));
    for (const file of ['.zshenv', '.bashrc']) writeFileSync(join(path('remote-home'), file), `touch '${path('remote-home-read')}'\n`);
    ports.destination = await startSshd('destination', 'host-a');
    ports.jump = await startSshd('jump', 'host-b');
    ports.closed = await freePort();
    const silent = createServer(() => undefined); // accepts, and never says a word
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    listeners.push(silent);
    ports.silent = (silent.address() as { port: number }).port;
  }, 60_000);

  afterAll(() => {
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

  let configs = 0;
  // A scratch config: build-box is the destination sshd, jump-1 the second one, via-jump the destination through it.
  function config(options: { knownHosts?: string; identities?: string[]; before?: string[]; destination?: string[]; every?: string[] } = {}) {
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
        ...(options.identities ?? ['user']).map((identity) => `  IdentityFile ${path(identity)}`), '  IdentitiesOnly yes', '  IdentityAgent none',
        ...(options.every ?? []), '',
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

  it('checks the destination’s key against known_hosts though the config exempts a loopback address or a proxied connection', async () => {
    // every destination here is loopback: NoHostAuthenticationForLocalhost yes would accept its key with no look
    const loopback = config({ destination: ['  NoHostAuthenticationForLocalhost yes', '  StrictHostKeyChecking yes'] });
    const notAsked = recording('yes');
    await expect(open(alias('build-box'), loopback.file, notAsked)).rejects.toMatchObject({ reason: 'host-key-strict' });
    expect(notAsked.asked).toEqual([]);
    const asked = recording(null);
    await expect(open(alias('build-box'), config({ destination: ['  NoHostAuthenticationForLocalhost yes'] }).file, asked)).rejects.toMatchObject({ reason: 'host-key-refused' });
    expect(asked.asked).toEqual([expect.objectContaining({ kind: 'host-key', origin: expect.objectContaining({ destination: true }) })]);
    // Apple's NoHostAuthenticationForProxyCommand yes would accept it through a ProxyJump, an implicit ProxyCommand
    const proxied = config({ before: ['Host via-jump', '  NoHostAuthenticationForProxyCommand yes', '  StrictHostKeyChecking yes'] });
    const jumpOnly = recording('yes'); // the jump's own first contact, as its configuration checks it
    await expect(open(alias('via-jump'), proxied.file, jumpOnly)).rejects.toMatchObject({ reason: 'host-key-strict' });
    expect(jumpOnly.asked.every((prompt) => prompt.kind === 'host-key' && prompt.origin.kind === 'host' && !prompt.origin.destination)).toBe(true);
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
    const locked = config({ identities: ['user-locked'] });
    writeFileSync(locked.knownHosts, knownLine('host-a'));
    const ask = recording('wrong', PASSPHRASE);
    const session = await open(alias('build-box'), locked.file, ask);
    expect(ask.asked).toEqual([
      { kind: 'passphrase', origin: { kind: 'this-mac' }, key: path('user-locked'), again: false },
      { kind: 'passphrase', origin: { kind: 'this-mac' }, key: path('user-locked'), again: true },
    ]);
    expect(await session.run({ sh: 'echo in' })).toMatchObject({ code: 0, stdout: 'in\n' });
  });

  it('ends the opening at a cancelled passphrase, though ssh would go on and sign in with the next key', async () => {
    const two = config({ identities: ['user-locked', 'user'] });
    writeFileSync(two.knownHosts, knownLine('host-a'));
    const ask = recording(null);
    await expect(open(alias('build-box'), two.file, ask)).rejects.toMatchObject({ reason: 'cancelled' });
    expect(ask.asked).toEqual([expect.objectContaining({ kind: 'passphrase', key: path('user-locked') })]);
    // The same config with the passphrase answered signs in, so the cancel is what stopped it.
    const session = await open(alias('build-box'), two.file, recording(PASSPHRASE));
    expect(await session.run({ sh: 'echo in' })).toMatchObject({ code: 0 });
  });

  it('asks and stays in the foreground whatever the config says of BatchMode and ForkAfterAuthentication', async () => {
    const forcing = config({ every: ['  BatchMode yes', '  ForkAfterAuthentication yes'] });
    const ask = recording('yes');
    const session = await open(alias('build-box'), forcing.file, ask);
    expect(ask.asked).toEqual([expect.objectContaining({ kind: 'host-key' })]);
    const lost: unknown[] = [];
    session.onLost((failure) => lost.push(failure));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(lost).toEqual([]); // a master that forked would have left its child process, ours, at once
    expect(processesUnder(runs).some((line) => line.includes(' -M '))).toBe(true);
    expect(await session.run({ sh: 'echo here' })).toMatchObject({ code: 0, stdout: 'here\n' });
  });

  it('gives the remote shell the scratch home, so the account’s own startup files are never read', async () => {
    const known = config();
    writeFileSync(known.knownHosts, knownLine('host-a'));
    const session = await open(alias('build-box'), known.file, recording());
    expect((await session.run({ sh: 'echo "$HOME"' })).stdout.trim()).toBe(path('remote-home'));
    expect(existsSync(path('remote-home-read'))).toBe(true); // the scratch home's startup file is the one the shell read
  });

  it('names an unknown key `auth`, a closed port `refused-port` and a name that does not resolve `no-such-host`', async () => {
    const stranger = config({ identities: ['user-stranger'] });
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
    // nowhere. The same list without ProxyCommand=/usr/bin/false does sign in afresh and runs its command, so the guard is what
    // stopped it.
    const typed: SshTarget = { kind: 'typed', user: userInfo().username, host: '127.0.0.1', port: null };
    const reach = [
      `Port=${ports.destination}`, `IdentityFile=${path('user')}`, 'IdentitiesOnly=yes', `UserKnownHostsFile=${known.knownHosts}`,
      `GlobalKnownHostsFile=${path('global_known_hosts')}`, 'IdentityAgent=none', 'StrictHostKeyChecking=no',
    ].flatMap((option) => ['-o', option]);
    const channel = (command: string, guarded: boolean) => {
      const args = channelArgs(typed, socket, command);
      const options = guarded ? args : args.filter((arg, i) => arg !== 'ProxyCommand=/usr/bin/false' && args[i + 1] !== 'ProxyCommand=/usr/bin/false');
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
    expect(listConfigHosts({ fs: { readFileSync, readdirSync, statSync }, home }).hosts.map((host) => host.alias)).toEqual(['build-box', 'gpu-1']);
    expect(existsSync(marker)).toBe(false);
    expect(readFileSync(join(home, '.ssh', 'config'))).toEqual(before);
  });
});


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
  const listed = spawnSync('/bin/ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout; // a busy Mac's list passes spawnSync's 1 MiB default
  return listed.split('\n').filter((line) => line.includes(dir) && !line.includes('/bin/ps'));
}

function masterPid(socket: string): number {
  const line = processesUnder(socket).find((entry) => entry.includes(' -M '));
  if (!line) throw new Error('no master found under the run’s scratch directory'); // nothing of the machine's other processes
  return Number(line.trim().split(/\s+/)[0]);
}

async function until(condition: () => boolean, limitMs = 20_000): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`still waiting after ${limitMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
