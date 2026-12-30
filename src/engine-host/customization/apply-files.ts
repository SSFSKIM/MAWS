// A skill or an instruction from another machine put here, or taken away (RW10 G11, P4; docs/doperpowers/specs/2026-12-30-
// rw10-g11-machine-setup-design.md, "Files"; the items, src/shared/customized/act-files.ts).
//
// - Only below Claude's folder, and where a link of it leads within the home: what would be written is where the look's walk
//   says that it is. A link to a skill's folder, or to a file, is kept, and what it leads to is written. A link *in* a skill
//   is left as it is: a file behind one belongs to something else as well, so an item that would change it isn't done.
// - The new one is made whole beside the old one, the old one is looked at once more, and then it is put in its place: a
//   file by one rename, a folder by two with nothing between them. A folder's new one is a copy of the old one, so what only
//   this machine has in it stays.
// - What was there is kept, in the Trash of a Mac or in a folder of MAWS's here for a while. Where it can't be kept it is
//   put back and nothing is changed.
// - What a process that ended in the middle left behind is put right by the next item in that folder: an old one that has
//   no new one goes back.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, cp, link, lstat, mkdir, mkdtemp, open, readdir, rename, rm, rmdir, stat, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type * as z from 'zod';
import type { FileEndSchema } from '@shared/customized/act';
import { REPLACED_DAYS, REPLACED_FOLDER, sizeOf, skillFileMark, textMark, type FileItem, type InBundle, type Kept } from '@shared/customized/act-files';
import { trashFor } from '../../services/sessions/e2e-trash';
import { trashPath } from '../../mawsd/trash';
import { lookingAt, skillAt, textAt, type Found, type Where } from './files';
import type { Looking } from './look';

type End = z.infer<typeof FileEndSchema>;
/** The key of the look it was asked by, and Claude's folder here as that look had it. */
export interface Asked { key: string; folder: string }
export interface ApplyFilesDeps {
  captureEnv(): Promise<Record<string, string>>;
  platform?: NodeJS.Platform;
  /** Tests: what happens between the new one made and the last look. */
  before?(): Promise<void>;
  /** Tests: another way to keep what was there. */
  keep?(path: string): Promise<Kept>;
}

const refused = (why: NonNullable<End['why']>): End => ({ is: 'refused', why });
class No extends Error { constructor(readonly end: End) { super(end.is); } }
const BOX = /^\.maws-[A-Za-z0-9]{6}(?:\.tmp)?$/;
/** A box this old is nobody's any more. */
const LEFT_MS = 10 * 60_000;
const none = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';
const thereIs = async (path: string) => { try { return await lstat(path); } catch (error) { if (none(error)) return null; throw error; } };

