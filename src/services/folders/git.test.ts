// A folder's checkout read and watched as the endpoint asks it (RW9 F4; ./git.ts), over real repositories, the real Git
// service and the real check. A swap runs inside a read, so a replacement meanwhile is made on purpose.
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endableClientRef, type ClientRef } from '@shared/ipc/client';
import { commands, type FolderAsk, type FolderAsker, type FolderGitChanged } from '@shared/ipc/schema/folder';
import type { GitStatus } from '@shared/ipc/schema/git';
import { fakeBus, type FakeBus } from '../../../test/support/fake-bus';
import { runGit } from '../../../test/support/git-fixture';
import { createFilesService, type FilesService } from '../files/service';
import { createIgnoreCheck, type IgnoreCheck } from '../files/ignored';
import { registerGitHandlers } from '../git/register';
import { execGit } from '../git/runner';
import { GitService } from '../git/service';
import { FolderBindings } from './bindings';
import { registerFolderHandlers } from './register';

const ME: FolderAsker = { enrollment: 'word-1', opened: [] };
let home: string;
let site: string;
let bus: FakeBus;
let files: FilesService;
let ignore: IgnoreCheck;
let git: GitService;
let bindings: FolderBindings;
let meanwhile: ((args: string[]) => void) | null; // run before a Git process starts
let logs: string[];

const start = (homes = [home]) => {
  bus = fakeBus();
  ignore = createIgnoreCheck();
  files = createFilesService({ records: () => null, homes: () => homes, ignored: ignore.names });
  git = new GitService({
    env: { PATH: process.env.PATH, HOME: join(home, '.nobody') },
    emit: (change) => void bus.emit('git.changed', change),
    log: (line) => logs.push(line),
    trusted: () => Promise.resolve(false),
    execFile: (file, args, options, callback) => (meanwhile?.(args), execGit(file, args, options, callback)),
  });
  registerGitHandlers(git, bus);
  bindings = new FolderBindings({ machine: 'studio-machine-ref-1', where: { home, platform: process.platform }, homes: () => homes, projects: () => [], own: () => [] });
  registerFolderHandlers({ bus, bindings, files, git });
};
const page = (n = 1) => endableClientRef(`channel:${n}`);
const ask = async (command: FolderAsk, input: unknown, client: ClientRef = page(), by = ME) => {
  const answer = await bus.main('folder.asked', { command, input, by }, client);
  if (!answer.ok) throw new Error(answer.error.message);
  return commands[command].output.parse(answer.value) as unknown as Record<string, unknown>;
};
const open = async (path: string) => ((await ask('folder.open', { path })) as unknown as { binding: string }).binding;
const told = () => bus.emittedOf('folder.git.changed') as FolderGitChanged[];
const watch = async (binding: string, client?: ClientRef) => (await ask('folder.git.watch', { binding }, client)) as unknown as { status: string; id: string; value: GitStatus };
/** Another checkout with the same bytes and history at the path. */
const swap = (path = site) => {
  renameSync(path, `${path}.was`);
  cpSync(`${path}.was`, path, { recursive: true });
};

beforeEach(async () => {
  home = realpathSync.native(mkdtempSync(join(tmpdir(), 'maws-folder-git-')));
  site = join(home, 'site');
  mkdirSync(join(site, 'src'), { recursive: true });
  writeFileSync(join(site, 'a.txt'), 'hello\n');
  writeFileSync(join(site, 'src', 'b.txt'), 'b\n');
  await runGit(site, ['init', '-q', '-b', 'main']);
  await runGit(site, ['add', '.']);
  await runGit(site, ['commit', '-qm', 'one']);
  [meanwhile, logs] = [null, []];
  start();
});
afterEach(async () => {
  git.dispose();
  files.dispose();
  await ignore.dispose();
  await bindings.dispose();
  rmSync(home, { recursive: true, force: true });
});

