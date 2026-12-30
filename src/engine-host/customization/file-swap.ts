// A workspace belongs to a change only by its record in Claude's folder. It sits on the destination volume, even
// behind a link. Its slots have no .md suffix: an instruction there must never count as another rule.
//
// Before the first move, both names and the identities of the entries are on disk. Only a whole old copy can be
// in "was". "spent" may be half gone: it was already kept on another volume. Neither age nor a name owns a folder.
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { cp, link, lstat, mkdir, mkdtemp, open, readdir, rename, rm, rmdir, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import * as z from 'zod';
import { REPLACED_DAYS, REPLACED_FOLDER, type Kept } from '@shared/customized/act-files';
import { readableInside, within, type Home } from '@shared/machine/home-folders';
import { trashPath } from '../../mawsd/trash';

const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';
const identity = async (path: string): Promise<string | null> => {
  try {
    const { dev, ino } = await lstat(path, { bigint: true });
    return `${dev}:${ino}`;
  } catch (error) { if (missing(error)) return null; throw error; }
};
const requireIt = (ok: boolean): void => { if (!ok) throw new Error('not this workspace'); };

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

/** Move the old entry whole, or copy it without touching it. Only the workspace disposes of a copy. */
async function keep(path: string, place: string, { home, platform }: Home): Promise<Kept> {
  const name = basename(place);
  if (platform === 'darwin') {
    await trashPath(path, { platform, home, env: process.env, detached: name });
    return 'trash';
  }
  const folder = REPLACED_FOLDER.replace('~', home);
  await directories(home, folder, true);
  const own = await mkdtemp(join(folder, `${new Date().toISOString().slice(0, 10)}-`));
  const to = join(own, name);
  try {
    await rename(path, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') { await rmdir(own).catch(() => {}); throw error; }
    try { await cp(path, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, force: false, errorOnExist: true }); }
    catch (failed) { await rm(own, { recursive: true }).catch(() => {}); throw failed; }
  }
  // Already kept. A failure to record expiry must not trigger rollback or authorize later deletion.
  try { await record(receipt(own), { dir: await identity(own), name, entry: await identity(to), until: Date.now() + REPLACED_DAYS * 86_400_000 }); }
  catch { /* Leave it kept. */ }
  return 'folder';
}

export async function sweepReplaced(home: string, now: number): Promise<void> {
  const folder = REPLACED_FOLDER.replace('~', home);
  try { await directories(home, folder); } catch { return; }
  for (const name of await readdir(folder).catch((): string[] => [])) {
    if (!/^\d{4}-\d\d-\d\d-[A-Za-z0-9]{6}$/.test(name) || Date.parse(name.slice(0, 10)) + REPLACED_DAYS * 86_400_000 > now) continue;
    const own = join(folder, name);
    try {
      const r = Receipt.parse(await read(receipt(own)));
      if (r.until > now || r.dir !== await identity(own) || !(await lstat(own)).isDirectory()) continue;
      const entries = await readdir(own);
      if (entries.length !== 1 || entries[0] !== r.name || r.entry !== await identity(join(own, r.name))) continue;
      await rm(join(own, r.name), { recursive: true });
      await rmdir(own);
      await unlink(receipt(own));
    } catch { /* Not known to be ours, or in use. */ }
  }
}

const Swap = z.strictObject({
  pid: z.number().int().positive(), place: z.string(), parent: z.string(), box: z.string(), was: z.string().nullable(), made: z.string().nullable(), after: z.string().optional(),
});
type Swap = z.infer<typeof Swap>;
const active = new Set<string>();
const registry = (root: string, id: string) => join(root, `.maws-swap-${id}.json`);
const slots = (place: string, id: string) => {
  const box = join(dirname(place), `.maws-${id}`);
  return { box, was: join(box, 'was'), made: join(box, 'new'), after: join(box, 'after'), spent: join(box, 'spent') };
};
type Slots = ReturnType<typeof slots>;

async function checked(file: string, s: Swap, paths: Slots): Promise<void> {
  requireIt(JSON.stringify(await read(file)) === JSON.stringify(s));
  requireIt(await identity(dirname(s.place)) === s.parent && await identity(paths.box) === s.box && (await lstat(paths.box)).isDirectory());
  for (const name of await readdir(paths.box)) {
    const expected = name === 'was' || name === 'spent' ? s.was : name === 'new' ? s.made : name === 'after' ? s.after ?? null : null;
    requireIt(expected !== null && await identity(join(paths.box, name)) === expected);
  }
}

async function clean(file: string, s: Swap, paths: Slots): Promise<void> {
  await checked(file, s, paths);
  if (await identity(paths.was) !== null) return; // the only copy may still be here
  for (const path of [paths.made, paths.spent, paths.after]) await rm(path, { recursive: true, force: true });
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
async function mend(root: string, where: Home): Promise<void> {
  for (const name of await readdir(root)) {
    const id = /^\.maws-swap-([a-f0-9-]{36})\.json$/.exec(name)?.[1];
    if (!id) continue;
    const file = registry(root, id);
    if (active.has(file)) continue;
    const s = Swap.parse(await read(file));
    if (s.pid !== process.pid) {
      try { process.kill(s.pid, 0); continue; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') continue; }
    }
    const parent = dirname(s.place);
    requireIt(resolve(s.place) === s.place && readableInside(parent, where, () => false));
    await directories(within(parent, root) ? root : where.home, parent);
    const paths = slots(s.place, id);
    if (await identity(paths.box) === null) continue;
    await checked(file, s, paths);
    if (await identity(paths.was) !== null) {
      const current = await identity(s.place);
      if (current === null && s.after) {
        // A settings writer never replaces a file even in recovery.
        await install(paths.was, s.place);
        await retained(paths, s.place, where);
      } else if (current === null) await rename(paths.was, s.place);
      else if (current === s.was) await unlink(paths.was); // both names still refer to the old instruction
      else await retained(paths, s.place, where);
    }
    if (s.after && await identity(paths.after) === s.after && await identity(s.place) === s.made) await keep(paths.after, 'after-' + basename(s.place), where);
    await clean(file, s, paths);
  }
}

const mending = new Map<string, Promise<void>>();
export function recover(root: string, where: Home): Promise<void> {
  const running = mending.get(root);
  if (running) return running;
  const work = mend(root, where).finally(() => mending.delete(root));
  mending.set(root, work);
  return work;
}

export class Moved extends Error {}
export class Published extends Error {} // it was installed but its retention couldn't be confirmed

type Change = {
  root: string; where: Home; place: string; old: boolean; kind: 'file' | 'folder' | 'remove';
  prepare(path: string): Promise<void>;
  again(): Promise<void>;
  halt(): void;
  save?: (path: string) => Promise<Kept>;
  /** P5: compare the file actually displaced, publish only into a free name,
   * and keep a separate after-image against a concurrent save from an editor. */
  matches?(path: string): Promise<boolean>;
};

async function install(from: string, to: string): Promise<boolean> {
  try { await link(from, to); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false; throw error; }
}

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
    if (matches) await (await open(paths.after, 'wx', 0o600)).close();
    s = { pid: process.pid, place, parent: (await identity(dirname(place)))!, box: (await identity(box))!, was: await identity(place), made: await identity(made), ...(matches && { after: (await identity(paths.after))! }) };
    if ((s.was !== null) !== old) throw new Moved();
    await record(file, s);
    written = true;
    if (kind !== 'remove') await prepare(made);
    if (matches) await prepare(paths.after);
    await again();
    await checked(file, s, paths);
    if (await identity(place) !== s.was) throw new Moved();
    requireIt(await identity(made) === s.made && await identity(was) === null);
    halt();
    if (matches) {
      if (old) await rename(place, was);
      try {
        if (old && !(await matches(was))) throw new Moved();
        halt();
        if (!(await install(made, place))) throw new Moved();
      } catch (error) {
        // Even when a new inode came in at the last instant, we hold the
        // one that stood there. Restore it only if nobody has written since.
        if (old) {
          await install(was, place);
          await retained(paths, place, where, save);
        }
        throw error;
      }
      try {
        const kept = await keep(paths.after, 'after-' + basename(place), where);
        return old ? await retained(paths, place, where, save) : kept;
      } catch { throw new Published(); }
    }
    if (!old) {
      if (kind === 'file') await link(made, place);
      else await rename(made, place);
      return null;
    }
    if (kind === 'file') await link(place, was);
    else await rename(place, was); // removal detaches even a link, never its target
    try {
      if (kind !== 'remove') await rename(made, place);
      return await retained(paths, place, where, save);
    } catch (error) {
      await checked(file, s, paths);
      if (await identity(was) === s.was) {
        const current = await identity(place);
        if (current === null) await rename(was, place);
        else if (current === s.was) await unlink(was);
        else if (current === s.made) {
          if (kind === 'folder') await rename(place, made);
          await rename(was, place);
        }
      }
      throw error;
    }
  } finally {
    try {
      if (s && written) await clean(file, s, paths).catch(() => {});
      else {
        // Before publication only the empty slot can be ours.
        if (kind === 'folder') await rmdir(made).catch(() => {});
        if (matches) await unlink(paths.after).catch(() => {});
        if (kind === 'file') await unlink(made).catch(() => {});
        await rmdir(box).catch(() => {});
      }
    } finally { active.delete(file); }
  }
}
