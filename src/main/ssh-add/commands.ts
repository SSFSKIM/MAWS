// The commands this Mac runs on a machine (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M4, A16; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// The remote login shell is unknown (fish, csh), so a command is one of A16's three forms, rendered by the session
// (src/main/ssh/args.ts). Every command that names a path of the machine is built here, by `remoteCommand`, in the first
// form: an absolute program and its arguments, each single-quoted. A script that needs paths is `/bin/sh -c '<script>'`
// with the paths as its positional arguments, so the script holds none of them and no path is ever read by a shell as
// anything but one word; a home with a space in it (a Mac's default profile has one) is one argument like any other.
// A command is one physical line, a script included: a csh login shell refuses a newline inside single quotes. The
// values no form can carry are a single quote and a newline: such a path is refused as `unusual-home` before any
// command is built (`unquotable`), and a script of ours with either is refused here, so one cannot come back.
import type { RemoteCommand } from '../ssh';

/** Whether a value cannot be carried by A16's forms: it holds a single quote, a newline, a CR or a NUL (as M3's renderer refuses). */
export const unquotable = (value: string): boolean => /['\n\r\0]/.test(value);

/** A16's first form for a program of the machine; a script runs as `/bin/sh -c <script> sh <args…>`. */
export function remoteCommand(command: { program: string; args: readonly string[] } | { sh: string; args: readonly string[] }): RemoteCommand {
  const shaped = 'program' in command ? { program: command.program, args: [...command.args] } : { program: '/bin/sh', args: ['-c', command.sh, 'sh', ...command.args] };
  if (!shaped.program.startsWith('/')) throw new Error(`a remote program is named by its absolute path (A16): ${shaped.program}`);
  for (const value of [shaped.program, ...shaped.args]) if (unquotable(value)) throw new Error('a remote command cannot carry a quote, a newline or a CR inside a quote (A16)');
  return shaped;
}
