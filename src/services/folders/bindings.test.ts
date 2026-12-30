// The one check on a folder no session is in (RW9 F1; docs/doperpowers/specs/2026-12-30-rw9-f1-binding-design.md), over
// real folders: a second `FolderBindings` is the machine's services after a restart.
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FolderAsker } from '@shared/ipc/schema/folder';
import type { FolderReason } from '@shared/machine/folder-binding';
import { decodeBinding, encodeBinding } from '@shared/machine/folder-statement';
import { anchorOf } from '../index/anchor';
import { FolderBindings, type FolderBindingsDeps, type Opened } from './bindings';

const MACHINE = 'studio-machine-ref-1';
const ME: FolderAsker = { enrollment: 'word-1', opened: [] };

let base: string;
let home: string;
let made: FolderBindings[];
let projects: string[];
let own: string[];

const dir = (...parts: string[]) => {
  const path = join(home, ...parts);
  mkdirSync(path, { recursive: true });
  return path;
};
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
const repo = (path: string) => {
  git(path, 'init', '-q', '-b', 'main');
  writeFileSync(join(path, 'a.txt'), 'a\n');
  git(path, 'add', '.');
  git(path, 'commit', '-qm', 'one');
  return path;
};

const host = (over: Partial<FolderBindingsDeps> = {}) => {
  const bindings = new FolderBindings({ machine: MACHINE, where: { home, platform: process.platform }, homes: () => [home], projects: () => projects, own: () => own, ...over });
  made.push(bindings);
  return bindings;
};
const opened = async (bindings: FolderBindings, path: string, by = ME, options = {}): Promise<Opened> => {
  const answer = await bindings.open(path, by, options);
  if ('refused' in answer) throw new Error(`refused: ${answer.refused}`);
  return answer;
};
const refusal = async (bindings: FolderBindings, binding: string, by = ME, options = {}): Promise<FolderReason | null> => {
  const answer = await bindings.check(binding, by, options);
  return 'refused' in answer ? answer.refused : null;
};
/** Another folder with the same bytes put at `path`. */
const swap = (path: string) => {
  renameSync(path, `${path}.was`);
  cpSync(`${path}.was`, path, { recursive: true, preserveTimestamps: true });
};

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'maws-folders-')));
  home = join(base, 'home');
  mkdirSync(home);
  [made, projects, own] = [[], [], []];
});
afterEach(async () => {
  await Promise.all(made.map((bindings) => bindings.dispose()));
  rmSync(base, { recursive: true, force: true });
});

describe('which folder it is', () => {
  it('states the same folder the same way each time, and finds it, across a restart', async () => {
    const path = dir('Code', 'site');
    const { binding, id, name, repository, tools } = await opened(host(), '~/Code/site');
    expect({ name, repository, tools }).toEqual({ name: 'site', repository: null, tools: true });
    const after = host();
    expect(await after.check(binding, ME)).toMatchObject({ folder: { id, path } });
    expect(await after.reopen(binding, ME)).toMatchObject({ binding, id, path });
    expect((await opened(after, path)).binding).toBe(binding);
  });

  it('refuses another folder at its path with the same bytes and the same remote, before and after a restart', async () => {
    const path = repo(dir('Code', 'site'));
    git(path, 'remote', 'add', 'origin', 'https://example.com/site.git');
    const before = host();
    const { binding } = await opened(before, path);
    swap(path);
    expect(await refusal(before, binding)).toBe('replaced');
    expect(await refusal(host(), binding)).toBe('replaced');
    expect((await opened(host(), path)).binding).not.toBe(binding);
  });

  it('refuses a link to the very folder, put at its path', async () => {
    const path = dir('Code', 'site');
    const { binding } = await opened(host(), path);
    renameSync(path, join(home, 'Code', 'moved'));
    symlinkSync(join(home, 'Code', 'moved'), path);
    expect(await refusal(host(), binding)).toBe('replaced');
  });

  it('says gone where nothing is there, and unreadable where it can’t be read', async () => {
    const path = dir('Code', 'site');
    const { binding } = await opened(host(), path);
    chmodSync(path, 0o000);
    if (process.getuid?.() !== 0) expect(await refusal(host(), binding)).toBe('unreadable'); // root reads anything
    chmodSync(path, 0o755);
    rmSync(path, { recursive: true });
    expect(await refusal(host(), binding)).toBe('gone');
  });

  it('is one person’s, on one machine, as they were enrolled', async () => {
    const { binding } = await opened(host(), dir('site'));
    expect(await refusal(host(), binding, { ...ME, enrollment: 'word-2' })).toBe('enrollment');
    expect(await refusal(host({ machine: 'another-machine-ref' }), binding)).toBe('enrollment');
    for (const text of ['', 'f1.', 'f1.e30', 'f2.x', `${binding}x`.replace('f1.', 'f1.!')]) expect(await refusal(host(), text)).toBe('enrollment');
  });

  it('an effect’s own question is answered by what stands there then', async () => {
    const path = dir('site');
    const bindings = host();
    const { binding } = await opened(bindings, path);
    const checked = await bindings.check(binding, ME);
    if ('refused' in checked) throw new Error(checked.refused);
    expect(await checked.folder.still()).toBe(true);
    swap(path);
    expect(await checked.folder.still()).toBe(false);
  });
});

