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
// - The next look or change repairs an interrupted swap, including one behind a link (./file-swap.ts).
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { cp, lstat, mkdir, open, readdir, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type * as z from 'zod';
import type { FileEndSchema } from '@shared/customized/act';
import { sizeOf, skillFileMark, textMark, type FileItem, type InBundle, type Kept } from '@shared/customized/act-files';
import { holdsKeyForm, isKeyFile } from '@shared/customized/plain';
import { Moved, recover, swap, sweepReplaced } from './file-swap';
import { lookingAt, skillAt, textAt, type Found, type Where } from './files';
import type { Looking } from './look';

export { sweepReplaced } from './file-swap';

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
const none = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';
const thereIs = async (path: string) => { try { return await lstat(path); } catch (error) { if (none(error)) return null; throw error; } };

// On a volume that folds names, lstat can succeed for a spelling that isn't in the directory.
async function exact(path: string) {
  const entry = await thereIs(path);
  if (entry && !(await readdir(dirname(path))).includes(basename(path))) throw new No(refused('alias'));
  return entry;
}

export class ApplyingFiles {
  constructor(private readonly deps: ApplyFilesDeps) {}

  async one({ key, folder }: Asked, item: FileItem, bundle: string | undefined, stopped: () => boolean): Promise<End> {
    const env = await this.deps.captureEnv();
    const home = env.HOME || homedir();
    const where: Where = { home, folder: env.CLAUDE_CONFIG_DIR || join(home, '.claude'), platform: this.deps.platform ?? process.platform };
    if (where.folder !== folder) return { is: 'changed' };
    if (where.platform === 'linux') void sweepReplaced(home, Date.now());
    const halt = (): void => { if (stopped()) throw new No({ is: 'stopped' }); };
    try {
      const skill = item.do.startsWith('skill-');
      const id = skill ? 'skills/' + item.id : item.id;
      const initial = await lookingAt(where, key);
      if (!initial) throw new No(refused('elsewhere'));
      const pending = await thereIs(initial.root) ? await recover(initial.root, initial.where) : new Set<string>();
      if (pending.size) {
        const path = join(initial.root, id);
        const parent = await initial.place(dirname(path));
        if (pending.has(path) || (parent && typeof parent !== 'string' && pending.has(join(parent.real, basename(path))))) throw new No(refused('disk'));
      }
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
      if (first.found.is === 'there' && pending.has(first.found.real)) throw new No(refused('disk'));
      const existing = first.found.is === 'there' || first.found.is === 'other' ? await this.#entry(first.l, id, false) : null;
      judge(first);
      halt();
      const old = first.found.is === 'there';
      const remove = item.do === 'skill-remove' || item.do === 'text-remove';
      const entry = existing ?? await this.#entry(first.l, id, true);
      const place = !remove && first.found.is === 'there' ? first.found.real : entry;
      const held = await lstat(dirname(entry));
      const kept = await swap({
        root: first.l.root, where: first.l.where, place, old, kind: remove ? 'remove' : skill ? 'folder' : 'file',
        halt, save: this.deps.keep,
        prepare: async (made) => {
          if (item.do === 'skill-put') {
            if (old) await cp(place, made, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, mode: constants.COPYFILE_FICLONE });
            for (const [at, file] of item.files.entries()) {
              halt();
              await this.#write(made, file.path, wanted[at]!, file.program === true, file.private === true);
            }
            const merged = await first.l.files(made, ['skill', item.id], place);
            if (typeof merged === 'string') throw new No(refused(merged === 'too-large' ? 'too-large' : 'disk'));
          } else if (item.do === 'text-put') {
            const mode = old ? (await lstat(place)).mode : undefined;
            const secret = item.private === true || isKeyFile(id) || isKeyFile(place);
            await writeNew(made, wanted[0]!, modeOf(mode, item.program === true, secret, wanted[0]!), true);
          }
        },
        again: async () => {
          await this.deps.before?.();
          const now = await look();
          if (now.l.root !== first.l.root || await this.#entry(now.l, id, false) !== entry ||
              (now.found.is === 'there' && first.found.is === 'there' && now.found.real !== first.found.real)) throw new No({ is: 'changed' });
          judge(now);
          const at = await thereIs(dirname(entry));
          if (at === null || at.ino !== held.ino || at.dev !== held.dev) throw new No({ is: 'changed' });
        },
      });
      const saved = kept === null ? {} : { kept };
      try {
        const { l, found } = await look();
        const done = remove ? found.is === 'absent' : found.is === 'there' && this.#same(l, item, found, wanted);
        return { is: done ? 'done' : 'unknown', ...saved };
      } catch { return { is: 'unknown', ...saved }; }
    } catch (error) {
      if (error instanceof Moved) return { is: 'changed' };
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

  /** Resolve every parent but keep the last entry itself: removing a link leaves its target alone. */
  async #entry(l: Looking, id: string, make: boolean): Promise<string> {
    if (make && (await thereIs(l.root)) === null) await mkdir(l.root, { recursive: true, mode: 0o700 });
    let real = l.root;
    for (const part of id.split('/').slice(0, -1)) {
      const path = join(real, part);
      await exact(path);
      const at = await l.place(path);
      if (typeof at === 'string') throw new No(refused('elsewhere'));
      if (at === null) {
        if (!make) throw new No({ is: 'changed' });
        await mkdir(path);
      }
      real = at === null ? path : at.real;
    }
    const entry = join(real, basename(id));
    await exact(entry);
    return entry;
  }

  /** One file of the new folder. Every step to it is a folder of its own, and it is no link. */
  async #write(folder: string, path: string, bytes: Buffer, program: boolean, secret: boolean): Promise<void> {
    const steps = path.split('/');
    let at = folder;
    for (const step of steps.slice(0, -1)) {
      at = join(at, step);
      const is = await exact(at);
      if (is === null) await mkdir(at);
      else if (is.isSymbolicLink()) throw new No(refused('linked'));
      else if (!is.isDirectory()) throw new No(refused('taken'));
    }
    const to = join(at, steps.at(-1)!);
    const is = await exact(to);
    if (is?.isSymbolicLink()) throw new No(refused('linked'));
    if (is !== null && !is.isFile()) throw new No(refused('taken'));
    if (is !== null) await unlink(to);
    await writeNew(to, bytes, modeOf(is?.mode, program, secret || isKeyFile(path), bytes));
  }
}

function modeOf(was: number | undefined, program: boolean, secret: boolean, bytes: Buffer): number {
  if (secret || holdsKeyForm(bytes.toString('utf8'))) return program ? 0o700 : 0o600;
  const base = (was ?? 0o644) & 0o666;
  return base | (program ? 0o100 | ((base & 0o044) >> 2) : 0);
}
async function writeNew(path: string, bytes: Buffer, mode: number, reserved = false): Promise<void> {
  const handle = await open(path, reserved ? constants.O_WRONLY | constants.O_NOFOLLOW : 'wx', 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.chmod(mode | 0o600); // past the umask
    await handle.sync();
  } finally { await handle.close(); }
}
