// The commands this Mac runs on a machine (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M4, A16; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7): one
// function builds them in A16's first form, a path with a space is one word, a quote is refused, and what sh runs with
// the paths as its arguments reads them back whole.
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { renderRemoteCommand } from '../ssh/args';
import { remoteCommand, unquotable } from './commands';

const MAC_WRAPPER = '/Users/dev/Library/Application Support/MAWS/mawsd/bin/mawsd';

describe('remoteCommand (A16)', () => {
  it('quotes a program in a home with a space, and each argument, whole', () => {
    expect(renderRemoteCommand(remoteCommand({ program: MAC_WRAPPER, args: ['status', '--json'] })).command).toBe(`'${MAC_WRAPPER}' 'status' '--json'`);
  });

  it('runs a script with its paths as sh’s arguments, never inside the script', () => {
    const command = renderRemoteCommand(remoteCommand({ sh: 'printf "%s|" "$1" "$2"', args: ['/home/a b/x', '/tmp/$HOME `id` "q"'] })).command;
    expect(command).toBe(`'/bin/sh' '-c' 'printf "%s|" "$1" "$2"' 'sh' '/home/a b/x' '/tmp/$HOME \`id\` "q"'`);
    // as a remote login shell of the sh family reads it
    expect(spawnSync('/bin/sh', ['-c', command], { encoding: 'utf8' }).stdout).toBe('/home/a b/x|/tmp/$HOME `id` "q"|');
  });

  it('refuses a quote or a newline, and a program that is not absolute', () => {
    expect(() => remoteCommand({ program: "/home/o'neil/mawsd", args: [] })).toThrow(/quote/);
    expect(() => remoteCommand({ sh: 'true', args: ['/a\nb'] })).toThrow(/quote/);
    expect(() => remoteCommand({ sh: "echo 'x'", args: [] })).toThrow(/quote/);
    expect(() => remoteCommand({ sh: 'set -u\ntrue', args: [] })).toThrow(/newline/); // a csh login shell refuses it
    expect(() => remoteCommand({ program: 'mawsd', args: [] })).toThrow(/absolute/);
    expect(unquotable("o'neil")).toBe(true);
    expect(['a\nb', 'a\rb', 'a\0b'].map(unquotable)).toEqual([true, true, true]);
    expect(unquotable('/Users/dev/Library/Application Support')).toBe(false);
  });
});
