import { readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// RL2 has a 4 MiB message ceiling and Git has no paged diff. A 5 MiB change here is two untracked
// files of 2.5 MiB each; the count excludes patch headers and '+' prefixes.
export const keyFixture = {
  bytes: 5 * 1024 ** 2,
  file: 'rw-keys.txt',
  initial: 'old',
  changes: ['c', 'd'].map(letter => ({ path: 'rw-keys-' + letter + '.txt', line: letter.repeat(1023) + '\n' })),
};

/** No path or content from the caller. Only the producer's private, per-attempt checkout, removed with it. */
export async function nightKeysHost(cwd: string, name: 'night.keys.prepare' | 'night.keys.verify'): Promise<boolean> {
  const { bytes, file, initial, changes } = keyFixture;
  try {
    if (!cwd || await realpath(cwd) !== cwd) return false;
    const saved = join(cwd, file);
    if (name === 'night.keys.prepare') {
      await writeFile(saved, initial, { flag: 'wx' });
      for (const { path, line } of changes)
        await writeFile(join(cwd, path), line.repeat(bytes / changes.length / line.length), { flag: 'wx' });
      return true;
    }
    if (await realpath(saved) !== saved) return false;
    const text = await readFile(saved, 'utf8');
    // The client checks which of the two it last wrote, on every read and against the hash of every save.
    return text === 'a'.repeat(bytes) || text === 'b'.repeat(bytes);
  } catch {
    return false;
  }
}
