// `folder.*` as the endpoint asks it (RW9 F1; ./register.ts), over the real files service and real folders. The swaps run
// at the boundary's named points, so each race is made on purpose.
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { endableClientRef, type ClientRef } from '@shared/ipc/client';
import type { FolderAsk, FolderAsker, FolderChanged, FolderOpened } from '@shared/ipc/schema/folder';
import { commands } from '@shared/ipc/schema/folder';
import { fakeBus, type FakeBus } from '../../../test/support/fake-bus';
import { createFilesService, type BoundaryPoint, type FilesService } from '../files/service';
import { GitService } from '../git/service';
import { FolderBindings } from './bindings';
import { registerFolderHandlers } from './register';

const ME: FolderAsker = { enrollment: 'word-1', opened: [] };
let home: string;
let site: string;
let bus: FakeBus;
let files: FilesService;
let bindings: FolderBindings;
let points: Partial<Record<BoundaryPoint, () => void>>;
let changes: FolderChanged[];
let own: string[];
const channel = () => endableClientRef('channel:1');

const start = (platform: NodeJS.Platform = process.platform) => {
  const where = { home, platform };
  bus = fakeBus();
  files = createFilesService({
    records: (id) => (id === ('A' as AppSessionId) ? { directory: site, additionalDirectories: [], worktree: null } : null),
    homes: () => [home],
    own: () => own,
    emitFolder: (change) => changes.push(change),
    hooks: { at: async (point) => points[point]?.() },
  });
  bindings = new FolderBindings({ machine: 'studio-machine-ref-1', where, homes: () => [home], projects: () => [], own: () => own });
  registerFolderHandlers({ bus, bindings, files, git: new GitService() });
};
const ask = async (command: FolderAsk, input: unknown, by = ME, client: ClientRef = channel()) => {
  const answer = await bus.main('folder.asked', { command, input, by }, client);
  if (!answer.ok) throw new Error(answer.error.message);
  return commands[command].output.parse(answer.value) as Record<string, unknown>;
};
const open = async (path: string, by = ME, more = {}) => {
  const answer = (await ask('folder.open', { path, ...more }, by)) as unknown as FolderOpened;
  expect(answer.status).toBe('open');
  return answer;
};
/** Another folder with the same bytes at the site's path; again: the first one back. */
const swap = () => {
  const [was, other] = [`${site}.was`, `${site}.other`];
  if (existsSync(was)) {
    renameSync(site, other);
    renameSync(was, site);
    return;
  }
  if (!existsSync(other)) cpSync(site, other, { recursive: true });
  renameSync(site, was);
  renameSync(other, site);
};

beforeEach(() => {
  home = realpathSync.native(mkdtempSync(join(tmpdir(), 'maws-folder-asked-')));
  site = join(home, 'site');
  mkdirSync(join(site, 'src'), { recursive: true });
  writeFileSync(join(site, 'a.txt'), 'hello\n');
  [points, changes, own] = [{}, [], []];
  start();
});
afterEach(async () => {
  files.dispose();
  await bindings.dispose();
  rmSync(home, { recursive: true, force: true });
});