describe('without a birth time', () => {
  const birthless: FolderBindingsDeps['anchor'] = (stat) => ({ ...anchorOf(stat), birth: '0' });

  it('is the same folder while this run of the host has it, and unproven after, until opened again once', async () => {
    const path = dir('site');
    const before = host({ anchor: birthless });
    const { binding } = await opened(before, path);
    expect(await refusal(before, binding)).toBeNull();
    const after = host({ anchor: birthless });
    expect(await refusal(after, binding)).toBe('unconfirmed');
    expect(await refusal(after, binding)).toBe('unconfirmed'); // asking proves nothing
    expect((await opened(after, path)).binding).toBe(binding);
    expect(await refusal(after, binding)).toBeNull(); // and not asked again in this run
  });

  it('is unproven where one side has none', async () => {
    const path = dir('site');
    const { binding } = await opened(host(), path);
    expect(await refusal(host({ anchor: birthless }), binding)).toBe('unconfirmed');
  });

  it('an inode is not used again while the folder is held', async () => {
    const path = dir('site');
    const bindings = host({ anchor: birthless });
    const { binding } = await opened(bindings, path);
    rmSync(path, { recursive: true });
    for (let i = 0; i < 50; i += 1) {
      mkdirSync(path);
      expect(await refusal(bindings, binding)).toBe('replaced');
      rmSync(path, { recursive: true });
    }
  });
});

describe('a disk', () => {
  const edited = (binding: string, change: (stated: NonNullable<ReturnType<typeof decodeBinding>>) => void) => {
    const stated = decodeBinding(binding)!;
    change(stated);
    return encodeBinding(stated)!;
  };

  it('with another number is the same one where the home is, and unproven elsewhere', async () => {
    const path = dir('site');
    const { binding } = await opened(host(), path);
    const renumbered = edited(binding, (stated) => void (stated.folder.anchor.dev = '4242'));
    expect(await refusal(host(), renumbered)).toBeNull();
    projects.push(path);
    const elsewhere = host({ where: { home: '/dev', platform: process.platform }, homes: () => ['/dev'] }); // a disk that isn't the folder's
    expect(await refusal(elsewhere, binding)).toBeNull();
    expect(await refusal(elsewhere, renumbered)).toBe('unconfirmed');
  });

  it('that isn’t mounted leaves its folder unreadable and not gone or replaced', async () => {
    const mount = dir('Disk');
    const path = dir('Disk', 'site');
    const { binding } = await opened(host(), path);
    const there = edited(binding, (stated) => {
      stated.mount = mount;
      stated.folder.anchor = { ...stated.folder.anchor, dev: '4242', ino: '7' };
    });
    expect(await refusal(host(), there)).toBe('unreadable'); // something of the disk above is at the path
    rmSync(path, { recursive: true });
    expect(await refusal(host(), there)).toBe('unreadable');
    rmSync(mount, { recursive: true });
    expect(await refusal(host(), there)).toBe('unreadable');
  });
});

