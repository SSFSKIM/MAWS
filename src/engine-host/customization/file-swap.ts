// A workspace belongs to a change only by its record in Claude's folder. It sits on the destination volume, even
// behind a link. Its slots have no .md suffix: an instruction there must never count as another rule.
//
// Before the first move, both names and the identities of the entries are on disk. Only a whole old copy can be
// in "was". "spent" may be half gone: it was already kept on another volume. Neither age nor a name owns a folder.
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, cp, link, lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm, rmdir, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import * as z from 'zod';
import { REPLACED_DAYS, REPLACED_FOLDER, type Kept } from '@shared/customized/act-files';
import { readableInside, within, type Home } from '@shared/machine/home-folders';
import { isAlive, isSameProcess, procStartOf } from '../supervisor-files';
import { trashPath } from '../../mawsd/trash';

const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';
const requireIt = (ok: boolean): void => { if (!ok) throw new Error('not this workspace'); };

/** The inode lasts across a remount. Device numbers only tell us which entries share a volume now. */
const identity = async (path: string, on?: bigint): Promise<string | null> => {
  try {
    const { dev, ino } = await lstat(path, { bigint: true });
    requireIt(on === undefined || on === dev);
    return String(ino);
  } catch (error) { if (missing(error)) return null; throw error; }
};

/** Only an owned copy, never the live tree. Deleting from a read-only folder needs write access to that folder,
 * not to any file in it or anything behind a link. */
async function discard(path: string): Promise<void> {
  try { await rm(path, { recursive: true, force: true }); }
  catch (error) {
    if (!['EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    const writable = async (dir: string): Promise<void> => {
      const info = await lstat(dir);
      if (!info.isDirectory()) return;
      if ((info.mode & 0o700) !== 0o700) await chmod(dir, (info.mode & 0o777) | 0o700);
      for (const entry of await readdir(dir, { withFileTypes: true })) if (entry.isDirectory()) await writable(join(dir, entry.name));
    };
    await writable(path);
    await rm(path, { recursive: true, force: true });
  }
}

/** Every parent below the known root is still a real directory, not a link. */
async function directories(root: string, to: string, make = false): Promise<void> {
  requireIt(within(to, root) && resolve(to) === to);
  let path = root;
  for (const part of to.slice(root.length).split('/').filter(Boolean)) {
    path = join(path, part);
    if (make) await mkdir(path, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
    requireIt((await lstat(path)).isDirectory());
  }
}

// Publish only a complete record. A crash while writing leaves an empty workspace, never a move to recover.
async function record(path: string, data: object): Promise<void> {
  const part = path + '.part';
  const handle = await open(part, 'wx', 0o600);
  try {
    try { await handle.writeFile(JSON.stringify(data)); await handle.sync(); } finally { await handle.close(); }
    requireIt(await identity(path) === null);
    await rename(part, path);
  } catch (error) {
    await unlink(part);
    throw error;
  }
}
async function read(path: string): Promise<unknown> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    requireIt(info.isFile() && info.size <= 32_768 && info.nlink === 1 && (info.mode & 0o077) === 0 && info.uid === process.getuid?.());
    return JSON.parse(await handle.readFile('utf8'));
  } finally { await handle.close(); }
}

const Receipt = z.strictObject({ dir: z.string(), name: z.string(), entry: z.string(), until: z.number() });
const receipt = (dir: string) => join(dirname(dirname(dir)), `.kept-${basename(dir)}.json`);

/** The person may keep their data on another volume. From maws down the folders have to be ours. */
async function replacements(home: string, make = false): Promise<string> {
  const written = REPLACED_FOLDER.replace('~', home);
  const share = dirname(dirname(written));
  if (make) await mkdir(share, { recursive: true, mode: 0o700 });
  const data = await realpath(share);
  const folder = join(data, basename(dirname(written)), basename(written));
  await directories(data, folder, make);
  return folder;
}

/** Move the old entry whole, or copy it without touching it. Only the workspace disposes of a copy. */
async function keep(path: string, place: string, { home, platform }: Home): Promise<Kept> {
  const name = basename(place);
  if (platform === 'darwin') {
    await trashPath(path, { platform, home, env: process.env, detached: name });
    return 'trash';
  }
  const folder = await replacements(home, true);
  const own = await mkdtemp(join(folder, `${new Date().toISOString().slice(0, 10)}-`));
  const to = join(own, name);
  try {
    await rename(path, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') { await rmdir(own).catch(() => {}); throw error; }
    try { await cp(path, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, force: false, errorOnExist: true }); }
    catch (failed) { await discard(own).catch(() => {}); throw failed; }
  }
  // Already kept. A failure to record expiry must not trigger rollback or authorize later deletion.
  try { await record(receipt(own), { dir: await identity(own), name, entry: await identity(to), until: Date.now() + REPLACED_DAYS * 86_400_000 }); }
  catch { /* Leave it kept. */ }
  return 'folder';
}