describe('a folder’s files', () => {
  it('are listed and read as a session’s are, and the folder itself with no path', async () => {
    const { binding } = await open('~/site');
    const listed = await ask('folder.list', { binding });
    expect(listed).toEqual({ status: 'listed', ...(await files.list({ appSessionId: 'A' as AppSessionId, path: site })) });
    const read = await ask('folder.read', { binding, path: join(site, 'a.txt'), hash: true });
    const { version, status, ...rest } = read;
    expect({ version: typeof version, status, rest }).toEqual({ version: 'string', status: 'read', rest: await files.read({ appSessionId: 'A' as AppSessionId, path: join(site, 'a.txt'), hash: true }) });
  });

  it('a page says which version of the file it is of', async () => {
    const { binding } = await open(site);
    const page = async (offset: number) => (await ask('folder.read', { binding, path: join(site, 'a.txt'), offset, length: 3 })).version;
    const first = await page(0);
    expect(await page(3)).toBe(first);
    appendFileSync(join(site, 'a.txt'), 'x');
    expect(await page(3)).not.toBe(first);
  });

  it('nothing outside is read, by a path, a `..` or a link; a missing one is a missing one', async () => {
    writeFileSync(join(home, 'secret'), 's');
    symlinkSync(join(home, 'secret'), join(site, 'link'));
    symlinkSync(home, join(site, 'up'));
    const { binding } = await open(site);
    for (const path of [join(home, 'secret'), `${site}/../secret`, join(site, 'link'), join(site, 'up', 'secret'), 'a.txt', `${site}.was`]) {
      await expect(ask('folder.read', { binding, path })).rejects.toThrow(/outside the session's directories|must be absolute/);
    }
    await expect(ask('folder.read', { binding, path: join(site, 'none.txt') })).rejects.toThrow('not found');
  });

  it('are not given where tools don’t reach, though the folder opens', async () => {
    own.push(join(site, 'src'));
    const profile = await open(join(site, 'src'));
    expect(profile.tools).toBe(false);
    expect(await ask('folder.list', { binding: profile.binding })).toEqual({ status: 'refused', reason: 'out-of-reach' });
    const { binding } = await open('~');
    for (const command of ['folder.list', 'folder.read', 'folder.watch'] as const) expect(await ask(command, { binding, path: join(home, 'site') })).toEqual({ status: 'refused', reason: 'out-of-reach' });
  });
});

describe('the folder replaced', () => {
  const replaced = { status: 'refused', reason: 'replaced' };

  it('before the act', async () => {
    const { binding } = await open(site);
    swap();
    expect(await ask('folder.list', { binding })).toEqual(replaced);
    expect(await ask('folder.read', { binding, path: join(site, 'a.txt') })).toEqual(replaced);
    expect(await ask('folder.watch', { binding, path: site })).toEqual(replaced);
    expect(await ask('folder.open', { binding })).toEqual(replaced);
  });

  for (const point of ['before-open', 'after-open', 'before-still'] as const) {
    it(`between the check and the act (${point})`, async () => {
      const { binding } = await open(site);
      points[point] = () => {
        points = {};
        swap();
      };
      expect(await ask('folder.read', { binding, path: join(site, 'a.txt') })).toEqual(replaced);
    });
  }

  it('for the open alone and put back: nothing of the other is answered', async () => {
    const { binding } = await open(site);
    points['before-open'] = swap;
    points['after-open'] = swap;
    await expect(ask('folder.read', { binding, path: join(site, 'a.txt') })).rejects.toThrow("outside the session's directories");
  });

  it('while a listing is read, and while a watch is made', async () => {
    const { binding } = await open(site);
    points['after-readdir'] = swap;
    expect(await ask('folder.list', { binding })).toEqual(replaced);
    points = {};
    swap();
    points['after-watch-install'] = swap;
    expect(await ask('folder.watch', { binding, path: site })).toEqual(replaced);
    expect(files.watching()).toEqual([]);
  });
});

describe('a watch', () => {
  it('tells its own folder’s holders, and ends with the client', async () => {
    const client = channel();
    const { binding, id } = await open(site);
    expect(await ask('folder.watch', { binding, path: site }, ME, client)).toEqual({ status: 'watching', id });
    writeFileSync(join(site, 'b.txt'), 'b');
    await vi.waitFor(() => expect(changes).toContainEqual({ id, path: join(site, 'b.txt'), kind: 'created' }), { timeout: 6000 });
    client.end();
    expect(files.watching()).toEqual([]);
  });

  it('tells nothing of a directory that is in another folder now, a session’s watch on it going on', async () => {
    const { binding, id } = await open(site);
    const src = join(site, 'src');
    await ask('folder.watch', { binding, path: src });
    await files.watch('A' as AppSessionId, src, 'window:1');
    swap();
    rmSync(src, { recursive: true });
    renameSync(join(`${site}.was`, 'src'), src); // the same directory, at the same path, in the folder that replaced it
    writeFileSync(join(src, 'b.txt'), 'b');
    await vi.waitFor(() => expect(changes).toContainEqual({ id, path: src, kind: 'invalidated' }), { timeout: 6000 });
    expect(changes.filter((change) => change.kind !== 'invalidated')).toEqual([]);
    expect(files.watching()).toEqual([src]);
  });

  it('tells nothing once the folder’s files are given no more', async () => {
    const { binding, id } = await open(site);
    await ask('folder.watch', { binding, path: site });
    own.push(site);
    writeFileSync(join(site, 'b.txt'), 'b');
    await vi.waitFor(() => expect(changes).toEqual([{ id, path: site, kind: 'invalidated' }]), { timeout: 6000 });
    expect(files.watching()).toEqual([]);
  });

  it('is given back though the folder is gone', async () => {
    const client = channel();
    const { binding } = await open(site);
    await ask('folder.watch', { binding, path: site }, ME, client);
    expect(files.watching()).toEqual([site]);
    await ask('folder.unwatch', { binding, path: site }, { ...ME, enrollment: 'another' }, client);
    expect(files.watching()).toEqual([]);
  });

  it('ends told as invalidated when the folder is replaced', async () => {
    const { binding, id } = await open(site);
    await ask('folder.watch', { binding, path: site });
    swap();
    await vi.waitFor(() => expect(changes).toContainEqual({ id, path: site, kind: 'invalidated' }), { timeout: 6000 });
  });
});

describe('macOS’s iCloud folders in ~/Library', () => {
  it('wait to be opened, though ~/Library was', async () => {
    const library = join(home, 'Library');
    mkdirSync(join(library, 'Mobile Documents', 'com~apple~CloudDocs'), { recursive: true });
    symlinkSync(join(library, 'Mobile Documents'), join(library, 'cloud'));
    files.dispose();
    await bindings.dispose();
    start('darwin');
    const by = { ...ME, opened: [library] };
    const { binding } = await open(library, by);
    expect(await ask('folder.list', { binding }, by)).toMatchObject({ status: 'listed' });
    for (const path of [join(library, 'Mobile Documents'), join(library, 'cloud', 'com~apple~CloudDocs')]) expect(await ask('folder.list', { binding, path }, by)).toEqual({ status: 'refused', reason: 'protected' });
    const all = { ...ME, opened: [library, join(library, 'Mobile Documents')] };
    expect(await ask('folder.list', { binding, path: join(library, 'Mobile Documents') }, all)).toMatchObject({ status: 'listed' });
  });
});

describe('who may ask', () => {
  it('nobody by the public names: an app asks another machine, and its endpoint judges', async () => {
    const { binding } = await open(site);
    expect(await bus.invoke('folder.open', { path: site })).toMatchObject({ ok: false, error: { message: 'folder.open is asked of another machine' } });
    expect(await bus.invoke('folder.list', { binding })).toMatchObject({ ok: false });
    expect(await bus.invoke('folder.asked', { command: 'folder.open', input: { path: site }, by: ME })).toMatchObject({ ok: false });
  });

  it('an input or a command that doesn’t read is refused', async () => {
    await expect(ask('folder.open', {})).rejects.toThrow('a path or a binding');
    await expect(ask('folder.open', { path: site, binding: 'f1.x' })).rejects.toThrow('a path or a binding');
    await expect(ask('folder.list', { binding: 'f1.x', session: 'A' })).rejects.toThrow('folder.list');
    expect(await bus.main('folder.asked', { command: 'files.list', input: {}, by: ME })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
  });
});

it('opening a folder writes nothing in it', async () => {
  const before = statSync(site).ctimeMs;
  const { binding } = await open(site);
  await ask('folder.list', { binding });
  expect(statSync(site).ctimeMs).toBe(before);
});
