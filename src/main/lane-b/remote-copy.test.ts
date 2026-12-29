// A remote file's bytes brought here (P5 O7 M5a, "Open a copy, and Save As of a remote artifact"; M5a-b's fix wave 1):
// through the real files service's reads, a copy is the file's bytes or no copy at all. A text file the service sends as
// `utf8` is copied byte for byte when its text proves it (no replacement character), or when the service's hashed,
// strictly decoded read proves it, and refused otherwise (not UTF-8, or past the hashed read's cap); and a write the OS
// takes in part is written to its end.
import { mkdtemp, open, readdir, readFile, rename, rm, unlink, writeFile, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FILES_READ_MAX_LENGTH } from '@shared/ipc/schema/files';
import { HostCommandError } from '@shared/host/runtime';
import { createFilesService, type FilesService } from '../../services/files/service';
import { createLibraryReads } from '../../services/library/files';
import type { RemoteLink } from '../machines/remote/link';
import { REMOTE_READ_PAGE_BYTES, REMOTE_READ_TRIES } from './remote-files-read';
import { fetchInto, fetchToFile, notByteForByte } from './remote-copy';

/** The OS's writes, as a test makes them: whole (`null`), or at most `n` bytes each. */
const io = vi.hoisted(() => ({ cap: null as number | null }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      const handle = await actual.open(...args);
      const write = handle.write.bind(handle) as (buffer: Uint8Array, offset: number, length: number, position: number) => Promise<{ bytesWritten: number }>;
      handle.write = (async (buffer: Uint8Array, offset: number, length: number, position: number) =>
        write(buffer, offset, io.cap === null ? length : Math.min(io.cap, length), position)) as typeof handle.write;
      return handle;
    },
  };
});

const dirs: string[] = [];
const services: FilesService[] = [];
afterEach(async () => {
  io.cap = null;
  for (const service of services.splice(0)) service.dispose();
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});
const scratch = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'maws-remote-copy-'));
  dirs.push(dir);
  return dir;
};

/** A machine whose `files.read` is the real files service over `path`; each read it answered, with its input. */
function machineOver(path: string) {
  const files = createFilesService({ records: () => null });
  services.push(files);
  const reads: Array<Record<string, unknown>> = [];
  const link = {
    machine: 'FarMachineRef000000000',
    name: 'mini',
    call: async (_name: string, input: { offset?: number; length?: number; hash?: boolean }) => {
      reads.push(input);
      return { ok: true, output: await files.readResolved({ path, ...(input.offset !== undefined && { offset: input.offset }), ...(input.length !== undefined && { length: input.length }), ...(input.hash !== undefined && { hash: input.hash }) }) };
    },
  } as unknown as RemoteLink;
  return { link, reads };
}

const fetch = (link: RemoteLink, to: string) => fetchToFile(link, { appSessionId: 'app-1', path: '/remote/file' } as never, to, 64 * 1024 * 1024, () => {});

describe('a copy is the file’s bytes', () => {
  it('refuses a text-named file that isn’t UTF-8 (the service sends it only as lossy text), the hashed read telling it, rather than write a changed file', async () => {
    const dir = await scratch();
    const legacy = join(dir, 'legacy.txt');
    await writeFile(legacy, Buffer.from([0x61, 0xff, 0x62]));
    const { link, reads } = machineOver(legacy);
    const to = join(dir, 'copy.txt');
    expect(await fetch(link, to)).toEqual({ ok: false, error: expect.objectContaining({ code: 'invalid_input', message: notByteForByte('mini') }) });
    expect(reads.some((read) => read.hash === true)).toBe(true);
    expect(await readdir(dir)).toEqual(['legacy.txt']); // nothing written, no staging file left
  });
});

// P5 O7 M5a review: a remote HTML artifact's Open externally copies its stored entry file through the real library
// service's `library.read` (it once refused every kind but `file`)
describe('a library artifact’s copy', () => {
  it('copies an HTML artifact’s stored entry file byte for byte through library.read', async () => {
    const dir = await scratch();
    const entry = join(dir, 'index.html');
    const bytes = Buffer.from('<!doctype html><h1>Q3 ünïcödé</h1>\n', 'utf8');
    await writeFile(entry, bytes);
    const files = createFilesService({ records: () => null });
    services.push(files);
    const dispatch = async () => ({ ok: true, value: { revision: 3, kind: 'html', name: 'index.html', size: bytes.length, sha256: 'x', path: entry } });
    const library = createLibraryReads({ hosts: { dispatch } as never, files, port: {} as never, env: {}, artifactsRoot: join(dir, 'artifacts') });
    const link = {
      machine: 'FarMachineRef000000000',
      name: 'mini',
      call: async (name: string, input: never) => {
        if (name !== 'library.read') throw new Error(`unexpected ${name}`);
        try {
          return { ok: true, output: await library.read(input) };
        } catch (error) {
          if (error instanceof HostCommandError) return { ok: false, error: error.ipcError };
          throw error;
        }
      },
    } as unknown as RemoteLink;
    const to = join(dir, 'copy.html');
    expect(await fetchToFile(link, { artifactId: '00000000-0000-4000-8000-000000000001', revision: 3 } as never, to, 64 * 1024 * 1024, () => {})).toEqual({ ok: true, value: 'written' });
    expect(await readFile(to)).toEqual(bytes);
  });
});

