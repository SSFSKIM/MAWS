// A typed target and the argument lists of A11 (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M3;
// the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
import { describe, expect, it } from 'vitest';
import { channelArgs, controlArgs, evaluationArgs, masterArgs, readSshVersion, renderRemoteCommand, takesForkAfterAuthentication } from './args';
import { destinationOf, parseTypedTarget } from './target';

describe('parseTypedTarget (A7)', () => {
  it.each([
    ['dev@build-box.example.com:2222', { user: 'dev', host: 'build-box.example.com', port: 2222 }],
    ['build-box', { user: null, host: 'build-box', port: null }],
    ['  gpu-1  ', { user: null, host: 'gpu-1', port: null }],
    ['dev@192.0.2.10', { user: 'dev', host: '192.0.2.10', port: null }],
    ['[2001:db8::1]:2222', { user: null, host: '2001:db8::1', port: 2222 }],
    ['dev@[fe80::1]', { user: 'dev', host: 'fe80::1', port: null }],
    ['build_box.lab:22', { user: null, host: 'build_box.lab', port: 22 }],
    ['dev@build-box.example.com.:2222', { user: 'dev', host: 'build-box.example.com.', port: 2222 }],
    ['[::ffff:192.0.2.10]', { user: null, host: '::ffff:192.0.2.10', port: null }],
  ])('takes %j', (text, parsed) => {
    expect(parseTypedTarget(text)).toEqual(parsed);
  });

  it.each([
    '-oProxyCommand=x',
    'dev@-oProxyCommand=x',
    '',
    'build-box:',
    'build-box:0',
    'build-box:65536',
    'build-box:22x',
    '::1',
    '[build-box]',
    'dev@',
    '@build-box',
    'dev@ops@build-box',
    'build box',
    '-build-box',
    '.build-box',
    'build-box;id',
    "build'box",
    'dev@[fe80::1%en0]',
    '[1:2:3]',
    '[:::]',
    '[2001:db8::1::2]',
    'build-box..',
    '.',
  ])('refuses %j', (text) => {
    expect(parseTypedTarget(text)).toBeNull();
  });
});

describe('the destination (A8)', () => {
  it('dials the alias itself, and a typed target as typed', () => {
    expect(destinationOf({ kind: 'alias', alias: 'build-box' })).toBe('build-box');
    expect(destinationOf({ kind: 'typed', user: 'dev', host: 'build-box.example.com', port: 2222 })).toBe('dev@build-box.example.com');
    expect(destinationOf({ kind: 'typed', user: null, host: '2001:db8::1', port: null })).toBe('2001:db8::1');
  });
});

