// A typed target and the argument lists of A11 (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M3;
// the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
import { describe, expect, it } from 'vitest';
import { masterArgs, renderRemoteCommand } from './args';
import { parseTypedTarget } from './target';

describe('parseTypedTarget (A7)', () => {
  it.each([
    ['dev@build-box.example.com:2222', { user: 'dev', host: 'build-box.example.com', port: 2222 }],
    ['build-box', { user: null, host: 'build-box', port: null }],
    ['[2001:db8::1]:2222', { user: null, host: '2001:db8::1', port: 2222 }],
  ])('takes %j', (text, parsed) => {
    expect(parseTypedTarget(text)).toEqual(parsed);
  });

  it.each([
    '-oProxyCommand=x',
    'dev@-oProxyCommand=x',
    '',
    'build-box:65536',
    '::1',
    'dev@ops@build-box',
    'build-box;id',
    '[1:2:3]',
  ])('refuses %j', (text) => {
    expect(parseTypedTarget(text)).toBeNull();
  });
});

describe('the master’s arguments (A11)', () => {
  it('forward nothing and run nothing the configuration names, whatever it says for the person’s own terminals', () => {
    const target = { kind: 'alias', alias: 'build-box' } as const;
    const list = masterArgs(target, { socket: '/t/m', configFile: null, forkAfterAuthentication: true }, { floor: 'ask', proxyCommandExemption: false });
    const options = list.filter((_, i) => list[i - 1] === '-o');
    expect(options).toEqual(expect.arrayContaining(['ForwardAgent=no', 'ForwardX11=no', 'ClearAllForwardings=yes', 'PermitLocalCommand=no', 'RemoteCommand=none']));
  });
});

describe('a remote command (A16)', () => {
  it('quotes a program and its arguments, each in single quotes', () => {
    expect(renderRemoteCommand({ program: '/home/dev/.local/share/maws/mawsd/bin/mawsd', args: ['enroll', '--name', 'build box'] })).toEqual({
      command: "'/home/dev/.local/share/maws/mawsd/bin/mawsd' 'enroll' '--name' 'build box'",
      stdin: null,
    });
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
