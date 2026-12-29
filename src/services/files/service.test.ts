// The open-first boundary of `files.*` (C8c execution document, Interfaces "The boundary tests"). Every substitution
// runs at a named boundary point through the service's test-only hook, so each race is reproduced deterministically.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs, { appendFileSync, chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { FILES_LIST_MAX_ENTRIES, FILES_MOVED, FILES_PROTECTED, FILES_READ_MAX_LENGTH, FILES_WRITE_MAX_BYTES, type FilesChanged } from '@shared/ipc/schema/files';
import { endableClientRef } from '@shared/ipc/client';
import { fakeBus } from '../../../test/support/fake-bus';
import { openFileGrants, type FileGrants } from './grants';
import { openFileLinks, type FileLinks } from './links'; // UX wave U6b-4c
import { ownFolders } from './own';
import type { AllowlistRecord } from './allowlist';
import { NAMED_WAIT_MS, type Naming } from './named';
import { createFilesService, FOLLOW_IN_FLIGHT_MAX, OPEN_FLAGS, type BoundaryPoint, type FilesServiceOptions } from './service';
import { registerFilesHandlers } from './register';

const OUT = "path outside the session's directories";
// UX wave U6f: who asks (`FilesCaller`): a request from another machine that no claimed act carries, and, absent, this
// machine's own client
const UNCLAIMED = { remote: true, claim: null } as const;

// UX wave U6f: what the disk is asked, by the walk and the listing (their `node:fs/promises` imports) and by the service
// (`fs.promises`), recorded only while a case asks (`recordTouches`), for the cases that hold a private folder untouched
const touches = vi.hoisted(() => ({ on: false, seen: [] as string[] }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const seen =
    <A extends unknown[], R>(name: string, call: (...args: A) => R) =>
    (...args: A): R => {
      if (touches.on) touches.seen.push(`${name} ${String(args[0])}`);
      return call(...args);
    };
  return { ...actual, lstat: seen('lstat', actual.lstat), stat: seen('stat', actual.stat), readdir: seen('readdir', actual.readdir), readlink: seen('readlink', actual.readlink), realpath: seen('realpath', actual.realpath), open: seen('open', actual.open) };
});
function recordTouches(): string[] {
  touches.seen = [];
  touches.on = true;
  for (const name of ['lstat', 'stat', 'readdir', 'readlink', 'realpath', 'open'] as const) {
    const original = (fs.promises[name] as (...args: unknown[]) => unknown).bind(fs.promises);
    vi.spyOn(fs.promises, name).mockImplementation(((...args: unknown[]) => {
      if (touches.on) touches.seen.push(`${name} ${String(args[0])}`);
      return original(...args);
    }) as never);
  }
  return touches.seen;
}
// What of the recorded asks lies inside `folder`: a path under it, or a read of its own entries
const inside = (seen: readonly string[], folder: string) =>
  seen.filter((entry) => {
    const call = entry.slice(0, entry.indexOf(' '));
    const path = entry.slice(entry.indexOf(' ') + 1);
    return path.startsWith(`${folder}${sep}`) || ((call === 'readdir' || call === 'open') && path === folder);
  });
const A = 'A' as AppSessionId;
const B = 'B' as AppSessionId;
const H = 'H' as AppSessionId; // U6e: a session whose folder holds MAWS's own folders
const MiB = 1024 * 1024;

let base: string;
let root: string;
let outside: string;
let records: Map<string, AllowlistRecord>;
let points: Partial<Record<BoundaryPoint, (path: string) => void | Promise<void>>>;
let emitted: FilesChanged[];
let services: { dispose(): void }[];

const at = (...parts: string[]) => join(base, ...parts);
const inRoot = (...parts: string[]) => join(root, ...parts);
function write(path: string, content: string | Buffer) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}
// Replace `path` by a symlink to `target`, keeping the original beside it for `restore`.
function swapToLink(path: string, target: string) {
  renameSync(path, `${path}.away`);
  symlinkSync(target, path);
}
function restore(path: string) {
  unlinkSync(path);
  renameSync(`${path}.away`, path);
}
const record = (directory: string, additionalDirectories: string[] = [], worktree: string | null = null): AllowlistRecord => ({
  directory,
  additionalDirectories,
  worktree: worktree === null ? null : { path: worktree, branch: null },
});
function service(extra: Partial<FilesServiceOptions> = {}) {
  const created = createFilesService({
    records: (id) => records.get(id) ?? null,
    hooks: {
      at: async (point, path) => {
        const fn = points[point];
        if (!fn) return;
        delete points[point]; // each substitution runs once
        await fn(path);
      },
    },
    emit: (payload) => emitted.push(payload),
    ...extra,
  });
  services.push(created);
  return created;
}
// The client port's open and reveal over Electron-shaped fakes: openPath answers '' or the error text.
function portOf({ openPath, showItemInFolder }: { openPath?: (path: string) => Promise<string>; showItemInFolder?: (path: string) => void }): NonNullable<FilesServiceOptions['port']> {
  return {
    openExternal: async (_client, target) => {
      const message = await openPath!((target as { path: string }).path);
      return message === '' ? { opened: true } : { opened: false, reason: message };
    },
    reveal: async (_client, path) => (showItemInFolder!(path), { revealed: true }),
  };
}
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((_, reject) => (timer = setTimeout(() => reject(new Error(`not answered within ${ms} ms`)), ms)));
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// UX wave U6b-2: a raw read's identity as Interfaces §B writes it, from the path's own stat
function identityAt(path: string): string {
  const stat = statSync(path, { bigint: true });
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}
// Returns once the file system's clock has moved past `path`'s change time, so a write made now gives the file another
// one: Linux stamps a change from a coarse clock, and two changes inside one of its ticks carry the same time. Bounded,
// since the loop is synchronous and the runner cannot interrupt it: a clock that does not move fails the case, with why.
const CLOCK_TRIES = 100_000;
const CLOCK_PATIENCE_MS = 5000;
function pastChangeTime(path: string) {
  const before = statSync(path, { bigint: true }).ctimeNs;
  const probe = `${path}.tick`;
  const deadline = Date.now() + CLOCK_PATIENCE_MS;
  try {
    for (let tries = 0; tries < CLOCK_TRIES && Date.now() < deadline; tries++) {
      writeFileSync(probe, String(tries % 2)); // a write of one byte: each one stamps the probe's change time again
      if (statSync(probe, { bigint: true }).ctimeNs > before) return;
    }
  } finally {
    rmSync(probe, { force: true });
  }
  throw new Error(`the premise is not met: the file system's change time did not move past ${path}'s within ${CLOCK_TRIES} writes or ${CLOCK_PATIENCE_MS} ms`);
}
// The bytes a base64 answer carries
const bytesOf = (answer: { encoding: string; content: string }) => Buffer.from(answer.content, answer.encoding as BufferEncoding);

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'maws-files-')));
  root = at('root');
  outside = at('outside');
  write(inRoot('README.md'), '# readme\n');
  write(inRoot('src', 'a.ts'), 'export const a = 1;\n');
  write(inRoot('src', 'other.ts'), 'export const other = 2;\n');
  write(inRoot('a', 'sub', 'f.txt'), 'inner');
  write(join(outside, 'secret.txt'), 'secret');
  write(join(outside, 'src', 'a.ts'), 'outside secret a');
  write(join(outside, 'a', 'sub', 'f.txt'), 'x'.repeat(999));
  mkdirSync(join(outside, 'dirs', 'src', 'a.ts'), { recursive: true });
  write(at('root2', 'x.txt'), 'look-alike');
  records = new Map([[A, record(root)]]);
  points = {};
  emitted = [];
  services = [];
});
afterEach(() => {
  touches.on = false;
  for (const created of services) created.dispose();
  vi.restoreAllMocks();
  rmSync(base, { recursive: true, force: true });
});

describe('files service boundary', () => {
  describe('negatives: each answers the refusal and reads nothing', () => {
    it('serves a path through a root that is itself a symlink, and refuses one escaping through it', async () => {
      symlinkSync(root, at('root-link'));
      symlinkSync(join(outside, 'secret.txt'), inRoot('leak'));
      records.set(A, record(at('root-link')));
      const files = service();
      expect(await files.read({ appSessionId: A, path: at('root-link', 'src', 'a.ts') })).toMatchObject({ content: 'export const a = 1;\n' });
      await expect(files.read({ appSessionId: A, path: at('root-link', 'leak') })).rejects.toThrow(OUT);
      await expect(files.read({ appSessionId: A, path: `${at('root-link')}/../outside/secret.txt` })).rejects.toThrow(OUT);
    });

    it('refuses a missing name under an in-root symlink to an outside directory, and says not found for a missing in-root name', async () => {
      symlinkSync(outside, inRoot('out'));
      const files = service();
      await expect(files.read({ appSessionId: A, path: inRoot('out', 'nope') })).rejects.toThrow(OUT);
      await expect(files.read({ appSessionId: A, path: inRoot('nope') })).rejects.toThrow(`not found: ${inRoot('nope')}`);
      await expect(files.read({ appSessionId: A, path: inRoot('src', 'deeper', 'nope') })).rejects.toThrow('not found: ');
    });

    it('refuses a dangling in-root link rather than answering not found', async () => {
      symlinkSync(join(outside, 'absent'), inRoot('dangling'));
      await expect(service().read({ appSessionId: A, path: inRoot('dangling') })).rejects.toThrow(OUT);
      await expect(service().read({ appSessionId: A, path: inRoot('dangling', 'x') })).rejects.toThrow(OUT);
    });
  });

  describe('swap and restore, at before-open then after-open', () => {
    // Before the M1 review this reached step 5 and was refused by (dev, ino); with real0 opened under O_NOFOLLOW_ANY the
    // open itself refuses (ELOOP), so no descriptor to outside bytes ever exists and `after-open` is never reached.
    // macOS: the kernel honours O_NOFOLLOW_ANY (0x20000000, macOS 11 and later; another kernel ignores the bit).
    it.skipIf(process.platform !== 'darwin')('refuses an ancestor swapped outside before the open, at the open, before anything could restore it', async () => {
      const open = vi.spyOn(fs.promises, 'open');
      points['before-open'] = () => swapToLink(inRoot('src'), join(outside, 'src'));
      points['after-open'] = () => restore(inRoot('src'));
      await expect(service().read({ appSessionId: A, path: inRoot('src', 'a.ts') })).rejects.toThrow(OUT);
      expect(points['after-open']).toBeDefined(); // no descriptor was opened
      await expect(open.mock.results[0].value).rejects.toMatchObject({ code: 'ELOOP' });
      restore(inRoot('src'));
    });
  });

  describe('post-open substitutions at after-open', () => {
    it('refuses a read whose target was replaced in-root after the open (identity, not only containment)', async () => {
      points['after-open'] = () => renameSync(inRoot('src', 'other.ts'), inRoot('src', 'a.ts'));
      await expect(service().read({ appSessionId: A, path: inRoot('src', 'a.ts') })).rejects.toThrow(OUT);
    });
  });

  describe('FIFO', () => {
    it('answers not a regular file for a pre-existing FIFO within a second', async () => {
      execFileSync('mkfifo', [inRoot('pipe')]);
      await expect(within(service().read({ appSessionId: A, path: inRoot('pipe') }), 1000)).rejects.toThrow(`not a regular file: ${inRoot('pipe')}`);
    });
  });

  // The guard on this platform: if the kernel ignored O_NOFOLLOW_ANY (a port, or a macOS that dropped it), the read
  // race the flag closes would silently reopen. Fail loudly instead.
  // macOS: the kernel honours O_NOFOLLOW_ANY (0x20000000, macOS 11 and later; another kernel ignores the bit); MAWS
  // runs on macOS alone, and this case keeps failing loudly there.
  it.skipIf(process.platform !== 'darwin')('has a kernel that honours O_NOFOLLOW_ANY: the service flags refuse a symlink anywhere on the path', async () => {
    symlinkSync(join(root, 'src'), inRoot('alias'));
    await expect(fs.promises.open(inRoot('alias', 'a.ts'), OPEN_FLAGS)).rejects.toMatchObject({ code: 'ELOOP' }); // an ancestor
    // a symlink high on the path, several real directories above the target (as /var → /private/var would be)
    symlinkSync(base, at('high'));
    await expect(fs.promises.open(at('high', 'root', 'src', 'a.ts'), OPEN_FLAGS)).rejects.toMatchObject({ code: 'ELOOP' });
    await expect(fs.promises.open(at('high', 'root', 'src'), OPEN_FLAGS | fs.constants.O_DIRECTORY)).rejects.toMatchObject({ code: 'ELOOP' });
    symlinkSync(inRoot('README.md'), inRoot('readme-link'));
    await expect(fs.promises.open(inRoot('readme-link'), OPEN_FLAGS)).rejects.toMatchObject({ code: 'ELOOP' }); // the last component
    const handle = await fs.promises.open(inRoot('src', 'a.ts'), OPEN_FLAGS); // a realpath opens
    await handle.close();
    // why OPEN_FLAGS carries no O_NOFOLLOW: this kernel refuses the combination outright
    await expect(fs.promises.open(inRoot('src', 'a.ts'), OPEN_FLAGS | fs.constants.O_NOFOLLOW)).rejects.toMatchObject({ code: 'EINVAL' });
  });

  it('reads through an in-root symlinked directory, and refuses a final-component symlink even to an in-root file', async () => {
    symlinkSync(inRoot('src'), inRoot('alias'));
    symlinkSync(inRoot('README.md'), inRoot('readme-link'));
    const files = service();
    expect(await files.read({ appSessionId: A, path: inRoot('alias', 'a.ts') })).toMatchObject({ content: 'export const a = 1;\n' });
    await expect(files.read({ appSessionId: A, path: inRoot('readme-link') })).rejects.toThrow(OUT);
    await expect(files.list({ appSessionId: A, path: inRoot('alias') })).rejects.toThrow(OUT); // a directory link too: shown, not opened
    await expect(files.watch(A, inRoot('alias'), 'p1')).rejects.toThrow(OUT);
    // Spelled with a trailing slash, lstat follows the link (the path names the target directory): refused all the same.
    await expect(files.list({ appSessionId: A, path: `${inRoot('alias')}/` })).rejects.toThrow(OUT);
    await expect(files.watch(A, `${inRoot('alias')}/`, 'p1')).rejects.toThrow(OUT);
    expect(files.watching()).toEqual([]);
  });

  // A readdir that fails after step 5 (the directory removed or replaced between the confirmation and the call, which no
  // boundary point separates, so the failure is injected where Node would raise it) answers the leak rule or the
  // refusal, never Node's message, which names the path and one bit of existence.
  describe('a path-based step failing after the confirmation', () => {
    it('answers not found when readdir finds the in-root directory removed', async () => {
      vi.spyOn(fs.promises, 'readdir').mockImplementationOnce((async (path: string) => {
        rmSync(path, { recursive: true });
        throw Object.assign(new Error(`ENOENT: no such file or directory, scandir '${path}'`), { code: 'ENOENT' });
      }) as unknown as typeof fs.promises.readdir);
      await expect(service().list({ appSessionId: A, path: inRoot('a', 'sub') })).rejects.toThrow(new Error(`not found: ${inRoot('a', 'sub')}`));
    });

    it('answers the refusal when readdir fails on a directory that is still there', async () => {
      vi.spyOn(fs.promises, 'readdir').mockRejectedValueOnce(Object.assign(new Error(`EACCES: permission denied, scandir '${inRoot('a', 'sub')}'`), { code: 'EACCES' }));
      await expect(service().list({ appSessionId: A, path: inRoot('a', 'sub') })).rejects.toThrow(new Error(OUT));
    });
  });

  it('answers not a regular file for an in-root directory, and the refusal for a watch of a regular file', async () => {
    const files = service();
    await expect(files.read({ appSessionId: A, path: inRoot('src') })).rejects.toThrow(`not a regular file: ${inRoot('src')}`);
    await expect(files.watch(A, inRoot('src', 'a.ts'), 'p1')).rejects.toThrow(OUT);
    await expect(files.list({ appSessionId: A, path: inRoot('src', 'a.ts') })).rejects.toThrow(OUT);
  });
});

describe('files service late confirmation', () => {
  // `a` is the ancestor swapped to `outside/a`
  const swapAncestor = () => swapToLink(inRoot('a'), join(outside, 'a'));
  // A watcher that reports only what the case gives it
  function heldWatch() {
    let listener!: (event: string, filename: string) => void;
    const close = vi.fn();
    const watch = vi.spyOn(fs, 'watch').mockImplementation(((_path: string, _options: object, heard: typeof listener) => {
      listener = heard;
      return Object.assign(new EventEmitter(), { close });
    }) as unknown as typeof fs.watch);
    return { watch, close, event: (filename: string) => listener('rename', filename) };
  }

  it('refuses a watch whose directory is swapped after the install, and closes the watcher', async () => {
    const { watch, close } = heldWatch();
    points['after-watch-install'] = swapAncestor;
    const files = service();
    await expect(files.watch(A, inRoot('a', 'sub'), 'p1')).rejects.toThrow(OUT);
    expect(watch).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(files.watching()).toEqual([]);
  });

  it('drops a batch whose directory was swapped, invalidating the watch once per holder and forwarding no filename', async () => {
    records.set(B, record(root));
    const { close, event } = heldWatch();
    const files = service();
    const dir = inRoot('a', 'sub');
    await files.watch(A, dir, 'p1');
    await files.watch(B, dir, 'p1');
    points['before-batch'] = swapAncestor;
    writeFileSync(join(dir, 'new.txt'), 'inside write');
    event('new.txt');
    await vi.waitFor(() => expect(emitted).toHaveLength(2), { timeout: 4000 });
    expect(emitted.sort((x, y) => x.appSessionId.localeCompare(y.appSessionId))).toEqual([
      { appSessionId: A, path: dir, kind: 'invalidated' },
      { appSessionId: B, path: dir, kind: 'invalidated' },
    ]);
    expect(close).toHaveBeenCalledTimes(1);
    expect(files.watching()).toEqual([]);
  });
});