describe('the argument lists (A11)', () => {
  const alias = { kind: 'alias', alias: 'build-box' } as const;
  const typed = { kind: 'typed', user: 'dev', host: 'build-box.example.com', port: 2222 } as const;
  const MASTER_OPTIONS = [
    '-o', 'ControlPersist=no', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
    '-o', 'RemoteCommand=none', '-o', 'ClearAllForwardings=yes', '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '-o', 'PermitLocalCommand=no',
    '-o', 'BatchMode=no', '-o', 'ForkAfterAuthentication=no',
  ];
  const NEW = { forkAfterAuthentication: true };
  // A11's floor under the destination's host check, after StrictHostKeyChecking: nothing the configuration says lets the
  // destination's key past known_hosts (probed against a scratch sshd, Decision Log of the fix wave)
  const CHECK = ['-o', 'NoHostAuthenticationForLocalhost=no', '-o', 'VerifyHostKeyDNS=no'];
  const ASK = { floor: 'ask', proxyCommandExemption: false } as const;

  it('the master: one process holding the connection, nothing forwarded, the floor passed explicitly, `--` before the destination', () => {
    expect(masterArgs(alias, { socket: '/t/m', configFile: null, ...NEW }, ASK)).toEqual(['-M', '-S', '/t/m', '-N', '-T', ...MASTER_OPTIONS, '-o', 'StrictHostKeyChecking=ask', ...CHECK, '--', 'build-box']);
    expect(masterArgs(typed, { socket: '/t/m', configFile: '/scratch/config', ...NEW }, { floor: 'yes', proxyCommandExemption: false })).toEqual([
      '-F', '/scratch/config', '-M', '-S', '/t/m', '-N', '-T', '-p', '2222', ...MASTER_OPTIONS, '-o', 'StrictHostKeyChecking=yes', ...CHECK, '--', 'dev@build-box.example.com',
    ]);
  });

  // ssh accepts a key with no look at known_hosts when the configuration says so for a loopback address (a local tunnel,
  // a ProxyUseFdpass socket) or for an SSHFP record DNSSEC validated; the master refuses both, whatever the floor
  it('the master never accepts a loopback destination’s key unchecked: NoHostAuthenticationForLocalhost=no', () => {
    for (const floor of ['yes', 'ask'] as const) expect(masterArgs(alias, { socket: '/t/m', configFile: null, ...NEW }, { floor, proxyCommandExemption: false }).join(' ')).toContain('-o NoHostAuthenticationForLocalhost=no');
  });

  it('the master never takes the destination’s key from DNS in place of known_hosts: VerifyHostKeyDNS=no', () => {
    for (const floor of ['yes', 'ask'] as const) expect(masterArgs(alias, { socket: '/t/m', configFile: null, ...NEW }, { floor, proxyCommandExemption: false }).join(' ')).toContain('-o VerifyHostKeyDNS=no');
  });

  // Apple's ssh alone has NoHostAuthenticationForProxyCommand, which also covers ProxyJump (an implicit ProxyCommand);
  // another ssh refuses an option it does not know, so it is passed where the evaluation lists it
  it('where ssh knows it, the master never accepts a proxied destination’s key unchecked: NoHostAuthenticationForProxyCommand=no', () => {
    for (const floor of ['yes', 'ask'] as const) {
      expect(masterArgs(alias, { socket: '/t/m', configFile: null, ...NEW }, { floor, proxyCommandExemption: true }).join(' ')).toContain('-o NoHostAuthenticationForProxyCommand=no');
      expect(masterArgs(alias, { socket: '/t/m', configFile: null, ...NEW }, { floor, proxyCommandExemption: false }).some((arg) => arg.startsWith('NoHostAuthenticationForProxyCommand'))).toBe(false);
    }
  });

  it('forces the master’s lifecycle whatever the configuration says: it may ask, and, where ssh knows the option, stays in the foreground', () => {
    const place = (forkAfterAuthentication: boolean) => ({ socket: '/t/m', configFile: null, forkAfterAuthentication });
    for (const list of [masterArgs(alias, place(true), ASK), evaluationArgs(alias, place(true))]) {
      expect(list.join(' ')).toContain('-o BatchMode=no -o ForkAfterAuthentication=no');
    }
    for (const list of [masterArgs(alias, place(false), ASK), evaluationArgs(alias, place(false))]) {
      expect(list).toContain('BatchMode=no');
      expect(list.some((arg) => arg.startsWith('ForkAfterAuthentication'))).toBe(false);
    }
  });

  it('reads ssh -V, and knows ForkAfterAuthentication from OpenSSH 8.7 on; a version it cannot read counts as older', () => {
    expect(readSshVersion('OpenSSH_10.5p1, LibreSSL 3.3.6\n')).toEqual({ major: 10, minor: 5 });
    expect(readSshVersion('OpenSSH_8.6p1, LibreSSL 3.3.5\n')).toEqual({ major: 8, minor: 6 });
    expect(readSshVersion('OpenSSH_9.6p1 Ubuntu-3ubuntu13.5, OpenSSL 3.0.13 30 Jan 2024\n')).toEqual({ major: 9, minor: 6 });
    expect(readSshVersion('ssh: something else\n')).toBeNull();
    expect(takesForkAfterAuthentication(readSshVersion('OpenSSH_8.6p1, LibreSSL 3.3.5'))).toBe(false);
    expect(takesForkAfterAuthentication(readSshVersion('OpenSSH_8.7p1'))).toBe(true);
    expect(takesForkAfterAuthentication(readSshVersion('OpenSSH_10.5p1, LibreSSL 3.3.6'))).toBe(true);
    expect(takesForkAfterAuthentication(readSshVersion('OpenSSH_7.9p1'))).toBe(false);
    expect(takesForkAfterAuthentication(null)).toBe(false);
  });

  it('the evaluation is the master’s own list, -N, -T and a typed -p among them, with -G and without the host check', () => {
    for (const target of [alias, typed]) {
      for (const configFile of [null, '/scratch/config']) {
        const master = masterArgs(target, { socket: '/t/m', configFile, ...NEW }, { floor: 'ask', proxyCommandExemption: true });
        const evaluation = evaluationArgs(target, { socket: '/t/m', configFile, ...NEW });
        expect(evaluation[0]).toBe('-G');
        // the host check is the master's block, from StrictHostKeyChecking to the destination's `--`
        const check = master.indexOf('StrictHostKeyChecking=ask') - 1;
        expect(evaluation.slice(1)).toEqual([...master.slice(0, check), ...master.slice(master.indexOf('--'))]);
        expect(evaluation.some((arg) => /^(StrictHostKeyChecking|NoHostAuthentication|VerifyHostKeyDNS)/.test(arg))).toBe(false);
      }
    }
    expect(evaluationArgs(typed, { socket: '/t/m', configFile: null, ...NEW })).toEqual(expect.arrayContaining(['-N', '-T', '-p', '2222']));
  });

  it('a channel reads no configuration, never connects afresh, forwards nothing, and runs one command string', () => {
    expect(channelArgs(typed, '/t/m', "'/home/dev/bin/mawsd' 'keys' '--json'")).toEqual([
      '-F', '/dev/null', '-S', '/t/m', '-o', 'ControlMaster=no', '-o', 'BatchMode=yes', '-o', 'ProxyCommand=/usr/bin/false',
      '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '-T', '--', 'dev@build-box.example.com', "'/home/dev/bin/mawsd' 'keys' '--json'",
    ]);
  });

  it('a control request reads no configuration either', () => {
    expect(controlArgs(alias, '/t/m', 'exit')).toEqual(['-F', '/dev/null', '-S', '/t/m', '-O', 'exit', '--', 'build-box']);
  });
});