describe('where a folder may be', () => {
  it('is under the home, by no link out of it, or a project’s own folder', async () => {
    const outside = join(base, 'outside');
    mkdirSync(join(outside, 'inner'), { recursive: true });
    symlinkSync(outside, join(home, 'out'));
    const bindings = host();
    expect(await bindings.open(outside, ME)).toEqual({ refused: 'outside-home' });
    expect(await bindings.open(join(base, 'no-such'), ME)).toEqual({ refused: 'outside-home' }); // the same, there or not
    expect(await bindings.open('~/out', ME)).toEqual({ refused: 'symlink-escape' });
    expect(await bindings.open('~/no-such', ME)).toEqual({ refused: 'no-folder' });
    expect(await bindings.open('relative', ME)).toEqual({ refused: 'outside-home' });
    projects.push(outside);
    const { binding } = await opened(bindings, outside);
    expect(await refusal(bindings, binding)).toBeNull();
    expect(await bindings.open(join(outside, 'inner'), ME)).toEqual({ refused: 'outside-home' });
    projects.length = 0;
    expect(await refusal(bindings, binding)).toBe('outside-home');
  });

  it('is named by the home’s real path where the account’s home is a link', async () => {
    const linked = join(base, 'account');
    symlinkSync(home, linked);
    const path = dir('Documents', 'site');
    const bindings = host({ where: { home: linked, platform: 'darwin' } });
    const by = { ...ME, opened: [join(linked, 'Documents')] };
    const { binding } = await opened(bindings, join(linked, 'Documents', 'site'), by);
    expect(await bindings.check(binding, by)).toMatchObject({ folder: { path } });
    expect((await opened(bindings, '~/Documents/site', by)).binding).toBe(binding);
  });

  it('macOS’s protected folders wait for the person who asks to open them', async () => {
    const mac = { where: { home, platform: 'darwin' as const } };
    const path = dir('Documents', 'site');
    expect(await host(mac).open(path, ME)).toEqual({ refused: 'protected' });
    const { binding } = await opened(host(mac), path, ME, { open: true });
    expect(await refusal(host(mac), binding)).toBe('protected');
    expect(await refusal(host(mac), binding, { ...ME, opened: [path] })).toBeNull();
  });
});

describe('what tools don’t reach', () => {
  const tools = async (path: string) => {
    const bindings = host();
    const { binding, tools } = await opened(bindings, path);
    expect(await refusal(bindings, binding)).toBe(tools ? null : 'out-of-reach');
    return tools;
  };

  it('the home, the chats’ folders and MAWS’s own, by the folder or by its repository’s top', async () => {
    own.push(dir('.maws'));
    expect(await tools('~')).toBe(false);
    expect(await tools(dir('MAWS'))).toBe(false);
    expect(await tools(dir('MAWS', '2026-12-30-ab2c', 'src'))).toBe(false);
    expect(await tools(dir('.maws', 'sessions'))).toBe(false);
    expect(await tools(dir('Code', 'site'))).toBe(true);
  });

  it('a folder of a repository whose top is the home, from the moment that is so', async () => {
    const bindings = host();
    const path = dir('Code', 'site');
    const { binding } = await opened(bindings, path);
    expect(await refusal(bindings, binding)).toBeNull();
    git(home, 'init', '-q');
    expect(await refusal(bindings, binding)).toBe('out-of-reach');
    repo(path); // a repository of its own
    expect(await refusal(bindings, binding)).toBeNull();
  });
});