describe('files service listing and reading', () => {
  it('reads at offset and length with truncated and length', async () => {
    write(inRoot('ten.txt'), '0123456789');
    const files = service();
    expect(await files.read({ appSessionId: A, path: inRoot('ten.txt'), offset: 2, length: 3 })).toMatchObject({
      encoding: 'utf8', content: '234', bytes: 10, offset: 2, length: 3, truncated: true, mime: 'text/plain', hash: null, utf8: null,
    });
    expect(await files.read({ appSessionId: A, path: inRoot('ten.txt'), offset: 7 })).toMatchObject({ content: '789', length: 3, truncated: false });
    expect(await files.read({ appSessionId: A, path: inRoot('ten.txt'), offset: 10 })).toMatchObject({ content: '', length: 0, truncated: false, offset: 10 });
    expect(await files.read({ appSessionId: A, path: inRoot('ten.txt'), offset: 50 })).toMatchObject({ content: '', length: 0, truncated: false });
  });

  it('ends a utf8 chunk on a character boundary and begins the next with the whole character', async () => {
    write(inRoot('euro.txt'), 'ab€cd'); // € is three bytes: a b E2 82 AC c d
    const files = service();
    const first = await files.read({ appSessionId: A, path: inRoot('euro.txt'), length: 3 });
    expect(first).toMatchObject({ content: 'ab', length: 2, truncated: true });
    const second = await files.read({ appSessionId: A, path: inRoot('euro.txt'), offset: first.offset + first.length, length: 3 });
    expect(second).toMatchObject({ content: '€', offset: 2, length: 3, truncated: true });
    // a chunk withholding would leave empty reads forward to finish the character instead
    expect(await files.read({ appSessionId: A, path: inRoot('euro.txt'), offset: 2, length: 1 })).toMatchObject({ content: '€', length: 3 });
  });

  it('withholds a trailing \\r so a CRLF is never split across chunks', async () => {
    write(inRoot('crlf.txt'), 'ab\r\ncd\r\n');
    const files = service();
    const first = await files.read({ appSessionId: A, path: inRoot('crlf.txt'), length: 3 });
    expect(first).toMatchObject({ content: 'ab', length: 2, truncated: true });
    expect(await files.read({ appSessionId: A, path: inRoot('crlf.txt'), offset: 2, length: 3 })).toMatchObject({ content: '\r\ncd'.slice(0, 3), length: 3 });
    // a lone \r chunk reads forward one byte for the \n; the chunk that ends the file keeps its \r
    expect(await files.read({ appSessionId: A, path: inRoot('crlf.txt'), offset: 2, length: 1 })).toMatchObject({ content: '\r\n', length: 2 });
    write(inRoot('cr-end.txt'), 'ab\r');
    expect(await files.read({ appSessionId: A, path: inRoot('cr-end.txt') })).toMatchObject({ content: 'ab\r', length: 3, truncated: false });
  });

  it('decides the encoding once per file from its head, whatever the chunk', async () => {
    const late = Buffer.alloc(2 * MiB, 0x61);
    late[1.5 * MiB] = 0; // a NUL past the sniff: the file is text
    write(inRoot('late-nul.log'), late);
    const early = Buffer.alloc(2 * MiB, 0x61);
    early[100] = 0; // a NUL inside the sniff: every chunk is binary, even one with no NUL of its own
    write(inRoot('early-nul.log'), early);
    const files = service();
    expect(await files.read({ appSessionId: A, path: inRoot('late-nul.log') })).toMatchObject({ encoding: 'utf8', length: MiB, truncated: true });
    expect(await files.read({ appSessionId: A, path: inRoot('late-nul.log'), offset: MiB })).toMatchObject({ encoding: 'utf8', length: MiB, truncated: false });
    const tail = await files.read({ appSessionId: A, path: inRoot('early-nul.log'), offset: MiB });
    expect(tail).toMatchObject({ encoding: 'base64', mime: 'application/octet-stream', length: MiB });
    expect(Buffer.from(tail.content, 'base64').equals(early.subarray(MiB))).toBe(true);
  });

  it('answers base64 for a PNG and a NUL-bearing file, utf8 for text, and the mime by extension', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    write(inRoot('dot.png'), png);
    write(inRoot('data.bin'), Buffer.from([1, 2, 0, 3, 0, 4, 5, 6, 7, 8, 9, 10]));
    write(inRoot('label.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><text>Ünïcødé</text></svg>');
    const files = service();
    expect(await files.read({ appSessionId: A, path: inRoot('dot.png') })).toMatchObject({
      encoding: 'base64', content: png.toString('base64'), bytes: png.length, offset: 0, length: png.length, truncated: false, mime: 'image/png', hash: null, utf8: null,
    });
    expect(await files.read({ appSessionId: A, path: inRoot('data.bin') })).toMatchObject({ encoding: 'base64', bytes: 12, mime: 'application/octet-stream' });
    expect(await files.read({ appSessionId: A, path: inRoot('label.svg') })).toMatchObject({ encoding: 'utf8', mime: 'image/svg+xml', content: expect.stringContaining('Ünïcødé') });
    expect(await files.read({ appSessionId: A, path: inRoot('src', 'a.ts') })).toMatchObject({ encoding: 'utf8', mime: 'text/x-typescript' });
    expect(await files.read({ appSessionId: A, path: inRoot('README.md') })).toMatchObject({ encoding: 'utf8', mime: 'text/markdown' });
  });

  it('lists directories first, then files by locale, with symlinks, their targets and FIFOs as other', async () => {
    write(inRoot('mix', 'b.txt'), 'b');
    write(inRoot('mix', 'A.txt'), 'a');
    mkdirSync(inRoot('mix', 'zdir'));
    mkdirSync(inRoot('mix', 'adir'));
    symlinkSync(join(outside, 'secret.txt'), inRoot('mix', 'link'));
    execFileSync('mkfifo', [inRoot('mix', 'pipe')]);
    const listing = await service().list({ appSessionId: A, path: inRoot('mix') });
    expect(listing).toMatchObject({ root, path: inRoot('mix'), truncated: false });
    expect(listing.entries.map((e) => [e.name, e.kind])).toEqual([
      ['adir', 'dir'], ['zdir', 'dir'], ['A.txt', 'file'], ['b.txt', 'file'], ['link', 'symlink'], ['pipe', 'other'],
    ]);
    expect(listing.entries.find((e) => e.name === 'link')).toMatchObject({ path: inRoot('mix', 'link'), target: join(outside, 'secret.txt') });
    expect(listing.entries.find((e) => e.name === 'b.txt')).toMatchObject({ size: 1, target: null });
  });

  it('drops an entry deleted after readdir without failing the listing or naming it', async () => {
    write(inRoot('gone-soon', 'keep.txt'), 'k');
    write(inRoot('gone-soon', 'drop.txt'), 'd');
    points['after-readdir'] = () => unlinkSync(inRoot('gone-soon', 'drop.txt'));
    const listing = await service().list({ appSessionId: A, path: inRoot('gone-soon') });
    expect(listing.entries.map((e) => e.name)).toEqual(['keep.txt']);
  });

  it('lists the roots in record order, deduplicated by realpath, and names the most specific root of a listing', async () => {
    mkdirSync(at('extra'));
    symlinkSync(root, at('root-link'));
    records.set(A, record(at('root-link'), [at('extra'), inRoot('src')], root));
    const files = service();
    const roots = await files.list({ appSessionId: A });
    expect(roots).toMatchObject({ root: null, path: '', truncated: false });
    expect(roots.entries.map((e) => [e.name, e.path, e.kind])).toEqual([
      ['root', root, 'dir'], ['extra', at('extra'), 'dir'], ['src', inRoot('src'), 'dir'],
    ]);
    expect(await files.list({ appSessionId: A, path: inRoot('src') })).toMatchObject({ root: inRoot('src') });
    expect(await files.list({ appSessionId: A, path: inRoot('a') })).toMatchObject({ root });
  });
});

// UX wave U6b-3a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3a-what-changed.md, decisions 12 and 13, S1): a listing
// carries `ignored: true` on the entries the ignore check names, asked after the entries' reads and the cut, before the
// last confirmation; the check here is a function the test gives.
describe('files service listing: what git ignores', () => {
  const mixed = () => {
    write(inRoot('mix', 'b.txt'), 'b');
    write(inRoot('mix', 'A.txt'), 'a');
    mkdirSync(inRoot('mix', 'zdir'));
    mkdirSync(inRoot('mix', 'adir'));
  };
  const markedOf = (listing: { entries: { name: string }[] }) => listing.entries.filter((entry) => 'ignored' in entry).map((entry) => [entry.name, (entry as { ignored?: unknown }).ignored]);

  it('marks exactly the names the check answers, drops a name the listing does not carry, and asks with the confirmed realpath and the names answered', async () => {
    mixed();
    symlinkSync(root, at('root-link'));
    records.set(A, record(at('root-link')));
    const ignored = vi.fn(async () => new Set(['zdir', 'b.txt', 'not-listed']));
    const listing = await service({ ignored }).list({ appSessionId: A, path: at('root-link', 'mix') });
    expect(listing.entries.map((entry) => entry.name)).toEqual(['adir', 'zdir', 'A.txt', 'b.txt']);
    expect(markedOf(listing)).toEqual([['zdir', true], ['b.txt', true]]);
    expect(ignored).toHaveBeenCalledTimes(1);
    const opened = statSync(inRoot('mix'), { bigint: true });
    expect(ignored).toHaveBeenCalledWith(inRoot('mix'), ['adir', 'zdir', 'A.txt', 'b.txt'], expect.objectContaining({ dev: opened.dev, ino: opened.ino })); // the folder the service confirmed
  });

  it('cuts a listing at the cap with truncated, and asks about the capped entries alone, in the answer’s order', async () => {
    mkdirSync(inRoot('many'));
    const file = await fs.promises.lstat(inRoot('README.md'));
    const lstat = fs.promises.lstat.bind(fs.promises);
    vi.spyOn(fs.promises, 'readdir').mockResolvedValueOnce(Array.from({ length: FILES_LIST_MAX_ENTRIES + 1 }, (_, i) => `f${String(i).padStart(5, '0')}.txt`) as never);
    vi.spyOn(fs.promises, 'lstat').mockImplementation((async (path: string, ...rest: unknown[]) => (path.startsWith(`${inRoot('many')}${sep}`) ? file : lstat(path, ...(rest as [])))) as never);
    const ignored = vi.fn(async (_dir: string, names: readonly string[]) => new Set([names.at(-1)!, 'f05000.txt']));
    const listing = await service({ ignored }).list({ appSessionId: A, path: inRoot('many') });
    expect(listing.truncated).toBe(true);
    const asked = ignored.mock.calls[0]![1];
    expect(asked).toHaveLength(FILES_LIST_MAX_ENTRIES);
    expect(asked).toEqual(listing.entries.map((entry) => entry.name));
    expect(markedOf(listing)).toEqual([['f04999.txt', true]]); // the name past the cut is dropped
  });

  it('refuses the whole listing when the directory is swapped for a link at before-ignored', async () => {
    mixed();
    write(join(outside, 'mix', 'secret.txt'), 'outside');
    points['before-ignored'] = () => swapToLink(inRoot('mix'), join(outside, 'mix'));
    await expect(service({ ignored: async () => new Set(['b.txt']) }).list({ appSessionId: A, path: inRoot('mix') })).rejects.toThrow(OUT);
  });

  // The panel's scalpel 2, first finding, with its own input. The listed folder is reached through a link (`via`) to its
  // real ancestor (`real`); after the open, `real` is moved elsewhere in the root, `via` retargeted to it, and `real`
  // replaced by a link outside. The request's spelling still names the opened folder; the spelling the listing read it
  // by, and hands to git, leads outside.
  it('refuses the listing under a standing substitution of a moved ancestor, though the request’s spelling still names the opened folder', async () => {
    write(inRoot('real', 'listed', 'x.log'), 'x');
    write(join(outside, 'repo', 'listed', 'x.log'), 'outside x');
    symlinkSync(inRoot('real'), inRoot('via'));
    points['after-readdir'] = () => {
      renameSync(inRoot('real'), inRoot('moved'));
      unlinkSync(inRoot('via'));
      symlinkSync(inRoot('moved'), inRoot('via'));
      symlinkSync(join(outside, 'repo'), inRoot('real'));
    };
    await expect(service().list({ appSessionId: A, path: inRoot('via', 'listed') })).rejects.toThrow(OUT);
  });
});

describe('files openExternal', () => {
  beforeEach(() => {
    write(inRoot('doc.pdf'), '%PDF-1.4\n%%EOF\n');
  });

  it('hands the OS only a regular, non-executable document or media file, and refuses everything else', async () => {
    const log = at('open.log');
    const files = service({ env: { MAWS_E2E: '1', MAWS_E2E_OPEN_LOG: log } });
    write(inRoot('tool.py'), 'print("hi")\n'); // not a document kind: an installed launcher could run it
    write(inRoot('archive.zip'), 'PK');
    write(inRoot('data.bin'), Buffer.from([1, 0, 2]));
    write(inRoot('run.sh'), '#!/bin/sh\necho hi\n');
    write(inRoot('script.command'), 'echo hi\n');
    write(inRoot('legacy.doc'), 'x'); // legacy Office: macros, and no quarantine attribute for Office's block to act on
    write(inRoot('movie.mp4'), 'x');
    fs.chmodSync(inRoot('movie.mp4'), 0o755); // an allowed kind with an execute bit is still refused
    mkdirSync(inRoot('Bundle.pdf')); // an allowed name on a directory is still refused
    for (const name of ['tool.py', 'archive.zip', 'data.bin', 'run.sh', 'script.command', 'movie.mp4', 'Bundle.pdf', 'legacy.doc']) {
      await expect(files.openExternal(A, inRoot(name), null)).rejects.toThrow(new Error(`not opened outside MAWS: ${inRoot(name)}`));
    }
    expect(fs.existsSync(log)).toBe(false); // nothing was handed to the OS
    const open = ['doc.pdf', 'page.html', 'clip.mp4', 'report.DOCX', 'server.log'];
    for (const name of open) {
      write(inRoot(name), 'x');
      expect(await files.openExternal(A, inRoot(name), null)).toEqual({ opened: true, message: null });
    }
    expect(readFileSync(log, 'utf8')).toBe(open.map((name) => `${inRoot(name)}\n`).join(''));
  });

  it('opens the checked realpath through the client port and relays its reason', async () => {
    const openPath = vi.fn<(path: string) => Promise<string>>(async () => '');
    const files = service({ port: portOf({ openPath }), env: {} });
    expect(await files.openExternal(A, inRoot('doc.pdf'), null)).toEqual({ opened: true, message: null });
    expect(openPath).toHaveBeenCalledWith(inRoot('doc.pdf'));
    openPath.mockResolvedValueOnce('No application knows how to open this file');
    expect(await files.openExternal(A, inRoot('doc.pdf'), null)).toEqual({ opened: false, message: 'No application knows how to open this file' });
  });
});