describe('a remote command (A16)', () => {
  it('quotes a program and its arguments, each in single quotes', () => {
    expect(renderRemoteCommand({ program: '/home/dev/.local/share/maws/mawsd/bin/mawsd', args: ['enroll', '--name', 'build box'] })).toEqual({
      command: "'/home/dev/.local/share/maws/mawsd/bin/mawsd' 'enroll' '--name' 'build box'",
      stdin: null,
    });
  });

  it('runs a script under sh -c, or sends it to sh on stdin', () => {
    expect(renderRemoteCommand({ sh: 'uname -s; id -un' })).toEqual({ command: "sh -c 'uname -s; id -un'", stdin: null });
    expect(renderRemoteCommand({ script: "echo 'it is'\n" })).toEqual({ command: 'sh', stdin: "echo 'it is'\n" });
  });

  it('refuses a quote inside a quote, and a program that is not an absolute path', () => {
    expect(() => renderRemoteCommand({ program: "/home/o'neil/bin/mawsd", args: [] })).toThrow(/quote/);
    expect(() => renderRemoteCommand({ program: '/bin/echo', args: ["it's"] })).toThrow(/quote/);
    expect(() => renderRemoteCommand({ sh: "echo 'x'" })).toThrow(/quote/);
    expect(() => renderRemoteCommand({ sh: 'true\ntrue' })).toThrow(/one line/); // a csh login shell refuses it
    expect(() => renderRemoteCommand({ program: '/bin/echo', args: ['a\nb'] })).toThrow(/one line/);
    expect(() => renderRemoteCommand({ program: 'mawsd', args: [] })).toThrow(/absolute/);
  });
});