describe('a checkout read', () => {
  it('answers what the same read of a session’s checkout answers', async () => {
    appendFileSync(join(site, 'a.txt'), 'more\n');
    writeFileSync(join(site, 'new.txt'), 'new\n');
    const binding = await open(site);
    const head = (await runGit(site, ['rev-parse', 'HEAD'])).trim();
    const asked = async (name: FolderAsk, input: Record<string, unknown>) => (await ask(name, { binding, ...input })).value;
    expect(await asked('folder.git.diff', { scope: 'all' })).toEqual(await git.diff({ directory: site, scope: 'all' }));
    expect(await asked('folder.git.diff', { scope: 'untracked', path: 'new.txt' })).toEqual(await git.diff({ directory: site, scope: 'untracked', path: 'new.txt' }));
    expect(await asked('folder.git.changesSince', { against: 'HEAD' })).toEqual(await git.changesSince({ directory: site, against: 'HEAD' }));
    expect(await asked('folder.git.commitDiff', { commit: head })).toEqual(await git.commitDiff({ directory: site, commit: head }));
    expect(await asked('folder.git.branchCommits', { limit: 5 })).toEqual(await git.branchCommits({ directory: site, limit: 5 }));
    // a folder inside it: the whole repository's, named so
    const inside = await open(join(site, 'src'));
    expect((await watch(inside)).value).toMatchObject({ repoRoot: site, files: [{ path: 'a.txt' }, { path: 'new.txt' }] });
  });

  it('reads a linked worktree, a detached head, a merge under way and a repository with no commit', async () => {
    const wt = join(home, 'wt');
    await runGit(site, ['worktree', 'add', '-q', wt, '-b', 'side']);
    writeFileSync(join(wt, 'a.txt'), 'side\n');
    await runGit(wt, ['commit', '-qam', 'side']);
    expect((await watch(await open(wt))).value).toMatchObject({ repoRoot: wt, isWorktree: true, branch: 'side', files: [] });
    writeFileSync(join(site, 'a.txt'), 'main\n');
    await runGit(site, ['commit', '-qam', 'main']);
    await runGit(site, ['merge', 'side']).catch(() => {});
    expect((await watch(await open(site))).value).toMatchObject({ branch: 'main', files: [{ path: 'a.txt', index: 'U', worktree: 'U' }] });
    await runGit(site, ['merge', '--abort']);
    await runGit(site, ['checkout', '-q', '--detach']);
    expect((await watch(await open(site), page(2))).value.branch).toBeNull();
    const fresh = join(home, 'fresh');
    mkdirSync(fresh);
    await runGit(fresh, ['init', '-q', '-b', 'main']);
    const binding = await open(fresh);
    expect((await watch(binding)).value).toMatchObject({ branch: 'main', head: '' });
    expect((await ask('folder.git.branchCommits', { binding, limit: 5 })).value).toMatchObject({ commits: [], base: null });
  });

  it('is refused where the repository’s work tree is another folder that doesn’t lead back to it', async () => {
    const [away, apart] = [join(home, 'away'), join(site, 'apart')];
    mkdirSync(away);
    mkdirSync(apart);
    await runGit(away, ['init', '-q']);
    await runGit(away, ['config', 'core.worktree', apart]); // Git run in `apart` finds the checkout around it
    expect(await ask('folder.git.branchCommits', { binding: await open(away), limit: 5 })).toEqual({ status: 'refused', reason: 'no-repository' });
  });

  it('is refused for a folder in no repository, one that became a repository, and one whose top is a home', async () => {
    const plain = join(home, 'plain');
    mkdirSync(plain);
    const binding = await open(plain);
    expect(await ask('folder.git.diff', { binding, scope: 'all' })).toEqual({ status: 'refused', reason: 'no-repository' });
    await runGit(plain, ['init', '-q']);
    expect(await ask('folder.git.watch', { binding })).toEqual({ status: 'refused', reason: 'repository-new' });
    expect((await ask('folder.list', { binding })).status).toBe('listed');
    await runGit(home, ['init', '-q']);
    expect(await ask('folder.git.watch', { binding: await open(join(home, 'site', 'src')) })).toMatchObject({ status: 'watching' }); // its own top
    mkdirSync(join(home, 'loose'));
    expect(await ask('folder.git.watch', { binding: await open(join(home, 'loose')) })).toEqual({ status: 'refused', reason: 'out-of-reach' });
  });

  it('never answers for another checkout put there before or during it, though its bytes and history are the same', async () => {
    const binding = await open(site);
    meanwhile = (args) => {
      if (!args.includes('diff')) return;
      meanwhile = null;
      swap();
    };
    expect(await ask('folder.git.diff', { binding, scope: 'all' })).toEqual({ status: 'refused', reason: 'replaced' });
    expect(await ask('folder.git.changesSince', { binding, against: 'HEAD' })).toEqual({ status: 'refused', reason: 'replaced' });
    // the folder stays and its repository is made again
    const again = await open(site);
    renameSync(join(site, '.git'), join(site, '.git-was'));
    cpSync(join(site, '.git-was'), join(site, '.git'), { recursive: true });
    expect(await ask('folder.git.branchCommits', { binding: again, limit: 5 })).toEqual({ status: 'refused', reason: 'repository-replaced' });
  });
});