describe('its checkout', () => {
  it('says where it stands from Git’s own files', async () => {
    const path = repo(dir('site'));
    const head = git(path, 'rev-parse', 'HEAD');
    expect((await opened(host(), dir('site', 'src'))).repository).toMatchObject({ top: path, branch: 'main', head, linked: false });
    git(path, 'pack-refs', '--all');
    expect((await opened(host(), path)).repository).toMatchObject({ branch: 'main', head });
    git(path, 'checkout', '-q', '--detach');
    const before = (await opened(host(), path)).repository;
    expect(before).toMatchObject({ branch: null, head });
    writeFileSync(join(path, 'b.txt'), 'b');
    git(path, 'add', '.');
    expect((await opened(host(), path)).repository?.index).not.toBe(before?.index);
  });

  it('is compared for Git’s acts alone, a linked worktree’s directories too', async () => {
    const main = repo(dir('main'));
    const linked = join(home, 'linked');
    git(main, 'worktree', 'add', '-q', '-b', 'other', linked);
    const bindings = host();
    const { binding, repository } = await opened(bindings, linked);
    expect(repository).toMatchObject({ top: linked, branch: 'other', linked: true });
    expect(await bindings.check(binding, ME, { repository: true })).toMatchObject({ folder: { repository: { linked: true, top: { path: linked }, commonDir: { path: join(main, '.git') } } } });
    swap(main); // the repository it is a worktree of, not the folder
    expect(await refusal(bindings, binding, ME, { repository: true })).toBe('repository-replaced');
    expect(await refusal(bindings, binding)).toBeNull();
    expect(await bindings.reopen(binding, ME)).toMatchObject({ repository: null });
  });

  it('is said of the folder, where the folder went while its repository was looked at', async () => {
    const went: Record<string, () => void> = { replaced: () => swap(path), gone: () => renameSync(path, `${path}.away`) };
    let path = '';
    let act: (() => void) | null = null;
    // the host asks for its own folders between the two: the folder has been found by then, and its repository not yet
    const bindings = host({ own: () => { act?.(); act = null; return []; } });
    for (const [reason, go] of Object.entries(went)) {
      path = repo(dir('Code', reason));
      const { binding } = await opened(bindings, path);
      act = go;
      expect(await refusal(bindings, binding, ME, { repository: true })).toBe(reason);
    }
  });

  it('a folder that becomes a repository is still that folder, and no checkout until it is opened again', async () => {
    const path = dir('site');
    const bindings = host();
    const before = await opened(bindings, path);
    repo(path);
    expect(await refusal(bindings, before.binding)).toBeNull();
    expect(await refusal(bindings, before.binding, ME, { repository: true })).toBe('repository-new');
    const after = await opened(bindings, path);
    expect(after.id).toBe(before.id);
    expect(await refusal(bindings, after.binding, ME, { repository: true })).toBeNull();
  });
});

describe('the word a start names a folder by', () => {
  const word = async (bindings: FolderBindings, path: string, by = ME) => {
    const answer = await bindings.entry((await opened(bindings, path, by)).binding, by);
    if ('refused' in answer) throw new Error(answer.refused);
    return answer.word;
  };
  const standing = async (bindings: FolderBindings, text: string, path: string, by = ME) => {
    const answer = await bindings.standing(text, path, by);
    return 'refused' in answer ? answer.refused : answer.folder.path;
  };

  it('finds that folder, a linked worktree and one no project knows alike, across a restart, and says nothing of it', async () => {
    const main = repo(dir('main'));
    const linked = join(home, 'linked');
    git(main, 'worktree', 'add', '-q', '-b', 'other', linked);
    for (const path of [linked, dir('plain'), home /* no tool reads a home, and a chat starts there */]) {
      const text = await word(host(), path);
      expect(text).toMatch(/^[\w-]{16}\.[\w-]{43}$/);
      expect(await standing(host(), text, path)).toBe(path);
    }
  });

  it('refuses another folder in its place, none, a link to it, and another path', async () => {
    const path = dir('Code', 'site');
    const bindings = host();
    const text = await word(bindings, path);
    expect(await standing(bindings, text, dir('Code', 'other'))).toBe('replaced');
    swap(path);
    expect(await standing(bindings, text, path)).toBe('replaced');
    rmSync(path, { recursive: true });
    expect(await standing(bindings, text, path)).toBe('gone');
    symlinkSync(`${path}.was`, path);
    expect(await standing(bindings, text, path)).toBe('replaced');
  });

  it('is the person’s and the machine’s, as they were enrolled, and judges the place anew', async () => {
    const path = dir('site');
    const text = await word(host(), path);
    expect(await standing(host(), text, path, { ...ME, enrollment: 'word-2' })).toBe('enrollment');
    expect(await standing(host({ machine: 'another-machine-ref' }), text, path)).toBe('enrollment');
    const outside = join(base, 'outside');
    mkdirSync(outside);
    projects = [outside];
    const there = await word(host(), outside);
    projects = [];
    expect(await standing(host(), there, outside)).toBe('outside-home');
  });

  it('refuses what `check` refuses, and gives no word for it', async () => {
    const path = dir('site');
    const { binding } = await opened(host(), path);
    swap(path);
    expect(await host().entry(binding, ME)).toEqual({ refused: 'replaced' });
  });

  it('is one run of the host’s where there are no birth times', async () => {
    const birthless: FolderBindingsDeps['anchor'] = (stat) => ({ ...anchorOf(stat), birth: '0' });
    const path = dir('site');
    const bindings = host({ anchor: birthless });
    const text = await word(bindings, path);
    expect(await standing(bindings, text, path)).toBe(path);
    expect(await standing(host({ anchor: birthless }), text, path)).toBe('unconfirmed');
  });
});
