// A process started in a folder a check gave (RW9 F1; ./bindings.ts): Git's (F4), a terminal's (F5), the engine's (F6).
//
// Its working directory is named by a path, and the folder at that path may be another by the time it starts. So the
// process begins as a short shell that compares where it stands with the folder that was checked and then becomes the
// program (`exec`, the same process: its signals, its terminal and its exit are the program's). A working directory
// follows the folder and not the name, so nothing done to the path after the comparison matters. Where it stands
// elsewhere it ends with ENTER_MOVED and starts nothing.
//
// A process for Git starts at the checkout's top and names the Git directory itself, so Git never searches upwards into
// another repository. Git opens that directory by its path, after the comparison, and names below the checkout's
// top, the chosen folder's among them, by theirs: the few milliseconds between are what this doesn't close.
import { execFile } from 'node:child_process';
import type { Anchor } from '@shared/machine/registry';
import type { CheckedFolder } from './bindings';

/** The exit of a process whose folder was another when it started; nothing ran. */
export const ENTER_MOVED = 111;

export interface Entered {
  file: string;
  args: string[];
  cwd: string;
  /** Set over the process's environment. */
  env: Record<string, string>;
}

const DARWIN = process.platform === 'darwin';
const STAT = DARWIN ? '/usr/bin/stat' : 'stat';
const FLAG = DARWIN ? '-f' : '-c';
const DATED = DARWIN ? '%d:%i:%B' : '%d:%i:%W';
const UNDATED = '%d:%i';

const wordOf = ({ dev, ino, birth }: Anchor, dated: boolean): string => (dated ? `${dev}:${ino}:${BigInt(birth) / 1_000_000_000n}` : `${dev}:${ino}`);

// Whether this system's `stat` tells the birth time Node reads: an older coreutils has none where the kernel does. Asked
// once, of the first folder entered that has one.
let births: Promise<boolean> | undefined;
const tellsBirth = ({ path, anchor }: Pick<CheckedFolder, 'path' | 'anchor'>): Promise<boolean> => {
  if (anchor.birth === '0') return Promise.resolve(false);
  births ??= new Promise((resolve) => execFile(STAT, [FLAG, DATED, path], (error, stdout) => resolve(error === null && stdout.trim() === wordOf(anchor, true))));
  return births;
};

/** `entering`, before the program and its arguments. */
export async function enter(folder: Pick<CheckedFolder, 'path' | 'anchor' | 'repository'>, file: string, args: readonly string[]): Promise<Entered> {
  const before = await entering(folder);
  return { ...before, args: [...before.args, file, ...args] };
}

/**
 * What to start so that the program whose words follow runs in `folder`, or not at all. With the check's repository it runs at the checkout's
 * top, with Git's directories named.
 */
export async function entering(folder: Pick<CheckedFolder, 'path' | 'anchor' | 'repository'>): Promise<Entered> {
  const tells = await tellsBirth(folder);
  const repo = folder.repository;
  const places = repo === undefined ? [{ path: '.', anchor: folder.anchor }] : [{ path: '.', anchor: repo.top.anchor }, repo.gitDir, repo.commonDir, ...(folder.path === repo.top.path ? [] : [{ path: folder.path, anchor: folder.anchor }])];
  const compared = places.map(({ path, anchor }) => {
    const dated = tells && anchor.birth !== '0';
    return [dated ? DATED : UNDATED, path, wordOf(anchor, dated)];
  });
  return {
    file: '/bin/sh',
    args: ['-c', SCRIPT, 'enter', String(compared.length), ...compared.flat()],
    cwd: repo?.top.path ?? folder.path,
    env: repo === undefined ? {} : { GIT_DIR: repo.gitDir.path, GIT_COMMON_DIR: repo.commonDir.path, GIT_WORK_TREE: '.' },
  };
}

// `$1`: how many comparisons follow, each a format, a path and the word expected; then the program and its arguments.
// Every value is an argument, none is text of the script.
const SCRIPT = `n=$1
shift
while [ "$n" -gt 0 ]; do
  [ "$(${STAT} ${FLAG} "$1" "$2" 2>/dev/null)" = "$3" ] || exit ${ENTER_MOVED}
  shift 3
  n=$((n - 1))
done
exec "$@"`;