describe('a copy is written to its end', () => {
  const pdf = Buffer.from('%PDF-1.7 a complete file');
  const link = {
    machine: 'FarMachineRef000000000',
    name: 'mini',
    call: async () => ({ ok: true, output: { encoding: 'base64', content: pdf.toString('base64'), bytes: pdf.length, offset: 0, length: pdf.length, truncated: false, mime: 'application/pdf', hash: null, utf8: null } }),
  } as unknown as RemoteLink;

  it('writes on past a write the OS took in part', async () => {
    const dir = await scratch();
    io.cap = 1;
    expect(await fetch(link, join(dir, 'copy.pdf'))).toEqual({ ok: true, value: 'written' });
    io.cap = null;
    expect(await readFile(join(dir, 'copy.pdf'))).toEqual(pdf);
  });
});

// UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, M3, decision 8; "What one version
// means"; sequences 13 and 14): a file frame's copy of another machine's file, into a descriptor whose name is gone. That a
// copy is one version, that one past the bound writes nothing and that one ending short is refused are
// ../file-frames/index.test.ts's. Every path and byte here is invented.
describe('fetchInto', () => {
  const MiB = 1024 * 1024;
  const SOURCE = { appSessionId: 'app-session-lark-91', path: '/remote/quillon-orchard-5c1/ledger draft.pdf' } as never;

  /** A sink as a frame's copy has it: created, opened read-write, and its name removed before a byte is written. */
  async function nameless(dir: string): Promise<FileHandle> {
    const handle = await open(join(dir, 'sink'), 'wx+', 0o600);
    await unlink(join(dir, 'sink'));
    return handle;
  }
  async function contentsOf(handle: FileHandle): Promise<Buffer> {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(size);
    await handle.read(buffer, 0, size, 0);
    return buffer;
  }
  const sinks: FileHandle[] = [];
  afterEach(async () => {
    for (const sink of sinks.splice(0)) await sink.close().catch(() => {});
  });

  /**
   * A machine whose `files.read` is the real files service over `path`, as `machineOver` above; `before[n]` runs before
   * the `n`th call is answered (a page held while the file is replaced).
   */
  function heldMachine(path: string, before: Record<number, () => Promise<void>> = {}) {
    const files = createFilesService({ records: () => null });
    services.push(files);
    let calls = 0;
    const link = {
      machine: 'FarMachineRef000000000',
      name: 'mini',
      call: async (_name: string, input: { offset?: number; length?: number; hash?: boolean }) => {
        await before[++calls]?.();
        return { ok: true, output: await files.readResolved({ path, ...(input.offset !== undefined && { offset: input.offset }), ...(input.length !== undefined && { length: input.length }), ...(input.hash !== undefined && { hash: input.hash }) }) };
      },
    } as unknown as RemoteLink;
    return { link };
  }
  /** `path` replaced by another file holding `bytes`, put in its place. */
  const replace = (path: string, bytes: Buffer) => async () => {
    await writeFile(`${path}.next`, bytes);
    await rename(`${path}.next`, path);
  };
  async function copy(link: RemoteLink, dir: string) {
    const sink = await nameless(dir);
    sinks.push(sink);
    const seen: Array<{ mime: string; bytes: number }> = [];
    const result = await fetchInto(link, SOURCE, sink, 64 * MiB, () => {}, { label: 'file frame (pdf)', seen: (first) => void seen.push(first) });
    return { sink, seen, result };
  }

  it('a text file larger than the cap with no replacement character is copied', async () => {
    const dir = await scratch();
    const path = join(dir, 'big.log');
    const bytes = Buffer.from(`${'plain log line\n'.repeat(Math.ceil((FILES_READ_MAX_LENGTH + MiB) / 15))}`, 'utf8');
    await writeFile(path, bytes);
    const { link } = heldMachine(path);
    const { sink, seen, result } = await copy(link, dir);
    expect(result).toEqual({ ok: true, value: { written: bytes.length } });
    expect((await contentsOf(sink)).equals(bytes)).toBe(true);
    expect(seen).toEqual([{ mime: 'text/plain', bytes: bytes.length }]);
  });

  it('a text file is copied when its hash proves it, and refused as not byte for byte when its bytes are not UTF-8, within the cap and above it', async () => {
    const dir = await scratch();
    const proven = join(dir, 'notes.txt');
    const valid = Buffer.from('before � after, ünïcödé', 'utf8'); // a replacement character that is the file's own
    await writeFile(proven, valid);
    const copied = await copy(heldMachine(proven).link, dir);
    expect(copied.result).toEqual({ ok: true, value: { written: valid.length } });
    expect((await contentsOf(copied.sink)).equals(valid)).toBe(true);

    const legacy = join(dir, 'legacy.txt');
    await writeFile(legacy, Buffer.from([0x61, 0xff, 0x62]));
    expect((await copy(heldMachine(legacy).link, dir)).result).toEqual({ ok: false, error: expect.objectContaining({ code: 'invalid_input', message: notByteForByte('mini') }) });

    const big = join(dir, 'big.log');
    await writeFile(big, Buffer.concat([Buffer.alloc(FILES_READ_MAX_LENGTH, 0x61), Buffer.from([0xff, 0x0a])]));
    expect((await copy(heldMachine(big).link, dir)).result).toEqual({ ok: false, error: expect.objectContaining({ code: 'invalid_input', message: notByteForByte('mini') }) });
  });

  it('a pass that starts again leaves the descriptor holding only the last pass', async () => {
    const dir = await scratch();
    const path = join(dir, 'report.pdf');
    const longer = Buffer.alloc(5 * MiB, 0x61);
    const shorter = Buffer.alloc(MiB, 0x62); // shorter than the first pass's first page
    await writeFile(path, longer);
    const { link } = heldMachine(path, { 2: replace(path, shorter) });
    const { sink, result } = await copy(link, dir);
    expect(result).toEqual({ ok: true, value: { written: shorter.length } });
    expect((await contentsOf(sink)).equals(shorter)).toBe(true);
  });
});

