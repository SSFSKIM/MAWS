// The hop of the question sheet's C6.4 live run (docs/doperpowers/plans/2026-12-01-question-sheet-c6-4-reach.md, R14 and
// M3's Decisions): a real SSH connection with a terminal, into the run's own account on the same Mac, through an `sshd`
// of the run's own. The system's `sshd` binary runs as the run's user on a loopback port with a host key, a client key
// and an `authorized_keys` made under the scratch, and nothing of the system's: no configuration file but its own, no
// PAM, no agent or forwarding, no user rc or environment file. A login's HOME and ZDOTDIR are the scratch home's, so the
// account's login shell, which `sshd` runs the remote command with, reads no startup file of the account's home. The
// client runs with no configuration file, the scratch key alone, the scratch known-hosts file and no agent, and forces a
// terminal (`-tt`); its remote command starts the pane's script under `env -i`, carrying across only SSH_CONNECTION and
// SSH_TTY as `sshd` set them. Nothing here names a machine, an account or a home: they are the run's own.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/** The hop's files, all under one directory of the scratch. */
export interface HopFiles {
  dir: string;
  config: string;
  hostKey: string;
  clientKey: string;
  authorizedKeys: string;
  knownHosts: string;
  pidFile: string;
}

export const hopFiles = (dir: string): HopFiles => ({
  dir,
  config: join(dir, 'sshd_config'),
  hostKey: join(dir, 'host_key'),
  clientKey: join(dir, 'client_key'),
  authorizedKeys: join(dir, 'authorized_keys'),
  knownHosts: join(dir, 'known_hosts'),
  pidFile: join(dir, 'sshd.pid'),
});

