// Git's metadata read directly, before trust (P5 O7 M9, round 2): each answer is held against git's own over real
// repositories in a fake macOS home under a temp directory, and nothing a config names is followed. No test reads a
// real protected folder.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isolatedGitEnv } from '../../../test/support/git-env';
import { missingCapability } from '../../../test/support/missing-capability';
import { discoverRepo, GitLayoutError, guardedFiles, parseConfig, SetupReadRefused, worktreeList, type GitFiles } from './git-reads';
import type { Home } from './home-folders';

let home: string;
let mac: Home;
let files: GitFiles;

const git = (cwd: string, ...args: string[]) => execFileSync('/usr/bin/git', ['-C', cwd, ...args], { env: isolatedGitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const repo = (path: string) => {
  mkdirSync(path, { recursive: true });
  git(path, 'init', '-q', '-b', 'main');
  writeFileSync(join(path, 'README.md'), 'hello\n');
  git(path, 'add', '.');
  git(path, 'commit', '-q', '-m', 'one');
  return path;
};
const read = async (directory: string) => {
  const found = await discoverRepo(directory, files);
  return found === null ? null : { workTree: found.workTree, commonDir: found.commonDir, gitDir: found.gitDir };
};

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'git-reads-')));
  mac = { home, platform: 'darwin' };
  files = guardedFiles(mac, () => false);
  for (const dir of ['Documents', 'Developer']) mkdirSync(join(home, dir));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('a git config read as git reads it', () => {
  it('names and values each as `git config --list --no-includes` has them', () => {
    const text = [
      '﻿# a comment',
      '[core]',
      '\tbare = false ; trailing',
      '\tworktree',
      '\tName = "a ; b"   # comment',
      '[remote "Origin"]',
      '\turl = git@github.com:a/b.git',
      '\tfetch = +refs/heads/*:refs/remotes/origin/*',
      '[Remote.Legacy]',
      '\tURL = one\\',
      'two',
      '[x "sub \\"q\\" \\\\ s"]',
      '\tk = " sp " mid\\ttab\\"q\\\\  ',
      '\tinner = one\ttwo  three \t',
      '\tcr = one\rtwo',
      '\tquoted = "one\ttwo"',
      '\tother = one\vtwo\fthree',
      '\tempty =',
      '[include]',
      '\tpath = /nowhere',
      '[includeIf "gitdir:/x/"]',
      '\tpath = /there',
      '',
    ].join('\n');
    const file = join(home, 'config');
    writeFileSync(file, text);
    const listed = git(home, 'config', '--file', file, '--no-includes', '--list', '-z').split('\0').filter((entry) => entry !== '');
    const expected = listed.map((entry) => {
      const newline = entry.indexOf('\n');
      return newline === -1 ? { name: entry, value: null } : { name: entry.slice(0, newline), value: entry.slice(newline + 1) };
    });
    // ticket 756: an unquoted TAB or lone CR between words is kept by a newer git and folded to a space by an older one
    // (2.43): those values are marked, and every other is git's own, whichever git is installed
    const varying = ['x.sub "q" \\ s.inner', 'x.sub "q" \\ s.cr'];
    const parsed = parseConfig(text).entries;
    expect(parsed.filter((entry) => entry.variesByGit === true).map((entry) => entry.name)).toEqual(varying);
    expect(parsed.filter((entry) => !varying.includes(entry.name))).toEqual(expected.filter((entry) => !varying.includes(entry.name)));
    expect(parsed.map((entry) => entry.name)).toEqual(expected.map((entry) => entry.name));
    const config = parseConfig(text);
    expect(config.get('remote.Origin.url')).toBe('git@github.com:a/b.git');
    expect(config.bool('core.worktree')).toBe(true); // a key with no value
    expect(config.bool('core.bare')).toBe(false);
    expect(config.get('include.path')).toBe('/nowhere'); // an entry like any other: nothing follows it
  });

  it('refuses a line git refuses', () => {
    expect(() => parseConfig('[core\n')).toThrow(GitLayoutError);
    expect(() => parseConfig('[core]\n\t=value\n')).toThrow(GitLayoutError);
    expect(() => parseConfig('[core]\n\tkey = "open\n')).toThrow(GitLayoutError);
  });
});

