// The commands this Mac runs on a machine (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M4, A16; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// The remote login shell is unknown (fish, csh), so a command is one of A16's three forms, rendered by the session
// (src/main/ssh/args.ts). Every command that names a path of the machine is built here, by `remoteCommand`, in the first
// form: an absolute program and its arguments, each single-quoted. A script that needs paths is `/bin/sh -c '<script>'`
// with the paths as its positional arguments, so the script holds none of them and no path is ever read by a shell as
// anything but one word; a home with a space in it (a Mac's default profile has one) is one argument like any other.
// The one value no form can carry is a single quote: such a path is refused as `unusual-home` before any command is
// built (`unquotable`).
import type { RemoteCommand } from '../ssh';

/** Whether a value cannot be carried by A16's forms: it holds a single quote (or a newline, which no line of ours parses). */
export const unquotable = (value: string): boolean => /['\n\0]/.test(value);

/** A16's first form for a program of the machine; a script runs as `/bin/sh -c <script> sh <args…>`. */
export function remoteCommand(command: { program: string; args: readonly string[] } | { sh: string; args: readonly string[] }): RemoteCommand {
  // A script is ours and may span lines; a quote would end its quoting all the same.
  if ('sh' in command && /['\0]/.test(command.sh)) throw new Error('a remote script cannot carry a quote inside a quote (A16)');
  const shaped = 'program' in command ? { program: command.program, args: [...command.args] } : { program: '/bin/sh', args: ['-c', command.sh, 'sh', ...command.args] };
  if (!shaped.program.startsWith('/')) throw new Error(`a remote program is named by its absolute path (A16): ${shaped.program}`);
  const values = 'program' in command ? [shaped.program, ...shaped.args] : [shaped.program, ...command.args];
  for (const value of values) if (unquotable(value)) throw new Error('a remote command cannot carry a quote inside a quote (A16)');
  return shaped;
}
