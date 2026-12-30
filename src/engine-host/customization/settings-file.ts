// A settings writer has no shared lock with Claude Code. Rename takes exactly the
// file that stood there (not what a hard link a moment earlier would have saved).
// Only link, which cannot replace, publishes or restores. Even a writer that
// already has the old inode open keeps writing into what we keep. Keep a separate
// after-image too: an editor may replace or truncate our version on the next tick.
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { SettingsEnd } from '@shared/customized/act';
import { isKeyFile } from '@shared/customized/plain';
import { within } from '@shared/machine/home-folders';
import { Moved, Published, recover, swap } from './file-swap';
import { bytesOf, lookingAt, type Where } from './files';
import type { Looking } from './look';

export class Halt extends Error {
  constructor(readonly end: SettingsEnd) { super(end.is); }
}
export const invalid = (): Halt => new Halt({ is: 'refused', why: 'invalid' });
const outside = () => new Halt({ is: 'refused', why: 'elsewhere' });
const changed = () => new Halt({ is: 'changed' });
const absent = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
export const MAX_SETTINGS = 16 * 1024 * 1024;

export interface Place { where: Where; key: string; stopped(): boolean }
export async function current({ where, key }: Place): Promise<Looking> {
  const l = await lookingAt(where, key);
  if (l === null) throw outside();
  return l;
}
export async function location(l: Looking, path: string): Promise<string> {
  const name = join(l.root, path);
  const at = await l.place(name, true);
  if (typeof at === 'string') throw outside();
  if (path !== 'settings.json' && at !== null && at.real !== name) throw outside(); // a script isn't permission to write the target of a link
  if (path === 'settings.json' && at && at.real !== name) {
    if (isKeyFile(at.real) || /^\.(?:claude|config)\.json$/i.test(basename(at.real))) throw outside();
    const entry = await lstat(name);
    if (!entry.isSymbolicLink()) throw new Halt({ is: 'refused', why: 'alias' });
  }
  return at?.real ?? name;
}
async function prepare(l: Looking, path: string) {
  const root = l.root;
  await mkdir(root, { recursive: true, mode: 0o700 });
  let at = root;
  for (const part of path.split('/').slice(0, -1)) {
    at = join(at, part);
    const found = await l.place(at);
    if (found === null) await mkdir(at, { mode: 0o700 });
    else if (typeof found === 'string' || found.real !== at || !within(found.real, root)) throw outside();
  }
}
export type Reading = NonNullable<Awaited<ReturnType<typeof bytesOf>>> | null;
export async function readAt(path: string, limit = MAX_SETTINGS): Promise<Reading> {
  try { await lstat(path); } catch (error) { if (absent(error)) return null; throw error; }
  const read = await bytesOf(path, limit);
  if (!read) throw invalid();
  return read;
}

export async function put(place: Place, path: string, limit: number, edit: (read: Reading, l: Looking) => { bytes: Buffer; program?: boolean }, before?: () => Promise<void>): Promise<SettingsEnd> {
  const first = await current(place);
  await prepare(first, path);
  await recover(first.root, first.where);
  const file = await location(first, path);
  const dir = dirname(file);
  const held = await lstat(dir);
  if (!held.isDirectory()) throw outside();
  const halt = () => { if (place.stopped()) throw new Halt({ is: 'stopped' }); };
  const check = async () => {
    const l = await current(place);
    if (l.root !== first.root || await location(l, path) !== file) throw changed();
    const now = await lstat(dir);
    if (held.ino !== now.ino || held.dev !== now.dev) throw changed();
    if (await lstat(file).catch(() => null) && !(await readdir(dir)).includes(basename(file))) throw new Halt({ is: 'refused', why: 'alias' });
    return l;
  };
  for (let attempt = 0; attempt < 6; attempt++) {
    halt();
    const l = await check();
    const old = await readAt(file, limit);
    const next = edit(old, l);
    if (next.bytes.length > limit) throw invalid();
    const matches = async (at: string) => {
      const read = await readAt(at, limit);
      return old === null ? read === null : !!read && read.bytes.equals(old.bytes) && read.program === old.program;
    };
    try {
      const kept = await swap({
        root: l.root, where: l.where, place: file, kind: 'file', old: old !== null, halt, matches,
        prepare: async (made) => {
          const handle = await open(made, constants.O_WRONLY | constants.O_NOFOLLOW);
          try {
            await handle.writeFile(next.bytes);
            if (next.program) await handle.chmod(0o700);
            await handle.sync();
          } finally { await handle.close(); }
        },
        again: async () => {
          await before?.();
          await check();
          if (!await matches(file)) throw new Moved();
        },
      });
      await check();
      const read = await readAt(file, limit);
      return { is: read?.bytes.equals(next.bytes) ? 'done' : 'unknown', ...(kept && { kept }) };
    } catch (error) {
      if (error instanceof Published) return { is: 'refused', why: 'disk', part: true };
      if (!(error instanceof Moved)) throw error;
    }
  }
  return { is: 'refused', why: 'restless' };
}
