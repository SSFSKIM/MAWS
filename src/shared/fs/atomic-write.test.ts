import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { atomicWriteChunks, atomicWriteFile, atomicWriteFileSync } from './atomic-write';

const disk = vi.hoisted(() => ({ syncFails: false, opens: 0 }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, fsyncSync: (fd: number) => {
    if (disk.syncFails) throw new Error('sync failed');
    fs.fsyncSync(fd);
  } };
});
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  const open: typeof fs.open = async (...args) => {
    disk.opens += 1;
    const handle = await fs.open(...args);
    const sync = handle.sync.bind(handle);
    handle.sync = async () => {
      if (disk.syncFails) throw new Error('sync failed');
      await sync();
    };
    return handle;
  };
  return { ...fs, open };
});
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'maws-atomic-sync-')); });
afterEach(() => { disk.syncFails = false; rmSync(dir, { recursive: true, force: true }); });

it.each(['async', 'sync'])('%s refuses replacement if flushing the descriptor fails, cleans up, and can retry', async (mode) => {
  const file = join(dir, 'saved.txt');
  writeFileSync(file, 'original');
  const write = () => mode === 'async' ? atomicWriteFile(file, 'replacement') : atomicWriteFileSync(file, 'replacement');
  disk.syncFails = true;
  await expect(Promise.resolve().then(write)).rejects.toThrow('sync failed');
  expect(readFileSync(file, 'utf8')).toBe('original');
  expect(readdirSync(dir)).toEqual(['saved.txt']);
  disk.syncFails = false;
  await write();
  expect(readFileSync(file, 'utf8')).toBe('replacement');
  expect(readdirSync(dir)).toEqual(['saved.txt']);
});

it.each(['async', 'sync'])('%s creates and replaces files with 229–255-byte basenames without leaving temporary files', async (mode) => {
  for (let length = 229; length <= 255; length += 1) {
    const file = join(dir, 'a'.repeat(length));
    const write = (text: string) => mode === 'async' ? atomicWriteFile(file, text) : atomicWriteFileSync(file, text);
    await write('first');
    expect(readFileSync(file, 'utf8')).toBe('first');
    await write('replacement');
    expect(readFileSync(file, 'utf8')).toBe('replacement');
  }
  expect(readdirSync(dir)).toHaveLength(27);
});

// The stored index's binary variant (docs/doperpowers/specs/2026-12-19-stored-index-design.md, SB-13, SB-17): chunks
// written in order, fsynced, and renamed only if the commit check still answers yes at the rename.
it('writes binary chunks in order as one 0600 file and answers the inode it renamed into place', async () => {
  const file = join(dir, 'checkpoint.bin');
  const stats = await atomicWriteChunks(file, [Buffer.from([1, 2]), new Uint8Array([3]), Buffer.alloc(0), Buffer.from('end')]);
  expect([...readFileSync(file)]).toEqual([1, 2, 3, ...Buffer.from('end')]);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(stats?.ino).toBe(statSync(file).ino);
  expect(readdirSync(dir)).toEqual(['checkpoint.bin']);
});

it('a forget during the parent stat refuses before even opening a temp file', async () => {
  const before = disk.opens;
  let owns = true;
  const pending = atomicWriteChunks(join(dir, 'checkpoint.bin'), [Buffer.from('private')], () => owns);
  owns = false;
  expect(await pending).toBeNull();
  expect(disk.opens).toBe(before);
  expect(readdirSync(dir)).toEqual([]);
});

it('asks the commit check again after the data is synced, and on a refusal leaves the old file and no temporary file', async () => {
  const file = join(dir, 'checkpoint.bin');
  writeFileSync(file, 'old');
  let asked = 0;
  const refused = await atomicWriteChunks(file, [Buffer.from('new')], () => {
    asked += 1;
    if (asked === 1) return true;
    expect(readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toHaveLength(1);
    return false;
  });
  expect(refused).toBeNull();
  expect(asked).toBe(2);
  expect(readFileSync(file, 'utf8')).toBe('old');
  expect(readdirSync(dir)).toEqual(['checkpoint.bin']);
});

it('removes its temporary file when the sync fails, without asking for rename', async () => {
  const file = join(dir, 'checkpoint.bin');
  disk.syncFails = true;
  const commit = vi.fn(() => true);
  await expect(atomicWriteChunks(file, [Buffer.from('new')], commit)).rejects.toThrow('sync failed');
  expect(commit).toHaveBeenCalledTimes(1); // the admission before open only
  expect(readdirSync(dir)).toEqual([]);
});
