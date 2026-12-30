// A settings writer has no shared lock with Claude Code. Rename takes exactly the
// file that stood there (not what a hard link a moment earlier would have saved).
// Only link, which cannot replace, publishes or restores. Even a writer that
// already has the old inode open keeps writing into what we keep. Keep a separate
// after-image too: an editor may replace or truncate our version on the next tick.
import { constants } from 'node:fs';
import { copyFile, link, lstat, mkdir, mkdtemp, open, readdir, rename, rm, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { SettingsEnd } from '@shared/customized/act';
import type { Kept } from '@shared/customized/act-files';
import { within } from '@shared/machine/home-folders';
import { keepIt } from './apply-files';
import { bytesOf, lookingAt, type Where } from './files';
import type { Looking } from './look';

export class Halt extends Error {
  constructor(readonly end: SettingsEnd) { super(end.is); }
}
export const invalid = (): Halt => new Halt({ is: 'refused', why: 'invalid' });
const outside = () => new Halt({ is: 'refused', why: 'elsewhere' });
const changed = () => new Halt({ is: 'changed' });
const exists = (error: unknown) => (error as NodeJS.ErrnoException).code === 'EEXIST';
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
type Keep = (file: string) => Promise<Kept>;
/** Left by a process that died between taking the old and publishing the new. */
async function mend(dir: string, name: string, keep: Keep) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^\.maws-setting-[a-z\d]{6}$/i.test(entry.name)) continue;
    const box = join(dir, entry.name);
    const was = join(box, 'was', name);
    const found = await lstat(was).catch(() => null);
    if (!found?.isFile() || !(await lstat(join(box, 'was'))).isDirectory()) continue;
    try { await link(was, join(dir, name)); } catch (error) { if (!exists(error)) throw error; }
    await keep(join(box, 'was'));
    await rm(box, { recursive: true, force: true });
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
  const keep = (file: string) => keepIt(file, place.where);
  const first = await current(place);
  await prepare(first, path);
  const file = await location(first, path);
  const dir = dirname(file);
  const held = await lstat(dir);
  if (!held.isDirectory()) throw outside();
  await mend(dir, basename(file), keep);
  let kept: Kept | undefined;
  for (let attempt = 0; attempt < 6; attempt++) {
    const l = await current(place);
    if (place.stopped()) throw new Halt({ is: 'stopped' });
    if (await location(l, path) !== file) throw changed();
    const old = await readAt(file, limit);
    const next = edit(old, l);
    if (next.bytes.length > limit) throw invalid();
    const box = await mkdtemp(join(dir, '.maws-setting-'));
    const made = join(box, 'new');
    const saved = join(box, 'was');
    const was = join(saved, basename(file));
    let taken = false;
    let published = false;
    try {
      await mkdir(saved, { mode: 0o700 });
      const handle = await open(made, 'wx', next.program ? 0o700 : 0o600);
      try { await handle.writeFile(next.bytes); await handle.sync(); } finally { await handle.close(); }
      await copyFile(made, join(saved, 'after-' + basename(file)), constants.COPYFILE_FICLONE);
      await before?.();
      const last = await current(place);
      if (await location(last, path) !== file) throw changed();
      const now = await lstat(dir);
      if (held.ino !== now.ino || held.dev !== now.dev) throw changed();
      if (place.stopped()) throw new Halt({ is: 'stopped' });
      if (old !== null) {
        try { await rename(file, was); } catch (error) { if (absent(error)) throw changed(); throw error; }
        taken = true;
        const got = await bytesOf(was, limit);
        if (!got || !got.bytes.equals(old.bytes) || got.program !== old.program) continue; // restore if free; edit afresh
      }
      if (place.stopped()) throw new Halt({ is: 'stopped' });
      try { await link(made, file); } catch (error) { if (exists(error)) continue; throw error; }
      published = true;
    } finally {
      if (taken && !published) {
        try { await link(was, file); } catch (error) { if (!exists(error)) throw error; }
      }
      if (taken || published) {
        try { kept = await keep(saved); } catch { throw new Halt({ is: 'refused', why: 'disk', ...(published && { part: true as const }) }); }
      }
      await rm(box, { recursive: true, force: true }).catch(() => {});
    }
    const read = await readAt(file, limit);
    return { is: read?.bytes.equals(next.bytes) ? 'done' : 'unknown', kept };
  }
  return { is: 'refused', why: 'restless', ...(kept && { kept }) };
}
