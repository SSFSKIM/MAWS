// The oldest git each read here works with (RW9 F4). A machine's git is what its system has: Ubuntu 22.04 has 2.34,
// 20.04 has 2.25.
//
// - 2.31 is the least: `rev-parse --path-format` and config by environment (`GIT_CONFIG_COUNT`), which keeps a repository's
//   hooks and monitor from running. An older git takes neither and doesn't say so, so what it can't do is said here.
// - `worktree list -z` is 2.36's. An older one lists by line, where a path with a line break can't be told from two lines.
import { GitCommandError, type GitRun } from './runner';

export const OLDEST_GIT = '2.31';
export class GitTooOldError extends Error {
  constructor(version?: string) {
    super(`this machine’s Git${version === undefined ? '' : ` (${version})`} is too old: ${OLDEST_GIT} or later is needed`);
  }
}

/** Throws for a git before 2.31, asked by a read that would run something of the repository's if its config weren't taken. */
export function oldEnough(run: GitRun): (directory: string) => Promise<void> {
  let asked: Promise<string> | null = null;
  return async (directory) => {
    asked ??= run(directory, ['version']);
    const said = await asked.catch((error: unknown) => ((asked = null), Promise.reject(error as Error)));
    const version = /(\d+)\.(\d+)[.\d]*/.exec(said);
    if (version === null) return; // one that words it otherwise: no old one does
    const [major, minor] = [Number(version[1]), Number(version[2])];
    if (major < 2 || (major === 2 && minor < 31)) throw new GitTooOldError(version[0]);
  };
}

const BY_NUL = ['worktree', 'list', '--porcelain', '-z'];
const BY_LINE = BY_NUL.slice(0, -1);
/** Its entries as Git writes them, each with its lines in their one order: a path with a line break fits no other way than by posing as whole entries. */
const ENTRIES = /^(?:worktree .+\n(?:bare\n|HEAD [0-9a-f]{40,64}\n(?:branch .+|detached)\n)(?:locked(?: .*)?\n)?(?:prunable(?: .*)?\n)?\n)*$/;

/** The list by line as the list by NUL would be; null where a path in it has a line break. */
function byNul(lines: string): string | null {
  return ENTRIES.test(lines) ? lines.replaceAll('\n', '\0') : null;
}

/** `git worktree list --porcelain -z`'s answer, from a git without the `-z` too. */
export async function worktreeListed(run: GitRun, directory: string): Promise<string> {
  try {
    return await run(directory, BY_NUL);
  } catch (error) {
    if (!(error instanceof GitCommandError) || error.exitCode !== 129) throw error; // 129: git doesn't know the option
    const listed = byNul(await run(directory, BY_LINE));
    if (listed === null) throw new Error('this machine’s Git is too old to list a worktree whose path has a line break: 2.36 or later is needed', { cause: error });
    return listed;
  }
}

/** The same for a caller whose `run` answers null for any failure. */
export function worktreesOf(run: (args: string[]) => string | null): string | null {
  const listed = run(BY_NUL);
  if (listed !== null) return listed;
  const lines = run(BY_LINE);
  return lines === null ? null : byNul(lines);
}
export async function worktreesOfAsync(run: (args: string[]) => Promise<string | null>): Promise<string | null> {
  const listed = await run(BY_NUL);
  if (listed !== null) return listed;
  const lines = await run(BY_LINE);
  return lines === null ? null : byNul(lines);
}
