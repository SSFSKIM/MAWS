// A pull request's commit in a worktree: which folder, what is asked first, and what is made.
import { describe, expect, it, vi } from 'vitest';
import type { ProjectId } from '@shared/graph/ids';
import type { PullView } from '@shared/ipc/schema/pulls';
import { githubRepositoryOf, repositoriesOfConfig } from './repositories';
import { openWorktree, type PullWorktreesDeps } from './worktree';

const HEAD = 'c'.repeat(40);
const REF = { repository: 'harbor/atlas', number: 7, head: HEAD };
const PROJECT = 'p1' as ProjectId;

function deps(over: { head?: Partial<PullView['head']>; have?: boolean; taken?: string[]; folders?: Awaited<ReturnType<PullWorktreesDeps['folders']>> } = {}) {
  let have = over.have ?? false;
  const fetch = vi.fn<PullWorktreesDeps['fetch']>(async () => { have = true; return null; });
  const add = vi.fn<PullWorktreesDeps['add']>(async ({ repoRoot, name }) =>
    over.taken?.includes(name) ? { ok: false, taken: true, detail: 'branch exists' } : { ok: true, made: { repoRoot, path: `${repoRoot}/.claude/worktrees/${name}`, branch: name, head: HEAD, isMain: false, locked: false, prunable: false, managed: true } });
  const value = { head: { oid: HEAD, ref: 'work', repository: 'harbor/atlas', fork: false, ...over.head }, author: 'ren' } as PullView;
  const all: PullWorktreesDeps = {
    reads: { view: async () => ({ value, readAt: null, trouble: null }) },
    folders: async () => over.folders ?? [{ projectId: PROJECT, directory: '/work/atlas', repositories: ['Harbor/Atlas'] }],
    git: async (_directory, args) => (args[0] === 'config' ? 'remote.mirror.url git@example.com:harbor/atlas.git\nremote.origin.url git@github.com:harbor/atlas.git\n' : have ? `${HEAD}\n` : ''),
    fetch, add,
  };
  return { ...all, fetch, add };
}

describe('opening a pull request in a worktree', () => {
  it('fetches its head from the remote that is its repository and makes the worktree at the shown commit', async () => {
    const run = deps();
    expect(await openWorktree(run, { ...REF, trusted: false })).toEqual({ status: 'opened', projectId: PROJECT, repoRoot: '/work/atlas', path: '/work/atlas/.claude/worktrees/pr-7' });
    expect(run.fetch).toHaveBeenCalledExactlyOnceWith('/work/atlas', 'origin', 'refs/pull/7/head');
    expect(run.add).toHaveBeenCalledExactlyOnceWith({ repoRoot: '/work/atlas', name: 'pr-7', base: HEAD });
  });

  it('asks before it fetches or makes anything of a fork’s, and goes on once answered', async () => {
    for (const head of [{ fork: true, repository: 'ren/atlas' }, { fork: true, repository: null }]) {
      const run = deps({ head });
      expect(await openWorktree(run, { ...REF, trusted: false })).toEqual({ status: 'ask', from: head.repository ?? 'ren' });
      expect([run.fetch.mock.calls, run.add.mock.calls]).toEqual([[], []]);
      expect((await openWorktree(run, { ...REF, trusted: true })).status).toBe('opened');
    }
  });

  it('makes nothing when the head has moved or no folder here is of that repository', async () => {
    const moved = deps({ head: { oid: 'd'.repeat(40) } });
    expect(await openWorktree(moved, { ...REF, trusted: true })).toMatchObject({ status: 'refused', reason: 'head_moved' });
    const elsewhere = deps({ folders: [] });
    expect(await openWorktree(elsewhere, { ...REF, trusted: true })).toMatchObject({ status: 'refused', reason: 'no_folder' });
    expect([moved.add.mock.calls, elsewhere.add.mock.calls]).toEqual([[], []]);
  });

  it('takes the next name where one stands, and fetches nothing it has', async () => {
    const run = deps({ have: true, taken: ['pr-7', 'pr-7-2'] });
    expect(await openWorktree(run, { ...REF, trusted: false })).toMatchObject({ path: '/work/atlas/.claude/worktrees/pr-7-3' });
    expect(run.fetch).not.toHaveBeenCalled();
  });
});

describe('a project’s repositories on GitHub', () => {
  it('reads a remote in any form git takes, and no other host', () => {
    for (const url of ['git@github.com:harbor/atlas.git', 'https://github.com/harbor/atlas', 'https://token@github.com/harbor/atlas.git/', 'ssh://git@github.com/harbor/atlas.git', 'ssh://git@ssh.github.com:443/harbor/atlas.git', 'github.com:harbor/atlas'])
      expect(githubRepositoryOf(url), url).toBe('harbor/atlas');
    for (const url of ['git@example.com:harbor/atlas.git', 'https://github.com.example.com/harbor/atlas', '/srv/harbor/atlas', 'https://github.com/harbor', 'https://example.com/github.com/harbor/atlas'])
      expect(githubRepositoryOf(url), url).toBeNull();
  });

  it('puts first the one its pull requests are opened on', () => {
    expect(repositoriesOfConfig('remote.origin.url git@github.com:mika/atlas.git\nremote.upstream.url git@github.com:harbor/atlas.git\n')).toEqual(['harbor/atlas', 'mika/atlas']);
    expect(repositoriesOfConfig('remote.origin.url git@github.com:mika/atlas.git\nremote.origin.gh-resolved base\nremote.upstream.url git@github.com:harbor/atlas.git\n')).toEqual(['mika/atlas', 'harbor/atlas']);
    expect(repositoriesOfConfig('')).toEqual([]);
  });
});