export async function sweepReplaced(home: string, now: number): Promise<void> {
  const folder = await replacements(home).catch(() => null);
  if (!folder) return;
  for (const name of await readdir(folder).catch((): string[] => [])) {
    if (!/^\d{4}-\d\d-\d\d-[A-Za-z0-9]{6}$/.test(name) || Date.parse(name.slice(0, 10)) + REPLACED_DAYS * 86_400_000 > now) continue;
    const own = join(folder, name);
    try {
      const r = Receipt.parse(await read(receipt(own)));
      const { dev } = await lstat(folder, { bigint: true });
      if (r.until > now || r.dir !== await identity(own, dev) || !(await lstat(own)).isDirectory()) continue;
      const entries = await readdir(own);
      if (entries.length !== 1 || entries[0] !== r.name || r.entry !== await identity(join(own, r.name), dev)) continue;
      await discard(join(own, r.name));
      await rmdir(own);
      await unlink(receipt(own));
    } catch { /* Not known to be ours, or in use. */ }
  }
}

const Swap = z.strictObject({
  pid: z.number().int().positive(), procStart: z.string(), place: z.string(), parent: z.string(), box: z.string(), was: z.string().nullable(), made: z.string().nullable(),
});
type Swap = z.infer<typeof Swap>;
const active = new Set<string>();
let ownStart: string | null = null;
const registry = (root: string, id: string) => join(root, `.maws-swap-${id}.json`);
const slots = (place: string, id: string) => {
  const box = join(dirname(place), `.maws-${id}`);
  return { box, was: join(box, 'was'), made: join(box, 'new'), spent: join(box, 'spent') };
};
type Slots = ReturnType<typeof slots>;

async function checked(file: string, s: Swap, paths: Slots): Promise<bigint> {
  requireIt(JSON.stringify(await read(file)) === JSON.stringify(s));
  const parent = await lstat(dirname(s.place), { bigint: true });
  requireIt(parent.isDirectory() && String(parent.ino) === s.parent && await identity(paths.box, parent.dev) === s.box && (await lstat(paths.box)).isDirectory());
  for (const name of await readdir(paths.box)) {
    const expected = name === 'was' || name === 'spent' ? s.was : name === 'new' ? s.made : null;
    requireIt(expected !== null && await identity(join(paths.box, name), parent.dev) === expected);
  }
  return parent.dev;
}

async function clean(file: string, s: Swap, paths: Slots): Promise<void> {
  await checked(file, s, paths);
  if (await identity(paths.was) !== null) return; // the only copy may still be here
  for (const path of [paths.made, paths.spent]) await discard(path);
  await rmdir(paths.box);
  await unlink(file);
}

async function retained(paths: Slots, place: string, where: Home, save?: (path: string) => Promise<Kept>): Promise<Kept> {
  const kept = await (save ? save(paths.was) : keep(paths.was, place, where));
  // A move leaves no source. A cross-volume copy leaves the whole source; retire it before any recursive cleanup.
  if (await identity(paths.was) !== null) await rename(paths.was, paths.spent);
  return kept;
}

/** Nobody resumes a change. Put back a missing old entry; where its replacement landed, keep the old one. */
async function mendOne(root: string, where: Home, file: string, id: string, s: Swap): Promise<void> {
  const parent = dirname(s.place);
  requireIt(resolve(s.place) === s.place && readableInside(parent, where, () => false));
  await directories(within(parent, root) ? root : where.home, parent);
  const paths = slots(s.place, id);
  if (await identity(paths.box) === null) {
    // Cleanup can end between removing the empty box and unlinking its record.
    requireIt(await identity(parent) === s.parent && JSON.stringify(await read(file)) === JSON.stringify(s));
    await unlink(file);
    return;
  }
  const dev = await checked(file, s, paths);
  if (await identity(paths.was, dev) !== null) {
    const current = await identity(s.place, dev);
    if (current === null) await rename(paths.was, s.place);
    else if (current === s.was) await unlink(paths.was); // both names still refer to the old instruction
    else await retained(paths, s.place, where);
  }
  await clean(file, s, paths);
}