/** The Trash of a Mac; elsewhere a folder of MAWS's own, by the day. */
export async function keepIt(path: string, { home, platform }: Where): Promise<Kept> {
  if (platform === 'darwin') {
    await trashFor(process.env, (each) => trashPath(each, { platform, home, env: process.env }))(path);
    return 'trash';
  }
  const folder = REPLACED_FOLDER.replace('~', home);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const own = await mkdtemp(join(folder, `${new Date().toISOString().slice(0, 10)}-`));
  const to = join(own, basename(path));
  try {
    await rename(path, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') { await rmdir(own).catch(() => {}); throw error; }
    await cp(path, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    await rm(path, { recursive: true, force: true });
  }
  return 'folder';
}
/** What was kept in that folder for its time goes. */
export async function sweepReplaced(home: string, now: number): Promise<void> {
  const folder = REPLACED_FOLDER.replace('~', home);
  for (const name of await readdir(folder).catch((): string[] => [])) {
    const day = /^(\d{4}-\d\d-\d\d)-[A-Za-z0-9]{6}$/.exec(name)?.[1];
    if (day !== undefined && Date.parse(day) + (REPLACED_DAYS + 1) * 86_400_000 <= now) await rm(join(folder, name), { recursive: true, force: true }).catch(() => {});
  }
}

export class ApplyingFiles {
  constructor(private readonly deps: ApplyFilesDeps) {}

  async one({ key, folder }: Asked, item: FileItem, bundle: string | undefined, stopped: () => boolean): Promise<End> {
    const env = await this.deps.captureEnv();
    const home = env.HOME || homedir();
    const where: Where = { home, folder: env.CLAUDE_CONFIG_DIR || join(home, '.claude'), platform: this.deps.platform ?? process.platform };
    if (where.folder !== folder) return { is: 'changed' };
    const keep = this.deps.keep ?? ((path: string) => keepIt(path, where));
    void sweepReplaced(home, Date.now());
    const halt = (): void => { if (stopped()) throw new No({ is: 'stopped' }); };
    try {
      const skill = item.do.startsWith('skill-');
      const look = async (): Promise<{ l: Looking; found: Found }> => {
        const l = await lookingAt(where, key); // a look has a bound of its own, so each is a new one
        if (l === null) throw new No(refused('elsewhere'));
        return { l, found: await (skill ? skillAt(l, item.id) : textAt(l, item.id)) };
      };
      /** Throws the end of an item that isn't to be begun, with everything as it is now. */
      const judge = ({ l, found }: { l: Looking; found: Found }): void => {
        if (found.is === 'elsewhere') throw new No(refused('elsewhere'));
        if (item.do === 'skill-remove' || item.do === 'text-remove') { if (found.is === 'absent') throw new No({ is: 'already' }); } else if (found.is === 'there' && this.#same(l, item, found, wanted)) throw new No({ is: 'already' });
        if (found.is === 'other') throw new No(item.was === 'absent' ? refused('taken') : { is: 'changed' });
        if ((found.is === 'absent' ? 'absent' : found.word) !== item.was) throw new No({ is: 'changed' });
      };
      const wanted = item.do === 'skill-put' || item.do === 'text-put' ? await this.#read(item, bundle) : [];

      const first = await look();
      judge(first);
      halt();
      if (item.do === 'skill-remove' || item.do === 'text-remove') {
        const entry = await this.#entry(first.l, skill ? `skills/${item.id}` : item.id);
        await this.deps.before?.();
        judge(await look());
        const kept = await keep(entry); // the link itself, where it is one: what it leads to is somebody's folder of its own
        return { is: 'done', kept };
      }
      const place = first.found.is === 'there' ? first.found.real : await this.#made(first.l, skill ? `skills/${item.id}` : item.id);
      const beside = dirname(place);
      const held = await stat(beside);
      for (const folder of new Set([beside, first.l.root])) await this.#mend(folder, keep);
      const again = async (): Promise<void> => {
        halt();
        const now = await look();
        judge(now);
        if (now.found.is === 'there' && now.found.real !== place) throw new No({ is: 'changed' });
        const at = await stat(beside).catch(() => null);
        if (at === null || at.ino !== held.ino || at.dev !== held.dev) throw new No({ is: 'changed' });
      };
      const kept = item.do === 'skill-put' ? await this.#putFolder(item, wanted, place, first.found.is === 'there', again, keep, halt) : await this.#putFile(item, wanted[0]!, place, first.found.is === 'there', first.l.root, again, keep);
      const { l, found } = await look();
      if (found.is !== 'there' || !this.#same(l, item, found, wanted)) return { is: 'unknown' };
      return { is: 'done', ...(kept !== null && { kept }) };
    } catch (error) {
      return error instanceof No ? error.end : refused('disk');
    }
  }

  /** The bytes that go, file after file; those of a bundle that isn't the one it was are none. */
  async #read(item: Extract<FileItem, { do: 'skill-put' | 'text-put' }>, bundle: string | undefined): Promise<Buffer[]> {
    const files = item.do === 'skill-put' ? item.files : [{ size: item.size }];
    const all = Buffer.alloc(item.do === 'skill-put' ? sizeOf(item.files) : item.size);
    const from: InBundle | undefined = item.bundle;
    if (from !== undefined) {
      if (bundle === undefined) throw new Error('no bundle');
      const handle = await open(bundle, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const { bytesRead } = await handle.read(all, 0, all.length, from.from);
        if (bytesRead !== all.length) throw new Error('a bundle that ends early');
      } finally { await handle.close(); }
    }
    let at = 0;
    return files.map(({ size }) => all.subarray(at, (at += size)));
  }

  /** Whether what would be written is there already. */
  #same(l: Looking, item: Extract<FileItem, { do: 'skill-put' | 'text-put' }>, found: Extract<Found, { is: 'there' }>, wanted: readonly Buffer[]): boolean {
    const digest = (at: number) => createHash('sha256').update(wanted[at]!).digest('hex');
    if (found.files === null) return false;
    if (item.do === 'text-put') return found.files[0]?.mark === textMark(l.mark, item.id, digest(0), item.program === true);
    const theirs = new Map(found.files.map(({ path, mark }) => [path, mark]));
    return item.files.every(({ path, program }, at) => theirs.get(path) === skillFileMark(l.mark, item.id, path, digest(at), program === true));
  }

  /** The path of a thing with the folder it stands in resolved, and itself not. */
  async #entry(l: Looking, id: string): Promise<string> {
    const path = join(l.root, id);
    const folder = await l.place(dirname(path));
    if (folder === null || typeof folder === 'string') throw new No({ is: 'changed' });
    return join(folder.real, basename(path));
  }

  /** The same for one that isn't there, with the folders that lead to it made where they aren't. */
  async #made(l: Looking, id: string): Promise<string> {
    if ((await thereIs(l.root)) === null) await mkdir(l.root, { recursive: true, mode: 0o700 });
    let real = l.root;
    for (const part of id.split('/').slice(0, -1)) {
      const at = await l.place(join(real, part));
      if (typeof at === 'string') throw new No(refused('elsewhere'));
      if (at === null) await mkdir(join(real, part));
      real = at === null ? join(real, part) : at.real;
    }
    return join(real, basename(id));
  }

  async #putFolder(item: Extract<FileItem, { do: 'skill-put' }>, wanted: readonly Buffer[], place: string, old: boolean, again: () => Promise<void>, keep: (path: string) => Promise<Kept>, halt: () => void): Promise<Kept | null> {
    const box = await mkdtemp(join(dirname(place), '.maws-'));
    const [made, was] = ['new', 'was'].map((each) => join(box, each, basename(place))) as [string, string];
    try {
      await mkdir(dirname(made));
      await mkdir(dirname(was));
      if (old) await cp(place, made, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, mode: constants.COPYFILE_FICLONE });
      else await mkdir(made);
      for (const [at, { path, program }] of item.files.entries()) {
        halt();
        await this.#write(made, path, wanted[at]!, program === true);
      }
      await this.deps.before?.();
      await again();
      if (!old) {
        if ((await thereIs(place)) !== null) throw new No({ is: 'changed' });
        await rename(made, place);
        return null;
      }
      await rename(place, was);
      try {
        await rename(made, place);
      } catch (error) {
        await rename(was, place);
        throw error;
      }
      try {
        return await keep(was);
      } catch (error) {
        await rename(place, made);
        await rename(was, place);
        throw error;
      }
    } finally {
      // an old one that could neither be kept nor put back is what this must never take along
      if ((await thereIs(was).catch(() => true)) === null) await rm(box, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** One file of the new folder. Every step to it is a folder of its own, and it is no link. */
  async #write(folder: string, path: string, bytes: Buffer, program: boolean): Promise<void> {
    const steps = path.split('/');
    let at = folder;
    for (const step of steps.slice(0, -1)) {
      at = join(at, step);
      const is = await thereIs(at);
      if (is === null) await mkdir(at);
      else if (is.isSymbolicLink()) throw new No(refused('linked'));
      else if (!is.isDirectory()) throw new No(refused('taken'));
    }
    const to = join(at, steps.at(-1)!);
    const is = await thereIs(to);
    if (is?.isSymbolicLink()) throw new No(refused('linked'));
    if (is !== null && !is.isFile()) throw new No(refused('taken'));
    if (is !== null) await unlink(to);
    await writeNew(to, bytes, modeOf(is?.mode, program));
  }

  async #putFile(item: Extract<FileItem, { do: 'text-put' }>, bytes: Buffer, place: string, old: boolean, root: string, again: () => Promise<void>, keep: (path: string) => Promise<Kept>): Promise<Kept | null> {
    const box = await mkdtemp(join(root, '.maws-')); // not beside it: a `.md` there would be an instruction for a moment
    const was = join(box, 'kept', basename(place));
    const made = join(dirname(place), `${basename(box)}.tmp`);
    try {
      await writeNew(made, bytes, modeOf(old ? (await lstat(place)).mode : undefined, item.program === true));
      await this.deps.before?.();
      await again();
      if (!old) {
        try { await link(made, place); } catch (error) { throw (error as NodeJS.ErrnoException).code === 'EEXIST' ? new No({ is: 'changed' }) : error; } // never over one that came meanwhile
        return null;
      }
      // the same file under a second name, so that it is kept with whatever is written into it until the last moment
      await mkdir(dirname(was));
      await link(place, was).catch(() => copyFile(place, was));
      await rename(made, place);
      try {
        return await keep(was);
      } catch (error) {
        await rename(was, place);
        throw error;
      }
    } finally {
      await rm(made, { force: true }).catch(() => {});
      await rm(box, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** What an item that ended in the middle left in `folder`. */
  async #mend(folder: string, keep: (path: string) => Promise<Kept>): Promise<void> {
    for (const name of (await readdir(folder)).filter((each) => BOX.test(each))) {
      const box = join(folder, name);
      if (Date.now() - (await lstat(box)).mtimeMs < LEFT_MS) continue;
      for (const each of await readdir(join(box, 'was')).catch((): string[] => [])) {
        const was = join(box, 'was', each);
        await ((await thereIs(join(folder, each))) === null ? rename(was, join(folder, each)) : keep(was));
      }
      for (const each of await readdir(join(box, 'kept')).catch((): string[] => [])) await keep(join(box, 'kept', each)); // of a file, whose place was never empty
      await rm(box, { recursive: true, force: true });
    }
  }
}

const modeOf = (was: number | undefined, program: boolean): number => ((was ?? 0o644) & 0o666) | (program ? 0o100 | (((was ?? 0o644) & 0o044) >> 2) : 0);
async function writeNew(path: string, bytes: Buffer, mode: number): Promise<void> {
  const handle = await open(path, 'wx', 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.chmod(mode | 0o600); // past the umask
    await handle.sync();
  } finally { await handle.close(); }
}