// E5 M1: `files.write`, the hash-checked save through the open-first boundary, and the hash `files.read` answers when
// asked (E5 execution document, Interfaces "The write" and "`files.write` and the read hash").
describe('files service write', () => {
  const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
  const ORIGINAL = 'export const a = 1;\n';
  const file = () => inRoot('src', 'a.ts');
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => (resolve = r));
    return { promise, resolve };
  }

  it('writes in place over a matching hash, answers the written bytes’ hash, and chains on each answer', async () => {
    const files = service();
    const first = await files.write({ appSessionId: A, path: file(), content: 'export const a = 2;\n', expectedHash: sha(ORIGINAL) });
    expect(first).toEqual({ status: 'ok', hash: sha('export const a = 2;\n') });
    expect(readFileSync(file(), 'utf8')).toBe('export const a = 2;\n');
    // shorter than what it replaces: the file is exactly the new bytes
    const second = await files.write({ appSessionId: A, path: file(), content: 'ü€\n', expectedHash: first.hash });
    expect(second).toEqual({ status: 'ok', hash: sha(Buffer.from('ü€\n', 'utf8')) });
    expect(readFileSync(file())).toEqual(Buffer.from('ü€\n', 'utf8'));
    const third = await files.write({ appSessionId: A, path: file(), content: '', expectedHash: second.hash });
    expect(third).toEqual({ status: 'ok', hash: sha('') });
    expect(statSync(file()).size).toBe(0);
    // what read hashes is what write answered
    expect((await files.read({ appSessionId: A, path: file(), hash: true })).hash).toBe(third.hash);
  });

  it('answers conflict with the current bytes’ hash and writes nothing, the mtime unchanged', async () => {
    const past = new Date('2020-01-01T00:00:00Z');
    fs.utimesSync(file(), past, past);
    const before = statSync(file()).mtimeMs;
    const answer = await service().write({ appSessionId: A, path: file(), content: 'mine\n', expectedHash: sha('a stale baseline\n') });
    expect(answer).toEqual({ status: 'conflict', hash: sha(ORIGINAL) });
    expect(readFileSync(file(), 'utf8')).toBe(ORIGINAL);
    expect(statSync(file()).mtimeMs).toBe(before);
  });

  // The second write is started by the test when the first has opened (its `after-open` point), and the first is
  // released only once the second has opened too, so both compare against the same bytes unless the service serialises.
  async function concurrently<T>(first: () => Promise<T>, second: () => Promise<T>): Promise<T[]> {
    let late: Promise<T> | undefined;
    points['after-open'] = async () => {
      const opened = deferred();
      points['after-open'] = () => opened.resolve();
      late = second();
      await opened.promise;
    };
    const early = await first();
    return [early, await late!];
  }

  it('serialises by the file’s identity: a hard-link alias written from another session waits its turn', async () => {
    linkSync(file(), inRoot('alias.ts'));
    records.set(B, record(root));
    const files = service();
    const answers = await concurrently(
      () => files.write({ appSessionId: A, path: file(), content: 'via a\n', expectedHash: sha(ORIGINAL) }),
      () => files.write({ appSessionId: B, path: inRoot('alias.ts'), content: 'via alias\n', expectedHash: sha(ORIGINAL) }),
    );
    expect(answers.map((answer) => answer.status).sort()).toEqual(['conflict', 'ok']);
  });

  it('keeps the mode, the inode and a hard link’s shared content across a write', async () => {
    chmodSync(file(), 0o644);
    linkSync(file(), inRoot('hard.ts'));
    const before = statSync(file());
    expect(await service().write({ appSessionId: A, path: file(), content: 'linked\n', expectedHash: sha(ORIGINAL) })).toMatchObject({ status: 'ok' });
    const after = statSync(file());
    expect(after.mode & 0o777).toBe(0o644);
    expect(after.ino).toBe(before.ino);
    expect(after.nlink).toBe(2);
    expect(readFileSync(inRoot('hard.ts'), 'utf8')).toBe('linked\n');
  });

  // E5 M4 (M1's review): a descriptor write may take fewer bytes than asked; the write loops until every byte is down.
  it('writes the whole content and answers its hash when each write call takes only part of what it is given', async () => {
    const write = fs.writeSync.bind(fs) as (fd: number, buffer: Buffer, offset: number, length: number, position: number) => number;
    const asked: number[] = [];
    vi.spyOn(fs, 'writeSync').mockImplementation(((fd: number, buffer: Buffer, offset: number, length: number, position: number) => {
      asked.push(length);
      return write(fd, buffer, offset, Math.min(length, 7), position); // at most seven bytes per call
    }) as never);
    const content = 'export const ünïcødé = "日本語";\n'.repeat(4);
    const answer = await service().write({ appSessionId: A, path: file(), content, expectedHash: sha(ORIGINAL) });
    expect(answer).toEqual({ status: 'ok', hash: sha(Buffer.from(content, 'utf8')) });
    expect(readFileSync(file(), 'utf8')).toBe(content);
    expect(asked.length).toBe(Math.ceil(Buffer.byteLength(content, 'utf8') / 7)); // one call per seven bytes: the loop resumed each time
  });

  // RW9 F3
  describe('whole or not at all, and nobody else’s work under it', () => {
    let journal: string;
    beforeEach(() => void (journal = at('maws-saves')));
    const kept = () => (existsSync(journal) ? fs.readdirSync(journal) : []);
    const save = (content: string, extra: Partial<FilesServiceOptions> = {}, checkout?: string) =>
      service({ journal, ...extra }).write({ appSessionId: A, path: file(), content, expectedHash: sha(ORIGINAL), ...(checkout === undefined ? {} : { checkout }) });

    it('has the old bytes and the new ones on the disk before it touches the file, for this user alone, and leaves neither behind', async () => {
      let seen: { bytes: string; mode: number } | undefined;
      points['before-write'] = () => {
        const [name] = kept();
        seen = { bytes: readFileSync(join(journal, name!), 'utf8'), mode: statSync(join(journal, name!)).mode & 0o777 };
        expect(readFileSync(file(), 'utf8')).toBe(ORIGINAL);
      };
      expect(await save('new\n')).toMatchObject({ status: 'ok' });
      expect(seen!.bytes.endsWith(`\n${ORIGINAL}new\n`)).toBe(true);
      expect(seen!.mode).toBe(0o600);
      expect(kept()).toEqual([]);
    });

    it('finds a write another program made after the compare, and leaves it', async () => {
      points['before-write'] = () => writeFileSync(file(), 'another program’s\n');
      expect(await save('mine\n')).toEqual({ status: 'conflict', hash: sha('another program’s\n') });
      expect(readFileSync(file(), 'utf8')).toBe('another program’s\n');
      // one of the same length, with its time set back
      const past = statSync(file());
      writeFileSync(file(), ORIGINAL);
      points['before-write'] = () => (writeFileSync(file(), ORIGINAL.replace('1', '7')), fs.utimesSync(file(), past.atime, past.mtime));
      expect(await save('mine\n')).toMatchObject({ status: 'conflict' });
      expect(readFileSync(file(), 'utf8')).toBe(ORIGINAL.replace('1', '7'));
      expect(kept()).toEqual([]);
    });

    const renamedOver = () => {
      renameSync(file(), inRoot('kept-by-editor.ts'));
      writeFileSync(file(), 'renamed over\n');
    };
    it.each(['before-write', 'after-write'] as const)('says a file renamed over the path (%s) is a conflict with what stands there, and the file moved away holds what it held', async (point) => {
      points[point] = renamedOver;
      expect(await save('mine\n')).toEqual({ status: 'conflict', hash: sha('renamed over\n') });
      expect(readFileSync(file(), 'utf8')).toBe('renamed over\n');
      expect(readFileSync(inRoot('kept-by-editor.ts'), 'utf8')).toBe(ORIGINAL);
      expect(kept()).toEqual([]);
    });

    it.each([false, true])('puts the old bytes back when the write fails in the middle, as the file is next read when it can’t at once (%s)', async (stuck) => {
      const write = fs.writeSync.bind(fs) as (fd: number, buffer: Buffer, offset: number, length: number, position: number) => number;
      let calls = 0;
      vi.spyOn(fs, 'writeSync').mockImplementation(((fd: number, buffer: Buffer, offset: number, length: number, position: number) => {
        calls += 1;
        if (calls === 1) return write(fd, buffer, offset, 3, position);
        if (calls === 2 || (calls === 3 && stuck)) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
        return write(fd, buffer, offset, length, position);
      }) as never);
      const files = service({ journal });
      await expect(files.write({ appSessionId: A, path: file(), content: 'a much longer text than the one before\n', expectedHash: sha(ORIGINAL) })).rejects.toThrow('ENOSPC');
      if (stuck) expect(readFileSync(file(), 'utf8')).not.toBe(ORIGINAL);
      expect((await files.read({ appSessionId: A, path: file() })).content).toBe(ORIGINAL);
      expect(kept()).toEqual([]);
    });

    it('leaves what another program wrote while the failed write was on its way to the disk', async () => {
      const write = fs.writeSync.bind(fs) as (fd: number, buffer: Buffer, offset: number, length: number, position: number) => number;
      vi.spyOn(fs, 'writeSync').mockImplementationOnce(((fd: number, buffer: Buffer, offset: number, length: number, position: number) => {
        write(fd, buffer, offset, 3, position);
        writeFileSync(file(), 'another program’s\n');
        throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
      }) as never);
      await expect(save('a much longer text than the one before\n')).rejects.toThrow('EIO');
      expect(readFileSync(file(), 'utf8')).toBe('another program’s\n');
      expect(kept()).toEqual([]);
    });

    it('writes nothing where the save can’t be written down first', async () => {
      writeFileSync(journal, 'a file where the folder should be');
      await expect(save('mine\n')).rejects.toThrow();
      expect(readFileSync(file(), 'utf8')).toBe(ORIGINAL);
    });

    it('refuses a save into another checkout at the same path, and takes one from the checkout it was read in', async () => {
      mkdirSync(inRoot('.git'));
      const { checkout } = await service().read({ appSessionId: A, path: file(), hash: true });
      renameSync(root, `${root}.away`);
      fs.cpSync(`${root}.away`, root, { recursive: true });
      await expect(save('mine\n', {}, checkout)).rejects.toThrow(new Error(FILES_MOVED));
      expect(readFileSync(file(), 'utf8')).toBe(ORIGINAL);
      rmSync(root, { recursive: true });
      renameSync(`${root}.away`, root);
      expect(await save('mine\n', {}, checkout)).toMatchObject({ status: 'ok' });
    });

    it.each(['after-open', 'after-checkout'] as const)('gives a read’s text and its checkout’s word of one checkout, when a copy is put in its place (%s)', async (point) => {
      mkdirSync(inRoot('.git'));
      const files = service();
      const before = (await files.read({ appSessionId: A, path: file(), hash: true })).checkout;
      points[point] = () => {
        delete points[point];
        renameSync(root, `${root}.away`);
        fs.cpSync(`${root}.away`, root, { recursive: true });
        writeFileSync(file(), 'the copy’s\n');
      };
      const now = await files.read({ appSessionId: A, path: file(), hash: true }).catch((error: Error) => error);
      // refused, as any swap at the open is; or the copy's text with the copy's word
      if (!(now instanceof Error)) expect([now.content, now.checkout === before]).toEqual(['the copy’s\n', false]);
      const later = await files.read({ appSessionId: A, path: file(), hash: true });
      expect([later.content, later.checkout === before]).toEqual(['the copy’s\n', false]);
      rmSync(`${root}.away`, { recursive: true });
    });

    it('says one checkout for a file read under its top and under a folder in it, and another for a repository inside', async () => {
      mkdirSync(inRoot('.git'));
      mkdirSync(inRoot('src', 'sub', '.git'), { recursive: true });
      writeFileSync(inRoot('src', 'sub', 'b.ts'), '');
      records.set(B, record(inRoot('src')));
      const files = service();
      const word = async (session: AppSessionId, path: string) => (await files.read({ appSessionId: session, path })).checkout;
      expect(await word(A, file())).toMatch(/^[\w-]{43}$/);
      expect(await word(B, file())).toBe(await word(A, file()));
      expect(await word(A, inRoot('src', 'sub', 'b.ts'))).not.toBe(await word(A, file()));
    });

    it('says another word for the file a link on the path leads to since, in the same checkout', async () => {
      mkdirSync(inRoot('.git'));
      for (const version of ['v1', 'v2']) {
        mkdirSync(inRoot(version));
        writeFileSync(inRoot(version, 'a.txt'), 'same\n');
      }
      const path = inRoot('now', 'a.txt');
      fs.symlinkSync(inRoot('v1'), inRoot('now'));
      const { checkout } = await service().read({ appSessionId: A, path, hash: true });
      rmSync(inRoot('now'));
      fs.symlinkSync(inRoot('v2'), inRoot('now'));
      await expect(service({ journal }).write({ appSessionId: A, path, content: 'mine\n', expectedHash: sha('same\n'), checkout: checkout! })).rejects.toThrow(new Error(FILES_MOVED));
      expect(readFileSync(inRoot('v2', 'a.txt'), 'utf8')).toBe('same\n');
    });

    it('says one version for every page of an unchanged file, and another once it changed', async () => {
      const files = service();
      const page = async (offset: number) => (await files.read({ appSessionId: A, path: file(), offset, length: 4 })).version;
      const first = await page(0);
      expect(await page(4)).toBe(first);
      appendFileSync(file(), 'more\n');
      expect(await page(8)).not.toBe(first);
    });
  });

  it('never creates a file: a missing in-root name, or one removed before the open, answers not found and nothing appears', async () => {
    const files = service();
    await expect(files.write({ appSessionId: A, path: inRoot('src', 'new.ts'), content: 'x', expectedHash: sha('') })).rejects.toThrow(new Error(`not found: ${inRoot('src', 'new.ts')}`));
    expect(fs.existsSync(inRoot('src', 'new.ts'))).toBe(false);
    points['before-open'] = () => unlinkSync(file());
    await expect(files.write({ appSessionId: A, path: file(), content: 'x', expectedHash: sha(ORIGINAL) })).rejects.toThrow(new Error(`not found: ${file()}`));
    expect(fs.existsSync(file())).toBe(false);
  });

  it('answers not writable for a file the user cannot write, and leaves it alone', async () => {
    chmodSync(file(), 0o444);
    await expect(service().write({ appSessionId: A, path: file(), content: 'x', expectedHash: sha(ORIGINAL) })).rejects.toThrow(new Error(`not writable: ${file()}`));
    expect(readFileSync(file(), 'utf8')).toBe(ORIGINAL);
  });

  describe('the boundary: each refusal writes nothing', () => {
    const attempt = (path: string, content = 'pwned\n') => service().write({ appSessionId: A, path, content, expectedHash: sha(ORIGINAL) });

    it('refuses a path outside the roots, a `..`, a path not already normal, and a look-alike sibling', async () => {
      await expect(attempt(join(outside, 'secret.txt'))).rejects.toThrow(new Error(OUT));
      await expect(attempt(`${root}/../outside/secret.txt`)).rejects.toThrow(new Error(OUT));
      await expect(attempt(`${root}/src/../src/a.ts`)).rejects.toThrow(new Error(OUT));
      await expect(attempt(at('root2', 'x.txt'))).rejects.toThrow(new Error(OUT));
      expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('secret');
      expect(readFileSync(at('root2', 'x.txt'), 'utf8')).toBe('look-alike');
      expect(readFileSync(file(), 'utf8')).toBe(ORIGINAL);
    });

    it('refuses a final component replaced by an outside link at before-open', async () => {
      points['before-open'] = () => {
        unlinkSync(file());
        symlinkSync(join(outside, 'secret.txt'), file());
      };
      await expect(attempt(file())).rejects.toThrow(new Error(OUT));
      expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('secret');
    });

    // macOS: the kernel honours O_NOFOLLOW_ANY (0x20000000, macOS 11 and later; another kernel ignores the bit).
    it.skipIf(process.platform !== 'darwin')('refuses an ancestor swapped to an outside link at before-open (ELOOP), writing nothing outside', async () => {
      points['before-open'] = () => swapToLink(inRoot('src'), join(outside, 'src'));
      const open = vi.spyOn(fs.promises, 'open');
      await expect(attempt(file())).rejects.toThrow(new Error(OUT));
      await expect(open.mock.results[0].value).rejects.toMatchObject({ code: 'ELOOP' });
      expect(readFileSync(join(outside, 'src', 'a.ts'), 'utf8')).toBe('outside secret a');
    });
  });

  describe('the caps', () => {
    it('answers content too large for content past the cap in UTF-8 bytes, before any open', async () => {
      const open = vi.spyOn(fs.promises, 'open');
      const content = 'é'.repeat(FILES_WRITE_MAX_BYTES / 2 + 1); // within the cap in characters, past it in bytes
      await expect(service().write({ appSessionId: A, path: file(), content, expectedHash: sha(ORIGINAL) })).rejects.toThrow(new Error('content too large'));
      expect(open).not.toHaveBeenCalled();
      expect(readFileSync(file(), 'utf8')).toBe(ORIGINAL);
    });

    it('answers too large to edit for a file past the cap, and for one grown past it after the open', async () => {
      write(inRoot('big.log'), '');
      truncateSync(inRoot('big.log'), FILES_WRITE_MAX_BYTES + 1); // sparse: its size is what is judged
      const files = service();
      await expect(files.write({ appSessionId: A, path: inRoot('big.log'), content: 'x', expectedHash: sha('') })).rejects.toThrow(new Error(`too large to edit: ${inRoot('big.log')}`));
      expect(statSync(inRoot('big.log')).size).toBe(FILES_WRITE_MAX_BYTES + 1);
      points['after-open'] = () => truncateSync(file(), ORIGINAL.length + FILES_WRITE_MAX_BYTES);
      await expect(files.write({ appSessionId: A, path: file(), content: 'x', expectedHash: sha(ORIGINAL) })).rejects.toThrow(new Error(`too large to edit: ${file()}`));
      expect(statSync(file()).size).toBe(ORIGINAL.length + FILES_WRITE_MAX_BYTES);
      // the failure inside the file's critical section left it: the next write of the same file is not held behind it
      writeFileSync(file(), ORIGINAL);
      expect(await within(files.write({ appSessionId: A, path: file(), content: 'after\n', expectedHash: sha(ORIGINAL) }), 5000)).toEqual({ status: 'ok', hash: sha('after\n') });
    });
  });

  describe('the read hash', () => {
    it('answers null when not asked, and the whole file’s hash when asked, text or base64', async () => {
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
      write(inRoot('dot.png'), png);
      const files = service();
      expect((await files.read({ appSessionId: A, path: file() })).hash).toBeNull();
      expect((await files.read({ appSessionId: A, path: file(), hash: false })).hash).toBeNull();
      expect(await files.read({ appSessionId: A, path: file(), hash: true })).toMatchObject({
        encoding: 'utf8', content: ORIGINAL, bytes: ORIGINAL.length, offset: 0, length: ORIGINAL.length, truncated: false, mime: 'text/x-typescript', hash: sha(ORIGINAL), utf8: true,
      });
      // a chunk answers the whole file's hash, not its own
      expect(await files.read({ appSessionId: A, path: file(), offset: 7, length: 5, hash: true })).toMatchObject({ content: 'const', hash: sha(ORIGINAL) });
      expect(await files.read({ appSessionId: A, path: inRoot('dot.png'), hash: true })).toMatchObject({ encoding: 'base64', content: png.toString('base64'), hash: sha(png) });
    });

    it('answers null for a file past the cap: a head is never edited', async () => {
      write(inRoot('past.log'), '');
      truncateSync(inRoot('past.log'), FILES_READ_MAX_LENGTH + 1);
      expect(await service().read({ appSessionId: A, path: inRoot('past.log'), hash: true })).toMatchObject({ hash: null, utf8: null, bytes: FILES_READ_MAX_LENGTH + 1, length: MiB, truncated: true });
    });

    it('answers whether the hashed bytes are valid UTF-8, a truncated multi-byte sequence included; null when not hashed', async () => {
      // `f0 9f 92` is a 4-byte sequence cut short: a lenient decode gives U+FFFD, also 3 bytes, so a byte-length comparison
      // would pass it, and a save would write `ef bf bd` over the original bytes.
      const truncated = Buffer.from([0x61, 0xf0, 0x9f, 0x92, 0x0a]);
      const valid = Buffer.from('café € 💡\n', 'utf8');
      write(inRoot('cut.txt'), truncated);
      write(inRoot('multi.txt'), valid);
      const files = service();
      const cut = await files.read({ appSessionId: A, path: inRoot('cut.txt'), hash: true });
      expect(cut).toMatchObject({ encoding: 'utf8', bytes: truncated.length, hash: sha(truncated), utf8: false });
      expect(Buffer.byteLength(cut.content, 'utf8')).toBe(truncated.length); // the length test the flag replaces
      expect(await files.read({ appSessionId: A, path: inRoot('multi.txt'), hash: true })).toMatchObject({ content: valid.toString('utf8'), hash: sha(valid), utf8: true });
      // a chunk answers the whole file's validity, not its own
      expect(await files.read({ appSessionId: A, path: inRoot('cut.txt'), offset: 0, length: 1, hash: true })).toMatchObject({ content: 'a', utf8: false });
      expect((await files.read({ appSessionId: A, path: inRoot('multi.txt') })).utf8).toBeNull();
    });

    it('answers the bytes it hashed when the file grows after the fstat: one read of the descriptor, not two', async () => {
      points['after-open'] = () => appendFileSync(file(), 'export const b = 2;\n');
      const grown = `${ORIGINAL}export const b = 2;\n`;
      expect(await service().read({ appSessionId: A, path: file(), hash: true })).toMatchObject({
        content: grown, bytes: grown.length, length: grown.length, truncated: false, hash: sha(grown),
      });
    });
  });
});

// UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, M2; Interfaces §B): `raw`, the bytes of
// exactly the range asked as base64, never decoded and never re-cut, with the identity of the version they are of; for a
// caller on this machine alone.
describe('files service raw read', () => {
  it('a raw range that begins and ends inside a multi-byte character is answered as asked, where the plain read moves its end', async () => {
    const text = Buffer.from('ab€€cd', 'utf8'); // a b E2 82 AC E2 82 AC c d
    write(inRoot('euros.txt'), text);
    const files = service();
    // from the second byte of the first € to the first byte of the second
    expect(await files.read({ appSessionId: A, path: inRoot('euros.txt'), offset: 3, length: 3 })).toMatchObject({ offset: 3, length: 2 });
    const raw = await files.read({ appSessionId: A, path: inRoot('euros.txt'), offset: 3, length: 3, raw: true });
    expect(raw).toMatchObject({ encoding: 'base64', offset: 3, length: 3, truncated: true, bytes: text.length });
    expect(bytesOf(raw).equals(text.subarray(3, 6))).toBe(true);
  });

  it('a replacement of the same size between two ranges answers another identity: by a rename over the file, and by a write into it', async () => {
    write(inRoot('page.bin'), Buffer.alloc(64, 0x61));
    const files = service();
    const read = (offset: number) => files.read({ appSessionId: A, path: inRoot('page.bin'), offset, length: 32, raw: true });
    const first = await read(0);
    expect(first.identity).toEqual(expect.any(String));
    write(at('replacement.bin'), Buffer.alloc(64, 0x62));
    renameSync(at('replacement.bin'), inRoot('page.bin')); // another file of the same size, put in its place
    const renamed = await read(32);
    expect(renamed.identity).toEqual(expect.any(String));
    expect(renamed.identity).not.toBe(first.identity);
    expect(bytesOf(renamed).equals(Buffer.alloc(32, 0x62))).toBe(true);
    pastChangeTime(inRoot('page.bin'));
    writeFileSync(inRoot('page.bin'), Buffer.alloc(64, 0x63)); // the same inode, the same size, other bytes
    const written = await read(32);
    expect(written.identity).toEqual(expect.any(String));
    expect(written.identity).not.toBe(renamed.identity);
    expect(bytesOf(written).equals(Buffer.alloc(32, 0x63))).toBe(true);
  });

  it('a raw read answers the identity, and two reads of an unchanged file answer the same one', async () => {
    write(inRoot('ten.txt'), Buffer.from('0123456789'));
    const files = service();
    const first = await files.read({ appSessionId: A, path: inRoot('ten.txt'), length: 4, raw: true });
    expect(first.identity).toBe(identityAt(inRoot('ten.txt')));
    const second = await files.read({ appSessionId: A, path: inRoot('ten.txt'), offset: 4, length: 4, raw: true });
    expect(second.identity).toBe(first.identity);
    expect(bytesOf(second)).toEqual(Buffer.from('4567'));
  });

  it('a remote caller’s raw is passed over: the answer equals the plain read’s and carries no identity', async () => {
    write(inRoot('euros.txt'), 'ab€€cd\r\n');
    const files = service();
    for (const [offset, length] of [[0, 3], [3, 3], [0, 100]]) {
      const plain = await files.read({ appSessionId: A, path: inRoot('euros.txt'), offset, length }, UNCLAIMED);
      const raw = await files.read({ appSessionId: A, path: inRoot('euros.txt'), offset, length, raw: true }, UNCLAIMED);
      expect(raw, `${offset} ${length}`).toStrictEqual(plain);
      expect(raw).not.toHaveProperty('identity');
    }
  });

  it('a raw read whose file changed while it was read is refused', async () => {
    // and so is one that also asks the hash, whose bytes come from one read of the whole file
    for (const hash of [false, true]) {
      write(inRoot('page.bin'), Buffer.alloc(64, 0x61));
      points['after-read'] = (path) => {
        pastChangeTime(path);
        writeFileSync(path, Buffer.alloc(64, 0x62)); // in place: the descriptor's file, the same size
      };
      await expect(service().read({ appSessionId: A, path: inRoot('page.bin'), length: 32, raw: true, hash }), `hash ${hash}`).rejects.toThrow(new Error(`changed while reading: ${inRoot('page.bin')}`));
      expect(points['after-read'], `hash ${hash}`).toBeUndefined(); // the point was reached
    }
    // the point is a raw read's alone: a plain read never reaches it
    points['after-read'] = () => {
      throw new Error('a plain read reached after-read');
    };
    await expect(service().read({ appSessionId: A, path: inRoot('page.bin'), length: 32 })).resolves.toMatchObject({ length: 32 });
  });
});