/** One person's missing checkout or a swap still in progress withholds just its own destination. */
async function mend(root: string, where: Home): Promise<ReadonlySet<string>> {
  const pending = new Set<string>();
  for (const name of await readdir(root)) {
    const id = /^\.maws-swap-([a-f0-9-]{36})\.json$/.exec(name)?.[1];
    if (!id) continue;
    const file = registry(root, id);
    let s: Swap;
    try { s = Swap.parse(await read(file)); }
    catch { continue; } // vanished meanwhile, or not a record we can trust
    try {
      if (active.has(file) || (s.pid !== process.pid && isSameProcess(s, { isAlive, procStartOf }))) pending.add(s.place);
      else await mendOne(root, where, file, id, s);
    } catch {
      if (await identity(file).catch(() => true) !== null) pending.add(s.place);
    }
  }
  return pending;
}

const mending = new Map<string, Promise<ReadonlySet<string>>>();
export function recover(root: string, where: Home): Promise<ReadonlySet<string>> {
  const running = mending.get(root);
  if (running) return running;
  const work = mend(root, where).finally(() => mending.delete(root));
  mending.set(root, work);
  return work;
}

export class Moved extends Error {
  /** Set only when the old inode changed during publication and has been kept. */
  constructor(readonly kept?: Kept) { super(); }
}

type Change = {
  root: string; where: Home; place: string; old: boolean; kind: 'file' | 'folder' | 'remove';
  prepare(path: string): Promise<void>;
  again(): Promise<void>;
  halt(): void;
  save?: (path: string) => Promise<Kept>;
  /** Settings and scripts: compare the linked file either side of the rename. */
  matches?(path: string, which: 'old' | 'published'): Promise<boolean>;
};

/** Stage and commit on the destination volume. A failed rollback leaves "was" and the record for recovery. */
export async function swap({ root, where, place, old, kind, prepare, again, halt, save, matches }: Change): Promise<Kept | null> {
  const id = randomUUID();
  const file = registry(root, id);
  const paths = slots(place, id);
  const { box, made, was } = paths;
  await mkdir(box, { mode: 0o700 });
  active.add(file);
  let written = false;
  let s: Swap | undefined;
  try {
    if (kind === 'folder') await mkdir(made, { mode: old ? (await lstat(place)).mode & 0o777 : 0o755 });
    if (kind === 'file') await (await open(made, 'wx', 0o600)).close();
    s = { pid: process.pid, procStart: (ownStart ??= procStartOf(process.pid)) ?? '', place, parent: (await identity(dirname(place)))!, box: (await identity(box))!, was: await identity(place), made: await identity(made) };
    if ((s.was !== null) !== old) throw new Moved();
    await record(file, s);
    written = true;
    if (kind !== 'remove') await prepare(made);
    await again();
    const dev = await checked(file, s, paths);
    if (await identity(place, dev) !== s.was) throw new Moved();
    requireIt(await identity(made) === s.made && await identity(was) === null);
    halt();
    if (!old) {
      if (kind === 'file') await link(made, place).catch((error: NodeJS.ErrnoException) => {
        if (matches && error.code === 'EEXIST') throw new Moved();
        throw error;
      });
      else await rename(made, place);
      return null;
    }
    if (kind === 'file') await link(place, was);
    else await rename(place, was); // removal detaches even a link, never its target
    if (matches && await identity(was) !== s.was) {
      // Another rename won before the link. Its inode isn't the one in our record.
      await retained(paths, place, where, save);
      throw new Moved();
    }
    let kept: Kept;
    let changed = false;
    try {
      if (matches) {
        // A new Claude must always find the deny rules, even if we crash now.
        // Compare the actual linked inode and leave only the rename after lstat.
        if (!await matches(was, 'old')) throw new Moved();
        halt();
        if (await identity(place) !== s.was) throw new Moved();
      }
      if (kind !== 'remove') await rename(made, place);
      if (matches) changed = !await matches(was, 'old').catch(() => false);
      kept = await retained(paths, place, where, save);
    } catch (error) {
      const now = await checked(file, s, paths);
      if (await identity(was, now) === s.was) {
        const current = await identity(place, now);
        if (current === null) await rename(was, place);
        else if (current === s.was) await unlink(was);
        else if (current === s.made) {
          // An editor may have saved in place since publication. Leave its save live and "was" for recovery.
          if (matches && (!await matches(place, 'published').catch(() => false) || await identity(place, now) !== s.made)) throw error;
          if (kind === 'folder') await rename(place, made);
          await rename(was, place);
        }
      }
      throw error;
    }
    if (changed) throw new Moved(kept);
    return kept;
  } finally {
    try {
      if (s && written) await clean(file, s, paths).catch(() => {});
      else {
        // Before publication only the empty slot can be ours.
        if (kind === 'folder') await rmdir(made).catch(() => {});
        if (kind === 'file') await unlink(made).catch(() => {});
        await rmdir(box).catch(() => {});
      }
    } finally { active.delete(file); }
  }
}
