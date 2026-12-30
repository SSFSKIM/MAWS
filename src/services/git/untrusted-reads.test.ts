// RW9 F4: what a repository names isn't run by a read in a folder nobody has trusted, and a trusted folder's reads are
// the ones they always were. Real repositories, whose filters and submodule leave a mark when they run.
import { existsSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitFixture, runGit } from '../../../test/support/git-fixture';
import { trustedBy } from '../machine/trusted';
import { execGit, type ExecFileFn } from './runner';
import { GitService } from './service';

let repo: GitFixture;
let sub: GitFixture;
let mark: string;
let services: GitService[];
let ran: { args: string[]; env: NodeJS.ProcessEnv }[];
const spy: ExecFileFn = (file, args, options, callback) => {
  ran.push({ args: args.slice(2), env: options.env });
  return execGit(file, args, options, callback);
};
const service = (trusted?: (directory: string) => Promise<boolean>) => {
  const git = new GitService({ env: repo.serviceEnv(), execFile: spy, trusted });
  services.push(git);
  return git;
};
const marked = (word: string) => `sh -c 'printf ${word} >> "${mark}"; cat'`;
/** Every read the window makes of the checkout, each file's cached time stale, so Git has to compare contents. */
async function readAll(git: GitService) {
  await repo.setMtime('a.txt', 1_600_000_000);
  const status = await git.status(repo.root);
  return {
    files: status.files,
    worktree: await git.diff({ directory: repo.root, scope: 'worktree' }),
    all: await git.diff({ directory: repo.root, scope: 'all' }),
    staged: await git.diff({ directory: repo.root, scope: 'staged' }),
    untracked: await git.diff({ directory: repo.root, scope: 'untracked', path: 'new.txt' }),
    since: await git.changesSince({ directory: repo.root, against: 'HEAD' }),
  };
}

beforeEach(async () => {
  [repo, sub] = [await GitFixture.create(), await GitFixture.create()];
  mark = join(repo.home, 'ran');
  [services, ran] = [[], []];
  await repo.write('.gitattributes', '*.txt filter=x=y\n');
  await repo.write('a.txt', 'one\n');
  await repo.git('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', sub.root, 'sub');
  await repo.git('add', '.');
  await repo.git('commit', '-qm', 'two');
});
afterEach(() => {
  for (const git of services) git.dispose();
  repo.dispose();
  sub.dispose();
});

describe('in a folder nobody has trusted', () => {
  const no = () => Promise.resolve(false);

  it.each([['clean'], ['process']])('runs no %s filter of the repository’s, whatever its name, and still reads the change', async (kind) => {
    await repo.git('config', `filter.x=y.${kind}`, marked('filter'));
    await repo.git('config', 'filter.x=y.required', 'true');
    await repo.write('new.txt', 'new\n');
    await repo.write('a.txt', 'two\n'); // the same size, so only its content tells
    const read = await readAll(service(no));
    expect(existsSync(mark)).toBe(false);
    expect(read.files.map((file) => file.path)).toEqual(['a.txt', 'new.txt']);
    expect(read.worktree.patch).toContain('+two');
    expect(read.untracked.patch).toContain('+new');
    // and the same reads without the guard run it: the case is a real one
    await readAll(service()).catch(() => {});
    expect(existsSync(mark)).toBe(true);
  });

  it('runs none a file the config includes names', async () => {
    await writeFileSync(join(repo.home, 'more'), `[filter "x=y"]\n\tclean = "sh -c 'printf ran >> ${mark}; cat'"\n`);
    await repo.git('config', 'include.path', join(repo.home, 'more'));
    await repo.write('new.txt', 'new\n');
    await readAll(service(no));
    expect(existsSync(mark)).toBe(false);
  });

  it('starts nothing in a submodule, and tells another commit there', async () => {
    const inside = join(repo.root, 'sub');
    await runGit(inside, ['config', 'filter.s.clean', marked('sub')]);
    await runGit(inside, ['config', 'diff.s.command', marked('sub')]);
    await runGit(inside, ['config', 'core.fsmonitor', marked('sub')]);
    writeFileSync(join(inside, '.gitattributes'), '* filter=s diff=s\n');
    writeFileSync(join(inside, 'README.md'), 'HELLO\n');
    await repo.git('config', 'diff.submodule', 'diff');
    await repo.write('new.txt', 'new\n');
    expect((await readAll(service(no))).files.map((file) => file.path)).toEqual(['new.txt']);
    expect(existsSync(mark)).toBe(false);
    await readAll(service()).catch(() => {});
    expect(existsSync(mark)).toBe(true);
    await runGit(inside, ['-c', 'filter.s.clean=', '-c', 'core.fsmonitor=false', 'commit', '-qam', 'more']);
    rmSync(mark, { force: true });
    const read = await readAll(service(no));
    expect(read.files.map((file) => file.path)).toEqual(['sub', 'new.txt']);
    expect(read.worktree.patch).toMatch(/\+Subproject commit [0-9a-f]{40}\n/);
    expect(existsSync(mark)).toBe(false);
  });

  it('still runs the person’s own', async () => {
    writeFileSync(join(repo.home, '.gitconfig'), `[filter "x=y"]\n\tclean = "tr a-z A-Z"\n`);
    await repo.write('a.txt', 'ONE\n');
    await repo.git('add', 'a.txt');
    await repo.git('commit', '-qm', 'normal');
    await repo.write('a.txt', 'one\n');
    await repo.write('new.txt', 'new\n');
    expect((await readAll(service(no))).files.map((file) => file.path)).toEqual(['new.txt']);
  });
});

