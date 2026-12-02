// The command lines the C6.4 live run's hop composes (ssh-hop.ts; the plan's R14 and M3's Decisions), read without a
// network: what the rig's `sshd` admits, what the client sends, and what of the login's environment reaches the pane's
// script. The hop itself runs only in the live run, on a Mac.
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { hopFiles, knownHostsLine, remoteCommand, sshArgv, sshdArgv, sshdConfig } from './ssh-hop';

const F = hopFiles('/tmp/qs64.abc/hop');
const lines = (text: string) => text.split('\n').filter(Boolean);

describe('the hop’s sshd', () => {
  const config = lines(sshdConfig(F, 47612, 'me', '/tmp/qs64.abc/home'));

  it('listens on loopback alone, at the port, with the scratch’s host key and pid file', () => {
    expect(config.filter((l) => /^(ListenAddress|Port|HostKey|PidFile) /.test(l))).toEqual(['ListenAddress 127.0.0.1', 'Port 47612', 'HostKey /tmp/qs64.abc/hop/host_key', 'PidFile /tmp/qs64.abc/hop/sshd.pid']);
  });

  it('admits the run’s user by the scratch’s authorized key alone, with no PAM, password or other route', () => {
    for (const line of ['AuthorizedKeysFile /tmp/qs64.abc/hop/authorized_keys', 'AuthorizedPrincipalsFile none', 'AuthorizedKeysCommand none', 'AllowUsers me', 'PubkeyAuthentication yes', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no', 'HostbasedAuthentication no', 'UsePAM no', 'PermitRootLogin no'])
      expect(config).toContain(line);
  });

  it('forwards nothing and runs no file of the account’s: no agent, tunnel, user rc or environment file', () => {
    for (const line of ['AllowAgentForwarding no', 'AllowTcpForwarding no', 'AllowStreamLocalForwarding no', 'PermitTunnel no', 'X11Forwarding no', 'PermitUserRC no', 'PermitUserEnvironment no'])
      expect(config).toContain(line);
  });

  it('gives a login the scratch home as HOME and ZDOTDIR, so the login shell reads no startup file of the account', () => {
    expect(config).toContain('SetEnv HOME=/tmp/qs64.abc/home ZDOTDIR=/tmp/qs64.abc/home');
  });

  it('refuses a path that is not one plain word, and a port of the system’s', () => {
    expect(() => sshdConfig(hopFiles('/tmp/a b'), 47612, 'me', '/tmp/h')).toThrow(/one plain word/);
    expect(() => sshdConfig(F, 47612, 'me', '/tmp/h"; x')).toThrow(/one plain word/);
    expect(() => sshdConfig(F, 22, 'me', '/tmp/h')).toThrow(/1024 to 65535/);
  });

  it('runs in the foreground with that file and no other', () => {
    expect(sshdArgv(F)).toEqual(['/usr/sbin/sshd', '-D', '-e', '-f', '/tmp/qs64.abc/hop/sshd_config']);
  });

  it('knows the host key at the loopback port, its comment left off', () => {
    expect(knownHostsLine(47612, 'ssh-ed25519 AAAAC3Nz hop-host\n')).toBe('[127.0.0.1]:47612 ssh-ed25519 AAAAC3Nz\n');
  });
});

describe('the hop’s client', () => {
  const argv = sshArgv(F, 47612, 'me', 'echo hi');
  const options = argv.flatMap((a, i) => (argv[i - 1] === '-o' ? [a] : []));

  it('forces a terminal and reads no configuration file', () => {
    expect(argv.slice(0, 4)).toEqual(['/usr/bin/ssh', '-tt', '-F', '/dev/null']);
  });

  it('offers the scratch key alone, asks no agent and no password, and checks the host against the scratch file alone', () => {
    expect(argv[argv.indexOf('-i') + 1]).toBe('/tmp/qs64.abc/hop/client_key');
    expect(options).toEqual(expect.arrayContaining(['IdentitiesOnly=yes', 'IdentityAgent=none', 'ForwardAgent=no', 'BatchMode=yes', 'UserKnownHostsFile=/tmp/qs64.abc/hop/known_hosts', 'GlobalKnownHostsFile=/dev/null', 'StrictHostKeyChecking=yes', 'UpdateHostKeys=no']));
  });

  it('reaches the user at the loopback port, the remote command last', () => {
    expect(argv.slice(-6)).toEqual(['-p', '47612', '-l', 'me', '127.0.0.1', remoteCommand('echo hi')]);
  });
});

describe('the remote command', () => {
  // the login shell's part, as sshd runs it (`<shell> -c <command>`), with what sshd sets and something it must not carry
  const run = (script: string) =>
    spawnSync('/bin/sh', ['-c', remoteCommand(script)], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', SSH_CONNECTION: '127.0.0.1 50000 127.0.0.1 47612', SSH_TTY: '/dev/ttys009', HOME: '/tmp/qs64.abc/home', SECRET: 'not carried' } });

  it('starts the script under env -i with SSH_CONNECTION and SSH_TTY alone carried across', () => {
    const got = run('env');
    expect(got.status, got.stderr).toBe(0);
    const names = got.stdout.split('\n').filter(Boolean).map((l) => l.slice(0, l.indexOf('=')));
    expect(names).toContain('SSH_CONNECTION');
    expect(names).toContain('SSH_TTY');
    expect(names.filter((n) => !['SSH_CONNECTION', 'SSH_TTY', 'PWD', 'SHLVL', '_', 'OLDPWD'].includes(n)), 'bash’s own and nothing else').toEqual([]);
    expect(got.stdout).toContain('SSH_CONNECTION=127.0.0.1 50000 127.0.0.1 47612\n');
  });

  it('keeps a script’s quotes whole', () => {
    const got = run(`printf '%s|' "it's" 'a "b"'`);
    expect(got.stdout).toBe(`it's|a "b"|`);
  });
});
