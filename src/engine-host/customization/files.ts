// The person's skills and instructions as single things of Claude's folder (RW10 G11, P4): where one is, what a word of the
// look would say of it now, and its bytes. The machine's own part uses it before it writes one (./apply-files.ts), and the
// asking Mac's main to read what goes (src/main/machines/setup-files.ts). Everything is resolved by the look's walk.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { skillFileMark, skillWord, textMark, textWord } from '@shared/customized/act-files';
import type { LookFile } from '@shared/customized/contract';
import { marksUnder } from '@shared/customized/marks';
import { isKeyFile, holdsKeyForm, NOT_THE_PERSONS } from '@shared/customized/plain';
import { walk } from '@shared/machine/home-folders';
import { FILES_BOUND, Looking } from './look';

export interface Where { home: string; /** Claude's folder as it is written. */ folder: string; platform: NodeJS.Platform }

/** Null: Claude's folder leads where nothing is looked at. One that isn't there yet is taken as it is written. */
export async function lookingAt({ home, folder, platform }: Where, key: string): Promise<Looking | null> {
  const whole = await walk(folder, { home, platform }, { opened: () => false, outside: true });
  const root = whole.ok ? whole.real : whole.reason === 'no-folder' && (await lstat(folder).catch(() => null)) === null ? folder : null;
  return root === null ? null : new Looking(home, root, folder, {}, marksUnder(key), platform, new AbortController().signal);
}

/**
 * One thing as it is now. `real`: where its bytes are, after every link. `word`: what the look would say of it; null: it
 * can't be looked into. `other`: what is there under the name is none of these.
 */
export type Found = { is: 'absent' } | { is: 'there'; real: string; word: string | null; files: LookFile[] | null } | { is: 'other' } | { is: 'elsewhere' };

export async function skillAt(l: Looking, id: string): Promise<Found> {
  const at = await l.place(join(l.root, 'skills', id));
  if (at === null) return { is: 'absent' };
  if (typeof at === 'string') return { is: 'elsewhere' };
  const [says, names] = await Promise.all([l.words(join(at.real, 'SKILL.md')), readdir(join(l.root, 'skills')).catch((): string[] => [])]);
  if (says === null || !names.includes(id)) return { is: 'other' }; // no skill, or one that a volume takes for the same name
  const files = typeof says === 'string' ? null : await l.files(at.real, ['skill', id]);
  const told = typeof files === 'string' ? null : files;
  return { is: 'there', real: at.real, files: told, word: skillWord(l.mark, { id, files: told }) };
}

export async function textAt(l: Looking, id: string): Promise<Found> {
  const at = await l.place(join(l.root, id), true);
  if (at === null) return { is: 'absent' };
  if (typeof at === 'string') return { is: 'elsewhere' };
  if ((await lstat(at.real)).isDirectory()) return { is: 'other' };
  const file = await l.file(at.real, id, ['instruction']);
  const told = typeof file === 'string' ? null : file;
  return { is: 'there', real: at.real, files: told && [told], word: textWord(l.mark, { id, file: told }) };
}

/** A regular file's bytes, up to `max`; null: they can't be read, or there are more. */
export async function bytesOf(real: string, max: number): Promise<{ bytes: Buffer; program: boolean; sha256: string } | null> {
  let handle;
  try { handle = await open(real, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW); } catch { return null; }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > max) return null;
    const bytes = await handle.readFile();
    return bytes.length > max ? null : { bytes, program: (info.mode & 0o100) !== 0, sha256: createHash('sha256').update(bytes).digest('hex') };
  } catch { return null; } finally { await handle.close(); }
}

/** The bytes of what goes, each as it was looked over; null: one of them is otherwise by now, or gone. */
export async function sentBytes(l: Looking, thing: { is: 'skill' | 'text'; id: string }, files: readonly Pick<LookFile, 'path' | 'mark' | 'key'>[]): Promise<Buffer[] | null> {
  const from = thing.is === 'text' ? null : await l.place(join(l.root, 'skills', thing.id));
  if (typeof from === 'string' || (thing.is === 'skill' && from === null)) return null;
  const all: Buffer[] = [];
  for (const { path, mark, key } of files) {
    const at = await l.place(from === null ? join(l.root, thing.id) : join(from.real, path), true);
    if (at === null || typeof at === 'string') return null;
    const read = await bytesOf(at.real, FILES_BOUND.skill);
    if (read === null || (thing.is === 'text' ? textMark(l.mark, thing.id, read.sha256, read.program) : skillFileMark(l.mark, thing.id, path, read.sha256, read.program)) !== mark) return null;
    // A link can change its target without changing a byte. Only an individually ticked file may hold a key.
    if (!key && (isKeyFile(path) || isKeyFile(at.real) || holdsKeyForm(read.bytes.toString('utf8')))) return null;
    all.push(read.bytes);
  }
  return all;
}

/** An instruction's words to be read by the person. `key`: neither side sends it to the window. */
export async function textOf(l: Looking, id: string, max: number): Promise<{ is: 'text'; text: string; mark: string } | { is: 'absent' | 'key' | 'too-large' | 'unread' }> {
  const at = await l.place(join(l.root, id), true);
  if (at === null) return { is: 'absent' };
  if (typeof at === 'string') return { is: 'unread' };
  const read = await bytesOf(at.real, FILES_BOUND.skill);
  if (read === null) return { is: 'unread' };
  const text = read.bytes.toString('utf8');
  if (isKeyFile(id) || isKeyFile(at.real) || holdsKeyForm(text)) return { is: 'key' };
  if (read.bytes.length > max) return { is: 'too-large' };
  return text.includes('\0') || text.includes('�') ? { is: 'unread' } : { is: 'text', text, mark: textMark(l.mark, id, read.sha256, read.program) };
}

/** How much a skill of this Mac's comes to that is more than goes: its files and bytes, as far as they are counted. */
export async function amountOf(l: Looking, id: string, most: { files: number }): Promise<{ files: number; bytes: number } | null> {
  const at = await l.place(join(l.root, 'skills', id));
  if (at === null || typeof at === 'string') return null;
  const sum = { files: 0, bytes: 0 };
  const below = async (folder: string): Promise<void> => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (NOT_THE_PERSONS.has(entry.name) || sum.files >= most.files) continue;
      if (entry.isDirectory()) await below(join(folder, entry.name));
      else if (entry.isFile()) { sum.files += 1; sum.bytes += (await lstat(join(folder, entry.name))).size; }
    }
  };
  try { await below(at.real); } catch { return null; }
  return sum;
}