it('where the folder is trusted, runs what it always ran', async () => {
  await repo.git('config', 'filter.x=y.clean', 'tr a-z A-Z');
  await repo.write('a.txt', 'two\n');
  await repo.write('new.txt', 'new\n');
  writeFileSync(join(repo.root, 'sub', 'README.md'), 'HELLO\n');
  const before = await readAll(service());
  const plain = ran.splice(0);
  expect(await readAll(service(() => Promise.resolve(true)))).toEqual(before);
  expect(ran.map((one) => one.args.join(' ')).sort()).toEqual(plain.map((one) => one.args.join(' ')).sort());
  expect(ran[0]!.env).toEqual(plain[0]!.env);
  expect(before.files.map((file) => file.path)).toEqual(['a.txt', 'sub', 'new.txt']);
  expect(before.worktree.patch).toContain('+TWO');
});

describe('trust', { timeout: 20_000 }, () => {
  const store = (projects: Record<string, unknown>) => writeFileSync(join(repo.home, '.claude.json'), JSON.stringify({ projects }));
  const TRUSTED = { hasTrustDialogAccepted: true };

  it('is the engine’s, by the main worktree’s root, for a folder in it and a linked worktree', async () => {
    const wt = realpathSync(await repo.addWorktree());
    const inside = join(repo.root, 'deep');
    await mkdir(inside);
    let now = 0;
    const trusted = trustedBy({ env: () => ({ HOME: repo.home }), where: { home: repo.home, platform: process.platform }, now: () => now });
    for (const at of [repo.root, inside, wt]) expect(await trusted(at)).toBe(false);
    store({ [repo.root]: TRUSTED, [repo.home]: TRUSTED });
    for (const at of [repo.root, inside, wt]) expect(await trusted(at)).toBe(true);
    expect(await trusted(sub.root)).toBe(false);
    // a worktree of another repository at the path of one of this: the kept yes was this repository's
    renameSync(wt, `${wt}-was`);
    await runGit(sub.root, ['worktree', 'add', '-q', '--detach', wt]);
    expect(await trusted(wt)).toBe(false);
    expect(await trusted(repo.root)).toBe(true);
    store({});
    now = 60_001;
    expect(await trusted(repo.root)).toBe(false);
  });

  it('is no where the store or the repository can’t be read', async () => {
    writeFileSync(join(repo.home, '.claude.json'), 'not json');
    const where = { home: repo.home, platform: process.platform };
    expect(await trustedBy({ env: () => ({ HOME: repo.home }), where })(repo.root)).toBe(false);
    expect(await trustedBy({ env: () => ({ HOME: repo.home }), where })('/nowhere/at/all')).toBe(false);
  });
});