// E1 start: a delivered file's Reveal in Finder (E1 residue 8)
describe('files reveal', () => {
  beforeEach(() => {
    write(inRoot('hello.txt'), 'HELLO_E1');
    write(inRoot('tool.py'), 'print("hi")\n');
    write(inRoot('run.sh'), '#!/bin/sh\n');
    fs.chmodSync(inRoot('run.sh'), 0o755);
  });

  it('shows any regular file in the roots, whatever its kind, since revealing runs nothing', async () => {
    const showItemInFolder = vi.fn<(path: string) => void>();
    const files = service({ port: portOf({ showItemInFolder }), env: {} });
    for (const name of ['hello.txt', 'tool.py', 'run.sh']) expect(await files.reveal(A, inRoot(name), null)).toEqual({ revealed: true, message: null });
    expect(showItemInFolder.mock.calls.map(([path]) => path)).toEqual([inRoot('hello.txt'), inRoot('tool.py'), inRoot('run.sh')]);
  });

  it('answers revealed: false with the boundary\'s message for a path outside, a symlink, a directory or a missing file', async () => {
    const showItemInFolder = vi.fn<(path: string) => void>();
    const files = service({ port: portOf({ showItemInFolder }), env: {} });
    symlinkSync(join(outside, 'secret.txt'), inRoot('leak'));
    mkdirSync(inRoot('dir'));
    expect(await files.reveal(A, join(outside, 'secret.txt'), null)).toEqual({ revealed: false, message: OUT });
    expect(await files.reveal(A, inRoot('leak'), null)).toEqual({ revealed: false, message: OUT });
    expect(await files.reveal(A, inRoot('dir'), null)).toEqual({ revealed: false, message: `not a file: ${inRoot('dir')}` });
    expect(await files.reveal(A, inRoot('gone.txt'), null)).toEqual({ revealed: false, message: `not found: ${inRoot('gone.txt')}` });
    expect(await files.reveal(B, inRoot('hello.txt'), null)).toEqual({ revealed: false, message: 'unknown app session: B' });
    expect(showItemInFolder).not.toHaveBeenCalled();
  });
});
// E1 end
// E2 start: a delivered file outside the session's directories (E2 execution document, Design §3, Decision Log 17 and
// 18): the reader's admission lets `read`, `openExternal` and `reveal` reach exactly the file a record names; `write`,
// `list` and `watch` keep the roots.
describe('files admission of delivered files', () => {
  let delivered: string;
  let admitted: ReturnType<typeof vi.fn<(appSessionId: AppSessionId, real: string) => Promise<boolean>>>;
  beforeEach(() => {
    delivered = join(outside, 'report.pdf');
    write(delivered, '%PDF-1.4\n%%EOF\n');
    write(join(outside, 'notes.md'), '# delivered notes\n');
    admitted = vi.fn(async (appSessionId: AppSessionId, real: string) => appSessionId === A && (real === delivered || real === join(outside, 'notes.md')));
  });

  it('reads, opens outside and reveals a file the session’s records name, by its realpath', async () => {
    const log = at('open.log');
    const files = service({ admitted, env: { MAWS_E2E: '1', MAWS_E2E_OPEN_LOG: log } });
    expect((await files.read({ appSessionId: A, path: join(outside, 'notes.md') })).content).toBe('# delivered notes\n');
    expect(await files.openExternal(A, delivered, null)).toEqual({ opened: true, message: null });
    expect(await files.reveal(A, delivered, null)).toEqual({ revealed: true, message: null });
    expect(readFileSync(log, 'utf8')).toBe(`${delivered}\nreveal ${delivered}\n`);
    expect(admitted).toHaveBeenCalledWith(A, delivered);
  });

  it('never writes, lists or watches it, nor its directory', async () => {
    const files = service({ admitted, env: {} });
    const { hash } = await files.read({ appSessionId: A, path: join(outside, 'notes.md'), hash: true });
    await expect(files.write({ appSessionId: A, path: join(outside, 'notes.md'), content: 'changed', expectedHash: hash! })).rejects.toThrow(OUT);
    expect(readFileSync(join(outside, 'notes.md'), 'utf8')).toBe('# delivered notes\n');
    await expect(files.list({ appSessionId: A, path: outside })).rejects.toThrow(OUT);
    await expect(files.watch(A, outside, 'p1')).rejects.toThrow(OUT);
    await expect(files.read({ appSessionId: A, path: join(outside, 'secret.txt') })).rejects.toThrow(OUT); // a sibling it does not name
  });
});
// E2 end

// UX wave U6c (docs/doperpowers/plans/2026-11-12-ux-wave-U6c-linked-file.md, M2; Interfaces §C): a file outside the
// session's directories that the session's own transcript links, read (and opened outside) read-only for a request of
// this machine that carries `named`. What the transcript names is the search's (named.test.ts); here it is given.
describe('files admission of named files', () => {
  const naming = (...paths: string[]) => vi.fn(async (_appSessionId: AppSessionId, path: string): Promise<Naming> => (paths.includes(path) ? 'counted' : false));
  const out = (...parts: string[]) => join(outside, ...parts);

  beforeEach(() => {
    write(out('notes.txt'), 'outside notes\n');
    write(out('report.pdf'), '%PDF-1.4\n%%EOF\n');
    write(out('unnamed.txt'), 'not linked\n');
  });

  // Decision Log 14(b): a session none of whose folders resolve still reads a file its transcript links, and nothing else
  it('admits a named file for a session whose folders no longer resolve, and nothing else at that point', async () => {
    records.set(A, record(at('gone-repo'), [], at('gone-worktree')));
    const named = naming(out('notes.txt'));
    const files = service({ named, env: {} });
    const open = vi.spyOn(fs.promises, 'open');
    expect(await files.read({ appSessionId: A, path: out('notes.txt'), named: true })).toMatchObject({ content: 'outside notes\n', named: true });
    named.mockClear();
    await expect(files.read({ appSessionId: A, path: out('notes.txt'), named: true }, UNCLAIMED)).rejects.toThrow(new Error(OUT));
    await expect(files.read({ appSessionId: A, path: out('notes.txt') })).rejects.toThrow(new Error(OUT));
    expect(named, 'neither a remote caller nor a request without the key reaches the transcript').not.toHaveBeenCalled();
    await expect(files.read({ appSessionId: A, path: out('unnamed.txt'), named: true })).rejects.toThrow(new Error(OUT));
    expect(open.mock.calls.map(([path]) => path)).toEqual([out('notes.txt')]);
  });

  it('opens outside a named document of an allowed kind, and keeps openExternal’s own refusals for it', async () => {
    write(out('run.sh'), '#!/bin/sh\necho hi\n');
    fs.chmodSync(out('run.sh'), 0o755);
    const log = at('open.log');
    const files = service({ named: naming(out('report.pdf'), out('run.sh')), env: { MAWS_E2E: '1', MAWS_E2E_OPEN_LOG: log } });
    await expect(files.openExternal(A, out('report.pdf'), null)).rejects.toThrow(OUT); // no key: today's refusal
    expect(await files.openExternal(A, out('report.pdf'), null, { named: true })).toEqual({ opened: true, message: null });
    await expect(files.openExternal(A, out('run.sh'), null, { named: true })).rejects.toThrow(new Error(`not opened outside MAWS: ${out('run.sh')}`));
    await expect(files.openExternal(A, out('unnamed.txt'), null, { named: true })).rejects.toThrow(OUT);
    expect(readFileSync(log, 'utf8')).toBe(`${out('report.pdf')}\n`);
  });

  it('answers not found for a named path that is gone and not a regular file for a named directory; the refusal for an unnamed one', async () => {
    mkdirSync(out('folder'));
    const files = service({ named: naming(out('gone.txt'), out('folder'), out('missing', 'deeper.txt')), env: {} });
    await expect(files.read({ appSessionId: A, path: out('gone.txt'), named: true })).rejects.toThrow(new Error(`not found: ${out('gone.txt')}`));
    await expect(files.read({ appSessionId: A, path: join(outside, 'missing', 'deeper.txt'), named: true })).rejects.toThrow(new Error(`not found: ${join(outside, 'missing', 'deeper.txt')}`));
    await expect(files.read({ appSessionId: A, path: out('folder'), named: true })).rejects.toThrow(new Error(`not a regular file: ${out('folder')}`));
    await expect(files.read({ appSessionId: A, path: out('also-gone.txt'), named: true })).rejects.toThrow(new Error(OUT));
    await expect(files.read({ appSessionId: A, path: out('gone.txt') })).rejects.toThrow(new Error(OUT)); // no key
  });
});

