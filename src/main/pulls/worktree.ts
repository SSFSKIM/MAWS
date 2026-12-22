// "Open in a new worktree" (docs/doperpowers/specs/2026-12-22-pull-requests-design.md): the shown commit checked out
// beside the repository this Mac already has, for a new session there. A worktree carries its repository's trust, so a
// contributor's hooks and settings would run as the owner's own do: for work from a fork nothing is fetched or created
// before the person has said, for this work, that they trust it.
import type { PullRef } from '@shared/graph/pull-request';
import type { ProjectId } from '@shared/graph/ids';
import type { CommandOutput } from '@shared/ipc/schema';
import type { WorktreeInfo } from '@shared/sessions/worktree';
import type { GitRun } from '../../services/git/runner';
import { githubRepositoryOf } from './repositories';
import type { PullReads } from './service';

export const FETCH_TIMEOUT_MS = 120_000;
const NAMES = 9; // `pr-7`, `pr-7-2`, …: one is made each time, never one that stands taken over

export type WorktreeEnd = CommandOutput<'pulls.worktree'>;
export interface PullWorktreesDeps {
  reads: Pick<PullReads, 'view'>;
  folders(): Promise<readonly { projectId: ProjectId; directory: string; repositories: readonly string[] }[]>;
  git: GitRun; // local reads
  fetch(directory: string, remote: string, ref: string): Promise<string | null>; // over the network, with the owner's git; why it failed
  add(input: { repoRoot: string; name: string; base: string }): Promise<{ ok: true; made: WorktreeInfo } | { ok: false; taken: boolean; detail: string }>;
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const refused = (reason: 'no_folder' | 'head_moved' | 'trouble', detail: string | null = null): WorktreeEnd => ({ status: 'refused', reason, detail });

export async function openWorktree(deps: PullWorktreesDeps, { repository, number, head, trusted }: PullRef & { head: string; trusted: boolean }): Promise<WorktreeEnd> {
  const read = await deps.reads.view({ repository, number }, true);
  if (read.trouble !== null || read.value === null) return refused('trouble', read.trouble?.detail ?? null);
  const { head: now, author } = read.value;
  if (now.oid !== head) return refused('head_moved');
  const folder = (await deps.folders()).find(({ repositories }) => repositories.some((name) => same(name, repository)));
  if (folder === undefined) return refused('no_folder');
  // a head whose repository is gone is somebody's too
  if ((now.fork || now.repository === null) && !trusted) return { status: 'ask', from: now.repository ?? author ?? repository };

  const { directory, projectId } = folder;
  const has = () => deps.git(directory, ['rev-parse', '--verify', '--quiet', `${head}^{commit}`], { acceptExitCodes: [1] }).then((out) => out.trim() === head, () => false);
  if (!(await has())) {
    const remote = await remoteOf(deps.git, directory, repository);
    if (remote === null) return refused('no_folder');
    const failed = await deps.fetch(directory, remote, `refs/pull/${number}/head`);
    if (failed !== null) return refused('trouble', failed);
    if (!(await has())) return refused('head_moved');
  }
  for (let n = 1; n <= NAMES; n += 1) {
    const end = await deps.add({ repoRoot: directory, name: n === 1 ? `pr-${number}` : `pr-${number}-${n}`, base: head });
    if (end.ok) return { status: 'opened', projectId, repoRoot: end.made.repoRoot, path: end.made.path };
    if (!end.taken) return refused('trouble', end.detail);
  }
  return refused('trouble', `${NAMES} worktrees of it are here already`);
}

async function remoteOf(git: GitRun, directory: string, repository: string): Promise<string | null> {
  const config = await git(directory, ['config', '--get-regexp', '^remote\\..*\\.url$'], { acceptExitCodes: [1] }).catch(() => '');
  for (const line of config.split('\n')) {
    const [, name, url] = /^remote\.(.+)\.url (.*)$/.exec(line) ?? [];
    const names = url === undefined ? null : githubRepositoryOf(url);
    if (name !== undefined && !name.startsWith('-') && names !== null && same(names, repository)) return name;
  }
  return null;
}
