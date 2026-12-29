// A process started in a checked folder runs there or not at all (RW9 F1; ./enter.ts): Git, a terminal and a plain
// program, with the folder swapped between the check and the start.
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn as spawnTerminal } from 'node-pty';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FolderBindings, type CheckedFolder } from './bindings';
import { enter, ENTER_MOVED, type Entered } from './enter';

const ME = { enrollment: 'word', opened: [] };
let home: string;
let bindings: FolderBindings;

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
const repo = (name: string) => {
  const path = join(home, name);
  mkdirSync(path);
  git(path, 'init', '-q', '-b', 'main');
  writeFileSync(join(path, 'a.txt'), 'a\n');
  git(path, 'add', '.');
  git(path, 'commit', '-qm', 'one');
  return path;
};
const checked = async (path: string, options = {}): Promise<CheckedFolder> => {
  const opened = await bindings.open(path, ME);
  if ('refused' in opened) throw new Error(opened.refused);
  const answer = await bindings.check(opened.binding, ME, options);
  if ('refused' in answer) throw new Error(answer.refused);
  return answer.folder;
};
const swap = (path: string) => {
  renameSync(path, `${path}.was`);
  cpSync(`${path}.was`, path, { recursive: true });
};
const run = ({ file, args, cwd, env }: Entered) =>
  new Promise<{ code: number | null; out: string }>((resolve, reject) => {
    const child = spawn(file, args, { cwd, env: { ...process.env, ...env } });
    let out = '';
    child.stdout.on('data', (chunk) => (out += String(chunk)));
    child.stderr.on('data', (chunk) => (out += String(chunk)));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out: out.trim() }));
  });

beforeEach(() => {
  home = realpathSync.native(mkdtempSync(join(tmpdir(), 'maws-enter-')));
  bindings = new FolderBindings({ machine: 'studio-machine-ref-1', where: { home, platform: process.platform }, homes: () => [home], projects: () => [], own: () => [] });
});
afterEach(async () => {
  await bindings.dispose();
  rmSync(home, { recursive: true, force: true });
});

describe('a process', () => {
  it('starts in the folder, its arguments and its exit its own', async () => {
    const path = join(home, 'a "$HOME" folder');
    mkdirSync(path);
    const entered = await enter(await checked(path), process.execPath, ['-e', 'console.log(process.cwd(), process.argv[1], process.ppid === Number(process.argv[2])); process.exit(7)', '$(touch x) "', String(process.pid)]);
    expect(await run(entered)).toEqual({ code: 7, out: `${path} $(touch x) " true` });
  });

  it('starts nothing in another folder with the same bytes at that path', async () => {
    const path = join(home, 'site');
    mkdirSync(path);
    const entered = await enter(await checked(path), '/bin/sh', ['-c', 'touch ran']);
    swap(path);
    expect(await run(entered)).toEqual({ code: ENTER_MOVED, out: '' });
    expect(() => readFileSync(join(path, 'ran'))).toThrow();
  });

  it('stays in the folder it entered when the path becomes another', async () => {
    const path = join(home, 'site');
    mkdirSync(path);
    const entered = await enter(await checked(path), '/bin/sh', ['-c', 'mv ../site ../site.was; mkdir ../site; echo here > wrote']);
    expect((await run(entered)).code).toBe(0);
    expect(readFileSync(join(home, 'site.was', 'wrote'), 'utf8')).toBe('here\n');
  });
});

describe('a terminal', () => {
  const inTerminal = ({ file, args, cwd, env }: Entered) =>
    new Promise<{ exitCode: number; out: string }>((resolve) => {
      const terminal = spawnTerminal(file, args, { cwd, env: { ...process.env, ...env }, cols: 80, rows: 24 });
      let out = '';
      terminal.onData((data) => (out += data));
      terminal.onExit(({ exitCode }) => resolve({ exitCode, out }));
    });

  it('is the shell’s own, in the folder, or none', async () => {
    const path = join(home, 'site');
    mkdirSync(path);
    const entered = await enter(await checked(path), '/bin/sh', ['-c', 'test -t 0 && test -t 1 && pwd && stty size']);
    const { exitCode, out } = await inTerminal(entered);
    expect(exitCode).toBe(0);
    expect(out.trim().split(/\s+/)).toEqual([path, '24', '80']);
    swap(path);
    expect(await inTerminal(entered)).toEqual({ exitCode: ENTER_MOVED, out: '' });
  });
});

describe('Git', () => {
  const commit = ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'two'];

  it('acts on the checkout from its top, wherever in it the folder is', async () => {
    const path = repo('site');
    mkdirSync(join(path, 'src'));
    const entered = await enter(await checked(join(path, 'src'), { repository: true }), 'git', commit);
    expect(await run(entered)).toEqual({ code: 0, out: '' });
    expect(git(path, 'log', '--format=%s')).toBe('two\none');
    writeFileSync(join(path, 'b.txt'), 'b');
    expect(await run(await enter(await checked(join(path, 'src'), { repository: true }), 'git', ['status', '--porcelain']))).toEqual({ code: 0, out: '?? b.txt' });
  });

  it('does nothing in a clone put at the checkout’s path', async () => {
    const path = repo('site');
    const entered = await enter(await checked(path, { repository: true }), 'git', commit);
    swap(path);
    expect((await run(entered)).code).toBe(ENTER_MOVED);
    expect(git(path, 'log', '--format=%s')).toBe('one');
  });

  it('does nothing where the Git directory alone was replaced, and never searches upwards', async () => {
    repo('outer');
    git(home, 'init', '-q');
    const path = repo('site');
    const entered = await enter(await checked(path, { repository: true }), 'git', commit);
    swap(join(path, '.git'));
    expect((await run(entered)).code).toBe(ENTER_MOVED);
    rmSync(join(path, '.git'), { recursive: true });
    expect((await run(entered)).code).toBe(ENTER_MOVED);
  });

  it('does nothing where the chosen folder inside the checkout alone was replaced', async () => {
    const path = repo('site');
    mkdirSync(join(path, 'src'));
    writeFileSync(join(path, 'src', 'a.txt'), 'a');
    const entered = await enter(await checked(join(path, 'src'), { repository: true }), 'git', ['add', 'src']);
    swap(join(path, 'src'));
    expect((await run(entered)).code).toBe(ENTER_MOVED);
    expect(git(path, 'diff', '--cached', '--name-only')).toBe('');
  });

  it('a linked worktree’s act goes to its own branch, and nowhere once its repository was replaced', async () => {
    const main = repo('main');
    const linked = join(home, 'linked');
    git(main, 'worktree', 'add', '-q', '-b', 'other', linked);
    const entered = await enter(await checked(linked, { repository: true }), 'git', commit);
    expect((await run(entered)).code).toBe(0);
    expect(git(main, 'log', '--format=%s', 'other')).toBe('two\none');
    expect(git(main, 'log', '--format=%s', 'main')).toBe('one');
    swap(main);
    expect((await run(entered)).code).toBe(ENTER_MOVED);
    expect(git(main, 'log', '--format=%s', 'other')).toBe('two\none');
  });
});
