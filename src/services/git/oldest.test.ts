// What a git older than this Mac's does with the reads (./oldest.ts), by a stand-in that answers as 2.34 and 2.25 do.
import { realpathSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runGit } from '../../../test/support/git-fixture';
import { GitTooOldError, worktreeListed, worktreesOf } from './oldest';
import { parseRevParse } from './porcelain';
import { createGitRunner, GitCommandError, type GitRun } from './runner';
import { runningNothing } from './untrusted-reads';

let home: string;
let root: string;
const real = createGitRunner();
/** Before 2.36: `-z` is an unknown switch of `worktree list`. */
const older: GitRun = (directory, args, options) =>
  args[0] === 'worktree' && args.includes('-z') ? Promise.reject(new GitCommandError('git worktree failed: unknown switch `z\'', '', 129, '')) : real(directory, args, options);

beforeEach(async () => {
  home = realpathSync.native(mkdtempSync(join(tmpdir(), 'maws-oldest-')));
  root = join(home, 'main');
  await runGit(home, ['init', '-q', '-b', 'main', root]);
  await runGit(root, ['commit', '-q', '--allow-empty', '-m', 'one']);
  await runGit(root, ['worktree', 'add', '-q', '--detach', join(home, 'a b')]);
  await runGit(root, ['worktree', 'lock', '--reason', 'kept for\nlater', join(home, 'a b')]);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('the worktrees from a git without `-z`', () => {
  it('are the same ones', async () => {
    const paths = (list: string) => list.split('\0').filter((line) => /^(worktree|HEAD|branch|detached)/.test(line));
    expect(paths(await worktreeListed(older, root))).toEqual(paths(await worktreeListed(real, root)));
    expect(paths(await worktreeListed(real, root))).toContain(`worktree ${join(home, 'a b')}`);
  });

  it('are none where a path would read as two lines, and any other failure is itself', async () => {
    const split = `worktree /r\nHEAD ${'a'.repeat(40)}\nbranch refs/heads/main\n\nworktree /r/x\ny\nHEAD ${'a'.repeat(40)}\ndetached\n\n`;
    await expect(worktreeListed((_d, args) => (args.includes('-z') ? older(root, args) : Promise.resolve(split)), root)).rejects.toThrow('2.36');
    expect(worktreesOf((args) => (args.includes('-z') ? null : split))).toBeNull();
    expect(worktreesOf((args) => (args.includes('-z') ? null : split.replace('\ny\n', '\nlocked\n')))).toBeNull(); // named like a line of Git's
    await expect(worktreeListed(real, home)).rejects.toThrow('not a git repository');
  });
});

it('a git before 2.31 is said to be too old, and reads nothing of a folder nobody trusted', async () => {
  expect(() => parseRevParse('--path-format=absolute\n/r\n.git\n.git\n')).toThrow(GitTooOldError);
  const ran: string[][] = [];
  const answers = (version: string): GitRun => (_directory, args) => (ran.push(args), Promise.resolve(args[0] === 'version' ? version : ''));
  await expect(runningNothing(answers('git version 2.25.1\n'), () => Promise.resolve(false))(root, ['status'])).rejects.toThrow('(2.25.1) is too old: 2.31');
  expect(ran).toEqual([['version']]);
  for (const version of ['git version 2.34.1', 'git version 2.50.1 (Apple Git-155)']) await expect(runningNothing(answers(version), () => Promise.resolve(false))(root, ['status'])).resolves.toBe('');
});
