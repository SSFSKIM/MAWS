// The little git the pull requests need on this Mac: which repositories a folder's remotes are, whether a commit is here,
// and one fetch. The reads run no hook and no monitor; the fetch goes with the owner's own git and credentials
// (src/shared/host/remote-env.ts), as Source control's do.
import type { ChildProcess } from 'node:child_process';
import { childEnvironment } from '@shared/host/remote-env';
import { gitProgram } from '@shared/host/which';
import { runProgram, killGroup } from './run';

const READ_TIMEOUT_MS = 10_000;
const FETCH_TIMEOUT_MS = 120_000;
const BYTES = 1024 * 1024;

/** A read that did not end in time: it says nothing of the repository. */
export class GitLate extends Error {}

/** A local read's output; '' where git says there is nothing (its exit 1). */
export type GitRead = (directory: string, args: readonly string[]) => Promise<string>;

export class LocalGit {
  private readonly children = new Set<ChildProcess>();

  constructor(private readonly deps: { captured(): Promise<Record<string, string>>; env: NodeJS.ProcessEnv }) {}

  readonly read: GitRead = async (directory, args) => {
    const run = await this.run(directory, args, READ_TIMEOUT_MS);
    if (run.exitCode === 0 || run.exitCode === 1) return run.stdout.toString('utf8');
    throw new (run.failure === 'timeout' ? GitLate : Error)(why(run, `git ${args[0]!} failed`));
  };

  /** Why it brought nothing, or null once it did. */
  async fetch(directory: string, remote: string, ref: string): Promise<string | null> {
    const run = await this.run(directory, ['fetch', '--no-tags', '--no-write-fetch-head', '--no-auto-maintenance', '--no-recurse-submodules', remote, ref], FETCH_TIMEOUT_MS);
    return run.exitCode === 0 ? null : why(run, 'git fetched nothing');
  }

  close(): void {
    for (const { pid } of this.children) if (pid !== undefined) killGroup(pid, 'SIGTERM');
  }

  private async run(cwd: string, argv: readonly string[], timeoutMs: number) {
    const env = { ...childEnvironment(await this.deps.captured(), 'remote'), GIT_OPTIONAL_LOCKS: '0' };
    return runProgram({ program: await gitProgram(env, this.deps.env), argv, cwd, env, input: null, timeoutMs, bytes: BYTES, keep: 'end', children: this.children });
  }
}

const why = ({ failure, stderr }: { failure: string | null; stderr: string }, otherwise: string): string =>
  failure === 'timeout' ? 'git did not end in time' : (failure ?? stderr.split('\n').find((line) => line.trim() !== '')?.replace(/^(?:fatal|error): /, '') ?? otherwise);