describe('a checkout watched', { timeout: 20_000 }, () => {
  it('tells a commit made in a terminal, to each folder of it once, and names the folder in no log', async () => {
    const [one, two] = [await open(site), await open(join(site, 'src'))];
    const ids = [(await watch(one)).id, (await watch(one)).id, (await watch(two)).id];
    expect(ids[0]).toBe(ids[1]);
    await git.watch(site, 'a session’s'); // beside them, on the same watch
    bus.emitted.splice(0);
    appendFileSync(join(site, 'a.txt'), 'more\n');
    await runGit(site, ['commit', '-qam', 'two']);
    const head = (await runGit(site, ['rev-parse', 'HEAD'])).trim();
    await vi.waitFor(() => expect(told().filter((change) => change.status?.head === head).map((change) => change.id).sort()).toEqual([ids[0], ids[2]].sort()), 10_000);
    expect(logs.join('\n')).not.toContain('site');
  });

  it('ends for a folder whose checkout is replaced, says so, and goes on for a session there', async () => {
    const binding = await open(site);
    const { id } = await watch(binding);
    await git.watch(site, 'a session’s');
    bus.emitted.splice(0);
    swap();
    git.refresh(site); // as the watch does by itself; what is there has the same content, so no status changed
    await vi.waitFor(() => expect(told()).toEqual([{ id, status: null, reason: expect.any(String) }]), 10_000);
    bus.emitted.splice(0);
    appendFileSync(join(site, 'a.txt'), 'more\n');
    git.refresh(site);
    await vi.waitFor(() => expect(bus.emittedOf('git.changed')).not.toEqual([]), 10_000);
    expect(told()).toEqual([]);
  });

  it('is another watch than the folder’s opened again with another repository in it, and each hears of its own', async () => {
    const first = await open(site);
    const { id } = await watch(first, page(1));
    renameSync(join(site, '.git'), join(site, '.git-was'));
    cpSync(join(site, '.git-was'), join(site, '.git'), { recursive: true });
    const second = await open(site);
    bus.emitted.splice(0);
    const now = await watch(second, page(2));
    expect(now.id).not.toBe(id);
    appendFileSync(join(site, 'a.txt'), 'more\n');
    git.refresh(site);
    await vi.waitFor(() => expect(told()).toContainEqual({ id, status: null, reason: expect.any(String) }), 10_000);
    await vi.waitFor(() => expect(told()).toContainEqual({ id: now.id, status: expect.objectContaining({ dirty: true }), reason: expect.any(String) }), 10_000);
    expect(told().filter((change) => change.id === id && change.status !== null)).toEqual([]);
  });

  it('refused to a second window tells the first, whose watch it was too', async () => {
    const app = page();
    const binding = await open(site);
    const { id } = await watch(binding, app);
    bus.emitted.splice(0);
    swap();
    expect(await watch(binding, app)).toEqual({ status: 'refused', reason: 'replaced' });
    await vi.waitFor(() => expect(told()).toEqual([{ id, status: null, reason: expect.any(String) }]), 5_000);
    expect(logs.at(-1)).toBe('[git] released a folder');
  });

  it('answers with what a session’s watch there was told while its own first status was read', async () => {
    const binding = await open(site);
    await git.watch(site, 'a session’s');
    const first = git.watch.bind(git);
    const later = { head: 'later', checkedAt: '2999-01-01T00:00:00.000Z' };
    vi.spyOn(git, 'watch').mockImplementation(async (...args) => {
      const status = await first(...args);
      bus.emit('git.changed', { repoRoot: site, status: { ...status, ...later }, reason: 'head' });
      return status;
    });
    expect((await watch(binding)).value).toMatchObject(later);
  });

  it('is held as often as it was asked for, by each client for itself', async () => {
    const binding = await open(site);
    const [a, b] = [page(1), page(2)];
    const { id } = await watch(binding, a);
    await watch(binding, a);
    await watch(binding, b);
    const edited = async () => {
      bus.emitted.splice(0);
      appendFileSync(join(site, 'a.txt'), 'x\n');
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return told().length > 0;
    };
    await ask('folder.git.unwatch', { binding }, a);
    b.end();
    expect(await edited()).toBe(true);
    expect(told()[0]!.id).toBe(id);
    await ask('folder.git.unwatch', { binding }, a);
    await ask('folder.git.unwatch', { binding }, a);
    expect(await edited()).toBe(false);
    expect(logs.at(-1)).toBe('[git] released a folder');
  });

  it('holds nothing for a client that ended while its watch was made', async () => {
    const client = page();
    const binding = await open(site);
    meanwhile = (args) => {
      if (!args.includes('status')) return;
      meanwhile = null;
      client.end();
    };
    await watch(binding, client);
    expect(logs.filter((line) => line.includes('watching')).length).toBe(logs.filter((line) => line.includes('released')).length);
  });
});

it('a listing marks what Git ignores there, trusted or not', async () => {
  writeFileSync(join(site, '.gitignore'), 'dist\n');
  mkdirSync(join(site, 'dist'));
  const listed = (await ask('folder.list', { binding: await open(site) })) as unknown as { entries: { name: string; ignored?: true }[] };
  expect(listed.entries.filter((entry) => entry.ignored).map((entry) => entry.name)).toEqual(['dist']);
  expect(listed).not.toHaveProperty('ignoredUnknown');
});

it('a listing says nothing of what another repository put there ignores, and is still the folder’s', async () => {
  const binding = await open(site);
  writeFileSync(join(site, '.gitignore'), 'a.txt\n');
  renameSync(join(site, '.git'), join(site, '.git-was'));
  await runGit(site, ['init', '-q']);
  const listed = (await ask('folder.list', { binding })) as unknown as { status: string; entries: { name: string; ignored?: true }[]; ignoredUnknown?: true };
  expect(listed).toMatchObject({ status: 'listed', ignoredUnknown: true });
  expect(listed.entries.map((entry) => entry.name)).toContain('a.txt');
  expect(listed.entries.filter((entry) => entry.ignored)).toEqual([]);
});