// UX wave U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, "The write rule", M1, §B; S1 to
// S13): a file outside the session's directories is saved by `files.writeOutside` when the daemon holds, itself,
// evidence that admits it for that session (the transcript names it by a counted form, the person chose it, the
// session's agent sent it), the path still resolves to the real path the save names, the content is what was shown,
// and the file is not MAWS's own. What a transcript names, what an agent sent and what the Library holds are given here
// (named.test.ts, the library's store.test.ts and admission.test.ts prove them, spine-root.test.ts their composition);
// the grants and the link records are real files, MAWS's own folders scratch folders. A refusal is asserted with the
// bytes read back.
describe('files saves outside the folders', () => {
  const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
  let naming: Map<AppSessionId, Record<string, Naming>>; // what each session's transcript names, by the path as written
  let sentBy: Map<AppSessionId, string[]>; // what its agent sent
  let library: Map<AppSessionId, string[]>; // what any record of the Library admits for it
  let profile: string;
  let grantsFile: string;
  let grants: FileGrants;
  let told: string[];
  let asked: { transcript: AppSessionId[]; grants: number; sent: number; library: number };
  let logged: string[];
  const counted = (...paths: string[]): Record<string, Naming> => Object.fromEntries(paths.map((path) => [path, 'counted' as const]));
  const link = (path: string) => `See [the file](${path}).`;
  const out = (...parts: string[]) => join(outside, ...parts);
  const daemonExec = () => at('Apps', 'MAWS.app', 'Contents', 'MacOS', 'MAWS');
  const openGrants = () => openFileGrants(grantsFile, { known: (id) => records.has(id), log: (line) => logged.push(line) });
  // The service as the daemon composes it (spine-root.ts), each evidence asked through a counting spy
  function outsideOptions(extra: Partial<FilesServiceOptions> = {}): Partial<FilesServiceOptions> {
    return {
      // the transcript is located at once, which gives a follow its place back as the search does (`named`'s `located`)
      named: async (id, path, _signal, located) => (located?.(), asked.transcript.push(id), naming.get(id)?.[path] ?? false),
      grants: { add: (id, real) => grants.add(id, real), has: (id, real) => ((asked.grants += 1), grants.has(id, real)) },
      sent: async (id, real) => ((asked.sent += 1), sentBy.get(id)?.includes(real) ?? false),
      admitted: async (id, real) => ((asked.library += 1), library.get(id)?.includes(real) ?? false),
      own: ownFolders(profile, daemonExec(), () => told),
      env: { MAWS_E2E: '1', MAWS_E2E_OPEN_LOG: at('open.log') },
      ...extra,
    };
  }
  const outsideService = (extra: Partial<FilesServiceOptions> = {}) => service(outsideOptions(extra));
  type Files = ReturnType<typeof outsideService>;
  // A read as the window makes one (with the key and the hash), and the save of what it showed
  const shown = (files: Files, appSessionId: AppSessionId, path: string, extra: object = {}) => files.read({ appSessionId, path, named: true, hash: true, ...extra });
  async function saveShown(files: Files, appSessionId: AppSessionId, path: string, content: string) {
    const read = await shown(files, appSessionId, path);
    return files.writeOutside({ appSessionId, path, content, expectedHash: read.hash!, real: read.outside?.real ?? '' });
  }
  const nothingAsked = () => expect({ transcript: asked.transcript, grants: asked.grants, sent: asked.sent, library: asked.library }).toEqual({ transcript: [], grants: 0, sent: 0, library: 0 });

  beforeEach(() => {
    naming = new Map();
    sentBy = new Map();
    library = new Map();
    profile = at('profile');
    mkdirSync(join(profile, 'sessions'), { recursive: true });
    grantsFile = join(profile, 'sessions', 'file-grants.json');
    logged = [];
    grants = openGrants();
    told = [];
    asked = { transcript: [], grants: 0, sent: 0, library: 0 };
    for (const name of ['named.txt', 'chosen.txt', 'sent.txt', 'added.txt', 'unnamed.txt', 'result.txt']) write(out(name), `${name} as it was\n`);
    write(join(profile, 'settings.json'), '{ "theme": "light" }\n');
    write(at('Apps', 'MAWS.app', 'Contents', 'Resources', 'app.txt'), 'the daemon’s bundle\n');
    write(daemonExec(), '');
    write(at('Dev', 'MAWS Dev.app', 'Contents', 'Resources', 'dev.txt'), 'an attached app’s bundle\n');
  });
  afterEach(() => chmodSync(join(profile, 'sessions'), 0o700));

  describe('the save (write rule, lines 1 and 4)', () => {
    it('writes a named, a chosen and a sent file: the bytes on disk the content sent, the answer its hash', async () => {
      naming.set(A, counted(out('named.txt')));
      sentBy.set(A, [out('sent.txt')]);
      const files = outsideService();
      expect(await files.grant(A, out('chosen.txt'))).toEqual({ status: 'granted', path: out('chosen.txt') });
      for (const name of ['named.txt', 'chosen.txt', 'sent.txt']) {
        expect(await shown(files, A, out(name)), name).toMatchObject({ named: true, outside: { real: out(name), writable: true } });
        expect(await saveShown(files, A, out(name), `${name} saved\n`), name).toEqual({ status: 'ok', hash: sha(`${name} saved\n`) });
        expect(readFileSync(out(name), 'utf8'), name).toBe(`${name} saved\n`);
      }
      expect(readFileSync(out('unnamed.txt'), 'utf8')).toBe('unnamed.txt as it was\n');
    });

    it('refuses a path with no evidence, one admitted only for another session by each kind, and a file only an added record points at', async () => {
      records.set(B, record(root));
      naming.set(B, counted(out('named.txt')));
      sentBy.set(B, [out('sent.txt')]);
      library.set(A, [out('added.txt')]);
      const files = outsideService();
      await files.grant(B, out('chosen.txt'));
      const hashOf = (name: string) => sha(`${name} as it was\n`);
      for (const name of ['unnamed.txt', 'named.txt', 'chosen.txt', 'sent.txt', 'added.txt']) {
        await expect(files.writeOutside({ appSessionId: A, path: out(name), content: 'pwned\n', expectedHash: hashOf(name), real: out(name) }), name).rejects.toThrow(new Error(OUT));
        expect(readFileSync(out(name), 'utf8'), name).toBe(`${name} as it was\n`);
      }
      // the added file is read, read-only: the page can make that record
      expect(await shown(files, A, out('added.txt'))).toMatchObject({ named: true, outside: { real: out('added.txt'), writable: false, why: 'added' } });
    });

    it('writes a file under a root too, with the real path compared, and asks no evidence for it', async () => {
      const files = outsideService();
      const path = inRoot('README.md');
      expect(await files.writeOutside({ appSessionId: A, path, content: '# saved\n', expectedHash: sha('# readme\n'), real: path })).toEqual({ status: 'ok', hash: sha('# saved\n') });
      expect(readFileSync(path, 'utf8')).toBe('# saved\n');
      await expect(files.writeOutside({ appSessionId: A, path, content: 'x', expectedHash: sha('# saved\n'), real: inRoot('src', 'a.ts') })).rejects.toThrow(new Error(FILES_MOVED));
      expect(readFileSync(path, 'utf8')).toBe('# saved\n');
      nothingAsked();
    });

    it('keeps files.write to the folders: a named, a chosen and a sent file refused as on master, a file in the roots written', async () => {
      naming.set(A, counted(out('named.txt')));
      sentBy.set(A, [out('sent.txt')]);
      const files = outsideService();
      await files.grant(A, out('chosen.txt'));
      for (const name of ['named.txt', 'chosen.txt', 'sent.txt']) {
        await expect(files.write({ appSessionId: A, path: out(name), content: 'pwned\n', expectedHash: sha(`${name} as it was\n`) }), name).rejects.toThrow(new Error(OUT));
        expect(readFileSync(out(name), 'utf8'), name).toBe(`${name} as it was\n`);
      }
      expect(await files.write({ appSessionId: A, path: inRoot('README.md'), content: '# in the root\n', expectedHash: sha('# readme\n') })).toEqual({ status: 'ok', hash: sha('# in the root\n') });
    });

    it('refuses the save of a named file once the transcript no longer names it, and writes it after a grant of the same real path (S9)', async () => {
      naming.set(A, counted(out('named.txt')));
      const files = outsideService();
      const read = await shown(files, A, out('named.txt'));
      naming.delete(A); // the session is bound to another transcript
      const save = () => files.writeOutside({ appSessionId: A, path: out('named.txt'), content: 'saved\n', expectedHash: read.hash!, real: read.outside?.real ?? '' });
      await expect(save()).rejects.toThrow(new Error(OUT));
      expect(readFileSync(out('named.txt'), 'utf8')).toBe('named.txt as it was\n');
      await files.grant(A, out('named.txt'));
      expect(await save()).toEqual({ status: 'ok', hash: sha('saved\n') });
    });

    // Decision 22: what only a tool returned, or someone other than the person wrote, names a path for a read alone
    it('reads a path the transcript names by a result form alone, read-only, opens it outside, and never saves it by that name', async () => {
      write(out('result.pdf'), '%PDF-1.4\n%%EOF\n');
      naming.set(A, { [out('result.txt')]: 'result', [out('result.pdf')]: 'result' });
      const files = outsideService();
      expect(await shown(files, A, out('result.txt'))).toMatchObject({ content: 'result.txt as it was\n', named: true, outside: { real: out('result.txt'), writable: false, why: 'result' } });
      await expect(saveShown(files, A, out('result.txt'), 'pwned\n')).rejects.toThrow(new Error(OUT));
      expect(readFileSync(out('result.txt'), 'utf8')).toBe('result.txt as it was\n');
      expect(await files.openExternal(A, out('result.pdf'), null, { named: true })).toEqual({ opened: true, message: null });
    });
  });

  // Write rule, line 5; decision 8; A8: no write reaches MAWS's own folders, whatever admits the file
  describe('MAWS’s own folders', () => {
    const ownFiles = () => [join(profile, 'settings.json'), at('Apps', 'MAWS.app', 'Contents', 'Resources', 'app.txt'), at('Dev', 'MAWS Dev.app', 'Contents', 'Resources', 'dev.txt')];
    const original = (path: string) => readFileSync(path, 'utf8');

    it('reads a file under the profile, the daemon’s bundle and a told app’s bundle with own, and refuses it to both commands through a root that holds it', async () => {
      told = [at('Dev', 'MAWS Dev.app')];
      records.set(H, record(base)); // a chat whose folder holds the profile and both bundles
      const files = outsideService();
      for (const path of ownFiles()) {
        const before = original(path);
        const read = await files.read({ appSessionId: H, path, hash: true });
        expect(read, path).toMatchObject({ content: before, own: true });
        expect(read, path).not.toHaveProperty('named');
        await expect(files.write({ appSessionId: H, path, content: 'pwned\n', expectedHash: read.hash! }), path).rejects.toThrow(new Error(`not writable: ${path}`));
        await expect(files.writeOutside({ appSessionId: H, path, content: 'pwned\n', expectedHash: read.hash!, real: path }), path).rejects.toThrow(new Error(`not writable: ${path}`));
        expect(original(path), path).toBe(before);
      }
      expect(await files.read({ appSessionId: H, path: inRoot('README.md') })).not.toHaveProperty('own');
    });

    // Review finding 1: MAWS's own folders are compared by the real path the boundary confirms (the native realpath), so
    // a folder handed in through a link to it, or in another case than the disk's, protects what is in it
    const refusesBoth = async (files: Files, appSessionId: AppSessionId, path: string) => {
      const before = original(path);
      const read = await files.read({ appSessionId, path, hash: true });
      expect(read, path).toMatchObject({ own: true });
      const forged = JSON.stringify({ version: 1, sessions: { [A]: [{ real: out('unnamed.txt'), at: 1 }] } });
      await expect(files.write({ appSessionId, path, content: forged, expectedHash: read.hash! }), path).rejects.toThrow(new Error(`not writable: ${path}`));
      await expect(files.writeOutside({ appSessionId, path, content: forged, expectedHash: read.hash!, real: path }), path).rejects.toThrow(new Error(`not writable: ${path}`));
      expect(original(path), path).toBe(before);
    };
    const holdsOnlyTheGrantMade = () => {
      grants = openGrants(); // the daemon restarts: the store is opened again over the same file
      expect(grants.has(A, out('chosen.txt'))).toBe(true);
      expect(grants.has(A, out('unnamed.txt'))).toBe(false);
    };

    it('refuses both writes under a profile handed in through a link to it, the grants file among them, and a store opened again holds the grants it held', async () => {
      symlinkSync(profile, at('profile-alias'));
      records.set(H, record(base));
      const files = outsideService({ own: ownFolders(at('profile-alias'), at('bin', 'node'), () => []) });
      expect(await files.grant(A, out('chosen.txt'))).toEqual({ status: 'granted', path: out('chosen.txt') });
      for (const path of [grantsFile, join(profile, 'settings.json')]) await refusesBoth(files, H, path);
      holdsOnlyTheGrantMade();
    });

    // APFS ignores case: the profile and a told bundle given in another case than the disk's are the same folders
    it.skipIf(process.platform !== 'darwin')('refuses both writes under a profile and a told bundle given in another case than the disk’s, and a store opened again holds the grants it held', async () => {
      records.set(H, record(base));
      const files = outsideService({ own: ownFolders(at('PROFILE'), at('bin', 'node'), () => [at('Dev', 'maws dev.app')]) });
      expect(await files.grant(A, out('chosen.txt'))).toEqual({ status: 'granted', path: out('chosen.txt') });
      for (const path of [grantsFile, join(profile, 'settings.json'), at('Dev', 'MAWS Dev.app', 'Contents', 'Resources', 'dev.txt')]) await refusesBoth(files, H, path);
      holdsOnlyTheGrantMade();
    });
  });

  describe('the read’s answer', () => {
    it('marks named a file both added and named by a counted form, and result one both added and named only by a result', async () => {
      library.set(A, [out('named.txt'), out('result.txt')]);
      naming.set(A, { [out('named.txt')]: 'counted', [out('result.txt')]: 'result' });
      const files = outsideService();
      expect(await shown(files, A, out('named.txt'))).toMatchObject({ outside: { writable: true } });
      expect(await shown(files, A, out('result.txt'))).toMatchObject({ outside: { writable: false, why: 'result' } });
    });

    it('carries outside with the same real path on every chunk and on the hashed read, the path as given through a folder link', async () => {
      write(out('long.txt'), 'abcdefghij');
      symlinkSync(outside, at('via'));
      naming.set(A, counted(at('via', 'long.txt')));
      const files = outsideService();
      const outsideOf = { real: out('long.txt'), writable: true };
      expect(await files.read({ appSessionId: A, path: at('via', 'long.txt'), named: true, length: 4 })).toMatchObject({ content: 'abcd', named: true, outside: outsideOf });
      expect(await files.read({ appSessionId: A, path: at('via', 'long.txt'), named: true, offset: 4, length: 4 })).toMatchObject({ content: 'efgh', named: true, outside: outsideOf });
      const hashed = await files.read({ appSessionId: A, path: at('via', 'long.txt'), named: true, hash: true });
      expect(hashed).toMatchObject({ named: true, outside: outsideOf });
      expect(hashed.outside).not.toHaveProperty('why');
      expect(await files.read({ appSessionId: A, path: inRoot('README.md'), named: true })).not.toHaveProperty('outside');
    });

    it('admits a chosen file to a read the agent did not ask, and refuses one it did; a named or a sent file is admitted to both (decision 19)', async () => {
      write(out('chosen.pdf'), '%PDF-1.4\n%%EOF\n');
      naming.set(A, counted(out('named.txt')));
      sentBy.set(A, [out('sent.txt')]);
      const files = outsideService();
      await files.grant(A, out('chosen.txt'));
      await files.grant(A, out('chosen.pdf'));
      expect(await files.read({ appSessionId: A, path: out('chosen.txt'), named: true })).toMatchObject({ outside: { writable: true } });
      await expect(files.read({ appSessionId: A, path: out('chosen.txt'), named: true, agent: true })).rejects.toThrow(new Error(OUT));
      for (const name of ['named.txt', 'sent.txt']) expect(await files.read({ appSessionId: A, path: out(name), named: true, agent: true }), name).toMatchObject({ outside: { writable: true } });
      expect(await files.openExternal(A, out('chosen.pdf'), null, { named: true })).toEqual({ opened: true, message: null });
      await expect(files.openExternal(A, out('chosen.pdf'), null, { named: true, agent: true })).rejects.toThrow(new Error(OUT));
    });

    it('never lists, watches or reveals a chosen file or its folder, nor reads its neighbour', async () => {
      const files = outsideService();
      await files.grant(A, out('chosen.txt'));
      await expect(files.list({ appSessionId: A, path: outside })).rejects.toThrow(new Error(OUT));
      await expect(files.watch(A, outside, 'p1')).rejects.toThrow(new Error(OUT));
      expect(files.watching()).toEqual([]);
      expect(await files.reveal(A, out('chosen.txt'), null)).toEqual({ revealed: false, message: OUT });
      await expect(files.read({ appSessionId: A, path: out('unnamed.txt'), named: true })).rejects.toThrow(new Error(OUT));
    });

    it('answers not found for a granted path that is gone, and the refusal for one with no grant', async () => {
      const files = outsideService();
      await files.grant(A, out('chosen.txt'));
      unlinkSync(out('chosen.txt'));
      await expect(files.read({ appSessionId: A, path: out('chosen.txt'), named: true })).rejects.toThrow(new Error(`not found: ${out('chosen.txt')}`));
      await expect(files.read({ appSessionId: A, path: out('chosen.txt'), named: true, agent: true })).rejects.toThrow(new Error(OUT));
      await expect(files.read({ appSessionId: A, path: out('never.txt'), named: true })).rejects.toThrow(new Error(OUT));
    });
  });

  describe('the grant', () => {
    it('records a regular file by its real path, a link by its target’s, and refuses a directory, a package and a special file (C4)', async () => {
      mkdirSync(out('folder'));
      mkdirSync(out('Tool.app', 'Contents'), { recursive: true });
      execFileSync('mkfifo', [out('pipe')]);
      symlinkSync(out('chosen.txt'), out('alias.txt'));
      const files = outsideService();
      expect(await files.grant(A, out('alias.txt'))).toEqual({ status: 'granted', path: out('chosen.txt') });
      expect(grants.has(A, out('chosen.txt'))).toBe(true);
      expect(grants.has(A, out('alias.txt'))).toBe(false);
      for (const path of [out('folder'), out('Tool.app'), out('pipe')]) {
        expect(await files.grant(A, path), path).toEqual({ status: 'refused', reason: 'not-a-file' });
        expect(grants.has(A, path), path).toBe(false);
      }
    });
  });

  // Write rule, line 3: the save names the real path it was shown, and the daemon resolves it again and opens it with no
  // link on the way. Each swap leaves a file of the same name and the same bytes where the link leads.
  describe('a path that moved (S1 to S6)', () => {
    beforeEach(() => {
      write(at('far', 'dir', 'notes.txt'), 'same bytes\n');
      write(at('twin', 'notes.txt'), 'same bytes\n');
    });
    const far = () => at('far', 'dir', 'notes.txt');
    const bothUnchanged = () => expect([readFileSync(at('far', 'dir.away', 'notes.txt'), 'utf8'), readFileSync(at('twin', 'notes.txt'), 'utf8')]).toEqual(['same bytes\n', 'same bytes\n']);

    it('refuses with FILES_MOVED a save whose folder was swapped between the read and the save, and saves once it is back (S3)', async () => {
      naming.set(A, counted(far()));
      const files = outsideService();
      const read = await shown(files, A, far());
      expect(read.outside?.real).toBe(far());
      swapToLink(at('far', 'dir'), at('twin'));
      const save = () => files.writeOutside({ appSessionId: A, path: far(), content: 'saved\n', expectedHash: read.hash!, real: read.outside?.real ?? '' });
      await expect(save()).rejects.toThrow(new Error(FILES_MOVED));
      bothUnchanged();
      restore(at('far', 'dir'));
      expect(await save()).toEqual({ status: 'ok', hash: sha('saved\n') });
      expect(readFileSync(far(), 'utf8')).toBe('saved\n');
    });

    it('refuses with the refusal a chosen file whose folder was swapped, saying nothing of where the path leads (S3)', async () => {
      const files = outsideService();
      await files.grant(A, far());
      const read = await shown(files, A, far());
      swapToLink(at('far', 'dir'), at('twin'));
      await expect(files.writeOutside({ appSessionId: A, path: far(), content: 'pwned\n', expectedHash: read.hash!, real: read.outside?.real ?? '' })).rejects.toThrow(new Error(OUT));
      bothUnchanged();
    });

    // Review finding 2: the client's end refuses the save at every step after the search, the grant asked again included
    it('refuses a save whose client ends while the transcript is asked, though a grant is made meanwhile (S4, the second grant lookup)', async () => {
      const files = outsideService();
      const ended = new AbortController();
      let reached!: () => void;
      let release!: () => void;
      const searching = new Promise<void>((resolve) => (reached = resolve));
      const held = new Promise<void>((resolve) => (release = resolve));
      points['before-named'] = async () => {
        reached();
        await held;
      };
      const answer = files.writeOutside({ appSessionId: A, path: far(), content: 'pwned\n', expectedHash: sha('same bytes\n'), real: far() }, undefined, ended.signal);
      await searching;
      expect(await files.grant(A, far())).toEqual({ status: 'granted', path: far() });
      ended.abort();
      release();
      await expect(answer).rejects.toThrow(new Error(OUT));
      expect(readFileSync(far(), 'utf8')).toBe('same bytes\n');
    });

    it('refuses a save whose client ends after the file is opened, before its section writes (S4)', async () => {
      const files = outsideService();
      await files.grant(A, far());
      const ended = new AbortController();
      points['after-open'] = () => ended.abort();
      await expect(files.writeOutside({ appSessionId: A, path: far(), content: 'pwned\n', expectedHash: sha('same bytes\n'), real: far() }, undefined, ended.signal)).rejects.toThrow(new Error(OUT));
      expect(readFileSync(far(), 'utf8')).toBe('same bytes\n');
    });

    it('asks the grant again after the transcript answered no: a grant made while it was searched admits the read (S6)', async () => {
      const files = outsideService();
      points['before-named'] = async () => {
        expect(grants.has(A, far())).toBe(false); // the first ask of the grant missed
        await files.grant(A, far());
      };
      expect(await shown(files, A, far())).toMatchObject({ content: 'same bytes\n', named: true, outside: { real: far(), writable: true } });
    });
  });

  // UX wave U6f (docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, M1): the same rule for a
  // request from another machine under the claim `machine.op` made for one of the four outside acts, read by this
  // machine's daemon over its own evidence; below that claim, the pin's answers. The other machine's home is a folder of
  // this suite and its private folders are macOS's by the platform handed in, so no case reads a real one.
  describe('files from another machine', () => {
    const member = 'member-of-the-suite';
    const device = 'device-of-the-suite';
    const claimed = (opId = 'op-1') => ({ remote: true as const, claim: { member, device, opId } });
    const asker = endableClientRef('page:9.1');
    const unclaimed = { client: asker, remote: true as const };
    const claimedContext = (opId = 'op-1') => ({ ...unclaimed, op: { opId, opCreated: '2026-11-15T09:00:00.000Z', member, device, fingerprint: 'a'.repeat(64) } });
    const refused = { ok: false, error: { code: 'internal', message: OUT } };
    const protectedRefusal = { message: FILES_PROTECTED, ipcError: { code: 'internal', message: FILES_PROTECTED, issues: { refusal: 'protected' } } };
    let home: string;
    let logLines: string[];
    let recordsAsked: number;
    const inHome = (...parts: string[]) => join(home, ...parts);
    const secret = () => inHome('Documents', 'private.txt');
    // The service as the other machine's daemon composes it: U6e's, with the daemon user's home, macOS, and its log
    const remoteOptions = (extra: Partial<FilesServiceOptions> = {}) => outsideOptions({ home: () => home, platform: 'darwin', homes: () => [home], outsideLog: (line) => logLines.push(line), ...extra });
    const remoteService = (extra: Partial<FilesServiceOptions> = {}) => service(remoteOptions(extra));
    // The same behind its handlers, which the endpoint's dispatch reaches with `remote` and `machine.op` with its claim too
    function remoteHandlers(extra: Partial<FilesServiceOptions> = {}) {
      const bus = fakeBus();
      const files = registerFilesHandlers((id) => ((recordsAsked += 1), records.get(id) ?? null), {
        bus,
        emit: () => {},
        port: { openExternal: async () => ({ opened: true }), reveal: async () => ({ revealed: true }) },
        ...remoteOptions(extra),
      });
      services.push(files);
      return bus;
    }
    // The open of files.readOutside (the keyed read, the hash asked) and the save of what it showed, each under a claim
    const readThere = (files: Files, appSessionId: AppSessionId, path: string, opId = 'op-read', extra: object = {}) => files.read({ appSessionId, path, named: true, hash: true, ...extra }, claimed(opId));
    async function saveThere(files: Files, appSessionId: AppSessionId, path: string, content: string, opId = 'op-save', extra: object = {}) {
      const read = await readThere(files, appSessionId, path, `${opId}-read`, extra);
      return files.writeOutside({ appSessionId, path, content, expectedHash: read.hash!, real: read.outside?.real ?? path, ...extra }, claimed(opId));
    }
    const choose = (files: Files, path: string, opId = 'op-choose', extra: object = {}) => files.chooseOutside({ appSessionId: A, path, ...extra }, claimed(opId));
    const list = (files: Files, input: { path?: string; open?: true; cursor?: string } = {}, appSessionId: AppSessionId = A) => files.listOutside({ appSessionId, ...input }, claimed('op-list'));
    const names = (answer: { status: string; entries?: { name: string }[] }) => (answer.entries ?? []).map((entry) => entry.name);
    const nothingTouchedIn = (seen: readonly string[], folder: string) => expect(inside(seen, folder), `nothing inside ${folder} is touched`).toEqual([]);

    beforeEach(() => {
      home = at('home');
      logLines = [];
      recordsAsked = 0;
      write(inHome('notes.txt'), 'notes in the home\n');
      write(secret(), 'private as it was\n');
      write(inHome('Documents', 'deep', 'more.txt'), 'more as it was\n');
      mkdirSync(inHome('Desktop'));
      mkdirSync(inHome('projects', 'garden'), { recursive: true });
    });

    describe('the claimed caller', () => {
      it('reads a named, a chosen and a sent file writable and saves each: the bytes on disk the content sent', async () => {
        naming.set(A, counted(out('named.txt')));
        sentBy.set(A, [out('sent.txt')]);
        const files = remoteService();
        expect(await choose(files, out('chosen.txt'))).toEqual({ status: 'granted', path: out('chosen.txt') });
        for (const name of ['named.txt', 'chosen.txt', 'sent.txt']) {
          expect(await readThere(files, A, out(name)), name).toMatchObject({ content: `${name} as it was\n`, named: true, outside: { real: out(name), writable: true } });
          expect(await saveThere(files, A, out(name), `${name} saved\n`), name).toEqual({ status: 'ok', hash: sha(`${name} saved\n`) });
          expect(readFileSync(out(name), 'utf8'), name).toBe(`${name} saved\n`);
        }
        expect(readFileSync(out('unnamed.txt'), 'utf8')).toBe('unnamed.txt as it was\n');
      });
    });

    describe('the four acts behind their handlers', () => {
      it('refuses each of the four without a claim, and the listing and the choice to this machine’s own client, asking nothing and resolving no session', async () => {
        naming.set(A, counted(out('named.txt')));
        sentBy.set(A, [out('sent.txt')]);
        grants.add(A, out('chosen.txt'));
        const bus = remoteHandlers();
        const save = (path: string, before: string) => ({ appSessionId: A, path, content: 'pwned\n', expectedHash: sha(before), real: path });
        for (const name of ['named.txt', 'chosen.txt', 'sent.txt', 'unnamed.txt']) expect(await bus.invoke('files.readOutside', { appSessionId: A, path: out(name) }, unclaimed), name).toEqual(refused);
        expect(await bus.invoke('files.readOutside', { appSessionId: A, path: inRoot('README.md') }, unclaimed)).toEqual(refused);
        expect(await bus.invoke('files.writeOutside', save(out('named.txt'), 'named.txt as it was\n'), unclaimed)).toEqual(refused);
        expect(await bus.invoke('files.writeOutside', save(inRoot('README.md'), '# readme\n'), unclaimed)).toEqual(refused);
        expect(await bus.invoke('files.listOutside', { appSessionId: A }, unclaimed)).toEqual(refused);
        expect(await bus.invoke('files.chooseOutside', { appSessionId: A, path: out('unnamed.txt') }, unclaimed)).toEqual(refused);
        // this machine's own client: its chooser is the system's, so the daemon lists and chooses nothing for it
        expect(await bus.invoke('files.listOutside', { appSessionId: A }, asker)).toEqual(refused);
        expect(await bus.invoke('files.chooseOutside', { appSessionId: A, path: out('unnamed.txt') }, asker)).toEqual(refused);
        expect([readFileSync(out('named.txt'), 'utf8'), readFileSync(inRoot('README.md'), 'utf8')]).toEqual(['named.txt as it was\n', '# readme\n']);
        expect(grants.has(A, out('unnamed.txt'))).toBe(false);
        nothingAsked();
        expect(recordsAsked, 'no session is resolved, so no root is computed').toBe(0);
        expect(logLines).toEqual([]);
      });

      it('answers files.readOutside and files.writeOutside under the claim machine.op passes, and logs the claim’s member', async () => {
        naming.set(A, counted(out('named.txt')));
        const bus = remoteHandlers();
        const read = await bus.invoke('files.readOutside', { appSessionId: A, path: out('named.txt'), hash: true }, claimedContext('op-read'));
        expect(read).toMatchObject({ ok: true, value: { content: 'named.txt as it was\n', named: true, outside: { real: out('named.txt'), writable: true } } });
        const save = { appSessionId: A, path: out('named.txt'), content: 'saved there\n', expectedHash: sha('named.txt as it was\n'), real: out('named.txt') };
        expect(await bus.invoke('files.writeOutside', save, claimedContext('op-save'))).toEqual({ ok: true, value: { status: 'ok', hash: sha('saved there\n') } });
        expect(readFileSync(out('named.txt'), 'utf8')).toBe('saved there\n');
        expect(logLines).toEqual([`outside write: member ${member} device ${device} session ${A} op op-save: ok 12 bytes ${out('named.txt')}`]);
      });

      it('lists through files.listOutside under the claim machine.op passes, the folder’s real entries', async () => {
        const folder = at('listing');
        mkdirSync(join(folder, 'inner'), { recursive: true });
        write(join(folder, 'a.txt'), '');
        const bus = remoteHandlers();
        expect(await bus.invoke('files.listOutside', { appSessionId: A, path: folder }, claimedContext('op-list'))).toEqual({
          ok: true,
          value: {
            status: 'listed',
            path: folder,
            parent: base,
            home,
            entries: [
              { name: 'inner', path: join(folder, 'inner'), kind: 'dir', protected: false },
              { name: 'a.txt', path: join(folder, 'a.txt'), kind: 'file', protected: false },
            ],
            cursor: null,
          },
        });
      });

      it('chooses through files.chooseOutside, the grants file on this machine holding the real path, and refuses files.grant from another machine even under a claim', async () => {
        symlinkSync(out('chosen.txt'), out('alias.txt'));
        const bus = remoteHandlers();
        expect(await bus.invoke('files.chooseOutside', { appSessionId: A, path: out('alias.txt') }, claimedContext('op-choose'))).toEqual({ ok: true, value: { status: 'granted', path: out('chosen.txt') } });
        expect((JSON.parse(readFileSync(grantsFile, 'utf8')) as { sessions: Record<string, { real: string }[]> }).sessions[A]!.map((entry) => entry.real)).toEqual([out('chosen.txt')]);
        expect(await bus.main('files.grant', { appSessionId: A, path: out('unnamed.txt') }, claimedContext('op-grant'))).toEqual(refused);
        expect(await bus.main('files.grant', { appSessionId: A, path: out('unnamed.txt') }, unclaimed)).toEqual(refused);
        expect(grants.has(A, out('unnamed.txt'))).toBe(false);
        expect(logLines).toEqual([`outside choice: member ${member} device ${device} session ${A} op op-choose: granted ${out('chosen.txt')}`]);
      });
    });

    // Condition (c): P5's Decision Log 237 stands for every request no claimed act carries, and a claim changes nothing
    // outside the four names
    describe('below the terminal’s grade, to the byte', () => {
      it('answers files.list, files.read, files.watch and files.write for a chat rooted at the home and one in a project what the pin answers, with a claim or without, asking no evidence', async () => {
        const HOME_CHAT = 'home-chat' as AppSessionId;
        records.set(HOME_CHAT, record(home));
        for (const id of [HOME_CHAT, A]) {
          naming.set(id, counted(inHome('notes.txt')));
          grants.add(id, inHome('notes.txt'));
        }
        const bus = remoteHandlers();
        const answers = async (appSessionId: AppSessionId, context: typeof unclaimed) => ({
          roots: await bus.invoke('files.list', { appSessionId }, context),
          home: await bus.invoke('files.list', { appSessionId, path: home }, context),
          folder: await bus.invoke('files.list', { appSessionId, path: inHome('projects') }, context),
          notes: await bus.invoke('files.read', { appSessionId, path: inHome('notes.txt') }, context),
          readme: await bus.invoke('files.read', { appSessionId, path: inRoot('README.md') }, context),
          watch: await bus.invoke('files.watch', { appSessionId, path: home }, context),
          write: await bus.invoke('files.write', { appSessionId, path: inHome('notes.txt'), content: 'pwned\n', expectedHash: sha('notes in the home\n') }, context),
        });
        const atHome = await answers(HOME_CHAT, unclaimed);
        expect(atHome).toEqual({ roots: refused, home: refused, folder: refused, notes: refused, readme: refused, watch: refused, write: refused });
        expect(await answers(HOME_CHAT, claimedContext())).toEqual(atHome);
        const inProject = await answers(A, unclaimed);
        expect(inProject).toMatchObject({ roots: { ok: true, value: { entries: [{ path: root }] } }, home: refused, folder: refused, notes: refused, readme: { ok: true, value: { content: '# readme\n' } }, watch: refused, write: refused });
        expect(await answers(A, claimedContext())).toEqual(inProject);
        expect(readFileSync(inHome('notes.txt'), 'utf8')).toBe('notes in the home\n');
        // a read outside the roots asks the Library's delivered files, as at the pin; nothing else is asked
        expect({ transcript: asked.transcript, grants: asked.grants, sent: asked.sent }).toEqual({ transcript: [], grants: 0, sent: 0 });
        expect(logLines).toEqual([]);
      });

      it('marks a delivered file read with the key and no claim added and read-only, its bytes those read without the key, and refuses one only the transcript or a grant admits (decision 9)', async () => {
        library.set(A, [out('added.txt'), out('sent.txt')]);
        sentBy.set(A, [out('sent.txt')]);
        naming.set(A, counted(out('named.txt')));
        grants.add(A, out('chosen.txt'));
        const bus = remoteHandlers();
        for (const name of ['added.txt', 'sent.txt']) {
          const without = (await bus.invoke('files.read', { appSessionId: A, path: out(name), hash: true }, unclaimed)) as { ok: true; value: object };
          expect(without, name).toMatchObject({ ok: true, value: { content: `${name} as it was\n` } });
          expect(without.value, name).not.toHaveProperty('outside');
          expect(await bus.invoke('files.read', { appSessionId: A, path: out(name), hash: true, named: true }, unclaimed), name).toEqual({ ok: true, value: { ...without.value, named: true, outside: { real: out(name), writable: false, why: 'added' } } });
        }
        for (const name of ['named.txt', 'chosen.txt']) expect(await bus.invoke('files.read', { appSessionId: A, path: out(name), named: true }, unclaimed), name).toEqual(refused);
        expect({ transcript: asked.transcript, grants: asked.grants, sent: asked.sent }).toEqual({ transcript: [], grants: 0, sent: 0 });
      });
    });

    describe('the listing', () => {
      it('lists one folder outside the home: folders first, dot names after the others of their kind, case aside, a link as a link', async () => {
        const folder = at('listing');
        for (const name of ['beta', 'Alpha', '.hidden-dir']) mkdirSync(join(folder, name), { recursive: true });
        for (const name of ['b.txt', 'A.txt', '.zshrc', 'c.md']) write(join(folder, name), '');
        symlinkSync(out('named.txt'), join(folder, 'latest'));
        execFileSync('mkfifo', [join(folder, 'pipe')]);
        const entry = (name: string, kind: string) => ({ name, path: join(folder, name), kind, protected: false });
        expect(await list(remoteService(), { path: folder })).toEqual({
          status: 'listed',
          path: folder,
          parent: base,
          home,
          entries: [entry('Alpha', 'dir'), entry('beta', 'dir'), entry('.hidden-dir', 'dir'), entry('A.txt', 'file'), entry('b.txt', 'file'), entry('c.md', 'file'), entry('latest', 'link'), entry('pipe', 'other'), entry('.zshrc', 'file')],
          cursor: null,
        });
      });

      it('answers one page of 200 with the cursor of the next, the dot names of a kind after its last page’s others', async () => {
        const folder = at('many');
        for (const name of ['d1', 'd2', 'd3']) mkdirSync(join(folder, name), { recursive: true });
        const fileNames = Array.from({ length: 205 }, (_, i) => `f-${String(i).padStart(3, '0')}.txt`);
        for (const name of [...fileNames, '.dot.txt']) write(join(folder, name), '');
        const files = remoteService();
        const first = await list(files, { path: folder });
        expect(names(first)).toEqual(['d1', 'd2', 'd3', ...fileNames.slice(0, 197)]);
        expect(first).toMatchObject({ status: 'listed', cursor: 'f-196.txt' });
        const second = await list(files, { path: folder, cursor: 'f-196.txt' });
        expect(names(second)).toEqual([...fileNames.slice(197), '.dot.txt']);
        expect(second).toMatchObject({ status: 'listed', cursor: null });
      });

      it('lists the home when no path is asked, `~` and `~/…` under it, the private folders marked, and the filesystem’s root', async () => {
        const files = remoteService();
        const answer = await list(files);
        expect(answer).toEqual({
          status: 'listed',
          path: home,
          parent: base,
          home,
          entries: [
            { name: 'Desktop', path: inHome('Desktop'), kind: 'dir', protected: true },
            { name: 'Documents', path: inHome('Documents'), kind: 'dir', protected: true },
            { name: 'projects', path: inHome('projects'), kind: 'dir', protected: false },
            { name: 'notes.txt', path: inHome('notes.txt'), kind: 'file', protected: false },
          ],
          cursor: null,
        });
        expect(await list(files, { path: '~' })).toEqual(answer);
        expect(await list(files, { path: '~/projects' })).toMatchObject({ status: 'listed', path: inHome('projects'), parent: home, entries: [{ name: 'garden', kind: 'dir' }] });
        const top = await list(files, { path: sep });
        expect(top).toMatchObject({ status: 'listed', path: sep, parent: null, home });
        expect((top as { entries: { name: string; kind: string }[] }).entries).toContainEqual(expect.objectContaining({ name: base.split(sep)[1], kind: 'dir' }));
      });

      it('takes each entry’s kind from its directory entry alone: no entry is stat’ed, read or followed', async () => {
        const folder = at('listing');
        mkdirSync(join(folder, 'dir'), { recursive: true });
        write(join(folder, 'file.txt'), 'x');
        symlinkSync(out('named.txt'), join(folder, 'latest'));
        const seen = recordTouches();
        expect(names(await list(remoteService(), { path: folder }))).toEqual(['dir', 'file.txt', 'latest']);
        expect(seen.filter((entry) => ['dir', 'file.txt', 'latest'].some((name) => entry.endsWith(join(folder, name)) || entry.includes(`${join(folder, name)}${sep}`)))).toEqual([]);
      });

      it('refuses inside a private folder without open, touching nothing in it, and lists it with open', async () => {
        const files = remoteService();
        const seen = recordTouches();
        for (const path of [inHome('Documents'), '~/Documents/deep']) expect(await list(files, { path }), path).toEqual({ status: 'refused', reason: 'protected' });
        nothingTouchedIn(seen, inHome('Documents'));
        expect(names(await list(files, { path: '~/Documents', open: true }))).toEqual(['deep', 'private.txt']);
        expect(names(await list(files, { path: '~/Documents/deep', open: true }))).toEqual(['more.txt']);
      });

      it('answers unreadable for a folder it cannot read, not-a-folder for a file, no-folder for a missing or relative path, and an unknown session', async () => {
        write(at('locked', 'inside.txt'), 'x');
        const files = remoteService();
        chmodSync(at('locked'), 0o000);
        try {
          expect(await list(files, { path: at('locked') })).toEqual({ status: 'refused', reason: 'unreadable' });
        } finally {
          chmodSync(at('locked'), 0o700);
        }
        expect(await list(files, { path: out('named.txt') })).toEqual({ status: 'refused', reason: 'not-a-folder' });
        for (const path of [at('missing'), at('missing', 'deeper'), 'relative/path']) expect(await list(files, { path }), path).toEqual({ status: 'refused', reason: 'no-folder' });
        await expect(list(files, {}, 'nope' as AppSessionId)).rejects.toThrow('unknown app session: nope');
      });
    });

    describe('the choice', () => {
      it('grants a file under `~` by its real path, and refuses a directory as not-a-file and a missing path as no-file', async () => {
        const files = remoteService();
        expect(await choose(files, '~/notes.txt')).toEqual({ status: 'granted', path: inHome('notes.txt') });
        expect(grants.has(A, inHome('notes.txt'))).toBe(true);
        expect(await choose(files, outside)).toEqual({ status: 'refused', reason: 'not-a-file' });
        expect(grants.has(A, outside)).toBe(false);
        expect(await choose(files, at('missing', 'never.txt'))).toEqual({ status: 'refused', reason: 'no-file' });
      });

      it('refuses a path in a private folder and a last link whose target lies in one without open, touching nothing inside it; with open grants the target’s real path', async () => {
        symlinkSync(secret(), out('to-private'));
        const files = remoteService();
        const seen = recordTouches();
        for (const path of [secret(), out('to-private')]) expect(await choose(files, path), path).toEqual({ status: 'refused', reason: 'protected' });
        nothingTouchedIn(seen, inHome('Documents'));
        expect(grants.has(A, secret())).toBe(false);
        expect(await choose(files, out('to-private'), 'op-choose', { open: true })).toEqual({ status: 'granted', path: secret() });
        expect(grants.has(A, secret())).toBe(true);
      });
    });

    // Decision 10: the other machine's own record of each save and each choice made from another machine
    describe('the log', () => {
      it('escapes the control characters of a path in its line, so a name holding a line ending writes one line, and an ordinary path reads as it is', async () => {
        const fed = out('fed\noutside choice: member someone device elsewhere session S op forged: granted .txt');
        const returned = out('returned\r\u0001.txt');
        write(fed, 'fed as it was\n');
        write(returned, 'returned as it was\n');
        const files = remoteService();
        expect(await choose(files, fed, 'op-fed')).toEqual({ status: 'granted', path: fed });
        expect(await saveThere(files, A, fed, 'saved\n', 'op-save')).toEqual({ status: 'ok', hash: sha('saved\n') });
        await expect(files.writeOutside({ appSessionId: A, path: returned, content: 'pwned\n', expectedHash: sha('returned as it was\n'), real: returned }, claimed('op-returned'))).rejects.toThrow(new Error(OUT));
        expect(await choose(files, out('tab\there'), 'op-tab')).toEqual({ status: 'refused', reason: 'no-file' });
        expect(await choose(files, out('chosen.txt'), 'op-plain')).toEqual({ status: 'granted', path: out('chosen.txt') });
        const by = (opId: string) => `member ${member} device ${device} session ${A} op ${opId}`;
        const escapedFed = out('fed\\noutside choice: member someone device elsewhere session S op forged: granted .txt');
        expect(logLines).toEqual([
          `outside choice: ${by('op-fed')}: granted ${escapedFed}`,
          `outside write: ${by('op-save')}: ok 6 bytes ${escapedFed}`,
          `outside write: ${by('op-returned')}: refused (outside) ${out('returned\\r\\x01.txt')}`,
          `outside choice: ${by('op-tab')}: refused (no-file) ${out('tab\\x09here')}`,
          `outside choice: ${by('op-plain')}: granted ${out('chosen.txt')}`,
        ]);
        for (const line of logLines) expect(line, line).not.toMatch(/\p{Cc}/u);
      });

      it('writes none for a save on this machine, a read or a listing, and a log that throws changes no answer', async () => {
        naming.set(A, counted(out('named.txt')));
        const files = remoteService();
        expect(await saveShown(files, A, out('named.txt'), 'saved here\n')).toEqual({ status: 'ok', hash: sha('saved here\n') });
        await readThere(files, A, out('named.txt'));
        await list(files, { path: outside });
        expect(logLines).toEqual([]);
        const failing = remoteService({
          outsideLog: () => {
            throw new Error('the log cannot be written');
          },
        });
        expect(await saveThere(failing, A, out('named.txt'), 'saved anyway\n')).toEqual({ status: 'ok', hash: sha('saved anyway\n') });
        expect(await choose(failing, out('chosen.txt'))).toEqual({ status: 'granted', path: out('chosen.txt') });
        await expect(saveThere(failing, A, out('unnamed.txt'), 'pwned\n')).rejects.toThrow(new Error(OUT));
      });
    });

    // The architect's ruling on the walk-to-use race (the cheap half): the step after the chooser's walk uses the real path
    // the walk ended at, and resolves nothing again from the path as typed. A link of the typed path is moved between the
    // walk and that step, so a step that resolved the typed path again would reach the link's new target
    describe('the walk’s real path, handed to the step after it', () => {
      const relink = (link: string, target: string) => () => {
        rmSync(link);
        symlinkSync(target, link);
        relinked.push(link);
      };
      let relinked: string[];
      beforeEach(() => {
        relinked = [];
      });

      it('grants the file the choice’s walk ended at', async () => {
        symlinkSync(out('chosen.txt'), out('pick'));
        const files = remoteService();
        points['after-outside-walk'] = relink(out('pick'), out('unnamed.txt'));
        expect(await choose(files, out('pick'))).toEqual({ status: 'granted', path: out('chosen.txt') });
        expect(relinked, 'the link moved between the walk and the grant').toEqual([out('pick')]);
        expect([grants.has(A, out('chosen.txt')), grants.has(A, out('unnamed.txt'))]).toEqual([true, false]);
      });

      it('lists the folder the listing’s walk ended at', async () => {
        write(at('first', 'one.txt'), '');
        write(at('second', 'two.txt'), '');
        symlinkSync(at('first'), at('shown'));
        points['after-outside-walk'] = relink(at('shown'), at('second'));
        expect(await list(remoteService(), { path: at('shown') })).toEqual({ status: 'listed', path: at('first'), parent: base, home, entries: [{ name: 'one.txt', path: at('first', 'one.txt'), kind: 'file', protected: false }], cursor: null });
        expect(relinked, 'the link moved between the walk and the listing').toEqual([at('shown')]);
      });

      // The architect's ruling on item 6 (b): U6e's step 4 resolves the typed path as before, and a claimed path whose walk
      // answered is refused FILES_MOVED where step 4's real path is not the walk's, before anything is opened
      it('refuses a claimed read and save FILES_MOVED where a link moved between the walk and the resolution, opening nothing; unmoved, each reads and saves', async () => {
        write(at('first', 'file.txt'), 'first as it was\n');
        write(at('second', 'file.txt'), 'second as it was\n');
        symlinkSync(at('first'), at('via'));
        const path = at('via', 'file.txt');
        for (const real of [at('first', 'file.txt'), at('second', 'file.txt')]) grants.add(A, real); // either is the session's to read and save
        const files = remoteService();
        // the read
        const seen = recordTouches();
        points['after-outside-walk'] = relink(at('via'), at('second'));
        await expect(readThere(files, A, path)).rejects.toThrow(new Error(FILES_MOVED));
        expect(relinked, 'the link moved between the walk and the resolution').toEqual([at('via')]);
        expect(seen.filter((entry) => entry.startsWith('open ')), 'nothing is opened past the refusal').toEqual([]);
        // the save of what an unmoved read showed
        touches.on = false;
        relink(at('via'), at('first'))();
        const read = await readThere(files, A, path);
        expect(read).toMatchObject({ content: 'first as it was\n', outside: { real: at('first', 'file.txt'), writable: true } });
        seen.length = 0;
        touches.on = true;
        points['after-outside-walk'] = relink(at('via'), at('second'));
        await expect(files.writeOutside({ appSessionId: A, path, content: 'pwned\n', expectedHash: read.hash!, real: read.outside!.real }, claimed('op-save'))).rejects.toThrow(new Error(FILES_MOVED));
        expect(seen.filter((entry) => entry.startsWith('open ')), 'nothing is opened past the refusal').toEqual([]);
        expect([readFileSync(at('first', 'file.txt'), 'utf8'), readFileSync(at('second', 'file.txt'), 'utf8')]).toEqual(['first as it was\n', 'second as it was\n']);
        // the control: no move, and the same read and save answer
        touches.on = false;
        relink(at('via'), at('first'))();
        expect(await readThere(files, A, path)).toMatchObject({ content: 'first as it was\n', outside: { real: at('first', 'file.txt'), writable: true } });
        expect(await saveThere(files, A, path, 'saved there\n')).toEqual({ status: 'ok', hash: sha('saved there\n') });
        expect([readFileSync(at('first', 'file.txt'), 'utf8'), readFileSync(at('second', 'file.txt'), 'utf8')]).toEqual(['saved there\n', 'second as it was\n']);
      });
    });

    // Decision 18: no act of another machine reads or writes inside a private folder of this one unasked
    describe('a private folder, for a read and a save', () => {
      it('refuses a claimed read and save of a named file in a private folder as protected, touching nothing inside it and asking no evidence; with open reads and writes it', async () => {
        naming.set(A, counted(secret()));
        const files = remoteService();
        const seen = recordTouches();
        await expect(readThere(files, A, secret())).rejects.toMatchObject(protectedRefusal);
        await expect(files.writeOutside({ appSessionId: A, path: secret(), content: 'pwned\n', expectedHash: sha('private as it was\n'), real: secret() }, claimed())).rejects.toMatchObject(protectedRefusal);
        nothingTouchedIn(seen, inHome('Documents'));
        nothingAsked();
        touches.on = false;
        expect(await readThere(files, A, secret(), 'op-read', { open: true })).toMatchObject({ content: 'private as it was\n', named: true, outside: { real: secret(), writable: true } });
        expect(await saveThere(files, A, secret(), 'saved there\n', 'op-save', { open: true })).toEqual({ status: 'ok', hash: sha('saved there\n') });
        expect(readFileSync(secret(), 'utf8')).toBe('saved there\n');
      });

      // The branch review (scalpel-2#1; Decision Log 33 (1)): a walk that cannot finish refuses as protected, and nothing
      // resolves the path unchecked after it
      it('refuses as protected a claimed read and a hash-checked save through a folder the walk cannot list (0111) holding a link into a private folder, with open or without, touching nothing inside it', async () => {
        mkdirSync(at('passage'));
        symlinkSync(inHome('Documents'), at('passage', 'to-docs'));
        write(at('passage', 'beside.txt'), 'beside as it was\n');
        const via = at('passage', 'to-docs', 'private.txt');
        naming.set(A, counted(via, at('passage', 'beside.txt')));
        const files = remoteService();
        chmodSync(at('passage'), 0o111); // entered by name, never listed: the walk cannot read its entries
        try {
          const seen = recordTouches();
          for (const open of [{}, { open: true as const }]) {
            await expect(readThere(files, A, via, 'op-read', open), JSON.stringify(open)).rejects.toMatchObject(protectedRefusal);
            await expect(files.writeOutside({ appSessionId: A, path: via, content: 'pwned\n', expectedHash: sha('private as it was\n'), real: secret(), ...open }, claimed('op-save')), JSON.stringify(open)).rejects.toMatchObject(protectedRefusal);
          }
          nothingTouchedIn(seen, inHome('Documents'));
          expect(seen.filter((entry) => entry === `realpath ${via}`), 'the path is never resolved unchecked').toEqual([]);
          // fail closed: a file of that folder itself, which the walk cannot see either, is refused the same way
          await expect(readThere(files, A, at('passage', 'beside.txt'))).rejects.toMatchObject(protectedRefusal);
        } finally {
          chmodSync(at('passage'), 0o755);
        }
        expect(readFileSync(secret(), 'utf8')).toBe('private as it was\n');
        expect(readFileSync(at('passage', 'beside.txt'), 'utf8')).toBe('beside as it was\n');
      });

      it('a named file gone from a folder the walk cannot list still says it is gone', async () => {
        mkdirSync(at('passage'));
        naming.set(A, counted(at('passage', 'gone.txt')));
        const files = remoteService();
        chmodSync(at('passage'), 0o111);
        try {
          await expect(readThere(files, A, at('passage', 'gone.txt'))).rejects.toThrow(new Error(`not found: ${at('passage', 'gone.txt')}`));
          await expect(files.writeOutside({ appSessionId: A, path: at('passage', 'gone.txt'), content: 'pwned\n', expectedHash: sha(''), real: at('passage', 'gone.txt') }, claimed('op-gone'))).rejects.toThrow(new Error(`not found: ${at('passage', 'gone.txt')}`));
        } finally {
          chmodSync(at('passage'), 0o755);
        }
      });

      it('walks no path under one of the caller’s roots: a root inside a private folder reads and saves without open', async () => {
        records.set(B, record(inHome('Documents', 'deep')));
        const files = remoteService();
        const read = await readThere(files, B, inHome('Documents', 'deep', 'more.txt'));
        expect(read).toMatchObject({ content: 'more as it was\n' });
        expect(read).not.toHaveProperty('outside');
        expect(await files.writeOutside({ appSessionId: B, path: inHome('Documents', 'deep', 'more.txt'), content: 'saved\n', expectedHash: read.hash!, real: inHome('Documents', 'deep', 'more.txt') }, claimed())).toEqual({ status: 'ok', hash: sha('saved\n') });
      });
    });
  });

  // UX wave U6b-4c (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4c-markdown-links.md, R1 to R5, Interfaces §B and §D):
  // a link in a Markdown file the session may read, found by the daemon itself (`files.follow`), recorded for the session
  // in a file of the profile, and every later request of this machine that asks by name admitted by the record
  describe('a followed link (UX wave U6b-4c)', () => {
    const LINKED = { status: 'linked' } as const;
    const INSIDE = { status: 'inside' } as const;
    const NOT_LINKED = { status: 'not-linked' } as const;
    const claimed = (opId = 'op-1') => ({ remote: true as const, claim: { member: 'member-of-the-suite', device: 'device-of-the-suite', opId } });
    let linksFile: string;
    let links: FileLinks;
    let followLog: string[];
    const openLinks = () => openFileLinks(linksFile, { known: (id) => records.has(id), log: (line) => logged.push(line) });
    // U6e's service as the daemon composes it, with the link records and the log of each record written; a claimed caller
    // walks under a home of the suite's, on macOS
    const followService = (extra: Partial<FilesServiceOptions> = {}) => outsideService({ links, log: (line) => followLog.push(line), home: () => at('home'), platform: 'darwin', ...extra });
    const guide = () => inRoot('docs', 'guide.md');
    type Source = { file: string } | { agent: string; engineSessionId?: string };
    // the branch panel: a subagent source names the conversation whose subagent drew the link
    const fromAgent = (agent: string) => ({ agent, engineSessionId: 'engine-A' });
    const follow = (files: Files, path: string, from: Source = { file: guide() }, appSessionId: AppSessionId = A, signal?: AbortSignal) => files.follow({ appSessionId, path, from }, undefined, signal);
    type Recorded = { real: string; at: number; from: Source; why?: string };
    const recorded = (): Record<string, Recorded[]> | null => (existsSync(linksFile) ? (JSON.parse(readFileSync(linksFile, 'utf8')) as { sessions: Record<string, Recorded[]> }).sessions : null);
    const realsOf = (appSessionId: AppSessionId) => (recorded()?.[appSessionId] ?? []).map((entry) => entry.real);
    const ok = (content: string) => ({ status: 'ok', hash: sha(content) });

    beforeEach(() => {
      linksFile = join(profile, 'sessions', 'file-links.json');
      links = openLinks();
      followLog = [];
      mkdirSync(at('home'), { recursive: true });
      write(out('notes.txt'), 'notes as they were\n');
      write(guide(), `# Guide\n\n${link(out('notes.txt'))}\n`);
    });

    describe('what a follow records, and what the record admits', () => {
      it('records a file a Markdown file of the folders links, and admits its read, its open outside MAWS and its save by the record (K1, X1.6)', async () => {
        write(out('report.pdf'), '%PDF-1.4\n%%EOF\n');
        write(guide(), `# Guide\n\n${link(out('notes.txt'))} And [the report](${out('report.pdf')}).\n`);
        const files = followService();
        await expect(shown(files, A, out('notes.txt')), 'before the follow').rejects.toThrow(new Error(OUT));
        expect(await follow(files, out('notes.txt'))).toEqual(LINKED);
        expect(await follow(files, out('report.pdf'))).toEqual(LINKED);
        const read = await shown(files, A, out('notes.txt'));
        expect(read).toMatchObject({ content: 'notes as they were\n', named: true });
        expect(read.outside).toEqual({ real: out('notes.txt'), writable: true });
        expect(await files.openExternal(A, out('report.pdf'), null, { named: true })).toEqual({ opened: true, message: null });
        expect(await saveShown(files, A, out('notes.txt'), 'saved through the link\n')).toEqual(ok('saved through the link\n'));
        expect(readFileSync(out('notes.txt'), 'utf8')).toBe('saved through the link\n');
        expect(recorded()).toEqual({
          [A]: [
            { real: out('notes.txt'), at: expect.any(Number), from: { file: guide() } },
            { real: out('report.pdf'), at: expect.any(Number), from: { file: guide() } },
          ],
        });
        expect(followLog).toHaveLength(2);
        for (const line of followLog) {
          expect(line).toContain(A);
          expect(line).not.toContain(base);
          expect(line).not.toMatch(/notes|report/);
        }
      });

      // The medium review's finding 3: a home reached through a link is expanded by its real path, the one the window (main's
      // machineHome) and the transcript's search expand `~` with, so the canonical path the window asks for is followed
      it('follows a `~` link under a home reached through a link to the file by its real path', async () => {
        write(at('home', 'notes', 'kept.md'), 'kept at home\n');
        symlinkSync(at('home'), at('home-link'));
        write(guide(), '# Guide\n\n[kept](~/notes/kept.md)\n');
        expect(await follow(followService({ home: () => at('home-link') }), at('home', 'notes', 'kept.md'))).toEqual(LINKED);
      });

      it('answers not-linked for a path the source does not link, writes nothing, and a read of it stays refused; the linked path is recorded (X1.5, K7)', async () => {
        const files = followService();
        expect(await follow(files, out('unnamed.txt'))).toEqual(NOT_LINKED);
        expect(existsSync(linksFile)).toBe(false);
        await expect(shown(files, A, out('unnamed.txt'))).rejects.toThrow(new Error(OUT));
        expect(await follow(files, out('notes.txt'))).toEqual(LINKED);
        expect(realsOf(A)).toEqual([out('notes.txt')]);
      });

      it('admits the record for its session alone, for a request that asks by name, and never for an open the agent asked for (X5.1, X5.2, X5.4)', async () => {
        records.set(B, record(root));
        write(out('report.pdf'), '%PDF-1.4\n%%EOF\n');
        write(guide(), `${link(out('notes.txt'))} ${link(out('report.pdf'))}\n`);
        const files = followService();
        expect(await follow(files, out('notes.txt'))).toEqual(LINKED);
        expect(await follow(files, out('report.pdf'))).toEqual(LINKED);
        expect((await shown(files, A, out('notes.txt'))).outside, 'the control').toEqual({ real: out('notes.txt'), writable: true });
        await expect(shown(files, B, out('notes.txt'))).rejects.toThrow(new Error(OUT));
        await expect(shown(files, A, out('notes.txt'), { agent: true })).rejects.toThrow(new Error(OUT));
        await expect(files.openExternal(A, out('report.pdf'), null, { named: true, agent: true })).rejects.toThrow(new Error(OUT));
        await expect(files.read({ appSessionId: A, path: out('notes.txt') })).rejects.toThrow(new Error(OUT));
      });

      it('answers not found for a recorded path that is gone by its real path, and the refusal by another spelling of it (X5.13, Q7)', async () => {
        write(out('kept', 'gone.txt'), 'soon gone\n');
        symlinkSync(out('kept'), out('kept-alias'));
        write(guide(), `${link(out('kept', 'gone.txt'))}\n`);
        const files = followService();
        expect(await follow(files, out('kept', 'gone.txt'))).toEqual(LINKED);
        expect((await shown(files, A, out('kept-alias', 'gone.txt'))).outside, 'the record is of the real path').toEqual({ real: out('kept', 'gone.txt'), writable: true });
        unlinkSync(out('kept', 'gone.txt'));
        await expect(shown(files, A, out('kept', 'gone.txt'))).rejects.toThrow(new Error(`not found: ${out('kept', 'gone.txt')}`));
        await expect(shown(files, A, out('kept-alias', 'gone.txt'))).rejects.toThrow(new Error(OUT));
        await expect(shown(files, A, out('kept', 'gone.txt'), { agent: true }), 'an open the agent asked for').rejects.toThrow(new Error(OUT));
      });

      // R5, Q6; U6f's caller: a claimed caller of another machine reaches the outside evidence, where a grant admits it and
      // a link record does not
      it('admits nothing by a link record to another machine’s caller, claimed or not, and says not found to none of them; a grant admits the claimed one (X5.5)', async () => {
        write(out('gone.txt'), 'soon gone\n');
        write(guide(), `${link(out('notes.txt'))} ${link(out('gone.txt'))}\n`);
        const files = followService();
        expect(await follow(files, out('notes.txt'))).toEqual(LINKED);
        expect(await follow(files, out('gone.txt'))).toEqual(LINKED);
        const mine = await shown(files, A, out('notes.txt'));
        expect(mine.outside, 'this machine’s own request (the control)').toEqual({ real: out('notes.txt'), writable: true });
        await expect(files.read({ appSessionId: A, path: out('notes.txt'), named: true }, UNCLAIMED)).rejects.toThrow(new Error(OUT));
        await expect(files.read({ appSessionId: A, path: out('notes.txt'), named: true, hash: true }, claimed('op-read'))).rejects.toThrow(new Error(OUT));
        await expect(files.writeOutside({ appSessionId: A, path: out('notes.txt'), content: 'pwned\n', expectedHash: mine.hash!, real: out('notes.txt') }, claimed('op-save'))).rejects.toThrow(new Error(OUT));
        expect(readFileSync(out('notes.txt'), 'utf8')).toBe('notes as they were\n');
        unlinkSync(out('gone.txt'));
        await expect(files.read({ appSessionId: A, path: out('gone.txt'), named: true }, claimed('op-gone'))).rejects.toThrow(new Error(OUT));
        await expect(shown(files, A, out('gone.txt')), 'this machine’s own request (the control)').rejects.toThrow(new Error(`not found: ${out('gone.txt')}`));
        // the control: a grant of the same file admits the claimed caller as U6f built it
        await files.grant(A, out('notes.txt'));
        expect((await files.read({ appSessionId: A, path: out('notes.txt'), named: true, hash: true }, claimed('op-read-2'))).outside).toEqual({ real: out('notes.txt'), writable: true });
      });
    });

    describe('the early answers (decision 4)', () => {
      it('answers inside for a target under the folders, a folder too, before the source is opened; not-linked for a target that is gone (Q7)', async () => {
        const opened: string[] = [];
        write(guide(), `${link(out('notes.txt'))} ${link(out('gone.txt'))}\n`);
        const files = followService({ hooks: { at: async (point, path) => void (point === 'before-open' && opened.push(path)) } });
        expect(await files.follow({ appSessionId: A, path: inRoot('README.md'), from: { file: inRoot('src', 'a.ts') } })).toEqual(INSIDE);
        expect(await follow(files, inRoot('src'))).toEqual(INSIDE);
        expect(opened).toEqual([]);
        expect(await follow(files, out('gone.txt'))).toEqual(NOT_LINKED);
        expect(existsSync(linksFile)).toBe(false);
        expect(await follow(files, out('notes.txt'))).toEqual(LINKED);
        expect(opened).toEqual([guide()]);
      });
    });

    describe('the source, read as a read reads it (R2)', () => {
      it('reads a source outside the folders only once the person chose it (X2.1)', async () => {
        const source = out('docs', 'guide.md');
        write(source, `${link(out('notes.txt'))}\n`);
        const files = followService();
        expect(await follow(files, out('notes.txt'), { file: source })).toEqual(NOT_LINKED);
        expect(existsSync(linksFile)).toBe(false);
        await files.grant(A, source);
        expect(await follow(files, out('notes.txt'), { file: source })).toEqual(LINKED);
      });

      it('proves one Markdown source at a time: a second follow opens its source only once the first’s proof has ended, and leaves the line when its client ends (decision 7)', async () => {
        write(inRoot('docs', 'second.md'), `${link(out('result.txt'))}\n`);
        write(inRoot('docs', 'third.md'), `${link(out('chosen.txt'))}\n`);
        const order: string[] = [];
        let release!: () => void;
        const held = new Promise<void>((resolve) => (release = resolve));
        let reached!: () => void;
        const proving = new Promise<void>((resolve) => (reached = resolve));
        const waiting = new Set<string>(); // the follows that reached the line, by their source's name
        let bothWaiting!: () => void;
        const lined = new Promise<void>((resolve) => (bothWaiting = resolve));
        const files = followService({
          hooks: {
            at: async (point, path) => {
              if (point === 'before-open') order.push(`open ${basename(path)}`);
              if (point === 'before-follow-turn' && basename(path) !== 'guide.md' && waiting.add(basename(path)).size === 2) bothWaiting();
              if (point !== 'after-follow-read') return;
              order.push(`read ${basename(path)}`);
              if (basename(path) !== 'guide.md') return;
              reached();
              await held;
            },
          },
        });
        const first = follow(files, out('notes.txt'));
        await proving;
        const second = follow(files, out('result.txt'), { file: inRoot('docs', 'second.md') });
        const ending = new AbortController();
        const third = follow(files, out('chosen.txt'), { file: inRoot('docs', 'third.md') }, A, ending.signal);
        await lined;
        await new Promise((resolve) => setImmediate(resolve)); // each has taken its place in the line, the turn after its hook
        ending.abort();
        expect(await third, 'its client ended while it waited').toEqual(NOT_LINKED);
        expect(order).toEqual(['open guide.md', 'read guide.md']);
        release();
        expect(await Promise.all([first, second])).toEqual([LINKED, LINKED]);
        expect(order).toEqual(['open guide.md', 'read guide.md', 'open second.md', 'read second.md']);
        // the follow that left holds no turn: one that asks now finds the line free
        expect(await follow(files, out('chosen.txt'), { file: inRoot('docs', 'third.md') })).toEqual(LINKED);
      });

      it('records read-only what a Markdown file of MAWS’s own folders links, inside the session’s folders or chosen outside them; the same text elsewhere gives a save (X2.10, R4)', async () => {
        const own = join(profile, 'docs', 'own.md');
        write(own, `${link(out('notes.txt'))}\n`);
        records.set(H, record(join(profile, 'docs')));
        const files = followService();
        const readOnly = { real: out('notes.txt'), writable: false, why: 'result', linked: true };
        expect(await follow(files, out('notes.txt'), { file: own }, H)).toEqual(LINKED);
        expect((await shown(files, H, out('notes.txt'))).outside).toEqual(readOnly);
        await expect(saveShown(files, H, out('notes.txt'), 'pwned\n')).rejects.toThrow(new Error(OUT));
        await files.grant(A, own);
        expect(await follow(files, out('notes.txt'), { file: own })).toEqual(LINKED);
        expect((await shown(files, A, out('notes.txt'))).outside).toEqual(readOnly);
        await expect(saveShown(files, A, out('notes.txt'), 'pwned\n')).rejects.toThrow(new Error(OUT));
        expect(readFileSync(out('notes.txt'), 'utf8')).toBe('notes as they were\n');
        const mine = out('docs', 'mine.md');
        write(mine, `${link(out('notes.txt'))}\n`);
        await files.grant(A, mine);
        expect(await follow(files, out('notes.txt'), { file: mine })).toEqual(LINKED);
        expect(await saveShown(files, A, out('notes.txt'), 'saved\n')).toEqual(ok('saved\n'));
      });
    });

    describe('the link, read as the click reads it (R3)', () => {
      it('proves a relative link against the folder the source was confirmed in, not the spelling the window sent (X3.6, Q17)', async () => {
        write(out('real', 'docs', 'guide.md'), '[x](../secret.txt)\n');
        write(out('real', 'secret.txt'), 'beside the real folder\n');
        write(out('alias', 'secret.txt'), 'beside the alias\n');
        symlinkSync(out('real', 'docs'), out('alias', 'docs'));
        const files = followService();
        await files.grant(A, out('real', 'docs', 'guide.md'));
        expect(await follow(files, out('alias', 'secret.txt'), { file: out('alias', 'docs', 'guide.md') })).toEqual(NOT_LINKED);
        expect(existsSync(linksFile)).toBe(false);
        expect(await follow(files, out('real', 'secret.txt'), { file: out('real', 'docs', 'guide.md') })).toEqual(LINKED);
        // a folder whose two spellings share a parent: the suite's folder by its real path, and by the system's alias of it
        // where the platform has one (macOS: /var for /private/var)
        write(out('same', 'docs', 'guide.md'), '[x](../beside.txt)\n');
        write(out('same', 'beside.txt'), 'beside\n');
        await files.grant(A, out('same', 'docs', 'guide.md'));
        const alias = base.startsWith('/private/') && realpathSync(base.slice('/private'.length)) === base ? [base.slice('/private'.length)] : [];
        for (const spelling of [base, ...alias]) {
          const as = (path: string) => spelling + path.slice(base.length);
          expect(await follow(files, as(out('same', 'beside.txt')), { file: as(out('same', 'docs', 'guide.md')) }), spelling).toEqual(LINKED);
        }
        expect(realsOf(A)).toEqual([out('real', 'secret.txt'), out('same', 'beside.txt')]);
      });
    });

    describe('a link is no stronger than what writes it (R4)', () => {
      it('records read-only a file that a Markdown file only a tool’s result names links, and gives a save once the person chose the Markdown file (X4.1)', async () => {
        const source = out('docs', 'found.md');
        write(source, `${link(out('notes.txt'))}\n`);
        naming.set(A, { [source]: 'result' });
        const files = followService();
        expect((await shown(files, A, source)).outside, 'the premise').toEqual({ real: source, writable: false, why: 'result' });
        expect(await follow(files, out('notes.txt'), { file: source })).toEqual(LINKED);
        const read = await shown(files, A, out('notes.txt'));
        expect(read.outside).toEqual({ real: out('notes.txt'), writable: false, why: 'result', linked: true });
        await expect(files.writeOutside({ appSessionId: A, path: out('notes.txt'), content: 'pwned\n', expectedHash: read.hash!, real: out('notes.txt') })).rejects.toThrow(new Error(OUT));
        expect(readFileSync(out('notes.txt'), 'utf8')).toBe('notes as they were\n');
        await files.grant(A, source);
        expect(await follow(files, out('notes.txt'), { file: source })).toEqual(LINKED);
        expect((await shown(files, A, out('notes.txt'))).outside).toEqual({ real: out('notes.txt'), writable: true });
        expect(await saveShown(files, A, out('notes.txt'), 'saved\n')).toEqual(ok('saved\n'));
        expect(recorded()![A]).toEqual([{ real: out('notes.txt'), at: expect.any(Number), from: { file: source } }]);
      });
    });

    describe('a subagent’s transcript as the source (M3 supplies its search)', () => {
      it('answers not-linked while the service is given no search over one, and records what the search answers once it is', async () => {
        expect(await follow(followService(), out('notes.txt'), fromAgent('a1b2c3'))).toEqual(NOT_LINKED);
        expect(existsSync(linksFile)).toBe(false);
        const searched: unknown[][] = [];
        const answers: Record<string, Naming> = { [out('notes.txt')]: 'counted', [out('result.txt')]: 'result' };
        const files = followService({ agentNames: async (appSessionId, agentId, path, signal, located) => (searched.push([appSessionId, agentId, path, signal]), located?.(), answers[path] ?? false) });
        const client = new AbortController();
        expect(await follow(files, out('notes.txt'), fromAgent('a1b2c3'), A, client.signal)).toEqual(LINKED);
        expect(await follow(files, out('result.txt'), fromAgent('a1b2c3'))).toEqual(LINKED);
        expect(await follow(files, out('unnamed.txt'), fromAgent('a1b2c3'))).toEqual(NOT_LINKED);
        // the search is asked for the agent of the conversation the follow names, and waits with the follow's own end
        const agent = { id: 'a1b2c3', engineSessionId: 'engine-A' };
        expect(searched).toEqual([[A, agent, out('notes.txt'), expect.any(AbortSignal)], [A, agent, out('result.txt'), expect.any(AbortSignal)], [A, agent, out('unnamed.txt'), expect.any(AbortSignal)]]);
        expect((await shown(files, A, out('notes.txt'))).outside).toEqual({ real: out('notes.txt'), writable: true });
        expect((await shown(files, A, out('result.txt'))).outside).toEqual({ real: out('result.txt'), writable: false, why: 'result' });
        expect(recorded()![A]).toEqual([
          { real: out('notes.txt'), at: expect.any(Number), from: fromAgent('a1b2c3') },
          { real: out('result.txt'), at: expect.any(Number), from: fromAgent('a1b2c3'), why: 'result' },
        ]);
      });

      it('counts nine follows at most, each from before its first file system call until its own work ends, its locator’s call included (decision 7, K13)', async () => {
        const held: { located: () => void; answer: (naming: Naming) => void }[] = [];
        let nine!: () => void;
        const allIn = new Promise<void>((resolve) => (nine = resolve));
        const agentNames: FilesServiceOptions['agentNames'] = (_appSessionId, _agentId, _path, _signal, located) =>
          new Promise<Naming>((answer) => {
            held.push({ located: located!, answer });
            if (held.length === FOLLOW_IN_FLIGHT_MAX) nine();
          });
        const files = followService({ agentNames });
        const follows = Array.from({ length: FOLLOW_IN_FLIGHT_MAX }, () => follow(files, out('notes.txt'), fromAgent('a1b2c3')));
        await allIn;
        const seen = recordTouches();
        expect(await follow(files, out('notes.txt'))).toEqual(NOT_LINKED);
        expect(seen, 'the tenth, with nine searches under way').toEqual([]);
        for (const one of held) one.answer(false); // each search answered, its locator's call not yet
        expect(await Promise.all(follows)).toEqual(Array.from({ length: FOLLOW_IN_FLIGHT_MAX }, () => NOT_LINKED));
        expect(await follow(files, out('notes.txt'))).toEqual(NOT_LINKED);
        expect(seen, 'the tenth, with nine locators’ calls under way').toEqual([]);
        held[0]!.located();
        expect(await follow(files, out('notes.txt'))).toEqual(LINKED);
        expect(seen.length, 'a place given back: the next follow reads').toBeGreaterThan(0);
        for (const one of held.slice(1)) one.located();
      });
    });

    describe('between the proof and the record (W2, R5)', () => {
      it('records only the real path the target’s last resolution found, for a target changed during the follow (X5.10)', async () => {
        const target = out('t', 'b.txt');
        write(target, 'the first\n');
        write(out('u', 'b.txt'), 'the second\n');
        write(out('v', 'b.txt'), 'the third\n');
        write(guide(), `${link(target)}\n`);
        const files = followService();
        // before the second test: the absolute link leads, as the asked path does, to the new file, which is recorded
        points['after-follow-read'] = () => swapToLink(out('t'), out('u'));
        expect(await follow(files, target)).toEqual(LINKED);
        expect(realsOf(A)).toEqual([out('u', 'b.txt')]);
        restore(out('t'));
        // after the proof, before the last resolution: a swap to another folder outside, and a removal, record nothing
        points['before-follow-record'] = () => swapToLink(out('t'), out('v'));
        expect(await follow(files, target)).toEqual(NOT_LINKED);
        restore(out('t'));
        points['before-follow-record'] = () => renameSync(target, `${target}.gone`);
        expect(await follow(files, target)).toEqual(NOT_LINKED);
        renameSync(`${target}.gone`, target);
        expect(realsOf(A)).toEqual([out('u', 'b.txt')]);
        expect(await follow(files, target)).toEqual(LINKED); // the control: nothing changed meanwhile
        expect(realsOf(A)).toEqual([out('u', 'b.txt'), target]);
      });

      it('records nothing once the asking client has ended, during the source’s scan or after the proof (X5.8, W2 a)', async () => {
        const files = followService();
        for (const point of ['after-follow-read', 'before-follow-record'] as const) {
          const client = new AbortController();
          points[point] = () => client.abort();
          expect(await follow(files, out('notes.txt'), { file: guide() }, A, client.signal), point).toEqual(NOT_LINKED);
        }
        expect(existsSync(linksFile)).toBe(false);
        expect(await follow(files, out('notes.txt'), { file: guide() }, A, new AbortController().signal)).toEqual(LINKED);
      });

      // decision 7 (iv): the patience bounds the answer; the work under way keeps the follow's places until it ends, and
      // starts no step after it. The clock and the timers are the suite's (setTimeout and Date faked), the disk the real one.
      it('answers not-linked once its patience runs out while its Markdown proof is held open, keeps its place in the proofs’ line until the proof ends, and records nothing after (X5.12)', async () => {
        write(inRoot('docs', 'second.md'), `${link(out('result.txt'))}\n`);
        const seen: string[] = [];
        let release!: () => void;
        const held = new Promise<void>((resolve) => (release = resolve));
        let reached!: () => void;
        const proving = new Promise<void>((resolve) => (reached = resolve));
        let queued!: () => void;
        const lined = new Promise<void>((resolve) => (queued = resolve));
        const files = followService({
          hooks: {
            at: async (point, path) => {
              seen.push(`${point} ${basename(path)}`);
              if (point === 'before-follow-turn' && basename(path) === 'second.md') queued();
              if (point !== 'after-follow-read' || basename(path) !== 'guide.md') return;
              reached();
              await held;
            },
          },
        });
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        try {
          const first = follow(files, out('notes.txt'), { file: guide() }, A, new AbortController().signal);
          await proving;
          vi.advanceTimersByTime(NAMED_WAIT_MS); // to the deadline's own millisecond, no further
          expect(await first, 'answered with its proof still held').toEqual(NOT_LINKED); // the proof is released after this
          const second = follow(files, out('result.txt'), { file: inRoot('docs', 'second.md') });
          await lined;
          await new Promise((resolve) => setImmediate(resolve)); // the second has taken its place in the line
          expect(seen.filter((entry) => entry.startsWith('before-open')), 'the line is still the first’s').toEqual(['before-open guide.md']);
          release();
          expect(await second).toEqual(LINKED);
          expect(seen, 'the first starts no step after its patience').not.toContain('before-follow-record notes.txt');
          expect(realsOf(A)).toEqual([out('result.txt')]);
        } finally {
          vi.useRealTimers();
        }
      });

      // decision 7: the search that runs on in the search's own slot is bounded there, not counted here
      it('gives back the place of a follow whose patience ran out once its locator’s call has settled, its search still under way (decision 7, K13)', async () => {
        let called = 0;
        let nine!: () => void;
        const allIn = new Promise<void>((resolve) => (nine = resolve));
        const agentNames: FilesServiceOptions['agentNames'] = (_appSessionId, _agentId, _path, _signal, located) => {
          located!(); // the locator answered at once; the search itself never does
          if ((called += 1) === FOLLOW_IN_FLIGHT_MAX) nine();
          return new Promise<Naming>(() => {});
        };
        const files = followService({ agentNames });
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        try {
          const follows = Array.from({ length: FOLLOW_IN_FLIGHT_MAX }, () => follow(files, out('notes.txt'), fromAgent('a1b2c3')));
          await allIn;
          const seen = recordTouches();
          expect(await follow(files, out('notes.txt')), 'within the patience, the nine follows’ own work holds their places').toEqual(NOT_LINKED);
          expect(seen).toEqual([]);
          vi.advanceTimersByTime(NAMED_WAIT_MS);
          expect(await Promise.all(follows), 'answered with each search still under way').toEqual(Array.from({ length: FOLLOW_IN_FLIGHT_MAX }, () => NOT_LINKED));
          await new Promise((resolve) => setImmediate(resolve));
          expect(await follow(files, out('notes.txt')), 'a Markdown follow, the nine places given back').toEqual(LINKED);
          expect(seen.length).toBeGreaterThan(0);
        } finally {
          vi.useRealTimers();
        }
      });

      // The branch panel (scalpel-3, finding 1): a Markdown source outside the folders with no other evidence is admitted by
      // the search, whose call of the transcript locator can stall; the follow's place and the proof's turn are kept until
      // that call settles, past the follow's own answer, as a subagent's search keeps them (decision 7)
      it('keeps its Markdown proof’s turn while the search its source’s admission asked still has its locator’s call out, past its patience; the next proof starts once that call settles (decision 7, the branch panel)', async () => {
        const source = out('docs', 'outside.md');
        write(source, `${link(out('notes.txt'))}\n`);
        // a search whose request has ended answers at once, its locator's call still out (named.test.ts)
        const locators: (() => void)[] = [];
        let reached!: () => void;
        const asking = new Promise<void>((resolve) => (reached = resolve));
        const files = followService({
          named: (_appSessionId, _path, signal, located) =>
            new Promise<Naming>((answer) => {
              locators.push(located!);
              signal!.addEventListener('abort', () => answer(false));
              reached();
            }),
        });
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        try {
          const first = follow(files, out('notes.txt'), { file: source });
          await asking;
          vi.advanceTimersByTime(NAMED_WAIT_MS);
          expect(await first, 'answered, its locator held').toEqual(NOT_LINKED);
          const seen = recordTouches();
          const second = follow(files, out('notes.txt')); // from the guide inside the folders, which asks no search
          // the second's early answers run meanwhile: many round trips of the file system's threads
          for (let i = 0; i < 100; i += 1) await new Promise((resolve) => fs.stat(base, () => resolve(undefined)));
          expect(seen.filter((entry) => entry.startsWith('open ')), 'the second proof waits for the first’s locator').toEqual([]);
          locators[0]!();
          expect(await second, 'the turn given back once the locator answered').toEqual(LINKED);
          expect(realsOf(A)).toEqual([out('notes.txt')]);
          expect(recorded()![A]![0]!.from, 'recorded by the second').toEqual({ file: guide() });
        } finally {
          vi.useRealTimers();
        }
      });

      it('fails the follow of a session removed before its record is written, writing nothing (W2 b)', async () => {
        const files = followService();
        points['before-follow-record'] = () => void records.delete(A);
        await expect(follow(files, out('notes.txt'))).rejects.toThrow(new Error(`unknown app session: ${A}`));
        expect(existsSync(linksFile)).toBe(false);
        expect(followLog).toEqual([]);
        records.set(A, record(root));
        expect(await follow(files, out('notes.txt'))).toEqual(LINKED);
      });

      it('fails a follow whose record cannot be written: nothing is held, and a later read is refused (X5.9)', async () => {
        chmodSync(join(profile, 'sessions'), 0o500);
        const files = followService();
        await expect(follow(files, out('notes.txt'))).rejects.toThrow();
        chmodSync(join(profile, 'sessions'), 0o700);
        await expect(shown(files, A, out('notes.txt'))).rejects.toThrow(new Error(OUT));
        expect(existsSync(linksFile)).toBe(false);
        expect(followLog).toEqual([]);
        expect(await follow(files, out('notes.txt'))).toEqual(LINKED);
      });
    });
  });

  // UX wave U6b-4a (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4a-open-in.md, decision 1): "Open in"'s admission. The
  // working folder as U8c-2 admits it; a path by the outside save's rule; the real path, which main launches with.
  describe('Open in’s admission (files.admit)', () => {
    it('admits the working folder by its real path, and refuses one U8c-2 does not admit or that is gone', async () => {
      const files = outsideService();
      expect(await files.admit({ appSessionId: A })).toEqual({ path: root, kind: 'folder' });
      records.set(B, { ...record(root), agentFolder: { checkout: outside, cwd: outside, branch: null, linked: true } }); // no work tree of root's repository
      await expect(files.admit({ appSessionId: B })).rejects.toThrow(new Error(OUT));
      records.set(H, record(at('gone')));
      await expect(files.admit({ appSessionId: H })).rejects.toThrow(new Error(OUT));
      await expect(files.admit({ appSessionId: 'Z' as AppSessionId })).rejects.toThrow('unknown app session: Z');
    });

    it('admits a file and a folder inside the folders by their real paths, through a link in the path as given too', async () => {
      const files = outsideService();
      expect(await files.admit({ appSessionId: A, path: inRoot('src', 'a.ts') })).toEqual({ path: inRoot('src', 'a.ts'), kind: 'file' });
      expect(await files.admit({ appSessionId: A, path: inRoot('src') })).toEqual({ path: inRoot('src'), kind: 'folder' });
      symlinkSync(inRoot('src'), at('src-link'));
      records.set(B, record(at('src-link')));
      expect(await files.admit({ appSessionId: B, path: join(at('src-link'), 'a.ts') })).toEqual({ path: inRoot('src', 'a.ts'), kind: 'file' });
    });

    it('admits outside the folders what a save would write (named, chosen, sent), and refuses a result’s name, an added record, an unnamed file and MAWS’s own', async () => {
      naming.set(A, { [out('named.txt')]: 'counted', [out('result.txt')]: 'result' });
      sentBy.set(A, [out('sent.txt')]);
      library.set(A, [out('added.txt'), out('sent.txt')]);
      const files = outsideService();
      await files.grant(A, out('chosen.txt'));
      for (const name of ['named.txt', 'chosen.txt', 'sent.txt']) expect(await files.admit({ appSessionId: A, path: out(name) }), name).toEqual({ path: out(name), kind: 'file' });
      for (const name of ['result.txt', 'added.txt', 'unnamed.txt']) await expect(files.admit({ appSessionId: A, path: out(name) }), name).rejects.toThrow(new Error(OUT));
      records.set(H, record(base));
      await expect(files.admit({ appSessionId: H, path: join(profile, 'settings.json') })).rejects.toThrow(new Error(OUT));
    });

    // Review of 785e66161, finding 1: outside the session's roots the evidence is of one file, so only a regular file is
    // admitted there; a directory only under a root (and a terminal is handed only a folder the daemon admitted)
    it('refuses a directory outside the folders though the transcript names it, and the folder of a file admitted alone', async () => {
      naming.set(A, counted(join(outside, 'dirs'), out('named.txt')));
      const files = outsideService();
      await expect(files.admit({ appSessionId: A, path: join(outside, 'dirs') })).rejects.toThrow(new Error(OUT));
      expect(await files.admit({ appSessionId: A, path: out('named.txt') })).toEqual({ path: out('named.txt'), kind: 'file' });
      await expect(files.admit({ appSessionId: A, path: outside })).rejects.toThrow(new Error(OUT));
    });

    // Finding 3: the folder is confirmed again after its admission, through an open with no link and the opened object's
    // identity, against the real path the admission checked
    it('refuses the working folder when it is replaced after its admission', async () => {
      const files = outsideService();
      points['before-open'] = () => swapToLink(root, outside);
      await expect(files.admit({ appSessionId: A })).rejects.toThrow(new Error(OUT));
      restore(root);
      points['after-open'] = () => {
        renameSync(root, `${root}.away`);
        mkdirSync(root); // another directory at the same path once the first is open: the identity differs
      };
      await expect(files.admit({ appSessionId: A })).rejects.toThrow(new Error(OUT));
    });

    // Finding 4: MAWS's own folders are no working folder an app is handed
    it('refuses a working folder that is one of MAWS’s own folders', async () => {
      records.set(H, record(profile));
      const files = outsideService();
      await expect(files.admit({ appSessionId: H })).rejects.toThrow(new Error(OUT));
    });
  });
});

