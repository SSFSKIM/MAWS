// A read of a repository in a folder this machine hasn't been told to trust runs nothing the repository names (RW9 F4).
//
// The runner's read mode already keeps hooks, fsmonitor, external diffs, text conversions, pagers and transport off
// (./runner.ts). Two things are left, both of `status` and `diff`, which compare files of the work tree with the index:
// - a clean filter (`filter.<name>.clean`, `.process`), a command that turns a file into what Git would store. One the
//   repository's own config names is set to nothing for the read. One from the person's own config (Git LFS, as it
//   installs itself) is theirs and runs.
// - a submodule: Git starts a second Git in it to see whether it is dirty, or with `diff.submodule` to diff it, under the
//   submodule's config. It isn't looked into; another commit checked out in it still shows.
// So such a read can say that a filtered file changed when only its time did. Where the folder is trusted the read is the
// one it always was, argument for argument.
import { oldEnough } from './oldest';
import { gitSubcommand, type GitRun } from './runner';

/** Whether the engine has recorded that the person trusts the repository `directory` is in (../machine/trusted.ts). */
export type Trusted = (directory: string) => Promise<boolean>;

const COMPARES_FILES: ReadonlySet<string> = new Set(['status', 'diff']);
/** The scopes of a config the person wrote for themselves; `local`, `worktree` and what they include are the repository's. */
const THEIRS: ReadonlySet<string> = new Set(['system', 'global', 'command']);

export function runningNothing(run: GitRun, trusted: Trusted): GitRun {
  const taken = oldEnough(run); // an older git would run the filters set to nothing here
  return async (directory, args, options) => {
    const subcommand = gitSubcommand(args);
    if (!COMPARES_FILES.has(subcommand) || (await trusted(directory))) return run(directory, args, options);
    await taken(directory);
    const at = args.indexOf(subcommand) + 1;
    const spared = [...args.slice(0, at), '--ignore-submodules=dirty', ...(subcommand === 'diff' ? ['--submodule=short'] : []), ...args.slice(at)];
    const filters = filtersOf(await run(directory, ['config', '--show-scope', '-z', '--get-regexp', '^filter\\.'], { acceptExitCodes: [1] }));
    const config = filters.flatMap((name): [string, string][] => [[`filter.${name}.clean`, ''], [`filter.${name}.process`, ''], [`filter.${name}.required`, 'false']]);
    return run(directory, spared, { ...options, config });
  };
}

/** The filters the repository's config says anything of: `<scope>\0<key>\n<value>\0` an entry, a key with no value without the newline. */
function filtersOf(out: string): string[] {
  const fields = out.split('\0');
  const names = new Set<string>();
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const key = fields[i + 1]!.split('\n', 1)[0]!;
    if (!THEIRS.has(fields[i]!) && key.lastIndexOf('.') > 'filter.'.length) names.add(key.slice('filter.'.length, key.lastIndexOf('.')));
  }
  return [...names];
}
