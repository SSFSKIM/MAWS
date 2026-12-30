// Which checkout a file is in (RW9 F3, contract X7): a word for it, the same whether the file was read in a session or in
// a folder with no session, on this machine or from another. The app compares it and shows it back with a save; it reads
// nothing in it.
//
// The checkout is the folder that holds the nearest `.git`, whatever that is (a linked worktree's and a submodule's is a
// file). Where there is none it is the folder the file was reached in. It is told by its path and by what stands there,
// so another folder put at the path is another checkout. The file's place in it belongs to the word: a link on the path
// that leads to another folder of the same checkout leads to another file.
import { lstat } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { digest } from '@shared/machine/folder-statement';
import { anchorOf } from '../index/anchor';
import { under } from './allowlist';

/** The word for the checkout `real` is in, or null: a file that is a root of its own, or a folder that is gone. */
export async function checkoutOf(real: string, roots: readonly string[]): Promise<string | null> {
  const top = (await repositoryOf(real)) ?? roots.filter((root) => root !== real && under(root, real)).sort((a, b) => a.length - b.length)[0];
  if (top === undefined) return null;
  // A chat may have opened any subfolder on this path before it became a session. Keep its
  // identity in the word too, whichever root the next reader reaches the file through.
  const folders = [top];
  for (let at = dirname(real); at !== top; at = dirname(at)) {
    if (at === sep) return null;
    folders.push(at);
  }
  const stats = await Promise.all(folders.map((path) => lstat(path, { bigint: true }).catch(() => null)));
  const word = [top];
  for (const stat of stats) {
    if (!stat?.isDirectory()) return null;
    const { dev, ino, birth } = anchorOf(stat);
    // A disk mounted again may have another number, and a birth time is enough beside the inode.
    word.push(ino, birth === '0' ? dev : birth);
  }
  return digest([...word, relative(top, real)]);
}

async function repositoryOf(real: string): Promise<string | null> {
  for (let at = dirname(real); ; at = dirname(at)) {
    if ((await lstat(join(at, '.git')).catch(() => null)) !== null) return at;
    if (at === sep) return null;
  }
}