/** A path or a name the configuration's lines carry as one word: no white space, no quote, no `#`. */
function word(what: string, value: string): string {
  if (value === '' || /[\s"'#\\]/.test(value)) throw new Error(`the hop refuses ${what} ${JSON.stringify(value)}: it must be one plain word`);
  return value;
}

/**
 * The `sshd` configuration: loopback only, on `port`; the scratch's keys alone; `user` (the run's own, the only account an
 * unprivileged `sshd` can log in) by public key and nothing else; a login's HOME and ZDOTDIR the scratch `home`.
 */
export function sshdConfig(f: HopFiles, port: number, user: string, home: string): string {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`the hop's port is 1024 to 65535, not ${port}`);
  return [
    'ListenAddress 127.0.0.1',
    `Port ${port}`,
    `HostKey ${word('the host key', f.hostKey)}`,
    `PidFile ${word('the pid file', f.pidFile)}`,
    `AuthorizedKeysFile ${word('the authorized keys', f.authorizedKeys)}`,
    'AuthorizedPrincipalsFile none',
    'AuthorizedKeysCommand none',
    `AllowUsers ${word('the user', user)}`,
    'PubkeyAuthentication yes',
    'PasswordAuthentication no',
    'KbdInteractiveAuthentication no',
    'HostbasedAuthentication no',
    'UsePAM no',
    // the scratch lies under /tmp, which is writable by all: the modes check would refuse its keys
    'StrictModes no',
    'PermitRootLogin no',
    'PermitUserRC no',
    'PermitUserEnvironment no',
    'AllowAgentForwarding no',
    'AllowTcpForwarding no',
    'AllowStreamLocalForwarding no',
    'PermitTunnel no',
    'X11Forwarding no',
    'PermitTTY yes',
    'PrintMotd no',
    'PrintLastLog no',
    'UseDNS no',
    'MaxStartups 20',
    `SetEnv HOME=${word('the home', home)} ZDOTDIR=${home}`,
    '',
  ].join('\n');
}

/** `sshd` in the foreground, logging to its standard error, with the hop's configuration and no other. */
export const sshdArgv = (f: HopFiles): string[] => ['/usr/sbin/sshd', '-D', '-e', '-f', f.config];

/** The known-hosts line for the hop's host key at the loopback port. */
export const knownHostsLine = (port: number, hostPub: string): string => `[127.0.0.1]:${port} ${hostPub.trim().split(/\s+/).slice(0, 2).join(' ')}\n`;

/** The remote command: `script` under `env -i` in bash with no startup file, SSH_CONNECTION and SSH_TTY carried across. */
export const remoteCommand = (script: string): string => `exec /usr/bin/env -i SSH_CONNECTION="$SSH_CONNECTION" SSH_TTY="$SSH_TTY" /bin/bash --noprofile --norc -c ${quote(script)}`;

/** The client's argv: a forced terminal, no configuration file, the scratch key alone, no agent, the loopback port. */
export function sshArgv(f: HopFiles, port: number, user: string, script: string): string[] {
  return [
    '/usr/bin/ssh', '-tt', '-F', '/dev/null', '-i', f.clientKey,
    '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none', '-o', 'ForwardAgent=no', '-o', 'BatchMode=yes',
    '-o', `UserKnownHostsFile=${f.knownHosts}`, '-o', 'GlobalKnownHostsFile=/dev/null', '-o', 'StrictHostKeyChecking=yes',
    '-o', 'UpdateHostKeys=no', '-o', 'LogLevel=ERROR',
    '-p', String(port), '-l', user, '127.0.0.1', remoteCommand(script),
  ];
}

/** The run's `sshd`, started over keys made under `dir`, and the pane argv that reaches it. */
export class SshHop {
  private output = '';
  private constructor(
    readonly files: HopFiles,
    readonly port: number,
    readonly user: string,
    private readonly child: ChildProcess,
  ) {}

  /** Keys made, `sshd` started and listening on `port`; a start that fails ends what it started and throws. */
  static async start(dir: string, port: number, user: string, home: string): Promise<SshHop> {
    const f = hopFiles(dir);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const [key, comment] of [[f.hostKey, 'hop-host'], [f.clientKey, 'hop-client']] as const) {
      const made = spawnSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', comment, '-f', key], { encoding: 'utf8', timeout: 30_000 });
      if (made.status !== 0) throw new Error(`ssh-keygen ${comment}: ${made.status} ${made.stderr}`);
    }
    copyFileSync(`${f.clientKey}.pub`, f.authorizedKeys);
    chmodSync(f.authorizedKeys, 0o600);
    writeFileSync(f.knownHosts, knownHostsLine(port, readFileSync(`${f.hostKey}.pub`, 'utf8')), { mode: 0o600 });
    writeFileSync(f.config, sshdConfig(f, port, user, home), { mode: 0o600 });
    const tested = spawnSync('/usr/sbin/sshd', ['-t', '-f', f.config], { encoding: 'utf8', timeout: 30_000 });
    if (tested.status !== 0) throw new Error(`sshd -t refused the hop's configuration: ${tested.stderr}`);
    const child = spawn(sshdArgv(f)[0]!, sshdArgv(f).slice(1), { stdio: ['ignore', 'ignore', 'pipe'], env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'C' } });
    const hop = new SshHop(f, port, user, child);
    child.stderr!.on('data', (chunk: Buffer) => void (hop.output += chunk.toString()));
    const listening = `Server listening on 127.0.0.1 port ${port}.`;
    for (const end = Date.now() + 15_000; !hop.output.includes(listening); await new Promise((wake) => setTimeout(wake, 100))) {
      if (child.exitCode !== null || child.signalCode !== null || Date.now() > end) {
        await hop.stop();
        throw new Error(`the hop's sshd did not listen on 127.0.0.1:${port}: ${hop.output.slice(-2_000)}`);
      }
    }
    return hop;
  }

  get pid(): number | null {
    return this.child.pid ?? null;
  }

  /** What `sshd` logged: each login accepted, and each ended. */
  log(): string {
    return this.output;
  }

  /** The pane's argv for `script` (Terminals' `hop`): the client, through the hop. */
  readonly pane = (script: string): string[] => sshArgv(this.files, this.port, this.user, script);

  /** SIGTERM, SIGKILL after 5 s; an exit not seen 5 s after that throws. */
  async stop(): Promise<void> {
    const child = this.child;
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<boolean>((done) => child.once('exit', () => done(true)));
    const within = (ms: number) => Promise.race([exited, new Promise<boolean>((done) => setTimeout(() => done(false), ms).unref())]);
    child.kill('SIGTERM');
    if (!(await within(5_000))) child.kill('SIGKILL');
    if (!(await within(5_000))) throw new Error(`the hop's sshd ${child.pid} did not exit`);
  }
}