// RW9 F3: past the hashed read's cap nothing but the version tells one file from another of its size
it('a copy of a file past the hash is of one version, though another of its size replaced it between two pages', async () => {
  const dir = await scratch();
  const SIZE = 9 * 1024 * 1024;
  let calls = 0;
  const link = {
    machine: 'FarMachineRef000000000',
    name: 'mini',
    call: async (_name: string, { offset = 0, length = SIZE }: { offset?: number; length?: number }) => {
      const second = ++calls >= 2;
      const taken = Math.min(length, SIZE - offset);
      return { ok: true, output: { encoding: 'base64', content: Buffer.alloc(taken, second ? 'b' : 'a').toString('base64'), bytes: SIZE, offset, length: taken, truncated: offset + taken < SIZE, mime: 'video/mp4', hash: null, utf8: null, version: second ? 'v2' : 'v1' } };
    },
  } as unknown as RemoteLink;
  expect(await fetch(link, join(dir, 'film.mp4'))).toEqual({ ok: true, value: 'written' });
  expect((await readFile(join(dir, 'film.mp4'))).equals(Buffer.alloc(SIZE, 'b'))).toBe(true);
});

// UX wave U6b-2 (Decision Log 30): for every caller of the inner read, a pass is written only when what it wrote reaches
// the size its first page gave. A machine that keeps the size and stops sending (a later page of no bytes) is read again
// within the tries and then refused as a file that kept changing. Every byte here is invented.
describe('a copy ends at the size its first page gave', () => {
  const SIZE = REMOTE_READ_PAGE_BYTES + 4096;

  /** A machine that answers SIZE bytes and no hash, then ends short: a later page of no bytes. */
  function shortMachine() {
    const reads: Array<Record<string, unknown>> = [];
    const link = {
      machine: 'FarMachineRef000000000',
      name: 'mini',
      call: async (_name: string, input: { offset?: number; length?: number }) => {
        reads.push(input);
        const offset = input.offset ?? 0;
        const length = offset === 0 ? Math.min(input.length ?? SIZE, SIZE) : 0;
        const truncated = offset + length < SIZE;
        return { ok: true, output: { encoding: 'base64', content: Buffer.alloc(length, 0x61).toString('base64'), bytes: SIZE, offset, length, truncated, mime: 'application/pdf', hash: null, utf8: null } };
      },
    } as unknown as RemoteLink;
    return { link, reads };
  }
  const keptChanging = { ok: false, error: expect.objectContaining({ code: 'internal', message: 'files.read: the file kept changing on machine mini while it was copied' }) };

  it('Open externally’s copy whose later page ends short of the size is refused, leaving no file', async () => {
    const dir = await scratch();
    const { link, reads } = shortMachine();
    expect(await fetch(link, join(dir, 'copy.pdf'))).toEqual(keptChanging);
    expect(reads).toHaveLength(2 * REMOTE_READ_TRIES);
    expect(await readdir(dir)).toEqual([]);
  });
});