describe('a repository found from a folder as git finds it', () => {
  it('answers no repository for a folder in none, no work tree for a bare repository or a folder inside a git dir', async () => {
    mkdirSync(join(home, 'Developer/plain'));
    expect(await read(join(home, 'Developer/plain'))).toBeNull();
    git(home, 'init', '-q', '--bare', join(home, 'Developer/bare.git'));
    expect(await read(join(home, 'Developer/bare.git'))).toMatchObject({ workTree: null, gitDir: join(home, 'Developer/bare.git') });
    const main = repo(join(home, 'Developer/main'));
    expect(await read(join(main, '.git/refs'))).toMatchObject({ workTree: null, gitDir: join(main, '.git') });
  });

  it('stops at a mount boundary, as git does unless GIT_DISCOVERY_ACROSS_FILESYSTEM is set', async () => {
    const main = repo(join(home, 'Developer/main'));
    mkdirSync(join(main, 'mounted/inner'), { recursive: true });
    expect((await read(join(main, 'mounted/inner')))?.workTree).toBe(main);
    const mounted: GitFiles = { ...files, device: async (path) => (path.startsWith(join(main, 'mounted')) ? 2 : 1) }; // `mounted` another volume
    expect(await discoverRepo(join(main, 'mounted/inner'), mounted)).toBeNull();
  });

  it('refuses a `.git` file git refuses', async () => {
    mkdirSync(join(home, 'Developer/odd'));
    writeFileSync(join(home, 'Developer/odd/.git'), 'nonsense\n');
    await expect(discoverRepo(join(home, 'Developer/odd'), files)).rejects.toThrow(GitLayoutError);
    writeFileSync(join(home, 'Developer/odd/.git'), 'gitdir: ../nowhere\n');
    await expect(discoverRepo(join(home, 'Developer/odd'), files)).rejects.toThrow(GitLayoutError);
    const real = repo(join(home, 'Developer/real'));
    writeFileSync(join(home, 'Developer/odd/.git'), `gitdir: ${join(real, '.git')}\n${'#'.repeat(5000)}\n`); // longer than a pointer
    await expect(discoverRepo(join(home, 'Developer/odd'), files)).rejects.toThrow(GitLayoutError);
  });

  it('never follows a config’s include, and refuses a pointer into an unopened protected folder', async () => {
    const main = repo(join(home, 'Developer/main'));
    writeFileSync(join(home, 'Documents/included'), '[core]\n\tbare = true\n');
    git(main, 'config', 'include.path', join(home, 'Documents/included'));
    expect(await read(main)).toEqual({ workTree: main, commonDir: join(main, '.git'), gitDir: join(main, '.git') });
    const real = repo(join(home, 'Documents/real'));
    mkdirSync(join(home, 'Developer/front'));
    symlinkSync(join(real, '.git'), join(home, 'Developer/front/.git'));
    await expect(discoverRepo(join(home, 'Developer/front'), files)).rejects.toEqual(new SetupReadRefused('protected', join(home, 'Developer/front/.git')));
    expect(await discoverRepo(join(home, 'Developer/front'), guardedFiles(mac, (folder) => folder === join(home, 'Documents')))).toMatchObject({ workTree: join(home, 'Developer/front'), gitDir: join(real, '.git') });
  });
});

describe('a repository’s worktrees as `git worktree list` has them', () => {
  it('matches git worktree list -z even with a line break in the bare repository’s name', async (ctx) => {
    const path = join(home, 'Developer/bare\nrepo.git');
    git(home, 'init', '-q', '--bare', path);
    const listed = spawnSync('/usr/bin/git', ['-C', path, 'worktree', 'list', '--porcelain', '-z'], { env: { ...isolatedGitEnv(), LC_ALL: 'C' }, encoding: 'utf8' });
    if (listed.status === 129 && listed.stderr.includes("unknown switch `z'")) missingCapability(ctx, 'git worktree list does not support -z');
    expect(listed.status, listed.stderr).toBe(0);
    const [main] = await worktreeList((await discoverRepo(path, files))!, files);
    expect(listed.stdout.split('\0')).toEqual([`worktree ${main.path}`, 'bare', '', '']);
    expect(main.bare).toBe(true);
  });

  it('a bare common dir’s main worktree is bare; a `worktrees` linked into an unopened protected folder is refused before it is listed', async () => {
    git(home, 'init', '-q', '--bare', join(home, 'Developer/bare.git'));
    const bare = (await discoverRepo(join(home, 'Developer/bare.git'), files))!;
    expect((await worktreeList(bare, files))[0]).toEqual({ path: join(home, 'Developer/bare.git'), bare: true });
    const main = repo(join(home, 'Developer/main'));
    mkdirSync(join(home, 'Documents/worktrees'));
    symlinkSync(join(home, 'Documents/worktrees'), join(main, '.git/worktrees'));
    await expect(worktreeList((await discoverRepo(main, files))!, files)).rejects.toBeInstanceOf(SetupReadRefused);
  });
});