// Linux (P5 O3-E M2 fix round 1): the kernel ignores O_NOFOLLOW_ANY, so the service walks real0's ancestors (an lstat
// each, none a link), opens with O_NOFOLLOW, and takes the descriptor only if its own path (/proc/self/fd) is real0. A
// link at the last component or above it, there at the walk or put there after it, is refused at the open: no
// descriptor to outside bytes is stat'ed, read or written; readResolved, which has no roots, opens the same way (fix
// round 2). The Linux unit job runs these; macOS's cases are above.
describe.runIf(process.platform === 'linux')('files service on Linux: no link on the way to the open', () => {
  const ORIGINAL = 'export const a = 1;\n';
  const file = () => inRoot('src', 'a.ts');
  const outsideFile = () => join(outside, 'src', 'a.ts');
  beforeEach(() => writeFileSync(outsideFile(), ORIGINAL));
  const reached = () => {}; // `after-open`: deleted once reached, so still there when no descriptor was taken

  describe.each([
    ['read', () => service().read({ appSessionId: A, path: file() })],
    ['readResolved', () => service().readResolved({ path: file() })], // library.read's reach: read's rules, no roots (§D)
  ] as const)('%s', (_name, attempt) => {
    it('refuses a last component replaced by an outside link before the open, at the open (ELOOP)', async () => {
      points['before-open'] = () => {
        unlinkSync(file());
        symlinkSync(outsideFile(), file());
      };
      points['after-open'] = reached;
      const open = vi.spyOn(fs.promises, 'open');
      await expect(attempt()).rejects.toThrow(new Error(OUT));
      await expect(open.mock.results[0]!.value).rejects.toMatchObject({ code: 'ELOOP' });
      expect(points['after-open']).toBe(reached);
      expect(readFileSync(outsideFile(), 'utf8')).toBe(ORIGINAL);
    });

    it('refuses an ancestor swapped to an outside link before the walk, opening nothing', async () => {
      points['before-open'] = () => swapToLink(inRoot('src'), join(outside, 'src'));
      const open = vi.spyOn(fs.promises, 'open');
      try {
        await expect(attempt()).rejects.toThrow(new Error(OUT));
        expect(open).not.toHaveBeenCalled();
        expect(readFileSync(outsideFile(), 'utf8')).toBe(ORIGINAL);
      } finally {
        restore(inRoot('src'));
      }
    });

    it('refuses an ancestor swapped to an outside link between the walk and the open, by the descriptor’s own path', async () => {
      points['after-walk'] = () => swapToLink(inRoot('src'), join(outside, 'src'));
      points['after-open'] = reached;
      const open = vi.spyOn(fs.promises, 'open');
      try {
        await expect(attempt()).rejects.toThrow(new Error(OUT));
        expect(open).toHaveBeenCalledTimes(1);
        await expect(open.mock.results[0]!.value).resolves.toBeDefined(); // the open followed the link: refused after it
        expect(points['after-open']).toBe(reached);
        expect(readFileSync(outsideFile(), 'utf8')).toBe(ORIGINAL);
      } finally {
        restore(inRoot('src'));
      }
    });
  });
});
